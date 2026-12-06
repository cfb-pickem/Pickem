"""
picky_tools (the agentic path's task-shaped tools, 2026-12-05): finished answers, math in code, strict schemas,
privacy (only revealed picks), errors that say how to fix the call. Synthetic league, no network, no model.

Run:  ./.venv/bin/python3 -I test_picky_tools.py
"""
from __future__ import annotations

import datetime as dt
import json
import os
import sys
from pathlib import Path

os.environ.setdefault("PICKY_LANE_CLF", "0")
sys.path.insert(0, str(Path(__file__).resolve().parent))
import picky_tools as T  # noqa: E402

NOW = dt.datetime(2026, 12, 5, 21, 0)


def league() -> dict:
    ctx = {
        "season": 2026, "current_week": 14,
        "standings_ytd": [{"rank": 1, "team": "Alpha", "w": 40, "l": 19}, {"rank": 2, "team": "Bravo", "w": 35, "l": 24},
                          {"rank": 3, "team": "Charlie Team", "w": 34, "l": 25}, {"rank": 4, "team": "Delta", "w": 33, "l": 26},
                          {"rank": 4, "team": "Echo", "w": 33, "l": 26}, {"rank": 6, "team": "Foxtrot", "w": 30, "l": 29}],
        "games_this_week": [
            {"id": 1, "start": "2026-12-05T19:00:00", "away": "UCLA", "home": "Indiana", "line": -13.5, "status": "in",
             "winner": None, "tiebreaker": False},
            {"id": 2, "start": "2026-12-06T11:00:00", "away": "Army", "home": "Navy", "line": -6.5, "status": "scheduled",
             "winner": None, "tiebreaker": False},
            {"id": 3, "start": "2026-12-04T19:00:00", "away": "Texas", "home": "Georgia", "line": -9.5, "status": "final",
             "winner": "Georgia", "tiebreaker": False, "away_pts": 17, "home_pts": 34}],
        "revealed_game_ids": [1, 3],
        "revealed_picks_this_week": {
            "Delta": [{"game_id": 1, "pick": "UCLA"}, {"game_id": 3, "pick": "Georgia"}],
            "Echo": [{"game_id": 1, "pick": "Indiana"}, {"game_id": 3, "pick": "Texas"},
                     {"game_id": 2, "pick": "SECRET-NAVY"}],  # the caller's own hidden pick: must never leak
        },
        "tiebreaker_games": [
            {"id": 10, "start": "2026-12-04T18:00:00", "away": "San Diego State", "home": "Boise State", "line": -16.5,
             "status": "final", "winner": "San Diego State", "tiebreaker": True},
            {"id": 11, "start": "2026-12-06T15:00:00", "away": "North Texas", "home": "UTSA", "line": -3.5,
             "status": "scheduled", "winner": None, "tiebreaker": True}],
        "tiebreaker_picks": {"Delta": [{"game_id": 10, "pick": "San Diego State"}, {"game_id": 11, "pick": "SECRET-UTSA"}],
                             "Echo": [{"game_id": 10, "pick": "Boise State"}]},
        "week_unlock": "2026-12-04T18:00:00", "weekly_records": {"Delta": {"14": [1, 0]}},
    }
    feed = [{"id": "1", "away": {"score": 14}, "home": {"score": 17}, "detail": "Halftime", "note": None},
            {"id": "10", "away": {"score": 17}, "home": {"score": 28}, "detail": "Final", "note": "Mountain West Championship"}]
    race = {t: {"points": r["w"], "max": r["w"] + 1, "status": "clinched" if r["w"] >= 34 else "alive" if r["w"] == 33
                else "eliminated", "left": 1, "magic": 1} for t, r in ((x["team"], x) for x in ctx["standings_ytd"])}
    return {"ctx": ctx, "race": race, "race_meta": {"points_left": 1, "weeks_left": 1}, "feed": feed,
            "facts": "The Pit: Delta has 900 chips after 2 hands.\nLeague lore: Echo once picked Army six weeks running.",
            "season_games": [{"GameId": 99, "Away": "Wake Forest", "Home": "Miami", "AwayPts": 34, "HomePts": 31,
                              "winner": "Wake Forest", "line": -3.5, "week": 13, "tiebreaker": False}],
            "season_picks": [{"team_id": 1, "game_id": 99, "pick": "Miami", "jackpot": False},
                             {"team_id": 2, "game_id": 99, "pick": "Wake Forest", "jackpot": False}],
            "teams": [{"team_id": 1, "team_name": "Delta"}, {"team_id": 2, "team_name": "Echo"}],
            "rules": "- Buy-in: $75 per player.\nPAYOUT MATH: 2nd: $100 ($75 back + $25).", "now": NOW,
            "fact_answer": lambda k, q: {"lock": "Picks locked Fri 5:00 PM CT.", "payout": "2nd gets $100."}.get(k)}


