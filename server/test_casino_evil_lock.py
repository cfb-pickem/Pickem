"""
casino_evil_lock.py: one private DM per lock, once ever, after the scene, never while it's only armed, never the group. Fake
DB, temp private dir, no network, nothing sent.

Run:  ./.venv/bin/python3 -I test_casino_evil_lock.py
"""
import datetime as dt
import json
import os
import sys
import tempfile
from pathlib import Path

TMP = Path(tempfile.mkdtemp(prefix="evil-lock-test-"))
os.environ["PICKY_PRIVATE_DIR"] = str(TMP)
sys.path.insert(0, str(Path(__file__).resolve().parent))
import casino_evil_lock as E  # noqa: E402
import casino_promos as cp  # noqa: E402
import casino_xmas_club as xc  # noqa: E402
import group_outbox as ob  # noqa: E402

NIGHT = dt.datetime(2026, 12, 27, 22, 0, tzinfo=cp.CT)


def ago(m, now=NIGHT):
    return (now - dt.timedelta(minutes=m)).isoformat()


def setup(**row):
    for p in [*TMP.glob("*"), *(TMP / "picky_outbox").glob("*")]:
        if p.is_file():
            p.unlink()
    (TMP / "picky_group_config.json").write_text(json.dumps({"dry_run": False, "group_guid": "any;+;x"}))
    r = {"key": "k1", "name": "Somebody", "why": "You did it again and again.", "say": "You can't leave.", "locked_at": ago(1),
         "until": (NIGHT + dt.timedelta(hours=24)).isoformat(), "seen_at": ago(0), "offer": False} | row
    cp.rest_get = lambda path, timeout=20.0: [r]
    cp._team_handles = lambda: {"Somebody": "+13125550100"}
    ob.member_handles = lambda: {ob.norm_handle("+13125550100"): "Somebody"}
    xc.delivery = lambda key: "dm-delivered"
    E.time.sleep = lambda s: None


def items():
    return [json.loads(p.read_text()) for p in sorted((TMP / "picky_outbox").glob("*.json"))]


def test_one_private_text_once_after_the_scene():
    setup()
    assert E.tick(now=NIGHT) == (["Somebody: dm-delivered"], False)
    assert E.tick(now=NIGHT) == ([], False)   # done: the job can go
    (it,) = items()
    assert it["kind"] == "dm" and it["team"] == "Somebody" and it["texts"] == ["Evil Picky here. You did it again and again. You can't leave."], it


def test_the_way_out_comes_after_the_warning_once():
    setup(offer=True)
    assert E.tick(now=NIGHT) == (["Somebody: dm-delivered"], True)   # the warning first
    assert E.tick(now=NIGHT) == (["Somebody: dm-delivered"], False)
    assert E.tick(now=NIGHT) == ([], False)
    texts = [i["texts"][0] for i in sorted(items(), key=lambda i: "kidnap" in i["key"])]
    assert len(texts) == 2 and texts[0].startswith("Evil Picky here. You did it again") and texts[1] == E.OFFER, texts
    assert all(i["kind"] == "dm" and i["team"] == "Somebody" for i in items())
    setup(offer=True, locked_at=None, until=None, seen_at=None)
    assert E.tick(now=NIGHT) == (["Somebody: armed"], True) and items() == []
    setup(offer=True, until=ago(1))   # his time is up
    assert E.tick(now=NIGHT) == ([], False) and items() == []


def test_nothing_spoils_it():
    setup(locked_at=None, until=None, seen_at=None)
    assert E.tick(now=NIGHT) == (["Somebody: armed"], True) and items() == []
    setup(seen_at=None)
    assert E.tick(now=NIGHT) == (["Somebody: in the scene"], True) and items() == []
    setup(seen_at=None, locked_at=ago(4))   # he left in the middle of it
    assert E.tick(now=NIGHT)[0] == ["Somebody: dm-delivered"]


def test_late_at_night():
    late = NIGHT.replace(hour=23, minute=59)
    setup(locked_at=ago(2, late))   # he's up: he just closed the pop-up
    assert E.tick(now=late)[0] == ["Somebody: dm-delivered"]
    setup(locked_at=ago(60, late))
    assert E.tick(now=late) == (["Somebody: quiet hours"], True) and items() == []


def test_over_or_dry():
    setup(until=ago(1))
    assert E.tick(now=NIGHT) == ([], False) and items() == []
    setup()
    assert E.tick(dry=True, now=NIGHT) == (["Somebody: would send"], True) and items() == []


if __name__ == "__main__":
    for n, f in list(globals().items()):
        if n.startswith("test_"):
            f()
            print("ok", n)
