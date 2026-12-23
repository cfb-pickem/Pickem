"""
Deterministic tests for Picky's independents bit (Charlie, 2026-11-30): independents are the best "conference",
every team in a conference is a sucker who should go independent; helpful first, the bit rationed, facts only
from independents.card() (CFBD cache + checked history).

Run:  ./.venv/bin/python3 -I test_independents.py
"""

from __future__ import annotations

import json
import os
import re
import sqlite3
import sys
import tempfile
from pathlib import Path

_TMP = Path(tempfile.mkdtemp(prefix="indy-test-"))
os.environ["PICKY_BITS_STATE"] = str(_TMP / "bits.json")  # never spend the live budget
sys.path.insert(0, ".")
import chat  # noqa: E402
import independents  # noqa: E402
import rare_bits  # noqa: E402

LIVE_DB = independents.DB
CTX = {"season": 2026, "current_week": 14, "mode": "leaderboard", "jackpot": {},
       "you": {"team_name": "Clam", "team_id": 9}, "leader": {"team_name": "Chuck P", "team_id": 6},
       "standings_ytd": [{"rank": 1, "team": "Chuck P", "w": 27, "l": 18},
                         {"rank": 2, "team": "DaddyFreeman", "w": 26, "l": 19},
                         {"rank": 3, "team": "Clam", "w": 23, "l": 22}],
       "games_this_week": [{"id": 1, "away": "Wake Forest", "home": "SMU", "line": 1.5,
                            "status": "scheduled", "winner": None}]}

DIRECT = ["What's the best conference in college football?", "Should Texas leave the SEC?",
          "Picky, which conference is the best?", "Realignment is ruining the sport.",
          "Are the independents any good?", "Should Oregon go independent?",
          "Why isn't Notre Dame in a conference?", "Is the SEC the toughest conference?"]
PLAIN = ["Who's in first place?", "What's my record?", "Who should I take this week?", "How'd I do last week?",
         "standings?", "Who covered Wake Forest SMU?", "What's the jackpot at?",
         "What's the tiebreaker after conference championship wins?", "Who's the best in the league?",
         "What's my conference record?"]
MENTION = ["Who wins the Big Ten title game?", "SEC is so overrated lol", "Who should I take in the ACC championship game?"]


def _reset_budget():
    rare_bits.STATE.unlink(missing_ok=True)


def _fake_db(path: Path, records, games, coaches, lines=()):
    con = sqlite3.connect(path)
    con.execute("create table datasets (name TEXT PRIMARY KEY, year INTEGER, fetched_at REAL, json TEXT)")
    for n, v in (("records", records), ("games", games), ("coaches", coaches), ("lines", list(lines))):
        con.execute("insert into datasets values (?, 2026, 0, ?)", (n, json.dumps(v)))
    con.commit()
    con.close()


def _rec(team, conf, w, l, cls="fbs"):
    return {"year": 2026, "team": team, "classification": cls, "conference": conf,
            "total": {"games": w + l, "wins": w, "losses": l, "ties": 0}}


def _game(date, away, ap, home, hp, neutral=False):
    return {"startDate": date, "completed": True, "neutralSite": neutral, "awayTeam": away, "awayPoints": ap,
            "homeTeam": home, "homePoints": hp}


def test_card_from_fixture_data_only():
    """The list, records, results, best wins and coach all come from the data; nothing else appears."""
    db = _TMP / "cfbd.sqlite"
    _fake_db(db,
             [_rec("Alpha Tech", "FBS Independents", 2, 1), _rec("Beta State", "Big Ten", 9, 3),
              _rec("Gamma U", "SEC", 4, 8), _rec("Delta A&M", "FBS Independents", 0, 3),
              _rec("Omega FCS", "FBS Independents", 5, 0, cls="fcs")],
             [_game("2026-09-05", "Beta State", 10, "Alpha Tech", 31),
              _game("2026-09-12", "Alpha Tech", 14, "Gamma U", 20),
              _game("2026-09-19", "Gamma U", 3, "Alpha Tech", 17, neutral=True)],
             [{"firstName": "Pat", "lastName": "Coachman",
               "seasons": [{"school": "Alpha Tech", "year": 2026}, {"school": "Gamma U", "year": 2024}]}])
    old_db, old_polls = independents.DB, independents.POLLS
    independents.DB, independents.POLLS = db, _TMP / "no-polls.json"
    independents._memo.update(key=None, data=None)
    try:
        cur = independents.current()
        assert [t["team"] for t in cur] == ["Alpha Tech", "Delta A&M"], cur  # FBS + conference label only
        a = cur[0]
        assert (a["w"], a["l"]) == (2, 1) and a["coach"] == "Pat Coachman" and a["rank"] == ""
        assert a["results"] == ["W 31-10 vs Beta State", "L 14-20 at Gamma U", "W 17-3 vs Gamma U"], a["results"]
        assert a["best_wins"] == ["Beta State (9-3) 31-10"], a["best_wins"]  # a losing opponent isn't a best win
        c = independents.card(["Alpha Tech"], results=True)
        assert "This season's FBS independents: Alpha Tech, Delta A&M." in c
        assert "Alpha Tech results: W 31-10 vs Beta State, L 14-20 at Gamma U, W 17-3 vs Gamma U." in c
        assert "Omega FCS" not in c and "Notre Dame" not in c and "UConn" not in c, c
        assert "results:" not in independents.card(["Alpha Tech"])  # results only when asked
        independents.DB = _TMP / "missing.sqlite"
        independents._memo.update(key=None, data=None)
        assert "not in my data right now" in independents.card()
    finally:
        independents.DB, independents.POLLS = old_db, old_polls
        independents._memo.update(key=None, data=None)