def call(D, name, **args):
    a, err = T.validate(name, args, T.schemas(D))
    assert not err, err
    ok, out = T.run(D, name, a)
    return ok, json.loads(out)


def test_schemas_strict():
    D = league()
    for name, s in T.schemas(D).items():
        p = s["function"]["parameters"]
        assert p["additionalProperties"] is False, name
        assert set(p["required"]) == set(p["properties"]), f"{name}: every field required"
        assert not ({"type", "description"} & set(p["properties"])), f"{name}: Gemma 4 renderer bug names"
    assert list(T.schemas(D)) == T.ORDER
    a = json.dumps(T.schemas(D), sort_keys=False)
    assert a == json.dumps(T.schemas(league()), sort_keys=False), "schemas must be byte-stable"


def test_validate_errors_say_how_to_fix():
    D = league()
    sch = T.schemas(D)
    _, err = T.validate("get_member", {"member": "OSU", "week": 0}, sch)
    assert "valid" in err and "Delta" in err, err
    _, err = T.validate("get_member", {"member": "Delta", "colour": "x"}, sch)
    assert "unknown argument" in err
    _, err = T.validate("nope", {}, sch)
    assert "available" in err
    a, err = T.validate("get_standings", {}, sch)  # missing optional -> sentinel filled
    assert a == {"member": "none"} and not err
    a, err = T.validate("get_member", {"member": "delta", "week": "13"}, sch)
    assert a == {"member": "Delta", "week": 13}, a


def test_cover_math_in_code():
    D = league()
    ok, r = call(D, "check_cover", game="Indiana", away_score="13", home_score="27")
    assert ok and "Indiana covers by 0.5" in r["answer"] and "no push" in r["answer"], r
    ok, r = call(D, "check_cover", game="Indiana", away_score="13", home_score="26")
    assert "UCLA covers by 0.5" in r["answer"], r
    ok, r = call(D, "check_cover", game="Indiana")  # live 14-17 at the half
    assert "UCLA covering by 10.5" in r["answer"] and "11 more" in r["answer"], r
    ok, r = call(D, "check_cover", game="Boise State")  # tiebreaker graded vs the line: SDSU right though it lost
    assert "San Diego State covers by 5.5" in r["answer"] and "tiebreaker" in r["answer"], r
    ok, r = call(D, "check_cover", game="Georgia", total_guesses="Kevin 55, Clam 50, Bub 52, TG 49")
    assert r["answer"].startswith("total 51: Clam wins at 50"), r
    ok, r = call(D, "check_cover", game="Wake Forest")
    assert "Wake Forest covers by 6.5" in r["answer"], r
    ok, r = call(D, "check_cover", game="Oregon")
    assert not ok and "try a team name" in r["error"]


def test_tiebreakers_slots():
    D = league()
    ok, r = call(D, "get_tiebreakers", member="Delta")
    assert "1 tiebreaker slot still open of 2" in r["answer"], r
    assert "Delta's tiebreakers ('slots'): 1 for 1 graded" in r["answer"], r
    assert "SECRET" not in json.dumps(r), "an unlocked tiebreaker pick leaked"


