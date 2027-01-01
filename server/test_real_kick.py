"""
Texas-Wake Forest locks when it really kicks off (real_kick.py; Charlie 2027-01-01). A pretend clock and a pretend
database: before 3:00, 3:10 not started, 3:10 started, 60 minutes late, database not answering. His replies (chat, the
tools, the code answer), his group posts and the picks they may read. No network, no model.
Run:  ./.venv/bin/python3 -I test_real_kick.py
"""
from __future__ import annotations

import asyncio
import datetime as dt
import json
import os
import re
import sys
import tempfile
from pathlib import Path
from unittest.mock import patch

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
os.environ["PICKY_PRIVATE_DIR"] = tempfile.mkdtemp(prefix="real-kick-test-")
import chat  # noqa: E402
import group_chat as gc  # noqa: E402
import group_posts as gp  # noqa: E402
import picky_reveal  # noqa: E402
import picky_tools  # noqa: E402
import real_kick as rk  # noqa: E402

CT = rk.CT
GID = 401874321
START = "2027-01-02T15:00:00"
TEXAS = {"GameId": GID, "Away": "Texas", "Home": "Wake Forest", "line": 3.5, "week": 18, "picked": True,
         "Status": "scheduled", "winner": None, "Start (CT)": START}
OTHER = {**TEXAS, "GameId": 7, "Away": "BYU", "Home": "Georgia", "Start (CT)": "2027-01-02T14:00:00"}  # any other game
LATER = {**OTHER, "GameId": 8, "Away": "Miami", "Home": "Oregon", "Start (CT)": "2027-01-02T19:00:00"}


def at(hm: str) -> dt.datetime:
    return dt.datetime.fromisoformat(f"2027-01-02T{hm}").replace(tzinfo=CT)


class Db:
    """picks_open_for_game: True | False | an Exception. Counts the asks."""
    def __init__(self, says):
        self.says, self.asked = says, []

    def __call__(self, gid):
        self.asked.append(gid)
        if isinstance(self.says, Exception):
            raise self.says
        return self.says


# (what, the clock, the board's status, the database, is it locked?, the code answer)
DOWN = TimeoutError("no answer")
CASES = [
    ("before 3:00", "14:50", "scheduled", DOWN, False, None),
    ("3:10, not started", "15:10", "scheduled", True, False, "still open"),
    ("3:10, started", "15:10", "in_progress", False, True, None),
    ("3:10, started, board a step behind", "15:10", "scheduled", False, True, None),
    ("60 minutes late", "16:00", "scheduled", False, True, None),
    ("a long delay ESPN calls a delay", "16:30", "scheduled", True, False, "still open"),
    ("database not answering", "15:10", "scheduled", DOWN, False, "can't check"),
    ("database answers nonsense", "15:10", "scheduled", {"message": "x"}, False, "can't check"),
]


def league(now, games):
    lg = gp.League.__new__(gp.League)
    lg.games, lg.now, lg.season, lg._picks, lg.tid = games, now, 2026, {}, {1: "Ackbar", 2: "TG"}

    class DB:
        def get_all(self, q):
            return [{"team_id": t, "game_id": g["GameId"], "pick": g["Away"]} for g in games for t in (1, 2)]
    lg.db = DB()
    lg.picky_picks = lambda: [{"week": 18, "game_id": g["GameId"], "pick": g["Away"], "reason": "r"} for g in games]
    return lg


def each():
    for what, hm, status, says, locked, says_text in CASES:
        rk._said.clear()
        db = Db(says)
        with patch.object(rk, "_rpc", db):
            yield what, at(hm), {**TEXAS, "Status": status}, db, locked, says_text


def test_every_lock_check_follows_the_database():
    for what, now, g, db, locked, _ in each():
        naive = now.replace(tzinfo=None)
        assert chat._game_is_locked(g, naive) is locked, what
        ctx_g = {"id": GID, "start": START, "status": g["Status"], "away": "Texas", "home": "Wake Forest"}
        assert picky_tools._kicked({"now": naive}, ctx_g) is locked, what
        assert league(now, [g]).game_locked(g, 18) is locked, what
        assert len(db.asked) <= 1, "asked once, then remembered"
        if what == "before 3:00":
            assert not db.asked, "nothing is asked before the scheduled start"


def test_his_side_and_members_picks_stay_hidden():
    for what, now, g, _, locked, _ in each():
        lg = league(now, [OTHER, g, LATER])
        card = gp.picky_card(lg, 18)
        assert (GID in card) is locked and 7 in card and 8 not in card, (what, card)
        ids = {p["game_id"] for p in lg.picks(18)}
        assert 7 in ids and ((GID in ids) is (locked or what == "before 3:00")), (what, ids)  # before 3:00: as today
        st = picky_reveal.group_status(league_factory=lambda: lg)
        assert ("Texas" in st["pool_teams"]) is (not locked) and not st["revealed"], (what, st)
        picks = [{"team_id": t, "game_id": GID, "pick": "Texas"} for t in (1, 2)]
        seen = chat.filter_visible_picks(picks, [g], 1, now.replace(tzinfo=None))
        assert {p["team_id"] for p in seen} == ({1, 2} if locked else {1}), (what, seen)
        mine = chat.summarize_picky_player({"team_name": "Picky", "season": 2026, "picks": [
            {"game_id": GID, "week": 18, "pick": "Texas", "away": "Texas", "home": "Wake Forest", "line": 3.5,
             "start": START, "status": g["Status"], "winner": None}]}, 18, now.replace(tzinfo=None))
        assert ("Texas" in json.dumps(mine)) is locked, (what, mine)
        D = {"now": now.replace(tzinfo=None), "post_picks": {GID: {"Ackbar": "Texas"}}, "schedule": {}}
        row = {"id": GID, "start": START, "status": g["Status"], "away": "Texas", "home": "Wake Forest", "line": 3.5,
               "picked": True}
        line = picky_tools._board_line(D, row)
        assert ("Ackbar" in line) is locked, (what, line)


