"""
Picky's casino promo desk (casino_promos.py, 2026-12-12): features + segments, the rules, the Thompson-sampling
bandit, the anti-spam skips, the Picky-voice copy, delivery through group_outbox.post_dm (pre-send validation, dry
run, kill switch, quiet hours, reconcile), the canary's pause + ONE alert, the "stop promos" DM parser, and that the
whole thing never touches Claude (no coach, no picky_claude / brain / local model import). Fake DB, no network.
The money side (every offer kind through the real RPCs) is tools/casino/sql/promos.test.sql.

Run:  ./.venv/bin/python3 -I test_casino_promos.py
"""
from __future__ import annotations

import datetime as dt
import json
import os
import random
import sys
import tempfile
from pathlib import Path

TMP = tempfile.mkdtemp(prefix="promo-test-")
os.environ["PICKY_PRIVATE_DIR"] = TMP
os.environ["PICKY_PROMO_NO_ALERT"] = "1"
HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
import casino_promos as P  # noqa: E402
import group_outbox as ob  # noqa: E402
import offseason  # noqa: E402

SEND_WINDOW = P.send_window
P.send_window = lambda now: True  # the other run tests use a Monday 15:30; test_nights_and_weekends_only checks it

CT = P.CT
NOON = dt.datetime(2026, 12, 14, 15, 30, tzinfo=CT)   # a Monday, the 15:30 (afternoon) run
MEMBERS = {"members": [{"team": f"Team {i}", "name": f"Name{i}", "handles": [f"+1555000000{i}"]} for i in range(10)]}


def setup_private():
    for p in Path(TMP).glob("*"):
        if p.is_file():
            p.unlink()
    for p in (Path(TMP) / "picky_outbox").glob("*"):
        p.unlink()
    (Path(TMP) / "picky_group_members.json").write_text(json.dumps(MEMBERS))
    (Path(TMP) / "picky_group_config.json").write_text(json.dumps({"dry_run": False, "group_guid": "any;+;x"}))


def row(i, **kw):
    """A casino_promo_stats() row: an afternoon regular who played 2 days ago."""
    r = {"user_id": f"u{i}", "team_id": i, "team": f"Team {i}", "balance": 20_000, "total": 20_000, "broke_grants": 0,
         "tier": None, "vip": "none", "vip_at": 100_000, "allowed": True, "wallet_at": "2026-12-10T12:00:00+00:00",
         "last_play": (NOON - dt.timedelta(days=2)).isoformat(), "plays_30d": {"blackjack": 2, "slots": 2},
         "plays_7d": 4, "days_14": ["2026-12-12"], "hours": {"14": 6}, "optout": False, "promos_7d": 0,
         "last_promo": None, "open_offer": False}
    return r | kw


def one(r, outcomes=(), paused=(), opted=(), now=NOON):
    ob_h = {f"Team {i}": f"+1555000000{i}" for i in range(10)}
    return P.plan([r], list(outcomes), now, set(paused), set(opted), ob_h)[0]


# ------------------------------------------------------------------------------------------------ targeting
def test_segments_and_rules():
    lapsed = one(row(1, last_play=(NOON - dt.timedelta(days=6)).isoformat(), hours={"20": 9}))
    assert lapsed["action"] == "offer" and lapsed["segment"] == "lapsed" and lapsed["kind"] in ("comeback",), lapsed
    assert lapsed["params"] == {"amount": 5000} and "no bet in 6 days" in lapsed["why"]
    long_gone = one(row(1, last_play=(NOON - dt.timedelta(days=12)).isoformat()))
    assert long_gone["params"] == {"amount": 7500}
    broke = one(row(2, balance=200, total=200))
    assert broke["segment"] == "broke" and broke["kind"] == "free_chips" and broke["params"] == {"amount": 2500}, broke
    diamond = one(row(3, broke_grants=222, balance=0, total=0))
    assert diamond["segment"] == "near_diamond" and diamond["kind"] in ("tier_push", "free_chips", "reload_match"), diamond
    assert "tier_push" in diamond["pick"]["scores"]
    vegas = one(row(4, balance=85_000, total=85_000))
    assert vegas["segment"] == "near_vegas" and "vegas_teaser" in vegas["pick"]["scores"], vegas
    assert vegas["pick"]["features"]["to_vegas"] == 15_000
    invited = one(row(4, balance=85_000, total=85_000, vip="invited"))
    assert invited.get("segment") != "near_vegas"
    bj = one(row(5, plays_30d={"blackjack": 30}, plays_7d=10))
    assert bj["segment"] == "blackjack_fan" and bj["kind"] in ("insurance", "free_spins"), bj
    sc = bj["pick"]["scores"]
    assert sc["insurance"]["mean"] > sc["free_spins"]["mean"], "his own game starts ahead of the slots cross-sell"
    wins = sum(one(row(5, user_id=f"bj{d}", plays_30d={"blackjack": 30}, plays_7d=10))["kind"] == "insurance" for d in range(40))
    assert wins >= 28, wins
    assert next(c for c in P.candidates(P.features(row(5, plays_30d={"blackjack": 30}), NOON), "blackjack_fan")
                if c["kind"] == "insurance")["params"] == {"cap": 1000}
    slots = one(row(6, plays_30d={"slots": 20}))
    assert slots["kind"] == "free_spins" and slots["params"] == {"spins": 5, "bet": 500}, slots
    streak = one(row(7, days_14=["2026-12-14", "2026-12-13", "2026-12-12"], last_play=(NOON - dt.timedelta(hours=5)).isoformat()))
    assert streak["segment"] == "streak" and "streak" in streak["pick"]["scores"], streak
    plain = one(row(8))
    assert plain["action"] == "skip" and plain["why"].startswith("nothing fits"), plain


