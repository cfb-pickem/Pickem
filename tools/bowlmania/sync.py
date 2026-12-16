#!/usr/bin/env python3
"""Bowl Mania game list: every FBS bowl (and, for the page's playoff strip, every CFP game) of the season.

  sync.py            # fetch ESPN's postseason scoreboard, upsert bowlmania_games, add missing bowls to all_games
  sync.py --dry-run  # print what it would write

Source: ESPN's free scoreboard JSON (seasontype=3, groups=80 = FBS), the same feed Picky's data desk
(server/data_feed.py) and the live-scores edge function already use. Falls back to the data desk's cache
when ESPN is unreachable.

Writes (service key from the keychain, CFB_PICKEM__SUPABASE_SERVICE_KEY):
  * bowlmania_games: game_id, season, bowl, kind ('cfp' when ESPN's note starts with
    "College Football Playoff"), start_ct, away, home. Never touches `void` (the commissioner's).
  * all_games: a BOWL whose matchup is set but has no all_games row yet gets one (insert only,
    ignore duplicates: never overwrites what the schedule feed owns), so the live-scores feed grades it.
    CFP games are left to the main schedule feed.
LaunchAgent: com.pickem.bowlmania-sync (every 15 min).
"""
from __future__ import annotations

import datetime as dt
import json
import os
import ssl
import subprocess
import sys
import urllib.parse
import urllib.request
import zoneinfo
from pathlib import Path

CT = zoneinfo.ZoneInfo("America/Chicago")
SCOREBOARD = ("https://site.api.espn.com/apis/site/v2/sports/football/college-football/scoreboard"
              "?seasontype=3&groups=80&limit=400")
API = os.environ.get("CFB_PICKEM_API", "https://vopdioszofwdkwnujtiq.supabase.co") + "/rest/v1/"
ROOT = Path(__file__).resolve().parents[2]
CACHES = [Path("/Users/Agent/picky-live/server/cache/data_feed.json"), ROOT / "server" / "cache" / "data_feed.json"]
UA = {"User-Agent": "Mozilla/5.0 (Macintosh; Intel Mac OS X 14_0) AppleWebKit/605.1.15 (KHTML, like Gecko) Safari/605.1.15",
      "Accept": "application/json"}
CTX = ssl.create_default_context(cafile="/etc/ssl/cert.pem") if Path("/etc/ssl/cert.pem").exists() else None
TBD = {"", "TBD", "TBA"}


def _key() -> str:
    k = os.environ.get("CFB_PICKEM_SERVICE_KEY")
    if k:
        return k
    return subprocess.run(["security", "find-generic-password", "-a", "drake", "-s",
                           "CFB_PICKEM__SUPABASE_SERVICE_KEY", "-w"], capture_output=True, text=True, check=True).stdout.strip()


def _http(method: str, path: str, body=None, headers: dict | None = None):
    k = _key()
    h = {"apikey": k, "Authorization": "Bearer " + k, "Content-Type": "application/json", **(headers or {})}
    data = None if body is None else json.dumps(body).encode()
    req = urllib.request.Request(API + urllib.parse.quote(path, safe="?&=,.()*:_-"), data=data, headers=h, method=method)
    with urllib.request.urlopen(req, context=CTX, timeout=30) as r:
        t = r.read().decode()
        return json.loads(t) if t else None


def season_of(d: dt.datetime) -> int:
    return d.year - 1 if d.month < 8 else d.year


def to_ct(iso: str | None) -> dt.datetime | None:
    if not iso:
        return None
    u = dt.datetime.fromisoformat(iso.replace("Z", "+00:00"))
    return u.astimezone(CT).replace(tzinfo=None)


