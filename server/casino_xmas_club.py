"""
Picky's Christmas present (Charlie, 2026-12-23 12:59 CT: "Everyone who doesn't have the 1000 easy reload give it to
them as a picky Christmas present. Can text them directly"): a Players Club card for life for every real league team
that has opened the casino and is in neither the Players Club nor the Evil club, then ONE Picky DM each.

The grant is casino_grant_club (club_at only: no gift chips, no invite, no Vegas room; at 0 with nothing riding the
1,000 lands at once). No wallet yet = skipped: the function refuses them, and a wallet made here would use up their
first-visit welcome gift. Never the group. Quiet hours and the promo opt-out hold back the DM, not the grant.
Plain code, no model. Safe to run again: a grant is a no-op for a member, a DM key sends once ever.

  casino_xmas_club.py plan     who has it, who gets it, who can be texted (read only; saves the before state once)
  casino_xmas_club.py grant    grant and check each one against the ledger
  casino_xmas_club.py dm [--dry]   text everyone granted and checked, one at a time, waiting for each delivery
"""
from __future__ import annotations

import datetime as dt
import json
import sys
import time
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))  # the CLI under python3 -I
import casino_promos as cp  # noqa: E402
import group_outbox as ob  # noqa: E402

STATE_FILE = cp.PRIVATE / "casino_xmas_club_20261223.json"
SPACING_S = 25          # between one delivered DM and the next
DELIVER_WAIT_S = 150    # then stop and report; never resend
TEXT = ("Merry Christmas, {name}. Picky got you a Players Club card. From now on when you go broke at my casino, "
        "1,000 Picky Bucks just show up. No groveling.{zero} {url}")
ZERO = " You're broke right now, so the first 1,000 is already there."
ON_TABLE = " You still have chips sitting on a table. Lose those and the first 1,000 lands."


def compose(name: str, extra: str = "") -> str:
    return TEXT.format(name=name, zero=extra, url=cp.CASINO_URL)


def snapshot() -> list[dict]:
    wallets = {r["user_id"]: r for r in cp.rest_get("casino_wallets?select=user_id,balance,broke_grants")}
    vip = {r["user_id"]: r for r in cp.rest_get("casino_vip?select=user_id,status,club_at,evil_club_at")}
    out = {r["user_id"] for r in cp.rest_get("casino_promo_optout?select=user_id,out") if r["out"]}
    handles = cp._team_handles()
    rows = []
    for t in cp.rest_get("teams?select=team_id,team_name,user_id&is_exhibition=is.false&user_id=not.is.null&order=team_id"):
        w, v = wallets.get(t["user_id"]), vip.get(t["user_id"]) or {}
        rows.append({**t, "balance": w and w["balance"], "broke_grants": w and w["broke_grants"],
                     "status": v.get("status"), "club_at": v.get("club_at"), "evil_club_at": v.get("evil_club_at"),
                     "phone": t["team_name"] in handles,
                     "opted_out": t["user_id"] in out or t["team_name"] in cp.optouts()})
    return rows


def todo(rows: list[dict]) -> list[dict]:
    return [r for r in rows if r["balance"] is not None and not r["club_at"] and not r["evil_club_at"]]


def last_ledger_id() -> int:
    rows = cp.rest_get("casino_ledger?select=id&order=id.desc&limit=1")
    return rows[0]["id"] if rows else 0


