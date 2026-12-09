"""
Conference title week facts (title_games.py, 2026-12-03): every title game's matchup, kickoff, TV, league role
(pool or tiebreaker), league + market line, records, conference records, path, rematch, injuries and weather;
tiebreaker pick locks (one game at a time), the caller's own tiebreaker status only, and the tie-at-the-cut
picture from the real standings math. Offline: synthetic feed, synthetic team sheets, synthetic league (no PII).

Run:  ./.venv/bin/python3 -I test_title_games.py
"""

from __future__ import annotations

import datetime as dt
import sys
from types import SimpleNamespace
from unittest.mock import patch

sys.path.insert(0, ".")
import chat  # noqa: E402
import data_lane  # noqa: E402
import router  # noqa: E402
import title_games as TG  # noqa: E402

CT = TG.CT
NOW_NAIVE = dt.datetime(2026, 12, 3, 12, 0)          # Thu noon CT
NOW = NOW_NAIVE.replace(tzinfo=CT).timestamp()


def _side(name, rec, rank=None):
    return {"name": name, "abbr": name[:4].upper(), "rank": rank, "record": rec, "score": 0.0, "winner": False}


FEED = {"fetched_ts": NOW - 600, "games": [
    {"id": "1001", "start": "2026-12-05T17:00Z", "time_tbd": False, "season_type": 2, "week": 14,
     "note": "MAC Championship", "away": _side("Toledo", "10-2"), "home": _side("Buffalo", "9-3"), "neutral": True,
     "venue": "Ford Field", "city": "Detroit, MI", "tv": ["ESPN"], "fav": "away", "line": -7.5, "total": 49.5,
     "line_by": "DraftKings", "state": "pre", "final": False},
    {"id": "1002", "start": "2026-12-05T21:00Z", "time_tbd": False, "season_type": 2, "week": 14,
     "note": "SEC Championship", "away": _side("Texas", "10-2", 3), "home": _side("Georgia", "11-1", 1),
     "neutral": True, "venue": "Mercedes-Benz Stadium", "city": "Atlanta, GA", "tv": ["ABC"], "fav": "home",
     "line": -8.5, "total": 43.5, "line_by": "DraftKings", "state": "pre", "final": False},
    {"id": "1003", "start": "2026-11-20T21:00Z", "time_tbd": False, "season_type": 2, "week": 12,
     "note": "Old Game", "away": _side("Iowa", "8-4"), "home": _side("Ohio State", "12-0"), "neutral": False,
     "state": "post", "final": True},
    {"id": "1004", "start": "2026-12-26T21:00Z", "time_tbd": False, "season_type": 3, "week": 1,
     "note": "Some Bowl", "away": _side("TBD", ""), "home": _side("TBD", ""), "state": "pre", "final": False},
]}

SHEETS = {
    "Toledo": {"record": "10-2", "conf_record": "7-1", "ranks": {}, "ats_profile": {"overall": [6, 5, 1]},
               "results": [{"date": "2026-09-06", "opp": "Michigan State", "home": False, "neutral": False, "pts": 20, "opp_pts": 30},
                           {"date": "2026-10-10", "opp": "Buffalo", "home": True, "neutral": False, "pts": 8, "opp_pts": 23},
                           {"date": "2026-11-28", "opp": "Ohio", "home": False, "neutral": False, "pts": 34, "opp_pts": 31}]},
    "Buffalo": {"record": "9-3", "conf_record": "7-1", "ranks": {}, "ats_profile": {"overall": [8, 4, 0]},
                "results": [{"date": "2026-10-10", "opp": "Toledo", "home": False, "neutral": False, "pts": 23, "opp_pts": 8}]},
    "Texas": {"record": "10-2", "conf_record": "7-2", "ranks": {"CFP": 3}, "results": []},
    "Georgia": {"record": "11-1", "conf_record": "8-1", "ranks": {"CFP": 1, "AP": 1}, "results": []},
}

TEAMS = ["Alpha", "Bravo", "Charlie Team", "Delta", "Echo", "Foxtrot"]


