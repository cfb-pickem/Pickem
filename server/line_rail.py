"""
Pool-line rail (12-08): every spread a member reply states is checked against the league's real pool lines before
it is sent, whichever brain wrote it. Pure code, no model call. Runs inside humanize.reply (all member send points).

A claim is "<pool team> +/-N", "<team> (+/-N)", "<team> (is) favored by N" or "<team> (is) a N-point favorite/underdog".
It is pinned to a game by its clause (the text between semicolons):
  - "week 6" / "2025 week 1" -> that team's game that week (strict: no game that week = can't be pinned);
  - "this week" / "last week" -> that week's game when the team has one, else as below;
  - otherwise the claim passes if it is that team's pool line in ANY league game (lore lines: "Texas -8.5 lost
    outright 24-27" is a true week-6 fact even with no week in the sentence); if not, it's pinned to the team's game
    this pool week when that game is still open or the sentence names the opponent.
Pinned and wrong -> the number is rewritten to the real pool line. Can't be pinned -> that sentence is dropped. If
every sentence would go, only the bad numbers are dropped instead (never an empty reply).
Left alone (not pool-line claims): market quotes ("market", "Vegas", "ESPN", "DraftKings", "opened", "consensus" ...
next to the claim, or a "total N" in the sentence), postseason talk (bowl / CFP / playoff in the sentence, no week),
teams the league never picked, and an unpinned claim for a team whose next game is a non-pool game in the data feed
(cache/data_feed.json: bowls, CFP, Army-Navy lines move and are quoted from the feed).

Data: all picked + tiebreaker games, every season (one REST read, cached GAMES_TTL). group_chat awaits ensure()
before each send point; with no data yet the rail does nothing (logged once). Every change is logged
(logger picky.line_rail). Off switch: PICKY_LINE_RAIL=0.
"""
from __future__ import annotations

import logging
import os
import json
import re
import time
from pathlib import Path

log = logging.getLogger("picky.line_rail")

GAMES_TTL = 1800.0
FEED_FILE = Path(os.environ.get("PICKY_DATA_FEED", str(Path(__file__).resolve().parent / "cache" / "data_feed.json")))
_STATE: dict = {"games": None, "at": 0.0, "warned": False, "feed": None, "feed_mtime": None}
_MKT = (r"market|vegas|espn|books?|sportsbooks?|opened|opening|consensus|cfbd|draftkings|fanduel|offshore|moved|"
        r"o/u|over/under")
_MARKET_BEFORE = re.compile(rf"\b(?:{_MKT})\b[^.!?;\n]{{0,25}}$", re.I)
_MARKET_AFTER = re.compile(rf"^[^.!?;\n]{{0,30}}?\b(?:{_MKT})\b", re.I)
_MARKET_SENT = re.compile(r"\btotal\s+(?:of\s+)?\d|\(ESPN\b|\bper the market\b", re.I)
_POST = re.compile(r"\b(bowl|cfp|playoff|first round|quarterfinal|semifinal|national (?:title|championship))\b", re.I)
_WEEK = re.compile(r"\b(?:(20\d\d)(?:\s+season)?,?\s+)?week\s+(\d{1,2})\b", re.I)
_SEASON = re.compile(r"\b(20\d\d)\b")
# sentences, newlines kept as their own pieces; a period before a digit (-8.5) never ends one
_SENT = re.compile(r"(?:[^.!?\n]|\.(?=\d)|(?<=\bNo)\.(?=\s\d))+(?:[.!?]+[\"')\]]*)?|[.!?]+[\"')\]]*|\n+")


def enabled() -> bool:
    return os.environ.get("PICKY_LINE_RAIL", "1").strip().lower() not in ("0", "off", "false", "no")


def set_games(rows: list[dict] | None) -> None:
    """Rows as all_games returns them (cfb_season, week, Away, Home, line = the home side's number, AwayPts, HomePts,
    Status); tests call this directly."""
    _STATE["games"] = None if rows is None else [
        {"season": int(r["cfb_season"]), "week": int(r["week"]) if r.get("week") is not None else None,
         "away": r["Away"], "home": r["Home"], "line": None if r.get("line") is None else float(r["line"]),
         "status": r.get("Status"), "picked": bool(r.get("picked", True))}
        for r in rows if r.get("Away") and r.get("Home")]
    _STATE["at"] = time.time()


def stale() -> bool:
    return enabled() and (_STATE["games"] is None or time.time() - _STATE["at"] >= GAMES_TTL)


async def ensure(client, headers: dict, rest: str) -> None:
    """Refresh the games table when stale (an httpx.AsyncClient). A failed read keeps the old table (and waits
    GAMES_TTL / 6 before trying again)."""
    if not stale():
        return
    try:
        r = await client.get(f"{rest}/all_games?select=cfb_season,week,Away,Home,line,Status,picked"
                             "&or=(picked.eq.true,tiebreaker.eq.true)&limit=5000", headers=headers, timeout=5)
        r.raise_for_status()
        set_games(r.json())
    except Exception as e:  # noqa: BLE001
        _STATE["at"] = time.time() - GAMES_TTL * 5 / 6  # next try in ~5 min, not on every reply
        log.warning("line rail: games read failed (%s), keeping %s", str(e)[:120],
                    "the old table" if _STATE["games"] else "no table (rail idle)")


