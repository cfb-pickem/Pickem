"""Picky's Bowl Mania (bowlmania.html): facts for Picky, read-only.

Charlie, 2026-12-12/13: an opt-in pick'em on every non-CFP bowl AGAINST THE SPREAD (each line locks at noon CT the
day before its game; picks lock at kickoff and are graded against the locked line), $30 buy-in paid to Clam (a league
member, by team name), winner take all; ties broken by Picky's Casino balance, then a coin flip. The rules live in Postgres
(supabase/migrations/*_bowlmania.sql); this module reads bowlmania_board() with the service key (no auth.uid(), so
the function itself hides every pick whose game hasn't kicked off and every paid flag) and turns it into facts.

  wants(q)            a Bowl Mania ask?
  fetch(client)       the board (cached 60 s)
  facts(ctx, view, member)   code-written lines for the tool / the classic path
  note(ctx, q)        the classic path's block

Off switch: PICKY_BOWLMANIA=0. Picky never announces it on his own (Charlie says when).
"""
from __future__ import annotations

import logging
import os
import re
import time

import casino  # the service key lookup (keychain), same as the casino books

log = logging.getLogger("picky.bowlmania")

URL = "https://cfb-pickem.github.io/Pickem/bowlmania.html"
API = "https://vopdioszofwdkwnujtiq.supabase.co/rest/v1/rpc/bowlmania_board"
TTL_S = 60
VIEWS = ["standings", "entrants", "member", "results", "upcoming", "lines", "rules", "link"]
_ASK = re.compile(r"\bbowl[\s-]*mania\b|\bbowl (pick'?em|pool|contest|challenge)\b|\bbowl picks?\b", re.I)

RULES = ("Picky's Bowl Mania: a separate, opt-in contest (not the league pool). Members choose to join on the site; "
         "nobody is signed up automatically. Pick every bowl game AGAINST THE SPREAD; the College Football Playoff "
         "games are NOT part of it. Each bowl's line locks at 12:00 noon Central the day before that game and never "
         "moves after that, even if the market does; before the lock the page shows the current line marked not "
         "final. Picks can be made any time until that game's kickoff, and every pick is graded against the locked "
         "line, even one made before the line locked. Lines end in .5, so there are no pushes. Each pick locks at its "
         "game's kickoff and every pick stays hidden until that kickoff. $30 buy-in, paid to Clam before joining (not "
         "through the site, which doesn't track payment), winner take all. Most covers takes it. Tiebreak 1: Picky's "
         "Casino balance (Picky Bucks), frozen when the last bowl ends. Tiebreak 2: a coin flip seeded by the last "
         "bowl's final score, done once at the end, shown on the page.")

_cache: dict = {"at": 0.0, "snap": None}


def on() -> bool:
    return os.environ.get("PICKY_BOWLMANIA", "1") != "0"


def wants(q: str) -> bool:
    return on() and bool(_ASK.search((q or "").replace("’", "'")))


async def fetch(client=None) -> dict:
    """bowlmania_board() as the service role. Errors come back as {'error': ...}, never raise."""
    if _cache["snap"] is not None and time.time() - _cache["at"] < TTL_S:
        return _cache["snap"]
    import httpx
    key = casino._service_key()
    if not key:
        return {"error": "no_service_key"}
    h = {"apikey": key, "Authorization": f"Bearer {key}", "Content-Type": "application/json"}
    c = client or httpx.AsyncClient()
    try:
        r = await c.post(API, headers=h, json={}, timeout=10)
        r.raise_for_status()
        snap = r.json() or {}
    except Exception as e:  # noqa: BLE001 - any failure: say the books are closed, don't guess
        log.warning("bowlmania fetch failed: %s", e)
        return {"error": "unreachable"}
    finally:
        if client is None:
            await c.aclose()
    _cache.update(at=time.time(), snap=snap)
    return snap


def _kick(ts: str | None) -> str:
    m = re.match(r"(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})", ts or "")
    if not m:
        return "time TBA"
    y, mo, d, h, mi = map(int, m.groups())
    return f"{mo}/{d} {h % 12 or 12}:{mi:02d} {'AM' if h < 12 else 'PM'} CT"