def ctx(**over):
    c = {
        "season": 2026, "current_week": 14, "you": {"team_id": 5, "team_name": "Echo"},
        "standings_ytd": [{"team": "Alpha", "w": 37, "l": 19, "rank": 1}, {"team": "Bravo", "w": 33, "l": 23, "rank": 2},
                          {"team": "Charlie Team", "w": 32, "l": 24, "rank": 3}, {"team": "Delta", "w": 32, "l": 24, "rank": 3},
                          {"team": "Echo", "w": 31, "l": 25, "rank": 5}, {"team": "Foxtrot", "w": 25, "l": 31, "rank": 6}],
        "games_this_week": [{"id": 1002, "start": "2026-12-05T15:00:00", "away": "Texas", "home": "Georgia", "line": -9.5,
                             "status": "", "winner": None, "tiebreaker": False}],
        "tiebreaker_games": [{"id": 1001, "start": "2026-12-05T11:00:00", "away": "Toledo", "home": "Buffalo", "line": 7.5,
                              "status": "", "winner": None, "tiebreaker": True},
                             {"id": 1005, "start": "2026-12-04T17:00:00", "away": "Jacksonville State", "home": "Liberty",
                              "line": -13.5, "status": "", "winner": None, "tiebreaker": True}],
        "tiebreaker_picks": {"Echo": [{"game_id": 1001, "pick": "Toledo"}],
                             "Bravo": [{"game_id": 1001, "pick": "Buffalo"}]},  # Bravo's must never show pre-kickoff
        "week_unlock": "2026-12-04T17:00:00",
        "revealed_picks_this_week": {},
    }
    c.update(over)
    return c


class Env:
    """Patch the caches and the clock."""

    def __enter__(self):
        self.ps = [patch.object(TG, "_sheet", lambda t: SHEETS.get(t, {})),
                   patch.object(TG, "injury_bits", lambda t, n=2: ["Joe Example (Buffalo) questionable"] if t == "Buffalo" else []),
                   patch.object(TG, "weather_bit", lambda gid: "Weather: indoors (dome), no weather factor."),
                   patch.object(chat, "_now_ct_naive", lambda: NOW_NAIVE),
                   # feed_games' window clock (time.time() when no now is passed: router / data_lane calls). Unpinned,
                   # every router + sched test went red 36 h after the synthetic Sat 12-05 kickoffs (12-07)
                   patch.object(TG, "time", SimpleNamespace(time=lambda: NOW)),
                   patch("data_feed.load", lambda path=None: FEED)]
        for p in self.ps:
            p.start()
        return self

    def __exit__(self, *a):
        for p in self.ps:
            p.stop()


# --- the games ------------------------------------------------------------------------------------------------

def test_window_and_roles():
    with Env():
        gs = TG.games(ctx(), FEED, NOW)
    assert [g["conf"] for g in gs] == ["MAC", "SEC"], gs  # finals from weeks ago and TBD bowls stay out
    assert gs[0]["league"]["role"] == "tiebreaker" and gs[1]["league"]["role"] == "pool"


def test_games_drop_out_after_36_hours():
    later = TG._ts("2026-12-05T21:00Z") + 37 * 3600
    with Env():
        assert TG.games(ctx(), FEED, later) == []


def test_game_lines_full_picture():
    with Env():
        g = TG.games(ctx(), FEED, NOW)[0]
        txt = "\n".join(TG.game_lines(g))
    for want in ("MAC Championship", "Toledo vs Buffalo", "11 AM CT", "ESPN", "TIEBREAKER game", "never counts for points",
                 "League line Toledo -7.5", "Market now: the books are at 7.5 with Toledo favored, total 49.5", "Toledo (10-2, 7-1 MAC)",
                 "losses: L 20-30 at Michigan State, L 8-23 vs Buffalo", "last 3:", "6-5-1 against the spread",
                 "Rematch: Buffalo won 23-8 on Oct 10 (at Toledo)", "Joe Example (Buffalo) questionable", "indoors"):
        assert want in txt, (want, txt)


def test_pool_title_game_says_pool_and_cfp_rank():
    with Env():
        g = TG.games(ctx(), FEED, NOW)[1]
        txt = "\n".join(TG.game_lines(g))
    assert "one of our 4 pool games" in txt and "League line Georgia -9.5" in txt, txt
    assert "Georgia (11-1, 8-1 SEC, CFP No. 1)" in txt and "didn't meet in the regular season" in txt, txt


