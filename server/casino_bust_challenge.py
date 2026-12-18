"""
Brian's bust challenge (Charlie, 2026-12-17 19:21 / 19:23 CT): "Offer Brian players club if he busts 10x tonight,
can text him the offer" -> send the challenge up front, award it if he does it.

A bust = a reload after going broke: a casino_ledger row with game 'broke' (the statement reload or a club
auto-reload). Tonight = 18:00 CT 12-17 to 04:00 CT 12-18. At 10, Picky grants Players Club membership for life
(casino_grant_club: casino_vip.club_at, no 50,000 gift, no Vegas room) and sends ONE DM saying he earned it.
No 10 by 04:00 = nothing happens and the watcher stops. Plain code, no model; DMs go through group_outbox.post_dm
(never the Opus coach). Quiet hours (23:30-08:00) hold the DMs until 08:00; the promo opt-out skips them (the grant
still happens).

  casino_bust_challenge.py challenge [--dry]   the up-front DM (once)
  casino_bust_challenge.py tick [--dry]        one check (LaunchAgent com.pickem.bust-challenge, every minute)
  casino_bust_challenge.py status
"""
from __future__ import annotations

import datetime as dt
import json
import os
import subprocess
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))  # the CLI under python3 -I
import casino_promos as cp  # noqa: E402
import group_outbox as ob  # noqa: E402

CT = cp.CT
TEAM = "Brian"
GOAL = 10
START = dt.datetime(2026, 12, 17, 18, 0, tzinfo=CT)
END = dt.datetime(2026, 12, 18, 4, 0, tzinfo=CT)
LABEL = "com.pickem.bust-challenge"
STATE_FILE = cp.PRIVATE / "bust_challenge_20261217.json"
PLIST = Path.home() / "Library/LaunchAgents" / f"{LABEL}.plist"

CHALLENGE = ("Picky's got a challenge for you: go broke {goal} times tonight (by 4 AM) and you get a Players Club "
             "card for life, meaning $1,000 lands automatically every time you hit zero. You're at {n} so far.")
EARNED = ("{n} bankruptcies in one night. That's a lifetime achievement. Your Players Club card is active: every "
          "time you hit zero, $1,000 lands automatically. {url}")


def _utc(t: dt.datetime) -> str:
    return t.astimezone(dt.timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


def user_id() -> str:
    rows = cp.rest_get(f"teams?select=user_id&team_name=eq.{TEAM}&is_exhibition=is.false")
    if len(rows) != 1:
        raise RuntimeError(f"expected one team {TEAM!r}, got {len(rows)}")
    return rows[0]["user_id"]


def busts(uid: str) -> int:
    rows = cp.rest_get(f"casino_ledger?select=id&user_id=eq.{uid}&game=eq.broke"
                       f"&created_at=gte.{_utc(START)}&created_at=lt.{_utc(END)}")
    return len(rows)


def opted_out(uid: str) -> bool:
    if TEAM in cp.optouts():
        return True
    return any(r.get("out") for r in cp.rest_get(f"casino_promo_optout?select=out&user_id=eq.{uid}"))


def load() -> dict:
    return cp._read(STATE_FILE, {})


def save(st: dict) -> None:
    cp._write(STATE_FILE, st)


def dm(text: str, key: str, dry: bool, now: dt.datetime) -> str:
    handle = cp._team_handles().get(TEAM)
    # a dry run marks its key done in the outbox state, so it never uses the real key
    return ob.post_dm(TEAM, handle or "", [text], key=key + (":dry" if dry else ""), dry_run=True if dry else None,
                      now=now)


def stop(st: dict, why: str, dry: bool) -> None:
    """Done for good: record why, park the plist in disabled/ and boot the LaunchAgent out (last: it ends us)."""
    st["done"] = why
    save(st)
    cp.log("bust-challenge-done", team=TEAM, why=why)
    if dry or not PLIST.exists():
        return
    dest = PLIST.parent / "disabled" / PLIST.name
    dest.parent.mkdir(exist_ok=True)
    PLIST.rename(dest)
    subprocess.run(["launchctl", "bootout", f"gui/{os.getuid()}/{LABEL}"], check=False)


def challenge(dry: bool = False, now: dt.datetime | None = None) -> str:
    now = now or dt.datetime.now(CT)
    st = load()
    if st.get("challenge") and not dry:
        return "already sent"
    uid = user_id()
    if opted_out(uid):
        return "opted out"
    if ob.in_quiet_hours(now):
        return "quiet hours"
    n = busts(uid)
    r = dm(CHALLENGE.format(goal=GOAL, n=n), f"bust-challenge:{TEAM}:{START:%Y%m%d}", dry, now)
    cp.log("bust-challenge-dm", team=TEAM, busts=n, outbox=r, dry=dry)
    if r == "queued":
        st["challenge"] = {"at": now.isoformat(), "busts": n}
        save(st)
    return f"{r} (busts so far {n})"


def tick(dry: bool = False, now: dt.datetime | None = None) -> str:
    now = now or dt.datetime.now(CT)
    st = load()
    if st.get("done"):
        stop(st, st["done"], dry)
        return f"done: {st['done']}"
    uid = user_id()
    if not st.get("granted"):
        n = busts(uid)
        if n < GOAL:
            if now >= END:
                stop(st, f"missed ({n} busts)", dry)
                return f"missed: {n}"
            return f"waiting: {n}/{GOAL}"
        res = {"dry": True} if dry else cp.rpc("casino_grant_club", {"p_uid": uid})
        cp.log("bust-challenge-granted", team=TEAM, busts=n, result=res, dry=dry)
        if dry:
            return f"would grant at {n}"
        st["granted"] = {"at": now.isoformat(), "busts": n, "result": res}
        save(st)
    if opted_out(uid):
        stop(st, "granted, opted out of DMs", dry)
        return "granted, no DM (opted out)"
    if ob.in_quiet_hours(now):
        return "granted, DM waits for quiet hours to end"
    r = dm(EARNED.format(n=st["granted"]["busts"], url=cp.CASINO_URL), f"bust-challenge-earned:{TEAM}:{START:%Y%m%d}",
           dry, now)
    cp.log("bust-challenge-earned-dm", team=TEAM, outbox=r)
    if r == "paused":
        return "granted, DM held (outbox paused)"
    stop(st, f"granted, earned DM {r}", dry)
    return f"granted, earned DM {r}"


def main(argv: list[str]) -> int:
    cmd = argv[1] if len(argv) > 1 else "status"
    dry = "--dry" in argv
    if cmd == "challenge":
        print(challenge(dry))
    elif cmd == "tick":
        print(tick(dry))
    elif cmd == "status":
        print(json.dumps({"busts": busts(user_id()), "state": load()}, indent=1))
    else:
        print(__doc__)
        return 2
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv))