def grant_one(r: dict) -> dict:
    """Grant, then read back: a member now, and the only money the grant moved is the club's 1,000 for someone at 0 (at 0 with
    a bet still riding isn't broke yet: nothing lands until that hand loses)."""
    uid, mark = r["user_id"], last_ledger_id()
    before = cp.rest_get(f"casino_wallets?select=balance&user_id=eq.{uid}")[0]["balance"]
    riding = cp.rpc("casino_riding", {"p_uid": uid})
    res = cp.rpc("casino_grant_club", {"p_uid": uid})
    after = cp.rest_get(f"casino_wallets?select=balance&user_id=eq.{uid}")[0]["balance"]
    club = cp.rest_get(f"casino_vip?select=club_at&user_id=eq.{uid}")
    led = cp.rest_get(f"casino_ledger?select=*&user_id=eq.{uid}&id=gt.{mark}&order=id")
    auto = [x for x in led if x["game"] == "broke" and (x.get("note") or {}).get("auto")]
    ok = bool(club and club[0]["club_at"]) and (
        (after == 1000 and len(led) == len(auto) == 1) if before == 0 and not riding else (after == before and not led))
    return {"team": r["team_name"], "result": res, "before": before, "riding": riding, "after": after, "ledger": led,
            "reloaded": bool(auto), "ok": ok}


def grant() -> None:
    st = cp._read(STATE_FILE, {})
    for r in todo(snapshot()):
        g = grant_one(r)
        st.setdefault("granted", {})[str(r["team_id"])] = g
        cp._write(STATE_FILE, st)
        cp.log("xmas-club-granted", **g)
        print(g["team"], g["before"], f"(riding {g['riding']})", "->", g["after"], "OK" if g["ok"] else "CHECK", flush=True)
        if not g["ok"]:
            raise SystemExit("stopped: that grant needs a look before the rest")


def delivery(key: str) -> str | None:
    """'dm-delivered' or the failure event for this key in the send log, None while it's still waiting."""
    for ln in reversed(ob.SEND_LOG.read_text().splitlines()[-300:]):
        e = json.loads(ln)
        if e.get("key") == key and e["event"] not in ("dm-queued", "dm-dry-run"):
            return e["event"] if not e.get("error") else f"{e['event']}: {e['error']}"
    return None


def dm(dry: bool) -> None:
    st, now_rows = cp._read(STATE_FILE, {}), {str(r["team_id"]): r for r in snapshot()}
    for tid, g in st.get("granted", {}).items():
        team, r, key = g["team"], now_rows[tid], f"casino-xmas-club:{tid}"
        now = dt.datetime.now(cp.CT)
        why = ("grant not verified" if not (g["ok"] and r["club_at"]) else "opted out" if r["opted_out"] else
               "no phone" if not r["phone"] else "quiet hours" if ob.in_quiet_hours(now) else
               "Charlie, no DM" if team == "Chuck P" else None)
        if why:
            print(team, "no DM:", why, flush=True)
            continue
        # a dry run marks its key done in the outbox state, so it never uses the real key
        extra = ZERO if g["reloaded"] else ON_TABLE if g["before"] == 0 else ""
        q = ob.post_dm(team, cp._team_handles()[team], [compose(cp._names().get(team) or team, extra)],
                       key=key + (f":dry:{now:%H%M%S}" if dry else ""), dry_run=dry, now=now)
        if q != "queued":
            print(team, q, flush=True)
            continue
        end, how = time.time() + DELIVER_WAIT_S, None
        while how is None and time.time() < end:
            time.sleep(3)
            how = delivery(key)
        print(team, how or "NOT CONFIRMED", flush=True)
        if how != "dm-delivered":
            raise SystemExit("stopped: delivery unclear, don't resend")
        time.sleep(SPACING_S)


def main(argv: list[str]) -> int:
    cmd = argv[1] if len(argv) > 1 else ""
    if cmd == "plan":
        rows, st = snapshot(), cp._read(STATE_FILE, {})
        if "before" not in st:
            cp._write(STATE_FILE, st | {"before": rows, "before_at": dt.datetime.now(cp.CT).isoformat()})
        get = {r["team_id"] for r in todo(rows)}
        for r in rows:
            what = "GETS IT" if r["team_id"] in get else "no wallet, skipped" if r["balance"] is None else "has it"
            print(f"{r['team_name']:22}{what:20} balance={r['balance']} phone={r['phone']} opted_out={r['opted_out']}")
    elif cmd == "grant":
        grant()
    elif cmd == "dm":
        dm("--dry" in argv)
    else:
        print(__doc__)
        return 2
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv))