def test_the_answer():
    for what, now, g, _, _, text in each():
        for q in ("can I still change my Texas pick", "are picks locked?", "did the rose bowl picks lock yet",
                  "is it too late to pick Wake Forest", "when does Texas lock"):
            out = rk.answer(q, [g], now)
            assert (text in out) if text else out is None, (what, q, out)
        for q in ("whats your lock of the week", "did the line lock", "can I still change my Oregon pick",
                  "who wins Texas Wake Forest", "how did I do last week", "can you make me laugh", "im locked in lets go",
                  "can you pick a winner for Texas", "unlock the casino", "can i make a bet on blackjack"):
            assert rk.answer(q, [g], now) is None, (what, q)


def test_the_prompt_and_the_plain_lock_answer_never_call_it_locked():
    for what, now, g, _, locked, text in each():
        naive = now.replace(tzinfo=None)
        row = {"id": GID, "start": START, "status": g["Status"], "away": "Texas", "home": "Wake Forest", "winner": None}
        ctx = {"current_week": 18, "games_this_week": [row]}
        with patch.object(chat, "_now_ct_naive", lambda: naive):
            out = gc.router.lock_text(ctx, "when do picks lock")
        assert ("NOT LOCKED" in rk.note([row], naive)) is bool(text), what
        assert ("They've all kicked off" in out) is locked and ((text or "-") in out) is bool(text), (what, out)


def test_the_answer_goes_out_through_the_group_and_dms():
    async def nothing(*a, **k):
        return None

    async def jwt(*a, **k):
        return "jwt"

    async def brain(draft, **k):
        return "the normal reply", None
    for text, want in (("Texas-Wake Forest picks are still open.", True), (None, False)):
        for dm in (True, False):
            tok = gc.TEST_REQ.set(True)
            try:
                with patch.object(gc.VIEWER, "session", nothing), patch.object(gc.VIEWER, "member_session", jwt), \
                        patch.object(gc.VIEWER, "sender", return_value=gc.Sender(handle="+1", team="TG", user_id="u")), \
                        patch.object(gc, "save_turn", nothing), patch.object(gc, "load_history", return_value=[]), \
                        patch.object(gc, "THREAD_RULES", False), patch.object(gc, "coach_on", lambda *a: False), \
                        patch.object(gc, "hidden_sides", nothing), patch.object(gc, "extra_group", lambda c: None), \
                        patch.object(gc.router, "classify", return_value=gc.router.Route("full", why="x")), \
                        patch.object(gc.picky_brain, "run", brain), patch.object(rk, "answer", lambda q: text):
                    out = asyncio.run(gc._answer("+1", "Picky can I still change my Texas pick", "g", dm=dm))
            finally:
                gc.TEST_REQ.reset(tok)
            assert (out["lane"] == "real_kick" and out["reply"] == text) is want, out


def test_every_other_game_is_as_it_was():
    db = Db(True)
    rk._said.clear()
    with patch.object(rk, "_rpc", db):
        for hm, locked in (("13:59", False), ("14:00", True), ("15:10", True)):
            assert chat._game_is_locked(OTHER, at(hm).replace(tzinfo=None)) is locked
            assert league(at(hm), [OTHER]).game_locked(OTHER, 18) is locked
        done = {**TEXAS, "Status": "final", "winner": "Texas"}
        assert chat._game_is_locked(done, at("18:30").replace(tzinfo=None))
    assert not db.asked


def test_locked_is_for_good_and_open_is_asked_again():
    clock = [100.0]
    rk._said.clear()
    db = Db(True)
    with patch.object(rk, "_rpc", db), patch.object(rk.time, "monotonic", lambda: clock[0]):
        ask = lambda: rk.waiting(GID, START, "scheduled", at("15:10"))  # noqa: E731
        assert ask() and ask() and len(db.asked) == 1
        clock[0] += rk.TTL_S + 1
        db.says = False
        assert not ask() and len(db.asked) == 2
        clock[0] += 3600
        db.says = DOWN  # an outage later can't open it again
        assert not ask() and len(db.asked) == 2


def test_same_games_as_the_site():
    js = (HERE.parent / "js" / "kickoff.js").read_text()
    ids = re.search(r"REAL_KICK_GAMES = new Set\(\[([\d, ]*)\]\)", js).group(1)
    assert {int(x) for x in ids.split(",") if x.strip()} == set(rk.GAMES)


if __name__ == "__main__":
    fails = 0
    for name, fn in list(globals().items()):
        if name.startswith("test_") and callable(fn):
            try:
                fn()
                print(f"ok   {name}")
            except Exception as e:  # noqa: BLE001
                fails += 1
                import traceback
                traceback.print_exc()
                print(f"FAIL {name}: {e!r}")
    print("all green" if not fails else f"{fails} failed")
    sys.exit(1 if fails else 0)