def test_skips():
    assert one(row(1, last_play=(NOON - dt.timedelta(hours=1)).isoformat()))["why"].startswith("played 1.0 h ago")
    assert one(row(1, balance=0, total=0, optout=True))["why"] == "opted out"
    assert one(row(1, balance=0, total=0), opted={"Team 1"})["why"] == "opted out"
    assert one(row(1, balance=0, total=0, promos_7d=2))["why"] == "2 promos this week"
    assert one(row(1, balance=0, total=0, last_promo=(NOON - dt.timedelta(hours=30)).isoformat()))["why"] == "a promo in the last 48 h"
    assert one(row(1, balance=0, total=0, open_offer=True))["why"] == "an offer is still open"
    assert one(row(1, balance=0, total=0, allowed=False))["why"] == "not a league member"
    assert one(row(1, balance=0, total=0, team=None))["why"] == "not a league member"
    assert one(row(42, team="Team 42", balance=0, total=0))["why"] == "no mapped phone"
    # time of day: an evening player isn't messaged at the afternoon run (unless they've lapsed)
    assert one(row(1, balance=0, total=0, hours={"21": 8}))["why"] == "plays in the evening"
    assert one(row(1, balance=0, total=0, hours={"21": 8}), now=NOON.replace(hour=19))["action"] == "offer"
    assert one(row(1, hours={"21": 8}, last_play=(NOON - dt.timedelta(days=5)).isoformat()))["action"] == "offer"
    # a paused kind is never picked
    assert one(row(2, balance=200, total=200), paused={"free_chips"})["action"] == "skip"


def test_bandit_learns_and_is_deterministic():
    # a blackjack fan who's also a slots player: insurance vs free spins, equal priors
    r = row(5, plays_30d={"blackjack": 30, "slots": 30}, plays_7d=10)
    t0 = one(r)
    assert t0 == one(r), "same day, same player, same pick"
    seg = t0["segment"]
    win = [{"kind": "free_spins", "segment": seg, "closed": True, "returned": True}] * 12 \
        + [{"kind": "insurance", "segment": seg, "closed": True, "returned": False}] * 12
    picks = {"free_spins": 0, "insurance": 0}
    for d in range(60):
        p = one(r | {"user_id": f"x{d}"}, outcomes=win)
        picks[p["kind"]] += 1
    assert picks["free_spins"] >= 55, picks
    # open windows don't count, other segments count a quarter
    t = P.tallies([{"kind": "comeback", "segment": "lapsed", "closed": False, "returned": True}])
    assert t["seg_kind"] == {} and t["kind"] == {}
    t = P.tallies([{"kind": "comeback", "segment": "broke", "closed": True, "returned": True}] * 4)
    a, b = P.posterior({"kind": "comeback", "prior": (3, 2)}, "lapsed", t)
    assert (a, b) == (4.0, 2.0)
    # explainable: the scores and the features are in the pick
    assert set(t0["pick"]["scores"]) == {"insurance", "free_spins"} and "draw" in t0["pick"]["scores"]["insurance"]


