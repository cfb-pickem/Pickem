"""Conference title week facts, in code from caches only (no model, no network per message).

Charlie, 2026-12-03: "Make sure he has full context of all the tiebreaker games this week too."

Every conference championship game on ESPN's schedule (data_feed.json, refreshed by com.pickem.data-feed) that
kicks off between 36 hours ago and 8 days out, joined with the league's own row for it (ctx: this week's pool games
and, since this change, ctx["tiebreaker_games"]): whether it's one of our pool games or a tiebreaker game, the
league line it's graded against, and when its pick locks. Per team: record, conference record, ranking, the season's
path (losses, last three results, ATS) and this season's meeting, from the fact store's team sheets (CFBD,
refreshed by its own jobs); reported injuries from the personnel store; the kickoff forecast from weather.json.
Games drop out on their own 36 hours after kickoff.

The league side: tiebreaker games never count for points; the first regular-season tiebreaker for a tie at the
4th-place cut is conference championship game wins (correct picks on the tiebreaker games, graded against the
league line like pool picks), then Army v Navy, chips, the Celebration Bowl, win % over the last 8, coin flip
(league_rules.md TIEBREAKERS). Tiebreaker picks lock one game at a time at each game's start and stay hidden
until then; other members' tiebreaker picks only ever come from games that have kicked off.

  note(ctx, q)    -> a facts block for chat.py's prompt (and so the fact pack), '' when the question isn't about these
  intent(q)       -> 'tb_list' | 'tb_lock' | 'tb_cut' | 'tb_slots' | None   (router fact lanes, answered verbatim)
  answer(kind, ctx, q) -> the lane's reply text, or None (the full brain answers instead)
  bundle_lines(ctx) -> one compact line per title game, for the fact pack's league bundle
"""

from __future__ import annotations

import datetime as dt
import re
import time
import zoneinfo

CT = zoneinfo.ZoneInfo("America/Chicago")
WINDOW_BACK_S = 36 * 3600     # a game stays in for 36 h after kickoff (results matter for the tiebreaker talk)
WINDOW_AHEAD_S = 8 * 86400
NOTE_CHARS = 3600             # the prompt block's budget (one game in full is ~900 characters)
CUT_SPOTS = 4

CASCADE = ("conference championship game wins (the most tiebreaker picks right this week, graded against the "
           "league line like a pool pick), then the Army v Navy pick, then chips in The Pit, then the Celebration "
           "Bowl pick, then win % over each one's last 8 decided picks, then a coin flip by the commissioner")

_CONF_NOTE = re.compile(r"\b(Conference USA|Sun Belt|Big 12|Pac-12|Mountain West|ACC|MAC|SEC|Big Ten|American) "
                        r"Championship\b")
_CONF_WORDS = (  # (words in a text, the conference as ESPN's note names it)
    (r"sec", "SEC"), (r"big ten|big 10|b1g", "Big Ten"), (r"big 12|big xii|big twelve", "Big 12"), (r"acc", "ACC"),
    (r"pac-?12|pac 12", "Pac-12"), (r"mountain west|mwc", "Mountain West"), (r"mac", "MAC"),
    (r"sun ?belt", "Sun Belt"), (r"american|aac", "American"), (r"c-?usa|conference usa", "Conference USA"))
_CONF_ABBR = {"Conference USA": "C-USA", "Mountain West": "MWC", "American": "AAC"}
CONF_TITLE = re.compile(r"\b(" + "|".join(w for w, _ in _CONF_WORDS) + r")\b(?: conference)?(?: football)?"
                        r" (championship|title|champ|ccg)\b", re.I)

TB_WORD = re.compile(r"\btie ?-?breakers?\b|\btiebreak\w*\b", re.I)
TITLE_WORD = re.compile(r"\b(conference )?(championship|title) (games?|week|weekend|saturday)\b|"
                        r"\bconference (championships?|title games?)\b|\bconf(erence)? champ\w*\b|\bccgs?\b", re.I)
CUT_TIE = re.compile(r"\b(tie|tied|ties|tying)\b[^?.!]{0,25}\b(4th|fourth|cut|cut ?line|last (playoff )?spot|"
                     r"last spot|playoff spot|bubble)\b|\b(4th|fourth|cut ?line|last (playoff )?spot)\b[^?.!]{0,25}"
                     r"\b(tie|tied|ties)\b|\btie for (the )?(4|four|last)\b", re.I)
LOCK_WORD = re.compile(r"\b(lock|locks|locked|locking|due|deadline|close|closes|cutoff|hidden|reveal\w*|see|visible|"
                       r"change)\b", re.I)
LIST_WORD = re.compile(r"\b(what|which|who|list|name|games?|matchups?|slate|lines?|spreads?|when|schedule)\b", re.I)
# 'what are the odds of me going 5 for 5 so far on slots?' (Blinkstradamus 2026-12-05, flub rg-20261205-1: answered
# with a casino slots record). In the pick'em "slots" is the tiebreaker picks (he'd let the slots decide all six), so
# a slots record / odds ask is the tb_slots lane unless it's clearly the casino or the jackpot.
# 'how many tiebreakers are left today' / 'any tiebreaker picks still open' (went to the full rules block)
TB_LEFT = re.compile(r"\b(how many|any|which)\b[^?.!]{0,30}\b(left|remaining|still open|open still|to go|still to pick|"
                     r"not locked|unlocked)\b|\b(left|remaining|still open)\b[^?.!]{0,6}$", re.I)