def current(games: list[dict]) -> tuple[int, int | None]:
    """(season, week) the way chat.py picks the pool week: the latest season, its first week with a non-final game,
    else its last week. PICKY_PIN_WEEK (replays) wins."""
    season = max(g["season"] for g in games)
    mine = [g for g in games if g["season"] == season and g["week"] is not None and g.get("picked", True)]
    open_ = sorted(g["week"] for g in mine if (g.get("status") or "").lower() != "final")
    week = open_[0] if open_ else max((g["week"] for g in mine), default=None)
    if os.environ.get("PICKY_PIN_WEEK"):
        week = int(os.environ["PICKY_PIN_WEEK"])
    return season, week


def _side_line(g: dict, team: str) -> float | None:
    if g["line"] is None:
        return None
    return g["line"] if g["home"] == team else -g["line"]


def _fmt(v: float) -> str:
    return "PK" if v == 0 else f"{v:+g}"


def _team_rx(name: str) -> str:
    alts = {name, name.replace("'", ""), re.sub(r"\bState\b", "St", name), re.sub(r"\bState\b", "St.", name)}
    return "(?:" + "|".join(re.escape(a) for a in sorted(alts, key=len, reverse=True)) + ")"


def claims(sent: str, teams: list[str], market_ok: bool = False) -> list[dict]:
    """Spread claims in one sentence: {team, value (signed, for that team), span (of the number), kind}."""
    out = []
    for team in teams:
        t = _team_rx(team)
        pats = [
            ("signed", rf"(?<![\w&]){t}(?!\w)\s*\(?\s*([+-]\s?\d{{1,2}}(?:\.\d)?)(?![\d.]\d|-\d)", 1),
            ("fav", rf"(?<![\w&]){t}(?!\w),?\s+(?:is\s+|are\s+|was\s+|were\s+|as\s+)?(?:still\s+)?favou?red\s+by\s+"
                    rf"(\d{{1,2}}(?:\.\d)?)(?![\d.]\d)", -1),
            ("ptfav", rf"(?<![\w&]){t}(?!\w),?\s+(?:is\s+|are\s+|was\s+|were\s+|as\s+)?an?\s+(\d{{1,2}}(?:\.\d)?)"
                      rf"[- ]point\s+(favou?rite|underdog|dog)", None),
        ]
        for kind, pat, sign in pats:
            for m in re.finditer(pat, sent, re.I):
                raw = m.group(1).replace(" ", "")
                if kind == "ptfav":
                    v = float(raw) * (-1 if m.group(2).lower().startswith("fav") else 1)
                elif kind == "fav":
                    v = -float(raw)
                else:
                    v = float(raw)
                if not market_ok and (_MARKET_BEFORE.search(sent[:m.start()]) or _MARKET_AFTER.search(sent[m.end():])):
                    continue
                out.append({"team": team, "value": v, "span": m.span(1), "kind": kind, "start": m.start()})
    # "Texas -3" inside "North Texas -3": keep the longest team that covers the same number
    out.sort(key=lambda c: (c["span"], -len(c["team"])))
    keep = []
    for c in out:
        if keep and keep[-1]["span"] == c["span"]:
            continue
        keep.append(c)
    return keep


def feed_teams() -> set:
    """Teams with a game in the data feed (bowls, CFP, Army-Navy: lines quoted from the feed), re-read when it changes."""
    try:
        mt = FEED_FILE.stat().st_mtime
    except OSError:
        return _STATE["feed"] or set()
    if _STATE["feed_mtime"] != mt:
        try:
            gs = json.loads(FEED_FILE.read_text()).get("games") or []
            _STATE["feed"] = {x[s]["name"] for x in gs for s in ("away", "home") if (x.get(s) or {}).get("name")}
            _STATE["feed_mtime"] = mt
        except (OSError, ValueError, TypeError, KeyError) as e:
            log.warning("line rail: data feed unreadable: %s", e)
    return _STATE["feed"] or set()


def _pin(sent: str, at: int, season: int, week: int | None) -> tuple[tuple[int, int] | None, bool]:
    """((season, week) a claim at offset `at` is about, strict?): a week mention in its clause (the text between
    semicolons), the first one after the claim, else the last one before it; "this/last week" pins softly."""
    a = sent.rfind(";", 0, at) + 1
    b = sent.find(";", at)
    clause, at = sent[a:len(sent) if b < 0 else b], at - a
    ms = list(_WEEK.finditer(clause))
    m = next((x for x in ms if x.start() >= at), ms[-1] if ms else None)
    if m:
        s = m.group(1) or next((x.group(1) for x in _SEASON.finditer(clause)), None)
        return ((int(s) if s else season), int(m.group(2))), True
    if week is not None and re.search(r"\blast week\b", clause, re.I):
        return (season, week - 1), False
    if week is not None and re.search(r"\bthis week\b", clause, re.I):
        return (season, week), False
    return None, False