def test_privacy_only_revealed():
    D = league()
    for name in T.ORDER:
        args = {"member": "Echo"} if name in ("get_member",) else {}
        if name == "check_cover":
            args = {"game": "Navy"}
        if name in ("league_info",):
            args = {"topic": "lock", "question": "x"}
        if name == "team_info":
            args = {"topic": "sched", "team": "Navy", "question": "x"}
        if name == "search_facts":
            args = {"query": "Army picks"}
        a, err = T.validate(name, args, T.schemas(D))
        assert not err, (name, err)
        ok, out = T.run(D, name, a)
        assert "SECRET" not in out, f"{name} leaked an unrevealed pick: {out}"
    ok, r = call(D, "get_week_games", week=0)
    assert "Army at Navy" in r["answer"] and "SECRET" not in r["answer"]


def test_no_submission_status_in_any_tool():
    """Source pin (track F, 12-06): no tool ever carries who has or hasn't made picks (the tool path has no
    submission data); every member, both weeks, every tool: no status sentence, no unrevealed pick."""
    import chat
    D = league()
    rail = chat.submission_claim_check({}, "")
    for name in T.ORDER:
        for m in T.members(D) + ["none"]:
            for wk in (0, 13):
                args = {"member": m, "week": wk, "game": "Navy", "topic": "lock", "team": "Navy", "question": "x",
                        "query": "picks", "pool_covers": "none", "tiebreaker_winners": "none"}
                props = T.schemas(D)[name]["function"]["parameters"]["properties"]
                a, err = T.validate(name, {k: v for k, v in args.items() if k in props}, T.schemas(D))
                if err:  # get_member has no 'none'
                    continue
                ok, out = T.run(D, name, a)
                assert "SECRET" not in out, (name, a, out)
                txt = " ".join(str(v) for v in json.loads(out).values())
                assert all(rail(x) for x in chat._sentences(txt)), (name, a, txt)


def test_week_records_and_member():
    D = league()
    ok, r = call(D, "get_week_games", week=13)
    assert "Wake Forest covered" in r["answer"] and "Echo 1-0" in r["answer"] and "Perfect 1-0: Echo" in r["answer"], r
    ok, r = call(D, "get_member", member="Delta", week=0)
    assert "took UCLA -> pending, covering right now: UCLA" in r["answer"], r
    assert "took Georgia -> hit" in r["answer"]


def test_scenarios_and_race():
    D = league()
    ok, r = call(D, "playoff_scenarios", pool_covers="UCLA covers", tiebreaker_winners="none")
    assert ok and "IF UCLA covers" in r["answer"] and "Delta 34" in r["answer"], r
    ok, r = call(D, "get_playoff_race", member="Foxtrot")
    assert "eliminated" in r["answer"]


def test_finished_verdicts():
    """12-05 regrade: both models said the 4th spot goes to the title tiebreakers when one pool game decides it
    outright. The verdict is computed over every outcome in code."""
    D = league()
    v = T.race_verdict(D)
    assert "Indiana covers -> Echo in, no tie at the cut" in v and "UCLA covers -> Delta in" in v, v
    assert "tiebreaker can't change the playoff" in v, v
    assert "hidden until kickoff" in v, "the hidden Army-Navy game is called out, not silently played"
    assert T.member_verdict(D, "Delta").startswith("Delta needs UCLA to cover; then Delta is in outright"), T.member_verdict(D, "Delta")
    assert "can't make the playoff" in T.member_verdict(D, "Foxtrot")
    assert "no matter what" in T.member_verdict(D, "Alpha")
    ok, r = call(D, "get_playoff_race", member="Foxtrot")
    assert r["answer"].startswith("VERDICT: Foxtrot can't make the playoff") and "already above Foxtrot's max" in r["answer"], r
    ok, r = call(D, "league_info", topic="lock", question="when did picks lock")
    assert "San Diego State at Boise State, a tiebreaker game" in r["answer"], r


def test_league_and_search():
    D = league()
    ok, r = call(D, "league_info", topic="payout", question="buy in?")
    assert ok and "$100" in r["answer"] and "$75" in r.get("payout_rules", ""), r
    ok, r = call(D, "search_facts", query="Pit chips")
    assert "900 chips" in r["answer"]
    a, err = T.validate("league_info", {"topic": "taxes", "question": "x"}, T.schemas(D))
    assert err and "use one of" in err