SLOTS_WORD = re.compile(r"\bslots?\b", re.I)
TB_SLOTS = re.compile(r"\b(tie ?-?breakers?|tiebreak|tb)\s+slots?\b|\bslots?\b[^?.!]{0,20}\b(tie ?-?breakers?|tb)\b", re.I)
SLOTS_CASINO = re.compile(r"\b(casino|chips?|pit|blackjack|jackpot|football|pulls?|pulled|pulling|lever|spins?|"
                          r"machines?|vegas|bankroll|dealer|pops?|popped|progressive)\b|\bslot machine", re.I)
SLOTS_RECORD = re.compile(r"\b(odds|chances?|likel\w*|probab\w*|percent|going|go|gone|went|perfect|sweep|clean|so far|"
                          r"record|how many|right|correct|wrong|hitting|doing|undefeated|unbeaten|streak|graded)\b"
                          r"|\b\d+\s*(for|of|-|/)\s*\d+\b|\bhow('?s| is| are| am)\b", re.I)


# --- loading -------------------------------------------------------------------------------------------------

def _ts(iso) -> float | None:
    import data_feed as DF
    return DF._ts(iso)


def _ct_ts(start) -> float | None:
    """A league "Start (CT)" (naive CT) as epoch seconds."""
    try:
        t = dt.datetime.fromisoformat(str(start))
    except (TypeError, ValueError):
        return None
    return (t.replace(tzinfo=CT) if t.tzinfo is None else t).timestamp()


def conference(g: dict) -> str | None:
    m = _CONF_NOTE.search(g.get("note") or "")
    return m.group(1) if m else None


def _norm(s) -> str:
    import cfbd
    return cfbd.norm(s or "")


def feed_games(d: dict | None = None, now: float | None = None) -> list[dict]:
    """ESPN's conference championship games in the window, kickoff order. [] with no feed."""
    import data_feed as DF
    d = DF.load() if d is None else d
    now = time.time() if now is None else now
    out = []
    for g in (d or {}).get("games") or []:
        if g.get("season_type") != 2 or not conference(g) or DF.is_tbd(g):
            continue
        s = _ts(g.get("start"))
        if s and now - WINDOW_BACK_S <= s <= now + WINDOW_AHEAD_S:
            out.append(g)
    return sorted(out, key=lambda g: g.get("start") or "")


def league_rows(ctx: dict | None) -> list[dict]:
    """This week's league rows for title games: pool games (role 'pool') and tiebreaker games ('tiebreaker')."""
    ctx = ctx or {}
    rows = []
    for g in ctx.get("games_this_week") or []:
        rows.append({**g, "role": "tiebreaker" if g.get("tiebreaker") else "pool"})
    seen = {r.get("id") for r in rows}
    for g in ctx.get("tiebreaker_games") or []:
        if g.get("id") not in seen:
            rows.append({**g, "role": "tiebreaker"})
    return rows


def _league_row(g: dict, rows: list[dict]) -> dict | None:
    for r in rows:
        if str(r.get("id")) == str(g.get("id")):
            return r
    a, h = _norm(g["away"]["name"]), _norm(g["home"]["name"])
    for r in rows:
        if {_norm(r.get("away")), _norm(r.get("home"))} == {a, h}:
            return r
    return None


def games(ctx: dict | None = None, d: dict | None = None, now: float | None = None) -> list[dict]:
    """[{feed game, 'conf', 'league': league row or None}] for every title game in the window."""
    rows = league_rows(ctx)
    return [{**g, "conf": conference(g), "league": _league_row(g, rows)} for g in feed_games(d, now)]


def played_games(d: dict | None = None) -> list[dict]:
    """Every conference title game ESPN has as final, no window: once it's played that race is over."""
    import data_feed as DF
    d = DF.load() if d is None else d
    return [{**g, "conf": conference(g)} for g in (d or {}).get("games") or []
            if g.get("season_type") == 2 and conference(g) and g.get("final")]


def race_over(q: str, d: dict | None = None) -> bool:
    """The text names a conference (any wording, not just '<conf> title game') whose title game is final. Once the
    feed has rolled to bowl games (season_type 3) with no title game left unplayed, every race is over: the feed
    drops the week-15 title games then, so played_games() can't see them (12-08, flub row rg-20261201-2)."""
    import data_feed as DF
    d = DF.load() if d is None else d
    gs = (d or {}).get("games") or []
    if any(g.get("season_type") == 3 for g in gs) and \
            not any(g.get("season_type") == 2 and conference(g) and not g.get("final") for g in gs):
        return any(re.search(rf"\b({words})\b", q or "", re.I) for words, c in _CONF_WORDS)
    done = {g["conf"] for g in played_games(d)}
    return any(c in done and re.search(rf"\b({words})\b", q or "", re.I) for words, c in _CONF_WORDS)


def tiebreaker_games(ctx: dict | None = None, d: dict | None = None, now: float | None = None) -> list[dict]:
    return [g for g in games(ctx, d, now) if (g.get("league") or {}).get("role") == "tiebreaker"]


# --- per team ------------------------------------------------------------------------------------------------

def _sheet(team: str) -> dict:
    try:
        import factstore
        return factstore.team(team) or {}
    except Exception:  # noqa: BLE001 - no store = fewer facts, never a broken reply
        return {}


def _md(iso: str) -> str:
    try:
        d = dt.date.fromisoformat(str(iso)[:10])
    except ValueError:
        return ""
    return f"{d:%b} {d.day}"


