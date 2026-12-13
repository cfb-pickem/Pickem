"""Picky's Bowl Mania facts + tool (server/bowlmania.py). Run: .venv/bin/python3 -I test_bowlmania.py
Fixture names are made up (no member names in the public repo)."""
from __future__ import annotations

import json
import sys
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
import bowlmania as BM  # noqa: E402
import picky_tools as T  # noqa: E402
import tool_brain as B  # noqa: E402
from test_picky_tools import league  # noqa: E402

SNAP = {
    "season": 2026, "final": None,
    "totals": {"games": 3, "done": 1, "remaining": 2},
    "games": [
        {"game_id": 11, "bowl": "Union Home Mortgage Gasparilla Bowl", "kickoff": "2026-12-18T13:30:00", "away": "Cincinnati",
         "home": "Alabama", "away_pts": 17, "home_pts": 20, "final": True, "winner": "Cincinnati", "locked": True, "void": False,
         "line": -6.5, "line_locked": True, "line_lock_at": "2026-12-17T12:00:00", "started": True},
        {"game_id": 12, "bowl": "Duke's Mayo Bowl", "kickoff": "2026-12-26T14:30:00", "away": "Illinois",
         "home": "North Carolina", "away_pts": None, "home_pts": None, "final": False, "winner": None, "locked": True,
         "void": False, "line": 6.5, "line_locked": True, "line_lock_at": "2026-12-25T12:00:00", "started": True},
        {"game_id": 13, "bowl": "Pop-Tarts Bowl", "kickoff": "2026-12-29T16:30:00", "away": "Oklahoma State",
         "home": "Clemson", "away_pts": None, "home_pts": None, "final": False, "winner": None, "locked": False,
         "void": False, "line": -2.5, "line_locked": False, "line_lock_at": "2026-12-28T12:00:00", "started": False},
    ],
    "entries": [
        {"team_id": 1, "name": "Alpha", "rank": 1, "wins": 1, "losses": 0, "max_wins": 3, "balance": 12000,
         "picks": {"11": "Cincinnati", "12": "Illinois"}},
        {"team_id": 2, "name": "Bravo", "rank": 2, "wins": 0, "losses": 1, "max_wins": 2, "balance": 9000,
         "picks": {"11": "Alabama"}},
    ],
    "playoff": [],
}


def _D():
    D = league()
    D["ctx"]["bowlmania"] = SNAP
    return D


def test_wants():
    for q in ("who's winning bowl mania", "Bowl Mania standings?", "how do I join bowlmania", "bowl-mania link",
              "what's the bowl pick'em buy in"):
        assert BM.wants(q), q
    for q in ("who's winning the pool", "what bowl is Alabama in", "casino balance", "who won the Rose Bowl"):
        assert not BM.wants(q), q


def test_facts_standings_and_rules():
    f = BM.facts({"bowlmania": SNAP}, "standings")
    assert "1. Alpha: 1-0 (max 3 wins, casino $12,000)" in f
    assert "2. Bravo: 0-1" in f
    assert "$30 buy-in, paid to Clam" in f and "AGAINST THE SPREAD" in f and "NOT part of it" in f
    assert "locks at 12:00 noon Central the day before" in f and "graded against the locked line" in f
    assert "Charlie" not in f and "straight-up" not in f
    assert "Entrants (2): Alpha, Bravo" in f and BM.URL in f
    assert "Never reveal or guess a pick" in f


def test_results_member_upcoming():
    r = BM.facts({"bowlmania": SNAP}, "results")
    assert ("Gasparilla Bowl: Alabama beat Cincinnati 20-17. Locked line Alabama -6.5: Cincinnati +6.5 covered. "
            "Got it: Alpha. Missed: Bravo.") in r, r
    m = BM.facts({"bowlmania": SNAP}, "member", "alpha")
    assert "Alpha: rank 1, 1-0" in m and "Gasparilla Bowl: Cincinnati +6.5 (covered)" in m
    assert "Mayo Bowl: Illinois -6.5 (pending)" in m
    assert "Gasparilla Bowl: Alabama -6.5 (didn't cover)" in BM.facts({"bowlmania": SNAP}, "member", "Bravo")
    assert "hasn't joined" in BM.facts({"bowlmania": SNAP}, "member", "Zulu")
    u = BM.facts({"bowlmania": SNAP}, "upcoming")
    assert ("Pop-Tarts Bowl: Oklahoma State vs Clemson, 12/29 4:30 PM CT, line Clemson -2.5 (current line, not final; "
            "locks 12/28 noon CT)") in u, u
    assert "Mayo Bowl: Illinois vs North Carolina, 12/26 2:30 PM CT, line Illinois -6.5 (locked) (picks locked/under way)" in u


