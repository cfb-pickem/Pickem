"""
casino_arrest.py: one fixed line to the group after the arrested player's own view, once ever, never a model. Fake DB
(casino_promos.rest_get), temp private dir, no network, nothing sent.

Run:  ./.venv/bin/python3 -I test_casino_arrest.py
"""
import datetime as dt
import json
import os
import subprocess
import sys
import tempfile
from pathlib import Path

TMP = Path(tempfile.mkdtemp(prefix="arrest-test-"))
os.environ["PICKY_PRIVATE_DIR"] = str(TMP)
sys.path.insert(0, str(Path(__file__).resolve().parent))
import casino_arrest as A  # noqa: E402
import casino_promos as cp  # noqa: E402
import group_outbox as ob  # noqa: E402
import offseason  # noqa: E402

ME, OTHER = "u-ackbar", "u-other"


def setup(views=(), undone=False):
    for p in [*TMP.glob("*"), *(TMP / "picky_outbox").glob("*")]:
        if p.is_file():
            p.unlink()
    (TMP / "picky_group_config.json").write_text(json.dumps({"dry_run": False, "group_guid": "any;+;x"}))
    db = {"views": list(views), "undone": undone}

    def get(path, timeout=20.0):
        if "freed_at" in path:
            return []  # nobody escaped
        if path.startswith("casino_arrests?"):
            assert "key=eq.ackbar-20261223" in path and "undone_at=is.null" in path, path
            return [] if db["undone"] else [{"id": 1, "name": "Ackbar", "user_id": ME}]
        assert path.startswith("casino_arrest_views?") and "arrest_id=eq.1" in path, path
        uid = path.split("user_id=eq.")[1]
        return [{"seen_at": "2026-12-23T20:00:00+00:00"} for v in db["views"] if v == uid]
    cp.rest_get = get
    return db


def items():
    return [json.loads(p.read_text()) for p in sorted((TMP / "picky_outbox").glob("*.json"))]


def test_waits_for_his_own_view():
    setup(views=[OTHER])  # somebody else watched it
    assert A.tick().startswith("waiting") and items() == []


def test_posts_once_across_runs_and_restarts():
    db = setup()
    assert A.tick().startswith("waiting")
    db["views"].append(ME)
    assert A.tick().startswith("queued")
    for _ in range(5):
        assert A.tick() == "already posted"
    assert len(items()) == 1 and items()[0]["kind"] == "arrest" and "to" not in items()[0]
    assert items()[0]["texts"] == ["The mobsters have dealt with Ackbar. He walked out on his own two feet, which is "
                                   "more than we can say for his robot."]
    # either mark alone is enough: the outbox state was overwritten by another job / our file is gone
    ob.save_state({})
    assert A.tick() == "already posted"
    A.STATE_FILE.unlink()
    ob.mark(A.POST_KEY, "queued")
    assert A.tick() == "already posted" and len(items()) == 1


def test_undone_or_off_never_posts():
    setup(views=[ME], undone=True)
    assert A.tick().startswith("waiting") and items() == []
    setup(views=[ME])
    A.PAUSE_FILE.touch()
    assert A.tick() == "off" and items() == []


def test_paused_group_waits():
    setup(views=[ME])
    ob.PAUSE_FILE.touch()
    assert A.tick().startswith("paused") and items() == [] and not A.STATE_FILE.exists()
    ob.PAUSE_FILE.unlink()
    assert A.tick().startswith("queued") and len(items()) == 1


def test_busy_day_and_offseason_dont_eat_it():
    setup(views=[ME])
    for i in range(9):
        ob.log_event("queued", kind="ping", key=f"p{i}", texts=["x"])
    real, offseason.active = offseason.active, lambda now=None: True
    try:
        assert A.tick().startswith("queued") and len(items()) == 1
    finally:
        offseason.active = real


def test_dry_writes_nothing():
    setup(views=[ME])
    before = sorted(p.name for p in TMP.rglob("*"))
    assert A.tick(dry=True).startswith("would post: The mobsters")
    assert sorted(p.name for p in TMP.rglob("*")) == before


def test_bigloss_job_runs_it_and_survives_it():
    setup(views=[ME])
    ran, real = [], cp.bigloss
    cp.bigloss = lambda dry=None: ran.append(1) or {"found": [], "sent": [], "dropped": []}
    try:
        assert cp.main(["x", "bigloss", "--dry"]) == 0 and items() == []  # the job's dry run sends nothing
        assert cp.main(["x", "bigloss"]) == 0 and len(items()) == 1 and len(ran) == 2
        cp.main(["x", "bigloss"])
        assert len(items()) == 1

        def boom(path, timeout=20.0):
            raise RuntimeError("db down")
        setup(views=[ME])
        cp.rest_get = boom
        assert cp.main(["x", "bigloss"]) == 0 and len(ran) == 4 and items() == []
    finally:
        cp.bigloss = real


# ---------- the escape spin ----------
T1, T2 = "2026-12-24T20:00:00+00:00", "2026-12-30T20:00:00+00:00"


def evil():
    return json.loads((TMP / "picky_evil.json").read_text())["teams"]


