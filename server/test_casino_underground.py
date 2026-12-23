"""casino_underground.py: one offer, one DM, once; opt-out, quiet hours and a bad offer send nothing."""
import datetime as dt
import sys
import tempfile
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import casino_underground as ug  # noqa: E402

NOON = dt.datetime(2026, 12, 23, 12, 0, tzinfo=ug.cp.CT)


def make_fake(valid=True, out=False, had=False, outbox="queued"):
    """Fake DB, no network, no texts: every outside call is swapped for a recorder."""
    f = {"rpc": [], "dms": []}
    tmp = Path(tempfile.mkdtemp())
    ug.cp.STATE_FILE, ug.cp.LOCK_FILE, ug.cp.PRIVATE = tmp / "st.json", tmp / "lock", tmp
    ug.bd.user_id = lambda team: "u1"
    ug.bd.opted_out = lambda team, uid: out
    ug.cp.rest_get = lambda path: [{"id": 1}] if had else []
    ug.cp._team_handles = lambda: {"Ackbar": "+15550000000"}
    ug.cp.log = lambda *a, **k: None

    def rpc(fn, args=None, **k):
        f["rpc"].append((fn, args))
        ok = {"ok": valid, "why": None if valid else "x"}
        return {"casino_promo_issue_roulette": 601, "casino_promo_validate": ok, "casino_promo_preview_roulette": ok}.get(fn)
    ug.cp.rpc = rpc
    ug.ob.post_dm = lambda team, handle, texts, key, dry_run=None, **k: f["dms"].append((team, texts, key, dry_run)) or outbox
    return f


def test_sends_one_offer_through_the_promo_path():
    f = make_fake()
    assert ug.send("Ackbar", now=NOON).startswith("queued offer 601")
    assert [fn for fn, _ in f["rpc"]] == ["casino_promo_issue_roulette", "casino_promo_validate", "casino_promo_mark_sent"]
    assert f["rpc"][0][1]["p_stake"] == 75_000 and f["rpc"][2][1] == {"p_id": 601, "p_status": "queued"}
    (team, (text,), key, dry), = f["dms"]
    assert (team, key, dry) == ("Ackbar", "casino-promo:601", False) and "?offer=601" in text
    assert "alley" in text and "away from the mob" in text and "$75k roulette spin" in text
    assert len(text) <= 280 and "\u2014" not in text
    assert ug.cp.state()["queued"]["601"] == NOON.timestamp()


def test_invalid_or_unsent_offer_is_voided():
    f = make_fake(valid=False)
    assert ug.send("Ackbar", now=NOON).startswith("invalid")
    assert f["rpc"][-1] == ("casino_promo_mark_sent", {"p_id": 601, "p_status": "void"}) and f["dms"] == []
    f = make_fake(outbox="paused")
    assert ug.send("Ackbar", now=NOON).startswith("paused")
    assert f["rpc"][-1] == ("casino_promo_mark_sent", {"p_id": 601, "p_status": "void"})


def test_opt_out_quiet_hours_and_a_second_one_send_nothing():
    for kw, now, want in (({"out": True}, NOON, "opted out"), ({}, NOON.replace(hour=23, minute=45), "quiet hours"),
                          ({"had": True}, NOON, "already sent one (--again for another)")):
        f = make_fake(**kw)
        assert ug.send("Ackbar", now=now) == want
        assert f["rpc"] == [] and f["dms"] == []
    f = make_fake(had=True)
    assert ug.send("Ackbar", again=True, now=NOON).startswith("queued") and len(f["dms"]) == 1


def test_dry_run_writes_nothing():
    f = make_fake()
    assert ug.send("Ackbar", dry=True, now=NOON).startswith("dry")
    assert [fn for fn, _ in f["rpc"]] == ["casino_promo_preview_roulette"] and f["dms"][0][3] is True


def test_the_runner_cannot_pick_it_and_no_model():
    assert "free_roulette" not in Path(ug.cp.__file__).read_text()
    src = Path(ug.__file__).read_text().lower()
    for bad in ("anthropic", "claude_switch", "coach", "ollama", "picky_brain"):
        assert bad not in src


if __name__ == "__main__":
    n = 0
    for k, fn in list(globals().items()):
        if k.startswith("test_") and callable(fn):
            fn()
            n += 1
            print("ok", k)
    print(f"{n} tests ok")
