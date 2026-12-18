"""
Picky's birthday offer (Charlie, 2026-12-18: "Have picky send TG a birthday casino offer today. Make it juicy.",
then 10:36: "No that's way too generous" -> sized like a top-end normal promo).

ONE offer through the promo desk's own machinery: casino_promo_issue (kind free_chips, 10,000, segment 'birthday',
budget_exempt so a tapped-out house day can't refuse a birthday claim) -> casino_promo_validate -> a hand-written
Picky DM via group_outbox.post_dm (key casino-promo:<id>, so the runner's reconcile marks it delivered) ->
casino_promo_mark_sent. Same 10-minute bet clock as every chip bonus. Charlie's ask overrides the runner's
nights-and-weekends window and its 2-a-week / 48 h caps; quiet hours and the promo opt-out still hold.
Plain code, no model.

  casino_birthday.py send <team> [--dry]   --dry = casino_promo_preview + post_dm dry run (nothing written)
"""
from __future__ import annotations

import datetime as dt
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))  # the CLI under python3 -I
import casino_promos as cp  # noqa: E402
import group_outbox as ob  # noqa: E402

CT = cp.CT
AMOUNT = 10_000
KIND = "free_chips"
TEXT = ("Happy birthday, {name}. Another year older and still losing to me. Picky got you {amount} Picky Bucks "
        "on the house. Make a wish and blow it all at my tables: {link}" + cp.CHIPS_TAIL)


def user_id(team: str) -> str:
    rows = cp.rest_get(f"teams?select=user_id&team_name=eq.{team}&is_exhibition=is.false")
    if len(rows) != 1:
        raise RuntimeError(f"expected one team {team!r}, got {len(rows)}")
    return rows[0]["user_id"]


def opted_out(team: str, uid: str) -> bool:
    if team in cp.optouts():
        return True
    return any(r.get("out") for r in cp.rest_get(f"casino_promo_optout?select=out&user_id=eq.{uid}"))


def compose(team: str, offer_id) -> str:
    return TEXT.format(name=cp._names().get(team) or team, amount=f"{AMOUNT:,}", link=cp.link(offer_id))


def send(team: str, dry: bool = False, now: dt.datetime | None = None) -> str:
    now = now or dt.datetime.now(CT)
    uid = user_id(team)
    if opted_out(team, uid):
        return "opted out"
    if ob.in_quiet_hours(now):
        return "quiet hours"
    handle = cp._team_handles().get(team)
    if not handle:
        return "no mapped phone"
    params = {"amount": AMOUNT, "budget_exempt": True}
    args = {"p_uid": uid, "p_kind": KIND, "p_params": params, "p_segment": "birthday",
            "p_why": "birthday offer, Charlie asked", "p_pick": None, "p_hours": cp.OFFER_HOURS}
    if dry:
        v = cp.rpc("casino_promo_preview", args)
        if not (v or {}).get("ok"):
            return f"invalid: {(v or {}).get('why')}"
        r = ob.post_dm(team, handle, [compose(team, "PREVIEW")], key=f"casino-birthday-dry:{team}:{now:%Y%m%d%H%M}",
                       dry_run=True, now=now)
        return f"dry: {r} (validated {v})"
    oid = cp.rpc("casino_promo_issue", args)
    v = cp.rpc("casino_promo_validate", {"p_id": oid})
    if not (v or {}).get("ok"):
        cp.rpc("casino_promo_mark_sent", {"p_id": oid, "p_status": "void"})
        cp.log("birthday-invalid", offer=oid, team=team, why=(v or {}).get("why"))
        return f"invalid: {(v or {}).get('why')}"
    text = compose(team, oid)
    r = ob.post_dm(team, handle, [text], key=f"casino-promo:{oid}", expires_s=cp.DM_EXPIRES_S, dry_run=False, now=now)
    cp.rpc("casino_promo_mark_sent", {"p_id": oid, "p_status": "queued" if r == "queued" else "void"})
    if r == "queued":
        with cp._lock(wait=True):  # the runner's reconcile turns queued -> delivered from the send log
            st = cp.state()
            st.setdefault("queued", {})[str(oid)] = now.timestamp()
            cp.save_state(st)
    cp.log("birthday-sent" if r == "queued" else "birthday-not-sent", offer=oid, team=team, kind=KIND,
           params=params, text=text, outbox=r, validated=v)
    return f"{r} offer {oid}: {text}"


def main(argv: list[str]) -> int:
    if len(argv) < 3 or argv[1] != "send":
        print(__doc__)
        return 2
    print(send(argv[2], dry="--dry" in argv))
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv))