# ------------------------------------------------------------------------------------------------ copy
def test_templates():
    setup_private()
    f = P.features(row(3, broke_grants=222, balance=85_000, total=85_000, last_play=(NOON - dt.timedelta(days=6)).isoformat(),
                       days_14=["2026-12-14", "2026-12-13", "2026-12-12"]), NOON)
    params = {k: v["test"] for k, v in {
        "free_chips": {"test": {"amount": 2500}}, "comeback": {"test": {"amount": 5000}}, "streak": {"test": {"amount": 3000}},
        "reload_match": {"test": {"mult": 2, "cap": 1000}}, "tier_push": {"test": {"mult": 3, "cap": 2000}},
        "insurance": {"test": {"cap": 5000}}, "free_spins": {"test": {"spins": 5, "bet": 500}},
        "vegas_teaser": {"test": {"pct": 25, "cap": 10000}},
        "bounce_back": {"test": {"amount": 20000, "loss": 77000, "wager": 20000, "wager_min": 10}}}.items()}
    assert set(params) == set(P.TEMPLATES)
    for kind, pool in P.TEMPLATES.items():
        for oid in range(40):
            text, idx = P.compose(kind, params[kind], f, "Brian", 1000 + oid, first=oid % 2 == 0)
            assert len(text) <= 280, (kind, len(text), text)
            assert "—" not in text and "{" not in text and "}" not in text, text
            assert f"casino.html?offer={1000 + oid}" in text and "Brian" in text, text
            assert (oid % 2 == 0) == text.endswith("stop promos' and I'll quit."), text
            assert P.compose(kind, params[kind], f, "Brian", 1000 + oid, False, last_tpl=idx)[1] != idx or len(pool) == 1
            # chip bonuses say the clock starts at claim (Charlie 2026-12-13); nothing says "expires" in minutes
            assert (P.CHIPS_TAIL in text) == (kind in P.CHIPS_TAIL_KINDS), text
            assert "minutes to claim" not in text and "gone in" not in text, text
    t, _ = P.compose("tier_push", {"mult": 3, "cap": 2000}, f, "Brian", 7, False)
    assert "3 reloads from Diamond" in t or "3 more reloads" in t, t
    t, _ = P.compose("vegas_teaser", {"pct": 25, "cap": 10000}, f, "Brian", 7, False)
    assert "15,000" in t and "+25%" in t, t
    t, _ = P.compose("comeback", {"amount": 5000}, f, "Brian", 7, False)
    assert "5,000" in t


# ------------------------------------------------------------------------------------------------ delivery
class FakeDB:
    def __init__(self, stats, valid=True, killed=False, paused=(), canary=None):
        self.stats, self.valid, self.killed, self.paused = stats, valid, killed, list(paused)
        self.calls, self.offers, self.canary_res = [], {}, canary

    def __call__(self, fn, args=None, timeout=20.0):
        self.calls.append((fn, args))
        if fn == "casino_promo_sweep":
            return {"expired": 0, "killed": self.killed, "paused": self.paused}
        if fn == "casino_promo_canary":
            return self.canary_res or {"ok": True, "kinds": {k: {"ok": True} for k in P.TEMPLATES}}
        if fn == "casino_promo_stats":
            return self.stats
        if fn == "casino_promo_outcomes":
            return []
        if fn == "casino_promo_issue":
            oid = 500 + len(self.offers)
            self.offers[oid] = dict(args, status="offered")
            return oid
        if fn == "casino_promo_validate":
            return {"ok": True, "expect": 2500, "got": 2500} if self.valid else {"ok": False, "why": "redeem failed: boom"}
        if fn == "casino_promo_preview":
            return {"ok": self.valid}
        if fn == "casino_promo_mark_sent":
            self.offers.setdefault(args["p_id"], {})["send"] = args["p_status"]
            return None
        if fn == "casino_promo_set_pause":
            (self.paused.append if args["p_paused"] else self.paused.remove)(args["p_kind"])
            return None
        if fn == "casino_promo_optout_team":
            return True
        raise AssertionError(fn)


def outbox():
    return [json.loads(p.read_text()) for p in sorted((Path(TMP) / "picky_outbox").glob("*.json"))]


def with_db(db):
    real = P.rpc
    P.rpc = db
    return real


def test_run_sends_validated_offers_only():
    setup_private()
    stats = [row(1, balance=0, total=0), row(2, balance=0, total=0, last_play=(NOON - dt.timedelta(hours=1)).isoformat())]
    db = FakeDB(stats)
    real = with_db(db)
    try:
        out = P.run(dry=False, now=NOON, echo=lambda *a: None)
    finally:
        P.rpc = real
    assert [s["result"] for s in out["sent"]] == ["queued"], out
    fns = [c[0] for c in db.calls]
    assert fns.index("casino_promo_issue") < fns.index("casino_promo_validate") < fns.index("casino_promo_mark_sent")
    (item,) = outbox()
    assert item["kind"] == "dm" and item["to"] == "+15550000001" and item["key"] == "casino-promo:500", item
    assert "casino.html?offer=500" in item["texts"][0] and len(item["texts"]) == 1
    assert db.offers[500]["send"] == "queued"
    log = [json.loads(x) for x in (Path(TMP) / "casino_promos.jsonl").read_text().splitlines()]
    sent = next(r for r in log if r["event"] == "sent")
    assert sent["why"].startswith("broke: down to 0") and sent["pick"]["scores"], sent
    assert any(r["event"] == "skip" and r["team"] == "Team 2" for r in log)
    # the next run: the reconcile reads the watcher's delivery from the send log
    ob.log_event("dm-delivered", id=item["id"], kind="dm", key="casino-promo:500", sent=1, of=1, error="")
    db2 = FakeDB([])
    real = with_db(db2)
    try:
        P.run(dry=False, now=NOON + dt.timedelta(hours=4), echo=lambda *a: None)
    finally:
        P.rpc = real
    assert ("casino_promo_mark_sent", {"p_id": 500, "p_status": "delivered"}) in db2.calls, db2.calls


