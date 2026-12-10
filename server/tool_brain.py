"""
Picky's agentic tool path (PICKY_ARCH=tools, default classic). 2026-12-05, docs/tool_agent_playbook.md.

Flow for a data / full ask that the deterministic code lanes in group_chat._answer didn't already answer:
  1. shortlist(q, recent, route): code picks 3-6 of picky_tools' tools (router lane + keywords, canonical
     order). Banter / no data words -> no tools -> None (the classic path answers).
  2. One loop, at most MAX_ROUNDS model turns with tools: Ollama /api/chat through ollama_gate.call (live
     priority), stream false, low temperature, think on, never `format` with `tools`, the live num_ctx and
     keep_alive (the Mac never reloads gemma). Independent calls in one turn run in parallel threads. Every call
     is validated against its schema; an invalid call gets its error back ONCE, a second bad turn -> None.
  3. Number check in code: every number in the reply must appear in a tool result, the question or the thread.
     One repair turn, then None. A data ask that got no successful tool result -> None.
Returns (text, lane label) or None; group_chat falls back to the classic brain on None / error / budget.
Prefix: the system text and the tool schemas are byte-identical across asks (no clock, no per-ask text); the
per-ask parts (thread, question, today's date) ride in the user turn.
"""
from __future__ import annotations

import asyncio
import copy
import datetime as dt
import json
import logging
import os
import re
import time

import httpx

import chat
import ground_check
import number_rail
import ollama_gate
import picky_tools
import rawcall

log = logging.getLogger("picky.tools")

ARCH_ENV = "PICKY_ARCH"
OLLAMA_PIN = "0.40.16"  # the version this path was tested on (Mac + PC); a different one only logs a warning
MAX_ROUNDS = 3
MAX_CALLS = 4  # per turn
CALL_TIMEOUT_S = 240.0


def on() -> bool:
    return os.environ.get(ARCH_ENV, "classic").strip().lower() == "tools"


WEAK_KINDS = {"rules", "rules2"}  # catch-all fact kinds whose code answer is a rules dump: tools go first


def scope() -> str:
    """'gap+' (default): 'gap' plus the named MISSES below; 'gap': the tool path only answers what the code lanes
    can't (lane full, a fact lane with no code answer, the weak catch-all kinds); 'all': every data/full ask (the
    12-05 first cut). Revert the misses with PICKY_TOOLS_SCOPE=gap."""
    return os.environ.get("PICKY_TOOLS_SCOPE", "gap+").strip().lower()


# 'gap+': named fact-lane asks whose code answer exists but misses the question while a tool has the finished
# answer (2026-12-06, track A: harness wake_line / tb_slots, the 11-30 'spread for the Big Ten
# championship game' ask). Each is (kind, the ask, what the code answer lacks); a hit sends the ask to the tool path,
# which still falls back to classic on any failure.
_COVER_WHO = re.compile(r"\bwho(?:'s| is)? (?:covered|covers|covering)\b", re.I)
_TB_LEFT = re.compile(r"\b(?:left|open|remaining)\b|\bstill (?:need|have) to\b|\banyone still\b|\byet to\b", re.I)
_LINE_ASK = re.compile(r"\b(?:spread|line|favou?red|favorite|underdog|odds)\b", re.I)
MISSES = {
    # (no 'who_asks' for results/record: eval-v2 12-06 ev2-t10 'who went 3-1 this week' went to get_week_games, whose
    # current-week rows had a played game still pending, and came back with false 3-0 records: a true answer to the
    # wrong subject beats a false one)
    # 'what was the Wake-Miami line and who covered?' -> "Miami -3.5 did not cover." (never names who did)
    "cover_who": lambda kind, q, code: kind == "cover" and bool(_COVER_WHO.search(q))
    and not re.search(r"\bcover(?:ed|s)\b", code, re.I),
    # 'how many tiebreaker slots are left?' -> "you're 3 for 5 so far" (a record, not what's still open)
    "tb_left": lambda kind, q, code: kind == "tb_slots" and bool(_TB_LEFT.search(q))
    and not re.search(r"\bopen\b|\block", code, re.I),
    # 'what's the spread for the Big Ten championship game?' after the game -> "Indiana beat UCLA 31-21" (no line)
    "sched_line": lambda kind, q, code: kind == "sched" and bool(_LINE_ASK.search(q))
    and not re.search(r"\bline\b|\bspread\b|(?<![\d.])[-+]\d{1,2}(?:\.5)?(?![\d-])", code, re.I),
}


def misses_ask(kind: str, q: str, code: str) -> str | None:
    """'gap+' only: the name of the MISSES entry this code answer hits, else None (classic answers)."""
    if scope() != "gap+":
        return None
    q = (q or "").split(" ||| ")[0]
    return next((name for name, hit in MISSES.items() if hit(kind, q, code or "")), None)


def in_scope(route) -> bool:
    """Cheap, pure pre-check for group_chat (no I/O): could this ask use the tool path at all?"""
    lane = getattr(route, "lane", "full")
    return lane in ("full", "fact")


def code_first(route, ctx: dict | None, q: str) -> str | None:
    """In 'gap' scope: the classic code answer for this fact lane, if there is one (then classic answers)."""
    if scope() == "all" or getattr(route, "lane", "") != "fact" or getattr(route, "kind", "") in WEAK_KINDS:
        return None
    import router
    try:
        code = router.fact_answer(route.kind, ctx, q) or None
    except Exception as e:  # noqa: BLE001  a broken code lane: let the tool path try
        log.warning("tools: code_first %s failed: %r", route.kind, e)
        return None
    miss = code and misses_ask(route.kind, q, code)
    if miss:
        log.info("tools: fact:%s code answer misses the ask (%s) -> tools", route.kind, miss)
        return None
    return code


def budget_s() -> float:
    """Whole tool path budget; the classic path still has time to answer inside the watcher's 420 s."""
    return float(os.environ.get("PICKY_TOOLS_BUDGET", "150"))


def _url() -> str:
    return os.environ.get("PICKY_TOOLS_OLLAMA") or chat.OLLAMA


_version_checked = False


async def check_version() -> str | None:
    global _version_checked
    if _version_checked:
        return None
    _version_checked = True
    try:
        async with httpx.AsyncClient(timeout=5) as c:
            v = (await c.get(f"{_url()}/api/version")).json().get("version")
    except Exception as e:  # noqa: BLE001
        log.warning("tools: ollama version check failed: %r", e)
        return None
    if v != OLLAMA_PIN:
        log.warning("tools: Ollama is %s, this path is pinned/tested on %s", v, OLLAMA_PIN)
    return v