def _short(bowl: str) -> str:
    m = re.search(r"([A-Z][\w'ʻ.-]*\s+)?([A-Z][\w'ʻ.-]*)\s+Bowl\b", bowl or "")
    return m.group(0).strip() if m else (bowl or "")


def _pts(x) -> str:
    return "" if x is None else str(int(x))


def _num(x: float) -> str:
    return f"{float(x):g}"


def line_text(g: dict) -> str | None:
    """"Texas -8.5": favourite and number (line = the home team's number, the pool's convention)."""
    ln, a, h = g.get("line"), g.get("away"), g.get("home")
    if ln is None or not a or not h:
        return None
    ln = float(ln)
    if ln == 0:
        return "Pick'em"
    return f"{h} {_num(ln)}" if ln < 0 else f"{a} -{_num(ln)}"


def pick_text(g: dict, pick: str) -> str:
    """A pick with its own number: "Boise State +20.5"."""
    ln = g.get("line")
    if ln is None or pick not in (g.get("away"), g.get("home")):
        return pick
    n = float(ln) if pick == g.get("home") else -float(ln)
    return f"{pick} {'+' if n > 0 else ''}{_num(n)}"


def _lock_when(ts: str | None) -> str:
    k = _kick(ts)
    return k.replace("12:00 PM", "noon") if k != "time TBA" else "noon the day before"


def line_state(g: dict) -> str:
    lt = line_text(g)
    if not lt:
        return "no line yet"
    if g.get("line_locked"):
        return f"{lt} (locked)"
    return f"{lt} (current line, not final; locks {_lock_when(g.get('line_lock_at'))})"


def _find(snap: dict, member: str | None) -> dict | None:
    if not member:
        return None
    m = member.strip().lower()
    for e in snap.get("entries") or []:
        if (e.get("name") or "").strip().lower() == m:
            return e
    for e in snap.get("entries") or []:
        if m and m in (e.get("name") or "").lower():
            return e
    return None


def standings_lines(snap: dict, n: int = 50) -> list[str]:
    out = []
    ranks = [e.get("rank") for e in snap.get("entries") or []]
    for e in (snap.get("entries") or [])[:n]:
        tie = "T" if ranks.count(e.get("rank")) > 1 else ""
        out.append(f"{tie}{e.get('rank')}. {e.get('name')}: {e.get('wins')}-{e.get('losses')} (max {e.get('max_wins')} "
                   f"wins, casino ${int(e.get('balance') or 0):,})")
    return out


def results_lines(snap: dict, n: int = 6) -> list[str]:
    games = [g for g in snap.get("games") or [] if g.get("final")]
    games.sort(key=lambda g: g.get("kickoff") or "", reverse=True)
    out = []
    for g in games[:n]:
        w = g.get("winner")  # the side that covered the locked line
        a, h, ap, hp = g.get("away"), g.get("home"), g.get("away_pts"), g.get("home_pts")
        if ap is not None and hp is not None and ap != hp:
            su, sl, ws, ls = (a, h, ap, hp) if ap > hp else (h, a, hp, ap)
            score = f"{su} beat {sl} {_pts(ws)}-{_pts(ls)}"
        else:
            score = f"{a} {_pts(ap)}, {h} {_pts(hp)}"
        gid = str(g.get("game_id"))
        got = [e["name"] for e in snap.get("entries") or [] if (e.get("picks") or {}).get(gid) == w]
        missed = [e["name"] for e in snap.get("entries") or [] if e["name"] not in got]
        out.append(f"{_short(g.get('bowl'))}: {score}. Locked line {line_text(g) or 'none'}: {pick_text(g, w)} covered. "
                   f"Got it: {', '.join(got) or 'nobody'}. Missed: {', '.join(missed) or 'nobody'}.")
    return out