def test_bundle_lines_compact():
    with Env():
        L = TG.bundle_lines(ctx(), FEED, NOW)
    assert L[0].startswith("CONFERENCE TITLE GAMES THIS WEEK")
    assert any(l.startswith("  pool game, SEC:") and "Georgia -9.5" in l for l in L), L
    assert any(l.startswith("  tiebreaker game, MAC:") for l in L), L


def test_no_feed_no_facts():
    with Env(), patch("data_feed.load", lambda path=None: None):
        assert TG.games(ctx(), None, NOW) == [] and TG.note(ctx(), "who wins the MAC title game", None, NOW) == ""


# --- locks + privacy --------------------------------------------------------------------------------------------

def test_lock_lines_per_game_and_own_status_only():
    with Env():
        L = TG.lock_lines(ctx(), NOW_NAIVE)
    txt = " ".join(L)
    assert "Jacksonville State-Liberty locks Fri 5:00 PM CT" in txt and "Toledo-Buffalo locks Sat 11:00 AM CT" in txt, txt
    assert "Pool picks all lock at the week's first kickoff of any game, tiebreakers included: Fri 5:00 PM CT" in txt, txt
    assert "tiebreaker picks in on 1 of 2; still open with no pick: Jacksonville State-Liberty" in txt, txt
    assert "Buffalo" not in TG.visible_tb_picks(ctx(), NOW_NAIVE).get("Bravo", {}).values()


def test_other_members_tb_picks_only_after_kickoff():
    with Env():
        assert "Bravo" not in TG.visible_tb_picks(ctx(), NOW_NAIVE)
        after = dt.datetime(2026, 12, 5, 11, 30)
        assert TG.visible_tb_picks(ctx(), after)["Bravo"] == {1001: "Buffalo"}


def test_teamless_group_read_has_no_own_status():
    with Env():
        L = TG.lock_lines(ctx(you={"team_id": None, "team_name": "(you)"}), NOW_NAIVE)
    assert not any("person texting" in l for l in L), L


# --- the cut --------------------------------------------------------------------------------------------------

def test_cut_answer_uses_real_standings():
    with Env():
        a = TG.answer("tb_cut", ctx(), "what happens if two of us tie for 4th", FEED, NOW)
    assert a.startswith("A tie for 4th goes to conference title game wins first"), a
    assert "2 tiebreaker picks" in a and "Army-Navy" in a and "coin flip" in a, a
    assert "Cut's 32 right now (Charlie Team, Delta)" in a and len(a) <= 400, a
    assert "Foxtrot" not in a  # 25 + 1 game left can't reach 32
    assert "Alpha" not in a    # 37 has clinched


def test_conf_wins_count_graded_games():
    c = ctx(tiebreaker_games=[{"id": 1001, "start": "2026-12-05T11:00:00", "away": "Toledo", "home": "Buffalo",
                               "line": 7.5, "status": "final", "winner": "Buffalo", "tiebreaker": True}],
            tiebreaker_picks={"Echo": [{"game_id": 1001, "pick": "Toledo"}], "Delta": [{"game_id": 1001, "pick": "Buffalo"}]})
    with Env():
        cw = TG.conf_wins(c, dt.datetime(2026, 12, 5, 15, 0))
    assert cw["Delta"] == 1 and cw["Echo"] == 0, cw


# --- routing + the prompt block ----------------------------------------------------------------------------------

def test_intents():
    assert TG.intent("what happens if two of us tie for 4th") == "tb_cut"
    assert TG.intent("when does my tiebreaker pick lock") == "tb_lock"
    assert TG.intent("what are the tiebreaker games this week") == "tb_list"
    assert TG.intent("what does the conference championship tiebreaker mean for me") == "tb_cut"
    assert TG.intent("how do tiebreakers work") is None          # the rules lane keeps it
    assert TG.intent("what's the army navy tiebreaker") is None   # other tiebreakers keep theirs
    assert TG.intent("who covers Texas Georgia") is None


def test_router_lanes():
    with Env():
        assert router.fact_intent("when does my tiebreaker pick lock")[0] == "tb_lock"
        assert router.fact_intent("what happens if two of us tie for 4th")[0] == "tb_cut"
        assert router.fact_intent("who do you like in the MAC championship") is None  # full brain + facts, not the slate
        a = router.fact_answer("tb_list", ctx(), "what are the tiebreaker games this week")
    assert "MAC Toledo -7.5 vs Buffalo Sat 11 AM" in a and len(a) <= 400, a