def _line(gid, date, away, ap, home, hp, kind="regular"):
    """A CFBD /lines row: every game with a market, bowls included, with its score once it's final."""
    return {"id": gid, "seasonType": kind, "startDate": date, "homeTeam": home, "homeScore": hp,
            "awayTeam": away, "awayScore": ap}


def test_bowl_games_are_in_the_results():
    """UConn's real 2026 rows as CFBD had them on 12-20 (test_live_list went red then): /records counted the Boca Raton
    Bowl win (8-5), but "games" is the regular season only and up to 6 days old, so the card said 8-5 and listed
    12 games with no bowl. "lines" comes in the same pull as the records and has the bowls."""
    uconn = [("2026-09-05", "Lafayette", 7, "UConn", 56), ("2026-09-12", "Maryland", 38, "UConn", 14),
             ("2026-09-19", "UConn", 48, "Southern Miss", 20), ("2026-09-26", "UConn", 21, "Miami (OH)", 24),
             ("2026-10-03", "Syracuse", 42, "UConn", 41), ("2026-10-10", "UConn", 34, "Temple", 20),
             ("2026-10-23", "Massachusetts", 16, "UConn", 35), ("2026-10-31", "UConn", 26, "Air Force", 35),
             ("2026-11-07", "North Carolina", 38, "UConn", 21), ("2026-11-14", "James Madison", 22, "UConn", 46),
             ("2026-11-21", "Old Dominion", 21, "UConn", 29), ("2026-11-28", "UConn", 17, "Wyoming", 10)]
    games = [{**_game(*g), "id": i} for i, g in enumerate(uconn)]
    # one game the 6-day-old schedule still has as unplayed: its score comes from the lines too, and only once
    games[-1].update(completed=False, homePoints=None, awayPoints=None)
    lines = [_line(i, *g) for i, g in enumerate(uconn)]
    lines += [_line(100, "2026-12-18", "UConn", 42, "Florida Atlantic", 17, "postseason"),
              _line(101, "2026-12-30", "UConn", None, "Nobody Yet", None, "postseason")]
    db = _TMP / "bowl.sqlite"
    _fake_db(db, [_rec("UConn", "FBS Independents", 8, 5), _rec("Florida Atlantic", "American Athletic", 8, 5)],
             games, [], lines)
    old_db, old_polls = independents.DB, independents.POLLS
    independents.DB, independents.POLLS = db, _TMP / "no-polls.json"
    independents._memo.update(key=None, data=None)
    try:
        t = independents.current()[0]
        assert len(t["results"]) == t["w"] + t["l"] == 13, t  # every decided game, no extras
        assert sum(r.startswith("W ") for r in t["results"]) == t["w"], t
        assert t["results"][-2:] == ["W 17-10 at Wyoming", "W 42-17 vs Florida Atlantic"], t  # by date; a bowl is "vs"
        assert t["best_wins"] == ["Florida Atlantic (8-5) 42-17"], t
    finally:
        independents.DB, independents.POLLS = old_db, old_polls
        independents._memo.update(key=None, data=None)


