#!/usr/bin/env python3
"""Data desk feed: the football facts Picky was missing, in one small local cache.

  * Schedule, results and lines for every FBS game this week, next week and the whole postseason (conference
    title games, Army-Navy, every bowl, every CFP round) from ESPN's free scoreboard JSON (no key, 3 calls).
  * National stat leaders (passing/rushing/receiving yards and TDs, sacks, tackles, INTs) computed from the
    CFBD cache cfbd.py already keeps (no extra CFBD calls).

  data_feed.py refresh [--force]   # launchd (com.pickem.data-feed) every 5 min; fetches only when due()
  data_feed.py show                # one line per game + the leaders' as-of

Cache: cache/data_feed.json (atomic write). On a failed fetch the last good games stay and `errors` says why;
readers say the as-of time and call the feed stale past STALE_S, never a number that isn't in the file.
Kill switch: `launchctl bootout gui/$UID/com.pickem.data-feed` (readers fall back to the old answers when the
file is missing).
"""

from __future__ import annotations

import datetime as dt
import json
import logging
import os
import re
import sys
import time
import zoneinfo
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))  # launchd runs `python3 -I`

import cfbd  # noqa: E402

log = logging.getLogger("picky.data_feed")

HERE = Path(__file__).resolve().parent
PATH = Path(os.environ.get("PICKY_DATA_FEED", HERE / "cache" / "data_feed.json"))
SCOREBOARD = "https://site.api.espn.com/apis/site/v2/sports/football/college-football/scoreboard"
CT = zoneinfo.ZoneInfo("America/Chicago")
VERSION = 1
STALE_S = 6 * 3600          # older than this: readers add a "may be out of date" note
LEADER_N = 10

# stat key -> (CFBD category, CFBD statType, words for the answer, minimum volume to qualify)
LEADER_STATS = {
    "passing_yds": ("passing", "YDS", "passing yards"),
    "passing_td": ("passing", "TD", "passing TDs"),
    "rushing_yds": ("rushing", "YDS", "rushing yards"),
    "rushing_td": ("rushing", "TD", "rushing TDs"),
    "receiving_yds": ("receiving", "YDS", "receiving yards"),
    "receiving_td": ("receiving", "TD", "receiving TDs"),
    "receptions": ("receiving", "REC", "catches"),
    "sacks": ("defensive", "SACKS", "sacks"),
    "tackles": ("defensive", "TOT", "tackles"),
    "interceptions": ("interceptions", "INT", "interceptions"),
}


# --- fetch + parse ------------------------------------------------------------------------------------------

def _get(client, params: dict) -> dict:
    r = client.get(SCOREBOARD, params={"groups": "80", "limit": "400", **params}, timeout=15)
    r.raise_for_status()
    return r.json()


def _team_index() -> dict | None:
    """CFBD-spelling resolver (polls.team_name's index) so names match the fact store; None = ESPN names."""
    try:
        import polls
        recs = polls._records()
        return polls._fbs_index(recs) if recs else None
    except Exception:  # noqa: BLE001
        return None


def _name(t: dict, idx: dict | None) -> str:
    raw = t.get("location") or t.get("shortDisplayName") or t.get("displayName") or "TBD"
    if idx and raw != "TBD":
        for cand in (raw, t.get("shortDisplayName"), t.get("displayName")):
            if cand:
                hit = cfbd.resolve_team(cand, idx)
                if hit:
                    return hit["name"]
    return raw


def _num(v):
    try:
        return float(v)
    except (TypeError, ValueError):
        return None


def parse_event(e: dict, idx: dict | None = None) -> dict | None:
    """One ESPN scoreboard event -> a compact game row (or None if it's malformed)."""
    try:
        c = e["competitions"][0]
    except (KeyError, IndexError, TypeError):
        return None
    side = {}
    for comp in c.get("competitors") or []:
        t = comp.get("team") or {}
        rec = next((r.get("summary") for r in comp.get("records") or [] if r.get("type") in ("total", None)), None)
        rank = (comp.get("curatedRank") or {}).get("current")
        side[comp.get("homeAway")] = {
            "name": _name(t, idx), "abbr": t.get("abbreviation") or "",
            "rank": rank if isinstance(rank, int) and 1 <= rank <= 25 else None,
            "record": rec, "score": _num(comp.get("score")), "winner": bool(comp.get("winner")),
        }
    if "home" not in side or "away" not in side:
        return None
    st = (e.get("status") or c.get("status") or {}).get("type") or {}
    note = next((n.get("headline") for n in c.get("notes") or [] if n.get("headline")), "") or ""
    o = (c.get("odds") or [{}])[0] or {}
    fav, line = None, None
    m = re.match(r"^\s*([A-Z&]{2,6})\s+(-\d+(?:\.\d)?)\s*$", o.get("details") or "")
    if m:
        for k in ("home", "away"):
            if side[k]["abbr"] == m.group(1):
                fav, line = k, float(m.group(2))
    elif (o.get("details") or "").strip().upper() in ("EVEN", "PK", "PICK"):
        fav, line = "even", 0.0
    v = c.get("venue") or {}
    addr = v.get("address") or {}
    tv = [n for b in c.get("broadcasts") or [] for n in b.get("names") or []]
    return {
        "id": str(e.get("id")), "start": e.get("date"), "time_tbd": c.get("timeValid") is False or e.get("timeValid") is False,
        "season_type": (e.get("season") or {}).get("type"), "week": (e.get("week") or {}).get("number"),
        "note": note, "away": side["away"], "home": side["home"], "neutral": bool(c.get("neutralSite")),
        "venue": v.get("fullName"), "city": ", ".join(x for x in (addr.get("city"), addr.get("state")) if x) or None,
        "tv": tv, "fav": fav, "line": line, "total": _num(o.get("overUnder")), "line_by": (o.get("provider") or {}).get("name"),
        "state": st.get("state"), "detail": st.get("shortDetail") or st.get("detail"), "final": bool(st.get("completed")),
    }


