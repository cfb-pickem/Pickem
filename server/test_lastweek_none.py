"""
Regression (2026-11-30 14:30-21:00 CT outage): once week 14 made week 13 "last week", Chuck's week-13 slots
auto-win row (pick=None) reached render_context's LAST WEEK BY TEAM join, and every full-lane reply plus the
sidecar's deep health check raised "TypeError: sequence item 0: expected str instance, NoneType found".
_last_week now drops side-less rows, so every reader of last_week["games"][i]["picks"] sees strings only.

Run:  ./.venv/bin/python3 -I test_lastweek_none.py
"""

from __future__ import annotations

import sys

sys.path.insert(0, ".")
import chat  # noqa: E402

GAMES = [{"week": 13, "GameId": 1, "Away": "Houston", "Home": "Baylor", "AwayPts": 20, "HomePts": 27, "line": -3.5,
          "winner": "Baylor"},
         {"week": 13, "GameId": 2, "Away": "Michigan", "Home": "Ohio State", "AwayPts": 10, "HomePts": 30,
          "line": -9.5, "winner": "Ohio State"}]
PICKS = [{"game_id": 1, "team_id": 6, "pick": None}, {"game_id": 2, "team_id": 6, "pick": "Ohio State"},
         {"game_id": 1, "team_id": 9, "pick": "Houston"}, {"game_id": 2, "team_id": 9, "pick": "Michigan"}]


def test_side_less_row_dropped_and_context_renders():
    lw = chat._last_week(14, GAMES, PICKS, {6: "Chuck P", 9: "Clam"}, 6)
    assert lw["games"][0]["picks"] == {"Clam": "Houston"}, lw
    assert lw["games"][1]["picks"] == {"Chuck P": "Ohio State", "Clam": "Michigan"}, lw
    ctx = {"season": 2026, "current_week": 14, "mode": "leaderboard", "jackpot": {},
           "you": {"team_name": "Clam", "team_id": 9},
           "standings_ytd": [{"rank": 1, "team": "Chuck P", "w": 27, "l": 18},
                             {"rank": 2, "team": "Clam", "w": 23, "l": 22}],
           "games_this_week": [], "last_week": lw}
    out = chat.render_context(ctx)  # raised TypeError before the fix
    assert "None" not in out
    assert "- Clam went 0-2. Hits: none. Misses: Houston, Michigan." in out


if __name__ == "__main__":
    try:
        test_side_less_row_dropped_and_context_renders()
        print("  ok  test_side_less_row_dropped_and_context_renders\n1/1 passed")
    except AssertionError as e:
        print(f"FAIL  {e}")
        sys.exit(1)
