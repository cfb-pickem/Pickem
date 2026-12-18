"""casino_birthday.py: issue -> validate -> DM -> mark, opt-out and quiet hours respected, void on a bad offer."""
import datetime as dt
import sys
import tempfile
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import casino_birthday as bd  # noqa: E402

CT = bd.CT


def make_fake(valid=True, out=False):
    """Fake DB, no network, no texts: every outside call is swapped for a recorder."""
    f = {"rpc": [], "dms": []}
    tmp = Path(tempfile.mkdtemp())
    bd.cp.STATE_FILE, bd.cp.LOCK_FILE, bd.cp.PRIVATE = tmp / "st.json", tmp / "lock", tmp
    bd.user_id = lambda team: "u1"
    bd.opted_out = lambda team, uid: out
    bd.cp._team_handles = lambda: {"TG": "+15550000000"}
    bd.cp._names = lambda: {"TG": "TG"}
    bd.cp.log = lambda *a, **k: None

    def rpc(fn, args=None, **k):
        f["rpc"].append((fn, args))
        return {"casino_promo_issue": 501, "casino_promo_validate": {"ok": valid, "why": None if valid else "x"}}.get(fn)
    bd.cp.rpc = rpc
    bd.ob.post_dm = lambda team, handle, texts, key, **k: f["dms"].append((texts, key)) or "queued"
    return f


NOON = dt.datetime(2026, 12, 18, 12, 0, tzinfo=CT)


def test_sends_one_offer_through_the_promo_path():
    f = make_fake()
    r = bd.send("TG", now=NOON)
    assert r.startswith("queued offer 501")
    fns = [fn for fn, _ in f["rpc"]]
    assert fns == ["casino_promo_issue", "casino_promo_validate", "casino_promo_mark_sent"]
    issue = f["rpc"][0][1]
    assert issue["p_kind"] == "free_chips" and issue["p_params"] == {"amount": 10_000, "budget_exempt": True}
    assert f["rpc"][2][1] == {"p_id": 501, "p_status": "queued"}
    (text,), key = f["dms"][0]
    assert key == "casino-promo:501" and "?offer=501" in text and "10,000" in text and "birthday" in text.lower()
    assert len(text) <= 280 and "\u2014" not in text
    assert bd.cp.state()["queued"]["501"] == NOON.timestamp()


def test_invalid_offer_is_voided_and_nothing_sent():
    f = make_fake(valid=False)
    assert bd.send("TG", now=NOON).startswith("invalid")
    assert f["rpc"][-1] == ("casino_promo_mark_sent", {"p_id": 501, "p_status": "void"}) and f["dms"] == []


def test_opt_out_and_quiet_hours_send_nothing():
    f = make_fake(out=True)
    assert bd.send("TG", now=NOON) == "opted out"
    f = make_fake()
    assert bd.send("TG", now=NOON.replace(hour=23, minute=45)) == "quiet hours"
    assert f["rpc"] == [] and f["dms"] == []


def test_no_model_imports():
    src = Path(bd.__file__).read_text().lower()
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