def _res(r: dict) -> str:
    w = "W" if (r.get("pts") or 0) > (r.get("opp_pts") or 0) else "L"
    where = "vs" if r.get("home") or r.get("neutral") else "at"
    return f"{w} {r.get('pts')}-{r.get('opp_pts')} {where} {r.get('opp')}"


def _rank(sheet: dict, feed_side: dict) -> str:
    ranks = sheet.get("ranks") or {}
    for k in ("CFP", "AP"):
        if ranks.get(k):
            return f"{k} No. {ranks[k]}"
    return f"No. {feed_side['rank']}" if feed_side.get("rank") else ""


def team_line(name: str, feed_side: dict, conf: str | None, sheet: dict | None = None) -> str:
    """'Liberty (11-1, 8-0 C-USA, No. 22 AP): only loss L 13-20 at James Madison; last 3: ...; 9-3 ATS.'"""
    s = _sheet(name) if sheet is None else sheet
    rec = s.get("record") or feed_side.get("record")
    bits = [b for b in (rec, f"{s['conf_record']} {_CONF_ABBR.get(conf, conf)}" if s.get("conf_record") and conf else "",
                        _rank(s, feed_side)) if b]
    out = f"{name} ({', '.join(bits)})" if bits else name
    res = [r for r in s.get("results") or [] if r.get("pts") is not None and r.get("opp_pts") is not None]
    res.sort(key=lambda r: r.get("date") or "")
    extra = []
    losses = [r for r in res if (r.get("pts") or 0) < (r.get("opp_pts") or 0)]
    if res and not losses:
        extra.append("unbeaten")
    elif 0 < len(losses) <= 3:
        extra.append(("only loss " if len(losses) == 1 else "losses: ") + ", ".join(_res(r) for r in losses))
    if res:
        extra.append("last 3: " + ", ".join(_res(r) for r in res[-3:]))
    ats = s.get("ats_profile") or {}
    ov = ats.get("overall")
    if ov and len(ov) >= 2:
        extra.append(f"{ov[0]}-{ov[1]}" + (f"-{ov[2]}" if len(ov) > 2 and ov[2] else "") + " against the spread")
    return out + (": " + "; ".join(extra) if extra else "") + "."


def meeting_line(a: str, b: str, sheet_a: dict | None = None) -> str:
    """This season's regular-season meeting, from a's sheet (the title game itself isn't final yet)."""
    s = _sheet(a) if sheet_a is None else sheet_a
    hits = [r for r in s.get("results") or [] if _norm(r.get("opp")) == _norm(b) and r.get("pts") is not None]
    if not hits:
        return "They didn't meet in the regular season."
    out = []
    for r in sorted(hits, key=lambda r: r.get("date") or ""):
        won = (r.get("pts") or 0) > (r.get("opp_pts") or 0)
        hi, lo = max(r["pts"], r["opp_pts"]), min(r["pts"], r["opp_pts"])
        site = "neutral site" if r.get("neutral") else (f"at {a}" if r.get("home") else f"at {b}")
        out.append(f"{a if won else b} won {hi}-{lo} on {_md(r.get('date'))} ({site})")
    return "Rematch: " + "; ".join(out) + "."


def injury_bits(team: str, n: int = 2) -> list[str]:
    """Reported out/questionable players (news + ESPN play-by-play, last 10 days); there's no official report."""
    try:
        import data_lane
        import factstore
        rows = [r for r in factstore.player_status(team=team) if r.get("status") in factstore.CAUSE_STATUSES
                and r.get("age_days", 99) <= 10 and data_lane._real_name(r.get("player") or "")]
    except Exception:  # noqa: BLE001
        return []
    rows.sort(key=lambda r: (r.get("status") not in factstore.OUT_STATUSES, r.get("age_days", 99)))
    out, seen = [], set()
    for r in rows:
        k = " ".join(r["player"].lower().split()[:2])
        if k in seen:
            continue
        seen.add(k)
        st = data_lane.INJ_PHRASE.get(r["status"], factstore.STATUS_PHRASE.get(r["status"], r["status"]))
        out.append(f"{r['player']} ({team}) {st}")
        if len(out) >= n:
            break
    return out


def weather_bit(game_id) -> str:
    try:
        import weather
        w = weather.line(game_id)
    except Exception:  # noqa: BLE001
        return ""
    return (w or "").strip()


# --- per game ------------------------------------------------------------------------------------------------

def _league_line(row: dict | None) -> str:
    if not row or row.get("line") is None:
        return ""
    import chat
    return chat.pool_line(row["away"], row["home"], row["line"]).split(" / ")[0]


def market_text(g: dict) -> str:
    """ESPN's market number without a '<team> -N' (that shape means the league line everywhere else):
    'the books are at 8.5 with Georgia favored, total 43.5'."""
    if g.get("fav") in ("home", "away") and g.get("line") is not None:
        s = f"the books are at {abs(float(g['line'])):g} with {g[g['fav']]['name']} favored"
    elif g.get("fav") == "even":
        s = "the books have it a pick'em"
    else:
        return ""
    if g.get("total") is not None:
        s += f", total {g['total']:g}"
    return s


def lock_ts(row: dict | None) -> float | None:
    return _ct_ts((row or {}).get("start"))


def _when(g: dict) -> str:
    import data_feed as DF
    return DF.kickoff_text(g)


def role_text(g: dict) -> str:
    row = g.get("league")
    if not row:
        return "not on our board this week"
    if row["role"] == "pool":
        return "one of our 4 pool games"
    return "a league TIEBREAKER game (never counts for points; that pick locks at this game's own kickoff)"


