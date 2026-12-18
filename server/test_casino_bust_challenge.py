"""casino_bust_challenge.py: grant at the goal, hold the DM through quiet hours, stop at 4 AM, no model."""
import datetime as dt
import sys
import tempfile
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import casino_bust_challenge as bc  # noqa: E402

CT = bc.CT


def make_fake():
    """Fake DB, no network, no texts: every outside call is swapped for a recorder."""
    f = {"busts": 0, "rpc": [], "dms": [], "out": False}
    tmp = Path(tempfile.mkdtemp())
    bc.STATE_FILE, bc.PLIST = tmp / "st.json", tmp / "none.plist"
    bc.user_id = lambda: "u1"
    bc.busts = lambda uid: f["busts"]
    bc.opted_out = lambda uid: f["out"]
    bc.cp.rpc = lambda fn, args=None, **k: f["rpc"].append((fn, args)) or {"ok": True}
    bc.cp.log = lambda *a, **k: None
    bc.dm = lambda text, key, dry, now: f["dms"].append((text, key)) or "queued"
    return f


def at(h, m=0, day=17):
    return dt.datetime(2026, 12, day, h, m, tzinfo=CT)


def test_waits_then_misses_at_4am():
    fake = make_fake()
    fake["busts"] = 9
    assert bc.tick(now=at(22)) == "waiting: 9/10"
    assert bc.tick(now=at(4, 0, 18)) == "missed: 9"
    assert fake["rpc"] == [] and fake["dms"] == []
    assert bc.tick(now=at(5, 0, 18)).startswith("done")


def test_grants_once_and_dms_after_quiet_hours():
    fake = make_fake()
    fake["busts"] = 10
    assert bc.tick(now=at(23, 45)) == "granted, DM waits for quiet hours to end"
    assert fake["rpc"] == [("casino_grant_club", {"p_uid": "u1"})]
    assert bc.tick(now=at(3, 0, 18)) == "granted, DM waits for quiet hours to end"
    assert bc.tick(now=at(8, 1, 18)) == "granted, earned DM queued"
    assert len(fake["rpc"]) == 1 and len(fake["dms"]) == 1
    assert fake["dms"][0][0].startswith("10 bankruptcies in one night")
    bc.tick(now=at(8, 2, 18))
    assert len(fake["dms"]) == 1


def test_opt_out_still_grants_no_dm():
    fake = make_fake()
    fake["busts"], fake["out"] = 12, True
    assert bc.tick(now=at(21)) == "granted, no DM (opted out)"
    assert len(fake["rpc"]) == 1 and fake["dms"] == []


def test_challenge_once_and_respects_quiet():
    fake = make_fake()
    assert bc.challenge(now=at(23, 40)) == "quiet hours"
    assert bc.challenge(now=at(19, 30)) == "queued (busts so far 0)"
    assert bc.challenge(now=at(19, 31)) == "already sent"
    assert len(fake["dms"]) == 1


def test_no_model_imports():
    src = Path(bc.__file__).read_text()
    for bad in ("anthropic", "claude_switch", "coach", "ollama", "picky_brain"):
        assert bad not in src.lower().replace("opus coach", "")


if __name__ == "__main__":
    n = 0
    for k, fn in list(globals().items()):
        if k.startswith("test_") and callable(fn):
            fn()
            n += 1
            print("ok", k)
    print(f"{n} tests ok")
