"""
Data desk (data_feed.py + data_lane.py): ESPN schedule/results/lines for this week, next week and the postseason,
national leaders from the CFBD cache, and the code lanes that answer from them. Parsing, caching, cadence,
fallback when ESPN is down, stale as-of wording, routing (no steals from member lanes) and the answers to the
questions Picky got wrong before (2026-11-30 probes).

Run:  ./.venv/bin/python3 -I test_data_feed.py
"""

from __future__ import annotations

import copy
import json
import sys
import tempfile
import time
from pathlib import Path
from unittest.mock import patch

sys.path.insert(0, ".")
import data_feed as DF  # noqa: E402
import data_lane as DL  # noqa: E402
import router  # noqa: E402

FIX = json.loads((Path(__file__).resolve().parent / "eval" / "fixtures" / "data_feed" / "espn_scoreboards.json").read_text())
NOW = 1796050000.0  # Mon 2026-11-30 ~10:06 AM CT
TMP = Path(tempfile.mkdtemp(prefix="picky-data-feed-"))


class FakeResp:
    def __init__(self, d, status=200):
        self.d, self.status_code = d, status

    def raise_for_status(self):
        if self.status_code >= 400:
            raise RuntimeError(f"HTTP {self.status_code}")

    def json(self):
        return copy.deepcopy(self.d)


class FakeClient:
    def __init__(self, fail=False):
        self.calls, self.fail = [], fail

    def get(self, url, params=None, timeout=None):
        self.calls.append(dict(params or {}))
        if self.fail:
            raise ConnectionError("ESPN down")
        p = params or {}
        if p.get("seasontype") == "3":
            return FakeResp(FIX["post"])
        if p.get("week"):
            return FakeResp(FIX["next"])
        return FakeResp(FIX["current"])


def games():
    return DF.fetch_games(FakeClient(), idx=None)


def by_id(gs, i):
    return next(g for g in gs if g["id"] == i)


def feed(path=None, client=None, now=NOW):
    path = path or TMP / f"feed-{time.time_ns()}.json"
    with patch.object(DF, "compute_leaders", lambda idx=None: (LEADERS, "2026-11-30T12:15:59+00:00")):
        DF.refresh(client=client or FakeClient(), path=path, now=now, force=True, idx={})
    return path


LEADERS = {"rushing_yds": [["Aiden Flora", "Iowa State", "RB", 1714], ["Jackson Gutierrez", "Navy", "QB", 1569],
                           ["Nate Sheppard", "Duke", "RB", 1508]],
           "passing_td": [["Caden Veltkamp", "Florida Atlantic", "QB", 34], ["Darian Mensah", "Miami", "QB", 34],
                          ["Drew Mestemaker", "Oklahoma State", "QB", 34], ["Someone Else", "Utah", "QB", 30]],
           "passing_yds": [["Drew Mestemaker", "Oklahoma State", "QB", 3926]],
           "receiving_yds": [["Jeremiah Smith", "Ohio State", "WR", 1572]],
           "sacks": [["Myles Bradley", "Bowling Green", "DE", 17], ["Andrew Zock", "Toledo", "DE", 13]]}


# --- parsing ------------------------------------------------------------------------------------------------

def test_parse_conference_title_game():
    g = by_id(games(), "401869545")
    assert g["note"] == "SEC Championship" and g["neutral"] is True, g
    assert (g["away"]["name"], g["home"]["name"]) == ("Texas", "Georgia"), g
    assert g["fav"] == "home" and g["line"] == -9.5 and g["total"] == 44.5, g
    assert g["tv"] == ["ABC"] and g["venue"] == "Mercedes-Benz Stadium" and g["city"] == "Atlanta, GA", g
    assert g["state"] == "pre" and not g["final"] and g["season_type"] == 2, g
    assert g["home"]["record"] and g["away"]["rank"] == 3, g


def test_parse_away_favorite_and_tbd_postseason():
    gs = games()
    b10 = by_id(gs, "401869534")
    assert b10["fav"] == "away" and b10["away"]["name"] == "Indiana" and b10["line"] == -13.5, b10
    rose = next(g for g in gs if "Rose Bowl" in g["note"])
    assert DF.is_tbd(rose) and rose["time_tbd"] and rose["season_type"] == 3, rose
    assert DF.kickoff_text(rose) == "Fri Jan 1, time TBD", DF.kickoff_text(rose)  # not 'Thu Dec 31' (midnight ET)
    assert DL._short_note(rose["note"]) == "Rose Bowl (CFP quarterfinal)", DL._short_note(rose["note"])
    assert DL._short_note("Edward Jones Big 12 Championship") == "Big 12 Championship"