def header_line(g: dict) -> str:
    import data_lane
    row = g.get("league")
    title = f"{g['conf']} Championship"
    if g.get("final") and g["away"].get("score") is not None:
        s = data_lane.game_text(g, title)
        ll = _league_line(row)
        if row and row.get("winner"):
            s += f" Covered the league line ({ll}): {row['winner']}."
        elif ll:
            s += f" League line was {ll}."
        return s + f" It was {role_text(g)}."
    if g.get("state") == "in":
        return data_lane.game_text(g, title) + f" It's {role_text(g)}."
    s = f"{title}: {data_lane._vs(g)}, {_when(g)}{data_lane._place(g)}"
    if g.get("tv"):
        s += f" on {' / '.join(g['tv'][:2])}"
    s += f". It's {role_text(g)}."
    ll = _league_line(row)
    mk = market_text(g)
    if ll:
        s += f" League line {ll} (locked Tuesday, what picks are graded against)."
    if mk:
        s += f" Market now: {mk} ({g.get('line_by') or 'ESPN'})."
    return s


def game_lines(g: dict) -> list[str]:
    """The whole picture for one title game, a few lines."""
    a, h = g["away"]["name"], g["home"]["name"]
    sa, sh = _sheet(a), _sheet(h)
    out = [header_line(g)]
    out.append("  " + team_line(a, g["away"], g.get("conf"), sa))
    out.append("  " + team_line(h, g["home"], g.get("conf"), sh))
    if not g.get("final"):
        out.append("  " + meeting_line(a, h, sa))
        inj = injury_bits(a) + injury_bits(h)
        if inj:
            out.append("  Reported injuries (no official college report; news + ESPN play-by-play): " + "; ".join(inj) + ".")
        w = weather_bit(g.get("id"))
        if w:
            out.append("  " + w)
    return out


def compact(g: dict) -> str:
    """'MAC: Toledo vs Buffalo, Sat Dec 5 11 AM CT on ESPN, league line Toledo -7.5'."""
    import data_lane
    lab = _CONF_ABBR.get(g["conf"], g["conf"])
    if g.get("final") and g["away"].get("score") is not None:
        s = f"{lab}: {data_lane.game_text(g).rstrip('.')}"
        row = g.get("league") or {}
        return s + (f", covered: {row['winner']}" if row.get("winner") else "")
    s = f"{lab}: {data_lane._vs(g)}, {_when(g)}"
    if g.get("tv"):
        s += f" on {g['tv'][0]}"
    ll = _league_line(g.get("league"))
    return s + (f", league line {ll}" if ll else "")


def bundle_lines(ctx: dict | None, d: dict | None = None, now: float | None = None) -> list[str]:
    gs = games(ctx, d, now)
    if not gs:
        return []
    tb = [g for g in gs if (g.get("league") or {}).get("role") == "tiebreaker"]
    pool = [g for g in gs if (g.get("league") or {}).get("role") == "pool"]
    other = [g for g in gs if not g.get("league")]
    L = ["CONFERENCE TITLE GAMES THIS WEEK (ESPN schedule + the league's board; tiebreaker games never count for "
         "points, each tiebreaker pick locks at its own kickoff; a tie for 4th goes first to the most tiebreaker "
         "picks right):"]
    L += [f"  pool game, {compact(g)}" for g in pool]
    L += [f"  tiebreaker game, {compact(g)}" for g in tb]
    L += [f"  not on our board, {compact(g)}" for g in other]
    return L


# --- the league's tiebreaker picture --------------------------------------------------------------------------

def _now_ct_naive() -> dt.datetime:
    import chat
    return chat._now_ct_naive()


def _locked(row: dict, now_naive: dt.datetime) -> bool:
    try:
        return dt.datetime.fromisoformat(str(row.get("start"))) <= now_naive
    except (TypeError, ValueError):
        return False


def visible_tb_picks(ctx: dict, now_naive: dt.datetime | None = None) -> dict[str, dict]:
    """{team: {game_id: pick}} for tiebreaker picks anyone may see: games that have kicked off, plus the caller's
    own. ctx["tiebreaker_picks"] already comes RLS-filtered; this filters again in code."""
    now_naive = now_naive or _now_ct_naive()
    me = (ctx.get("you") or {}).get("team_name") if (ctx.get("you") or {}).get("team_id") else None
    started = {r["id"] for r in ctx.get("tiebreaker_games") or [] if _locked(r, now_naive) or r.get("winner")}
    out: dict[str, dict] = {}
    for team, plist in (ctx.get("tiebreaker_picks") or {}).items():
        for p in plist or []:
            if p.get("pick") and (p.get("game_id") in started or team == me):
                out.setdefault(team, {})[p["game_id"]] = p["pick"]
    return out


def conf_wins(ctx: dict, now_naive: dt.datetime | None = None) -> dict[str, int]:
    """Correct tiebreaker picks on graded title-week tiebreaker games, per team (all of them visible: graded)."""
    import chat
    graded = {r["id"]: r["winner"] for r in ctx.get("tiebreaker_games") or [] if r.get("winner")}
    if not graded:
        return {}
    vis = visible_tb_picks(ctx, now_naive)
    teams = [r["team"] for r in ctx.get("standings_ytd") or []]
    return {t: sum(1 for gid, w in graded.items() if chat.same_team((vis.get(t) or {}).get(gid), w)) for t in teams}