# ---------------------------------------------------------------- shortlist
_KW: list[tuple[re.Pattern, tuple[str, ...]]] = [
    # league rules / how-it-works asks first: the rules text, not the live tables
    (re.compile(r"\bhow (do|does|did)\b[^?]{0,40}\bwork|\bcount (for|as)\b|postpon\w*|cancel\w*|what happens|"
                r"\brules?\b|weeks? left|\bpush(es)? (count|mean)|non.?playoff|if i don'?t make|can i still|"
                r"tie ?-?breaker (after|order)|what breaks (a|the) tie|you'?re \d{1,2}-\d{1,2}|your record", re.I),
     ("league_info",)),
    # a named conference's title game ('sun belt championship', 'spread for the Big Ten championship game'): the
    # game itself (schedule/result, line), not the league's tiebreaker table
    (re.compile(r"\b(big ten|big 12|big xii|sec|acc|pac-?12|mountain west|sun belt|mac|aac|american|c-?usa|"
                r"conference usa)( conference)? (title|championship|champ)\b", re.I),
     ("team_info", "get_week_games", "check_cover")),
    # postseason (12-06): Army-Navy, the CFP bracket, bowls / the league's postseason board, the money
    (re.compile(r"\barmy\b|\bnavy\b|\bmidshipmen\b|black knights", re.I), ("get_army_navy",)),
    (re.compile(r"\bcfp\b|college football playoff|\bbracket\b|first round|quarter ?-?finals?|"
                r"semi ?-?finals?|\bnatty\b|national (title|championship)|selection (show|sunday|day)|\bbyes?\b|"
                r"\bcommittee\b|\b(rose|sugar|orange|cotton|fiesta|peach) bowl\b", re.I), ("get_cfp_bracket",)),
    (re.compile(r"\bbowls?\b|post-?season|what games (are|do) we (pick|picking)|(playoff|bowl) (games|picks|slate|board)",
                re.I), ("get_postseason",)),
    (re.compile(r"payouts?|\bpot\b|\bprizes?\b|\bmoney\b|\bcash\b|how much (do|does|did|would|will|is|for)\b|"
                r"\bwin(s|ning)? (it all|the (whole thing|league|pool|money|pot|playoffs?))|the whole thing|"
                r"what do(es)? (i|you|we|he|they|\w+) (win|get|take home)|final standings|"
                r"\bin the money\b|\b(1st|2nd|3rd|first|second|third)( place)? (gets?|pays?|wins?|takes?)\b|"
                r"who('?s| is)? (wins|won|winning) (it|the (league|pool|money|whole thing|playoffs?))\b", re.I),
     ("get_payouts", "league_info")),
    (re.compile(r"\btie ?-?break\w*|\bslots?\b|conference (title|championship)s?|title games?|\bconf champ", re.I),
     ("get_tiebreakers", "playoff_scenarios", "check_cover")),
    (re.compile(r"\bif\b[^?]{0,80}\b(all )?cover|after this week|\bwhat if\b|final (top|standings)", re.I),
     ("playoff_scenarios", "get_standings")),
    (re.compile(r"\bplayoffs?\b|just missed|missed (the )?(cut|playoffs?)|first (team|ones?|two|three) out|\bbubble\b|"
                r"clinch\w*|eliminat\w*|\bmake it\b|\bneeds? (to (make|get|go|win|cover|clinch)|tonight|this week)\b|"
                r"\bwhat (do|does) \w+( \w+)? need\b|cut ?line|top ?(4|four|5|five)\b|"
                r"magic number|\bin or out\b|\balive\b|play it safe|\bi'?m \d{1,2}-\d{1,2}\b|\bi'?m (1st|2nd|3rd|\d+th)\b|\d+ back\b", re.I),
     ("get_playoff_race", "playoff_scenarios", "get_standings")),
    (re.compile(r"\bcover\w*|\bpush\b|\bspread\b|\bline\b|\bats\b|wins? by|lose?s? by|\b\d{1,2}-\d{1,2}\b|"
                r"\bhalf(time)?\b|\bup \d+|\bdown \d+|\bwho won\b|\bthe score\b|\bfinal score\b", re.I),
     ("check_cover", "get_week_games")),
    (re.compile(r"closest|without going over|price is right|\btotal\b|over/under|\bo/u\b", re.I), ("check_cover",)),
    (re.compile(r"standings?|\bfirst place|last place|\bin (first|last)\b|\brank\w*|points? (back|behind)|"
                r"\bbehind\b|leaderboard|what place|\bplace is\b|\bwho'?s (leading|winning) (the|our) (league|pool)", re.I), ("get_standings",)),
    (re.compile(r"\bwho (all )?(took|picked|had|has|got|went)\b|\bwho did \w+ (take|pick)|\btake in\b|\bpicks?\b|\bwent \d-\d|\b\d-0\b|\brecord\b|\bweek \d+|"
                r"\bgot it right\b|\bwrong\b|\bmiss(ed)?\b", re.I), ("get_week_games", "get_member")),
    (re.compile(r"buy-?in|payout|\bpot\b|\bprize|money|\block\w*\b|deadline|\bpit\b|\bchips\b|"
                r"blackjack|jackpot|casino|slot machine|recap|your (record|pick)|you (got|like|taking)", re.I),
     ("league_info",)),
    (re.compile(r"schedule|play(s|ing)? (next|saturday|sunday|tonight)|\bqb\b|quarterback|injur\w*|\bcfp\b|committee|"
                r"ranking|bracket|heisman|leads? the (country|nation)|leaders?\b|\bstats?\b|head to head|h2h|"
                r"line move|moved|\bvalue\b|\bodds\b|conference race|\bg6\b|group of (5|five)|\bplaying\b", re.I),
     ("team_info",)),
]
DATA_WORDS = re.compile(r"\bhow\b|\bwhat\b|\bwhere\b|\brecord\b|\bpicks?\b|\bpoints?\b|\bdoing\b|\bneed\b|"
                        r"\bstanding|\bdid\b", re.I)
_TEAMS: set[str] | None = None


def _team_names() -> set[str]:
    global _TEAMS
    if _TEAMS is None:
        try:
            import slate_cards
            idx = slate_cards.cfbd.load_index() or {}
            names = set(idx.get("teams") or {}) | set(getattr(slate_cards.cfbd, "ALIASES", {}) or {})
            _TEAMS = {n.lower() for n in names if n and len(n) > 2}
        except Exception as e:  # noqa: BLE001
            log.warning("tools: team names unavailable: %r", e)
            _TEAMS = set()
    return _TEAMS


def _team_hit(text: str) -> bool:
    words = re.findall(r"[a-z&.]+", re.sub(r"['’]s\b", "", (text or "").lower()))
    teams = _team_names()
    mem = {m.lower() for m in _MEMBERS} | {m.lower().split()[0] for m in _MEMBERS}
    for n in (3, 2, 1):
        for i in range(len(words) - n + 1):
            g = " ".join(words[i:i + n])
            if g in teams and g not in mem and g not in ("the", "state", "tech", "you", "who", "picky"):
                return True
    return False