def upcoming_lines(snap: dict, n: int = 5) -> list[str]:
    games = [g for g in snap.get("games") or [] if not g.get("final") and not g.get("void")]
    games.sort(key=lambda g: g.get("kickoff") or "")
    return [f"{_short(g.get('bowl'))}: {g.get('away') or 'TBD'} vs {g.get('home') or 'TBD'}, {_kick(g.get('kickoff'))}, "
            f"line {line_state(g)}" + (" (picks locked/under way)" if g.get("locked") and g.get("started", True) else "")
            for g in games[:n]]


def lines_lines(snap: dict) -> list[str]:
    """Every bowl not final yet with its line: locked lines are final, the rest can still move."""
    games = [g for g in snap.get("games") or [] if not g.get("final") and not g.get("void") and g.get("away")]
    games.sort(key=lambda g: g.get("kickoff") or "")
    return [f"{_short(g.get('bowl'))} ({_kick(g.get('kickoff'))}): {line_state(g)}" for g in games]


def member_lines(snap: dict, e: dict) -> list[str]:
    games = {str(g["game_id"]): g for g in snap.get("games") or []}
    picks = []
    for gid, p in sorted((e.get("picks") or {}).items(), key=lambda kv: (games.get(kv[0]) or {}).get("kickoff") or ""):
        g = games.get(gid)
        if not g:
            continue
        mark = (" (covered)" if p == g.get("winner") else " (didn't cover)") if g.get("final") else " (pending)"
        picks.append(f"{_short(g.get('bowl'))}: {pick_text(g, p)}{mark}")
    return [f"{e.get('name')}: rank {e.get('rank')}, {e.get('wins')}-{e.get('losses')}, max {e.get('max_wins')} wins, "
            f"casino ${int(e.get('balance') or 0):,}.",
            "Picks so far (only games that have kicked off are visible): " + ("; ".join(picks) or "none visible yet")]


def facts(ctx: dict | None, view: str = "standings", member: str | None = None) -> str:
    snap = (ctx or {}).get("bowlmania")
    if not snap:
        return "Bowl Mania data isn't loaded for this question. Link: " + URL
    if snap.get("error"):
        return "I can't open the Bowl Mania board right now. Link: " + URL
    t = snap.get("totals") or {}
    ents = snap.get("entries") or []
    head = [RULES, f"Link: {URL}",
            f"Entrants ({len(ents)}): {', '.join(e['name'] for e in ents) or 'nobody yet'}. Pot: ${30 * len(ents)} "
            "if everyone has paid.",
            f"Bowls: {t.get('games', 0)} total, {t.get('done', 0)} final, {t.get('remaining', 0)} left."]
    if snap.get("final"):
        head.append(f"FINAL. Winner: {ents[0]['name'] if ents else 'nobody'}. Coin flip seed: {snap['final'].get('seed')}.")
    body: list[str] = []
    if view == "member":
        e = _find(snap, member)
        body = member_lines(snap, e) if e else [f"{member or 'That member'} hasn't joined Bowl Mania."]
    elif view == "results":
        body = ["Latest finals:"] + (results_lines(snap) or ["none yet"])
    elif view == "upcoming":
        body = ["Next up:"] + (upcoming_lines(snap) or ["no bowls left"])
    elif view == "lines":
        body = ["Lines (home team's spread shown as favourite -N):"] + (lines_lines(snap) or ["no bowls left"])
    elif view in ("rules", "link", "entrants"):
        body = []
    else:
        body = ["Standings:"] + (standings_lines(snap) or ["nobody has joined yet"])
    return "\n".join(head + body + ["Never reveal or guess a pick for a game that hasn't kicked off: it's secret."])


def note(ctx: dict, q: str) -> str:
    """The classic path's block for a Bowl Mania ask."""
    if not wants(q):
        return ""
    view = ("results" if re.search(r"\b(who (got|won)|result|final|beat|cover(ed)?)\b", q or "", re.I)
            else "lines" if re.search(r"\b(line|lines|spread|spreads|favou?red|favou?rite)\b", q or "", re.I)
            else "standings")
    return "BOWL MANIA FACTS (answer only from these, in your own words):\n" + facts(ctx, view)