# ---------------------------------------------------------------- postseason (12-06)
def _fg(gid, start, note, away, home, ar=None, hr=None, *, season_type=3, venue=None, city=None, fav=None, line=None,
        total=None, final=False, a_pts=None, h_pts=None, state="pre", tv=None):
    return {"id": str(gid), "start": start, "time_tbd": False, "season_type": season_type, "week": 1, "note": note,
            "away": {"name": away, "abbr": away[:4].upper(), "rank": ar, "record": None, "score": a_pts,
                     "winner": final and a_pts is not None and a_pts > h_pts},
            "home": {"name": home, "abbr": home[:4].upper(), "rank": hr, "record": None, "score": h_pts,
                     "winner": final and h_pts is not None and h_pts > a_pts},
            "neutral": False, "venue": venue, "city": city, "tv": tv or [], "fav": fav, "line": line, "total": total,
            "line_by": None, "state": "post" if final else state, "detail": "Final" if final else None, "final": final}


FR = "College Football Playoff First Round Game"


def schedule(announced: bool) -> dict:
    t = (lambda n: n) if announced else (lambda n: "TBD")
    r = (lambda k: k) if announced else (lambda k: None)
    g = [_fg(500, "2026-12-12T20:00Z", "", "Navy", "Army", season_type=2, venue="MetLife Stadium",
             city="East Rutherford, NJ", fav="home", line=-1.5, total=38.5, tv=["CBS"]),
         _fg(701, "2026-12-18T18:00Z", "Union Home Mortgage Gasparilla Bowl", "Tulane", "Toledo",
             venue="Raymond James Stadium", city="Tampa, FL", fav="away", line=-3.5, total=50.5),
         _fg(601, "2026-12-19T01:00Z", FR, t("Miami"), t("Oregon"), r(12), r(5), venue="Autzen Stadium",
             city="Eugene, OR", fav="home" if announced else None, line=-6.5 if announced else None),
         _fg(602, "2026-12-19T17:00Z", FR, t("Tulane FR"), t("Texas Tech"), r(11), r(6)),
         _fg(603, "2026-12-19T20:30Z", FR, t("BYU"), t("Notre Dame"), r(10), r(7)),
         _fg(604, "2026-12-20T00:30Z", FR, t("Ole Miss"), t("Georgia"), r(9), r(8)),
         _fg(611, "2027-01-01T00:30Z", "College Football Playoff Quarterfinal at the Vrbo Fiesta Bowl", "TBD",
             t("Indiana"), None, r(1), venue="State Farm Stadium", city="Glendale, AZ"),
         _fg(612, "2027-01-01T05:00Z", "College Football Playoff Quarterfinal at the Rose Bowl Presented by Prudential",
             "TBD", t("Ohio State"), None, r(2), venue="Rose Bowl", city="Pasadena, CA"),
         _fg(613, "2027-01-01T05:00Z", "College Football Playoff Quarterfinal at the Goodyear Cotton Bowl Classic",
             "TBD", t("Texas A&M"), None, r(3)),
         _fg(614, "2027-01-01T05:00Z", "College Football Playoff Quarterfinal at the Chick-fil-A Peach Bowl", "TBD",
             t("Alabama"), None, r(4)),
         _fg(621, "2027-01-15T00:30Z", "College Football Playoff Semifinal at the Capital One Orange Bowl", "TBD", "TBD"),
         _fg(622, "2027-01-16T00:30Z", "College Football Playoff Semifinal at the Allstate Sugar Bowl", "TBD", "TBD"),
         _fg(631, "2027-01-26T00:30Z", "College Football Playoff National Championship Presented by AT&T", "TBD", "TBD",
             venue="Allegiant Stadium", city="Las Vegas, NV")]
    return {"v": 1, "games": g}


