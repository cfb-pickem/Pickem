"""
Bowl trivia for Picky (Charlie, 2026-12-09: "Picky's bowl trivia would be fun. Like super obscure knowledge about
bowl history not even the stats."). A running bit under helpful-first, built like the independents card: every
fact comes from the card, never from a model.

The card: server/bowl_trivia.json, ~100 facts (weird origins, defunct bowls, sponsors, trophies, weather, stadium
oddities). Each fact has its bowl, the teams it is ABOUT, era tags, the text Picky says, its sources (a Wikipedia
page plus a second source for the marquee ones) and the exact quote from the fetched source that backs it. Every
fact was checked against a page that was actually fetched on 2026-12-09 (the research kit lives outside the repo:
~/.imessage-claude/delegate-cwd/bowlr: drafts, fetched texts, verify.py, build_card.py). Add a fact = add it there
with its quote, verify, rebuild; test_bowl_trivia.py pins the card's shape (every fact sourced and quoted).

Ways it reaches the group, all code, no model:
  answer(ctx, q)   router fact lane "bowl_trivia" ('bowl trivia?', 'ask a trivia Q', 'fun fact about the Rose Bowl', 'why is it
                   called the Duke's Mayo Bowl'): one card fact, verbatim after a short opener. Any chat. No model
                   voice line (picky_brain.fact_reply skips it), so nothing can be added to it.
  tail(reply, q)   a member names one of this season's bowls in the league group: one card fact about that bowl
                   rides after the real answer, at most once per TAIL_HOURS (rare_bits "bowl_tail").
  bowl_quiz.py     the live multiple-choice question during every bowl / CFP game, and on demand in the league
                   group (12-09, replaced the once-a-day game-day post): each fact's "quiz" (question, answer,
                   3 wrong answers, fun line) is on the card too.
A fact the group has heard isn't repeated until every candidate has been used (state file STATE).

The rail: rail(text, q) runs in humanize.reply (every member send point, after line_rail). A sentence that
names a bowl AND makes a history claim (a year before last season, 'first ever', 'named after', 'used to be',
'sponsored', 'trophy' ...) must match a card fact (its numbers all in the fact, most of its words in the fact) or be
card quiz text word for word (a question, an option, a fun line: in_quiz), else it is dropped; a reply that would go empty gets a real card fact instead. So the model can't send bowl
trivia that isn't on the card, whichever brain wrote it. Schedule talk (who plays in what bowl, when, the line)
has no history marker and passes untouched.

Switches: PICKY_BOWL_TRIVIA=0 (lane, tail and post off; the rail stays), PICKY_BOWL_RAIL=0 (rail off).
State: picky_bowl_trivia.json next to rare_bits' budget file (PICKY_BITS_STATE moves both; PICKY_BOWL_TRIVIA_STATE
overrides), so tests and the suite never use up the live card.
"""

from __future__ import annotations

import datetime as dt
import json
import logging
import os
import random
import re
import sys
import tempfile
import time
import zoneinfo
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))  # the CLI under python3 -I
import rare_bits  # noqa: E402

log = logging.getLogger("picky.bowl_trivia")

HERE = Path(__file__).resolve().parent
CARD_FILE = HERE / "bowl_trivia.json"
FEED_FILE = Path(os.environ.get("PICKY_DATA_FEED", str(HERE / "cache" / "data_feed.json")))
STATE = Path(os.environ.get("PICKY_BOWL_TRIVIA_STATE", str(rare_bits.STATE.parent / "picky_bowl_trivia.json")))
CT = zoneinfo.ZoneInfo("America/Chicago")
POST_MAX = 280            # group_outbox max_chars for a one-text post (a fact must fit one)
TAIL_DAYS_AHEAD = 30      # a bowl counts as "this season's" while its game is in the feed and not over

OPENERS = ("Bowl trivia:", "Deep cut:", "Real one, look it up:", "Here's one:")