def check_sentence(sent: str, games: list[dict], season: int, week: int | None,
                   feed: set | None = None, given: set | None = None) -> tuple[str | None, list[str]]:
    """(fixed sentence, or None = drop it; notes). `given`: (team, value) lines the member's own text stated."""
    teams = sorted({g["away"] for g in games} | {g["home"] for g in games}, key=len, reverse=True)
    cs = claims(sent, teams)
    if not cs or _MARKET_SENT.search(sent):
        return sent, []
    feed = feed_teams() if feed is None else feed
    edits, notes = [], []
    for c in cs:
        if (c["team"], c["value"]) in (given or set()):
            continue  # the member's own number ("if the line was Ohio State -14, who covers?")
        pin, strict = _pin(sent, c["start"], season, week)
        mine = [g for g in games if c["team"] in (g["away"], g["home"])]
        at = [g for g in mine if pin and (g["season"], g["week"]) == pin]
        real = None
        if pin and (strict or at):
            lines = [x for x in (_side_line(g, c["team"]) for g in at) if x is not None]
            if any(abs(x - c["value"]) < 1e-6 for x in lines):
                continue
            if not strict and any(x is not None and abs(x - c["value"]) < 1e-6
                                  for x in (_side_line(g, c["team"]) for g in mine)):
                continue  # "this week" loosely said about a real line from another week
            if len(lines) == 1:
                real = lines[0]
        else:
            if any(x is not None and abs(x - c["value"]) < 1e-6 for x in (_side_line(g, c["team"]) for g in mine)):
                continue  # that team's real pool line in some league game
            if _POST.search(sent):
                continue  # bowl / CFP talk: a market line, not a pool claim
            now = [g for g in mine if (g["season"], g["week"]) == (season, week) and g.get("picked", True)
                   and g["line"] is not None]
            if len(now) == 1 and not _SEASON.search(sent) and (
                    (now[0].get("status") or "").lower() != "final"
                    or re.search(_team_rx(now[0]["home"] if now[0]["away"] == c["team"] else now[0]["away"]), sent, re.I)):
                real = _side_line(now[0], c["team"])
            elif c["team"] in feed:
                continue  # its next game is a non-pool feed game (bowl, CFP, Army-Navy): a quoted market line
        label = f"{c['team']} {_fmt(c['value'])}" + (f" (week {pin[1]}, {pin[0]})" if pin else "")
        if real is None or (c["kind"] != "signed" and (real < 0) != (c["value"] < 0)):
            notes.append(f"dropped: {label} has no matching pool line")
            return None, notes
        new = _fmt(real) if c["kind"] == "signed" else f"{abs(real):g}"
        edits.append((c["span"], new))
        notes.append(f"rewrote {label} -> {_fmt(real)}")
    for (a, b), new in sorted(edits, reverse=True):
        sent = sent[:a] + new + sent[b:]
    return sent, notes


def _strip_numbers(text: str, games: list[dict], season: int, week: int | None, feed: set, given: set) -> str:
    """Last resort (every sentence was bad): drop just the unsupported numbers."""
    out = []
    for m in _SENT.finditer(text):
        s = m.group(0)
        fixed, _ = check_sentence(s, games, season, week, feed, given)
        if fixed is None:
            teams = sorted({g["away"] for g in games} | {g["home"] for g in games}, key=len, reverse=True)
            for c in sorted(claims(s, teams), key=lambda c: c["span"], reverse=True):
                a, b = c["span"]
                if c["kind"] == "signed":
                    s = s[:a].rstrip(" (") + s[b:].lstrip(")")
            fixed = s
        out.append(fixed)
    return "".join(out)


def fix(text, games: list[dict] | None = None, where: str = "", feed: set | None = None, q: str = ""):
    """The reply with every pool-line claim checked (see module doc); a line the member's own text `q` stated is
    theirs to quote back. Non-strings pass through."""
    games = _STATE["games"] if games is None else games
    if not isinstance(text, str) or not text.strip() or not enabled():
        return text
    if not games:
        if not _STATE["warned"]:
            _STATE["warned"] = True
            log.warning("line rail: no games table yet, replies pass unchecked")
        return text
    season, week = current(games)
    feed = feed_teams() if feed is None else feed
    teams = sorted({g["away"] for g in games} | {g["home"] for g in games}, key=len, reverse=True)
    given = {(c["team"], c["value"]) for c in claims(q or "", teams, market_ok=True)}
    out, notes, dropped = [], [], 0
    for m in _SENT.finditer(text):
        s = m.group(0)
        if not s:
            continue
        fixed, n = check_sentence(s, games, season, week, feed, given)
        notes += n
        if fixed is None:
            dropped += 1
            continue
        out.append(fixed)
    if not notes:
        return text
    res = re.sub(r"[ \t]{2,}", " ", "".join(out)).strip()
    if not res:
        res = re.sub(r"[ \t]{2,}", " ", _strip_numbers(text, games, season, week, feed, given)).strip()
    log.warning("line rail [%s]: %s", where or "-", "; ".join(notes))
    return res
