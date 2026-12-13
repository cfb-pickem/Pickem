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
        "vegas_teaser": {"test": {"pct": 25, "cap": 10000}}}.items()}
    assert set(params) == set(P.TEMPLATES)
    for kind, pool in P.TEMPLATES.items():
        for oid in range(40):
            text, idx = P.compose(kind, params[kind], f, "Brian", 1000 + oid, first=oid % 2 == 0)
            assert len(text) <= 280, (kind, len(text), text)
            assert "—" not in text and "{" not in text and "}" not in text, text
            assert f"casino.html?offer={1000 + oid}" in text and "Brian" in text, text
            assert (oid % 2 == 0) == text.endswith("stop promos' and I'll quit."), text
            assert P.compose(kind, params[kind], f, "Brian", 1000 + oid, False, last_tpl=idx)[1] != idx or len(pool) == 1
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
        for q in ("stop", "stop it", "no more", "can you stop promos for brian", "what promos do I have", "offers?",
                  "stop picking against me"):
            assert P.optout_reply("Team 1", q) is None, q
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