def _remaining(ctx: dict) -> dict[str, int]:
    """Pool points each member can still add this week: every undecided pool game before the lock; after it,
    only the undecided pool games the member actually picked (all picks are revealed by then)."""
    import chat
    st = ctx.get("standings_ytd") or []
    undecided = {g["id"] for g in ctx.get("games_this_week") or [] if not g.get("tiebreaker") and not g.get("winner")}
    if not chat.week_locked(ctx):
        return {r["team"]: len(undecided) for r in st}
    rp = ctx.get("revealed_picks_this_week") or {}
    return {r["team"]: sum(1 for p in rp.get(r["team"]) or [] if p.get("game_id") in undecided and p.get("pick"))
            for r in st}


def bubble(ctx: dict) -> tuple[int | None, list[str], list[str], int]:
    """(cut points now, teams at the cut now, teams still alive for the last spots (any of them can end up tied
    at the cut), pool points still on the table). Exact: playoff_race.race (members never play each other)."""
    import playoff_race
    st = ctx.get("standings_ytd") or []
    if len(st) < CUT_SPOTS:
        return None, [], [], 0
    pts = {r["team"]: r["w"] for r in st}
    rem = _remaining(ctx)
    res = playoff_race.race(pts, rem, CUT_SPOTS)
    cut = sorted(pts.values(), reverse=True)[CUT_SPOTS - 1]
    at = [r["team"] for r in st if r["w"] == cut]
    left = max(rem.values()) if rem else 0
    if not left:
        n_above = sum(1 for p in pts.values() if p > cut)
        return cut, at, (at if len(at) > CUT_SPOTS - n_above else []), 0
    alive = [r["team"] for r in st if res[r["team"]]["status"] in ("alive", "tiebreaker")]
    return cut, at, alive, left


def cut_lines(ctx: dict, now_naive: dt.datetime | None = None) -> list[str]:
    cut, at, can, left = bubble(ctx)
    if cut is None:
        return []
    tb = ctx.get("tiebreaker_games") or []
    L = [f"TIE AT THE 4TH-PLACE CUT: top {CUT_SPOTS} in season points make the league playoffs. A tie for 4th goes to "
         f"{CASCADE}. This week's tiebreaker picks are the {len(tb) or 'conference title'} tiebreaker games."]
    if left:
        L.append(f"Cut line right now: {cut} points (4th: {', '.join(at)}). With up to {left} pool point"
                 f"{'s' * (left != 1)} left, still alive for the last spots (so any of them can end up tied at the "
                 f"cut): {', '.join(can)}.")
    elif can:
        L.append(f"Pool games are done: tied at the cut with {cut} points: {', '.join(can)}.")
    else:
        L.append(f"Pool games are done: the cut is {cut} points and nobody is tied across it.")
    cw = conf_wins(ctx, now_naive)
    graded = sum(1 for r in tb if r.get("winner"))
    if cw and can:
        L.append(f"Tiebreaker picks right so far ({graded} of {len(tb)} tiebreaker games graded): "
                 + ", ".join(f"{t} {cw.get(t, 0)}" for t in can) + ".")
    elif tb:
        L.append("No tiebreaker game is graded yet, so nobody has a tiebreaker edge yet; everyone's tiebreaker picks "
                 "stay hidden until each game kicks off.")
    return L


def lock_lines(ctx: dict, now_naive: dt.datetime | None = None) -> list[str]:
    """When each tiebreaker pick locks, when the pool picks lock, and the caller's own tiebreaker picks."""
    now_naive = now_naive or _now_ct_naive()
    import chat
    tb = sorted(ctx.get("tiebreaker_games") or [], key=lambda r: str(r.get("start") or ""))
    if not tb:
        return []
    bits = []
    for r in tb:
        state = "locked" if _locked(r, now_naive) else "locks"
        bits.append(f"{r['away']}-{r['home']} {state} {chat._kickoff(r.get('start'))}")
    L = ["TIEBREAKER PICK LOCKS: each tiebreaker pick stays open, hidden from everyone else, until its own game kicks "
         "off, then locks and shows: " + "; ".join(bits) + "."]
    first = ctx.get("week_unlock")
    if first and chat.week_locks_together(ctx.get("current_week")):
        done = str(first) <= now_naive.isoformat()
        L.append(f"Pool picks {'locked' if done else 'all lock'} at the week's first kickoff of any game, "
                 f"tiebreakers included: {chat._kickoff(first)}.")
    me = (ctx.get("you") or {}).get("team_name") if (ctx.get("you") or {}).get("team_id") else None
    if me and ctx.get("tiebreaker_picks") is not None:  # the caller's own status only (a teamless group read: none)
        mine = (visible_tb_picks(ctx, now_naive).get(me) or {})
        open_ = [r for r in tb if not _locked(r, now_naive)]
        missing = [f"{r['away']}-{r['home']}" for r in open_ if r["id"] not in mine]
        L.append(f"The person texting has tiebreaker picks in on {sum(1 for r in tb if r['id'] in mine)} of {len(tb)}"
                 + (f"; still open with no pick: {', '.join(missing)}." if missing else "."))
    return L


# --- routing + answers ---------------------------------------------------------------------------------------

def named_conf_games(q: str, gs: list[dict]) -> list[dict]:
    hit = []
    for m in CONF_TITLE.finditer(q or ""):
        w = m.group(1).lower()
        conf = next(c for words, c in _CONF_WORDS if re.fullmatch(words, w, re.I))
        hit += [g for g in gs if g["conf"] == conf and g not in hit]
    return hit