def test_parse_final_and_bad_events():
    g = by_id(games(), "900000001")
    assert g["final"] and g["home"]["score"] == 31 and g["away"]["score"] == 17, g
    assert DL.game_text(g).startswith("Buffalo beat Toledo 31-17"), DL.game_text(g)
    assert DF.parse_event({}) is None and DF.parse_event({"competitions": [{"competitors": []}]}) is None


def test_fetch_three_calls_dedup_sorted():
    c = FakeClient()
    gs = DF.fetch_games(c, idx=None)
    assert len(c.calls) == 3 and c.calls[1].get("week") == "15" and c.calls[2].get("seasontype") == "3", c.calls
    assert len({g["id"] for g in gs}) == len(gs) and [g["start"] for g in gs] == sorted(g["start"] for g in gs)
    assert any(g["home"]["name"] == "Army" for g in gs), "next week's Army-Navy game"


# --- cache, cadence, fallback -------------------------------------------------------------------------------

def test_refresh_writes_cache_with_as_of():
    p = feed()
    d = DF.load(p)
    assert d and d["v"] == DF.VERSION and d["fetched_ts"] == NOW and len(d["games"]) == 12, (d or {}).get("games")
    assert d["leaders"]["rushing_yds"][0][0] == "Aiden Flora" and not d["errors"], d["errors"]
    assert DF.as_of_text(d, NOW + 60).startswith("as of Mon "), DF.as_of_text(d, NOW + 60)


def test_failed_fetch_keeps_last_good_and_says_stale():
    p = feed()
    later = NOW + 8 * 3600
    with patch.object(DF, "compute_leaders", lambda idx=None: ({}, None)):
        d = DF.refresh(client=FakeClient(fail=True), path=p, now=later, idx={})
    assert len(d["games"]) == 12 and d["fetched_ts"] == NOW, "last good games kept"
    assert d["errors"] and "ESPN fetch failed" in d["errors"][0], d["errors"]
    assert d["leaders"], "last good leaders kept when the CFBD cache is unreadable"
    assert "may be out of date" in DF.as_of_text(d, later), DF.as_of_text(d, later)


def test_not_due_means_no_fetch():
    p = feed()
    c = FakeClient()
    with patch.object(DF, "compute_leaders", lambda idx=None: (LEADERS, None)):
        DF.refresh(client=c, path=p, now=NOW + 120, idx={})
    assert c.calls == [], "fetched again 2 minutes later on a quiet Monday"


def test_interval_by_game_state():
    d = DF.load(feed())
    assert DF.interval(d, NOW) == 3600  # Monday: nothing today
    sec = by_id(d["games"], "401869545")
    ko = DF._ts(sec["start"])
    assert DF.interval(d, ko - 2 * 3600) == 300  # kicks off within 3 h
    assert DF.interval(d, ko - 6 * 3600) == 900  # same day, later
    live = copy.deepcopy(d)
    by_id(live["games"], "401869545")["state"] = "in"
    assert DF.interval(live, NOW) == 300


def test_load_rejects_missing_corrupt_or_old():
    assert DF.load(TMP / "nope.json") is None
    bad = TMP / "bad.json"
    bad.write_text("{not json")
    assert DF.load(bad) is None
    old = TMP / "old.json"
    old.write_text(json.dumps({"v": 0, "games": []}))
    assert DF.load(old) is None


def test_compute_leaders_fbs_only_sorted():
    idx = {"teams": {"iowa state": {"name": "Iowa State", "sp": {"rank": 30}}, "navy": {"name": "Navy", "sp": {"rank": 50}},
                     "montana state": {"name": "Montana State"}},  # FCS: no SP+
           "players": [{"name": "A", "team": "Navy", "pos": "QB", "stats": {"rushing": {"YDS": 1569.0, "TD": 23.0}}},
                       {"name": "B", "team": "Iowa State", "pos": "RB", "stats": {"rushing": {"YDS": 1714.0}}},
                       {"name": "C", "team": "Montana State", "pos": "RB", "stats": {"rushing": {"YDS": 2100.0}}}],
           "fetched": {"player_stats": 1796040941.9}}
    lead, as_of = DF.compute_leaders(idx)
    assert [r[0] for r in lead["rushing_yds"]] == ["B", "A"], lead["rushing_yds"]
    assert lead["rushing_yds"][0][3] == 1714 and isinstance(lead["rushing_yds"][0][3], int)
    assert as_of.startswith("2026-11-30"), as_of


# --- routing ------------------------------------------------------------------------------------------------

TEAMS = ("Ohio State", "Notre Dame", "Alabama", "Indiana", "Iowa", "Utah", "Texas", "Georgia", "Houston", "Baylor",
         "Oregon State", "Michigan", "UCLA", "Northwestern")


