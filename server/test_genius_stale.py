"""Genius history rows are tagged invalid when most exam games were already final (2026-11-30 nightly round).

The exam asks the question week's pre-game questions against the live cache; after that week's Saturday the
rows (11-22 5/75, 11-24 2/75, 11-29 0/53, 11-30 0/53) landed in history.jsonl as if they were scores.
"""

from __future__ import annotations

import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent / "eval" / "genius"))
import judge  # noqa: E402


def _run(*states):
    return {"market": {str(i): {"espn": {}, "state": s} for i, s in enumerate(states)}}


def test_mostly_final_is_invalid():
    assert judge.stale(_run("post", "post", "pre")) == "2/3 exam games already final when the exam ran"


def test_pre_game_week_is_valid():
    assert judge.stale(_run("pre", "pre", "post")) is None


def test_half_final_is_still_valid():
    assert judge.stale(_run("post", "pre")) is None


def test_runs_without_states_stay_untagged():
    assert judge.stale({"market": {"1": {"espn": {}}, "2": {"error": "x"}}}) is None
    assert judge.stale({}) is None


if __name__ == "__main__":
    fails = 0
    for name, f in list(globals().items()):
        if name.startswith("test_") and callable(f):
            try:
                f()
                print("ok  ", name)
            except Exception as ex:  # noqa: BLE001
                fails += 1
                print("FAIL", name, repr(ex)[:300])
    print(f"\n{fails} failed" if fails else "\nall ok")
    sys.exit(1 if fails else 0)
