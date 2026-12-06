"""Data desk lanes: code answers from data_feed.json (ESPN schedule/results/lines, bowls + CFP), the CFBD leaders it
computes, the fact store's team sheets (record, results, polls) and the personnel store (reported injuries).

  intent(q)            -> 'sched' | 'leaders' | 'team_season' | 'injury_slate' | None   (router.fact_intent)
  answer(kind, ctx, q) -> the reply text, or None (the full brain answers instead)

Every number comes from a cache and goes out with its source and as-of time. Nothing in the cache means None or a
plain "not set yet", never a guess.
"""

from __future__ import annotations

import datetime as dt
import re
import time

import cfbd
import data_feed as DF
import factstore

# --- intents ------------------------------------------------------------------------------------------------

_CONF = (  # (words in the text, ESPN note it maps to)
    (r"sec", r"\bSEC Championship"), (r"big ten|big 10|b1g", r"Big Ten Championship"),
    (r"big 12|big xii|big twelve", r"Big 12 Championship"), (r"acc", r"\bACC Championship"),
    (r"pac-?12|pac 12", r"Pac-12 Championship"), (r"mountain west|mwc", r"Mountain West Championship"),
    (r"mac", r"\bMAC Championship"), (r"sun ?belt", r"Sun Belt Championship"),
    (r"american|aac", r"American Championship"), (r"c-?usa|conference usa", r"Conference USA Championship"),
)
_TITLE = r"(championship|title game|title|champ game|ccg)"
CONF_EVENT = re.compile(rf"\b({'|'.join(w for w, _ in _CONF)})\b(?: conference)?(?: football)? {_TITLE}\b", re.I)
BOWL_EVENT = re.compile(r"\b(?!super\b|toilet\b|cereal\b|salad\b|soup\b|dog\b|fish\b|punch\b|mixing\b|chili\b|rice\b|poke\b|the\b|a\b|any\b|what\b|which\b|their\b|his\b|"
                        r"its\b|that\b|this\b|next\b|first\b|every\b|all\b|my\b|our\b)([a-z][a-z'&.-]+) bowl\b", re.I)
CFP_WORD = r"(cfp|college football playoff|playoffs?|natty|national)"
CFP_ROUND = re.compile(rf"\b{CFP_WORD}\b[^?.!]{{0,30}}\b(first round|1st round|opening round|quarterfinals?|quarters|"
                       rf"semifinals?|semis|national (championship|title)( game)?|title game|championship( game)?|final)\b"
                       rf"|\b(first round|1st round|quarterfinals?|semifinals?|semis)\b[^?.!]{{0,30}}\b{CFP_WORD}\b"
                       r"|\bnational (championship|title) game\b|\bnatty\b", re.I)
CFP_WHEN = re.compile(rf"\bwhen (does|do|is|will)\b[^?.!]{{0,25}}\b(college football playoff|cfp|playoffs?)\b[^?.!]{{0,15}}"
                      r"\b(start|begin|kick off|get going)\b|\b(cfp|college football playoff) (schedule|dates)\b", re.I)
BOWL_SCHED = re.compile(r"\bbowl (season|schedule|games? schedule)\b|\bwhen (do|does|are) (the )?bowls?( games?)? "
                        r"(start|begin)\b|\bwhen (is|are) (the )?bowl games\b", re.I)
CHAMP_WEEK = re.compile(r"\b(conference )?(championship|title) games\b|\bconference (championships|title games?)\b"
                        r"|\bchampionship (week|weekend|saturday)\b|\bccgs?\b", re.I)
ARMY_NAVY = re.compile(r"\barmy[- ](vs\.? )?navy\b|\bnavy[- ](vs\.? )?army\b", re.I)
TEAM_BOWL = re.compile(r"\b(what|which) bowl\b|\bbowl (are|is|will)\b|\bgoing bowling\b|\bbowl game for\b", re.I)
NEXT_GAME = re.compile(r"\bwhen (does|do|is|are|will) ([\w.&' -]{2,30}?) (play|playing|play next|kick ?off|game)\b"
                       r"|\b(next game|play next|playing next)\b|\bwho (does|do|is|are) ([\w.&' -]{2,30}?) "
                       r"(play|playing|face|facing)( next| this week| this weekend| in)?\b", re.I)

