"""
Scenario lane with everyone's revealed pool picks (flubs rg-20261204-3/4/5, Brian 2026-12-04 19:51-19:56).

Picks were public on the site (commissioner reveal 17:52) but Picky said "their sheets never made it to me" and
answered "standings if TTU, Wake, Texas and UCLA all cover" with only Brian's own total.

Run:  ./.venv/bin/python3 -I test_race_scenario.py
"""

from __future__ import annotations

import datetime as dt
import sys
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
import answer_first  # noqa: E402
import chat  # noqa: E402
import group_chat  # noqa: E402
import playoff_race  # noqa: E402
import router  # noqa: E402

# season points at 19:54 CT on 12-04 (TTU-Utah live, nothing graded this week), real numbers
PTS = {"Chuck P": 37, "Ackbar": 33, "DaddyFreeman": 32, "Liam Bryson": 32, "Blinkstradamus": 31, "Rettino": 31,
       "Breaking Horrendous": 30, "Brian": 29, "Andrew Bub": 29, "Wedge Mulshine": 28, "Steve Drolet": 28,
       "Clam": 25, "Kevin Culligan": 24, "TG": 24}
GAMES = [  # league line = home line
    {"id": 1, "away": "Texas Tech", "home": "Utah", "line": -2.5,
     "away_t": ["Blinkstradamus", "Brian", "Clam", "Wedge Mulshine"]},
    {"id": 2, "away": "Wake Forest", "home": "Miami", "line": -3.5,
     "away_t": ["Andrew Bub", "Blinkstradamus", "Breaking Horrendous", "Brian", "Chuck P", "Clam", "DaddyFreeman",
                "Wedge Mulshine"]},
    {"id": 3, "away": "Texas", "home": "Georgia", "line": -9.5,
     "away_t": ["Andrew Bub", "Blinkstradamus", "Brian", "Clam", "Steve Drolet"]},
    {"id": 4, "away": "UCLA", "home": "Indiana", "line": -13.5,
     "away_t": ["Blinkstradamus", "Brian", "Chuck P", "Clam", "DaddyFreeman", "Kevin Culligan", "Rettino",
                "Steve Drolet", "TG"]},
]


def ctx(me: str = "Brian", revealed: bool = True) -> dict:
    picks = {t: [{"game_id": g["id"], "pick": g["away"] if t in g["away_t"] else g["home"], "jackpot": False}
                 for g in GAMES] for t in PTS}
    return {
        "you": {"team_name": me},
        "standings_ytd": [{"team": t, "w": p, "l": 0} for t, p in PTS.items()],
        "games_this_week": [{"id": g["id"], "away": g["away"], "home": g["home"], "line": g["line"],
                             "winner": None, "status": "in", "tiebreaker": False} for g in GAMES],
        "revealed_game_ids": [g["id"] for g in GAMES] if revealed else [],
        "revealed_picks_this_week": picks if revealed else {me: picks[me]},
        "pool_picks_revealed": revealed,
    }


def test_go_4_0_plays_out_revealed_picks():
    q = "If I go 4-0 this week will I end up in the top 4"
    assert router.fact_intent(q) == ("scenario", "SCENARIO_ASK")
    out = router.scenario_text(ctx(), q)
    assert out and "33" in out and "Ackbar" in out and "tiebreaker" in out, out
    for lit in ("Texas Tech +2.5", "Wake Forest +3.5", "Texas +9.5", "UCLA +13.5"):
        assert lit in out, (lit, out)
    assert "never made it" not in out


def test_standings_if_all_cover_is_the_whole_board():
    q = "Show me the standings after this week if TTU, Wake, Texas, and UCLA all cover"
    assert router.fact_intent(q) == ("scenario", "SCENARIO_COVER")
    out = router.scenario_text(ctx(), q)
    assert out, out
    for row in ("Chuck P 39", "Blinkstradamus 35", "DaddyFreeman 34", "Ackbar 33", "Brian 33"):
        assert row in out, (row, out)
    assert "tiebreaker" in out and "Ackbar and Brian" in out, out