def fake_teams(t):
    return [x for x in TEAMS if x.lower() in t.lower()]


ROUTES = [  # the 2026-11-30 probes + real asks that went wrong, and member asks that must keep their lanes
    ("what's the spread for the Big Ten championship game?", "sched"),
    ("when is the ACC championship game and who's playing?", "sched"),
    ("what channel is the SEC championship on?", "sched"),
    ("what are the lines for the conference championship games?", "sched"),
    ("when does the college football playoff start and who plays in the first round?", "sched"),
    ("when is the national championship game?", "sched"),
    ("what time is the rose bowl?", "sched"),
    ("when do the bowl games start?", "sched"),
    ("when is Army Navy?", "sched"),
    ("what bowl is Iowa going to?", "sched"),
    ("when does Ohio State play next?", "sched"),
    ("who leads the country in rushing yards?", "leaders"),
    ("who has the most passing touchdowns in the country?", "leaders"),
    ("who leads the nation in sacks?", "leaders"),
    ("what's Ohio State's record?", "team_season"),
    ("how did Notre Dame do this weekend?", "team_season"),
    ("did Alabama win?", "team_season"),
    ("where is Indiana ranked in the latest CFP rankings?", "team_season"),
    ("is Utah undefeated?", "team_season"),
    ("what are the latest CFP rankings?", "team_season"),
    ("any key injuries for the conference title games this weekend?", "injury_slate"),
    ("Picky give me last minute injury news", "injury_slate"),
    # not ours
    ("how did my Oregon State pick do?", None),
    ("what's my record?", None),
    ("What's Ackbar's record this season?", None),
    ("Who's Houston's QB vs Baylor, and how did the backup look?", None),
    ("who covers in the SEC championship?", None),
    ("what's the Big 12 title game picture", None),
    ("who wins the super bowl this year", None),
    ("Where do this week's pool teams sit in the CFP rankings, and what does the top four get?", None),
    ("any injuries that matter for Houston vs Baylor?", None),
    ("best cereal?", None),
    # 'who plays faster' compares the two teams (unit lane), it isn't 'who plays in it' (12-06: Army-Navy went to sched)
    ("Navy-Army: is this a shootout? Who plays faster?", None),
    ("who plays better defense in army navy", None),
    ("Who plays in Army-Navy?", "sched"),
]


def test_intent_table():
    bad = []
    with patch.object(DL, "_teams", fake_teams), patch.object(DL, "_member_named", lambda t: "ackbar" in t.lower()):
        for q, want in ROUTES:
            got = DL.intent(q)
            if got != want:
                bad.append((q, got, want))
    assert not bad, bad


def test_router_sends_data_asks_to_the_lane():
    with patch.object(DL, "_teams", fake_teams):
        for q, want in ROUTES:
            if want:
                r = router.classify(q)
                assert r.lane == "fact" and r.kind == want, (q, r.label(), r.why)


# --- answers ------------------------------------------------------------------------------------------------

def _answer(kind, q, ctx=None, sheet=None, statuses=None, polls_d=None):
    p = feed()
    sheet = sheet or {}
    with patch.object(DF, "PATH", p), patch.object(DF, "_mem", None), patch.object(DL, "_teams", fake_teams), \
            patch.object(DL.factstore, "team", lambda n: sheet.get(n)), \
            patch.object(DL.factstore, "player_status", lambda team=None, **k: (statuses or {}).get(team, [])), \
            patch("polls.load", lambda path=None: polls_d or POLLS), patch("time.time", lambda: NOW + 60):
        return DL.answer(kind, ctx or {}, q)


POLLS = {"CFP": {"date": "2026-11-24", "ranks": [{"rank": 1, "team": "Georgia", "record": "10-1"},
                                                 {"rank": 14, "team": "Indiana", "record": "9-2"}]},
         "AP": {"date": "2026-11-29", "ranks": [{"rank": 1, "team": "Georgia", "record": "11-1"},
                                                {"rank": 10, "team": "Indiana", "record": "10-2"}]}}
SHEETS = {"Ohio State": {"record": "8-4", "conf_record": "6-3", "conference": "Big Ten",
                         "results": [{"date": "2026-11-28", "opp": "Michigan", "pts": 45, "opp_pts": 0}]},
          "Alabama": {"record": "9-3", "conf_record": "6-3", "conference": "SEC",
                      "results": [{"date": "2026-11-29", "opp": "Auburn", "pts": 23, "opp_pts": 30}]},
          "Notre Dame": {"record": "11-1", "conf_record": "0-0", "conference": "FBS Independents",
                         "results": [{"date": "2026-11-28", "opp": "Syracuse", "pts": 52, "opp_pts": 17}]},
          "Indiana": {"record": "10-2", "conf_record": "7-2", "conference": "Big Ten", "results": []}}


