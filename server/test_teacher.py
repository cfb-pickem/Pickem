"""
Opus nightly teacher (teacher.py, Charlie 2026-11-30): the live side (retrieval + rider behind the shots switch),
the held-out / scorecard exclusions, the usage gate before every batch, and the example checks.

No network, no real claude, no GPU.   Run:  ./.venv/bin/python3 -I test_teacher.py
"""
from __future__ import annotations

import datetime as dt
import json
import os
import sys
import tempfile
from pathlib import Path
from unittest.mock import patch

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
TMP = Path(tempfile.mkdtemp(prefix="picky-teacher-test-"))
os.environ["PICKY_PRIVATE_DIR"] = str(TMP)
os.environ["PICKY_CLAUDE_USAGE_DIR"] = str(TMP / "usage")
os.environ.pop("PICKY_TEACHER_SHOTS", None)

import teacher  # noqa: E402

EX = [
    {"q": "what are the ATS records for the pool teams this week", "template": "<team> is <record> ATS, <team> is "
     "<record>. Best of the bunch: <team>.", "move": "Gives every number asked for before any joke.",
     "category": "use_data", "scope": "timeless", "ok": True},
    {"q": "who should i pick this week", "template": "<team> <line>. <reason from the card>.", "move": "Names a side "
     "and the reason from the card.", "category": "answer_first", "scope": "timeless", "ok": True},
    {"q": "is <team> going to cover", "template": "x", "move": "y", "category": "use_data", "scope": "week", "ok": True},
    {"q": "what's the cut line right now", "template": "The cut line is <record>.", "move": "Says the number.",
     "category": "honest_gap", "scope": "timeless", "ok": False},
]


def setup(examples=EX, heldout=(), scorecard=None, cfg=None):
    d = TMP / "teacher"
    d.mkdir(parents=True, exist_ok=True)
    (d / "examples.jsonl").write_text("".join(json.dumps(e) + "\n" for e in examples))
    (d / "heldout.json").write_text(json.dumps({"items": [{"id": f"ho-{i}", "q": q, "mode": "dm"}
                                                          for i, q in enumerate(heldout)]}))
    sc = TMP / "scorecard"
    if scorecard is None and sc.exists():
        import shutil
        shutil.rmtree(sc)
    if scorecard is not None:
        sc.mkdir(exist_ok=True)
        (sc / "items.json").write_text(json.dumps([{"id": "s1", "turns": scorecard}]))
    if cfg is not None:
        (d / "config.json").write_text(json.dumps(cfg))
    teacher._cache.update(sig=None, cfg_mtime=None)


def test_switch_is_off_by_default_and_env_overrides():
    setup()
    if (TMP / "teacher" / "config.json").exists():
        (TMP / "teacher" / "config.json").unlink()
    teacher._cache.update(cfg_mtime=None)
    assert not teacher.shots_on()
    assert teacher.rider("ATS records for the pool teams?") == ""
    with patch.dict(os.environ, {"PICKY_TEACHER_SHOTS": "1"}):
        assert teacher.shots_on()
        assert "REPLY EXAMPLES" in teacher.rider("ATS records for the pool teams?")
    setup(cfg={"shots": True})
    assert teacher.shots_on()
    with patch.dict(os.environ, {"PICKY_TEACHER_SHOTS": "0"}):
        assert not teacher.shots_on() and teacher.rider("ATS records for the pool teams?") == ""


def test_retrieval_timeless_checked_similar_only():
    setup()
    got = teacher.retrieve("what are everyone's ATS records on the pool teams?")
    assert got and got[0]["category"] == "use_data", got
    assert all(r["scope"] == "timeless" and r["ok"] for r in got)
    assert teacher.retrieve("best cereal?") == []          # nothing similar: no example rides
    assert not any(r["q"].startswith("what's the cut") for r in teacher.retrieve("what's the cut line right now"))


def test_rider_is_small_and_uses_slots():
    setup()
    with patch.dict(os.environ, {"PICKY_TEACHER_SHOTS": "1"}):
        r = teacher.rider("who should I pick this week? and what are the ATS records for the pool teams")
    assert r.count("\n- Ask:") <= teacher.SHOTS and len(r) < 1400, r
    assert "<team>" in r and "never reuse an old name, number or joke" in r


def test_heldout_and_scorecard_asks_never_retrieved_or_taught():
    setup(heldout=["who should i pick this week"], scorecard=["what are the ATS records for the pool teams this week"])
    assert teacher.retrieve("who should I pick this week") == []
    assert teacher.retrieve("ATS records for the pool teams") == []
    assert teacher.is_blocked("Who should I pick this week?", teacher.blocked_asks())