def post_league(now=dt.datetime(2026, 12, 6, 12, 0), announced=False, board=None, post=None, picks=None) -> dict:
    D = league()
    c = D["ctx"]
    c["standings_ytd"][4]["w"], c["standings_ytd"][4]["rank"] = 32, 5  # Echo: no tie at the cut
    c["teams"] = [r["team"] for r in c["standings_ytd"]]
    c["playoff_board"] = board or [{"seed": 1, "team": "Alpha", "w": 0, "l": 0, "rank": 1},
                                   {"seed": 2, "team": "Bravo", "w": 0, "l": 0, "rank": 1},
                                   {"seed": 3, "team": "Charlie Team", "w": 0, "l": 0, "rank": 1},
                                   {"seed": 4, "team": "Delta", "w": 0, "l": 0, "rank": 1}]
    D["now"] = now
    D["schedule"] = schedule(announced)
    D["post_games"] = post if post is not None else [
        {"id": 500, "start": "2026-12-12T14:00:00", "away": "Navy", "home": "Army", "line": -1.5,
         "status": "scheduled", "winner": None, "week": 15, "tiebreaker": True, "picked": False}]
    D["post_picks"] = picks if picks is not None else {
        500: {"Alpha": "SECRET-ARMY", "Delta": "SECRET-NAVY"}, 601: {"Bravo": "SECRET-MIAMI"}}
    return D


def test_army_navy_before_kickoff_hides_picks():
    D = post_league()
    ok, r = call(D, "get_army_navy", member="none")
    a = r["answer"]
    assert ok and "Navy vs Army" in a and "Sat Dec 12 2:00 PM CT" in a and "MetLife Stadium" in a, a
    assert "Army -1.5 / Navy +1.5" in a and "hidden until kickoff" in a, a
    assert "first tiebreaker" in a and "not a points game" in a, a
    assert "SECRET" not in json.dumps(r)
    ok, r = call(D, "get_army_navy", member="Echo")
    assert r["answer"].startswith("Echo isn't in the league playoff"), r
    ok, r = call(D, "get_army_navy", member="Delta")
    assert r["answer"].startswith("Delta is the No. 4 seed") and "SECRET" not in r["answer"], r


def test_army_navy_after_final_shows_picks():
    post = [{"id": 500, "start": "2026-12-12T14:00:00", "away": "Navy", "home": "Army", "line": -1.5, "status": "final",
             "winner": "Navy", "week": 15, "tiebreaker": True, "picked": False, "away_pts": 17, "home_pts": 14}]
    D = post_league(now=dt.datetime(2026, 12, 12, 18, 0), post=post,
                    picks={500: {"Alpha": "Army", "Delta": "Navy", "Bravo": "Navy"}})
    ok, r = call(D, "get_army_navy", member="Delta")
    a = r["answer"]
    assert "Navy won 17-14" in a and "Navy covered" in a and "Navy: Bravo and Delta (2)" in a, a
    assert "Delta took Navy and got it right" in a, a


def test_payouts_before_playoff_games():
    D = post_league()
    ok, r = call(D, "get_payouts", member="none")
    a = r["answer"]
    assert ok and "1st: $275, 2nd: $100, 3rd: $75" in a and "$450 pot = 6 players x $75" in a, a
    assert "nobody has a playoff point yet (11 games left)" in a, a
    assert "1st Alpha (No. 1 seed) 0-0 ($275)" in a, "regular season points break an all-0 tie"
    ok, r = call(D, "get_payouts", member="Delta")
    assert r["answer"].startswith("VERDICT: Delta can finish anywhere from 1st to 4th"), r
    ok, r = call(D, "get_payouts", member="Echo")
    assert r["answer"].startswith("Echo didn't make the league playoff: Echo finished 32-26 (32 pts), 1 point behind "
                                  "the last playoff spot (Delta at 33)"), r
    assert "Only the 4 seeds can make playoff picks" in r["answer"] and "Just missed: Echo at 32" in r["answer"]
    ok, r = call(league(), "get_payouts", member="none")  # no seeds yet
    assert "isn't set yet" in r["answer"] and "$100" in r["answer"], r