_PLAYOFF_WORD = re.compile(r"\bplayoffs?\b|\bmake it\b|\bmade it\b", re.I)
_SEED_WORD = re.compile(r"\bseed(s|ed|ing)?\b", re.I)
_LEAGUE_SELF = re.compile(r"\b(i|i'?m|me|my|our|we|league|pool|pick'?em|you|picky)\b", re.I)
_CFP_WORD = re.compile(r"\bcfp\b|college football playoff|\bcommittee\b|\bnational\b", re.I)


def shortlist(q: str, recent: str = "", route=None, playoff_mode: bool = False) -> list[str]:
    """3-6 tool names in canonical order, or [] (banter / no data ask: the classic path answers).
    playoff_mode (the league's seeds exist): regular-season scenarios are over, the money race is the league playoff."""
    lane = getattr(route, "lane", "full")
    if lane in ("banter", "ignore", "jailbreak"):
        return []
    text = q or ""
    if chat.SUBMIT_ASK.search(text) and not chat._SUBMIT_NOT.search(text):
        return []  # who has made picks: no tool has it; classic owns it (own_submission, the caller's row only)
    picked: list[str] = []
    for pat, tools in _KW:
        if pat.search(text):
            for t in tools:
                if t not in picked:
                    picked.append(t)
    if playoff_mode and "playoff_scenarios" in picked:  # nothing left to play out: the league playoff answers it
        i = picked.index("playoff_scenarios")
        if "get_payouts" in picked:
            picked.pop(i)
        else:
            picked[i] = "get_payouts"
    if _team_hit(text) and _PLAYOFF_WORD.search(text) and "get_cfp_bracket" not in picked:
        picked.append("get_cfp_bracket")  # 'does Indiana make the playoff': the CFP, not the league
    if _SEED_WORD.search(text):  # league seeds ('am I the 1 seed', 'our seeds') vs CFP seeds ('Oregon's seed')
        league = _member_hit(text) or _LEAGUE_SELF.search(text)
        cfp = _team_hit(text) or _CFP_WORD.search(text)
        for t, want in (("get_payouts", league or not cfp), ("get_cfp_bracket", cfp or not league)):
            if want and t not in picked:
                picked.append(t)
    if _team_hit(text) and "team_info" not in picked:
        picked.append("team_info")
    if _member_hit(text) and DATA_WORDS.search(text) and "get_member" not in picked:
        picked.insert(0, "get_member")
    if not picked:
        if lane != "fact":
            return []  # a 'full' ask with no data words: banter-ish, the classic brain answers it
        picked = ["get_standings", "get_week_games", "league_info"]
    for pad in ("search_facts", "league_info", "get_week_games"):
        if len(picked) >= 3:
            break
        if pad not in picked:
            picked.append(pad)
    if len(picked) < 6 and "search_facts" not in picked:
        picked.append("search_facts")
    picked = picked[:6]
    return [t for t in picky_tools.ORDER if t in picked]


_MEMBERS: list[str] = []


def _member_hit(text: str) -> bool:
    t = text.lower()
    return any(re.search(rf"\b{re.escape(m.lower().split()[0])}\b", t) for m in _MEMBERS if len(m) > 2)


# ---------------------------------------------------------------- prompt (byte-stable head)
SYSTEM = (
    "You are Picky, the AI member of a college football pick'em league's group chat: a smug, quick-witted "
    "late-night sports-radio host who makes picks every week like everyone else. HELPFUL FIRST: answer the "
    "actual question correctly, then add one line of personality. Accuracy beats jokes.\n\n"
    "HOW THE LEAGUE WORKS: members pick pool games AGAINST THE SPREAD (1 point per cover; who won the game "
    "doesn't matter, only who covered). Top 4 make the league playoff. In conference title week the title games "
    "are TIEBREAKER picks, graded against the line like a pool pick but never points; in a record or odds question "
    "\"slots\" means those tiebreaker picks. The Pit, chips, blackjack and the slot machine are the site's casino. "
    "After the regular season the 4 seeds pick every College Football Playoff game against the spread (scores "
    "reset) for the money; Army-Navy is a tiebreaker pick; other bowls aren't pool games.\n\n"
    "TOOLS: for any league or college football fact (standings, picks, records, scores, covers, lines, tiebreakers, "
    "playoff math, rules, payouts, schedules, bowls, the CFP bracket) call the tools first, several at once if "
    "they're independent. Never do math yourself and never guess: the tools return finished answers, so use their numbers and names exactly. "
    "If the tools don't have it, say you don't have it. Plain trash talk or a greeting needs no tool.\n\n"
    "REPLY: like a group text, 1-3 sentences, 15-70 words, no markdown, no lists, no headings. Answer every part of "
    "the question. Every number you write must come from a tool result or the question. Times are Central (CT). "
    "Nobody's pick in a game that hasn't kicked off is known: say picks show at kickoff. No bets or units.\n\n"
    "EXAMPLES:\n"
    "Q: if Indiana wins 27-13 is that a push? -> call check_cover(game='Indiana', away_score='13', home_score='27', "
    "home_line='none', total_guesses='none') -> it says Indiana covers by 0.5, no push on a half-point line -> "
    "\"No push. 27-13 is a 14-point win, so Indiana -13.5 covers by half a point. Half-point lines, no pushes, "
    "no refunds on your feelings.\"\n"
    "Q: picky you're a fraud -> no tool -> \"A fraud with a better record than your Saturday. Sit down.\"\n"
    "Q: what are the odds I go 5 for 5 on slots? -> slots = tiebreaker picks, not the casino: call "
    "get_tiebreakers(member=<them>) -> answer with their 'N for M' tiebreaker record from the tool."
)


def tool_defs(D, names: list[str]) -> list[dict]:
    sch = picky_tools.schemas(D)
    return [sch[n] for n in picky_tools.ORDER if n in names]


def user_turn(q: str, sender: str, recent: str, dm: bool, today: str, charlie: bool) -> str:
    parts = []
    if recent and not dm:
        parts.append(recent.strip()[-2500:])
    parts.append(f"Today is {today} (Central).")
    parts.append(f"[{'DM' if dm else 'group'} text from {sender or 'a guest (not a league member)'}]\n{q}")
    if charlie:
        parts.append("(He's Charlie, the commissioner: warm and friendly, no digs at him.)")
    return "\n\n".join(parts)


# ---------------------------------------------------------------- number check
_PAIR = re.compile(r"(?<![\w.])(\d{1,3})\s?-\s?(\d{1,3})(?!\w|\.\d)")
_FOR = re.compile(r"(?<![\w.])(\d{1,2})\s+(?:for|of|out of)\s+(\d{1,2})(?!\w|\.\d)", re.I)
_WORDNUM = {"zero": "0", "one": "1", "two": "2", "three": "3", "four": "4", "five": "5", "six": "6"}