ASK_WHEN = re.compile(r"\b(when|what time|what day|what date|kick ?off|start|starts|begin)\b", re.I)
ASK_TV = re.compile(r"\b(channel|tv|network|watch|stream|broadcast|televised)\b", re.I)
ASK_WHERE = re.compile(r"\bwhere\b|\b(stadium|venue|location|city)\b", re.I)
ASK_LINE = re.compile(r"\b(spread|line|lines|odds|favou?red|favorite|underdog|dog|over.?under|o/u|total|vegas)\b", re.I)
# 'who plays faster / better D' compares the teams (unit lane), it doesn't ask who's in the game
ASK_WHO = re.compile(r"\bwho('?s| is| are)?\b[^?.!]{0,12}\b(playing|plays|in it|in the|facing|face|play|matchup)\b"
                     r"(?!\s+(faster|slower|better|worse|harder|tougher|more|less)\b)"
                     r"|\bmatch-?ups?\b|\bopponents?\b|\bwho (is|are|'?s) in\b|\bteams?\b", re.I)
ASK_RESULT = re.compile(r"\bwho won\b|\bfinal score\b|\bscore\b|\bresult\b|\bhow did\b", re.I)
ANALYSIS = re.compile(r"\b(who covers|cover\w*|pick|picks|lean|like|take|taking|value|edge|why|think|thoughts?|"
                      r"read|breakdown|predict\w*|should i|lock|best bet|ats|against the spread)\b", re.I)
LEAGUE_WORDS = re.compile(r"\b(our|my|the pool|pool|league|pick'?em|picks? lock|cut ?line|seeds?)\b", re.I)

NATIONAL = re.compile(r"\b(country|nation|nationally|national|fbs|ncaa|college football|in cfb|all of cfb|in america)\b", re.I)
LEAD_WORD = re.compile(r"\b(leads?|leading|leader|leaders|most|top|best|tops)\b", re.I)
STAT_WORD = re.compile(r"\b(rush\w*|running backs?|rbs?|pass\w*|throw\w*|qbs?|quarterbacks?|receiv\w*|catch\w*|"
                       r"receptions|wrs?|wideouts?|sacks?|tackl\w*|interceptions?|ints|yards|yds|touchdowns?|tds?)\b", re.I)

RECORD_ASK = re.compile(r"\b(what'?s|what is|whats)\s+(.{2,30}?)'?s?'? (record|w-l)\b|\b(.{2,30}?)'?s record\b|^\W*(.{2,30}?) record\W*$"
                        r"|\bhow many (wins|losses|games) (does|do|did|has|have)\b|\bis (.{2,30}?) undefeated\b", re.I)
RESULT_ASK = re.compile(r"\bhow('?d| did) (.{2,30}?) (do|look|play|go)\b(?! on my)|\bdid (.{2,30}?) (win|lose|beat|get beat)\b"
                        r"|\bwhat did (.{2,30}?) do\b", re.I)
RANK_ASK = re.compile(r"\b(where|what) (is|are|'?s) (.{2,30}?) ranked\b|\bis (.{2,30}?) ranked\b|\b(.{2,30}?)'?s? (ranking|rank)\b"
                      r"|\bwhat (is|'?s) (.{2,30}?) ranked\b", re.I)
POLL_LIST = re.compile(r"\b(latest|current|new|this week'?s|the)\s+(cfp|playoff|college football playoff|ap|coaches)\s+"
                       r"(rankings?|poll|top 25|top 10|top 12)\b|\b(cfp|ap|coaches) top (25|10|12|5)\b"
                       r"|\btop (25|10|12|5) (in the )?(cfp|ap|coaches|rankings?|poll)\b", re.I)
SELF_WORDS = re.compile(r"\b(my|i|me|our|we|picky|you|your|ur)\b|\bpicks?\b|\bcover\w*\b|\bspread\b|\bats\b", re.I)

INJURY_ANY = re.compile(r"\binjur\w*\b|\bwho'?s (out|hurt)\b|\bhealth report\b|\bavailability report\b", re.I)
INJURY_SLATE = re.compile(r"\b(any|latest|last[- ]minute|key|big|notable|news|report|updates?|roundup|this week|"
                          r"this weekend|title games?|championship games?|games?)\b", re.I)


def _member_named(t: str) -> bool:
    try:
        import burn_book
        return bool(burn_book._named_team(t))
    except Exception:  # noqa: BLE001
        return False


_teams_memo: dict[str, tuple[float, list[str]]] = {}