def fetch_games(client, idx: dict | None = None) -> list[dict]:
    """This week (ESPN's current), next regular week (if any) and the whole postseason, de-duplicated."""
    cur = _get(client, {})
    pages = [cur]
    season = cur.get("season") or {}
    wk = (cur.get("week") or {}).get("number")
    if season.get("type") == 2 and wk:
        pages.append(_get(client, {"seasontype": "2", "week": str(wk + 1)}))
    pages.append(_get(client, {"seasontype": "3"}))
    seen, out = set(), []
    for p in pages:
        for e in p.get("events") or []:
            g = parse_event(e, idx)
            if g and g["id"] not in seen:
                seen.add(g["id"])
                out.append(g)
    out.sort(key=lambda g: g.get("start") or "")
    return out


def compute_leaders(idx: dict | None = None) -> tuple[dict, str | None]:
    """National top LEADER_N per stat from the CFBD cache, FBS players only (teams with SP+)."""
    idx = idx or cfbd.load_index()
    if not idx:
        return {}, None
    fbs = {k for k, t in idx["teams"].items() if t.get("sp")}
    out = {}
    for key, (cat, stat, _w) in LEADER_STATS.items():
        rows = []
        for p in idx["players"]:
            v = (p["stats"].get(cat) or {}).get(stat)
            if isinstance(v, (int, float)) and v > 0 and (not fbs or cfbd.norm(p["team"]) in fbs):
                rows.append([p["name"], p["team"], p.get("pos") or "", v])
        rows.sort(key=lambda r: -r[3])
        out[key] = [[n, t, pos, int(v) if float(v).is_integer() else v] for n, t, pos, v in rows[:LEADER_N]]
    ts = (idx.get("fetched") or {}).get("player_stats") or idx.get("fetched_at")
    return out, (_iso(float(ts)) if isinstance(ts, (int, float)) else ts)


# --- cadence ------------------------------------------------------------------------------------------------

def _ts(iso: str | None) -> float | None:
    try:
        return dt.datetime.fromisoformat(str(iso).replace("Z", "+00:00")).timestamp()
    except (TypeError, ValueError):
        return None


def interval(cache: dict | None, now: float | None = None) -> int:
    """Seconds between ESPN fetches: 5 min around live games, 15 on a game day, 60 otherwise."""
    now = now or time.time()
    games = (cache or {}).get("games") or []
    if any(g.get("state") == "in" for g in games):
        return 300
    for g in games:
        s = _ts(g.get("start"))
        if s and not g.get("final") and not g.get("time_tbd") and now - 5 * 3600 < s < now + 3 * 3600:
            return 300  # kicks off within 3 h, or started in the last 5 h and isn't final yet
    today = dt.datetime.fromtimestamp(now, CT).date()
    if any((s := _ts(g.get("start"))) and dt.datetime.fromtimestamp(s, CT).date() == today for g in games):
        return 900
    return 3600


def due(cache: dict | None, now: float | None = None) -> bool:
    now = now or time.time()
    last = (cache or {}).get("fetched_ts") or 0
    return now - last >= interval(cache, now) - 30


# --- cache --------------------------------------------------------------------------------------------------

_mem: tuple[float, dict] | None = None


def load(path: Path | None = None) -> dict | None:
    """The cache (re-read only when the file changes), or None if there's no usable file."""
    global _mem
    p = Path(path or PATH)
    try:
        mt = p.stat().st_mtime
    except OSError:
        return None
    if path is None and _mem and _mem[0] == mt:
        return _mem[1]
    try:
        d = json.loads(p.read_text())
    except (OSError, ValueError):
        return None
    if not isinstance(d, dict) or d.get("v") != VERSION:
        return None
    if path is None:
        _mem = (mt, d)
    return d


def _write(d: dict, path: Path) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_suffix(".tmp")
    tmp.write_text(json.dumps(d, separators=(",", ":")))
    os.replace(tmp, path)