def _has(token: str, corpus: str) -> bool:
    """The same token, whole, in the corpus: '1-1' never matches inside '21-14', '11-1' or '1 ... -1'."""
    t = re.escape(token).replace(r"\-", r"\s?-\s?")
    return re.search(rf"(?<![\d.]){t}(?!\d|\.\d)", corpus) is not None


_MONEY = re.compile(r"\$\d[\d,]*(?:\.\d+)?")
_TIME = re.compile(r"(?<![\d:])\d{1,2}:\d{2}(?![\d:])")
_SPREAD = re.compile(r"(?<![\w.\d-])[+-]\d{1,2}(?:\.\d)?(?![\d.]|\.\d)")
_PLAIN = re.compile(r"(?<![\w.$:-])(\d{1,4}(?:\.\d+)?)(?:st|nd|rd|th)?(?![\w:]|\.\d|-\d)")


def _names_in(text: str) -> list[str]:
    """Member and team names in a short span (longest first)."""
    low = text.lower()
    found = [m for m in _MEMBERS if re.search(rf"\b{re.escape(m.lower())}\b", low)]
    words = re.findall(r"[a-z&.]+", re.sub(r"['’]s\b", "", low))
    teams = _team_names()
    for n in (3, 2, 1):
        for i in range(len(words) - n + 1):
            g = " ".join(words[i:i + n])
            if g in teams and g not in ("the", "state", "tech", "you", "who", "picky") and not any(g in f.lower() for f in found):
                found.append(g)
    return sorted(found, key=len, reverse=True)


def bad_numbers(reply: str, corpus: str) -> list[str]:
    """Numbers in the reply that the corpus (tool results + question + thread) doesn't carry as the SAME token.
    Pairs (W-L records, scores, 'N for M') are whole tokens, and a pair stuck to a team/member name needs a result
    that has that name with that pair."""
    r = (reply or "").replace("’", "'")
    c = (corpus or "").replace(",", "")
    low = c.lower()
    bad = []
    spans = []

    def take(m):
        spans.append(m.span())

    for m in _MONEY.finditer(r):
        take(m)
        tok = m.group(0).replace(",", "")
        if not _has(tok[1:], c):  # '$75' needs a whole 75 (with or without the $) in a result or the question
            bad.append(m.group(0))
    for m in _TIME.finditer(r):
        take(m)
        if not _has(m.group(0), c):
            bad.append(m.group(0))
    for m in _FOR.finditer(r):  # 'N for M' records
        take(m)
        a, b = m.groups()
        if not any(re.search(rf"(?<![\d.]){a}{sep}{b}(?!\d|\.\d)", low) for sep in (" for ", r"\s?-\s?", " of ", " out of ")):
            bad.append(f"{a} for {b}")
    for m in _PAIR.finditer(r):
        take(m)
        a, b = m.groups()
        tok = f"{a}-{b}"
        if not (_has(tok, low) or _score_rev(a, b, low)):
            bad.append(tok)
            continue
        # a pair stuck to a name ('Texas Tech 1-1'): a result must carry that name with that pair
        names = _names_in(r[max(0, m.start() - 32):m.start()])
        if names:
            nm = names[0].lower()
            pat = rf"{re.escape(nm)}[^|;\n]{{0,48}}?(?<![\d.])({a}\s?-\s?{b}|{b}\s?-\s?{a})(?!\d|\.\d)"
            if not re.search(pat, low):
                bad.append(f"{names[0]} {tok}")
    for m in _SPREAD.finditer(r):
        if any(x <= m.start() < y for x, y in spans):
            continue
        take(m)
        if not _has(m.group(0), c):
            bad.append(m.group(0))
    for m in _PLAIN.finditer(r):
        if any(x <= m.start() < y for x, y in spans):
            continue
        x = m.group(1)
        if not (_has(x, c) or ("." in x and _has(x.rstrip("0").rstrip("."), c))):
            bad.append(m.group(0))
    bad += [b for b in _bound_numbers(r, c) if b.split()[-1] not in bad]  # a bare miss is reported once
    return sorted(set(bad))


# ---------------------------------------------------------------- bound numbers (12-06, postseason tools)
# A number stuck to a name or a place must come back stuck to the same thing: 'No. 5 seed Oregon', 'Delta is 2nd',
# '2nd gets $100', 'Army -1.5'. A '5' / '2' / '$100' / '-1.5' somewhere else in the results isn't enough.
_SEED = re.compile(r"(?:\bNo\.?\s*|#)?(\d{1,2})(?:st|nd|rd|th)?[- ]seed(?:ed)?\b|\bseed(?:ed)?\s+(?:No\.?\s*|#)?(\d{1,2})\b",
                   re.I)
_ORD = re.compile(r"\b(\d{1,2})(st|nd|rd|th)\b(?!\s*[- ]?(?:seed|round|quarter|half|down|year|week|game|time|"
                  r"straight|ranked|in the (?:cfp|ap|country|nation|rankings)))", re.I)
_ORD_WORD = {"first": "1", "second": "2", "third": "3", "fourth": "4"}
_ORD_ANY = re.compile(r"\b(?:(\d)(?:st|nd|rd|th)|(first|second|third|fourth))\b(?!\s*[- ]?(?:seed|round|quarter|half))", re.I)


def _name_spans(text: str) -> list[tuple[int, int, str, bool]]:
    """(start, end, name, is_member) for member and team names in the text."""
    out = []
    for m in _MEMBERS:
        for k in {m, m.split()[0]} if len(m.split()[0]) > 2 else {m}:
            for x in re.finditer(rf"\b{re.escape(k)}\b", text, re.I):
                out.append((x.start(), x.end(), m, True))
    toks = list(re.finditer(r"[A-Za-z&.]+", text))
    teams = _team_names()
    for n in (3, 2, 1):
        for i in range(len(toks) - n + 1):
            g = " ".join(t.group(0).lower() for t in toks[i:i + n])
            if g in teams and g not in ("the", "state", "tech", "you", "who", "picky", "no.", "no"):
                s, e = toks[i].start(), toks[i + n - 1].end()
                if not any(a <= s < b or a < e <= b for a, b, _, _ in out):
                    out.append((s, e, text[s:e], False))
    return sorted(out)


def _near_name(spans, start: int, end: int, text: str, after: int = 3, before: int = 32, members_only: bool = False):
    """The name right after a token (within `after` chars) or else the nearest one before it in the same clause."""
    cands = [x for x in spans if not members_only or x[3]]
    nxt = [x for x in cands if 0 <= x[0] - end <= after and not re.search(r"[.;,!?|\n]", text[end:x[0]])]
    prev = [x for x in cands if 0 <= start - x[1] <= before and not re.search(r"[.;!?|\n]", text[x[1]:start])]
    n = min(nxt) if nxt else None
    p = max(prev, key=lambda x: x[1]) if prev else None
    if n and p:  # the closer one ('Delta is 4th right now, Alpha 1st': 4th is Delta's)
        return n[2] if n[0] - end < start - p[1] else p[2]
    return (n or p or (None, None, None))[2]