def _teams(t: str) -> list[str]:
    hit = _teams_memo.get(t)
    if hit and time.time() - hit[0] < 60:
        return hit[1]
    try:
        out = factstore.teams_in(t)
    except Exception:  # noqa: BLE001
        out = []
    if len(_teams_memo) > 256:
        _teams_memo.clear()
    _teams_memo[t] = (time.time(), out)
    return out


def events_named(t: str) -> bool:
    return bool(CONF_EVENT.search(t) or CFP_ROUND.search(t) or ARMY_NAVY.search(t) or CHAMP_WEEK.search(t) or
                BOWL_EVENT.search(t))


def leaders_kind(t: str) -> str | None:
    """The LEADER_STATS key a national-leader ask wants ('' = a few categories), or None."""
    if not STAT_WORD.search(t) or not LEAD_WORD.search(t):
        return None
    if not NATIONAL.search(t) and not re.search(r"\b(leading|top) (rusher|passer|receiver|tackler|sack)s?\b|"
                                                r"\b(rushing|passing|receiving|sack|tackle|interception) (leader|leaders|title)\b",
                                                t, re.I):
        return None
    if _teams(t) or re.search(r"\b(my|our|picky|you|ur)\b", t, re.I):
        return None
    td = bool(re.search(r"\b(touchdowns?|tds?)\b", t, re.I))
    if re.search(r"\bsacks?\b", t, re.I):
        return "sacks"
    if re.search(r"\btackl", t, re.I):
        return "tackles"
    if re.search(r"\b(interceptions?|ints)\b", t, re.I):
        return "interceptions"
    if re.search(r"\b(rush\w*|running backs?|rbs?|ground)\b", t, re.I):
        return "rushing_td" if td else "rushing_yds"
    if re.search(r"\b(receiv\w*|catch\w*|receptions|wrs?|wideouts?)\b", t, re.I):
        return "receptions" if re.search(r"\b(catches|receptions)\b", t, re.I) and not re.search(r"\byards\b", t, re.I) \
            else ("receiving_td" if td else "receiving_yds")
    if re.search(r"\b(pass\w*|throw\w*|qbs?|quarterbacks?)\b", t, re.I):
        return "passing_td" if td else "passing_yds"
    return ""


def intent(q: str) -> str | None:
    t = (q or "").replace("’", "'").strip()
    if not t:
        return None
    if leaders_kind(t) is not None:  # rules only: no cache = answer() returns None and the full brain answers
        return "leaders"
    if INJURY_ANY.search(t) and INJURY_SLATE.search(t) and not _teams(t) and not re.search(r"\b(qb|quarterback)s?\b", t, re.I) \
            and not re.search(r"\b(my|our)\b", t, re.I):
        return "injury_slate"
    if not ANALYSIS.search(t) and not LEAGUE_WORDS.search(t):
        if events_named(t) and (ASK_WHEN.search(t) or ASK_TV.search(t) or ASK_WHERE.search(t) or ASK_LINE.search(t)
                                or ASK_WHO.search(t) or ASK_RESULT.search(t)):
            return "sched"
        if CFP_WHEN.search(t) or BOWL_SCHED.search(t):
            return "sched"
        named = _teams(t)
        if named and not _member_named(t) and (TEAM_BOWL.search(t) or NEXT_GAME.search(t)):
            return "sched"
    if SELF_WORDS.search(t) and not re.search(r"\branked\b|\branking\b", t, re.I) or _member_named(t):
        return None
    named = _teams(t)
    if POLL_LIST.search(t) and not named and not LEAGUE_WORDS.search(t) and not re.search(r"\b(top (four|4) get|bye|seed)", t, re.I):
        return "team_season"
    if named and not PLAYER_WORDS.search(t) and any(_subject_is_team(rx, t) for rx in (RECORD_ASK, RESULT_ASK, RANK_ASK)):
        return "team_season"
    return None


PLAYER_WORDS = re.compile(r"\b(qbs?|quarterbacks?|backup|starter|rb|wr|te|kicker|coach|offense|defense|o-?line|d-?line|"
                          r"he|him|his|she|her)\b", re.I)