def test_failed_validation_sends_nothing():
    setup_private()
    db = FakeDB([row(1, balance=0, total=0)], valid=False)
    real = with_db(db)
    try:
        out = P.run(dry=False, now=NOON, echo=lambda *a: None)
    finally:
        P.rpc = real
    assert out["sent"][0]["result"] == "invalid" and outbox() == []
    assert db.offers[500]["send"] == "void"


def test_dry_run_writes_nothing_and_texts_nobody():
    setup_private()
    db = FakeDB([row(1, balance=0, total=0)])
    real = with_db(db)
    seen = []
    try:
        out = P.run(dry=True, now=NOON, echo=seen.append)
    finally:
        P.rpc = real
    assert out["sent"][0]["result"] == "dry-run" and outbox() == [] and db.offers == {}
    assert "casino_promo_issue" not in [c[0] for c in db.calls] and "casino_promo_preview" in [c[0] for c in db.calls]
    assert seen and "[dry-run] dm Team 1" in seen[0]
    assert any(json.loads(x)["event"] == "dm-dry-run" for x in ob.SEND_LOG.read_text().splitlines())


def test_kill_switches_and_quiet_hours():
    setup_private()
    for kw, now in (({"killed": True}, NOON), ({}, NOON.replace(hour=23, minute=45))):
        db = FakeDB([row(1, balance=0, total=0)], **kw)
        real = with_db(db)
        try:
            out = P.run(dry=False, now=now, echo=lambda *a: None)
        finally:
            P.rpc = real
        assert out["sent"] == [] and out["stopped"] in ("killed", "quiet hours") and outbox() == [], out
    P.KILL_FILE.write_text("")
    db = FakeDB([row(1, balance=0, total=0)])
    real = with_db(db)
    try:
        out = P.run(dry=False, now=NOON, echo=lambda *a: None)
    finally:
        P.rpc = real
        P.KILL_FILE.unlink()
    assert out["stopped"] == "killed" and outbox() == []


def test_run_cap():
    setup_private()
    db = FakeDB([row(i, balance=0, total=0) for i in range(9)])
    real = with_db(db)
    try:
        out = P.run(dry=False, now=NOON, echo=lambda *a: None)
    finally:
        P.rpc = real
    assert len(out["sent"]) == P.MAX_PER_RUN == len(outbox())


def test_nights_and_weekends_only():
    """All year (Charlie 2026-12-12): Mon-Fri from 17:30 CT, Sat/Sun any time; a work-hours run sends nothing."""
    mon = dt.datetime(2026, 12, 14, tzinfo=CT)
    assert not SEND_WINDOW(mon.replace(hour=10, minute=30)) and not SEND_WINDOW(mon.replace(hour=17, minute=29))
    assert SEND_WINDOW(mon.replace(hour=17, minute=30)) and SEND_WINDOW(mon.replace(hour=18, minute=30))
    assert not SEND_WINDOW(mon.replace(day=18, hour=15, minute=30)), "Friday afternoon"
    assert SEND_WINDOW(mon.replace(day=19, hour=10, minute=30)) and SEND_WINDOW(mon.replace(day=20, hour=15, minute=30))
    assert not SEND_WINDOW(dt.datetime(2026, 12, 14, 16, 0, tzinfo=dt.timezone.utc)), "10:00 CT given in UTC"
    setup_private()
    P.send_window = SEND_WINDOW
    try:
        for now, sends in ((NOON, False), (NOON.replace(hour=18, minute=30), True), (NOON.replace(day=19), True)):
            setup_private()
            db = FakeDB([row(1, balance=0, total=0, hours={"20": 3})])
            real = with_db(db)
            try:
                out = P.run(dry=False, now=now, echo=lambda *a: None)
            finally:
                P.rpc = real
            if sends:
                assert [s["result"] for s in out["sent"]] == ["queued"] and len(outbox()) == 1, (now, out)
            else:
                assert out.get("stopped") == "work hours" and out["sent"] == [] and outbox() == [], out
                assert "casino_promo_issue" not in [c[0] for c in db.calls]
    finally:
        P.send_window = lambda now: True


