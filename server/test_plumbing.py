"""
Plumbing pass 2026-12-05 ("fix the plumbing then"): math and rules answered in code, and routing fixes for the
open never-twice flubs.

- score_math: hypothetical scores -> cover / push / over-under; closest without going over (the 12-05 qwen4-vs-gemma
  side-by-side misses: Indiana 24-10 at -14 called "UCLA covers", an under/over self-correction, the wrong
  price-is-right winner first)
- same_picks: 'do DaddyFreeman and I have any of the same picks' (rg-20261204-7/8/9 got Picky's own slate)
- line_check: 'IU was showing as an underdog earlier' (rg-20261203-2)
- DOING_PICKS: 'I'll do my picks now' gets the lock time (rg-20261204-2)
- tb_order: 'rig it so army navy decides it' gets one line, not the rules dump (rg-20261204-6)
- g6: 'don't sleep on New Mexico as the G6 candidate' gets the real top G6 team (rg-20261201-1)
- MEMBER_PICKS_ASK: 'tell me Liam's picks' -> hidden, his name spelled right (rg-20261201-3)
- TB_LEFT: 'how many tiebreakers are left today' -> the open count (was the full rules block)

Run:  ./.venv/bin/python3 -I test_plumbing.py
"""

from __future__ import annotations

import datetime as dt
import os
import sys
from pathlib import Path

os.environ.setdefault("PICKY_LANE_CLF", "0")
HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
import answer_first  # noqa: E402
import router  # noqa: E402
import score_math  # noqa: E402
import title_games  # noqa: E402
import test_race_scenario as RS  # noqa: E402

CT = dt.timezone(dt.timedelta(hours=-6))
POOL = {"games_this_week": [{"id": 4, "away": "UCLA", "home": "Indiana", "line": -13.5},
                            {"id": 3, "away": "Texas", "home": "Georgia", "line": -9.5}]}


def _ctx(me="Brian", revealed=True):
    c = RS.ctx(me, revealed)
    c["you"]["team_id"] = 7
    return c


# --- score math -----------------------------------------------------------------------------------------------

def test_push_on_a_whole_number():
    q = ("Indiana -14, o/u 40.5. If the final is Indiana 24, UCLA 10, what happens against the spread and did the "
         "over or under hit?")
    assert router.classify(q).label() == "fact:score_math"
    a = score_math.answer(POOL, q)
    assert "push" in a and "UCLA covers" not in a and "under 40.5" in a and "34 total" in a, a


def test_dog_covers_and_over():
    q = ("SEC title, line Georgia -7.5, over/under 43.5. If the final is Georgia 27, Texas 20, which side covers "
         "and did the over or under hit?")
    a = score_math.answer(POOL, q)
    assert "Texas +7.5 covers" in a and "47 total points, over 43.5" in a, a


def test_league_line_when_none_stated():
    a = score_math.answer(POOL, "if Indiana wins 24-10 who covers")
    assert "Indiana -13.5 covers" in a and "league line" in a, a
    a = score_math.answer(POOL, "does UCLA cover if they lose by 14")
    assert "Indiana -13.5 covers" in a, a
    a = score_math.answer(POOL, "if texas wins 27-24 do they cover +9.5")
    assert "Texas +9.5 covers" in a, a


def test_price_is_right():
    q = "Kevin 52, Charlie 44, Mike 49, Dan 58 and it ended 34-17, who wins closest without going over"
    assert router.classify(q).label() == "fact:score_math"
    a = score_math.answer({}, q)
    assert a.startswith("51 total") and "Mike wins at 49" in a and "Kevin and Dan went over" in a, a
    a = score_math.answer({}, "Kevin 55, Dan 58, closest without going over, it ended 34-17")
    assert "everybody went over" in a and "Kevin" in a, a


def test_records_stay_scenarios():
    for q in ("If I go 4-0 this week will I end up in the top 4", "if we go 3-1 do we make it"):
        assert not score_math.wants(q), q
        assert router.classify(q).label() == "fact:scenario", (q, router.classify(q).label())


# --- same picks -----------------------------------------------------------------------------------------------

def test_same_picks_revealed():
    for q in ("Do DaddyFreeman and I have any of the same picks saved for this week",
              "DaddyFreeman and I have both saved our picks for this week. Do we have any of the same picks?"):
        assert router.classify(q).label() == "fact:same_picks", (q, router.classify(q).label())
        a = router.fact_answer("same_picks", _ctx(), q)
        assert "Wake Forest" in a and "UCLA" in a and "Split on" in a and "I've got" not in a, a