def _subject_is_team(rx: re.Pattern, t: str) -> bool:
    """The ask's subject (the captured words) is itself a school: 'how did the backup look' about Houston isn't."""
    m = rx.search(t)
    if not m:
        return False
    subj = next((g.strip() for g in m.groups() if g and len(g.strip()) > 1 and not re.fullmatch(
        r"(what'?s|what is|whats|where|what|is|are|'?s|do|look|play|go|win|lose|beat|get beat|record|w-l|ranking|rank|"
        r"wins|losses|games|does|did|has|have)", g.strip(), re.I)), None)
    return bool(_teams(subj)) if subj else bool(_teams(t))


# --- answers ------------------------------------------------------------------------------------------------

def answer(kind: str, ctx: dict | None, q: str) -> str | None:
    t = (q or "").replace("’", "'").split(" ||| ")[0]
    fn = {"sched": sched_text, "leaders": leaders_text, "team_season": team_season_text,
          "injury_slate": injury_slate_text}.get(kind)
    return fn(ctx or {}, t) if fn else None


def sched_answer(ctx: dict | None, q: str) -> str | None:
    return answer("sched", ctx, q)


def leaders_answer(ctx: dict | None, q: str) -> str | None:
    return answer("leaders", ctx, q)


def team_season_answer(ctx: dict | None, q: str) -> str | None:
    return answer("team_season", ctx, q)


def injury_slate_answer(ctx: dict | None, q: str) -> str | None:
    return answer("injury_slate", ctx, q)


def _bowl_notes(t: str) -> list[str]:
    d = DF.load() or {}
    words = {m.group(1).lower() for m in BOWL_EVENT.finditer(t)}
    notes = []
    for g in d.get("games") or []:
        n = g.get("note") or ""
        if any(re.search(rf"\b{re.escape(w)}\b[^,]*\bbowl\b|\b{re.escape(w)} bowl\b", n, re.I) for w in words):
            notes.append(n)
    return notes


def _event_games(t: str, d: dict) -> tuple[str, list[dict]]:
    """(label, games) for the event a text names."""
    games = d.get("games") or []
    m = CONF_EVENT.search(t)
    if m:
        w = m.group(1).lower()
        for words, note in _CONF:
            if re.fullmatch(words, w, re.I):
                hit = [g for g in games if re.search(note, g.get("note") or "", re.I)]
                return (hit[0]["note"] if hit else re.sub(r"\\b", "", note)), hit
    if ARMY_NAVY.search(t):
        hit = [g for g in games if {g["away"]["name"], g["home"]["name"]} == {"Army", "Navy"}]
        return "Army-Navy", hit
    if CHAMP_WEEK.search(t) and not CFP_ROUND.search(t):
        hit = [g for g in games if re.search(r"Championship$", g.get("note") or "") and g.get("season_type") == 2]
        return "conference title games", hit
    m = CFP_ROUND.search(t)
    if m:
        s = m.group(0).lower()
        rnd = ("First Round" if re.search(r"first|1st|opening", s) else "Quarterfinal" if "quarter" in s
               else "Semifinal" if "semi" in s else "National Championship")
        hit = [g for g in games if "College Football Playoff" in (g.get("note") or "") and rnd in g["note"]]
        return f"CFP {rnd.lower() if rnd != 'National Championship' else 'national championship'}", hit
    notes = _bowl_notes(t)
    if notes:
        hit = [g for g in games if g.get("note") in notes]
        return _short_note(hit[0]["note"]), hit
    m = BOWL_EVENT.search(t)
    return (f"{m.group(1).title()} Bowl", []) if m else ("", [])


_CONF_NOTE = re.compile(r"\b(Conference USA|Sun Belt|Big 12|Pac-12|Mountain West|ACC|MAC|SEC|Big Ten|American) Championship\b")


def _short_note(n: str) -> str:
    """'College Football Playoff Quarterfinal at the Rose Bowl Presented by Prudential' -> 'Rose Bowl (CFP quarterfinal)';
    'Edward Jones Big 12 Championship' -> 'Big 12 Championship'."""
    c = _CONF_NOTE.search(n or "")
    if c:
        return c.group(0)
    m = re.match(r"College Football Playoff (First Round Game|Quarterfinal|Semifinal|National Championship)"
                 r"(?: at the (.+?))?(?: Presented by .*)?$", n or "")
    if m:
        rnd = {"First Round Game": "first round"}.get(m.group(1), m.group(1).lower())
        if m.group(2):
            bowl = re.sub(r"^(Goodyear|Chick-fil-A|Capital One|Allstate|Vrbo|Playstation|PlayStation|Ford) ", "", m.group(2))
            bowl = re.sub(r" Classic$", "", bowl)
            return f"{bowl} (CFP {rnd})"
        return "CFP national championship" if rnd == "national championship" else f"CFP {rnd} game"
    return re.sub(r" Presented by .*$", "", n or "")


