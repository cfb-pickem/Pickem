"""
Multi-league isolation on Picky's side (docs/multi-league.md). The database side is tools/leagues/isolation.sql.

Run:  ./.venv/bin/python3 -I test_leagues.py

Pins:
  * multi-league OFF (no registry, or "enabled": false): every request is league 1, no read gets a league filter,
    every house bit is on. Zero behavior change for today's league.
  * ON, with a fake second league "B": a text from B's group chat (or a DM from a B member) is answered inside B;
    every read of a league-scoped table carries B's league_id; B's context never holds league 1's teams or picks
    (and league 1's never holds B's); league 1's running bits, leader and rules stay out of B; B's rules and payouts
    come from its own config.
All names, handles and chat ids here are made up.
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

sys.path.insert(0, ".")
TMP = Path(tempfile.mkdtemp(prefix="picky-leagues-"))
os.environ["PICKY_LEAGUES_FILE"] = str(TMP / "leagues.json")
os.environ.setdefault("PICKY_BITS_STATE", str(TMP / "bits.json"))  # never the live bits budget
import leagues  # noqa: E402
import chat  # noqa: E402
import group_chat  # noqa: E402
import league_rules  # noqa: E402

GUID_ONE = "any;+;league-one-fake-guid"
GUID_B = "any;+;league-b-fake-guid"
B_MEMBERS = TMP / "b_members.json"
B_MEMBERS.write_text(json.dumps({"members": [
    {"team": "Hawks", "name": "Hawk", "handles": ["+15550000101"]},
    {"team": "Owls", "name": "Owl", "handles": ["owl@example.test"]},
]}))
REGISTRY = {
    "enabled": True,
    "leagues": [
        {"id": 1, "slug": "main", "group_guids": [GUID_ONE]},
        {"id": 2, "slug": "league-b", "name": "League B", "group_guids": [GUID_B],
         "members_file": str(B_MEMBERS),
         "rules": {"buy_in": 20, "payouts": {"1st": ["remainder"], "2nd": ["buy_in"]},
                   "tiebreakers": ["Most correct picks in the last week"], "notes": "Pay by week 3."}},
    ],
}


def _registry(data: dict | None) -> None:
    p = Path(os.environ["PICKY_LEAGUES_FILE"])
    if data is None:
        p.unlink(missing_ok=True)
    else:
        p.write_text(json.dumps(data))
        os.utime(p, (p.stat().st_atime, p.stat().st_mtime + 1))  # bust the mtime cache inside one second
    leagues._cache["mtime"] = None
    leagues._db.clear()


# ---- off: today's league, unchanged ---------------------------------------------------------------------------------

def test_off_is_league_one_unchanged():
    for reg in (None, dict(REGISTRY, enabled=False)):
        _registry(reg)
        assert not leagues.enabled()
        with leagues.use(leagues.by_id(2)):
            assert leagues.current().id == 1, "off: everything is league 1"
            assert all(leagues.bit(b) for b in leagues.HOUSE_BITS), "off: every house bit stays on"
            for p in ("teams?select=team_id", "picks?select=pick&week=eq.3", "all_games?select=GameId"):
                assert leagues.scope(p) == p, f"off: no league filter on {p}"
        assert leagues.for_chat(GUID_ONE, GUID_ONE) is leagues.LEAGUE_ONE
        assert leagues.for_chat(GUID_B, GUID_ONE) is None, "off: B's chat is no league's"
        assert leagues.for_handle("+15550000101") is leagues.LEAGUE_ONE
        chat.use_league(None)
        chat.use_league(1)
        assert leagues.current().id == 1


# ---- on: routing and the read filter --------------------------------------------------------------------------------

def test_routing_by_chat_and_handle():
    _registry(REGISTRY)
    assert leagues.enabled()
    assert leagues.for_chat(GUID_ONE, GUID_ONE).id == 1
    assert leagues.for_chat("iMessage;+;league-b-fake-guid", GUID_ONE).id == 2, "service prefix doesn't matter"
    assert leagues.for_chat("any;+;some-other-group", GUID_ONE) is None
    assert leagues.for_handle("(555) 000-0101").id == 2
    assert leagues.for_handle("mailto:OWL@example.test").id == 2
    assert leagues.for_handle("+15550009999") is None, "a stranger's DM is no league's"


def test_scope_filters_league_tables_only():
    _registry(REGISTRY)
    with leagues.use(leagues.by_id(2)):
        for t in leagues.SCOPED_TABLES:
            assert leagues.scope(f"{t}?select=x").endswith("&league_id=eq.2"), t
        assert leagues.scope("all_games?select=GameId") == "all_games?select=GameId", "the slate is shared"
        assert leagues.scope("teams?select=x&league_id=eq.2") == "teams?select=x&league_id=eq.2", "no double filter"
    assert leagues.scope("picks?select=x").endswith("&league_id=eq.1"), "league 1 is filtered too once on"


def test_site_league_id():
    _registry(REGISTRY)
    chat.use_league("2")
    assert leagues.current().id == 2
    try:
        chat.use_league(77)
        raise AssertionError("an unserved league must get no answer")
    except chat.HTTPException as e:
        assert e.status_code == 404
    chat.use_league(None)
    assert leagues.current().id == 1


# ---- on: league 1's house stays home --------------------------------------------------------------------------------

def test_house_bits_stay_in_league_one():
    _registry(REGISTRY)
    ctx = {"you": {"team_name": "Hawks"}, "revealed_picks_this_week": {}, "games_this_week": []}
    anything = re.compile(".")  # the named-member bits fire on any question (no member names in this public file)
    with patch.object(chat, "_BLINKS_ASK", anything), patch.object(chat, "_ACKBAR_ASK", anything):
        with leagues.use(leagues.by_id(1)):
            assert all(leagues.bit(b) for b in leagues.HOUSE_BITS)
            assert chat.blinks_note(ctx, "who's that"), "league 1: the member bit fires"
            assert chat.ackbar_note(ctx, "who's that"), "league 1: the nemesis bit fires"
        with leagues.use(leagues.by_id(2)):
            assert not any(leagues.bit(b) for b in leagues.HOUSE_BITS), "a new league starts with no house bits"
            assert chat.blinks_note(ctx, "who's that") == "", "league 1's member bit in league B"
            assert chat.ackbar_note(ctx, "who's that") == "", "league 1's nemesis bit in league B"
            assert chat.opinion_note("what do you think of notre dame?", ctx) == ""
            assert chat.kelly_note("is brian kelly calling the game?") == ""
            assert chat.takes_note("give me a hot take") == ""


def test_bits_opt_in():
    reg = json.loads(json.dumps(REGISTRY))
    reg["leagues"][1]["bits"] = ["opinions", "not_a_bit"]
    _registry(reg)
    lg = leagues.by_id(2)
    assert lg.bits == {"opinions"}, lg.bits
    reg["leagues"][0]["bits_off"] = ["beef"]
    _registry(reg)
    assert "beef" not in leagues.by_id(1).bits and "casino" in leagues.by_id(1).bits


def test_rules_per_league():
    _registry(REGISTRY)
    one_text, one_facts = league_rules.current_text(), league_rules.current_facts()
    with leagues.use(leagues.by_id(2)):
        b = league_rules.current_text()
        f = league_rules.current_facts()
        assert f["hand"]["buy_in"] == 20 and f["payouts"] == {"1st": ["remainder"], "2nd": ["buy_in"]}
        assert "$20 per player" in b and "Pay by week 3." in b
        # league 1's game: the same slots, Pit, playoffs and tiebreakers (Charlie, 2026-12-12)
        sec = lambda t, h: t.split("\n" + h, 1)[1].split("\n\n", 1)[0] if ("\n" + h) in t else None
        for h in ("THE PIT", "STANDINGS AND PLAYOFFS", "TIEBREAKERS", "LET THE SLOTS DECIDE"):
            assert sec(b, h) is not None and sec(b, h) == sec(one_text, h), h
        assert "Not part of this league" not in b and "can't see a member's pick before it's revealed" in b
        assert one_text != b
        pay = chat.payout_text(10)
        assert "$20 buy-in x 10 = $200 pot" in pay and "2nd: $20" in pay, pay
        # the site's copy of B's rules (leagues.rules) wins over the registry's
        leagues.remember({"id": 2, "name": "League B", "rules": {"buy_in": 0}})
        assert "no buy-in on file" in chat.payout_text(10)
    assert league_rules.current_text() == one_text and league_rules.current_facts() == one_facts, "league 1 unchanged"


# ---- on: the context Picky reads holds only its own league ----------------------------------------------------------

NOW = dt.datetime(2026, 11, 13, 12, 0, 0)
STARTED = (NOW - dt.timedelta(hours=2)).isoformat(timespec="seconds")
WEEK = [{"GameId": 1, "Away": "Illinois", "Home": "Michigan", "line": -3.5, "Status": "final", "winner": "Michigan",
         "week": 11, "tiebreaker": False, "Start (CT)": STARTED},
        {"GameId": 2, "Away": "Ohio State", "Home": "Penn State", "line": -6.5, "Status": "final",
         "winner": "Ohio State", "week": 11, "tiebreaker": False, "Start (CT)": STARTED}]
# one shared database: league 1 (teams 10, 20) and league B (teams 30, 40); B's teams have no teams.user_id
DB = {
    "teams": [
        {"team_id": 10, "team_name": "Caller", "user_id": "uuid-one", "active": True, "league_id": 1},
        {"team_id": 20, "team_name": "Rival", "user_id": "uuid-rival", "active": True, "league_id": 1},
        {"team_id": 30, "team_name": "Hawks", "user_id": None, "active": True, "league_id": 2},
        {"team_id": 40, "team_name": "Owls", "user_id": None, "active": True, "league_id": 2},
    ],
    "picks": [
        {"team_id": 10, "game_id": 1, "pick": "Michigan", "by_slots": False, "jackpot": False, "week": 11,
         "league_id": 1},
        {"team_id": 20, "game_id": 2, "pick": "Penn State", "by_slots": False, "jackpot": False, "week": 11,
         "league_id": 1},
        {"team_id": 30, "game_id": 1, "pick": "Illinois", "by_slots": False, "jackpot": False, "week": 11,
         "league_id": 2},
        {"team_id": 40, "game_id": 2, "pick": "Ohio State", "by_slots": False, "jackpot": False, "week": 11,
         "league_id": 2},
    ],
    "league_members": [{"team_id": 30, "user_id": "uuid-hawk", "league_id": 2},
                       {"team_id": 40, "user_id": "uuid-owl", "league_id": 2}],
}


async def _context(league_id: int, user_id: str) -> tuple[dict, list[str]]:
    seen: list[str] = []

    async def fake_rest(client, path, jwt):
        path = leagues.scope(path)  # what the real _rest_get does to every path
        seen.append(path)
        table = path.split("?", 1)[0]
        lid = re.search(r"[?&]league_id=eq\.(\d+)", path)
        if table in DB:
            rows = [r for r in DB[table] if not lid or r["league_id"] == int(lid.group(1))]
            if table == "picks" and "by_slots" not in path:
                return []  # tiebreaker picks: none this week
            return [dict(r) for r in rows]
        if table == "leagues":
            return [{"id": 2, "name": "League B", "rules": {"buy_in": 20}}]
        if "order=cfb_season.desc" in path:
            return [{"cfb_season": 2026}]
        if "Status=neq.final" in path:
            return [{"week": 11, "Status": "scheduled"}]
        if "tiebreaker=eq.true" in path:
            return []
        if "week=eq.11" in path and "GameId" in path:
            return WEEK
        if "Status=eq.final" in path:
            return WEEK
        return []

    with leagues.use(leagues.by_id(league_id)), \
         patch.object(chat, "_rest_get", side_effect=fake_rest), \
         patch.object(chat, "_now_ct_naive", return_value=NOW):
        # the site's path (group_chat wraps chat._build_context for group texts, built as Picky's bot account)
        ctx = await group_chat._orig_build_context(client=None, jwt="x", user_id=user_id)
    return ctx, seen


def test_context_holds_only_its_league():
    _registry(REGISTRY)
    b, seen = asyncio.run(_context(2, "uuid-hawk"))
    for p in seen:
        if p.split("?", 1)[0] in leagues.SCOPED_TABLES:
            assert "league_id=eq.2" in p, f"unscoped league read in B: {p}"
    assert set(b["teams"]) == {"Hawks", "Owls"}, b["teams"]
    assert b["you"]["team_name"] == "Hawks", "B's member is found through league_members"
    assert set(b["revealed_picks_this_week"]) == {"Hawks", "Owls"}, b["revealed_picks_this_week"]
    blob = json.dumps(b)
    assert "Caller" not in blob and "Rival" not in blob, "league 1 leaked"

    one, seen1 = asyncio.run(_context(1, "uuid-one"))
    assert set(one["teams"]) == {"Caller", "Rival"}, one["teams"]
    assert one["you"]["team_name"] == "Caller"
    assert set(one["revealed_picks_this_week"]) == {"Caller", "Rival"}, one["revealed_picks_this_week"]
    blob = json.dumps(one)
    assert "Hawks" not in blob and "Owls" not in blob, "league B leaked into league 1"
    assert not any(p.startswith(("leagues?", "league_members?")) for p in seen1), "league 1 reads nothing new"


# ---- on: the group sidecar ------------------------------------------------------------------------------------------

def test_group_members_and_teams_per_league():
    _registry(REGISTRY)
    with leagues.use(leagues.by_id(2)):
        m = group_chat.load_members()
        assert set(m) == {"+15550000101", "owl@example.test"} and m["+15550000101"]["team"] == "Hawks"
        v = group_chat.Viewer()
        v.by_league = {1: {"caller": {"team_id": 10}}, 2: {"hawks": {"team_id": 30}}}
        v.teams = v.by_league[1]
        assert set(v.league_teams()) == {"hawks"}
    with leagues.use(None):
        assert set(v.league_teams()) == {"caller"}


if __name__ == "__main__":
    tests = [
        test_off_is_league_one_unchanged,
        test_routing_by_chat_and_handle,
        test_scope_filters_league_tables_only,
        test_site_league_id,
        test_house_bits_stay_in_league_one,
        test_bits_opt_in,
        test_rules_per_league,
        test_context_holds_only_its_league,
        test_group_members_and_teams_per_league,
    ]
    failed = 0
    try:
        for t in tests:
            try:
                t()
                print(f"  ok  {t.__name__}")
            except AssertionError as e:
                print(f"FAIL  {t.__name__}: {e}")
                failed += 1
    finally:
        _registry(None)
    print()
    print("ALL GREEN" if failed == 0 else f"{failed} FAILED")
    sys.exit(0 if failed == 0 else 1)