def test_offseason_caps():
    """Offseason (offseason.py): one promo per player per 14 days, at most 2 DMs a run. In season: unchanged."""
    setup_private()
    offseason.FLAG_FILE.write_text("on")
    try:
        assert one(row(1, balance=0, total=0, last_promo=(NOON - dt.timedelta(days=5)).isoformat()),
                   )["action"] == "offer", "plan() alone keeps the in-season 48 h gap"
        db = FakeDB([row(i, balance=0, total=0) for i in range(9)]
                    + [row(9, balance=0, total=0, last_promo=(NOON - dt.timedelta(days=13)).isoformat())])
        real = with_db(db)
        try:
            out = P.run(dry=False, now=NOON, echo=lambda *a: None)
        finally:
            P.rpc = real
        assert out["offseason"] and len(out["sent"]) == offseason.OFFSEASON_PROMOS_PER_RUN == 2 == len(outbox()), out
        log = [json.loads(x) for x in (Path(TMP) / "casino_promos.jsonl").read_text().splitlines()]
        assert any(r["event"] == "skip" and r["team"] == "Team 9" and r["why"] == "a promo in the last 14 days"
                   for r in log), [r for r in log if r.get("team") == "Team 9"]
        assert sum(r["event"] == "skip" and r["why"] == "run cap" for r in log) == 7
        # 15 days later: Team 9 is due again
        p = P.plan([row(9, balance=0, total=0, last_promo=(NOON - dt.timedelta(days=15)).isoformat())], [], NOON,
                   set(), set(), {"Team 9": "+15550000009"}, gap_h=14 * 24)
        assert p[0]["action"] == "offer", p
        offseason.FLAG_FILE.write_text("off")
        setup_private()
        db = FakeDB([row(i, balance=0, total=0) for i in range(9)])
        real = with_db(db)
        try:
            out = P.run(dry=False, now=NOON, echo=lambda *a: None)
        finally:
            P.rpc = real
        assert not out["offseason"] and len(out["sent"]) == P.MAX_PER_RUN, out
    finally:
        offseason.FLAG_FILE.unlink(missing_ok=True)


def test_canary_pauses_and_alerts_once():
    setup_private()
    bad = {"ok": False, "kinds": {k: {"ok": k != "insurance", "why": "refund wrong"} for k in P.TEMPLATES}}
    db = FakeDB([], canary=bad)
    real = with_db(db)
    try:
        P.run(dry=False, now=NOON, echo=lambda *a: None)
        assert db.paused == ["insurance"]
        st = P.state()
        st.pop("canary_day")
        P.save_state(st)
        P.run(dry=False, now=NOON + dt.timedelta(days=1), echo=lambda *a: None)   # still broken: no 2nd text
        assert db.paused == ["insurance"]
        alerts = [json.loads(x) for x in P.LOG_FILE.read_text().splitlines() if json.loads(x)["event"] == "alert-dry"]
        assert len(alerts) == 1 and "insurance" in alerts[0]["text"] and len(alerts[0]["text"]) < 200, alerts
        db.canary_res = None   # fixed: un-paused, and a later break texts again
        st = P.state()
        st.pop("canary_day")
        P.save_state(st)
        P.run(dry=False, now=NOON + dt.timedelta(days=2), echo=lambda *a: None)
        assert db.paused == [] and "insurance" not in P.state()["canary_paused"]
        # canary once a day: a second run the same day doesn't run it
        n = sum(1 for c in db.calls if c[0] == "casino_promo_canary")
        P.run(dry=False, now=NOON + dt.timedelta(days=2, hours=4), echo=lambda *a: None)
        assert sum(1 for c in db.calls if c[0] == "casino_promo_canary") == n
        # a pause the commissioner made is not lifted by the canary
        db.paused.append("streak")
        st = P.state()
        st.pop("canary_day")
        P.save_state(st)
        P.run(dry=False, now=NOON + dt.timedelta(days=3), echo=lambda *a: None)
        assert db.paused == ["streak"]
    finally:
        P.rpc = real


def test_alert_loads_the_real_senders_shape():
    """uptime.py has dataclasses, which need the module in sys.modules while it loads (12-31: the alert crashed the run)."""
    setup_private()
    fake = Path(TMP) / "fake_uptime.py"
    fake.write_text("from __future__ import annotations\nfrom dataclasses import dataclass\n\n\n@dataclass\nclass Svc:\n"
                    "    name: str\n\n\nSENT = []\n\n\ndef send_text(text):\n    SENT.append(text)\n    return True\n")
    real, quiet = P.UPTIME, os.environ.pop("PICKY_PROMO_NO_ALERT")
    P.UPTIME = fake
    try:
        st = {}
        assert P.alert("hi", "k", st) and "k" in st["alerts"]
        assert not P.alert("hi", "k", st)
        assert sys.modules["uptime_for_promos"].SENT == ["hi"]
    finally:
        P.UPTIME = real
        os.environ["PICKY_PROMO_NO_ALERT"] = quiet
        sys.modules.pop("uptime_for_promos", None)


# ------------------------------------------------------------------------------------------- big loss -> bounce-back
def ledger(balances, end, uid="u1", start_id=1000, step_min=2, game="blackjack"):
    """casino_ledger rows walking a wallet through `balances` (the first is the starting balance), the last row at `end`."""
    rows, prev = [], balances[0]
    n = len(balances) - 1
    for k, bal in enumerate(balances[1:]):
        at = end - dt.timedelta(minutes=step_min * (n - 1 - k))
        rows.append({"id": start_id + k, "user_id": uid, "game": game, "delta": bal - prev, "balance_after": bal,
                     "note": {"table": 1, "hand": k, "kind": "bet" if bal < prev else "payout"},
                     "created_at": at.astimezone(dt.timezone.utc).isoformat()})
        prev = bal
    return rows