def _vs(g: dict) -> str:
    a, h = g["away"], g["home"]

    def nm(s):
        return f"No. {s['rank']} {s['name']}" if s.get("rank") else s["name"]
    return f"{nm(a)} vs {nm(h)}" if g.get("neutral") else f"{nm(a)} at {nm(h)}"


def _line(g: dict) -> str | None:
    if g.get("fav") in ("home", "away") and g.get("line") is not None:
        s = f"{g[g['fav']]['name']} {g['line']:g}"
    elif g.get("fav") == "even":
        s = "a pick'em"
    else:
        return None
    if g.get("total") is not None:
        s += f", total {g['total']:g}"
    return s


def _place(g: dict) -> str:
    if g.get("venue") and g.get("city"):
        return f" at {g['venue']} ({g['city']})"
    return f" at {g['venue']}" if g.get("venue") else ""


def game_text(g: dict, label: str = "", with_line: bool = True) -> str:
    lab = f"{label}: " if label else ""
    if g.get("final") and g["away"].get("score") is not None:
        a, h = g["away"], g["home"]
        w, l_ = (a, h) if (a.get("winner") or (a["score"] or 0) > (h["score"] or 0)) else (h, a)
        return f"{lab}{w['name']} beat {l_['name']} {w['score']:g}-{l_['score']:g} ({DF.kickoff_text(g).split(',')[0]})."
    if g.get("state") == "in":
        a, h = g["away"], g["home"]
        return f"{lab}{a['name']} {a['score']:g}, {h['name']} {h['score']:g}, {g.get('detail') or 'in progress'}."
    if DF.is_tbd(g):
        return f"{lab}{DF.kickoff_text(g)}{_place(g)}, teams not set yet."
    s = f"{lab}{_vs(g)}, {DF.kickoff_text(g)}{_place(g)}"
    if g.get("tv"):
        s += f" on {' / '.join(g['tv'][:2])}"
    s += "."
    ln = _line(g) if with_line else None
    if ln:
        s += f" Line: {ln}."
    return s


def _compact(g: dict) -> str:
    """'SEC: Texas vs Georgia, Sat 3 PM CT, Georgia -9.5' (one line of a list)."""
    lab = re.sub(r" Championship$", "", _short_note(g.get("note") or ""))
    if g.get("final") or g.get("state") == "in":
        return f"{lab}: {game_text(g).rstrip('.')}"
    k = DF.kickoff_text(g)
    when = k.split(",")[0].split(" ")[0] + "," + k.split(",", 1)[1] if "," in k else k
    ln = _line(g)
    return f"{lab}: {_vs(g)}, {when}" + (f", {ln.split(',')[0]}" if ln else "")


def _src(d: dict) -> str:
    return f"(ESPN, {DF.as_of_text(d)})"