# other names a member might use for a card bowl (old sponsor names, nicknames)
ALIASES = {
    "Bacardi Bowl": ["rhumba bowl"], "Mirage Bowl": ["coca-cola classic"],
    "Pasadena Bowl": ["junior rose bowl", "little rose bowl"], "Duke's Mayo Bowl": ["mayo bowl", "belk bowl"],
    "Famous Idaho Potato Bowl": ["potato bowl", "humanitarian bowl"], "Pop-Tarts Bowl": ["blockbuster bowl"],
    "Citrus Bowl": ["tangerine bowl"], "ReliaQuest Bowl": ["outback bowl", "hall of fame bowl"],
    "Salute to Veterans Bowl": ["veterans bowl"], "Cactus Bowl": ["copper bowl", "rate bowl", "cheez-it bowl"],
    "Peach Bowl": ["chick-fil-a bowl"], "Sun Bowl": ["john hancock bowl"],
    "Gasparilla Bowl": ["st. petersburg bowl", "st petersburg bowl"], "Military Bowl": ["eaglebank bowl"],
    "Armed Forces Bowl": ["fort worth bowl"], "Birmingham Bowl": ["papajohns.com bowl"],
    "68 Ventures Bowl": ["godaddy bowl", "dollar general bowl"], "Frisco Bowl": ["miami beach bowl"],
    "First Responder Bowl": ["heart of dallas bowl", "ticketcity bowl"],
    "Frisco Football Classic": ["xbox bowl"], "Boca Raton Bowl": ["bowl of beans"],
    "CFP First Round": ["college football playoff first round", "cfp first-round"],
    "CFP National Championship": ["college football playoff national championship", "cfp national title game"],
}
# bowls whose name is also a school or a state: in passing they count only as "the X Bowl" or with a capital B
# ('the Texas bowl game' is Texas's bowl game, not the Texas Bowl)
AMBIG = {"Texas Bowl", "Arizona Bowl", "Hawaii Bowl", "New Mexico Bowl", "California Bowl", "Liberty Bowl",
         "Oahu Bowl", "Salad Bowl", "Oil Bowl", "Grape Bowl", "Glass Bowl"}

_memo: dict = {"facts": None}


def enabled() -> bool:
    return os.environ.get("PICKY_BOWL_TRIVIA", "1").strip().lower() not in ("0", "off", "false", "no")


def rail_enabled() -> bool:
    return os.environ.get("PICKY_BOWL_RAIL", "1").strip().lower() not in ("0", "off", "false", "no")


def facts() -> list[dict]:
    if _memo["facts"] is None:
        _memo["facts"] = json.loads(CARD_FILE.read_text())["facts"]
    return _memo["facts"]


def facts_by_id() -> dict:
    if "by_id" not in _memo:
        _memo["by_id"] = {f["id"]: f for f in facts()}
    return _memo["by_id"]


def bowls() -> list[str]:
    seen: list[str] = []
    for f in facts():
        if f["bowl"] not in seen:
            seen.append(f["bowl"])
    return seen


# ---- names ---------------------------------------------------------------------------------------------------

def _norm(text: str) -> str:
    return (text or "").replace("ʻ", "").replace("’", "'").replace("‘", "'")


def _name_rx(name: str) -> str:
    toks = re.findall(r"[a-z0-9]+", name.lower().replace("'", ""))
    if toks and toks[-1] in ("bowl", "classic"):
        tail, toks = toks[-1], toks[:-1]
    else:
        tail = ""
    core = r"[\s\-'.]*".join(re.escape(t) for t in toks)
    return rf"\b{core}" + (rf"\s+{tail}\b" if tail else r"\b")


def _rx(bowl: str) -> re.Pattern:
    key = "rx:" + bowl
    if key not in _memo:
        names = [bowl] + ALIASES.get(bowl, [])
        if bowl == "Hawaii Bowl":
            names.append("hawai'i bowl")
        _memo[key] = re.compile("|".join(_name_rx(n) for n in names), re.I)
    return _memo[key]


def bowls_named(text: str, strict: bool = False) -> list[str]:
    """Card bowls the text names. strict (a passing mention): the AMBIG ones only as 'the X Bowl' or 'X Bowl'."""
    t = _norm(text)
    out = []
    for b in bowls():
        for m in _rx(b).finditer(t):
            if strict and b in AMBIG:
                said = m.group(0)
                if not (said.rstrip().endswith("Bowl") or re.search(r"\bthe\s+$", t[:m.start()], re.I)):
                    continue
            out.append(b)
            break
    return out