def test_bigloss_thresholds():
    end = NOON
    fires = P.crash(ledger([80_000, 40_000, 3000], end))
    assert fires and fires["peak"] == 80_000 and fires["after"] == 3000 and fires["loss"] == 77_000, fires
    assert P.crash(ledger([300, 0], end)) is None, "a small stack never triggers"
    assert P.crash(ledger([60_000, 30_000, 1000], end)) is None, "60k -> 1k: peak under 75k"
    assert P.crash(ledger([75_000, 6000], end)) is None, "75k -> 6k: still 5,000 or more"
    assert P.crash(ledger([75_000, 4999], end)), "75k exactly -> under 5k fires"
    assert P.crash(ledger([74_999, 0], end)) is None
    # the peak can come from any point in the window, not just the start
    assert P.crash(ledger([10_000, 90_000, 50_000, 2000], end))["peak"] == 90_000
    # balance + riding: chips on a hold'em table aren't a loss
    assert P.crash(ledger([80_000, 2000], end), total=70_000) is None
    assert P.crash(ledger([80_000, 2000], end), total=4000)
    # a stack built on promo chips doesn't count: 50k + a 30k promo, then lost
    rs = ledger([50_000, 50_000], end - dt.timedelta(minutes=10))
    rs.append({"id": 2000, "user_id": "u1", "game": "promo", "delta": 30_000, "balance_after": 80_000,
               "note": {"offer": 9, "kind": "apology"}, "created_at": (end - dt.timedelta(minutes=8)).isoformat()})
    rs += ledger([80_000, 1000], end, start_id=2001)
    assert P.crash(rs) is None, "losing a promo back never triggers"
    # once fired it can't fire again until they've been back at 75,000
    rs = ledger([80_000, 3000], end - dt.timedelta(hours=2))
    hit = P.crash(rs)
    more = rs + ledger([3000, 40_000, 1000], end, start_id=1100)
    assert P.crash(more, after_id=hit["ledger_id"]) is None
    again = rs + ledger([3000, 90_000, 1000], end, start_id=1100)
    assert P.crash(again, after_id=hit["ledger_id"])["peak"] == 90_000
    # the offer: a flat 20,000; once accepted, wager all of it within 10 minutes (Charlie 2026-12-12 correction)
    assert P.bounce_params(77_000) == {"amount": 20_000, "loss": 77_000, "wager": 20_000, "wager_min": 10}
    assert {P.bounce_params(x)["amount"] for x in (70_001, 500_000, 10**7)} == {20_000}


class BigLossDB(FakeDB):
    def __init__(self, stats, ledger_rows, recent=(), **kw):
        super().__init__(stats, **kw)
        self.ledger, self.recent = ledger_rows, list(recent)

    def get(self, path, timeout=20.0):
        self.calls.append(("GET", path))
        if path.startswith("casino_ledger?"):
            return list(self.ledger)
        if path.startswith("casino_promo_offers?"):
            return [{"user_id": u} for u in self.recent]
        raise AssertionError(path)


def bl_run(db, now, dry=False):
    real, real_get = P.rpc, P.rest_get
    P.rpc, P.rest_get = db, db.get
    try:
        return P.bigloss(dry=dry, now=now, echo=lambda *a: None)
    finally:
        P.rpc, P.rest_get = real, real_get


def crashed(total=3000, last_play=None, **kw):
    """Team 1's stats after crashing 80k -> 3k; their last bet 20 min before NOON."""
    lp = last_play or (NOON - dt.timedelta(minutes=20))
    return row(1, balance=total, total=total, last_play=lp.isoformat(), **kw)


def test_bigloss_waits_for_the_table_then_sends_once():
    setup_private()
    end = NOON - dt.timedelta(minutes=3)  # still at the table
    db = BigLossDB([crashed(last_play=end)], ledger([80_000, 40_000, 3000], end))
    out = bl_run(db, NOON)
    assert out["found"] == [] and out["sent"] == [] and not any(c[0] == "casino_promo_issue" for c in db.calls), out
    # 12 minutes later they're gone: found and sent
    later = NOON + dt.timedelta(minutes=9)
    out = bl_run(db, later)
    assert [f["loss"] for f in out["found"]] == [77_000], out
    assert out["sent"] == [{"team": "Team 1", "params": {"amount": 20_000, "loss": 77_000, "wager": 20_000, "wager_min": 10}, "rule": "crash",
                            "result": "queued"}], out
    offer = next(o for o in db.offers.values() if o.get("p_kind") == "bounce_back")
    assert offer["p_segment"] == "big_loss" and "80,000" in offer["p_why"] and offer["p_pick"]["peak"] == 80_000
    msgs = outbox()
    assert len(msgs) == 1 and msgs[0]["texts"][0].startswith(
        "Name1, rough night. 20,000 Picky Bucks on me. Catch: once you accept, you've got 10 minutes to put all of it "
        "in play. https://") and "casino.html?offer=" in msgs[0]["texts"][0], msgs
    assert msgs[0]["texts"][0].endswith("stop promos' and I'll quit."), "first promo carries the opt-out"
    # no short claim deadline: the offer keeps the normal expiry (the wagering clock starts on ACCEPT, in the DB)
    assert not any(c[0] == "PATCH" for c in db.calls) and "clocks" not in P.state()
    # the next scans: nothing new, nothing sent again
    n = len(db.offers)
    bl_run(db, later + dt.timedelta(minutes=5))
    db.ledger = db.ledger + ledger([3000, 2000], later + dt.timedelta(minutes=20), start_id=1500)
    out = bl_run(db, later + dt.timedelta(minutes=40))
    assert out["found"] == [] and len(db.offers) == n and len(outbox()) == 1, out


