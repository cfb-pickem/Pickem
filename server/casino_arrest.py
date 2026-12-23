"""
"The mobsters have dealt with Ackbar" (Charlie, 2026-12-23): ONE line to the league group once Ackbar himself has
watched the back room scene (js/casino/arrest.js). Plain code and a fixed line: no model, no coach.

The site only records his own view after the casino's human check on his login (casino_arrest_seen, migration
20261223140000), so his row in casino_arrest_views means a person watched it. Read-only on the database. The post goes
out through group_outbox.post (kill switch PICKY_GROUP_PAUSE, group detection, send log). Two once-only marks: the
outbox key and STATE_FILE here, so a restart, a retry or a lost outbox key can't post it twice. An undone arrest never
posts.

Runs inside com.pickem.casino-bigloss (casino_promos.py bigloss, every 5 minutes).
Off: touch cfb-pickem-private/CASINO_ARREST_PAUSE.

  casino_arrest.py status | tick [--dry]     --dry says what a tick would do and writes nothing
"""
from __future__ import annotations

import json
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))  # the CLI under python3 -I
import casino_promos as cp  # noqa: E402
import group_outbox as ob  # noqa: E402

CASE = "ackbar-20261223"
POST_KEY = f"casino-arrest:{CASE}"
STATE_FILE = cp.PRIVATE / "casino_arrest_post.json"
PAUSE_FILE = cp.PRIVATE / "CASINO_ARREST_PAUSE"
EXPIRES_S = 24 * 3600  # the watcher was down: still worth saying a day later
TEXT = ("The mobsters have dealt with {name}. He walked out on his own two feet, which is more than we can say for "
        "his robot.")


def watched() -> dict | None:
    """The case, once the player in it has his own (human-checked) view and it isn't undone."""
    rows = cp.rest_get(f"casino_arrests?select=id,name,user_id&key=eq.{CASE}&undone_at=is.null")
    if not rows:
        return None
    a = rows[0]
    seen = cp.rest_get(f"casino_arrest_views?select=seen_at&arrest_id=eq.{a['id']}&user_id=eq.{a['user_id']}")
    return a | seen[0] if seen else None


def tick(dry: bool = False) -> str:
    if STATE_FILE.exists() or ob.done(POST_KEY):
        return "already posted"
    if PAUSE_FILE.exists():
        return "off"
    a = watched()
    if not a:
        return "waiting: he hasn't watched it (or it was undone)"
    text = TEXT.format(name=a["name"])
    if dry:  # a real dry run would mark the once-only key (group_outbox.post): only say what would go
        return f"would post: {text}"
    r = ob.post("arrest", [text], POST_KEY, expires_s=EXPIRES_S, dry_run=False, manual=True)
    if r not in ("paused", "no-group"):  # those two try again next time
        cp._write(STATE_FILE, {"result": r, "seen_at": a["seen_at"], "text": text})
    return f"{r}: {text}"


def main(argv: list[str]) -> int:
    cmd = argv[1] if len(argv) > 1 else "status"
    if cmd == "tick" and "--dry" not in argv:
        with cp._lock(wait=True):
            print(tick())
    elif cmd in ("tick", "status"):
        print(tick(dry=True))
        if STATE_FILE.exists():
            print(json.dumps(cp._read(STATE_FILE, {})))
    else:
        print(__doc__)
        return 2
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv))
