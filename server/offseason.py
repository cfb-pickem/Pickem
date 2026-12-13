"""
Offseason quiet mode (Charlie, 2026-12-12: "over the offseason don't spam too much"). Plain code, no model.

From the night of the CFP national championship until two weeks before next season's first game, Picky's
UNPROMPTED texts slow down (replies to people are never touched):
  - group_outbox.post(): at most OFFSEASON_GROUP_PER_WEEK proactive group post per rolling 7 days
    (the game/week-driven posts stop on their own: no games, no weeks);
  - casino_promos.run(): at most 1 promo per player per OFFSEASON_PROMO_GAP_D days, at most
    OFFSEASON_PROMOS_PER_RUN DMs per run.

The dates come from the data desk feed (data_feed.py, ESPN's postseason scoreboard): data_feed.refresh() calls
observe() with the games it fetched, which records in a private state file
  - the season's title game ("National Championship" in its note) once it's final (or 6 h past kickoff);
  - next season's first regular-season kickoff once ESPN lists it.
Readers (active()) only read that file, so nothing here fetches and a test's temp PICKY_PRIVATE_DIR never sees
the live calendar. Backstop if ESPN never lists next season: the offseason ends Aug 1 of the next calendar year (only while no next-season kickoff is on file).

Override (one file, cfb-pickem-private/PICKY_OFFSEASON): "on" forces offseason mode, "off" forces in-season.
  offseason.py status
"""

from __future__ import annotations

import datetime as dt
import json
import os
import sys
from pathlib import Path

PRIVATE = Path(os.environ.get("PICKY_PRIVATE_DIR", "/Users/Agent/cfb-pickem-private"))
STATE_FILE = PRIVATE / "picky_offseason.json"
FLAG_FILE = PRIVATE / "PICKY_OFFSEASON"
UTC = dt.timezone.utc

TITLE_DONE_AFTER = dt.timedelta(hours=6)   # no "final" from ESPN this long after kickoff: count it as over
BACK_BEFORE = dt.timedelta(days=14)        # in-season again this long before next season's first kickoff
OFFSEASON_GROUP_PER_WEEK = 1
OFFSEASON_PROMO_GAP_D = 14
OFFSEASON_PROMOS_PER_RUN = 2


def _season_year(d: dt.date) -> int:  # season.season_year: Jul-Dec = that year, Jan-Jun = the year before
    return d.year if d.month >= 7 else d.year - 1


def _when(s) -> dt.datetime | None:
    try:
        t = dt.datetime.fromisoformat(str(s).replace("Z", "+00:00"))
    except ValueError:
        return None
    return t if t.tzinfo else t.replace(tzinfo=UTC)


def _read() -> dict:
    try:
        return json.loads(STATE_FILE.read_text())
    except (OSError, ValueError):
        return {}


def observe(games: list[dict], now: dt.datetime | None = None) -> dict:
    """Record the title game's end and next season's first kickoff from the data feed's games. Returns the state."""
    now = now or dt.datetime.now(UTC)
    st = _read()
    new = dict(st)
    titles = [(k, g) for g in games or [] if g.get("season_type") == 3
              and "national championship" in str(g.get("note") or "").lower() and (k := _when(g.get("start")))]
    if titles:
        kick, g = max(titles, key=lambda x: x[0])
        if (g.get("final") or now >= kick + TITLE_DONE_AFTER) and new.get("title_kick") != kick.isoformat():
            new = {"season": _season_year(kick.date()), "title_kick": kick.isoformat()}  # a new offseason
    if new.get("season"):
        nxt = sorted(k for g in games or [] if g.get("season_type") == 2 and (k := _when(g.get("start")))
                     and _season_year(k.date()) > new["season"])
        if nxt:
            new["next_kick"] = nxt[0].isoformat()
    if new != st:
        PRIVATE.mkdir(parents=True, exist_ok=True)
        tmp = STATE_FILE.with_name(STATE_FILE.name + f".{os.getpid()}.tmp")
        fd = os.open(tmp, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600)
        with os.fdopen(fd, "w") as f:
            f.write(json.dumps(new, indent=1))
        os.replace(tmp, STATE_FILE)
    return new


def active(now: dt.datetime | None = None) -> bool:
    """Is it the offseason (title game over, next season more than BACK_BEFORE away)? Any error = False."""
    try:
        flag = FLAG_FILE.read_text().strip().lower()
    except OSError:
        flag = ""
    if flag in ("on", "off"):
        return flag == "on"
    now = now or dt.datetime.now(UTC)
    if now.tzinfo is None:
        now = now.replace(tzinfo=UTC)
    st = _read()
    ended = _when(st.get("title_kick")) if st.get("title_kick") else None
    if not ended or now < ended:
        return False
    nxt = _when(st.get("next_kick")) if st.get("next_kick") else None
    if nxt:
        return now < nxt - BACK_BEFORE
    return now.date() < dt.date(int(st["season"]) + 1, 8, 1)  # backstop: ESPN hasn't listed next season


def main(argv: list[str]) -> int:
    if argv[:1] == ["status"]:
        print(json.dumps({"active": active(), "state": _read(),
                          "flag": FLAG_FILE.read_text().strip() if FLAG_FILE.exists() else None}, indent=1))
        return 0
    print(__doc__)
    return 2


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