def refresh(client=None, path: Path | None = None, now: float | None = None, force: bool = False,
            idx: dict | None = None) -> dict:
    """Fetch when due (or forced), recompute leaders, write. A failed fetch keeps the last good games."""
    path = Path(path or PATH)
    now = now or time.time()
    old = load(path) or {}
    d = {"v": VERSION, "games": old.get("games") or [], "fetched_ts": old.get("fetched_ts"),
         "fetched_at": old.get("fetched_at"), "leaders": old.get("leaders") or {},
         "leaders_as_of": old.get("leaders_as_of"), "errors": [], "checked_at": _iso(now)}
    if force or due(old, now):
        own = client is None
        if own:
            import httpx
            client = httpx.Client(headers={"User-Agent": "picky-data-feed/1"})
        try:
            games = fetch_games(client, _team_index() if idx is None else idx)
            if games:
                d.update(games=games, fetched_ts=now, fetched_at=_iso(now))
            else:
                d["errors"].append("ESPN returned no games; kept the last good copy")
        except Exception as e:  # noqa: BLE001
            d["errors"].append(f"ESPN fetch failed: {type(e).__name__}: {str(e)[:120]}")
        finally:
            if own:
                client.close()
    try:
        lead, as_of = compute_leaders()
        if lead:
            d["leaders"], d["leaders_as_of"] = lead, as_of
    except Exception as e:  # noqa: BLE001
        d["errors"].append(f"leaders failed: {type(e).__name__}: {str(e)[:120]}")
    _write(d, path)
    if path == PATH:  # the live cache: record the title game's end / next season's kickoff (offseason.py)
        try:
            import offseason
            offseason.observe(d["games"], dt.datetime.fromtimestamp(now, dt.timezone.utc))
        except Exception as e:  # noqa: BLE001  never blocks the feed
            log.warning("offseason observe failed: %r", e)
    return d


def _iso(ts: float) -> str:
    return dt.datetime.fromtimestamp(ts, dt.timezone.utc).isoformat(timespec="seconds")


# --- readers (data_lane.py) ---------------------------------------------------------------------------------

def as_of_text(d: dict | None, now: float | None = None) -> str:
    """'as of Mon 8:40 AM CT', plus a stale warning when the feed hasn't updated in STALE_S."""
    ts = (d or {}).get("fetched_ts")
    if not ts:
        return "no fresh schedule data"
    t = dt.datetime.fromtimestamp(ts, CT)
    s = f"as of {t:%a} {t:%-I:%M %p} CT"
    if (now or time.time()) - ts > STALE_S:
        s += ", and my schedule feed hasn't updated since then, so it may be out of date"
    return s


def kickoff_text(g: dict) -> str:
    s = _ts(g.get("start"))
    if not s:
        return "date TBD"
    t = dt.datetime.fromtimestamp(s, CT)
    if g.get("time_tbd"):  # ESPN parks a TBD kickoff at midnight Eastern of the real date
        t = dt.datetime.fromtimestamp(s, zoneinfo.ZoneInfo("America/New_York"))
        return f"{t:%a %b} {t.day}, time TBD"
    return f"{t:%a %b} {t.day}, {t:%-I:%M %p} CT".replace(":00 ", " ")


def is_tbd(g: dict) -> bool:
    return g["away"]["name"] == "TBD" or g["home"]["name"] == "TBD"


def team_games(team: str, d: dict | None = None) -> list[dict]:
    d = d if d is not None else load()
    k = cfbd.norm(team)
    return [g for g in (d or {}).get("games") or [] if k in (cfbd.norm(g["away"]["name"]), cfbd.norm(g["home"]["name"]))]


def main(argv: list[str]) -> int:
    logging.basicConfig(level=logging.WARNING, format="%(asctime)s %(levelname)s %(message)s")
    cmd = argv[1] if len(argv) > 1 else "refresh"
    if cmd == "refresh":
        before = (load() or {}).get("fetched_ts")
        d = refresh(force="--force" in argv)
        if d.get("fetched_ts") != before or d["errors"]:  # one log line per fetch or failure, not every 5-min tick
            print(f"{d['checked_at']} games={len(d['games'])} fetched_at={d.get('fetched_at')} "
                  f"next_in={interval(d)}s leaders={len(d['leaders'])} errors={d['errors']}", flush=True)
        return 0
    if cmd == "show":
        d = load() or {}
        for g in d.get("games") or []:
            print(kickoff_text(g), "|", g["note"], "|", g["away"]["name"], "at", g["home"]["name"], "|", g.get("fav"),
                  g.get("line"), g.get("total"), "|", g.get("detail"))
        print("leaders as of", d.get("leaders_as_of"), "| fetched", d.get("fetched_at"), "| errors", d.get("errors"))
        return 0
    print(__doc__)
    return 2


if __name__ == "__main__":
    sys.exit(main(sys.argv))