def parse(events: list[dict]) -> list[dict]:
    """ESPN events -> bowlmania_games rows (pure; tested in test_sync.py)."""
    out = []
    for e in events:
        try:
            c = e["competitions"][0]
        except (KeyError, IndexError, TypeError):
            continue
        note = next((n.get("headline") for n in c.get("notes") or [] if n.get("headline")), "") or ""
        side = {}
        for comp in c.get("competitors") or []:
            t = comp.get("team") or {}
            name = (t.get("location") or t.get("shortDisplayName") or t.get("displayName") or "").strip()
            side[comp.get("homeAway")] = None if name in TBD or t.get("id") in (None, "-1", "-2") else name
        start = to_ct(e.get("date"))
        if not note or start is None:
            continue
        out.append({
            "game_id": int(e["id"]), "season": season_of(start), "bowl": note,
            "kind": "cfp" if note.lower().startswith("college football playoff") else "bowl",
            "start_ct": start.isoformat(timespec="seconds"),
            "away": side.get("away"), "home": side.get("home"),
        })
    return out


def from_cache() -> list[dict]:
    """Rows from the data desk cache (already parsed, names in the site's spelling)."""
    for p in CACHES:
        if p.exists():
            d = json.loads(p.read_text())
            rows = []
            for g in d.get("games") or []:
                if g.get("season_type") != 3 or not g.get("note"):
                    continue
                start = to_ct(g.get("start"))
                a, h = g["away"]["name"], g["home"]["name"]
                rows.append({"game_id": int(g["id"]), "season": season_of(start), "bowl": g["note"],
                             "kind": "cfp" if g["note"].lower().startswith("college football playoff") else "bowl",
                             "start_ct": start.isoformat(timespec="seconds"),
                             "away": None if a in TBD else a, "home": None if h in TBD else h})
            return rows
    return []


def fetch() -> list[dict]:
    try:
        req = urllib.request.Request(SCOREBOARD, headers=UA)
        with urllib.request.urlopen(req, context=CTX, timeout=20) as r:
            return parse(json.load(r).get("events") or [])
    except Exception as ex:  # noqa: BLE001 - any feed failure: use the cache
        print(f"espn fetch failed ({ex}); using the data desk cache", file=sys.stderr)
        return from_cache()


def week_for(start: str, known: list[dict]) -> int:
    """Week of the nearest postseason all_games row (the schedule feed's numbering), else 16."""
    if not known:
        return 16
    s = dt.datetime.fromisoformat(start)
    best = min(known, key=lambda r: abs((dt.datetime.fromisoformat(r["Start (CT)"][:19]) - s).total_seconds()))
    return int(best["week"])


def main(argv: list[str]) -> int:
    dry = "--dry-run" in argv
    rows = fetch()
    if not rows:
        print("no postseason games found; nothing written")
        return 1
    ids = ",".join(str(r["game_id"]) for r in rows)
    have = {g["GameId"]: g for g in _http("GET", f'all_games?select=GameId,Away,Home&GameId=in.({ids})')}
    # Team names: the site's spelling wins (all_games), ESPN's otherwise.
    for r in rows:
        g = have.get(r["game_id"])
        if g:
            r["away"] = g.get("Away") or r["away"]
            r["home"] = g.get("Home") or r["home"]
        r["updated_at"] = dt.datetime.now(dt.timezone.utc).isoformat()
    seasons = sorted({r["season"] for r in rows})
    known = _http("GET", 'all_games?select=week,"Start (CT)"&week=gt.15&"Start (CT)"=not.is.null'
                         f'&cfb_season=in.({",".join(map(str, seasons))})')
    # No cfb_season: it's a generated column, Postgres refuses a value for it.
    add = [{"GameId": r["game_id"], "week": week_for(r["start_ct"], known),
            "Start (CT)": r["start_ct"], "Away": r["away"], "Home": r["home"]}
           for r in rows if r["kind"] == "bowl" and r["game_id"] not in have and r["away"] and r["home"]]
    bowls = sum(r["kind"] == "bowl" for r in rows)
    print(f"{len(rows)} postseason games ({bowls} bowls, {len(rows) - bowls} CFP); {len(add)} bowls new to all_games")
    if dry:
        for r in rows:
            print(r["game_id"], r["kind"], r["start_ct"], r["bowl"], "|", r["away"], "@", r["home"])
        for a in add:
            print("add all_games:", a)
        return 0
    _http("POST", "bowlmania_games?on_conflict=game_id", rows,
          {"Prefer": "resolution=merge-duplicates,return=minimal"})
    if add:
        _http("POST", "all_games?on_conflict=GameId", add, {"Prefer": "resolution=ignore-duplicates,return=minimal"})
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