def sched_text(ctx: dict, t: str) -> str | None:
    d = DF.load()
    if not d or not d.get("games"):
        return None
    games = d["games"]
    label, hit = _event_games(t, d) if events_named(t) else ("", [])
    if hit:
        if len(hit) == 1:
            g = hit[0]
            try:  # a conference title game: the league line first, its role, both records (title_games.py)
                import title_games
                tt = title_games.sched_text(g, ctx) if title_games.conference(g) else None
            except Exception:  # noqa: BLE001
                tt = None
            return f"{tt or game_text(g, _short_note(g['note']) or label)} {_src(d)}"
        if all(DF.is_tbd(g) for g in hit):
            days = sorted({DF.kickoff_text(g).split(",")[0] for g in hit}, key=lambda x: hit[0]["start"])
            first, last = DF.kickoff_text(hit[0]).split(",")[0], DF.kickoff_text(hit[-1]).split(",")[0]
            span = first if first == last else f"{first} to {last}"
            return (f"The {label} is {span} ({len(hit)} games); the teams aren't set until the field is picked after "
                    f"championship weekend. {_src(d)}")
        if len(hit) > 4:
            return (f"The {label}: " + "; ".join(_compact(g) for g in hit[:12]) + f". {_src(d)}")
        return " ".join(game_text(g, _short_note(g["note"])) for g in hit[:4]) + f" {_src(d)}"
    if label and not hit:
        return f"I don't see the {label} on ESPN's schedule right now. {_src(d)}"
    if CFP_WHEN.search(t):
        cfp = [g for g in games if "College Football Playoff" in (g.get("note") or "")]
        if not cfp:
            return None
        r1 = [g for g in cfp if "First Round" in g["note"]] or cfp[:1]
        nat = next((g for g in cfp if "National Championship" in g["note"]), None)
        s = f"The CFP starts {DF.kickoff_text(r1[0]).split(',')[0]} with the first round"
        s += (f" ({len(r1)} games through {DF.kickoff_text(r1[-1]).split(',')[0]})" if len(r1) > 1 else "")
        if all(DF.is_tbd(g) for g in r1):
            s += ", teams TBD until the field is set after championship weekend"
        s += "."
        if nat:
            s += f" The national championship is {DF.kickoff_text(nat).split(',')[0]}{_place(nat)}."
        return f"{s} {_src(d)}"
    if BOWL_SCHED.search(t):
        post = [g for g in games if g.get("season_type") == 3]
        if not post:
            return None
        bowls = [g for g in post if "College Football Playoff" not in (g.get("note") or "")]
        s = (f"Bowl season runs {DF.kickoff_text(post[0]).split(',')[0]} ({_short_note(post[0]['note'])}) through "
             f"{DF.kickoff_text(post[-1]).split(',')[0]} ({_short_note(post[-1]['note'])}), {len(bowls)} bowls plus the CFP.")
        tbd = sum(DF.is_tbd(g) for g in post)
        if tbd == len(post):
            s += " No matchups are set yet; they come out after championship weekend."
        elif tbd:
            s += f" {len(post) - tbd} matchups are set so far."
        return f"{s} {_src(d)}"
    named = _teams(t)
    if not named:
        return None
    team = named[0]
    tg = DF.team_games(team, d)
    up = [g for g in tg if not g.get("final")]
    if TEAM_BOWL.search(t):
        post = [g for g in tg if g.get("season_type") == 3]
        if post:
            g = post[0]
            return f"{game_text(g, _short_note(g['note']))} {_src(d)}"
        if all(DF.is_tbd(g) for g in games if g.get("season_type") == 3):
            nxt = f" Next up for {team}: {game_text(up[0], _short_note(up[0]['note']))}" if up else ""
            return f"Bowl matchups aren't out yet; every bowl is still TBD on ESPN's schedule.{nxt} {_src(d)}"
        return f"{team} isn't in any bowl or CFP game on ESPN's schedule. {_src(d)}"
    if up:
        g = up[0]
        return f"{game_text(g, _short_note(g['note']))} {_src(d)}"
    last = [g for g in tg if g.get("final")]
    lr = game_text(last[-1]) if last else _last_result(team, factstore.team(team) or {})
    s = f"{team} has no game on the schedule right now"
    if any(DF.is_tbd(g) for g in games if g.get("season_type") == 3):
        s += " (bowl and CFP matchups aren't set yet)"
    s += "."
    if lr:
        s += f" Last game: {lr}"
    return f"{s} {_src(d)}"


def _fmt_n(v) -> str:
    return f"{v:,}" if isinstance(v, int) else f"{v:g}"


def leaders_text(ctx: dict, t: str) -> str | None:
    d = DF.load() or {}
    lead = d.get("leaders") or {}
    k = leaders_kind(t)
    if k is None or not lead:
        return None
    asof = d.get("leaders_as_of")
    ts = asof if isinstance(asof, (int, float)) else DF._ts(asof)
    when = f", through {dt.datetime.fromtimestamp(ts, DF.CT):%a %b} {dt.datetime.fromtimestamp(ts, DF.CT).day}" if ts else ""
    src = f"(FBS, CFBD season stats{when})"
    if k:
        rows = lead.get(k) or []
        if not rows:
            return None
        n = 5 if re.search(r"\btop (5|five)\b", t, re.I) else 3
        words = DF.LEADER_STATS[k][2]
        top = rows[0]
        tied = [r for r in rows if r[3] == top[3]]
        if len(tied) > 1:
            head = f"Tied for the national lead in {words} at {_fmt_n(top[3])}: " + ", ".join(f"{r[0]} ({r[1]})" for r in tied[:4]) + "."
            rest = [r for r in rows if r[3] != top[3]][:max(0, n - len(tied))]
        else:
            head = f"{top[0]} ({top[1]}) leads the country in {words} with {_fmt_n(top[3])}."
            rest = rows[1:n]
        if rest:
            head += " Next: " + ", ".join(f"{r[0]} ({r[1]}) {_fmt_n(r[3])}" for r in rest) + "."
        return f"{head} {src}"
    parts = []
    for key in ("passing_yds", "rushing_yds", "receiving_yds"):
        rows = lead.get(key) or []
        if rows:
            parts.append(f"{DF.LEADER_STATS[key][2]}: {rows[0][0]} ({rows[0][1]}) {_fmt_n(rows[0][3])}")
    return ("National leaders, " + "; ".join(parts) + f". {src}") if parts else None