def _team_rx(team: str) -> re.Pattern:
    key = "team:" + team
    if key not in _memo:
        alt = {"Miami": r"miami(?!\s*\(?\s*(oh|ohio)\b)", "Pittsburgh": r"pittsburgh|pitt", "USC": r"usc|southern cal",
               "Ole Miss": r"ole miss", "LSU": r"lsu", "TCU": r"tcu", "BYU": r"byu", "SMU": r"smu", "UNLV": r"unlv"}
        _memo[key] = re.compile(rf"(?<![\w-])(?:{alt.get(team, re.escape(team))})(?![\w-])", re.I)
    return _memo[key]


def teams_named(text: str) -> list[str]:
    teams = sorted({t for f in facts() for t in f["teams"]}, key=len, reverse=True)
    t, out = _norm(text), []
    for team in teams:
        if _team_rx(team).search(t) and not any(team in o for o in out):  # 'Florida' inside 'Florida State'
            if team == "Florida" and re.search(r"(?i)florida (state|atlantic|international)", t) \
                    and not re.search(r"(?i)\bflorida\b(?! (state|atlantic|international))", t):
                continue
            if team == "Texas" and re.search(r"(?i)texas (tech|a&m|state)", t) \
                    and not re.search(r"(?i)\btexas\b(?! (tech|a&m|state|bowl))", t):
                continue
            out.append(team)
    return out


# ---- this season's games (the data feed) ---------------------------------------------------------------------

def feed_games(path: Path | None = None) -> list[dict]:
    try:
        return json.loads((path or FEED_FILE).read_text()).get("games") or []
    except (OSError, ValueError, AttributeError):
        return []


def _kick(g: dict) -> dt.datetime | None:
    try:
        return dt.datetime.fromisoformat(str(g.get("start")).replace("Z", "+00:00")).astimezone(CT)
    except (TypeError, ValueError):
        return None


def _side(g: dict, k: str) -> str:
    v = g.get(k)
    return (v.get("name") if isinstance(v, dict) else v) or ""


def game_bowl(g: dict) -> str | None:
    """The card bowl a feed game is (its ESPN note names it), else None."""
    hit = bowls_named(g.get("note") or "")
    return hit[0] if hit else None


def season_bowls(now: dt.datetime | None = None, games: list[dict] | None = None) -> list[str]:
    """Card bowls with a game still to come in the feed (the next TAIL_DAYS_AHEAD days)."""
    now = now or dt.datetime.now(CT)
    out = []
    for g in games if games is not None else feed_games():
        k = _kick(g)
        b = game_bowl(g)
        if b and k and not g.get("final") and now - dt.timedelta(hours=5) <= k <= now + dt.timedelta(days=TAIL_DAYS_AHEAD):
            out.append(b)
    return out


# ---- picking (no repeats) ------------------------------------------------------------------------------------

def _state() -> dict:
    try:
        d = json.loads(STATE.read_text())
        return d if isinstance(d, dict) else {}
    except (OSError, ValueError):
        return {}


def _save(d: dict) -> None:
    STATE.parent.mkdir(parents=True, exist_ok=True)
    fd, tmp = tempfile.mkstemp(dir=STATE.parent, prefix=".bowl-", suffix=".json")
    with os.fdopen(fd, "w") as f:
        json.dump(d, f, indent=1)
    os.chmod(tmp, 0o600)
    os.replace(tmp, STATE)


def used() -> dict:
    u = _state().get("used")
    return u if isinstance(u, dict) else {}


def mark_used(fid: str, now: float | None = None) -> None:
    d = _state()
    d.setdefault("used", {})[fid] = time.time() if now is None else now
    _save(d)


def pick(cands: list[dict], rng=random, fresh_only: bool = False, max_len: int | None = None) -> dict | None:
    """An unused candidate at random; when all are used, the one used longest ago (None with fresh_only)."""
    cands = [f for f in cands if max_len is None or len(f["text"]) <= max_len]
    if not cands:
        return None
    u = used()
    fresh = [f for f in cands if f["id"] not in u]
    if fresh:
        return rng.choice(fresh)
    return None if fresh_only else min(cands, key=lambda f: u.get(f["id"], 0))