def test_seed_tie_explained():
    D = post_league()
    D["ctx"]["standings_ytd"][2]["w"] = 33  # Charlie Team 33 = Delta 33: seeds 3/4 went by the tiebreakers
    D["ctx"]["playoff_preview"] = {"qualifiers": [{"seed": 3, "team": "Charlie Team", "decided_by": "conference championship game wins"},
                                                  {"seed": 4, "team": "Delta", "decided_by": "regular season points"}]}
    ok, r = call(D, "get_playoff_race", member="none")
    assert ("Charlie Team and Delta both finished with 33 regular season points, so their seeds went by conference "
            "championship game wins: Charlie Team No. 3 seed, Delta No. 4 seed.") in r["answer"], r


def test_payouts_clinch_math():
    board = [{"seed": 1, "team": "Alpha", "w": 8, "l": 2, "rank": 1}, {"seed": 2, "team": "Bravo", "w": 6, "l": 4, "rank": 2},
             {"seed": 3, "team": "Charlie Team", "w": 5, "l": 5, "rank": 3}, {"seed": 4, "team": "Delta", "w": 4, "l": 6, "rank": 4}]
    D = post_league(now=dt.datetime(2027, 1, 20, 12, 0), board=board)
    del D["post_games"]  # graded count from the board: 10 of 11 -> 1 left
    ok, r = call(D, "get_payouts", member="Alpha")
    assert r["answer"].startswith("VERDICT: Alpha has clinched 1st ($275)"), r
    ok, r = call(D, "get_payouts", member="Bravo")  # a 6-6 tie with Charlie goes to regular season points (35 vs 34)
    assert r["answer"].startswith("VERDICT: Bravo is locked into 2nd ($100)"), r
    ok, r = call(D, "get_payouts", member="Delta")
    assert r["answer"].startswith("VERDICT: Delta is locked into 4th"), r
    assert "after 10 of 11 CFP games (1 left)" in r["answer"], r


def test_payouts_play_out_revealed_game():
    board = [{"seed": 1, "team": "Alpha", "w": 7, "l": 3, "rank": 1}, {"seed": 2, "team": "Bravo", "w": 6, "l": 4, "rank": 2},
             {"seed": 3, "team": "Charlie Team", "w": 6, "l": 4, "rank": 2}, {"seed": 4, "team": "Delta", "w": 2, "l": 8, "rank": 4}]
    post = [{"id": 631, "start": "2027-01-25T18:30:00", "away": "Indiana", "home": "Oregon", "line": -3.5,
             "status": "in_progress", "winner": None, "week": 21, "tiebreaker": False, "picked": True}]
    post += [{"id": 900 + i, "start": "2026-12-20T11:00:00", "away": "A", "home": "B", "line": -1.5, "status": "final",
              "winner": "A", "week": 17, "tiebreaker": False, "picked": True} for i in range(10)]
    D = post_league(now=dt.datetime(2027, 1, 25, 20, 0), board=board, post=post,
                    picks={631: {"Alpha": "Oregon", "Bravo": "Indiana", "Charlie Team": "Oregon"}})
    ok, r = call(D, "get_payouts", member="Bravo")
    # Indiana covers: Bravo 7 = Alpha 7, regular season points 40 vs 35 -> Alpha; Oregon: Alpha 8 -> Bravo 2nd or 3rd
    assert r["answer"].startswith("VERDICT: Bravo can finish anywhere from 2nd to 3rd"), r
    assert "hidden" not in r["answer"].split(" League playoff")[0], "no hidden games left: exact, no caveat"
    ok, r = call(D, "get_payouts", member="Alpha")
    assert r["answer"].startswith("VERDICT: Alpha has clinched 1st"), r


def test_cfp_bracket_not_announced():
    D = post_league()
    ok, r = call(D, "get_cfp_bracket", team="none")
    a = r["answer"]
    assert ok and a.startswith("The CFP field isn't announced yet") and "today (Selection Day)" in a, a
    assert "5 vs 12" in a and "Fiesta Bowl" in a and "Rose Bowl" in a and "Las Vegas" in a, a
    ok, r = call(D, "get_cfp_bracket", team="Oregon")
    assert r["answer"].startswith("No seeds yet, so Oregon"), r