def test_budget_gate_before_every_batch():
    import picky_claude as pc
    with patch.object(pc, "why_not", return_value="auth: not logged in"):
        assert "logged in" in teacher.budget_stop()
        assert teacher.night(cap=5)["stopped"] == "auth: not logged in"
    now = dt.datetime.now(teacher.CT)
    u = TMP / "usage"
    u.mkdir(exist_ok=True)
    (u / f"{now.date().isoformat()}.jsonl").write_text(
        json.dumps({"caller": "improve-nightly", "secs": (teacher.DAY_MINUTES + 1) * 60}) + "\n")
    with patch.object(pc, "why_not", return_value=""), patch.object(pc, "USAGE_DIR", u), \
            patch.object(pc, "live_on", return_value=False):
        assert "ceiling" in teacher.budget_stop()
    (u / f"{now.date().isoformat()}.jsonl").write_text("")
    import freeze
    with patch.object(pc, "why_not", return_value=""), patch.object(pc, "USAGE_DIR", u), \
            patch.object(pc, "live_on", return_value=True), patch.object(freeze, "frozen", return_value=True):
        assert "live" in teacher.budget_stop()
    with patch.object(pc, "why_not", return_value=""), patch.object(pc, "USAGE_DIR", u), \
            patch.object(pc, "live_on", return_value=True), patch.object(freeze, "frozen", return_value=False):
        assert teacher.budget_stop() == ""


def test_nightly_cap_is_one_config_value():
    setup(cfg={"nightly_cap": 7})
    assert teacher.nightly_cap() == 7
    setup(cfg={"nightly_cap": 0})
    assert teacher.night()["stopped"] == "nightly cap is 0"


def test_teach_one_rejects_numbers_not_in_the_prompt():
    import subprocess
    import picky_claude as pc
    row = {"mode": "group", "messages": [{"role": "system", "content": "LEAGUE DATA: Bravo 30-18"},
                                         {"role": "user", "content": "how's bravo doing"}]}

    def fake(reply):
        out = json.dumps({"structured_output": {"reply": reply, "template": "<member> is <record>.", "move": "m",
                                                "category": "use_data", "scope": "timeless"}})
        return lambda *a, **k: subprocess.CompletedProcess([], 0, out, "")
    with patch.object(pc, "run", fake("Bravo's 30-18, cruising.")):
        assert teacher.teach_one(row)["ok"]
    with patch.object(pc, "run", fake("Bravo's 31-17, cruising.")):
        ex = teacher.teach_one(row)
        assert not ex["ok"] and "31" in ex["why"]
    with patch.object(pc, "run", lambda *a, **k: subprocess.CompletedProcess([], 1, "", "boom")):
        assert teacher.teach_one(row) is None


def test_safeguard_flag_blocks_and_is_never_retried():
    import subprocess
    import picky_claude as pc
    row = {"mode": "dm", "messages": [{"role": "system", "content": "x"}, {"role": "user", "content": "q"}]}
    out = json.dumps({"is_error": True, "result": "API Error: Opus 5.5's safeguards flagged this message"})
    with patch.object(pc, "run", lambda *a, **k: subprocess.CompletedProcess([], 1, out, "")):
        try:
            teacher.teach_one(row)
            raise AssertionError("not blocked")
        except teacher.Blocked:
            pass
    teacher.BLOCKED.parent.mkdir(parents=True, exist_ok=True)
    teacher.BLOCKED.write_text("2026-11-30: flagged\n")
    try:
        assert teacher.night(cap=5)["stopped"].startswith("blocked")
    finally:
        teacher.BLOCKED.unlink()


def test_live_path_never_calls_claude():
    """The rider only reads local files: with every Claude path trapped it still works."""
    import picky_claude as pc
    setup(cfg={"shots": True})

    def trap(*a, **k):
        raise AssertionError("live rider called Claude")
    with patch.object(pc, "run", trap), patch.object(pc, "guard", trap):
        assert "REPLY EXAMPLES" in teacher.rider("ATS records for the pool teams?")


def test_broken_files_never_break_a_reply():
    setup()
    d = TMP / "teacher"
    (d / "examples.jsonl").write_text("{not json\n")
    (d / "config.json").write_text("{nope")
    teacher._cache.update(sig=None, cfg_mtime=None)
    assert teacher.rider("ATS records?") == ""


if __name__ == "__main__":
    fails = 0
    for name, fn in sorted((k, v) for k, v in dict(globals()).items() if k.startswith("test_") and callable(v)):
        try:
            fn()
            print(f"ok   {name}")
        except Exception as e:  # noqa: BLE001
            fails += 1
            print(f"FAIL {name}: {type(e).__name__}: {e}")
    print(f"{fails} failed")
    sys.exit(1 if fails else 0)