def opener(f: dict) -> str:
    return OPENERS[sum(map(ord, f["id"])) % len(OPENERS)]


# ---- 1) the fact lane ----------------------------------------------------------------------------------------

_TRIVIA = re.compile(r"\btrivia\b|\bfun facts?\b|\brandom facts?\b|\bdeep cuts?\b|\bdid you know\b|\bobscure\b"
                     r"|\b(weird|crazy|wild|strange|cool|interesting)(est)? (facts?|stories|story|history)\b", re.I)
_BOWLW = re.compile(r"\bbowls?\b", re.I)
_HISTORY_ASK = re.compile(
    r"\b(history|origins?|backstory)\b[^?.!]{0,25}\bbowls?\b|\bbowls?\b[^?.!]{0,30}\b(history|origins?|backstory)\b"
    r"|\bwhy (is|was|'?s) (it|that one|that)? ?called the [\w'’ .&-]{2,30} bowl\b"
    r"|\bwhy (is|was) the [\w'’ .&-]{2,30} bowl called\b"
    r"|\b(tell me|got|know) (something|anything)( \w+)? (about|on) the [\w'’ .&-]{2,30} bowl\b", re.I)
_STATS_ASK = re.compile(r"\b(record|records|stats?|how many|wins?|losses|lost|won|score|odds|line|spread|pick)\b", re.I)


# a plain ask for trivia, no bowl named ('can you ask a Trivia Q', TG 12-16: it went to the brain, which made one up).
# Anchored on a request: a verb or 'got any / another ...' opening a clause or after 'can you', then the thing itself.
# Talk about trivia ('thanks for an accurate trivia question', 'did I get the trivia right?') never matches.
TRIVIA_WORD = r"(?:triv(?:ia|a|ea|ias)|quiz(?:zes)?)"
_ADJ = (r"(?:(?!(?:about|to|for|with|on|from|after|answers?|break|rest|reason|if|when|who|why|how|what|that|is|was|and|or"
        r"|than)\b)[\w'-]+\s+){0,3}")
TRIVIA_THING = rf"(?:(?:an?|some|any|one|two|three|\d|more|another|the|your|my|next|new|this|today'?s)\s+{_ADJ})?{TRIVIA_WORD}"
_WHOM = r"(?:me|us|them|him|her|everybody|everyone|the (?:group|league|chat|boys|guys|fellas|room)|(?!you\b|if\b|about\b|wh|how\b|that\b)[\w'-]+)"
_REQUEST = re.compile(
    r"(?:^\W*|[.,;:!?\n]\s*|\b(?:and|then|please|pls|plz|let'?s|just|go|picky|hey|yo|ok|okay|alright|so|now|time to|bored)\s+"
    r"|\b(?:(?:can|could|would|should|why don'?t|why not|wanna|want|need) (?:you|u|ya|we|picky|i)|(?:you|u|we) should)(?: (?:to|please|just|pls|maybe|also|now))*\s+)"
    r"(?:(?:ask|give|gimme|send|drop|hit|throw|toss|shoot|fire|do|post|run|start|play|have|get|bring|serve|make|try|pull|tell)"
    rf"\s+(?:{_WHOM}\s+(?:up\s+)?(?:with\s+)?)?{TRIVIA_THING}"
    rf"|(?:(?:i|we) (?:want|need)|(?:do )?(?:you|u|ya) (?:got|have)|have you got|got|time for|how about|what about)\s+{TRIVIA_THING}"
    rf"|(?:any|some|more|another|one more|next|new)\s+{_ADJ}{TRIVIA_WORD}"
    r"|(?:quiz|stump) (?:me|us|the (?:group|league|chat|boys|guys)|everyone|everybody))\b"
    r"(?!\W{0,3}(?:(?:questions?|qs?|game|thing)\s+)?(?:answers?|hints?|results?|scores?|standings|leaderboard|points?|reveal|right|wrong"
    r"|correct|harder|easier|better|a rest|is|was|were|are|isn'?t|wasn'?t|sucks?|sucked|yesterday|counts?|work|matter)\b)", re.I)
