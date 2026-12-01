"""
Fixes 2026-11-30 (model-free). This file grows on branch picky-local-repair; this piece ships with the outage release:

- A revealed pick with no side (pick=None, Chuck's week-13 slots auto-win) on a FINAL game: after 48c8629 fixed the
  crash, the prompt still told the model "This week's picks: None, Ohio State." (focus_block) and
  "Chuck P's pick: None (MISS, final...)" (you_block). Side-less rows are skipped everywhere a pick is printed, and a
  side-less row isn't listed as "no pick".

    ./.venv/bin/python3 -I test_flubs_1130.py
"""

from __future__ import annotations

import os
import sys
import tempfile
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
_TMP = tempfile.mkdtemp()
os.environ.setdefault("PICKY_NO_REPEAT_STATE", str(Path(_TMP) / "nr.json"))  # never the live ledger
os.environ.setdefault("PICKY_CALLBACKS_STATE", str(Path(_TMP) / "cb.json"))
os.environ["PICKY_NO_ANTHROPIC"] = "1"

import chat  # noqa: E402


# ---- 2. pick=None on a final game ----------------------------------------------------------------------------

def _none_pick_ctx():
    g1 = {"id": 1, "away": "Nebraska", "home": "Iowa", "line": -4.5, "winner": "Iowa", "tiebreaker": False}
    g2 = {"id": 2, "away": "Michigan", "home": "Ohio State", "line": -10.5, "winner": "Ohio State", "tiebreaker": False}
    return {"current_week": 13, "games_this_week": [g1, g2], "revealed_game_ids": [1, 2],
            "weekly_records": {"Chuck P": {13: (2, 0)}},
            "revealed_picks_this_week": {"Chuck P": [{"game_id": 1, "pick": None, "by_slots": True, "jackpot": True},
                                                     {"game_id": 2, "pick": "Ohio State", "by_slots": False,
                                                      "jackpot": False}]},
            "standings_ytd": [{"team": "Chuck P", "w": 37, "l": 19, "rank": 1}], "leader": {"team_name": "Chuck P"},
            "you": {"team_name": "Chuck P"}, "teams": ["Chuck P"]}


def test_a_side_less_pick_on_a_final_game_never_crashes_asks_about_that_member():
    ctx = _none_pick_ctx()
    line = chat.this_week_results(ctx, "Chuck P")
    assert "None" not in line and "Ohio State" in line, line
    assert "None" not in chat.member_facts(ctx, "Chuck P")
    assert "None" not in chat.focus_block(ctx, "how's Chuck P doing")
    assert "None" not in chat.you_block(ctx)
    chat.roast_pick_lines(ctx, "Chuck P", chalk=True)



if __name__ == "__main__":
    fails = 0
    for name, f in list(globals().items()):
        if name.startswith("test_"):
            try:
                f()
                print("ok  ", name)
            except Exception as e:  # noqa: BLE001
                fails += 1
                print("FAIL", name, repr(e)[:400])
    print(f"\n{fails} failed" if fails else "\nall ok")
    sys.exit(1 if fails else 0)
