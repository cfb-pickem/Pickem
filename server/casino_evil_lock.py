"""
Evil Picky's private warning to somebody just locked in his casino (Charlie, 2026-12-27; docs/casino.md "Locked in Evil
Picky's"). One DM per lock, once ever, right after his scene: when he has closed the pop-up, or CLOSED_MIN after the
catch if he left. Never while it's only armed, so nothing spoils it. The same two lines as the pop-up. Plain code, no model,
never the group. He was playing a moment ago, so quiet hours only hold it when more than AWAKE_MIN have gone by. Not a
promo, so the promo opt-out doesn't count.

A lock with "offer" on gets one more, once ever, a minute or so after that one: the link to kidnap Mrs. Picky and get out
(Charlie, 2026-12-28; js/casino/kidnap.js). Not if he's out already. The link opens the casino; what it offers is up to his own login.

  casino_evil_lock.py tick          send what's due (com.pickem.casino-evil-lock, every minute; it removes itself once every
                                    lock has been caught and texted, or called off)
  casino_evil_lock.py tick --dry    say what it would do
"""
from __future__ import annotations

import datetime as dt
import os
import subprocess
import sys
import time
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))  # the CLI under python3 -I
import casino_promos as cp  # noqa: E402
import casino_xmas_club as xc  # noqa: E402
import group_outbox as ob  # noqa: E402

TEXT = "Evil Picky here. {why} {say}"
OFFER = ("Evil Picky here. Click this link to kidnap Mrs. Picky and hold her hostage until your sanctions are lifted: "
         "https://cfb-pickem.github.io/Pickem/casino.html?kidnap")
CLOSED_MIN = 3
AWAKE_MIN = 20
LABEL = "com.pickem.casino-evil-lock"


def due(r: dict, now: dt.datetime) -> str | None:
    """Why this lock's text waits, 'never' when it's not going out any more, None = now."""
    if not r["locked_at"]:
        return "armed"
    if cp._ts(r["until"]) <= now:
        return "never"
    mins = (now - cp._ts(r["locked_at"])).total_seconds() / 60
    if not r["seen_at"] and mins < CLOSED_MIN:
        return "in the scene"
    if ob.in_quiet_hours(now) and mins > AWAKE_MIN:
        return "quiet hours"
    return None


def send(r: dict, now: dt.datetime, key: str, text: str) -> str:
    handle = cp._team_handles().get(r["name"])
    if not handle:
        return "no mapped phone"
    q = ob.post_dm(r["name"], handle, [text], key=key, expires_s=cp.DM_EXPIRES_S, dry_run=False, now=now)
    cp.log("evil-lock-warning", team=r["name"], key=key, outbox=q, text=text)
    if q != "queued":
        return q
    end, how = time.time() + xc.DELIVER_WAIT_S, None
    while how is None and time.time() < end:
        time.sleep(3)
        how = xc.delivery(key)
    return how or "NOT CONFIRMED, don't send it again"


def tick(dry: bool = False, now: dt.datetime | None = None) -> tuple[list[str], bool]:
    """What happened, and whether anything is still to come."""
    now, said, left = now or dt.datetime.now(cp.CT), [], False
    for r in cp.rest_get("casino_evil_locks?select=key,name,why,say,locked_at,until,seen_at,offer&freed_at=is.null&order=id"):
        key, text = f"casino-evil-lock:{r['key']}", TEXT.format(why=r["why"], say=r["say"])
        if ob.done(key) and r["offer"]:
            key, text = f"casino-evil-kidnap:{r['key']}", OFFER
        if ob.done(key):
            continue
        why = due(r, now)
        if why == "never":
            continue
        if why or dry:
            left = True
            said.append(f"{r['name']}: {why or 'would send'}")
            continue
        got = send(r, now, key, text)
        left = left or got == "paused" or (r["offer"] and text != OFFER)   # the offer is next
        said.append(f"{r['name']}: {got}")
    return said, left


def main(argv: list[str]) -> int:
    if argv[1:2] != ["tick"]:
        print(__doc__)
        return 2
    dry = "--dry" in argv
    said, left = tick(dry)
    if said:
        print(f"{dt.datetime.now(cp.CT):%m-%d %H:%M:%S}", "; ".join(said), flush=True)
    if not left and not dry and os.environ.get("EVIL_LOCK_JOB"):   # nothing more to come: the job takes itself away
        plist = Path.home() / "Library/LaunchAgents" / f"{LABEL}.plist"
        plist.unlink(missing_ok=True)
        print("all done, unloading", flush=True)
        subprocess.run(["launchctl", "bootout", f"gui/{os.getuid()}/{LABEL}"], check=False)
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv))