def named_team_games(q: str, gs: list[dict]) -> list[dict]:
    t = f" {_norm(q)} "
    return [g for g in gs if any(f" {_norm(s['name'])} " in t for s in (g["away"], g["home"]))]


def slots_ask(t: str) -> bool:
    """'how am I doing on my tiebreaker slots', 'odds I go 5 for 5 on slots': the tiebreaker picks, not the casino.
    Outside title week the lane has no tiebreaker games and misses to the full brain (not the slots rules blurb)."""
    if not SLOTS_WORD.search(t) or SLOTS_CASINO.search(t):
        return False
    return bool(TB_SLOTS.search(t) or SLOTS_RECORD.search(t))


def intent(q: str) -> str | None:
    t = (q or "").replace("’", "'")
    if slots_ask(t):
        return "tb_slots"
    if CUT_TIE.search(t) and not re.search(r"\b(cfp|college football playoff|committee)\b", t, re.I):
        return "tb_cut"
    if TB_WORD.search(t):
        if re.search(r"\b(army|navy|celebration|chips?|pit|blackjack|playoffs? tiebreak\w*)\b", t, re.I):
            return None  # the other tiebreakers keep their own lanes / the rules
        if TB_LEFT.search(t):
            return "tb_lock"  # 'how many tiebreakers are left today': which are still open, with the count
        if re.search(r"\b(mean|means|matter|matters|affect|affects|help|hurt|decide|decides)\b", t, re.I) and \
                re.search(r"\b(me|my|us|we|standings|playoffs?|cut|4th|fourth|race)\b", t, re.I):
            return "tb_cut"
        if LOCK_WORD.search(t) and re.search(r"\b(when|what time|time|still|can i|do i|did|is|are|have|has)\b", t, re.I):
            return "tb_lock"
        if re.search(r"\b(what|which|list|name|who)\b[^?.!]{0,30}\btie ?-?breaker games?\b|\btie ?-?breaker games?\b"
                     r"[^?.!]{0,30}\b(this week|this weekend|today|tonight|tomorrow|saturday|friday|schedule|lines?)\b",
                     t, re.I) and not re.search(r"\b(why|how (do|does)|mean|count|worth)\b", t, re.I):
            return "tb_list"
    return None


def _short_kick(start) -> str:
    """'Fri 5 PM' / 'Sat 11 AM' from a league Start (CT)."""
    try:
        t = dt.datetime.fromisoformat(str(start))
    except (TypeError, ValueError):
        return "time TBD"
    return t.strftime("%a %-I:%M %p").replace(":00 ", " ")


def _tag(row: dict, gs: list[dict]) -> str:
    """A tiebreaker row's short name: its conference ('MAC'), else 'Away-Home'."""
    for g in gs:
        if (g.get("league") or {}).get("id") == row.get("id"):
            return _CONF_ABBR.get(g["conf"], g["conf"])
    return f"{row.get('away')}-{row.get('home')}"


def short_list(tb: list[dict]) -> str:
    """'MAC Toledo vs Buffalo (Toledo -7.5) Sat 11 AM' per game: a group text has a 480-character cap."""
    out = []
    for g in tb:
        row = g.get("league") or {}
        lab = _CONF_ABBR.get(g["conf"], g["conf"])
        if g.get("final") and g["away"].get("score") is not None:
            out.append(f"{lab} final" + (f", {row['winner']} covered" if row.get("winner") else ""))
            continue
        ll = _league_line(row)  # 'Liberty -13.5': the favorite leads, the other side follows
        names = [g["away"]["name"], g["home"]["name"]]
        fav = next((n for n in names if ll.startswith(n + " ")), None)
        if fav:
            pair = f"{ll} vs {names[1] if fav == names[0] else names[0]}"
        else:
            pair = f"{names[0]} vs {names[1]}" + (f" ({ll})" if ll else "")
        out.append(f"{lab} {pair} {_short_kick(row.get('start'))}")
    return "; ".join(out)


def answer(kind: str, ctx: dict | None, q: str, d: dict | None = None, now: float | None = None) -> str | None:
    ctx = ctx or {}
    now_naive = (dt.datetime.fromtimestamp(now, CT).replace(tzinfo=None) if now is not None else None)
    if kind == "tb_list":
        tb = tiebreaker_games(ctx, d, now)
        if not tb:
            return None
        return ("This week's tiebreaker games (league lines; no points, each locks at its kickoff): " + short_list(tb) + ".")
    if kind == "tb_lock":
        return lock_answer(ctx, d, now, now_naive, q=q)
    if kind == "tb_cut":
        return cut_answer(ctx, now_naive)
    if kind == "tb_slots":
        return slots_answer(ctx, q, d, now, now_naive)
    return None