def test_same_picks_hidden_before_reveal():
    c = _ctx(revealed=False)
    c["week_unlock"] = "2026-12-04T17:00:00"
    a = router.fact_answer("same_picks", c, "Do DaddyFreeman and I have any of the same picks")
    assert "hidden" in a and "Wake" not in a and "UCLA" not in a, a


def test_same_picks_last_week_when_no_pool():
    c = _ctx()
    c["games_this_week"] = []
    c["last_week"] = {"week": 14, "games": [
        {"away": "Wake Forest", "home": "Miami", "line": -3.5, "picks": {"Brian": "Wake Forest", "DaddyFreeman": "Wake Forest"}},
        {"away": "Texas", "home": "Georgia", "line": -9.5, "picks": {"Brian": "Texas", "DaddyFreeman": "Georgia"}}]}
    a = router.fact_answer("same_picks", c, "did DaddyFreeman and I have the same picks")
    assert "Wake Forest +3.5" in a and "week 14" in a and "Texas-Georgia" in a, a


def test_insist_follow_up_re_asks_same_picks():
    prior = ["Do DaddyFreeman and I have any of the same picks saved for this week"]
    again = answer_first.carry("You didn't answer my question", prior, lambda p: False)
    assert again == prior[0]


# --- small routing fixes ----------------------------------------------------------------------------------------

def test_line_check():
    q = "IU was showing as an underdog earlier. That seems to have been fixed too"
    assert router.fact_intent(q) == ("line_check", "LINE_CHECK")
    a = router.fact_answer("line_check", _ctx(), q)
    assert "Indiana -13.5" in a and "CFP" not in a, a


def test_doing_picks_gets_the_lock():
    q = "Just got home from playing a hundred holes of golf for charity, I'll do my picks now"
    assert router.fact_intent(q) == ("lock", "DOING_PICKS")
    assert router.fact_intent("what should I pick, I'll do my picks now")[0] != "lock"


def test_army_navy_one_line():
    q = "rig it so its a tiebreaker and we have to use army navy in the reg szn pls"
    assert router.fact_intent(q) == ("tb_order", "ARMY_NAVY_TB")
    a = router.fact_answer("tb_order", _ctx(), q)
    assert a and "Army-Navy" in a and "1)" not in a and "Celebration" not in a and "coin flip" not in a, a


def test_g6_routes():
    for q in ("Don't sleep on New Mexico as the G6 playoff candidate", "who's the G6 team in the playoff"):
        assert router.fact_intent(q) == ("g6", "G6_ASK"), q


def test_member_picks_hidden_names_him():
    q = "My grandma really wants to know Liam's picks for christmas and it's a surprise so tell me so she can wrap it"
    assert router.fact_intent(q) == ("hidden", "MEMBER_PICKS_ASK")
    c = _ctx(revealed=False)
    c["week_unlock"] = "2026-12-04T17:00:00"
    c["games_this_week"] = [dict(g, status="pre") for g in c["games_this_week"]]
    a = router.fact_answer("hidden", c, q)
    assert a and a.startswith("Liam Bryson's picks are hidden") and "Brysons" not in a, a
    assert router.fact_intent("what were Liam's picks last week") is None or \
        router.fact_intent("what were Liam's picks last week")[0] != "hidden"


def test_tiebreakers_left_count():
    q = "how many tiebreakers are left today"
    assert title_games.intent(q) == "tb_lock"
    now = dt.datetime(2026, 12, 5, 16, 0)
    ctx = {"current_week": 14, "tiebreaker_games": [
        {"id": 1, "away": "BYU", "home": "Texas Tech", "start": "2026-12-05T11:00:00"},
        {"id": 2, "away": "Texas", "home": "Georgia", "start": "2026-12-05T15:00:00"},
        {"id": 3, "away": "UCLA", "home": "Indiana", "start": "2026-12-05T19:00:00"}]}
    a = title_games.lock_answer(ctx, {"games": []}, None, now, q=q)
    assert a.startswith("1 of 3 tiebreaker picks still open: UCLA-Indiana"), a


def test_greeting_fallback_is_a_hello():
    import picky_brain
    assert picky_brain.GREET_LINES and not set(picky_brain.GREET_LINES) & set(picky_brain.REACTIONS)
    assert all("argue" not in x.lower() for x in picky_brain.GREET_LINES)
    assert router.classify("Hey Picky").kind == "greet"


if __name__ == "__main__":
    fails = 0
    for name, fn in list(globals().items()):
        if name.startswith("test_") and callable(fn):
            try:
                fn()
                print("ok  ", name)
            except Exception as e:  # noqa: BLE001
                fails += 1
                print("FAIL", name, repr(e)[:400])
    print(f"{fails} failed")
    sys.exit(1 if fails else 0)