def test_bigloss_small_stacks_never_scan_the_stats():
    setup_private()
    end = NOON - dt.timedelta(minutes=30)
    db = BigLossDB([crashed()], ledger([300, 0], end) + ledger([60_000, 1000], end, uid="u2", start_id=5000)
                   + ledger([75_000, 6000], end, uid="u3", start_id=6000))
    out = bl_run(db, NOON)
    assert out["found"] == [] and [c[0] for c in db.calls] == ["GET"], db.calls


def test_bigloss_riding_chips_are_not_a_loss():
    setup_private()
    end = NOON - dt.timedelta(minutes=30)
    db = BigLossDB([crashed(total=78_000)], ledger([80_000, 2000], end))  # bought into hold'em with 78k
    out = bl_run(db, NOON)
    assert out["found"] == [] and not db.offers


def test_bigloss_timing_windows():
    setup_private()
    P.send_window = SEND_WINDOW
    try:
        # Monday 15:30 is work hours: found and queued, not sent
        db = BigLossDB([crashed()], ledger([80_000, 3000], NOON - dt.timedelta(minutes=20)))
        out = bl_run(db, NOON)
        assert out["found"] and out["stopped"] == "work hours" and not db.offers, out
        assert "u1" in P.state()["bigloss"]["queue"]
        # 17:45 the same evening: it goes out
        db.stats = [crashed(last_play=NOON - dt.timedelta(minutes=20))]
        out = bl_run(db, NOON.replace(hour=17, minute=45))
        assert out["sent"] and out["sent"][0]["result"] == "queued" and P.state()["bigloss"]["queue"] == {}, out
        # quiet hours hold it; past 24 h it's dropped
        setup_private()
        late = NOON.replace(hour=23, minute=10)
        db = BigLossDB([crashed(last_play=late - dt.timedelta(minutes=20))], ledger([80_000, 3000], late - dt.timedelta(minutes=20)))
        out = bl_run(db, late + dt.timedelta(minutes=30))
        assert out["found"] and out["stopped"] == "quiet hours" and not db.offers, out
        out = bl_run(db, late + dt.timedelta(hours=25))
        assert out["dropped"] and out["dropped"][0]["why"] == "not sent within 24 h" and not db.offers, out
        # a weekend afternoon is fine
        setup_private()
        sat = dt.datetime(2026, 12, 19, 14, 0, tzinfo=CT)
        db = BigLossDB([crashed(last_play=sat - dt.timedelta(minutes=15))], ledger([80_000, 3000], sat - dt.timedelta(minutes=15)))
        assert bl_run(db, sat)["sent"][0]["result"] == "queued"
    finally:
        P.send_window = lambda now: True


def test_bigloss_caps_and_skips():
    end = NOON - dt.timedelta(minutes=20)

    def go(stats_kw=None, recent=(), paused=(), opted=(), killed=False, kill_file=False, last_play=None, now=NOON):
        setup_private()
        for t in opted:
            P.set_optout(t, True, via="test")
        if kill_file:
            P.KILL_FILE.write_text("x")
        db = BigLossDB([crashed(last_play=last_play, **(stats_kw or {}))], ledger([80_000, 3000], end), recent=recent,
                       paused=paused, killed=killed)
        out = bl_run(db, now)
        return out, db, P.state()["bigloss"]["queue"]

    out, db, q = go({"promos_7d": 2})
    assert out["waiting"] == {"Team 1": "2 promos this week"} and "u1" in q and not db.offers, "the weekly cap counts"
    out, db, q = go(recent=["u1"])
    assert out["dropped"][0]["why"].startswith("a bounce-back in the last 7 days") and not q and not db.offers
    out, db, q = go(opted=["Team 1"])
    assert out["dropped"][0]["why"] == "opted out" and not db.offers
    out, db, q = go({"optout": True})
    assert out["dropped"][0]["why"] == "opted out"
    out, db, q = go({"open_offer": True})
    assert out["waiting"] == {"Team 1": "an offer is still open"} and "u1" in q
    out, db, q = go(paused=["bounce_back"])
    assert out["waiting"] == {"Team 1": "kind paused"} and not db.offers
    out, db, q = go(killed=True)
    assert out["stopped"] == "killed" and "u1" in q and not db.offers
    out, db, q = go(kill_file=True)
    assert out["stopped"] == "killed" and not db.offers
    out, db, q = go({"allowed": False})
    assert out["dropped"][0]["why"] == "not a league member"
    # back at a table by the time we'd send (the stats see a bet 2 min ago): wait
    out, db, q = go(last_play=NOON - dt.timedelta(minutes=2))
    assert out["waiting"] == {"Team 1": "still playing"} and "u1" in q
    # NOT applied to a bounce-back: the 48 h gap, the 3 h recent-play skip, the time-of-day match
    out, db, q = go({"last_promo": (NOON - dt.timedelta(hours=30)).isoformat(), "promos_7d": 1, "hours": {"21": 9}})
    assert out["sent"] and out["sent"][0]["result"] == "queued", out
    # offseason: a promo in the last 14 days holds it
    real_active = offseason.active
    offseason.active = lambda now=None: True
    try:
        out, db, q = go({"last_promo": (NOON - dt.timedelta(days=5)).isoformat(), "promos_7d": 1})
        assert out["waiting"] == {"Team 1": "offseason: a promo in the last 14 days"} and not db.offers, out
    finally:
        offseason.active = real_active