def test_nothing_before_the_reveal():
    q = "Show me the standings after this week if TTU, Wake, Texas, and UCLA all cover"
    out = router.scenario_text(ctx(revealed=False), q)
    assert out and out.startswith("Can't build that board yet"), out
    assert not any(t in out for t in PTS if t != "Brian"), out
    out = router.scenario_text(ctx(revealed=False), "If I go 4-0 this week will I end up in the top 4")
    assert out and "With everybody's picks" not in out, out  # the plain points answer, no hidden picks
    assert router.revealed_board(ctx(revealed=False)) is None


def test_figure_it_out_follow_up_reasks_the_scenario():
    prior = ["If I go 4-0 this week will I end up in the top 4"]
    q = "The guys above me already picked. You should be able to figure this out already"
    assert answer_first.picks_out(q)
    assert group_chat.scenario_carry(q, prior) == prior[0]
    assert group_chat.scenario_carry(q, ["who's winning the Wake game"]) is None
    assert group_chat.scenario_carry("lol nice", prior) is None


def test_site_reveal_moment():
    ct = playoff_race.CT
    games = [
        {"GameId": 9, "picked": False, "tiebreaker": True, "Start (CT)": "2026-12-04T17:00:00"},
        {"GameId": 1, "picked": True, "tiebreaker": False, "Start (CT)": "2026-12-04T19:00:00"},
    ]
    at_552 = dt.datetime(2026, 12, 4, 17, 52, tzinfo=ct)
    assert playoff_race.site_revealed(games, dt.datetime(2026, 12, 4, 17, 30, tzinfo=ct)) is False  # locked, hidden
    assert playoff_race.site_revealed(games, dt.datetime(2026, 12, 4, 18, 0, tzinfo=ct), at_552) is True  # reveal row
    assert playoff_race.site_revealed(games, dt.datetime(2026, 12, 4, 16, 0, tzinfo=ct),
                                      dt.datetime(2026, 12, 4, 15, 0, tzinfo=ct)) is False  # row passed, not locked
    assert playoff_race.site_revealed(games, dt.datetime(2026, 12, 4, 19, 1, tzinfo=ct)) is True  # pool kickoff


def test_reveal_override_open_needs_the_db_lock():
    wk = [{"GameId": 1, "Start (CT)": "2026-12-04T19:00:00"}]
    tb = [{"GameId": 9, "Start (CT)": "2026-12-04T17:00:00"}]
    rows = [{"reveal_at": "2026-12-04T23:52:00+00:00"}]  # 17:52 CT
    assert chat.reveal_override_open(rows, wk, tb, dt.datetime(2026, 12, 4, 18, 0), True) is True
    assert chat.reveal_override_open(rows, wk, tb, dt.datetime(2026, 12, 4, 17, 40), True) is False
    assert chat.reveal_override_open(rows, wk, [], dt.datetime(2026, 12, 4, 18, 0), True) is False  # nothing kicked
    assert chat.reveal_override_open(rows, wk, tb, dt.datetime(2026, 12, 4, 18, 0), False) is False  # bowl weeks
    assert chat.reveal_override_open([], wk, tb, dt.datetime(2026, 12, 4, 18, 0), True) is False


if __name__ == "__main__":
    tests = [v for k, v in dict(globals()).items() if k.startswith("test_") and callable(v)]
    failed = 0
    for t in tests:
        try:
            t()
            print(f"  ok  {t.__name__}")
        except AssertionError as e:
            print(f"FAIL  {t.__name__}: {e}")
            failed += 1
        except Exception as e:  # noqa: BLE001
            print(f"ERR   {t.__name__}: {type(e).__name__}: {e}")
            failed += 1
    print("\nALL GREEN" if not failed else f"\n{failed} FAILED")
    sys.exit(1 if failed else 0)