def test_live_list_matches_cfbd():
    """The hard-coded INDEPENDENTS tuple (regexes, homer rider) must match this season's CFBD data."""
    if not LIVE_DB.exists():
        print("    (no CFBD cache here: skipped)")
        return
    cur = independents.current()
    assert {t["team"] for t in cur} == set(chat.INDEPENDENTS), cur
    con = sqlite3.connect(LIVE_DB)
    data = {n: json.loads(j) for n, j in con.execute(
        "select name, json from datasets where name in ('records', 'games', 'lines')")}
    recs = {r["team"]: r for r in data["records"]}
    for t in cur:
        tot = recs[t["team"]]["total"]
        assert (t["w"], t["l"]) == (tot["wins"], tot["losses"]), t
        # every decided game in the cache, bowls included, no extras. (Results == wins + losses is checked on the pinned
        # season above: here it would compare two CFBD endpoints that can update hours apart after a game.)
        played = {g["id"] for g in data["games"] if g["completed"] and t["team"] in (g["homeTeam"], g["awayTeam"])} \
            | {g["id"] for g in data["lines"] if g["homeScore"] is not None and t["team"] in (g["homeTeam"], g["awayTeam"])}
        assert len(t["results"]) == len(played), t


def test_history_facts_are_the_checked_ones():
    """History is static and was checked on 2026-11-30: any new number has to be checked and added here."""
    nums = sorted({n for lines in independents.HISTORY.values() for ln in lines for n in re.findall(r"\d+", ln)})
    assert nums == sorted({"1887", "2012", "2020", "34", "10", "1991", "2023", "2029", "11", "7", "2024", "23",
                           "2025", "2004", "2013", "2019", "2021", "2010", "81", "44", "12"}), nums
    for want in ("NBC has carried every Notre Dame home game since 1991", "through the 2029 season",
                 "lost the ACC title game 34-10 to Clemson", "lost 34-23 to Ohio State",
                 "the first FBS team to cancel its 2020 season", "Jason Candle"):
        assert any(want in ln for lines in independents.HISTORY.values() for ln in lines), want


def test_playoff_path_from_rules():
    pp = independents.playoff_path()
    assert "Notre Dame gets a bid if it finishes in the top 12" in pp, pp
    assert "no automatic bid" in pp and "at-large" in pp


def test_direct_asks_get_bit_and_card():
    _reset_budget()
    for q in DIRECT:
        n = chat.opinion_note(q, CTX)
        assert chat.INDY_RIDER in n and "INDEPENDENTS CARD" in n, q
    rare_bits.spend("indy")  # a conference conversation is the answer: the budget doesn't gate it
    for q in DIRECT:
        assert chat.INDY_RIDER in chat.opinion_note(q, CTX), q
    _reset_budget()


def test_plain_asks_stay_straight():
    """Standings, picks, records and rules asks carry no bit, no card, no tag."""
    _reset_budget()
    for q in PLAIN:
        assert chat.indy_note(q, CTX) == "" and chat.indy_tag(q) == "", q
        assert chat.INDY_RIDER not in chat.opinion_note(q, CTX) and "INDEPENDENTS CARD" not in chat.opinion_note(q, CTX), q
        assert chat.INDY_TAG not in chat._user_turn(CTX, q), q
        assert chat.indy_facts(q) == "", q


def test_conference_mention_is_rationed():
    _reset_budget()
    for q in MENTION:
        assert chat.indy_tag(q) == chat.INDY_TAG and chat.indy_note(q, CTX) == "", q
        assert chat.INDY_TAG in chat._user_turn(CTX, q), q
    used = rare_bits.note_sent("Georgia by a field goal. Every SEC team is a sucker who should go independent.")
    assert "indy" in used and not rare_bits.available("indy")
    for q in MENTION:
        assert chat.indy_tag(q) == "", q  # spent: no bit for 2 hours
    assert rare_bits.available("indy", now=rare_bits.last_used("indy") + 2 * 3600 + 1)
    _reset_budget()


def test_named_independent_card_bit_rationed():
    _reset_budget()
    n = chat.opinion_note("What do you think of UConn?", CTX)
    assert chat.HOMER_RIDER in n and chat.INDY_RIDER in n and "INDEPENDENTS CARD" in n
    rare_bits.spend("indy")
    n = chat.opinion_note("What do you think of UConn?", CTX)
    assert chat.INDY_RIDER not in n and "INDEPENDENTS CARD" in n  # facts still ride, the bit waits
    _reset_budget()