def lock_answer(ctx: dict, d: dict | None = None, now: float | None = None,
                now_naive: dt.datetime | None = None, q: str = "") -> str | None:
    """The tiebreaker-lock lane, short (group cap): per-game locks by conference, the pool lock, own status."""
    now_naive = now_naive or _now_ct_naive()
    import chat
    tb = sorted(ctx.get("tiebreaker_games") or [], key=lambda r: str(r.get("start") or ""))
    if not tb:
        return None
    gs = games(ctx, d, now)
    bits = [f"{_tag(r, gs)} {_short_kick(r.get('start'))}" + (" (locked)" if _locked(r, now_naive) else "") for r in tb]
    s = "Each tiebreaker pick locks, and shows, at its own kickoff: " + ", ".join(bits) + "."
    if q and TB_LEFT.search(q):  # 'how many tiebreakers are left': the count first, in code
        open_all = [r for r in tb if not _locked(r, now_naive)]
        s = (f"{len(open_all)} of {len(tb)} tiebreaker picks still open" +
             (f": {', '.join(_tag(r, gs) + ' ' + _short_kick(r.get('start')) for r in open_all)}." if open_all else
              ", they've all locked.") + " " + s)
    first = ctx.get("week_unlock")
    if first and chat.week_locks_together(ctx.get("current_week")):
        done = str(first) <= now_naive.isoformat()
        s += f" Pool picks {'locked' if done else 'lock'} {_short_kick(first)}, the first kickoff of anything."
    me = (ctx.get("you") or {}).get("team_name") if (ctx.get("you") or {}).get("team_id") else None
    if me and ctx.get("tiebreaker_picks") is not None:
        mine = visible_tb_picks(ctx, now_naive).get(me) or {}
        open_ = [r for r in tb if not _locked(r, now_naive) and r["id"] not in mine]
        s += f" You've got {sum(1 for r in tb if r['id'] in mine)} of {len(tb)} in" + (
            f"; still need {', '.join(_tag(r, gs) for r in open_)}." if open_ else ".")
    return s


def _odds(k: int) -> str:
    """k coin flips all landing: '1 in 4 (25%)'."""
    p = 100 / 2 ** k
    return f"1 in {2 ** k} ({p:.0f}%)" if p >= 5 else f"1 in {2 ** k} (about {p:.1f}%)"


def slots_answer(ctx: dict, q: str, d: dict | None = None, now: float | None = None,
                 now_naive: dt.datetime | None = None) -> str | None:
    """The tiebreaker 'slots' record: graded tiebreaker picks right / graded, what's left, and the odds of a clean
    sweep as coin flips (graded against the locked line, and the sides still to play stay hidden till kickoff, so
    no line edge applies). Graded picks only: every one of those games has kicked off, so nothing hidden shows."""
    import chat
    now_naive = now_naive or _now_ct_naive()
    tb = sorted(ctx.get("tiebreaker_games") or [], key=lambda r: str(r.get("start") or ""))
    if not tb:
        return None
    me = (ctx.get("you") or {}).get("team_name") if (ctx.get("you") or {}).get("team_id") else None
    named = [r["team"] for r in ctx.get("standings_ytd") or []
             if r.get("team") and re.search(rf"(?<!\w){re.escape(r['team'])}(?!\w)", q or "", re.I)]
    who = next((t for t in named if t != me), None) or me
    if not who:
        return None
    graded = [r for r in tb if r.get("winner")]
    vis = visible_tb_picks(ctx, now_naive).get(who) or {}
    right = sum(1 for r in graded if chat.same_team(vis.get(r["id"]), r["winner"]))
    hits = [r["winner"] for r in graded if chat.same_team(vis.get(r["id"]), r["winner"])]
    left = [r for r in tb if not r.get("winner")]
    n, total = len(graded), len(tb)
    you, your = ("you're", "your") if who == me else (f"{who}'s", f"{who}'s")
    if not n:
        s = f"None of the {total} tiebreaker games are graded yet, so {your} tiebreaker slots are 0 for 0."
    else:
        s = f"Tiebreaker slots: {you} {right} for {n} so far"
        if hits and right == n and n <= 4:
            s += f" ({', '.join(hits)} all covered)"
        s += "."
    if left:
        gs = games(ctx, d, now)
        today = now_naive.date()
        bits = []
        for r in left:
            try:
                k = dt.datetime.fromisoformat(str(r.get("start")))
                when = (k.strftime("%-I:%M %p").replace(":00 ", " ") if k.date() == today else _short_kick(r.get("start")))
            except (TypeError, ValueError):
                when = "time TBD"
            bits.append(f"{_tag(r, gs)} {'in progress' if _locked(r, now_naive) else when}")
        day = " today" if all(str(r.get("start") or "")[:10] == today.isoformat() for r in left) else ""
        s += f" {len(left)} left{day}: {', '.join(bits)}."
        if right == n:
            m = re.search(r"\b(\d+)\s*(?:for|of|/)\s*(\d+)\b", q or "")
            want = int(m.group(1)) if m and m.group(1) == m.group(2) else None
            odds = []
            if want and n < want < total:
                odds.append(f"{want} for {want} is {_odds(want - n)}")
            odds.append(f"running the table to {total} for {total} is {_odds(len(left))} from here")
            if n:
                odds.append(f"{n} for {n} so far was {_odds(n)} to begin with")
            s += (" Against the spread each one's a coin flip (no line edge: the sides left stay hidden till "
                  "kickoff): " + "; ".join(odds) + ".")
        else:
            s += f" Clean sweep's gone; best case is {right + len(left)} for {total}."
    elif n:
        s += f" That's all {total} graded."
    return s