_BARE = re.compile(rf"^\W*(?:(?:ok|okay|alright|hey|yo|so|and|now|picky|pop|football|cfb|college|league|bowl)\W+)*{TRIVIA_WORD}"
                   r"(?:\W+(?:time|questions?|qs?|round|game|please|pls|plz|now|for (?:me|us)|picky|bro|man|dude|lol))*\W*$", re.I)
_NOT_NOW = re.compile(rf"\b(?:tomorrow|tonight|later|yesterday|every|during|next week|more often|stop|quit)\b"
                      rf"|\b(?:drop|kill|cut|skip|lose) the {TRIVIA_WORD}\b", re.I)
# with a bowl named: talk about the trivia he already sent, not an ask for more
_ABOUT_TRIVIA = re.compile(r"\b(?:wrong|right|correct|incorrect|answers?|guess\w*|hints?|suck\w*|stop|quit|no more|enough|hate"
                           r"|thanks?|thank you|was|were|for you)\b", re.I)


def asks_trivia(q: str) -> bool:
    """A request for a trivia question ('ask a trivia Q', 'trivia time', 'got any trivia?', 'quiz us')."""
    t = _norm(q)
    return bool(_REQUEST.search(t) or _BARE.search(t)) and not _NOT_NOW.search(t)


def wants(q: str) -> bool:
    """An ask for trivia ('can you ask a trivia Q', 'bowl trivia?', 'fun fact about the Rose Bowl', 'Gator Bowl history')."""
    t = _norm(q)
    if asks_trivia(t):
        return True
    if not _BOWLW.search(t):
        return False
    if _TRIVIA.search(t) and not (re.search(rf"\b{TRIVIA_WORD}\b", t, re.I) and _ABOUT_TRIVIA.search(t)):
        return True
    return bool(_HISTORY_ASK.search(t)) and not (_STATS_ASK.search(t) and not re.search(r"\bcalled\b", t, re.I))


_AGAIN = re.compile(
    r"^\W*(?:(?:ok|okay|alright|hey|yo|now|picky|nice|lol|haha|too easy|easy|good one)\W+)*"
    r"(?:(?:can|could) (?:you|u|we|i) )?(?:(?:give|hit|ask|send|drop|shoot|throw|do|get|got|have|any|let'?s do|how about)\s+)?(?:(?:me|us)\s+)?"
    r"(?:with\s+)?(?:another(?: (?:one|question|q))?|one more(?: (?:question|q))?|(?:the )?next (?:one|question|q)|again|more"
    r"|(?:an? )?(?:new|harder|easier|better) (?:one|question|q))"
    r"(?:\W+(?:please|pls|plz|then|now|picky|bro|man|dude|lol|for (?:me|us)))*\W*$", re.I)


def again(q: str, last: str | None) -> bool:
    """'another one' / 'next question' when Picky's last text in this chat was trivia (a question, its reveal, a card
    fact). `last` may be cut short (the watcher sends 300 characters)."""
    last = _norm(last or "")
    return bool(_AGAIN.match(_norm(q))) and (
        "Picky's Bowl Trivia" in last or bool(re.search(r"^Answer: [A-D]\) ", last, re.M))
        or any(_norm(f["text"])[:60] in last for f in facts()))


_ANY_BOWL = re.compile(r"\b(?:the\s+)?((?:[A-Z][\w'’.&-]*\s+){1,3})Bowl\b")


def _unknown_bowl(q: str) -> str | None:
    """A capitalized 'X Bowl' in the text that isn't on the card ('Puerto Rico Bowl'), for the honest miss line."""
    for m in _ANY_BOWL.finditer(_norm(q)):
        name = re.sub(r"^(The|A|What|Which|Any|About|On|Tell|Me)\s+", "", m.group(1).strip() + " Bowl")
        if not bowls_named(name) and len(name) > 6:
            return name
    return None