def test_lines_view_and_helpers():
    f = BM.facts({"bowlmania": SNAP}, "lines")
    assert "Mayo Bowl (12/26 2:30 PM CT): Illinois -6.5 (locked)" in f
    assert "Pop-Tarts Bowl (12/29 4:30 PM CT): Clemson -2.5 (current line, not final; locks 12/28 noon CT)" in f
    assert "Gasparilla" not in f.split("Lines (")[1]  # final games aren't listed
    assert BM.line_text({"away": "Boise State", "home": "Texas", "line": -20.5}) == "Texas -20.5"
    assert BM.line_text({"away": "Alabama", "home": "Oklahoma", "line": 1.5}) == "Alabama -1.5"
    assert BM.line_text({"away": "A", "home": "B", "line": None}) is None
    assert BM.pick_text({"away": "Boise State", "home": "Texas", "line": -20.5}, "Boise State") == "Boise State +20.5"
    assert BM.line_state({"away": "A", "home": "B", "line": None}) == "no line yet"
    assert "lines" in BM.VIEWS
    assert BM.note({"bowlmania": SNAP}, "what's the bowl mania line on the pop-tarts bowl").count("Clemson -2.5") == 1


def test_line_rail_leaves_bowl_mania_lines_alone():
    # A Bowl Mania line on a team the pool has picked at a different number is not a pool-line claim.
    import line_rail as LR
    rows = [{"cfb_season": 2026, "week": 14, "Away": "Texas", "Home": "Georgia", "line": -9.5, "Status": "final",
             "AwayPts": 17, "HomePts": 34, "picked": True}]
    LR.set_games(rows)
    try:
        g = LR._STATE["games"]
        for t in ("In Bowl Mania it's Texas -20.5, and that line is locked.",
                  "Texas -20.5 is locked for Bowl Mania."):
            assert LR.fix(t, g, feed={"Texas"}) == t, t
    finally:
        LR.set_games(None)


def test_tie_and_final():
    snap = {**SNAP, "entries": [dict(SNAP["entries"][0], rank=1), dict(SNAP["entries"][1], rank=1)],
            "final": {"seed": "bowlmania:2026:13:24-21"}}
    f = BM.facts({"bowlmania": snap}, "standings")
    assert "T1. Alpha" in f and "T1. Bravo" in f
    assert "FINAL. Winner: Alpha. Coin flip seed: bowlmania:2026:13:24-21." in f


def test_errors_never_guess():
    assert "can't open" in BM.facts({"bowlmania": {"error": "unreachable"}})
    assert "isn't loaded" in BM.facts({}, "standings")


def test_tool_schema_and_run():
    D = _D()
    sch = T.schemas(D)
    p = sch["bowl_mania"]["function"]["parameters"]
    assert p["additionalProperties"] is False and set(p["required"]) == set(p["properties"])
    a, err = T.validate("bowl_mania", {"view": "standings", "member": "none"}, sch)
    assert not err, err
    ok, out = T.run(D, "bowl_mania", a)
    o = json.loads(out)
    assert ok and "1. Alpha: 1-0" in o["facts"] and o["link"] == BM.URL
    assert "AGAINST THE SPREAD" in sch["bowl_mania"]["function"]["description"]
    assert "Clam" in sch["bowl_mania"]["function"]["description"]
    a, err = T.validate("bowl_mania", {"view": "lines", "member": "none"}, sch)
    assert not err and "Clemson -2.5" in json.loads(T.run(D, "bowl_mania", a)[1])["facts"]
    a, _ = T.validate("bowl_mania", {"view": "member", "member": "Bravo"}, sch)
    assert "Bravo: rank 2, 0-1" in json.loads(T.run(D, "bowl_mania", a)[1])["facts"]
    D2 = league()
    a, _ = T.validate("bowl_mania", {"view": "standings", "member": "none"}, sch)
    assert "error" in json.loads(T.run(D2, "bowl_mania", a)[1])


def test_shortlist_routes_to_the_tool():
    class R:
        lane = "full"
    assert B.shortlist("who's leading bowl mania?", route=R()) == ["bowl_mania"]
    assert B.shortlist("does my casino balance count in bowl mania?", route=R()) == ["bowl_mania"]
    assert "bowl_mania" not in B.shortlist("who's winning the pool", route=R())


def test_classic_note():
    assert BM.note({"bowlmania": SNAP}, "who's winning bowl mania").startswith("BOWL MANIA FACTS")
    assert "Got it: Alpha" in BM.note({"bowlmania": SNAP}, "who got the gasparilla in bowl mania")
    assert BM.note({"bowlmania": SNAP}, "who's winning the pool") == ""


def test_off_switch():
    import os
    os.environ["PICKY_BOWLMANIA"] = "0"
    try:
        assert not BM.wants("bowl mania standings")
    finally:
        os.environ.pop("PICKY_BOWLMANIA")


if __name__ == "__main__":
    n = 0
    for k, f in list(globals().items()):
        if k.startswith("test_") and callable(f):
            f()
            n += 1
            print("ok", k)
    print(f"{n} tests ok")