def test_cfp_bracket_announced():
    D = post_league(announced=True)
    ok, r = call(D, "get_cfp_bracket", team="none")
    a = r["answer"]
    assert "Byes: No. 1 seed Indiana, No. 2 seed Ohio State, No. 3 seed Texas A&M, No. 4 seed Alabama" in a, a
    assert "First round: No. 12 seed Miami at No. 5 seed Oregon" in a, a
    assert "Quarterfinal (Rose Bowl): No. 2 seed Ohio State vs the winner of No. 7 seed Notre Dame / No. 10 seed BYU" in a, a
    assert "none of the CFP games are on the league board yet" in a, a
    ok, r = call(D, "get_cfp_bracket", team="Ohio State")
    assert r["answer"].startswith("Ohio State is the No. 2 seed with a first-round bye; its quarterfinal is the Rose Bowl"), r
    ok, r = call(D, "get_cfp_bracket", team="Oregon")
    assert r["answer"].startswith("Oregon is the No. 5 seed: first round at home vs No. 12 seed Miami"), r
    ok, r = call(D, "get_cfp_bracket", team="Vanderbilt")
    assert r["answer"].startswith("Vanderbilt isn't in the 12-team CFP field"), r


def test_postseason_board_and_bowls():
    D = post_league(announced=True)
    D["post_games"].append({"id": 601, "start": "2026-12-18T19:00:00", "away": "Miami", "home": "Oregon", "line": -6.5,
                            "status": "scheduled", "winner": None, "week": 16, "tiebreaker": False, "picked": True})
    ok, r = call(D, "get_postseason", game="none")
    a = r["answer"]
    assert ok and "Army-Navy: Navy at Army (tiebreaker pick" in a and "picks hidden until kickoff" in a, a
    assert "Oregon -6.5 / Miami +6.5" in a and "pool game" in a, a
    assert "SECRET" not in json.dumps(r)
    ok, r = call(D, "get_postseason", game="Gasparilla Bowl")
    assert "Not a league pool game" in r["answer"] and "Tulane -3.5 / Toledo +3.5" in r["answer"], r
    ok, r = call(D, "get_postseason", game="Rose Bowl")
    assert "A CFP game" in r["answer"], r
    ok, r = call(D, "get_postseason", game="Hogwarts Bowl")
    assert not ok and "give a bowl name" in r["error"], r
    D = post_league(post=[])
    ok, r = call(D, "get_postseason", game="none")
    assert r["answer"].startswith("Nothing is on the league board yet"), r


def test_playoff_mode_race_and_standings():
    D = post_league()
    ok, r = call(D, "get_playoff_race", member="none")
    assert r["answer"].startswith("The regular season is over and the playoff field is set. League playoff:"), r
    ok, r = call(D, "get_standings", member="none")
    assert r["answer"].startswith("Final regular season:") and "League playoff" in r["league_playoff"], r


def test_postseason_privacy_sweep():
    """Every tool, before any postseason kickoff: no hidden Army-Navy / CFP pick ever leaves picky_tools."""
    for D in (post_league(), post_league(announced=True)):
        D["post_games"].append({"id": 601, "start": "2026-12-18T19:00:00", "away": "Miami", "home": "Oregon",
                                "line": -6.5, "status": "scheduled", "winner": None, "week": 16, "tiebreaker": False,
                                "picked": True})
        for name in T.ORDER:
            args = {"get_member": {"member": "Bravo"}, "check_cover": {"game": "Army"},
                    "league_info": {"topic": "payout", "question": "x"}, "get_postseason": {"game": "Army"},
                    "team_info": {"topic": "sched", "team": "Army", "question": "x"}, "get_cfp_bracket": {"team": "Oregon"},
                    "search_facts": {"query": "Army picks"}}.get(name, {"member": "Alpha"} if "member" in
                                                                    T.schemas(D)[name]["function"]["parameters"]["properties"] else {})
            a, err = T.validate(name, args, T.schemas(D))
            assert not err, (name, err)
            ok, out = T.run(D, name, a)
            assert "SECRET" not in out, f"{name} leaked a hidden postseason pick: {out}"