def candidates(q: str, now: dt.datetime | None = None, games: list[dict] | None = None) -> tuple[list[dict], str]:
    """(facts that fit the text, what they're about). A named bowl wins, then a named team, then today's games,
    then this season's bowls, then the whole card."""
    named = bowls_named(q)
    if named:
        return [f for f in facts() if f["bowl"] in named], named[0]
    teams = teams_named(q)
    if teams:
        hit = [f for f in facts() if set(f["teams"]) & set(teams)]
        return hit, teams[0]
    now = now or dt.datetime.now(CT)
    games = feed_games() if games is None else games
    today = [g for g in games if (_kick(g) or now).date() == now.date() and not g.get("final")]
    for pool in (today, None):
        bs = {game_bowl(g) for g in pool} - {None} if pool is not None else set(season_bowls(now, games))
        ts = {_side(g, k) for g in (pool or []) for k in ("away", "home")}
        hit = [f for f in facts() if f["bowl"] in bs or set(f["teams"]) & ts]
        if hit:
            return hit, ""
    return list(facts()), ""


def answer(ctx: dict | None, q: str, rng=random, now: dt.datetime | None = None,
           games: list[dict] | None = None) -> str | None:
    """The fact lane's whole reply: an opener + one card fact, verbatim. None when the lane is off."""
    if not enabled():
        return None
    q = (q or "").split(" ||| ")[0]
    cands, about = candidates(q, now, games)
    miss = ""
    if not cands:  # named a bowl or team the card has nothing on: say so, then a real one from this season
        miss = f"Nothing in my bowl book on {about}. "
        cands, _ = candidates("", now, games)
    elif not about and (unk := _unknown_bowl(q)):
        miss = f"Nothing in my bowl book on the {unk}. "
    f = pick(cands, rng=rng)
    if not f:
        return None
    mark_used(f["id"])
    log.info("bowl trivia answer: %s", f["id"])
    return f"{miss}{'Here is one I do have:' if miss else opener(f)} {f['text']}"


# ---- 2) the passing-mention tail -----------------------------------------------------------------------------

TAIL_LEADS = ("Random {b} trivia while we're here:", "Since you brought up the {b}:", "{b} deep cut:")


def tail(reply: str, q: str, rng=random, now: dt.datetime | None = None, games: list[dict] | None = None) -> str:
    """`reply` plus one unheard card fact about a bowl of this season the member named (rationed), else unchanged.
    Never on a trivia ask (the lane answered it). Fails open."""
    try:
        if not enabled() or not reply or not reply.strip() or wants(q):
            return reply
        live = set(season_bowls(now, games))
        named = [b for b in bowls_named(q, strict=True) if b in live]
        ts = now.timestamp() if now else None
        if not named or not rare_bits.available("bowl_tail", ts):
            return reply
        if any(f["text"] in reply for f in facts()):
            return reply
        f = pick([x for x in facts() if x["bowl"] in named], rng=rng, fresh_only=True)
        if not f:
            return reply
        lead = rng.choice(TAIL_LEADS).format(b=f["bowl"])
        rare_bits.spend("bowl_tail", ts)
        mark_used(f["id"], ts)
        log.info("bowl trivia tail: %s", f["id"])
        sep = "" if reply.rstrip().endswith((".", "!", "?")) else "."
        return f"{reply.rstrip()}{sep} {lead} {f['text']}"
    except Exception:  # noqa: BLE001 - the bit never blocks a reply
        log.warning("bowl trivia tail failed", exc_info=True)
        return reply


# ---- the rail ------------------------------------------------------------------------------------------------

_SENT = re.compile(r"(?:[^.!?\n]|\.(?=\d)|(?<=\w)\.(?=com\b)|(?<=\bNo)\.(?=\s\d)|(?<=\bvs)\.|(?<=\bSt)\.|(?<=\bDr)\.|(?<=\bJr)\.)+"
                   r"(?:[.!?]+[\"')\]]*)?|[.!?]+[\"')\]]*|\n+")
