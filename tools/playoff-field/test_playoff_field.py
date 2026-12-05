"""Offline checks for playoff_field (synthetic league, no network): the cut, the conference-tiebreaker cascade,
the Army-Navy hand-off, waiting on a tiebreaker game only when it can change the answer, and the message."""
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import playoff_field as pf  # noqa: E402


def run(points, conf, pending=()):
    r = pf.decide(points, conf, list(pending))
    text = None if r.get("wait") else pf.message(r, conf, points)
    if text:
        pf.check_message(text, r, points)
    return r, text


def test_no_tie():
    r, t = run({"A": 40, "B": 35, "C": 34, "D": 33, "E": 32}, dict.fromkeys("ABCDE", 1))
    assert r["in"] == ["A", "B", "C", "D"] and not r["level"]
    assert t.endswith("Your playoff field: A, B, C and D. No tiebreakers needed.")


def test_tie_that_fits_is_no_tiebreaker():
    r, _ = run({"A": 40, "B": 35, "C": 34, "D": 34, "E": 30}, dict.fromkeys("ABCDE", 0))
    assert sorted(r["in"]) == ["A", "B", "C", "D"] and not r["level"]


def test_conf_settles_two_spots_of_three():
    pts = {"A": 39, "B": 35, "C": 34, "D": 34, "E": 34, "F": 30}
    r, t = run(pts, {"A": 0, "B": 0, "C": 5, "D": 3, "E": 5, "F": 6})
    assert sorted(r["in"]) == ["A", "B", "C", "E"] and r["out_by_conf"] == ["D"] and not r["army_navy"]
    assert "(C 5, E 5, D 3): C and E are in." in t


def test_still_tied_goes_to_army_navy():
    pts = {"A": 38, "B": 36, "C": 35, "D": 33, "E": 33, "F": 32}
    r, t = run(pts, {"A": 0, "B": 0, "C": 0, "D": 4, "E": 4, "F": 9})
    assert r["in"] == ["A", "B", "C"] and r["army_navy"] == ["D", "E"] and r["an_slots"] == 1
    assert "D and E tied at 33 for the last spot. They split the conference title tiebreakers (4 each)" in t
    assert "D and E have to pick Army-Navy" in t and "chips decide" in t


def test_conf_knocks_one_out_two_to_army_navy():
    pts = {"A": 38, "B": 34, "C": 34, "D": 33, "E": 33, "F": 33}
    r, t = run(pts, {"A": 0, "B": 0, "C": 0, "D": 5, "E": 3, "F": 5})
    assert r["army_navy"] == ["D", "F"] and r["out_by_conf"] == ["E"]
    assert "knocked out E. D and F are still tied, so they have to pick Army-Navy" in t


def test_three_for_two_spots_all_level():
    pts = {"A": 39, "B": 35, "C": 34, "D": 34, "E": 34}
    r, t = run(pts, {"A": 0, "B": 0, "C": 3, "D": 3, "E": 3})
    assert r["army_navy"] == ["C", "D", "E"] and r["an_slots"] == 2
    assert "for the last 2 spots" in t


def test_pending_game_that_splits_the_tie_waits():
    pts = {"A": 38, "B": 36, "C": 35, "D": 33, "E": 33}
    g = {"game": "X at Y", "picks": {"D": "home", "E": "away"}}
    r, t = run(pts, {"A": 0, "B": 0, "C": 0, "D": 3, "E": 3}, [g])
    assert r["wait"] == ["X at Y"] and t is None


def test_pending_game_picked_the_same_is_skipped_but_counts_hidden():
    pts = {"A": 38, "B": 36, "C": 35, "D": 33, "E": 33}
    g = {"game": "X at Y", "picks": {"D": "home", "E": "home"}}
    r, t = run(pts, {"A": 0, "B": 0, "C": 0, "D": 3, "E": 3}, [g])
    assert r["army_navy"] == ["D", "E"] and "(3 each)" not in t and "split the conference title tiebreakers," in t


def test_pending_game_that_cant_change_the_winner_posts_without_counts():
    pts = {"A": 38, "B": 36, "C": 35, "D": 33, "E": 33}
    g = {"game": "X at Y", "picks": {"D": "home", "E": None}}  # E made no pick: never scores
    r, t = run(pts, {"A": 0, "B": 0, "C": 0, "D": 4, "E": 2}, [g])
    assert sorted(r["in"]) == ["A", "B", "C", "D"] and "settled it: D is in." in t


def test_unkicked_tiebreaker_game_waits_when_tied():
    pts = {"A": 38, "B": 36, "C": 35, "D": 33, "E": 33}
    r, _ = run(pts, {"A": 0, "B": 0, "C": 0, "D": 4, "E": 2}, [{"game": "X at Y", "picks": None}])
    assert r["wait"] == ["X at Y"]
    r, _ = run({"A": 40, "B": 35, "C": 34, "D": 33, "E": 32}, dict.fromkeys("ABCDE", 0),
               [{"game": "X at Y", "picks": None}])
    assert not r.get("wait")  # no tie at the cut: nothing to wait for


def test_check_message_rejects_extra_name():
    pts = {"A": 40, "B": 35, "C": 34, "D": 33, "E": 32}
    r = pf.decide(pts, dict.fromkeys("ABCDE", 0), [])
    try:
        pf.check_message("Your playoff field: A, B, C, D and E.", r, pts)
    except AssertionError:
        return
    raise AssertionError("extra name passed")


def test_cover():
    assert pf._cover(24, 20, -3.5) == "home" and pf._cover(23, 20, -3.5) == "away"
    assert pf._cover(13, 20, 7.5) == "home" and pf._cover(12, 20, 7.5) == "away"