def _poll_bits(team: str) -> tuple[list[str], dict]:
    try:
        import polls
        pd = polls.load() or {}
    except Exception:  # noqa: BLE001
        pd = {}
    out = []
    for kind, word in (("CFP", "CFP"), ("AP", "AP"), ("Coaches", "Coaches")):
        p = pd.get(kind) or {}
        r = next((x["rank"] for x in p.get("ranks") or [] if cfbd.norm(x["team"]) == cfbd.norm(team)), None)
        if p.get("ranks"):
            day = _md(p.get("date"))
            out.append(f"No. {r} in the {word} ({day})" if r else f"unranked in the {word} ({day})")
    return out, pd


def _md(iso: str | None) -> str:
    try:
        d = dt.date.fromisoformat(str(iso)[:10])
        return f"{d:%b} {d.day}"
    except ValueError:
        return "latest"


def poll_list_text(t: str) -> str | None:
    try:
        import polls
        pd = polls.load() or {}
    except Exception:  # noqa: BLE001
        return None
    kind = "AP" if re.search(r"\bap\b", t, re.I) else "Coaches" if re.search(r"\bcoaches\b", t, re.I) else "CFP"
    p = pd.get(kind) or {}
    if not p.get("ranks"):
        return None
    m = re.search(r"\btop (25|12|10|5)\b", t, re.I)
    n = int(m.group(1)) if m else (12 if kind == "CFP" else 10)
    rows = p["ranks"][:n]
    return (f"{kind} {'rankings' if kind == 'CFP' else 'poll'} ({_md(p.get('date'))}): "
            + ", ".join(f"{r['rank']}. {r['team']} {r.get('record') or ''}".strip() for r in rows) + ".")


def team_season_text(ctx: dict, t: str) -> str | None:
    named = _teams(t)
    if not named:
        return poll_list_text(t) if POLL_LIST.search(t) else None
    team = named[0]
    sheet = factstore.team(team) or {}
    d = DF.load() or {}
    tg = DF.team_games(team, d)
    finals = [g for g in tg if g.get("final")]
    up = [g for g in tg if not g.get("final")]
    rec = None
    for g in reversed(finals + up[:1]):  # ESPN's record on the newest game is the freshest
        s = g["away"] if cfbd.norm(g["away"]["name"]) == cfbd.norm(team) else g["home"]
        if s.get("record"):
            rec = s["record"]
            break
    rec = rec or sheet.get("record")
    if not rec:
        return None
    cr = sheet.get("conf_record") or ""
    conf = f" ({cr} {sheet.get('conference')})" if cr and cr != "0-0" and sheet.get("conference") and \
        "independent" not in sheet["conference"].lower() else ""
    rec_s = f"{team} is {rec}{conf}."
    polls_, _ = _poll_bits(team)
    rank_s = (f"{team} is " + ", ".join(polls_) + ".") if polls_ else ""
    last_txt = game_text(finals[-1]) if finals else _last_result(team, sheet)
    last_s = f"Last game: {last_txt}" if last_txt else ""
    next_s = f"Next: {game_text(up[0], _short_note(up[0]['note']), with_line=False)}" if up else ""
    if RANK_ASK.search(t) or re.search(r"(rank\w*|poll)\b", t, re.I):
        parts = [rank_s or f"{team} isn't in any poll I have.", rec_s, next_s]
    elif RESULT_ASK.search(t):
        parts = [last_s or "I don't have their last result.", rec_s, rank_s, next_s]
    else:
        parts = [rec_s, rank_s, last_s, next_s]
    parts = [x for x in parts if x]
    src = "CFBD records + ESPN"
    if d.get("fetched_ts"):
        src += f", {DF.as_of_text(d)}"
    return " ".join(parts) + f" ({src})"