def setup_escape(freed=None, teams=("Ackbar", "Somebody Else"), text_ok=True):
    setup()
    (TMP / "picky_evil.json").write_text(json.dumps({"teams": list(teams)}))
    db, texts = {"freed": freed}, []

    def get(path, timeout=20.0):
        if path.startswith("casino_arrests?") and "freed_at" in path:
            assert "freed_at=not.is.null" in path and "evil_only=is.false" in path and "undone_at=is.null" in path, path
            return [{"key": A.CASE, "team_id": 11, "name": "x", "freed_at": db["freed"]}] if db["freed"] else []
        if path.startswith("teams?"):
            return [{"team_name": "Ackbar"}]
        return []
    cp.rest_get = get

    def alert(text, key, st, dry=False):
        if key in st.setdefault("alerts", {}):
            return False
        texts.append(text)
        if text_ok:
            st["alerts"][key] = 1
        return text_ok
    cp.alert = alert
    return db, texts


def test_escape_switches_evil_off_once_and_only_for_him():
    db, texts = setup_escape()
    assert A.escaped() == [] and evil() == ["Ackbar", "Somebody Else"] and texts == []
    db["freed"] = T1
    assert A.escaped(dry=True) == ["would switch Evil Picky off for Ackbar"] and len(evil()) == 2 and texts == []
    assert A.escaped() == ["escaped: Evil Picky off for Ackbar"] and evil() == ["Somebody Else"]
    assert len(texts) == 1 and "Ackbar hit his escape spin" in texts[0] and not {"\u2014", "\u2013"} & set(texts[0])
    # Charlie turns it back on by hand: it stays the way he left it
    subprocess.run([sys.executable, str(A.EVIL_TOOL), "on", "Ackbar"], check=True, capture_output=True)
    for _ in range(3):
        assert A.escaped() == []
    assert "Ackbar" in evil() and len(texts) == 1 and items() == []  # and nothing for the group
    # put back, then a later hit counts again
    db["freed"] = None
    assert A.escaped() == []
    db["freed"] = T2
    assert len(A.escaped()) == 1 and evil() == ["Somebody Else"] and len(texts) == 2


def test_an_unconfirmed_text_is_tried_three_times():
    _, texts = setup_escape(freed=T1, text_ok=False)
    for _ in range(6):
        A.escaped()
    assert len(texts) == 3 and evil() == ["Somebody Else"]


def test_bigloss_job_runs_the_escape_check():
    setup_escape(freed=T1)
    real = cp.bigloss
    cp.bigloss = lambda dry=None: {"found": [], "sent": [], "dropped": []}
    try:
        assert cp.main(["x", "bigloss", "--dry"]) == 0 and "Ackbar" in evil()
        assert cp.main(["x", "bigloss"]) == 0 and evil() == ["Somebody Else"]
    finally:
        cp.bigloss = real


NOON = dt.datetime(2026, 12, 23, 14, 0, tzinfo=cp.CT)


def setup_offer(open_=True, first=True, out=False):
    setup()
    A.bd.user_id = lambda team: ME
    A.bd.opted_out = lambda team, uid: out
    cp._team_handles = lambda: {"Ackbar": "+15550000000"}
    ob.member_handles = lambda: {"+15550000000": "Ackbar"}

    def get(path, timeout=20.0):
        if path.startswith("casino_arrests?"):
            assert f"user_id=eq.{ME}" in path and "evil_only=is.true" in path and "escape_on=is.true" in path, path
            return [{"key": A.CASE}] if open_ else []
        assert "kind=eq.free_roulette" in path and "send_status=eq.delivered" in path, path
        return [{"id": 9}] if first else []
    cp.rest_get = get


def test_offer_is_one_dm_once():
    setup_offer()
    assert A.offer("Ackbar", dry=True, now=NOON).startswith("would send") and items() == []
    assert A.offer("Ackbar", now=NOON).startswith("queued")
    assert A.offer("Ackbar", now=NOON) == "already sent"
    (it,) = items()
    assert it["kind"] == "dm" and it["team"] == "Ackbar" and it["key"] == f"casino-escape:{A.CASE}" and len(it["texts"]) == 1
    assert "red or black" in it["texts"][0] and cp.CASINO_URL in it["texts"][0]
    assert not {"\u2014", "\u2013"} & set(it["texts"][0]) and len(it["texts"][0]) <= 280


def test_offer_holds():
    for kw, now, want in (({"open_": False}, NOON, "no escape"), ({"first": False}, NOON, "waiting"), ({"out": True}, NOON, "opted out"),
                          ({}, NOON.replace(hour=23, minute=45), "quiet hours")):
        setup_offer(**kw)
        assert A.offer("Ackbar", now=now).startswith(want) and items() == []


def test_fixed_line_no_model():
    assert "arrest" in ob.VERBATIM_KINDS  # no coach
    assert not {"—", "–"} & set(A.TEXT) and len(A.TEXT) <= ob.DEFAULTS["max_chars"]
    assert not {"picky_claude", "picky_coach", "local_llm", "picky_brain"} & set(sys.modules)


if __name__ == "__main__":
    for k, fn in list(globals().items()):
        if k.startswith("test_") and callable(fn):
            fn()
            print("ok", k)