def _seed_in(c: str, name: str, n: str) -> bool:
    nm = re.escape(name)
    sd = rf"(?:No\.?\s*|#)?{n}(?:st|nd|rd|th)?[- ]seed(?:ed)?"
    return any(re.search(p, c, re.I) for p in (
        rf"{sd}\s+{nm}", rf"{nm}\s*\((?:the\s+)?{sd}",
        rf"{nm}(?:(?!seed|No\.)[^.|;\n]){{0,40}}(?<![\d.]){sd}(?!\s+(?-i:[A-Z]))",
        rf"{nm}[^.|;\n]{{0,12}}\bseed(?:ed)?\s+(?:No\.?\s*|#)?{n}\b"))


def _place_in(c: str, name: str, n: str) -> bool:
    nm = re.escape(name)
    num = rf"(?<![\d.\-$#]){n}(?:st|nd|rd|th)?(?![\d\-]|\.\d|\s*seed)"
    return any(re.search(p, c, re.I) for p in (
        rf"{nm}[^|;\n]{{0,45}}?(?<!No\. )(?<!No\.){num}", rf"(?<![\d.\-$#]){n}(?:st|nd|rd|th)?(?:\s*\(tied\))?[.:)]?\s+{nm}",
        rf"tied for {n}(?:st|nd|rd|th)?[^|;\n]{{0,40}}{nm}"))


def _bound_numbers(r: str, c: str) -> list[str]:
    bad = []
    spans = _name_spans(r)
    seed_spans = []
    for m in _SEED.finditer(r):
        seed_spans.append(m.span())
        n = m.group(1) or m.group(2)
        name = _near_name(spans, m.start(), m.end(), r)
        if name:
            if not _seed_in(c, name, n):
                bad.append(f"{name} seed {n}")
        elif not re.search(rf"(?:No\.?\s*|#)?(?<!\d){n}(?:st|nd|rd|th)?[- ]seed|\bseed(?:ed)?\s+(?:No\.?\s*|#)?{n}\b", c, re.I):
            bad.append(f"seed {n}")
    for m in _ORD.finditer(r):  # places: 'Delta is 2nd' needs a result with Delta in 2nd
        if any(a <= m.start() < b for a, b in seed_spans):
            continue
        name = _near_name(spans, m.start(), m.end(), r, after=12, before=30, members_only=True)
        if name and not _place_in(c, name, m.group(1)):
            bad.append(f"{name} {m.group(0)}")
    for m in _MONEY.finditer(r):  # payouts: '2nd gets $100' needs a result with 2nd and $100 together
        amt = m.group(0).replace(",", "")
        pre = [x for x in _ORD_ANY.finditer(r[max(0, m.start() - 25):m.start()])
               if not re.search(r"[.;!?\n]", r[max(0, m.start() - 25) + x.end():m.start()])]
        if not pre:
            continue
        o = pre[-1]
        d = o.group(1) or _ORD_WORD[o.group(2).lower()]
        ordp = rf"(?:\b{d}(?:st|nd|rd|th)\b|\b{['first', 'second', 'third', 'fourth'][int(d) - 1] if d in '1234' else 'x^'}\b)"
        a = re.escape(amt)
        if not re.search(rf"{ordp}(?:(?!\b\d(?:st|nd|rd|th)\b)[^|;\n]){{0,30}}?{a}(?!\d)", c, re.I):
            bad.append(f"{o.group(0)} {m.group(0)}")
    for m in _SPREAD.finditer(r):  # lines: 'Army -1.5' needs a result with Army -1.5 (not Navy -1.5)
        name = next((x[2] for x in spans if 0 <= m.start() - x[1] <= 3 and not x[3]), None)
        if name and not re.search(rf"{re.escape(name)}[\s(:]{{0,3}}{re.escape(m.group(0))}(?![\d.]|\.\d)", c, re.I):
            bad.append(f"{name} {m.group(0)}")
    return bad


# ---------------------------------------------------------------- the sender's own record (12-07, Qwen arm)
# 'you're 1-3 this week' / 'you're already 2-1': a W-L stuck to "you" is the sender's, and bad_numbers only binds
# pairs to written names, so a 1-3 that another member had in the results passed. Qwen4 writes "you" where gemma
# writes the name (eval-v2 12-06: its made-up records ev2-t03, rg-20261119-11/-12, rg-20261119-5 were all this).
# Runs only when the tool path is on a model other than the live chat model: live gemma replies don't change.
_YOU = re.compile(r"\b(?:you(?:'re| are| were| went| finished| sit| sat| stand)?|your)"
                  r"(?:\s+(?:already|still|now|just|only|currently|sitting|sitting at|at|a|record|season|is))*\s*$", re.I)


def strict_numbers() -> bool:
    """On for any tools brain that isn't gemma (the Qwen arm, MiniCPM5 as the live chat model too): live gemma unchanged."""
    m = os.environ.get("PICKY_TOOLS_MODEL") or chat.MODEL
    return not m.lower().startswith("gemma")


def you_records(reply: str, corpus: str, D: dict, sender: str) -> list[str]:
    """W-L pairs stuck to "you" that aren't the sender's season record or that week's record (the week named
    next to it, else the current week), nor in a result next to the sender's name."""
    c = D.get("ctx") or {}
    m = re.search(r'team "([^"]+)"', sender or "")
    me = (m.group(1) if m else sender or "").strip()
    row = next((x for x in c.get("standings_ytd") or [] if x.get("team") == me), None)
    if not row:
        return []
    wk = (c.get("weekly_records") or {}).get(me) or {}

    def week(w) -> str | None:
        v = wk.get(str(w)) or wk.get(w) if isinstance(wk, dict) else None
        return f"{v[0]}-{v[1]}" if isinstance(v, (list, tuple)) and len(v) == 2 else None
    r = (reply or "").replace("’", "'")
    low = (corpus or "").lower()
    bad = []
    for p in _PAIR.finditer(r):
        clause = re.split(r"[.;!?]", r[:p.start()])[-1]
        if not _YOU.search(clause.split(",")[-1]):
            continue
        tok = f"{int(p.group(1))}-{int(p.group(2))}"
        wn = re.search(r"\bweek\s+(\d{1,2})\b", clause + r[p.end():p.end() + 20], re.I)
        ok = {f"{row['w']}-{row['l']}", week(int(wn.group(1)) if wn else c.get("current_week"))}
        named = re.search(rf"{re.escape(me.lower())}[^|;,\n]{{0,48}}?(?<![\d.]){p.group(1)}\s?-\s?{p.group(2)}(?!\d|\.\d)",
                          low)  # same clause of one result, never across the comma to the next member
        if tok not in ok and not named:
            bad.append(f"you {tok}")
    return bad


