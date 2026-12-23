"""
The underground casino: one free roulette spin for ONE player (Charlie, 2026-12-23, for Ackbar: "You met a shady
character in the alley and got invited to an underground casino away from the mob. They give you one free $75k
roulette spin").

Same path as the birthday offer (casino_birthday.py): issue -> casino_promo_validate -> a hand-written Picky DM via
group_outbox.post_dm (key casino-promo:<id>, so the runner's reconcile marks it delivered) -> casino_promo_mark_sent.
The offer is kind free_roulette (migration 20261223190000): any ONE bet on the table, he keeps the winnings, a loss costs
nothing, no bet clock, outside the giveaway budget. The runner and the bandit can't pick it. Quiet hours and the
promo opt-out hold. A player who already got one isn't sent another without --again. Plain code, no model.

  casino_underground.py send <team> [--dry] [--again]   --dry = validated and rolled back, nothing written
"""
from __future__ import annotations

import datetime as dt
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))  # the CLI under python3 -I
import casino_birthday as bd  # noqa: E402
import casino_promos as cp  # noqa: E402
import group_outbox as ob  # noqa: E402

STAKE = 75_000
TEXT = ("You met a shady character in the alley and got invited to an underground casino, away from the mob. "
        "They're giving you one free $75k roulette spin: {link}")


def had_one(uid: str) -> bool:
    return bool(cp.rest_get(f"casino_promo_offers?select=id&user_id=eq.{uid}&kind=eq.free_roulette&status=neq.void"))


def send(team: str, dry: bool = False, again: bool = False, now: dt.datetime | None = None) -> str:
    now = now or dt.datetime.now(cp.CT)
    uid = bd.user_id(team)
    if bd.opted_out(team, uid):
        return "opted out"
    if ob.in_quiet_hours(now):
        return "quiet hours"
    handle = cp._team_handles().get(team)
    if not handle:
        return "no mapped phone"
    if not again and had_one(uid):
        return "already sent one (--again for another)"
    args = {"p_uid": uid, "p_stake": STAKE, "p_why": "underground casino, Charlie asked", "p_hours": cp.OFFER_HOURS}
    if dry:
        v = cp.rpc("casino_promo_preview_roulette", args)
        if not (v or {}).get("ok"):
            return f"invalid: {(v or {}).get('why')}"
        r = ob.post_dm(team, handle, [TEXT.format(link=cp.link("PREVIEW"))],
                       key=f"casino-underground-dry:{team}:{now:%Y%m%d%H%M%S}", dry_run=True, now=now)
        return f"dry: {r} (validated {v})"
    oid = cp.rpc("casino_promo_issue_roulette", args)
    v = cp.rpc("casino_promo_validate", {"p_id": oid})
    if not (v or {}).get("ok"):
        cp.rpc("casino_promo_mark_sent", {"p_id": oid, "p_status": "void"})
        cp.log("underground-invalid", offer=oid, team=team, why=(v or {}).get("why"))
        return f"invalid: {(v or {}).get('why')}"
    text = TEXT.format(link=cp.link(oid))
    r = ob.post_dm(team, handle, [text], key=f"casino-promo:{oid}", expires_s=cp.DM_EXPIRES_S, dry_run=False, now=now)
    cp.rpc("casino_promo_mark_sent", {"p_id": oid, "p_status": "queued" if r == "queued" else "void"})
    if r == "queued":
        with cp._lock(wait=True):  # the runner's reconcile turns queued -> delivered from the send log
            st = cp.state()
            st.setdefault("queued", {})[str(oid)] = now.timestamp()
            cp.save_state(st)
    cp.log("underground-sent" if r == "queued" else "underground-not-sent", offer=oid, team=team, kind="free_roulette",
           params={"stake": STAKE}, text=text, outbox=r, validated=v)
    return f"{r} offer {oid}: {text}"


def main(argv: list[str]) -> int:
    if len(argv) < 3 or argv[1] != "send":
        print(__doc__)
        return 2
    print(send(argv[2], dry="--dry" in argv, again="--again" in argv))
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv))