def test_final_rows_without_scores():
    """12-06 live bug: ctx rows carry status+winner but no score, and the title feed only has Saturday's games, so a
    played Friday game read 'kicks Fri 7:00 PM ... pending' and tiebreakers printed 'final X None, Y None ()'. A final
    row takes its score from season_games and its cover from the row's winner; no score anywhere = said plainly."""
    D = league()
    c = D["ctx"]
    c["games_this_week"].append({"id": 4, "start": "2026-12-04T19:00:00", "away": "Texas Tech", "home": "Utah",
                                 "line": -2.5, "status": "final", "winner": "Texas Tech", "tiebreaker": False})
    c["revealed_game_ids"].append(4)
    c["revealed_picks_this_week"]["Delta"].append({"game_id": 4, "pick": "Texas Tech"})
    c["revealed_picks_this_week"]["Echo"].append({"game_id": 4, "pick": "Utah"})
    D["season_games"].append({"GameId": 4, "Away": "Texas Tech", "Home": "Utah", "AwayPts": 33, "HomePts": 34,
                              "winner": "Texas Tech", "line": -2.5, "week": 14, "tiebreaker": False})
    # a final tiebreaker with no score in any source
    c["tiebreaker_games"].append({"id": 12, "start": "2026-12-04T17:00:00", "away": "Jacksonville State",
                                  "home": "Liberty", "line": -13.5, "status": "final", "winner": "Jacksonville State",
                                  "tiebreaker": True})
    _, wg = call(D, "get_week_games", week=0)
    a = wg["answer"]
    assert "None" not in a and "kicks Fri Dec 4" not in a, a
    assert "Texas Tech 33, Utah 34" in a and "Utah won 34-33" in a and "Texas Tech covered" in a, a
    assert "(2 graded games): Delta 2-0, Echo 0-2" in a, a  # the Friday final counts, like weekly_records
    _, m = call(D, "get_member", member="Delta", week=0)
    assert "Texas Tech at Utah: took Texas Tech -> hit" in m["answer"], m  # was '-> pending' (UCLA is truly live)
    _, tb = call(D, "get_tiebreakers", member="none")
    blob = json.dumps(tb)
    assert "None" not in blob and "()" not in blob, blob
    assert any("Jacksonville State at Liberty" in g and "score not in my data" in g
               and "correct pick (covered): Jacksonville State" in g for g in tb["games"]), tb["games"]
    _, cc = call(D, "check_cover", game="Utah", away_score="none", home_score="none", home_line="none",
                 total_guesses="none")
    assert "Texas Tech covers by 1.5 final Texas Tech 33, Utah 34" in cc["answer"], cc
    _, cj = call(D, "check_cover", game="Jacksonville State", away_score="none", home_score="none",
                 home_line="none", total_guesses="none")
    assert "no score yet" not in cj["answer"] and "Jacksonville State covered" in cj["answer"], cj
    # tiebreaker finals in season_games (tool_brain reads them too): the score shows
    D["season_games"].append({"GameId": 12, "Away": "Jacksonville State", "Home": "Liberty", "AwayPts": 24,
                              "HomePts": 31, "winner": "Jacksonville State", "line": -13.5, "week": 14,
                              "tiebreaker": True})
    _, tb = call(D, "get_tiebreakers", member="none")
    assert any("final Jacksonville State 24, Liberty 31 (Liberty won 31-24)" in g for g in tb["games"]), tb["games"]
    # a not-final row never takes a season_games score (live overlay may have un-finaled a premature final)
    D["season_games"].append({"GameId": 2, "Away": "Army", "Home": "Navy", "AwayPts": 7, "HomePts": 3,
                              "winner": "Army", "line": -6.5, "week": 14, "tiebreaker": False})
    _, wg = call(D, "get_week_games", week=0)
    assert "Army at Navy (Navy -6.5 / Army +6.5): kicks" in wg["answer"], wg


if __name__ == "__main__":
    n = 0
    for k, f in list(globals().items()):
        if k.startswith("test_") and callable(f):
            f()
            n += 1
            print("ok", k)
    print(f"{n} tests ok")