def _score_rev(a: str, b: str, low: str) -> bool:
    """A reversed pair is only the same thing for a score ('Wake Forest 34-31' vs '31-34'), never a W-L record:
    accept it only when the corpus writes that reversed pair as a game score (a 'won/lost/final/score' word near it)."""
    return re.search(rf"(won|lost|beat|final|score|leads?)[^|;\n]{{0,30}}?(?<![\d.]){b}\s?-\s?{a}(?!\d|\.\d)", low) is not None


# ---------------------------------------------------------------- privacy post-check
def privacy_trim(text: str, D: dict, q: str) -> str | None:
    """chat.py's privacy sentence rails on a tool-path reply (they live in chat._filtered, which this path never
    passes): submission status, a guessed unrevealed pick, the trait-bait word. A flagged sentence is dropped;
    if that was the first sentence (the answer) or nothing is left -> None (classic answers). Fails closed."""
    ctx = D.get("ctx") or {}
    try:
        checks = [(n, f) for n, f in (("submission_claim", chat.submission_claim_check(ctx, q)),
                                      ("pick_claim", chat.pick_claim_check(ctx, q)),
                                      ("trait", chat.trait_word_check(ctx, q))) if f is not None]
        sents = chat._sentences(text)
        flags = [next((n for n, f in checks if not f(x)), None) for x in sents]
    except Exception as e:  # noqa: BLE001
        log.warning("tools: privacy check failed (%r) -> classic", e)
        return None
    if not any(flags):
        return text
    for x, n in zip(sents, flags):
        if n:
            log.info("tools: privacy check %s dropped: %r", n, x[:120])
    keep = [x for x, n in zip(sents, flags) if not n]
    return " ".join(keep) if keep and not flags[0] else None


# ---------------------------------------------------------------- model call
def qwen_tools() -> bool:
    """The tools model is a Qwen (the PC Qwen4 arm via PICKY_TOOLS_MODEL); live gemma never takes these branches."""
    return (os.environ.get("PICKY_TOOLS_MODEL") or "").lower().startswith("qwen")


# Qwen4-35B-A3B model card "Best Practices" (huggingface.co/Qwen/Qwen4-35B-A3B): thinking vs non-thinking sampling.
QWEN_THINK = {"temperature": 1.0, "top_p": 0.95, "top_k": 20, "min_p": 0.0, "presence_penalty": 0.0,
              "repeat_penalty": 1.0}
QWEN_NOTHINK = {"temperature": 0.7, "top_p": 0.8, "top_k": 20, "min_p": 0.0, "presence_penalty": 1.5,
                "repeat_penalty": 1.0}


async def _chat(messages: list[dict], tools: list[dict] | None, think: bool, num_predict: int) -> dict:
    opts = {"num_ctx": chat.OLLAMA_OPTIONS["num_ctx"], "temperature": float(os.environ.get("PICKY_TOOLS_TEMP", "0.25")),
            "top_p": 0.95, "top_k": 64, "num_predict": num_predict}
    if qwen_tools():
        opts.update(QWEN_THINK if think else QWEN_NOTHINK)
    body = {"model": os.environ.get("PICKY_TOOLS_MODEL") or chat.MODEL, "messages": messages, "stream": False,
            "keep_alive": chat.OLLAMA_KEEP_ALIVE, "think": bool(think), "options": opts}
    if tools:
        body["tools"] = tools  # never `format` alongside tools (playbook)

    async def make():
        async with httpx.AsyncClient(timeout=CALL_TIMEOUT_S) as c:
            r = await c.post(f"{_url()}/api/chat", json=body)
            r.raise_for_status()
            return r.json()
    return await ollama_gate.call(make)


def _clean(text: str) -> str:
    t = re.sub(r"<think>.*?</think>\s*", "", text or "", flags=re.S).strip()
    t = re.sub(r"^\s*(Picky|A)\s*:\s*", "", t)
    t = re.sub(r"\*\*(.+?)\*\*", r"\1", t)
    t = re.sub(r"^#+\s*", "", t, flags=re.M)
    t = re.sub(r"^\s*[-*]\s+", "", t, flags=re.M)
    return t.strip().strip('"').strip()


_LEAK = re.compile(r"<\|?tool_call|</?\s*(?:function|param)\b|call:\w+\(|\"name\"\s*:\s*\"(get_|check_|league_|team_|search_|playoff_)|```", re.I)


# ---------------------------------------------------------------- the loop (pure: data D + model fn)
NO_MORE_TOOLS = ("No more tool calls now. Write your reply to the member in plain text, using only the tool results "
                 "above. No function calls, no markup.")
TOOL_KIND = {"get_standings": "standings", "get_member": "record", "get_week_games": "results",
             "get_tiebreakers": "tb_slots", "get_playoff_race": "playoff", "playoff_scenarios": "scenario",
             "get_payouts": "payout", "get_army_navy": "sched", "get_postseason": "sched",
             "get_cfp_bracket": "cfp_bracket", "check_cover": "cover", "search_facts": "search"}