def test_card_sized_to_question():
    _reset_budget()
    best = chat.indy_note("What's the best conference in college football?", CTX)
    assert "Recent conference-hoppers" not in best and "Playoff path" not in best
    assert len(best) < 1600, len(best)
    moves = chat.indy_note("Should Texas leave the SEC?", CTX)
    assert "Recent conference-hoppers" in moves and "Former independents" in moves and len(moves) < 2200
    if LIVE_DB.exists():
        rec = chat.indy_note("What's Notre Dame's record this season?", CTX)
        assert "Notre Dame results:" in rec and "NBC" not in rec, rec
        po = chat.indy_note("Does Notre Dame make the playoff?", CTX)
        assert "Playoff path" in po


def test_record_check_allows_card_only():
    """On an opinion-only ask a team W-L must come from the riders (the card); an invented one is dropped."""
    if not LIVE_DB.exists():
        return
    _reset_budget()
    nd = next(t for t in independents.current() if t["team"] == "Notre Dame")
    q = "What's the best conference in college football?"
    ok = chat.record_check(CTX, q)
    assert ok(f"Notre Dame is {nd['w']}-{nd['l']} and doesn't pay a commissioner a dime.")
    assert not ok(f"Notre Dame is {nd['w'] + 1}-{nd['l']} and doesn't pay a commissioner a dime.")


def test_realignment_ask_skips_committee_rider():
    """'Should Texas leave the SEC?' is the independents bit, not a committee rant (11-30 replay: the committee
    rider took over and the bit never showed); a real committee ask still gets it."""
    assert chat.COMMITTEE_RIDER not in chat.opinion_note("Should Texas leave the SEC?", CTX)
    assert chat.COMMITTEE_RIDER in chat.opinion_note("Is the committee biased toward the SEC?", CTX)
    assert "no rumors, job talk or predictions" in independents.card()


def test_understand_pass_gets_stance_and_card():
    """picky_brain writes the core answer before the drafts see the riders: it gets the stance and card lines."""
    import picky_brain
    n = picky_brain.brief_notes("Should Texas leave the SEC?")
    assert "YOUR STANCE" in n and "should go independent" in n
    u = chat.indy_brief("Who coaches UConn?")
    assert "YOUR STANCE" not in u and "no rumors, job talk or predictions" in u
    if LIVE_DB.exists():
        assert "coach Jason Candle" in u
    assert chat.indy_brief("Who's in first place?") == "" and chat.indy_brief("What's my record?") == ""


def test_rumor_guard_drops_invented_job_talk():
    """11-30 replay: 'Who coaches UConn?' kept adding invented job talk about Jason Candle; the send-point guard drops
    those sentences when the card rode and nothing outside it backs them, and keeps the real answer."""
    corpus = chat.indy_note("Who coaches UConn?") + "\n\nWho coaches UConn?"
    ok = chat.indy_rumor_check(corpus)
    for bad in ["Jason Candle is the head coach, though there are some rumors he might be looking for a new gig.",
                "He's navigating a 7-5 season and there's already talk about whether he might be out by next year.",
                "UConn might be looking for a new coach after this season.",
                "Marcus Freeman is on the hot seat."]:
        assert not ok(bad), bad
    for good in ["Jason Candle is the head coach for UConn.", "UConn is 7-5 under coach Jason Candle.",
                 "Every team in a conference is a sucker who should go independent."]:
        assert ok(good), good
    backed = chat.indy_rumor_check("NEWS: Report: UConn coach Jason Candle could be leaving for a Big Ten job.\n\n" + corpus)
    assert backed("There are rumors Candle could be leaving for a Big Ten job.")  # a real news line backs it
    assert chat.indy_rumor_check("no card here") is None


def test_coach_sees_the_card():
    _reset_budget()
    f = chat.indy_facts("What's the best conference in college football?")
    assert "PICKY'S INDEPENDENTS BIT" in f and "INDEPENDENTS CARD" in f and chat.INDY_RIDER not in f
    t = chat.indy_facts("Who wins the Big Ten title game?")
    assert "PICKY'S INDEPENDENTS BIT" in t and "INDEPENDENTS CARD" not in t


def test_autopicks_unbiased():
    src = Path("picky_picks.py").read_text()
    assert "indy_" not in src and "independents" not in src, "auto-picks must stay unbiased"


if __name__ == "__main__":
    tests = [v for k, v in dict(globals()).items() if k.startswith("test_")]
    failed = 0
    for t in tests:
        try:
            t()
            print(f"  ok  {t.__name__}")
        except AssertionError as e:
            print(f"FAIL  {t.__name__}: {e}")
            failed += 1
    print(f"{len(tests) - failed}/{len(tests)} passed")
    sys.exit(1 if failed else 0)