_HIST = re.compile(
    r"\b(the )?first(-| )(ever|time|bowl game ever|black|edible|indoor|televised|corporate|one ever|team ever)\b"
    r"|\b(first|very first|inaugural)\b(?! round)(?![^.!?;]{0,30}\b(of|this|on|next|in|at|to) (the |this |today'?s? )?"
    r"(season|year|bowl season|slate|day|night|weekend|week|round|playoffs?|cfp|schedule|bowl slate)\b)"
    r" (ever )?(\w+ )?(bowl|game|edition|one)\b"
    r"|\boldest\b|\boriginal(ly)?\b|(?<!was )(?<!were )(?<!been )(?<!being )(?<!is )(?<!are )\bused to (be|have|host|play|call|get|go|sit|run|feature|draw)\b|\bback in\b|\bin (\w+ )?history\b|\bhistory of\b|\bnamed (after|for)\b"
    r"|\b(was|were|got|is) (called|named|renamed|nicknamed|known as)\b|\bnicknamed\b|\brenamed\b|\bsponsor\w*\b"
    r"|\bdefunct\b|\bfolded\b|\btrophy\b|\btradition\w*\b|\blegend\w*\b|\brecord crowd\b"
    r"|\bonly (time|bowl|one ever|game ever)\b|\bnever (been|played|won|appeared|once)\b|\bsince (18|19)\d\d\b"
    r"|\bin the (18|19)\d0s\b|\bcentury\b|\b(decades|years) ago\b|\binvented\b|\bstarted (as|out)\b|\bbegan as\b"
    r"|\bfun fact\b|\btrivia\b|\bdid you know\b|\bdeep cut\b|\bonce (was|had|played|hosted|got)\b", re.I)
_RESULT = re.compile(r"\b(won|beat|lost|tied|defeated|routed|upset|crushed|blew out)\b", re.I)
_YEAR = re.compile(r"(?<![\d-])(1[89]\d\d|20\d\d)(?![\d-])")
_NUM = re.compile(r"\d+(?:\.\d+)?")
_STOP = set("""the a an and or of to in on at for with by from as is was were be been are it its this that these those
then than there their they them he his him she her we our you your i me my so but not no yes just also very about into
over under after before while when what which who whom whose why how all any some one two three four five six seven
eight nine ten got get gets had has have did does do bowl bowls game games team teams year years season played play
plays playing like still even more most much many only once ever back since every each later""".split())


def _words(s: str) -> set:
    return {w for w in re.findall(r"[a-z][a-z'&-]*[a-z]|[a-z]", _norm(s).lower().replace("'s", ""))
            if len(w) > 2 and w not in _STOP}


def history_claim(sent: str, year: int | None = None) -> bool:
    """A sentence that names a bowl and says something about its past."""
    s = _norm(sent)
    if not _BOWLW.search(s):
        return False
    year = year or dt.datetime.now(CT).year
    ys = [int(y) for y in _YEAR.findall(s)]
    old = any(y < year for y in ys) or (year in ys and bool(_RESULT.search(s)))  # 'won the 2026 Rose Bowl' (Jan.)
    return old or bool(_HIST.search(s))


_LEAD = re.compile(r"^\s*(?:bowl trivia[^:]{0,45}|deep cut|real one, look it up|here'?s one|here is one i do have"
                   r"|random [^:]{0,45} trivia while we're here|since you brought up the [^:]{0,45}|[^:]{0,45} deep cut"
                   r"|can't back that one up, so here's a real one|picky'?s bowl trivia[^:\n]{0,45}|answer)\s*:\s*"
                   r"(?:[A-D]\)\s*)?|^\s*[A-D]\)\s*", re.I)


def _qn(s: str) -> str:
    return re.sub(r"[^a-z0-9]+", " ", _norm(s).lower()).strip()


def quiz_strings() -> list[str]:
    """Every card quiz question, option and fun line, normalized (the rail lets these through word for word)."""
    if "quiz" not in _memo:
        out = []
        for f in facts():
            qz = f.get("quiz") or {}
            out += [_qn(x) for x in [qz.get("question"), qz.get("answer"), qz.get("fun"), *(qz.get("wrong") or [])] if x]
        _memo["quiz"] = out
    return _memo["quiz"]


def in_quiz(sent: str) -> bool:
    """The sentence is (a piece of) card quiz text: a question, an option ('B) The 1962 Gotham Bowl'), a fun line."""
    n = _qn(_LEAD.sub("", _norm(sent)))
    return len(n) >= 4 and any(n in x for x in quiz_strings())