def test_bigloss_failed_validation_and_dry_run():
    setup_private()
    db = BigLossDB([crashed()], ledger([80_000, 3000], NOON - dt.timedelta(minutes=20)), valid=False)
    out = bl_run(db, NOON)
    assert out["sent"][0]["result"] == "invalid" and not outbox()
    assert any(o.get("send") == "void" for o in db.offers.values())
    setup_private()
    db = BigLossDB([crashed()], ledger([80_000, 3000], NOON - dt.timedelta(minutes=20)))
    out = bl_run(db, NOON, dry=True)
    assert out["sent"][0]["result"] == "dry-run" and not db.offers and not outbox()
    assert any(c[0] == "casino_promo_preview" and c[1]["p_kind"] == "bounce_back" for c in db.calls)


def test_bigloss_lock():
    setup_private()
    with P._lock(wait=True) as a:
        assert a
        with P._lock(wait=False) as b:
            assert b is False, "the scan skips while the runner holds the lock"


# ------------------------------------------------------------------------------------------------ opt-out
def test_optout_parser():
    setup_private()
    real = with_db(FakeDB([]))
    try:
        for q in ("stop promos", "Stop promos!", "no more offers", "picky, stop sending me offers", "unsubscribe from promos",
                  "STOP THE CASINO PROMOS please", "no more casino offers."):
            assert P.optout_reply("Team 1", q), q
            assert "Team 1" in P.optouts()
            P.set_optout("Team 1", False)
        for q in ("stop it", "no more", "can you stop promos for brian", "what promos do I have", "offers?",
                  "stop picking against me", "stop roasting me", "don't stop", "please don't stop", "stop lol", "stop. you're killing me",
                  "never stop", "full stop", "nonstop", "why did you stop?", "stop please I'm begging", "how do I unsubscribe",
                  "unsubscribe from espn", "I'd unsubscribe from the Big Ten"):
            assert P.optout_reply("Team 1", q) is None, q
        for q in ("Unsubscribe", "unsubscribe me please", "opt out",  # TG 12-27: told there's no such button
                  "stop", "Stop", "STOP!!", "stop.", "please stop", "Please, stop.", "stop, please", "Picky, stop", "\u201cStop\u201d",
                  "stop\u2026", " stop ", "UNSUBSCRIBE.", "unsubscribe, please!", "'unsubscribe'"):  # Charlie 12-28: both work alone
            assert P.optout_reply("Team 1", q, dry=True) and "Team 1" not in P.optouts(), "a test request flips nothing"
            assert "commissioner" in P.optout_reply("Team 1", q) and "Team 1" in P.optouts(), q
            P.set_optout("Team 1", False)
        assert P.optout_reply(None, "stop promos") is None
        P.optout_reply("Team 1", "stop promos")
        assert P.optout_reply("Team 1", "start promos") and "Team 1" not in P.optouts()
    finally:
        P.rpc = real


# ------------------------------------------------------------------------------------------------ no Claude
def test_no_coach_no_model():
    setup_private()
    real_coach = ob._coach_post

    def boom(*a, **k):
        raise AssertionError("the Opus coach ran on a promo DM")
    ob._coach_post = boom
    db = FakeDB([row(1, balance=0, total=0)])
    real = with_db(db)
    try:
        out = P.run(dry=False, now=NOON, echo=lambda *a: None)
    finally:
        P.rpc = real
        ob._coach_post = real_coach
    assert out["sent"][0]["result"] == "queued"
    for m in ("picky_claude", "picky_coach", "brain", "local_llm", "anthropic", "chat", "tool_brain"):
        assert m not in sys.modules, f"casino_promos pulled in {m}"
    src = (HERE / "casino_promos.py").read_text()
    for bad in ("import picky_claude", "import picky_coach", "anthropic", "ollama", "import brain", "local_llm"):
        assert bad not in src, bad


if __name__ == "__main__":
    n = 0
    for k, fn in list(globals().items()):
        if k.startswith("test_") and callable(fn):
            fn()
            n += 1
            print("ok", k)
    print(f"{n} tests ok")