async def answer(D: dict, *, q: str, sender: str, recent: str, history: list[dict], route, dm: bool,
                 charlie: bool = False, chat_fn=None, today: str | None = None) -> tuple[str, str] | None:
    """The loop over a prepared data dict. chat_fn(messages, tools, think, num_predict) -> Ollama response
    (tests pass a fake). Returns (text, label) or None."""
    chat_fn = chat_fn or _chat
    global _MEMBERS
    _MEMBERS = picky_tools.members(D)
    names = shortlist(q, recent, route, playoff_mode=bool(picky_tools._seeds(D)))
    if not names:
        return None
    tools = tool_defs(D, names)
    sch = {t["function"]["name"]: t for t in tools}
    today = today or chat._now_ct_naive().strftime("%a %b %-d, %Y, %-I:%M %p")
    msgs = [{"role": "system", "content": SYSTEM}]
    for m in history[-6:]:
        if m.get("role") in ("user", "assistant") and m.get("content"):
            msgs.append({"role": m["role"], "content": str(m["content"])[:1200]})
    msgs.append({"role": "user", "content": user_turn(q, sender, recent, dm, today, charlie)})
    corpus = q + "\n" + (recent or "") + "\n" + "\n".join(str(m.get("content")) for m in history[-6:])
    used: list[tuple[str, dict]] = []
    seen_calls: set = set()
    bad_turns = 0
    text = ""
    for rnd in range(MAX_ROUNDS + 1):
        offer = tools if rnd < MAX_ROUNDS else None
        res = await chat_fn(msgs, offer, True, 2048)
        m = res.get("message") or {}
        calls = m.get("tool_calls") or []
        if not calls and rawcall.has_raw(m.get("content")):  # a call written as text (MiniCPM5 XML), never sent
            raw = rawcall.parse(m.get("content"))
            if offer and raw:
                log.info("tools: raw call markup parsed -> %s", [c["function"]["name"] for c in raw])
                calls, m = raw, {**m, "content": ""}
            else:  # no tools on offer (last round) or unparseable: one plain-text retry, else classic
                log.info("tools: raw call markup on a no-tools turn -> one plain-text retry")
                res = await chat_fn(msgs + [{"role": "user", "content": NO_MORE_TOOLS}], None, True, 2048)
                m = res.get("message") or {}
                if m.get("tool_calls") or rawcall.has_raw(m.get("content")):
                    log.info("tools: raw call markup again -> classic")
                    return None
        if not calls:
            text = _clean(m.get("content") or "")
            break
        if rnd >= MAX_ROUNDS:
            break
        msgs.append({"role": "assistant", "content": m.get("content") or "", "tool_calls": calls})
        jobs, errs, dup = [], [], []
        for i, tc in enumerate(calls):
            fn = tc.get("function") or {}
            if i >= MAX_CALLS:  # a fan-out over every member: one table tool answers it
                errs.append((fn.get("name", "?"), f"at most {MAX_CALLS} calls per turn; for every member at once "
                             "use get_week_games (weekly records) or get_standings"))
                continue
            args, err = picky_tools.validate(fn.get("name", ""), fn.get("arguments"), sch)
            if err:
                errs.append((fn.get("name", "?"), err))
            elif (fn["name"], json.dumps(args, sort_keys=True)) in seen_calls:
                dup.append(fn["name"])
            else:
                seen_calls.add((fn["name"], json.dumps(args, sort_keys=True)))
                jobs.append((fn["name"], args))
        for n in dup:
            msgs.append({"role": "tool", "tool_name": n, "content": json.dumps(
                {"error": "same call already answered above; use that result and reply now"})})
        results = await asyncio.gather(*(asyncio.to_thread(picky_tools.run, D, n, a) for n, a in jobs))
        for (n, a), (ok, out) in zip(jobs, results):
            log.info("tool %s(%s) ok=%s -> %s", n, json.dumps(a)[:160], ok, out[:200])
            corpus += "\n" + out
            if ok:
                used.append((n, a))
            msgs.append({"role": "tool", "tool_name": n, "content": out})
        for n, e in errs:
            log.info("tool call invalid: %s: %s", n, e)
            msgs.append({"role": "tool", "tool_name": n, "content": json.dumps({"error": e})})
        if (errs or dup) and not jobs:
            bad_turns += 1
            if bad_turns > 1:
                log.info("tools: two invalid call turns -> classic")
                return None
    if not used:
        log.info("tools: no successful tool result (text %r) -> classic", text[:80])
        return None
    if not text or _LEAK.search(text):
        return None
    strict = strict_numbers()

    def check(t: str) -> list[str]:
        return bad_numbers(t, corpus) + (you_records(t, corpus, D, sender) if strict else [])
    rail = number_rail.on()

    def claims(t: str) -> list[str]:
        return number_rail.claim_problems(t, D, corpus) if rail else []
    bad, bad_claims = check(text), claims(text)
    if bad or bad_claims:
        log.info("tools: number check failed %s %s -> one repair", bad, bad_claims)
        why = []
        if bad:
            why.append(f"these numbers are not in any tool result or the question: {', '.join(bad)}.")
        if bad_claims:
            why.append(f"these claims don't match the data (a team record, score, rank or ATS split): "
                       f"{'; '.join(bad_claims)}.")
        msgs += [{"role": "assistant", "content": text},
                 {"role": "user", "content": "CHECK FAILED (code): " + " ".join(why) + " Rewrite the reply with "
                  "only numbers from the tool results (or drop them). Send only the corrected text, same voice."}]
        res = await chat_fn(msgs, None, False, 400)
        fixed = _clean((res.get("message") or {}).get("content") or "")
        if not fixed or check(fixed) or claims(fixed) or _LEAK.search(fixed):
            if not rail:
                log.info("tools: repair still bad -> classic")
                return None
            # number rail: drop the sentences that still carry a bad number/claim instead of throwing the answer away
            cands = [t for t in (fixed, text) if t and not _LEAK.search(t)]
            best = None
            for t in cands:
                kept, nbad = number_rail.drop_bad(t, D, corpus, lambda s: bad_numbers(s, corpus) + (
                    you_records(s, corpus, D, sender) if strict else []))
                if kept and (best is None or nbad < best[1]):
                    best = (kept, nbad)
            if not best:
                log.info("tools: repair still bad, the answer sentence itself is wrong -> classic")
                return None
            log.info("tools: repair still bad -> number rail kept %r", best[0][:160])
            text = best[0]
        else:
            text = fixed
    if ground_check.on():  # C2 (eval-only): a small checker on the non-number claims
        async def ground_repair(bad_sents: list[str]) -> str | None:
            res = await chat_fn(msgs + [{"role": "assistant", "content": text}, {
                "role": "user", "content": "CHECK FAILED (checker): these sentences aren't backed by the tool results: "
                + " | ".join(f'"{s[:160]}"' for s in bad_sents) + ". Rewrite the reply keeping only what the tool "
                "results support. Send only the corrected text, same voice."}], None, False, 400)
            fixed = _clean((res.get("message") or {}).get("content") or "")
            if not fixed or _LEAK.search(fixed) or check(fixed) or claims(fixed):
                return None
            return fixed
        text = await ground_check.apply(text, corpus, ground_repair)
    text = privacy_trim(text, D, q)
    if not text:
        log.info("tools: privacy check left no answer -> classic")
        return None
    first, fargs = used[0]
    if first == "league_info":
        kind = picky_tools.LEAGUE_TOPICS.get(fargs.get("topic"), "rules")
    elif first == "team_info":
        kind = picky_tools.TEAM_TOPICS.get(fargs.get("topic"), "sched")
    else:
        kind = TOOL_KIND.get(first, "search")
    return text, f"fact:{kind}"


# ---------------------------------------------------------------- live data
_cache: dict = {}
SEASON_TTL = 600


async def load_ctx(jwt: str, q: str, prev_q: str = "", keep: dict | None = None) -> dict:
    """keep: gets 'key' = this call's chat.ctx_reuse_key (so classic can reuse the ctx for the same ask)."""
    async with httpx.AsyncClient() as c:
        uid = await chat._verify_jwt(c, jwt)
        ctx = await chat.league_ctx(c, jwt, uid, q=q, prev_q=prev_q)
    if ctx.get("error"):
        raise RuntimeError(f"ctx error {ctx.get('error')}")
    if keep is not None:
        keep["key"] = chat.ctx_reuse_key(jwt, uid, q=q, prev_q=prev_q)
    return ctx