def on_card(sent: str, q: str = "") -> bool:
    """The sentence says a card fact (lightly reworded is fine): every number in it is in one fact and most of its
    words are too. Words the member's own text used count as given (they can be quoted back). Picky's own lead-ins
    ('Bowl trivia:', 'Since you brought up the Rose Bowl:') don't count. Card quiz text passes as is (in_quiz)."""
    if in_quiz(sent):
        return True
    s = _LEAD.sub("", _norm(sent))
    nums = set(_NUM.findall(s))
    words, given = _words(s), _words(q)
    named = [t for t in known_teams() if _team_rx(t).search(s) and not _team_rx(t).search(q or "")]
    said = bowls_named(s)
    named += [b for b in said if not _rx(b).search(_norm(q))]
    by_bowl: dict = {}
    for f in facts():
        by_bowl.setdefault(f["bowl"], []).append(f["text"] + " " + f["quote"])
    for f in facts():
        one = _norm(f["text"] + " " + f["quote"] + " " + f["bowl"])
        if any(not (_team_rx(n) if n in _memo.get("teams", ()) else _rx(n)).search(one) for n in named):
            continue  # every team / bowl it names must sit in ONE fact ('... first Gator Bowl, beating Clemson')
        if said and f["bowl"] not in said and not any(_rx(b).search(one) for b in said):
            continue  # a bowl it names, even one the member named, picks the facts (no borrowing another bowl's)
        # its numbers and words may come from that fact or another fact of the same bowl ('Hayes hit Bauman in the
        # 1978 Gator Bowl and was fired the next day' = two Gator Bowl facts)
        src = _norm(" ".join(by_bowl[f["bowl"]]) + " " + f["bowl"])
        if not nums <= set(_NUM.findall(src)):
            continue
        if not words or len(words & (_words(src) | given)) / len(words) >= 0.6:
            return True
    return False


def known_teams() -> tuple:
    """Every team the card or this season's feed names (a reworded fact may not swap one in)."""
    if "teams" not in _memo:
        ts = {t for f in facts() for t in f["teams"]}
        ts |= {_side(g, k) for g in feed_games() for k in ("away", "home")} - {"", "TBD"}
        _memo["teams"] = tuple(sorted(ts, key=len, reverse=True))
    return _memo["teams"]


def rail(text, q: str = "", where: str = "", year: int | None = None):
    """The reply with every off-card bowl-history sentence dropped (see module doc). Non-strings pass through."""
    if not isinstance(text, str) or not text.strip() or not rail_enabled() or not _BOWLW.search(text):
        return text
    out, dropped = [], []
    for m in _SENT.finditer(text):
        s = m.group(0)
        if s.strip() and history_claim(s, year) and not on_card(s, q):
            dropped.append(s.strip())
            continue
        out.append(s)
    if not dropped:
        return text
    res = re.sub(r"[ \t]{2,}", " ", "".join(out)).strip()
    if not re.search(r"\w", res):
        named = bowls_named(text + " " + q)
        f = pick([x for x in facts() if x["bowl"] in named]) if named else None
        res = (f"Can't back that one up, so here's a real one: {f['text']}" if f
               else "Not sure on that bit of bowl history, and I don't make it up.")
    log.warning("bowl rail [%s]: dropped %s", where or "-", " | ".join(d[:120] for d in dropped))
    return res


if __name__ == "__main__":
    import sys
    cmd = sys.argv[1] if len(sys.argv) > 1 else "status"
    if cmd == "status":
        u = used()
        print(f"{len(facts())} facts on {len(bowls())} bowls, {len(u)} used; lane/tail/post "
              f"{'on' if enabled() else 'OFF'}, rail {'on' if rail_enabled() else 'OFF'}; this season's card bowls: "
              f"{', '.join(dict.fromkeys(season_bowls())) or 'none'}")
        print("tail budget free:", rare_bits.available("bowl_tail"))
    elif cmd == "ask":
        print(answer({}, " ".join(sys.argv[2:])))
