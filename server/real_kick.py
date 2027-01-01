"""
Games whose picks lock when they really kick off, not at "Start (CT)" (js/kickoff.js REAL_KICK_GAMES, migration
20270101210000; Charlie 2027-01-01: Texas-Wake Forest). Past the scheduled minute the database decides, and Picky asks
it (picks_open_for_game) instead of working it out again. No answer = not known to be locked: picks stay hidden and he
doesn't claim a lock. Every other game, and these before their scheduled start: nothing here applies, nothing is asked.

  waiting(game_id, start, status, now)  the lock checks (chat._game_is_locked, group_posts.League, picky_tools._kicked)
  answer(q)                             'can I still change my Texas pick?' while one is waiting: written in code
"""
from __future__ import annotations

import datetime as dt
import logging
import re
import time
import zoneinfo

import httpx

log = logging.getLogger("picky.real_kick")
CT = zoneinfo.ZoneInfo("America/Chicago")
GAMES = {401874321: ("Texas", "Wake Forest")}  # test_real_kick.py keeps it equal to the site's list
TTL_S = 10
TIMEOUT_S = 3
_said: dict = {}  # (game, start) -> (when asked, True open | False locked | None no answer)


def _rpc(game_id: int):
    import chat
    r = httpx.post(f"{chat.REST}/rpc/picks_open_for_game", json={"p_game_id": game_id}, timeout=TIMEOUT_S,
                   headers={"apikey": chat.SUPABASE_ANON, "Authorization": f"Bearer {chat.SUPABASE_ANON}"})
    r.raise_for_status()
    return r.json()


def picks_open(game_id: int, start: str) -> bool | None:
    """The database's answer, at most TTL_S old; locked is for good (until the game gets a new start time)."""
    key = (game_id, start)
    at, val = _said.get(key, (None, None))
    if val is False or (at is not None and time.monotonic() - at < TTL_S):
        return val
    try:
        val = _rpc(game_id)
        val = val if isinstance(val, bool) else None
    except Exception as e:  # noqa: BLE001 - no answer = hidden, and no claim
        log.warning("picks_open_for_game(%s): no answer: %r", game_id, e)
        val = None
    _said[key] = (time.monotonic(), val)
    return val


def waiting(game_id, start, status, now: dt.datetime) -> bool:
    """One of these games, past its scheduled start, that the database hasn't said is locked."""
    try:
        gid = int(game_id)
        if gid not in GAMES or str(status or "").lower() == "final":
            return False
        t = dt.datetime.fromisoformat(str(start).replace("Z", ""))
    except (TypeError, ValueError):
        return False
    t = t.replace(tzinfo=CT) if t.tzinfo is None else t
    now = now.replace(tzinfo=CT) if now.tzinfo is None else now
    return now >= t and picks_open(gid, t.isoformat()) is not False


_LOCK_Q = re.compile(r"\b(un)?lock(s|ed|ing)?\b|\bdeadline\b|\btoo late\b|\b(still )?open\b"
                     r"|\b(can|could|may) (i|we|anyone|anybody|somebody|people) (still )?(pick|change|switch|flip|edit|submit)\b"
                     r"|\bstill (pick|change|switch|flip|make|edit|submit)\b|\btime to (pick|change|switch|flip)\b", re.I)
_PICK_Q = re.compile(r"\bpicks?\b|\brose bowl\b|\btoo late to\b", re.I)  # or one of the two teams
_LINES_Q = re.compile(r"\b(lines?|spreads?)\b|\block of the\b|\b(your|ur|best) lock\b", re.I)


def _line(game_id: int, start: str) -> str:
    name = "-".join(GAMES[game_id])
    if picks_open(game_id, start):
        return (f"{name} picks are still open. It locks when the game really kicks off, not at the scheduled time, "
                "and everybody's picks stay hidden till then.")
    return (f"I can't check right now whether {name} has locked. The picks page knows. "
            "Until I can, everybody's picks stay hidden in here.")


def plain(games: list[dict], now: dt.datetime) -> str | None:
    """answer()'s words for the lock lane, from its chat ctx rows."""
    for g in games or []:
        if waiting(g.get("id"), g.get("start"), "final" if g.get("winner") else g.get("status"), now):
            t = dt.datetime.fromisoformat(str(g["start"]).replace("Z", ""))
            return _line(int(g["id"]), (t.replace(tzinfo=CT) if t.tzinfo is None else t).isoformat())
    return None


def note(games: list[dict], now: dt.datetime) -> str:
    """One prompt line while a game (chat ctx rows) is waiting, so the model doesn't call it locked; else ''."""
    names = [f"{g['away']} at {g['home']}" for g in games or []
             if waiting(g.get("id"), g.get("start"), "final" if g.get("winner") else g.get("status"), now)]
    return (f"NOT LOCKED as far as we know: {', '.join(names)}. It locks at its real kickoff, which hasn't been confirmed, "
            "whatever the scheduled time says. Never say it's locked or that it has kicked off, and never say who anybody "
            "picked in it, you included.") if names else ""


def answer(q: str, games: list[dict] | None = None, now: dt.datetime | None = None) -> str | None:
    """The reply to a question about the lock while one of these games is past its scheduled start, else None."""
    if not _LOCK_Q.search(q or "") or _LINES_Q.search(q or ""):
        return None
    import factstore
    import group_posts as gp
    now = now or dt.datetime.now(CT)
    named = set(factstore.teams_in(q))
    if not (_PICK_Q.search(q) or named & {t for ts in GAMES.values() for t in ts}):
        return None
    for g in games if games is not None else _rows():
        teams = GAMES.get(int(g["GameId"]))
        if not teams or (named and not named & set(teams)) or gp.is_final(g) \
                or not waiting(g["GameId"], g.get("Start (CT)"), g.get("Status"), now):
            continue
        return _line(int(g["GameId"]), gp.kick(g).isoformat())
    return None


_rows_said: dict = {}
FALLBACK = {"GameId": 401874321, "Status": "scheduled", "Start (CT)": "2027-01-02T15:00:00"}  # never read a row yet


def _rows() -> list[dict]:
    """These games' board rows. The last ones read stand in when the database doesn't answer."""
    import chat
    if not _rows_said or time.monotonic() - _rows_said["at"] > TTL_S:
        try:
            r = httpx.get(f"{chat.REST}/all_games", timeout=TIMEOUT_S, headers={
                "apikey": chat.SUPABASE_ANON, "Authorization": f"Bearer {chat.SUPABASE_ANON}"},
                params={"select": 'GameId,Status,winner,"Start (CT)"', "GameId": f"in.({','.join(map(str, GAMES))})"})
            r.raise_for_status()
            _rows_said.update(at=time.monotonic(), rows=r.json())
        except Exception as e:  # noqa: BLE001
            log.warning("watched games: no answer: %r", e)
            _rows_said.update(at=time.monotonic(), rows=_rows_said.get("rows") or (
                [FALLBACK] if time.time() < dt.datetime(2027, 1, 3, tzinfo=CT).timestamp() else []))
    return _rows_said["rows"]
