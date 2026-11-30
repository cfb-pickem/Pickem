"""
eval/genius/validity.py: only pre-game items score, and keys that need web-only facts are dropped (picky_night,
2026-11-30). Synthetic items, no network, no model.

Run:  ./.venv/bin/python3 -I test_genius_validity.py
"""
from __future__ import annotations

import sys
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE / "eval" / "genius"))
import validity as V  # noqa: E402

fails = []


def check(cond, msg):
    print(("ok   " if cond else "FAIL ") + msg)
    if not cond:
        fails.append(msg)


market = {"1": {"state": "pre"}, "2": {"state": "post"}, "3": {"state": "in"}, "4": {"error": "timeout"}}
words = V._words("Houston Baylor Weigman quarterback shoulder injury DraftKings")


def item(i, games, must=("Houston -3.5",), sources=("CFBD lines",)):
    return {"id": i, "cat": "lines", "games": games, "key": {"must_include": list(must), "sources": list(sources)}}


check(V.pregame(item("a", [1]), market) is None, "a game before kickoff is valid")
check("kicked off (post)" in (V.pregame(item("b", [1, 2]), market) or ""), "any final game makes the item stale")
check("kicked off (in)" in (V.pregame(item("c", [3]), market) or ""), "a live game makes the item stale")
check("no ESPN state" in (V.pregame(item("d", [4]), market) or ""), "no state (fetch failed) is not counted as valid")

web = item("w", [1], must=["Weigman is out; freshman Keisean Henderson starts (SI)"], sources=["https://si.com/x"])
check("Keisean" in (V.web_only(web, words) or "") and "Henderson" in V.web_only(web, words),
      f"a sourced key naming people Picky's data never mentions is web-only ({V.web_only(web, words)})")
check(V.web_only(item("k", [1], must=["Weigman's shoulder injury"], sources=["https://si.com/x"]), words) is None,
      "a sourced key whose names are all in Picky's data is fine")
check(V.web_only(item("n", [1], must=["Keisean Henderson starts"]), words) is None,
      "no web source cited: not web-only (numbers/names come from the fact pack)")
check(V.names("Implied score is about 29. Correct the premise: Context matters, Picky. ACL tear for Weigman") == ["Weigman"],
      "sentence starts, plain words, acronyms and 'Picky' aren't names")

items = [item("a", [1]), item("b", [2]), web, item("bp", [])]
valid, skipped = V.split(items, market, words)
check(valid == ["a", "bp"] and set(skipped) == {"b", "w"}, f"split: stale + web-only skipped, no-game item kept ({valid})")
valid2, skipped2 = V.split([item("b", [2]), item("bp", [])], market, words)
check(valid2 == [] and "still before kickoff" in skipped2["bp"], "no live game item left: no-game items don't score either")
rep = V.report(items, market, words, 13)
check(not rep["ok"] and "only 2 of 4" in rep["why"] and rep["stale"] == 1 and rep["web_only"] == 1,
      f"report: under MIN_VALID valid items = not ok, with counts ({rep['why']})")
rep2 = V.report([item(f"x{i}", [1]) for i in range(V.MIN_VALID)], market, words, 14)
check(rep2["ok"] and rep2["why"] == "", "enough valid items = ok")

print(f"\n{'FAILED: ' + str(len(fails)) if fails else 'all ok'}")
sys.exit(1 if fails else 0)