def test_answer_title_game_with_line_and_as_of():
    a = _answer("sched", "what's the spread for the Big Ten championship game?")
    assert "Indiana" in a and "UCLA" in a and "Indiana -13.5" in a and "Sat Dec 5" in a, a
    assert "(ESPN, as of Mon" in a, a


def test_answer_cfp_first_round_tbd():
    a = _answer("sched", "when does the college football playoff start and who plays in the first round?")
    assert "Fri Dec 18 to Sat Dec 19" in a and "4 games" in a and "aren't set" in a, a


def test_answer_bowl_for_team_before_matchups():
    a = _answer("sched", "what bowl is Iowa going to?")
    assert "aren't out yet" in a, a


def test_answer_unknown_bowl_is_honest():
    a = _answer("sched", "what time is the Toilet Paper Bowl?")
    assert a and ("don't see" in a or "aren't" in a), a


def test_answer_leaders_and_ties():
    a = _answer("leaders", "who leads the country in rushing yards?")
    assert a.startswith("Aiden Flora (Iowa State) leads the country in rushing yards with 1,714"), a
    assert "CFBD" in a and "Nov 30" in a, a
    t = _answer("leaders", "who has the most passing touchdowns in the country?")
    assert t.startswith("Tied for the national lead in passing TDs at 34") and "Someone Else" not in t, t


def test_answer_team_record_not_the_askers():
    a = _answer("team_season", "what's Ohio State's record?", sheet=SHEETS)
    assert a.startswith("Ohio State is 8-4 (6-3 Big Ten)") and "beat Michigan 45-0" in a, a
    assert "37-19" not in a and "You're" not in a, a


def test_answer_result_first_and_independent():
    a = _answer("team_season", "did Alabama win?", sheet=SHEETS)
    assert a.startswith("Last game: Alabama lost to Auburn 30-23"), a
    n = _answer("team_season", "how did Notre Dame do this weekend?", sheet=SHEETS)
    assert n.startswith("Last game: Notre Dame beat Syracuse 52-17") and "0-0" not in n, n


def test_answer_rank_first():
    a = _answer("team_season", "where is Indiana ranked in the latest CFP rankings?", sheet=SHEETS)
    assert a.startswith("Indiana is No. 14 in the CFP (Nov 24), No. 10 in the AP (Nov 29)"), a
    assert "Big Ten Championship" in a, a  # its next game comes from the feed


def test_answer_poll_list():
    a = _answer("team_season", "what are the latest CFP rankings?")
    assert a.startswith("CFP rankings (Nov 24): 1. Georgia 10-1"), a


def test_injury_slate_no_invented_players():
    st = {"Utah": [{"player": "Wayshawn Parker", "team": "Utah", "status": "questionable", "age_days": 2}],
          "Texas": [{"player": "Is Done. Wake", "team": "Texas", "status": "out", "age_days": 1},  # headline junk
                    {"player": "Colin Simmons", "team": "Texas", "status": "questionable", "age_days": 1},
                    {"player": "Old News", "team": "Texas", "status": "out", "age_days": 30}],
          "Indiana": [{"player": "Ty Clark III", "team": "Indiana", "status": "season", "age_days": 7},
                      {"player": "Ty Clark", "team": "Indiana", "status": "season", "age_days": 7}]}
    with patch.object(DF, "_ts", lambda iso: NOW + 86400 if iso else None):  # every fixture game 'this week'
        a = _answer("injury_slate", "any key injuries for the conference title games this weekend?", statuses=st)
    assert a.startswith("No official injury report"), a
    assert "Colin Simmons (Texas) questionable" in a and "Is Done" not in a and "Old News" not in a, a
    assert a.count("Ty Clark") == 1 and "out for the season" in a, a


def test_no_cache_falls_back_to_full_brain():
    with patch.object(DF, "PATH", TMP / "missing.json"), patch.object(DF, "_mem", None):
        assert DL.answer("sched", {}, "when is the SEC championship?") is None
        assert DL.answer("leaders", {}, "who leads the country in rushing yards?") is None


if __name__ == "__main__":
    fails = 0
    for name, fn in list(globals().items()):
        if name.startswith("test_") and callable(fn):
            try:
                fn()
                print(f"ok   {name}")
            except Exception as e:  # noqa: BLE001
                fails += 1
                print(f"FAIL {name}: {e!r}"[:1200])
    print("ALL PASS" if not fails else f"{fails} FAILED")
    sys.exit(1 if fails else 0)