def test_race_lane_off_once_the_title_game_is_final():
    # 12-06: past the 36 h window a played title game fell back to the race lane (pre-game standings, 'this week'
    # games); its answer is empty by then, so the ask belongs to the full brain like any other post-race question
    played = {**FEED, "games": [dict(FEED["games"][0], start="2026-11-01T17:00Z", state="post", final=True)]}
    with Env(), patch("data_feed.load", lambda path=None: played):
        for q in ("mac championship", "who's leading the MAC", "Toledo is out for the MAC title game, right?"):
            assert router.classify(q).label() != "fact:conf_race", (q, router.classify(q).label())
        assert router.classify("who's leading the SEC").label() == "fact:conf_race"  # SEC game not in this feed
    with Env():  # not played yet: race asks keep the race lane
        assert router.classify("who's leading the MAC").label() == "fact:conf_race"


def test_lock_lane_short_and_own_status():
    with Env():
        a = TG.answer("tb_lock", ctx(), "when does my tiebreaker pick lock", FEED, NOW)
    assert "MAC Sat 11 AM" in a and "Jacksonville State-Liberty Fri 5 PM" in a and "Pool picks lock Fri 5 PM" in a, a
    assert "You've got 1 of 2 in; still need Jacksonville State-Liberty." in a and len(a) <= 400, a


def test_lock_lane_counts_tiebreaker_kickoff():
    with Env():
        a = router.lock_text(ctx(), "when do picks lock")
    assert "Fri 5:00 PM CT" in a and "Tiebreaker picks are the exception" in a, a


def test_note_named_game_only():
    with Env():
        n = TG.note(ctx(), "who wins the MAC title game", FEED, NOW)
    assert "MAC Championship" in n and "SEC Championship" not in n and len(n) <= TG.NOTE_CHARS, n
    with Env():
        assert TG.note(ctx(), "how's the weather in chicago", FEED, NOW) == ""


def test_note_tie_question_has_cut():
    with Env():
        n = TG.note(ctx(), "what happens if two of us tie for 4th", FEED, NOW)
    assert "TIE AT THE 4TH-PLACE CUT" in n and "Cut line right now: 32" in n, n


def test_sched_lane_adds_league_line_and_records():
    with Env():
        a = data_lane.sched_text(ctx(), "who plays in the SEC title game and what's the line")
    assert "League line Georgia -9.5 (one of our pool games; the books are at 8.5 with Georgia favored" in a, a
    assert "Texas 10-2 (7-2 in conference)" in a and "Georgia -8.5" not in a, a


def test_card_knows_the_title_game_itself():
    """The cards called Georgia-Texas Georgia's 'last regular-season game' with a resting-starters flag (12-03)."""
    import pick_brief
    s = {"title": "clinched", "conf": "SEC", "rem": 0}
    assert pick_brief.title_game({"Texas": dict(s), "Georgia": dict(s)})
    assert not pick_brief.title_game({"Texas": {**s, "rem": 1}, "Georgia": dict(s)})   # a final-week meeting
    assert not pick_brief.title_game({"Texas": dict(s), "Georgia": {**s, "conf": "Big 12"}})



# --- tiebreaker "slots" (flub rg-20261205-1) ---------------------------------------------------------------------

SLOTS_Q = "what are the odds of me going 5 for 5 so far on slots?"


def _slots_ctx():
    g = lambda i, a, h, start, w: {"id": i, "start": start, "away": a, "home": h, "line": -3.5,  # noqa: E731
                                   "status": "final" if w else "", "winner": w, "tiebreaker": True}
    return ctx(tiebreaker_games=[g(1005, "Jacksonville State", "Liberty", "2026-12-04T17:00:00", "Jacksonville State"),
                                 g(1006, "Louisiana Tech", "Georgia Southern", "2026-12-04T18:00:00", "Georgia Southern"),
                                 g(1007, "San Diego State", "Boise State", "2026-12-04T19:00:00", "San Diego State"),
                                 g(1008, "North Dakota State", "New Mexico", "2026-12-04T20:00:00", "North Dakota State"),
                                 g(1001, "Toledo", "Buffalo", "2026-12-05T11:00:00", None),
                                 g(1009, "North Texas", "UTSA", "2026-12-05T19:00:00", None)],
               tiebreaker_picks={"Echo": [{"game_id": i, "pick": p} for i, p in (
                                     (1005, "Jacksonville State"), (1006, "Georgia Southern"), (1007, "San Diego State"),
                                     (1008, "North Dakota State"), (1001, "Toledo"))],
                                 "Delta": [{"game_id": 1005, "pick": "Liberty"}, {"game_id": 1006, "pick": "Georgia Southern"},
                                           {"game_id": 1007, "pick": "Boise State"}, {"game_id": 1008, "pick": "New Mexico"},
                                           {"game_id": 1001, "pick": "Buffalo"}]})


