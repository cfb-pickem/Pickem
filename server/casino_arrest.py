"""
"The mobsters have dealt with Ackbar" (Charlie, 2026-12-23): ONE line to the league group once Ackbar himself has
watched the back room scene (js/casino/arrest.js). Plain code and a fixed line: no model, no coach.

The site only records his own view after the casino's human check on his login (casino_arrest_seen, migration
20261223140000), so his row in casino_arrest_views means a person watched it. Read-only on the database. The post goes
out through group_outbox.post (kill switch PICKY_GROUP_PAUSE, group detection, send log). Two once-only marks: the
outbox key and STATE_FILE here, so a restart, a retry or a lost outbox key can't post it twice. An undone arrest never
posts.

The escape spin (Charlie, 2026-12-23, migration 20261223193000): red or black once a day, and a hit ends "Evil Picky
only". The database lets him out; escaped() here takes his team off cfb-pickem-private/picky_evil.json (so Picky texts
him like anybody again) and texts Charlie one line. Once per escape (ESCAPE_FILE), so a list Charlie edits later stays
the way he left it. Undo: tools/casino/door.sh back <key>.

Runs inside com.pickem.casino-bigloss (casino_promos.py bigloss, every 5 minutes).
Off: touch cfb-pickem-private/CASINO_ARREST_PAUSE (the group line only).

  casino_arrest.py status | tick [--dry]     --dry says what a tick would do and writes nothing
  casino_arrest.py offer "<team>" [--dry]    Picky's one DM about the escape spin: once per player, ever
"""
from __future__ import annotations

import datetime as dt
import json
import subprocess
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))  # the CLI under python3 -I
import casino_birthday as bd  # noqa: E402
import casino_promos as cp  # noqa: E402
import group_outbox as ob  # noqa: E402

CASE = "ackbar-20261223"
POST_KEY = f"casino-arrest:{CASE}"
STATE_FILE = cp.PRIVATE / "casino_arrest_post.json"
PAUSE_FILE = cp.PRIVATE / "CASINO_ARREST_PAUSE"
EXPIRES_S = 24 * 3600  # the watcher was down: still worth saying a day later
TEXT = ("The mobsters have dealt with {name}. He walked out on his own two feet, which is more than we can say for "
        "his robot.")
ESCAPE_FILE = cp.PRIVATE / "casino_escape_done.json"   # {"<arrest key>": {"freed_at": handled, "told": Charlie, "tries": n}}
EVIL_TOOL = Path(__file__).resolve().parent.parent / "tools" / "picky_evil.py"
FIRST_SPIN_KIND = "free_roulette"                      # the one-time free 75k spin: its DM goes first
OFFER_TEXT = ("One more thing about that underground casino. Once a day they'll let you call red or black. Get it right "
              "and you're out of Evil Picky's place for good: {link}")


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


def escaped(dry: bool = False) -> list[str]:
    """Whoever's escape spin hit since the last look: Evil Picky off for that team, one text to Charlie."""
    done, said = cp._read(ESCAPE_FILE, {}), []
    for a in cp.rest_get("casino_arrests?select=key,team_id,name,freed_at&freed_at=not.is.null&evil_only=is.false"
                         "&undone_at=is.null"):
        d = done.get(a["key"]) or {}
        off = d.get("freed_at") == a["freed_at"]
        if off and (d["told"] or d["tries"] >= 3):
            continue
        rows = cp.rest_get(f"teams?select=team_name&team_id=eq.{a['team_id']}")
        team = rows[0]["team_name"] if rows else a["name"]
        if dry:
            said.append(f"would switch Evil Picky off for {team}")
            continue
        if not off:
            subprocess.run([sys.executable, "-I", str(EVIL_TOOL), "off", team], check=True, capture_output=True, timeout=30)
            d = {"freed_at": a["freed_at"], "told": False, "tries": 0}
            cp.log("escape", key=a["key"], team=team, freed_at=a["freed_at"])
            said.append(f"escaped: Evil Picky off for {team}")
        d["tries"] += 1
        cp._write(ESCAPE_FILE, done := done | {a["key"]: d})  # before the text: a crash there can't loop
        st = cp.state()
        d["told"] = cp.alert(f"{team} hit his escape spin. He's out of Evil Picky's casino, and Picky texts him like "
                             "anybody again.", f"escape:{a['key']}:{a['freed_at']}", st)
        cp.save_state(st)
        cp._write(ESCAPE_FILE, done)
    return said


def offer(team: str, dry: bool = False, now: dt.datetime | None = None) -> str:
    """Picky's one DM about the escape spin. Only with a live, unused right to spin, after the 75k spin's DM landed."""
    now = now or dt.datetime.now(cp.CT)
    uid = bd.user_id(team)
    rows = cp.rest_get(f"casino_arrests?select=key&user_id=eq.{uid}&undone_at=is.null&evil_only=is.true&escape_on=is.true")
    if not rows:
        return "no escape spin for that team"
    key = f"casino-escape:{rows[0]['key']}"
    if ob.done(key):
        return "already sent"
    if bd.opted_out(team, uid):
        return "opted out"
    if ob.in_quiet_hours(now):
        return "quiet hours"
    if not cp.rest_get(f"casino_promo_offers?select=id&user_id=eq.{uid}&kind=eq.{FIRST_SPIN_KIND}&send_status=eq.delivered"):
        return "waiting: the free 75k spin's DM isn't delivered yet"
    handle = cp._team_handles().get(team)
    if not handle:
        return "no mapped phone"
    text = OFFER_TEXT.format(link=cp.CASINO_URL + "?escape")
    if dry:
        return f"would send: {text}"
    r = ob.post_dm(team, handle, [text], key=key, expires_s=cp.DM_EXPIRES_S, dry_run=False, now=now)
    cp.log("escape-offer", team=team, key=key, outbox=r, text=text)
    return f"{r}: {text}"


def main(argv: list[str]) -> int:
    cmd = argv[1] if len(argv) > 1 else "status"
    if cmd == "tick" and "--dry" not in argv:
        with cp._lock(wait=True):
            print("\n".join([tick(), *escaped()]))
    elif cmd == "offer" and len(argv) > 2:
        print(offer(argv[2], dry="--dry" in argv))
    elif cmd in ("tick", "status"):
        print("\n".join([tick(dry=True), *escaped(dry=True)]))
        if STATE_FILE.exists():
            print(json.dumps(cp._read(STATE_FILE, {})))
    else:
        print(__doc__)
        return 2
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv))