def _last_result(team: str, sheet: dict) -> str | None:
    """The team sheet's newest final (CFBD lines rows): 'Ohio State beat Michigan 45-0 (Nov 28).'"""
    res = [r for r in sheet.get("results") or [] if r.get("pts") is not None and r.get("opp_pts") is not None]
    if not res:
        return None
    r = res[-1]
    wl = "beat" if r["pts"] > r["opp_pts"] else "lost to" if r["pts"] < r["opp_pts"] else "tied"
    hi, lo = max(r["pts"], r["opp_pts"]), min(r["pts"], r["opp_pts"])
    return f"{team} {wl} {r['opp']} {hi}-{lo} ({_md(r.get('date'))})."


_NAME_OK = re.compile(r"^[A-Z][A-Za-z'.-]+(?: [A-Z][A-Za-z'.-]+){1,3}$")
_NAME_BAD = {"is", "the", "a", "an", "done", "out", "his", "her", "report", "reports", "per", "source", "sources"}
INJ_PHRASE = {"TBD": "status unclear", "season": "out for the season"}


def _real_name(n: str) -> bool:
    """Personnel rows parsed from headlines can carry junk ('Is Done. Wake'): a plain 2-4 word capitalized name only."""
    if not n or not _NAME_OK.match(n):
        return False
    toks = n.split()
    return not any(x.lower().strip(".") in _NAME_BAD for x in toks) and \
        not any(x.endswith(".") and len(x) > 3 and x not in ("Jr.", "Sr.") for x in toks)


def injury_slate_text(ctx: dict, t: str) -> str | None:
    """'any injury news for this weekend?': reported availability for the week's games (pool games first, then the
    feed's games this week), from the personnel store (news + ESPN play-by-play). There is no official report."""
    d = DF.load() or {}
    now = time.time()
    pairs: list[tuple[str, str]] = []
    for g in ctx.get("games_this_week") or []:
        if g.get("away") and g.get("home"):
            pairs.append((g["away"], g["home"]))
    week = []
    for g in d.get("games") or []:
        s = DF._ts(g.get("start"))
        if s and now - 4 * 3600 < s < now + 8 * 86400 and not g.get("final") and not DF.is_tbd(g):
            week.append(g)
    week.sort(key=lambda g: min(g["away"].get("rank") or 99, g["home"].get("rank") or 99))  # ranked games first
    for g in week:
        p = (g["away"]["name"], g["home"]["name"])
        if p not in pairs:
            pairs.append(p)
    if not pairs:
        return None
    lines, quiet = [], []
    for away, home in pairs[:12]:
        rows = []
        for team in (away, home):
            try:
                rs = factstore.player_status(team=team)
            except Exception:  # noqa: BLE001
                rs = []
            rows += [r for r in rs if r.get("status") in factstore.CAUSE_STATUSES and r.get("age_days", 99) <= 10
                     and _real_name(r.get("player") or "")]
        if rows:
            rows.sort(key=lambda r: (r.get("status") not in factstore.OUT_STATUSES, r.get("age_days", 99)))
            seen, uniq = set(), []
            for r in rows:  # 'Ty Clark III' and 'Ty Clark' are one player
                k = (cfbd.norm(r["team"]), " ".join(re.sub(r"\b(jr|sr|ii|iii|iv)\b\.?", "", r["player"].lower()).split()[:2]))
                if k not in seen:
                    seen.add(k)
                    uniq.append(r)
            rows = uniq
            bits = ", ".join(f"{r['player']} ({r['team']}) "
                             f"{INJ_PHRASE.get(r['status'], factstore.STATUS_PHRASE.get(r['status'], r['status']))}"
                             for r in rows[:2])
            lines.append(f"{away}-{home}: {bits}")
        else:
            quiet.append(f"{away}-{home}")
    head = "No official injury report in college football, so this is what's been reported (news + ESPN play-by-play, last 10 days):"
    if not lines:
        return f"{head} nothing out or questionable for this week's games."
    s = head + " " + "; ".join(lines[:5]) + "."
    more = len(lines) - 5
    if more > 0:
        s += f" Reports on {more} more game{'s' if more > 1 else ''} if you name one."
    elif quiet:
        s += f" Nothing reported for {len(quiet)} other game{'s' if len(quiet) > 1 else ''}."
    return s