def test_slots_intents():
    for q in (SLOTS_Q, "odds I go 6 for 6 on slots", "how am I doing on slots", "am I perfect on slots so far",
              "how am I doing on my tiebreaker slots", "tb slots record?"):
        assert TG.intent(q) == "tb_slots", q
        assert router.classify(q).label() == "fact:tb_slots", (q, router.classify(q).label())
    for q in ("what are the slots", "is the slots jackpot about to hit", "how many slots pulls have I done",
              "whats my slots record in the pit", "how many chips did I win on slots", "slot machine odds",
              "whats the jackpot thing"):
        assert TG.intent(q) != "tb_slots", q
    assert router.classify("what are the slots").label() == "fact:rules2"   # the how-it-works ask keeps the rules


def test_slots_answer_record_left_and_odds():
    with Env():
        a = TG.answer("tb_slots", _slots_ctx(), SLOTS_Q, FEED, dt.datetime(2026, 12, 5, 9, 6).replace(tzinfo=CT).timestamp())
    assert "you're 4 for 4 so far" in a and "2 left today" in a and "MAC 11 AM" in a, a
    assert "5 for 5 is 1 in 2 (50%)" in a and "6 for 6 is 1 in 4 (25%)" in a and "coin flip" in a, a
    assert "Toledo" not in a and "Buffalo" not in a, a   # his MAC pick hasn't kicked off: never shown
    assert len(a) <= 480, len(a)


def test_slots_answer_other_member_and_broken_sweep():
    with Env():
        a = TG.answer("tb_slots", _slots_ctx(), "odds Delta sweeps the tiebreaker slots", FEED,
                      dt.datetime(2026, 12, 5, 9, 6).replace(tzinfo=CT).timestamp())
    assert "Delta's 1 for 4 so far" in a and "Clean sweep's gone; best case is 3 for 6" in a, a
    assert "Buffalo" not in a, a


def test_slots_answer_teamless_or_no_games():
    with Env():
        assert TG.answer("tb_slots", ctx(you={"team_id": None, "team_name": "(you)"}, tiebreaker_games=_slots_ctx()[
            "tiebreaker_games"]), SLOTS_Q, FEED, NOW) is None
        assert TG.answer("tb_slots", ctx(tiebreaker_games=[]), SLOTS_Q, FEED, NOW) is None


def test_race_over_once_feed_rolls_to_bowls():
    """12-08 (flub row rg-20261201-2): the feed drops the week-15 title games when it rolls to bowls; every race is
    over then. A pending title game in the feed keeps the per-conference rule."""
    bowls = {"games": [{"season_type": 3, "note": "Rose Bowl", "final": False}]}
    assert TG.race_over("sun belt championship", bowls) and TG.race_over("who won the SEC", bowls)
    assert not TG.race_over("who's playing in the rose bowl", bowls)
    pending = {"games": bowls["games"] + [{"season_type": 2, "note": "Sun Belt Championship", "final": False}]}
    assert not TG.race_over("sun belt championship", pending)
    assert not TG.race_over("sun belt championship", {"games": []})


if __name__ == "__main__":
    fails = 0
    for name, fn in list(globals().items()):
        if name.startswith("test_") and callable(fn):
            try:
                fn()
                print(f"ok   {name}")
            except Exception as e:  # noqa: BLE001
                fails += 1
                print(f"FAIL {name}: {e!r}"[:1500])
    print("ALL PASS" if not fails else f"{fails} FAILED")
    sys.exit(1 if fails else 0)
