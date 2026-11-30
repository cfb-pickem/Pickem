"""
Flub fixture / item ids with a hand-added suffix (flub_loop.add_regressions + merge_items). On 2026-11-26 a
fixture added by hand as rg-20261126-p1 crashed that night's flub run at int('p1') before any report was
written. Non-numeric suffixes are now skipped when picking the next number. Temp dir only, no model.

Run:  ./.venv/bin/python3 -I test_flub_ids.py
"""
from __future__ import annotations

import json
import os
import sys
import tempfile
from pathlib import Path

HERE = Path(__file__).resolve().parent
TMP = Path(tempfile.mkdtemp())
os.environ.update({"PICKY_FLUB_DIR": str(TMP / "flubs"), "PICKY_REPLAY_DIR": str(TMP / "replay"),
                   "PICKY_FLUB_ITEMS_PUBLIC": str(TMP / "flub_items.json"),
                   "PICKY_FLUB_ITEMS_PRIVATE": str(TMP / "flubs" / "items-private.json"),
                   "PICKY_FLUB_QUEUE": str(TMP / "flubs" / "queue.jsonl")})
sys.path.insert(0, str(HERE))
import flub_loop as fl  # noqa: E402

fails = []


def check(cond, msg):
    print(("ok   " if cond else "FAIL ") + msg)
    if not cond:
        fails.append(msg)


D = "2026-11-26"
(TMP / "replay").mkdir(parents=True)
(TMP / "flubs").mkdir(parents=True)
hand = {"id": "rg-20261126-p1", "src": "flub", "date": D, "q": "who won the jackpot", "turns": ["who won the jackpot"],
        "expect": {"expected_fail": "rg-20261126-p1", "must_not": ["nobody"]}}
(TMP / "replay" / "fixtures-flubs.json").write_text(json.dumps([hand]))

v = {"cid": "c1", "flub": True, "category": "wrong fact", "why": "wrong number"}
cand = {"ts": 1795700000, "mode": "group", "team": "Alpha", "q": "how many pulls since the pop", "a": "about 9000 pulls"}
try:
    out = fl.add_regressions(D, [(v, cand, None)], {}, dry=False)
    check(True, "add_regressions does not crash on a hand-added rg-<date>-p1 id")
except ValueError as e:
    out = {}
    check(False, f"add_regressions crashed on rg-20261126-p1: {e!r}")
check(out.get("added") == ["rg-20261126-1"], f"the new fixture gets the next numeric id (got {out.get('added')})")
ids = [r["id"] for r in fl.load_regressions()]
check(ids == ["rg-20261126-p1", "rg-20261126-1"], f"the hand-added fixture stays, the new one is appended ({ids})")

# a second flub the same night counts past the numeric ones only
out2 = fl.add_regressions(D, [({**v, "cid": "c2"}, {**cand, "q": "what's the cut line", "a": "the cut is 40"}, None)],
                          {}, dry=False)
check(out2.get("added") == ["rg-20261126-2"], f"next id after -1 is -2 (got {out2.get('added')})")

# the exam-item ids (flub-<date>-n) use the same pattern
(TMP / "flubs" / "items-private.json").write_text(json.dumps([{"id": "flub-20261126-p1", "turns": ["x"]}]))
try:
    added = fl.merge_items(D, [{"turns": ["what's the cut line"], "private": True, "must_include": ["40"]}])
    check(added["private"] == ["flub-20261126-1"], f"merge_items skips flub-<date>-p1 too (got {added['private']})")
except ValueError as e:
    check(False, f"merge_items crashed on flub-20261126-p1: {e!r}")

print(f"\n{'FAILED: ' + str(len(fails)) if fails else 'all ok'}")
sys.exit(1 if fails else 0)