def cut_answer(ctx: dict, now_naive: dt.datetime | None = None) -> str | None:
    """The tie-for-4th lane: the cascade in a sentence, then the real cut picture (short: group cap)."""
    cut, at, can, left = bubble(ctx)
    if cut is None:
        return None
    tb = ctx.get("tiebreaker_games") or []
    first = (f"most of this week's {len(tb)} tiebreaker picks right (graded vs the league line)" if tb
             else "most conference title game tiebreaker picks right")
    s = (f"A tie for 4th goes to conference title game wins first: {first}. Then the Army-Navy pick, Pit chips, the "
         "Celebration Bowl pick, last-8 win %, coin flip.")
    if left:
        s += (f" Cut's {cut} right now ({', '.join(at) if len(at) <= 3 else f'{len(at)} tied there'}); "
              f"{len(can) if len(can) > 3 else ', '.join(can)}{' of you' if len(can) > 3 else ''} can still end up there.")
    elif can:
        s += f" Tied at the cut with {cut}: {', '.join(can)}."
    cw = conf_wins(ctx, now_naive)
    graded = sum(1 for r in tb if r.get("winner"))
    if cw and can:
        s += f" Tiebreakers right so far ({graded}/{len(tb)} graded): " + ", ".join(f"{t} {cw.get(t, 0)}" for t in can) + "."
    elif tb:
        s += " No tiebreaker game graded yet."
    return s


def sched_text(g: dict, ctx: dict | None) -> str | None:
    """data_lane's answer about one upcoming title game: matchup, kickoff, place, TV, the league line first (what
    picks are graded on) with the market beside it, the league's role, both records. None: data_lane's own text."""
    import data_lane
    gs = [x for x in games(ctx) if str(x.get("id")) == str(g.get("id"))]
    if not gs or gs[0].get("final") or gs[0].get("state") == "in":
        return None
    x = gs[0]
    row = x.get("league")
    if not row:
        return None  # not on our board (or no league context): data_lane's own text
    s = f"{x['conf']} Championship: {data_lane._vs(x)}, {_when(x)}{data_lane._place(x)}"
    if x.get("tv"):
        s += f" on {' / '.join(x['tv'][:2])}"
    s += "."
    ll, mk = _league_line(row), market_text(x)
    if row and ll:
        role = ("one of our pool games" if row["role"] == "pool" else
                "one of our tiebreaker games, never counts for points, that pick locks at its kickoff")
        s += f" League line {ll} ({role}" + (f"; {mk}" if mk else "") + ")."
    elif mk:
        s += f" Not on our board; {mk}."
    recs = []
    for side in (x["away"], x["home"]):
        sh = _sheet(side["name"])
        r = sh.get("record") or side.get("record")
        if r:
            recs.append(f"{side['name']} {r}" + (f" ({sh['conf_record']} in conference)" if sh.get("conf_record") else ""))
    if recs:
        s += " " + " and ".join(recs) + "."
    return s


def note(ctx: dict | None, q: str, d: dict | None = None, now: float | None = None) -> str:
    """The facts block for the prompt: the title games the question names (in full), the tiebreaker slate when it
    asks about tiebreakers or title games generally, the cut picture on tie questions. '' otherwise."""
    ctx = ctx or {}
    t = (q or "").replace("’", "'")
    gs = games(ctx, d, now)
    named = named_conf_games(t, gs)
    if not named and (TITLE_WORD.search(t) or TB_WORD.search(t) or CONF_TITLE.search(t)):
        named = named_team_games(t, gs)
    elif not named:
        named = [g for g in named_team_games(t, gs) if g.get("league")]  # a team in a league title game
    tb_ask = bool(TB_WORD.search(t))
    general = (bool(TITLE_WORD.search(t)) or tb_ask) and not named
    cut = bool(CUT_TIE.search(t)) or bool(tb_ask and re.search(r"\b(me|my|us|we|standings|cut|4th|fourth|playoffs?|"
                                                                r"mean|means|matter|matters|decide|decides)\b", t, re.I))
    lock = tb_ask and bool(LOCK_WORD.search(t) or re.search(r"\b(picks?|when)\b", t, re.I))
    if not (named or general or cut):
        return ""
    now_naive = (dt.datetime.fromtimestamp(now, CT).replace(tzinfo=None) if now is not None else None)
    blocks = []
    if named:
        L = ["CONFERENCE TITLE GAME FACTS (computed from ESPN + the fact store + the league board; copy numbers exactly, "
             "nothing beyond these):"]
        for g in named[:2]:
            L += game_lines(g)
        blocks.append("\n".join(L))
    if general and gs:
        tb = [g for g in gs if (g.get("league") or {}).get("role") == "tiebreaker"]
        pool = [g for g in gs if (g.get("league") or {}).get("role") == "pool"]
        L = []
        if tb:
            L.append("THIS WEEK'S TIEBREAKER GAMES (never count for points): " + "; ".join(compact(g) for g in tb) + ".")
        if pool and not tb_ask:
            L.append("THIS WEEK'S POOL GAMES ARE TITLE GAMES TOO: " + "; ".join(compact(g) for g in pool) + ".")
        if L:
            blocks.append("\n".join(L))
    if lock:
        ll = lock_lines(ctx, now_naive)
        if ll:
            blocks.append("\n".join(ll))
    if cut:
        cl = cut_lines(ctx, now_naive)
        if cl:
            blocks.append("\n".join(cl))
    out, used = [], 0
    for b in blocks:
        if used + len(b) > NOTE_CHARS:
            continue
        out.append(b)
        used += len(b) + 2
    return "\n\n".join(out)


def answer_list(ctx: dict | None, q: str) -> str | None:
    return answer("tb_list", ctx, q)


def answer_lock(ctx: dict | None, q: str) -> str | None:
    return answer("tb_lock", ctx, q)


def answer_cut(ctx: dict | None, q: str) -> str | None:
    return answer("tb_cut", ctx, q)


def answer_slots(ctx: dict | None, q: str) -> str | None:
    return answer("tb_slots", ctx, q)