async def load_data(jwt: str, q: str, prev_q: str = "", race: tuple | None = None, ctx: dict | None = None) -> dict:
    """The live data dict picky_tools reads: same sources as the harness snapshot (snapshot.py)."""
    if ctx is None:
        ctx = await load_ctx(jwt, q, prev_q)
    async with httpx.AsyncClient() as c:
        season = ctx.get("season")
        hit = _cache.get(("season", season))
        if not hit or time.time() - hit[0] > SEASON_TTL:
            games = await chat._rest_get(
                c, f"all_games?select=GameId,Away,Home,AwayPts,HomePts,winner,line,week,tiebreaker"
                   f"&cfb_season=eq.{season}&picked=eq.true&Status=eq.final&order=week.asc", jwt)
            fids = [g["GameId"] for g in games]
            picks = await chat._rest_get_all(
                c, f"picks?select=team_id,game_id,pick,jackpot&game_id=in.{chat._in_ids(fids)}&order=id.asc",
                jwt) if fids else []
            teams = await chat._rest_get(c, "teams?select=team_id,team_name&is_exhibition=is.false", jwt)
            hit = (time.time(), games, picks, teams)
            _cache[("season", season)] = hit
    _, games, picks, teams = hit
    try:
        import title_games
        feed = await asyncio.to_thread(title_games.feed_games)
    except Exception as e:  # noqa: BLE001
        log.warning("tools: title feed failed: %r", e)
        feed = []
    fh = _cache.get("facts")
    if not fh or time.time() - fh[0] > SEASON_TTL:
        try:
            import fact_pack
            fh = (time.time(), await fact_pack.facts_text())
        except Exception as e:  # noqa: BLE001
            log.warning("tools: fact pack failed: %r", e)
            fh = (time.time(), "")
        _cache["facts"] = fh
    rules = ""
    try:
        import league_rules
        rules = league_rules.current_text() or ""
        rules += "\n" + chat.payout_text(len(ctx.get("teams") or []))
    except Exception:  # noqa: BLE001
        pass
    post, post_picks = await _post_data(jwt, season, teams)
    try:
        import data_feed
        sched = await asyncio.to_thread(data_feed.load) or {}
    except Exception as e:  # noqa: BLE001
        log.warning("tools: data feed failed: %r", e)
        sched = {}
    res, meta = race if race else ({}, {})
    import router

    def fa(kind: str, question: str):
        return router.fact_answer(kind, ctx, question)
    return {"ctx": ctx, "race": res, "race_meta": meta, "feed": feed, "facts": fh[1], "season_games": games,
            "season_picks": picks, "teams": teams, "rules": rules, "now": chat._now_ct_naive(), "fact_answer": fa,
            "post_games": post, "post_picks": post_picks, "schedule": sched}


async def _post_data(jwt: str, season, teams: list[dict]) -> tuple[list[dict], dict]:
    """Postseason board (Army-Navy and other tiebreaker games, playoff pool games: the last regular week on) and the
    picks of ONLY the games that have kicked off (playoff and tiebreaker picks lock and show per game). Picks of a
    game that hasn't started are never even fetched; picky_tools filters again."""
    try:
        async with httpx.AsyncClient() as c:
            rows = await chat._rest_get(
                c, f"all_games?select=GameId,Away,Home,AwayPts,HomePts,line,Status,winner,week,tiebreaker,picked,"
                   f"\"Start (CT)\"&cfb_season=eq.{season}&week=gte.{chat.REGULAR_SEASON_LAST_WEEK}"
                   f"&order=\"Start (CT)\".asc", jwt)
            rows = [g for g in rows or [] if g.get("tiebreaker") or g.get("picked")]
            now = chat._now_ct_naive()
            locked = [g["GameId"] for g in rows if chat._game_is_locked(g, now)]
            pk = await chat._rest_get(c, f"picks?select=team_id,game_id,pick&game_id=in.{chat._in_ids(locked)}",
                                      jwt) if locked else []
    except Exception as e:  # noqa: BLE001
        log.warning("tools: postseason board failed: %r", e)
        return [], {}
    name = {t["team_id"]: t["team_name"] for t in teams or []}
    ok = set(locked)
    picks: dict = {}
    for p in pk or []:
        if p.get("pick") and p["game_id"] in ok and p["team_id"] in name:
            picks.setdefault(p["game_id"], {})[name[p["team_id"]]] = p["pick"]
    post = [{"id": g["GameId"], "start": g.get("Start (CT)"), "away": g["Away"], "home": g["Home"],
             "line": g.get("line"), "status": g.get("Status"), "winner": g.get("winner"), "week": g.get("week"),
             "tiebreaker": bool(g.get("tiebreaker")), "picked": bool(g.get("picked")),
             "away_pts": g.get("AwayPts"), "home_pts": g.get("HomePts")} for g in rows]
    return post, picks


async def reply(*, q: str, sender: str, jwt: str, recent: str, history: list[dict], route, dm: bool,
                charlie: bool = False, race=None) -> tuple[str, str] | None:
    """Live entry: loads data, runs the loop. None = let the classic path answer. race: (results, meta), or an
    async callable for it (awaited only when the tool path really runs). A Supabase failure raises
    HTTPException(502) (the caller's DB-down line), never a classic retry of the same reads."""
    t0 = time.time()
    await check_version()
    prev_q = next((m["content"] for m in reversed(history) if m.get("role") == "user"), "")
    if not in_scope(route) or not shortlist(q, recent, route):
        return None
    keep: dict = {}
    try:
        ctx = await load_ctx(jwt, q, prev_q, keep=keep)
    except httpx.HTTPError as e:
        raise chat.HTTPException(status_code=502, detail="supabase_unreachable") from e
    slot = chat.CTX_REUSE.get()
    snap = None
    if slot is not None:
        try:
            snap = copy.deepcopy(ctx)  # before code_first can touch it
        except Exception as e:  # noqa: BLE001  an uncopyable ctx: classic just reads it again
            log.warning("tools: ctx not reusable: %r", e)
    code = await asyncio.to_thread(code_first, route, ctx, q)
    if code:
        log.info("tools: %s has a code answer -> classic (scope %s)", route.label(), scope())
        if snap is not None:
            slot["ctx"] = (keep["key"], snap)  # classic's league_ctx for this same ask: no second Supabase read
        return None
    if callable(race):
        race = await race()
    try:
        D = await load_data(jwt, q, prev_q, race, ctx=ctx)
    except httpx.HTTPError as e:
        raise chat.HTTPException(status_code=502, detail="supabase_unreachable") from e
    out = await answer(D, q=q, sender=sender, recent=recent, history=history, route=route, dm=dm, charlie=charlie)
    log.info("tools reply (%.0fs): %s", time.time() - t0, (out[1], out[0][:200]) if out else None)
    return out
