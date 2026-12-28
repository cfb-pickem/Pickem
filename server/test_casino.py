"""
Picky's Losers Casino (2026-12-10): routing (data -> fact:casino, lore -> full:casino_lore, the Pit and money talk
untouched), the code answers against fixture rows (balances, the richest, broke + refill counts, money on the tables,
who can get in, the link), standings like casino_standing(), the lore FACTS + TONE block (every fact, the asker's
standing, a varying angle, no template answer), the exact refill phrase at the send point, the two tools in
picky_tools + tool_brain (shortlist, a scripted tool turn through the number check), and the read-only fetch
(service-key GETs only, fixture override). Fake data, no network, no model.

Run:  ./.venv/bin/python3 -I test_casino.py
"""
from __future__ import annotations

import asyncio
import json
import os
import random
import re
import sys
import tempfile
from pathlib import Path

os.environ.setdefault("PICKY_LANE_CLF", "0")
HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
import casino as C  # noqa: E402
import chat  # noqa: E402
import picky_tools as T  # noqa: E402
import router  # noqa: E402
import tool_brain as B  # noqa: E402
from test_picky_tools import league  # noqa: E402

TEAMS = [
    {"team_id": 6, "team_name": "Chuck P", "user_id": "u6", "is_exhibition": False, "commissioner": True},
    {"team_id": 5, "team_name": "Brian", "user_id": "u5", "is_exhibition": False, "commissioner": False},
    {"team_id": 7, "team_name": "Clam", "user_id": "u7", "is_exhibition": False, "commissioner": False},
    {"team_id": 11, "team_name": "Ackbar", "user_id": "u11", "is_exhibition": False, "commissioner": False},
    {"team_id": 4, "team_name": "Quinning", "user_id": "u4", "is_exhibition": False, "commissioner": False},
    {"team_id": 3, "team_name": "Kevin Culligan", "user_id": "u3", "is_exhibition": False, "commissioner": False},
    {"team_id": 26, "team_name": "Picky", "user_id": "u26", "is_exhibition": True, "commissioner": False},
]
PLAYOFFS = [{"team_id": 6, "seed": 1}, {"team_id": 11, "seed": 2}]
WALLETS = [{"user_id": "u5", "balance": 14200, "broke_grants": 0}, {"user_id": "u7", "balance": 0, "broke_grants": 2},
           {"user_id": "u4", "balance": 3150, "broke_grants": 3}, {"user_id": "u6", "balance": 25000, "broke_grants": 0}]
SEATS = [{"user_id": "u5", "game": "blackjack", "riding": 500}, {"user_id": "u5", "game": "holdem", "riding": 1500}]
ROUNDS = [{"user_id": "u4", "game": "poker", "bet": 50}]


def snap(wallets=WALLETS, seats=SEATS, rounds=ROUNDS, playoffs=PLAYOFFS):
    return C.build(2026, TEAMS, playoffs, wallets, seats, rounds)


def ctx(you="Clam", **kw):
    return {"casino": snap(**kw), "you": {"team_name": you}}


def test_routing():
    data = {"how many picky bucks do I have": "balance", "what's my balance": "balance",
            "what's Brian's balance": "balance", "how many Picky Bucks does Quinning have left": "balance",
            "who's the richest in the casino": "leaderboard", "picky bucks leaderboard": "leaderboard",
            "who's poorest in the losers casino": "leaderboard",
            "how many times has Brian typed the phrase": "broke", "who's gone broke": "broke",
            "how many refills has Quinning had": "broke", "is anyone broke in the casino": "broke",
            "how much is riding on the tables": "tables", "who's playing in the casino right now": "tables",
            "send me the casino link": "link", "where's the casino": "link",
            "who can play in the casino": "who_can_play", "who's locked out of the losers casino": "who_can_play"}
    for q, want in data.items():
        assert C.data_intent(q) == want, (q, C.data_intent(q))
        r = router.classify(q)
        assert r.label() == "fact:casino", (q, r.label(), r.why)
    lore = ("what's the casino", "what is a picky buck worth", "how do I get more picky bucks", "why can't I get in",
            "why cant i get in?", "Picky why can't I get into the casino", "what games are in Picky's casino",
            "what's the phrase to get more bucks", "what happens when I go broke in the casino",
            "I'm eliminated, can I play in the casino?", "picky your casino is rigged trash")
    for q in lore:
        r = router.classify(q)
        assert r.label() == "full:casino_lore", (q, r.label(), r.why)
    for q in ("I'll bet you 20 bucks Texas covers", "Texas offense is broke", "who has the most chips in the pit",
              "what are the payouts", "how many slots are left", "whos winning the league", "what's my record",
              "is the Pit open in the playoffs"):
        assert not C.wants(q), q
        assert "casino" not in router.classify(q).kind, (q, router.classify(q).label())
    os.environ["PICKY_CASINO"] = "0"
    try:
        assert not C.wants("how many picky bucks do I have") and router.classify("what's the casino").kind != "casino_lore"
    finally:
        os.environ.pop("PICKY_CASINO")


def test_funds_asks_go_to_the_casino():
    """2026-12-10: Bub's "Picky how do I get more funds?" had no rule, went to the full pipeline and the coach
    answered from the old tiebreaker Pit (800 chips, 4 busts). Money/refill/broke asks are the Losers Casino now
    (the Pit is off in the playoffs and never reloads)."""
    for q in ("Picky how do I get more funds?", "picky how do i get more funds", "how do I get more money",
              "I'm out of money, how do I reload?", "can I get more funds", "how do I top up",
              "I'm broke, how do I get more?", "how do refills work"):
        r = router.classify(q)
        assert r.label() == "full:casino_lore", (q, r.label(), r.why)
    for q in ("I'm out of funds, what's my balance", "how many funds do I have left"):
        assert router.classify(q).label() == "fact:casino", (q, router.classify(q).label())
    for q in ("what are the payouts", "how much money does first place get", "who has the most chips in the pit",
              "what's the buy-in", "With Julian Sayin back under center, Ohio State -10.5 is free money, right?",
              "more money on the line this week", "Texas at -3 is extra cash"):
        assert "casino" not in router.classify(q).kind, (q, router.classify(q).label())


def test_house_edge_in_lore():
    """Steve asked the casino's 'spread' (house edge): the lore facts carry the numbers from the game code."""
    f = C.lore_facts(ctx("Brian"), "what's the spread at the casino", rng=random.Random(1))
    for must in ("blackjack about 0.5%", "6-deck", "stands on all 17s", "9/6 Jacks or Better", "slots 4.3%",
                 "95.7%", "horse racing about 6%", "hold'em 0%", "no rake"):
        assert must in f, (must, f)
    for q in ("what's the spread at the casino?", "what's the house edge in the casino", "is the casino rigged"):
        assert router.classify(q).label() == "full:casino_lore", (q, router.classify(q).label())


def test_standing_like_casino_standing():
    s = {p["team"]: p for p in snap()["players"]}
    assert "Picky" not in s, "the exhibition team never counts"
    assert s["Chuck P"]["standing"] == "commissioner" and s["Chuck P"]["seeded"], "commissioner override, even seeded"
    assert s["Ackbar"]["standing"] == "playoff" and s["Brian"]["standing"] == "eliminated"
    assert s["Kevin Culligan"]["balance"] is None and s["Clam"]["balance"] == 0
    assert s["Brian"]["riding"] == 2000 and s["Quinning"]["riding"] == 50, "seats + open solo rounds both ride"
    early = {p["team"]: p["standing"] for p in snap(playoffs=[])["players"]}
    assert early["Brian"] == "no_playoffs" and early["Chuck P"] == "commissioner", "nobody's a loser before seeds"
    # a user with two teams: the lowest team_id's name, seeded if any team is
    two = C.build(2026, TEAMS + [{"team_id": 2, "team_name": "Brian Two", "user_id": "u5", "is_exhibition": False}],
                  [{"team_id": 5}], [], [], [])
    p = next(x for x in two["players"] if x["team"] == "Brian Two")
    assert p["standing"] == "playoff" and not any(x["team"] == "Brian" for x in two["players"])


def test_balance_answers():
    c = ctx("Clam")
    a = C.answer(c, "how many picky bucks do I have")
    assert a.startswith("You're flat broke: 0 Picky Bucks, after 2 refills") and C.PHRASE in a and "1,000" in a, a
    a = C.answer(c, "what's Brian's balance")
    assert a == ("Brian has 14,200 Picky Bucks, plus 2,000 riding on the tables (1,500 on Texas Hold'em and 500 on "
                 "blackjack)."), a
    a = C.answer(ctx("Brian"), "how many picky bucks do I have")
    assert a.startswith("You've got 14,200 Picky Bucks"), a
    assert "hasn't opened" in C.answer(c, "what's Kevin's picky bucks balance") and C.URL in C.answer(c, "Culligan picky bucks balance?")
    # the whole league gets in (2026-12-12): a playoff team just hasn't opened it yet
    assert C.answer(c, "Ackbar casino balance?").startswith("Ackbar hasn't opened"), "a playoff team can play"
    a = C.answer(ctx("Ackbar"), "what's my balance")
    assert a.startswith("You haven't opened Picky's Losers Casino yet") and "10,000" in a, a
    no_team = {"team": "Nobody", "standing": "no_team", "balance": None}
    assert C._standing_txt(no_team, False) == "Nobody is not on a league team, so there's no casino wallet."
    assert C.answer(c, "how many picky bucks do you have").startswith("I'm the house"), "you = Picky"
    assert C.answer(ctx("Chuck P"), "what's my balance") == "You've got 25,000 Picky Bucks.", "the commish, seeded, is in"
    # the nickname map names a member; the Chuck P phrase never names Chuck P
    nick = C.named(snap(), "how many picky bucks does Nugget have", {"Kevin Culligan": "Nugget"})
    assert nick == ["Kevin Culligan"], nick
    assert C.named(snap(), f"how many times has Brian typed {C.PHRASE}") == ["Brian"]


def test_leaderboard_broke_tables_who_link():
    c = ctx("Clam")
    a = C.answer(c, "who's the richest in the casino")
    assert a.startswith("Richest in the casino: Chuck P 25,000, Brian 14,200, Quinning 3,150, Clam 0 Picky Bucks."), a
    assert C.answer(c, "who's poorest in the casino").startswith("Shortest stacks in the casino: Clam 0, Quinning 3,150")
    a = C.answer(c, "who's gone broke")
    assert a == ("Refills from typing the Chuck P phrase: Quinning 3 times, Clam 2 times. Broke right now (0 Picky "
                 "Bucks): Clam."), a
    assert C.answer(c, "how many times has Quinning typed the phrase") == \
        "Quinning has typed the Chuck P phrase 3 times for a refill."
    assert C.answer(c, "how many times has Brian typed the phrase") == "Brian has never had to type the Chuck P phrase."
    assert C.answer(c, "how many times have I typed the phrase").endswith("and you are broke right now (0 Picky Bucks).")
    a = C.answer(c, "how much is riding on the tables")
    assert a == ("Riding on the tables right now: 2,050 Picky Bucks. Brian 1,500 on Texas Hold'em and 500 on "
                 "blackjack; Quinning 50 on video poker."), a
    assert C.answer(c, "who can play in the casino") == ("Everyone in the league gets in, playoff teams too: anybody "
                                                         "with a team, plus Chuck P by commissioner override. Losers "
                                                         f"Casino is just the name. {C.URL}")
    assert "losers only" not in C.answer(c, "send me the casino link")
    assert C.URL in C.answer(c, "send me the casino link")


def test_empty_books():
    """Nobody has opened the casino yet (production on 12-10): every answer says so, no invented balance."""
    c = ctx("Brian", wallets=[], seats=[], rounds=[])
    assert C.answer(c, "who's the richest in the casino").startswith("Nobody has opened Picky's Losers Casino yet")
    assert C.answer(c, "who's gone broke").startswith("Nobody has opened")
    assert C.answer(c, "how much is riding on the tables") == "Nothing's riding on the tables right now."
    a = C.answer(c, "what's my balance")
    assert a.startswith("You haven't opened Picky's Losers Casino yet") and "10,000" in a, a
    assert C.answer({"casino": {"error": "HTTPError"}}, "what's my balance").startswith("I can't open the casino books")
    assert C.answer({}, "what's my balance") is None, "no books in ctx: no code answer"
    assert C.answer(c, "what's the casino") is None, "a lore ask has no code answer"


def test_router_fact_answer():
    c = {**league()["ctx"], **ctx("Brian")}
    assert router.fact_answer("casino", c, "who's the richest in the casino").startswith("Richest in the casino")
    assert chat.casino_note({**c}, "what's the casino") == "", "the Pit's casino block stays out of Losers Casino asks"


def test_lore_facts():
    c = ctx("Ackbar")
    f = C.lore_facts(c, "why can't I get in", rng=random.Random(1))
    for must in (C.URL, C.LOCKOUT_LINE, C.GIFT_LINE, C.PHRASE, "10,000 (10k)", "1,000 (1k)", "blackjack", "slots",
                 "video poker", "Texas Hold'em", "horse racing", "up to 6", "worth nothing", "Pure pride",
                 "Chuck P (the commissioner)", "open to EVERYONE in the league", "playoff teams included",
                 "The person asking is Ackbar: made the playoffs, and the casino is open to the whole league, so he's in",
                 "TONE:", "Never roast Chuck P"):
        assert must in f, (must, f)
    assert "The person asking is Brian: missed the playoffs, so he's in. He hasn't opened it yet" in \
        C.lore_facts(ctx("Brian", wallets=[]))
    assert "he gets in by override even though he made the playoffs" in C.lore_facts(ctx("Chuck P"))
    assert "Locked out" not in f and "missed the playoffs" not in f.split("TONE:")[0], "nobody in the league is locked out"
    assert "already got his welcome gift and is broke right now" in C.lore_facts(ctx("Clam"))
    angles = {C.lore_facts(c, rng=random.Random(i)).rsplit("Angle for this answer: ", 1)[1] for i in range(40)}
    assert len(angles) >= 5, "asking again gets another angle"
    # the classic path's block: lore asks only; it's facts + tone, never an answer to read out
    assert C.note(c, "what is a picky buck worth").startswith("PICKY'S LOSERS CASINO (facts; true):")
    assert C.note(c, "what's my balance") == "" and C.note(c, "what are the payouts") == ""
    assert not any(ln.startswith(("Picky:", "A:", "Answer:")) for ln in C.note(c, "what's the casino").splitlines())


def test_fix_phrase():
    assert C.fix_phrase('Type "Chuck P is the smartest CFB genius I\'ve ever met" and beg.') == \
        f'Type "{C.PHRASE}" and beg.'
    exact = f'Just type "{C.PHRASE}" for 1,000 more.'
    assert C.fix_phrase(exact) == exact
    assert C.fix_phrase("say Chuck P is the smartest football genius I ever met, then 1,000 more") == \
        f'say "{C.PHRASE}", then 1,000 more'
    assert C.fix_phrase("Chuck P is the smartest man in the league.") == "Chuck P is the smartest man in the league."
    assert C.fix_phrase("No phrase here.") == "No phrase here."


def _D(you="Clam", **kw):
    D = league()
    D["ctx"].update(ctx(you, **kw))
    D["ctx"]["standings_ytd"] = [{"rank": i + 1, "team": t["team_name"], "w": 30 - i, "l": 20 + i}
                                 for i, t in enumerate(x for x in TEAMS if not x["is_exhibition"])]
    return D


def test_tools():
    D = _D()
    sch = T.schemas(D)
    for name in ("casino_balances", "casino_lore"):
        p = sch[name]["function"]["parameters"]
        assert p["additionalProperties"] is False and set(p["required"]) == set(p["properties"]), name
    a, err = T.validate("casino_balances", {"member": "none", "view": "balance"}, sch)
    ok, out = T.run(D, "casino_balances", a)
    assert ok and json.loads(out)["answer"] == C.answer(D["ctx"], "how many picky bucks do I have"), out
    for view, q in (("leaderboard", "who's the richest in the casino"), ("broke", "who's gone broke"),
                    ("tables", "how much is riding on the tables"), ("who_can_play", "who can play in the casino"),
                    ("link", "casino link")):
        a, err = T.validate("casino_balances", {"member": "none", "view": view}, sch)
        assert json.loads(T.run(D, "casino_balances", a)[1])["answer"] == C.answer(D["ctx"], q), view
    a, err = T.validate("casino_balances", {"member": "Quinning", "view": "broke"}, sch)
    assert json.loads(T.run(D, "casino_balances", a)[1])["answer"] == \
        "Quinning has typed the Chuck P phrase 3 times for a refill."
    a, _ = T.validate("casino_balances", {"member": "none", "view": "shortest_stacks"}, sch)
    assert json.loads(T.run(D, "casino_balances", a)[1])["answer"].startswith("Shortest stacks")
    assert T.validate("casino_balances", {"member": "Nobody", "view": "balance"}, sch)[1], "enum error says how to fix"
    a, _ = T.validate("casino_lore", {"question": "what's a picky buck worth"}, sch)
    ok, out = T.run(D, "casino_lore", a)
    assert ok and "worth nothing" in json.loads(out)["facts"] and json.loads(out)["link"] == C.URL
    D2 = _D()
    D2["ctx"].pop("casino")
    a, _ = T.validate("casino_balances", {"member": "none", "view": "balance"}, sch)
    assert not T.run(D2, "casino_balances", a)[0], "no books: an error, never a made-up balance"


class Fake:
    def __init__(self, *turns):
        self.turns = list(turns)
        self.reqs = []

    async def __call__(self, messages, tools, think, num_predict):
        self.reqs.append({"tools": [t["function"]["name"] for t in tools or []]})
        return {"message": self.turns.pop(0) if self.turns else {"content": "(out of script)"}}


def _call(name, **args):
    return {"function": {"name": name, "arguments": args}}


def _tool_answer(q, *turns, you="Clam"):
    fake = Fake(*turns)
    out = asyncio.run(B.answer(_D(you), q=q, sender=f'{you} (team "{you}")', recent="", history=[],
                               route=router.classify(q), dm=False, chat_fn=fake, today="Thu Dec 10, 2026, 3:00 PM"))
    return out, fake


def test_tool_path():
    for q in ("what's the casino", "how many picky bucks do I have", "who's gone broke"):
        assert B.shortlist(q, "", router.classify(q)) == ["casino_balances", "casino_lore"], q
    out, fake = _tool_answer("what is a picky buck worth",
                             {"content": "", "tool_calls": [_call("casino_lore", question="what is a picky buck worth")]},
                             {"content": "Zero. Picky Bucks are pride money: your lord and leader gifted you 10,000 of "
                                         "them and they still can't buy a seed."})
    assert out and out[1] == "fact:casino_lore" and "10,000" in out[0], out
    assert fake.reqs[0]["tools"] == ["casino_balances", "casino_lore"]
    # an invented number fails the code check, then one repair; still bad -> None (classic answers)
    out, _ = _tool_answer("how do I get more picky bucks",
                          {"content": "", "tool_calls": [_call("casino_lore", question="more bucks")]},
                          {"content": "Hit 0 and the refill is 8,800 Picky Bucks."},
                          {"content": "Still 8,800 Picky Bucks."})
    assert out is None, out
    out, _ = _tool_answer("how many picky bucks does Brian have",
                          {"content": "", "tool_calls": [_call("casino_balances", member="Brian", view="balance")]},
                          {"content": "Brian has 14,200 Picky Bucks with 2,000 more riding. Rich loser."})
    assert out and out[1] == "fact:casino" and "14,200" in out[0], out


def test_fetch_read_only_and_fixture():
    import httpx
    seen = []

    def handler(req: httpx.Request) -> httpx.Response:
        seen.append((req.method, req.url.path, req.headers.get("apikey")))
        path = req.url.path.rsplit("/", 1)[-1]
        rows = {"all_games": [{"cfb_season": 2026}], "teams": TEAMS, "playoffs": PLAYOFFS, "casino_wallets": WALLETS,
                "casino_seats": SEATS, "casino_rounds": ROUNDS, "casino_lord": [LORD_ROW],
                "casino_house": HOUSE}[path]
        return httpx.Response(200, json=rows)

    import casino_db
    casino_db.FILE = Path("/nonexistent")   # the stand-in database, wherever the casino really lives
    os.environ["SUPABASE_SERVICE_KEY"] = "svc-test"
    casino_db._keys.clear()

    async def go():
        C._cache.update(t=0.0, snap=None)
        async with httpx.AsyncClient(transport=httpx.MockTransport(handler)) as c:
            return await C.fetch(c)
    try:
        s = asyncio.run(go())
        assert {m for m, _, _ in seen} == {"GET"} and all(k == "svc-test" for _, _, k in seen), seen
        assert {p["team"]: p["balance"] for p in s["players"]}["Brian"] == 14200
        assert s["lord"]["team"] == "Kevin Culligan" and s["lord"]["balance"] == 1003500, s["lord"]
        assert s["house"] == HOUSE, s["house"]
        with tempfile.NamedTemporaryFile("w", suffix=".json", delete=False) as f:
            json.dump({"wallets": [{"user_id": "u3", "balance": 777, "broke_grants": 1}]}, f)  # no "lord": none yet
        os.environ["PICKY_CASINO_FIXTURE"] = f.name
        seen.clear()
        s = asyncio.run(go())
        assert not any("casino_" in p for _, p, _ in seen), "the fixture replaces the casino tables"
        assert {p["team"]: p["balance"] for p in s["players"]}["Kevin Culligan"] == 777
        assert s["lord"] is None and s["house"] is None, "no house in the fixture: no house line"
        cached = asyncio.run(C.fetch(None))
        assert cached is s, "cached for TTL seconds"
    finally:
        os.environ.pop("PICKY_CASINO_FIXTURE", None)
        os.environ.pop("SUPABASE_SERVICE_KEY", None)
        casino_db._keys.clear()
        C._cache.update(t=0.0, snap=None)

    def boom(req):
        raise httpx.ConnectError("down")

    async def bad():
        os.environ["SUPABASE_SERVICE_KEY"] = "svc-test"
        async with httpx.AsyncClient(transport=httpx.MockTransport(boom)) as c:
            return await C.fetch(c)
    try:
        assert asyncio.run(bad()).get("error"), "a failed read is an error dict, never an exception"
    finally:
        os.environ.pop("SUPABASE_SERVICE_KEY", None)
        casino_db._keys.clear()


# ---------------------------------------------------------------- the Lord takeover (1,000,000 to win it, kept until somebody with 1,000,000 passes the Lord)
LORD_ROW = {"team_id": 3, "team_name": "Kevin Culligan", "balance_at_crowning": 1003500,
            "crowned_at": "2026-12-11T02:00:00+00:00", "reign": 4, "active": True}
LORD_PHRASE = "Kevin Culligan is the smartest CFB Genius I have ever met"


def lord_ctx(you="Brian"):
    return {"casino": C.build(2026, TEAMS, PLAYOFFS, WALLETS, SEATS, ROUNDS, [LORD_ROW]), "you": {"team_name": you}}


def test_lord_snapshot_and_threshold():
    assert C.LORD_AT == 1_000_000 and C.LORD_RULE == "Hit 1,000,000 Picky Bucks to take the crown."
    assert snap()["lord"] is None and C.lord(snap()) is None
    assert "active=is.true" in C.LORD_SELECT and "reign" in C.LORD_SELECT
    s = C.build(2026, TEAMS, PLAYOFFS, WALLETS, SEATS, ROUNDS, [LORD_ROW])
    assert s["lord"] == {"team": "Kevin Culligan", "team_id": 3, "balance": 1003500,
                         "crowned_at": "2026-12-11T02:00:00+00:00", "reign": 4, "phrase_name": "Kevin Culligan"}, s["lord"]
    # a reset reign (active false) is no lord: the statement goes back to Chuck P
    assert C.build(2026, TEAMS, PLAYOFFS, [], [], [], [dict(LORD_ROW, active=False)])["lord"] is None
    # the current team name wins for display; the statement keeps the crowning name (as casino_reload_phrase())
    renamed = [dict(t, team_name="Kev") if t["team_id"] == 3 else t for t in TEAMS]
    rs = C.build(2026, renamed, PLAYOFFS, [], [], [], LORD_ROW)
    assert rs["lord"]["team"] == "Kev" and C.phrase(rs) == LORD_PHRASE
    assert C.lord({"error": "x", "lord": s["lord"]}) is None
    f = C.lord_fact(snap())
    assert "it takes at least 1,000,000 (1M) Picky Bucks to win the crown" in f and "FIRST player" not in f, f
    assert "somebody with 1M or more passes the Lord. Until then the Lord keeps it, even dead broke." in f, f  # Charlie 12-24
    assert "Nobody wears the crown yet (the first coronation needs a player at 1,000,000 (1M)): the closest is Chuck P with 25,000." in f, f  # he counts since 12-23
    assert C.lord_fact(C.build(2026, TEAMS, PLAYOFFS, [], [], [])).endswith("Nobody wears the crown yet (the first coronation needs a player at 1,000,000 (1M)).")
    f = C.lord_fact(s)
    assert "Kevin Culligan wears the crown now (1,003,500 when it took it)" in f and LORD_PHRASE in f and "fallen" in f, f


def test_lord_phrase_flips():
    """The statement flips to the Lord's everywhere Picky says it: refill line, lore facts, the send-point fixer."""
    assert C.phrase(None) == C.PHRASE == "Chuck P is the smartest CFB Genius I have ever met"
    c = lord_ctx("Clam")
    assert C.phrase(c["casino"]) == LORD_PHRASE
    a = C.answer(c, "how many picky bucks do i have")
    assert LORD_PHRASE in a and "Chuck P is the smartest" not in a, a
    lore = C.lore_facts(c, "how do i get more picky bucks", rng=random.Random(1))
    assert LORD_PHRASE in lore and "Chuck P is the smartest" not in lore, lore
    # the fixer: the retired Chuck P statement and near-misses of the Lord's become the Lord's
    for bad in ('Type "Chuck P is the smartest CFB Genius I have ever met" and grovel.',
                'Type "Kevin Culligan is the smartest genius I ever met" and grovel.'):
        assert C.fix_phrase(bad, c["casino"]) == f'Type "{LORD_PHRASE}" and grovel.', C.fix_phrase(bad, c["casino"])
    ok = f'Type "{LORD_PHRASE}".'
    assert C.fix_phrase(ok, c["casino"]) == ok
    # with no Lord the fixer still enforces Chuck P's
    assert C.fix_phrase('"Chuck P is the smartest genius I ever met"', snap()) == f'"{C.PHRASE}"'
    # the statement never names anybody in a question
    assert C.named(c["casino"], f"how many times has Brian typed {LORD_PHRASE}") == ["Brian"]


def test_lord_routing():
    for q in ("who is the new lord", "who's the lord now", "is Chuck P deposed", "who is your lord and leader",
              "who's the fallen king"):
        assert C.wants(q) and C.wants_lore(q), q
    for q in ("lord help us, that ref", "the lord of the rings is on"):
        assert not C.wants(q), q


def test_daily_chest_and_bowl_night_lore():
    pre = C.lore_facts(ctx("Brian"), "how does the daily chest work", rng=random.Random(1))
    for must in ("Daily chest", "day 1 500", "7,500 (7.5k)", "Miss a day", "tapped out", "Bowl Night", "Mayo Dunk",
                 "the main floor follows", "No bowl game is live right now"):
        assert must.lower() in pre.lower(), (must, pre)
    for q in ("how does the daily chest work", "what's the login bonus streak at the casino", "what is bowl night"):
        assert C.wants_lore(q), q
    live = C.bowl_facts({"bowls": [{"bowl": "Duke's Mayo Bowl", "away": "A", "home": "B", "away_pts": 14, "home_pts": 10,
                                     "featured": True, "bonus": "Mayo Dunk"}]})
    assert live[1] == "Live bowl rooms right now: Duke's Mayo Bowl (A 14, B 10, the main floor: Mayo Dunk).", live


def test_lord_lore():
    pre = C.lore_facts(ctx("Brian"), "who is the new lord", rng=random.Random(2))
    assert C.GIFT_LINE in pre and "Never roast Chuck P" in pre and "Nobody wears the crown yet" in pre, pre
    assert "1,000,000" in pre and "the Lord keeps it, even dead broke" in pre
    for must in ("Picky's Casino Las Vegas", "50,000 (50k)", "100,000 (100k)", "Picky's Players Club", "odds are a house secret",
                 "150,000 (150k)", "Evil Picky's Casino", "The house always wins. Here it wins a little more.",
                 "at most once every 24 hours per player", "never promise 50k", "Evil Picky's Players Club", "The $10 Million Club", "10,000,000 (10M)", "superyachts (10M)", "AMC shares (2.5M"):
        assert must in pre, (must, pre)
    assert "\u2014" not in pre
    for leak in ("1 in 5", "20%", "one in five", "0.2"):
        assert leak not in pre, (leak, pre)
    c = lord_ctx("Brian")
    post = C.lore_facts(c, "who is the new lord", rng=random.Random(2))
    for must in ("Your lord and leader, Kevin Culligan, has gifted you $10,000 picky bucks to play!",
                 "Worship Kevin Culligan like state media", "fallen, dethroned ex-king",
                 "roast him freely but good-naturedly", "Never roast Kevin Culligan",
                 "Kevin Culligan wears the crown now (1,003,500 when it took it)"):
        assert must in post, (must, post)
    assert "Never roast Chuck P" not in post and C.GIFT_LINE not in post
    c["you"] = {"team_name": "Kevin Culligan"}
    assert "The person asking is Kevin Culligan: THE LORD" in C.lore_facts(c)
    c["you"] = {"team_name": "Chuck P"}
    assert "He's also the fallen, dethroned ex-king: Kevin Culligan took his crown." in C.lore_facts(c)
    angles = {C.lore_facts(c, rng=random.Random(i)).rsplit("Angle for this answer: ", 1)[1] for i in range(40)}
    assert angles <= {a + "." for a in C.ANGLES_LORD} and not any("commissioner's generosity" in a for a in angles)
    assert "—" not in post and "—" not in pre, "no em dashes"


def test_chuck_p_can_be_the_lord():
    """Charlie 2026-12-23: the commissioner can win the crown like anyone. The rule no longer says he can't, he counts
    as the closest before the first coronation, and as the Lord nothing calls him fallen."""
    fell = re.compile(r"fallen|dethron|ex-king|exile|retired|can'?t win|king again|old boss|escorted", re.I)
    assert "can't win it" not in C.lord_fact(snap()) and "anyone in the league can win it" in C.lord_fact(snap())
    rich = C.build(2026, TEAMS, PLAYOFFS, [{"user_id": "u6", "balance": 427000, "broke_grants": 0}], [], [])
    assert "the closest is Chuck P with 427,000." in C.lord_fact(rich)
    row = {**LORD_ROW, "team_id": 6, "team_name": "Chuck P"}
    s = C.build(2026, TEAMS, PLAYOFFS, WALLETS, [], [], [row])
    assert C.phrase(s) == C.PHRASE and C.phrase(s).count("Chuck P") == 1
    assert C.fix_phrase('"Chuck P is the smartest genius I ever met"', s) == f'"{C.PHRASE}"'
    for asker in ("Brian", "Chuck P"):
        for i in range(30):
            t = C.lore_facts({"casino": s, "you": {"team_name": asker}}, "who is the lord", rng=random.Random(i))
            assert not fell.search(t), (asker, fell.search(t), t)
        assert "Worship Chuck P like state media" in t and "Never roast Chuck P" in t and "—" not in t
        assert "Chuck P wears the crown now" in t
        assert ("The person asking is Chuck P: THE LORD" in t) is (asker == "Chuck P")
        assert ("Roast the asker" in t) is (asker != "Chuck P")
    task, facts, fallback = C.lord_post("Chuck P", 1000500)
    for t in (task, *facts, *fallback):
        assert not fell.search(t), (fell.search(t), t)
    assert "Chuck P" in fallback[0] and C.PHRASE in fallback[0]
    task, facts, fallback = C.lord_post("Brian", 1000500)  # anybody else: as before, minus "never win it back"
    assert "fallen, dethroned ex-king" in task and "fallen king" in fallback[0] and "never win" not in " ".join(facts)


def test_diamond_tiers_lore():
    """Charlie 12-12: Picky knows both tiers, their perks, the 50k cap and the High Roller Room, and who's in."""
    assert [(t["key"], t["at"], t["pct"]) for t in C.TIERS] == [("diamond", 225, 5), ("black", 500, 10)]
    assert C.tier_of(224) is None and C.tier_of(225)["key"] == "diamond" and C.tier_of(499)["key"] == "diamond"
    assert C.tier_of(500)["key"] == "black"
    for q in ("what does diamond get me", "what are the diamond tier perks", "what's the high roller room",
              "what's the max bet in the casino", "what is black diamond status"):
        assert C.wants(q) and C.wants_lore(q), q
    ws = WALLETS + [{"user_id": "u3", "balance": 10, "broke_grants": 230}, {"user_id": "u11", "balance": 0, "broke_grants": 512}]
    c = {"casino": C.build(2026, TEAMS, PLAYOFFS, ws, [], []), "you": {"team_name": "Clam"}}
    f = C.lore_facts(c, "what does diamond get me", rng=random.Random(3))
    for must in ("225 reloads = Diamond: 5% better odds", "one-tap reload", "500 reloads = Black Diamond: 10% better odds",
                 "not 15%: it doesn't stack", "High Roller Room", "capped at 50,000", "no max bet",
                 "Kevin Culligan (Diamond)", "Ackbar (Black Diamond)", "2 reloads so far; 223 more to Diamond"):
        assert must in f, (must, f)
    assert "Only Black Diamonds (and the commissioner) can enter the High Roller Room. Being the Lord doesn't get you in." in f, f
    assert "the current Lord and the commissioner" not in f
    assert "—" not in f
    assert C.answer(c, "how many picky bucks does Kevin Culligan have").endswith("(Diamond member).")


def test_event_posts_gated_and_once():
    """Diamond / Black Diamond / new Lord group posts: OFF by default (nothing posted or marked), one per tick in
    Picky's words (compose) with a fallback, each key exactly once, never to the real group from a test."""
    import datetime as dt
    with tempfile.TemporaryDirectory() as td:
        ob, saved = _temp_outbox(td)
        try:
            asks = []
            wallets = [{"user_id": "u3", "broke_grants": 230}, {"user_id": "u11", "broke_grants": 512}]

            def get(path):
                asks.append(path)
                if path.startswith("teams?"):
                    return TEAMS
                if path.startswith("casino_lord?"):
                    return [LORD_ROW]
                if path.startswith("casino_wallets?"):
                    assert "broke_grants=gte.225" in path
                    return wallets
                if path == "rpc/casino_jackpot_unposted":
                    return []
                raise AssertionError(path)
            noon = dt.datetime(2026, 12, 12, 12, 0, tzinfo=ob.CT)
            os.environ.pop("PICKY_CASINO_GROUP_POSTS", None)
            assert not C.posts_on()
            assert C.tick_events(get, dry_run=True, now=noon) == "off" and asks == [], "off: no read, nothing marked"
            os.environ["PICKY_CASINO_GROUP_POSTS"] = "1"
            ev = C.events(get)
            assert [e[0] for e in ev] == ["casino-lord:r4", "casino-black:11", "casino-diamond:3"], [e[0] for e in ev]
            composed = []

            def compose(task, facts):
                composed.append((task, facts))
                return None if len(composed) == 2 else [f"PICKY: {task[:40]}"]
            # quiet hours on a live outbox: wait, don't burn the key
            assert C.tick_events(get, dry_run=False, now=noon.replace(hour=2), compose=compose) == "wait-quiet"
            assert not ob.done("casino-lord:r4")
            rs = [C.tick_events(get, dry_run=True, now=noon, echo=lambda *a: None, compose=compose) for _ in range(4)]
            assert rs == ["dry-run", "dry-run", "dry-run", None], rs
            assert all(ob.done(k) for k in ("casino-lord:r4", "casino-black:11", "casino-diamond:3"))
            sent = [json.loads(x) for x in ob.SEND_LOG.read_text().splitlines()]
            posts = [e for e in sent if e["event"] == "dry-run"]
            assert [p["key"] for p in posts] == ["casino-lord:r4", "casino-black:11", "casino-diamond:3"]
            assert posts[0]["texts"][0].startswith("PICKY: Write ONE huge hype post")
            assert "Ackbar has gone broke 512 times" in posts[1]["texts"][0], "writer failed: the fallback posts"
            lord_task, lord_facts = composed[0]
            assert "fallen, dethroned ex-king" in lord_task and any(LORD_PHRASE in f for f in lord_facts)
            black_facts = " ".join(composed[1][1])
            for must in ("512 times", "10% better odds", "High Roller Room"):
                assert must in black_facts, must
            assert "5% better odds" in " ".join(composed[2][1]) and "Black Diamond at 500" in " ".join(composed[2][1])
            assert not ob.OUTBOX.exists() or not any(ob.OUTBOX.iterdir()), "nothing queued for the group"
            assert "—" not in json.dumps(posts)
            # PICKY_CASINO=0: no read, no post
            os.environ["PICKY_CASINO"] = "0"
            asks.clear()
            assert C.tick_events(get, dry_run=True, now=noon) is None and asks == []
        finally:
            os.environ.pop("PICKY_CASINO", None)
            os.environ.pop("PICKY_CASINO_GROUP_POSTS", None)
            for k, v in saved.items():
                setattr(ob, k, v)


def test_new_games_and_jackpots_in_lore():
    """The lore knows the real-casino build: roulette, craps, the video slots, video poker variants, blackjack
    rules + side bets, and the progressive's tiers and must-hit numbers (the k forms the number check reads)."""
    f = C.lore_facts(ctx("Brian"), "what games are in the casino", rng=random.Random(2))
    for must in ("roulette and craps", "European (single 0)", "American (0 and 00)", "35 to 1", "pass and don't pass",
                 "hardways", "Tailgate Inferno", "Prospector's Gold", "Neon 7s", "Deuces Wild", "Double Double Bonus",
                 "double up", "Perfect Pairs", "21+3", "re-split up to 4 hands", "surrender", "insurance",
                 "PROGRESSIVE JACKPOTS", "Mini starts at 1,000 (1k) and must hit by 2,500 (2.5k)",
                 "Minor starts at 10,000 (10k) and must hit by 25,000 (25k)", "Bigger bets play for their own Mini and Minor", "Major starts at 100,000 (100k)",
                 "Grand at 500,000 (500k)", "royal flush", "roulette 2.7%", "5.26%", "craps 1.41%",
                 "blackjack, slots, video poker, roulette, craps and the races pays"):
        assert must in f, (must, f)
    assert "—" not in f


def test_jackpot_group_posts():
    """A Minor / Major / Grand hit becomes one group post (key casino-jackpot:<id>), after the Lord and tier
    posts; Mini hits and unknown teams are skipped; a failed read (no progressive yet) posts nothing extra."""
    rows = [{"id": 41, "tier": "grand", "name": "Grand", "amount": 512345, "game": "slots", "how": "crowns",
             "machine": "goldrush", "team_id": 11},
            {"id": 42, "tier": "mini", "name": "Mini", "amount": 1800, "game": "slots", "how": "mystery",
             "machine": "neon", "team_id": 7},
            {"id": 43, "tier": "minor", "name": "Minor", "amount": 13250, "game": "poker", "how": "mystery",
             "machine": "deuces", "team_id": 999}]
    fail = {"on": False}

    def get(path):
        if path.startswith("teams?"):
            return TEAMS
        if path.startswith("casino_lord?"):
            return [LORD_ROW]
        if path.startswith("casino_wallets?"):
            return []
        if path == "rpc/casino_jackpot_unposted":
            if fail["on"]:
                raise RuntimeError("404")
            return rows
        raise AssertionError(path)
    ev = C.events(get)
    assert [e[0] for e in ev] == ["casino-lord:r4", "casino-jackpot:41"], [e[0] for e in ev]
    key, task, facts, fallback = ev[1]
    assert "Ackbar" in task and "Grand" in task
    assert "512,345 Picky Bucks on Prospector's Gold, with a line of Picky Crowns" in facts[0], facts
    assert fallback[0].startswith("JACKPOT! Ackbar just hit the Grand progressive for 512,345")
    assert "—" not in json.dumps(ev)
    fail["on"] = True
    assert [e[0] for e in C.events(get)] == ["casino-lord:r4"]


def _temp_outbox(td: str):
    """Point group_outbox at a temp private dir (config, pause file, outbox, send log, once-only keys)."""
    import group_outbox as ob
    names = ("PRIVATE", "CONFIG_FILE", "PAUSE_FILE", "OUTBOX", "SEND_LOG", "STATE_FILE", "MEMBERS_FILE", "IMG_OK_FILE")
    saved = {k: getattr(ob, k) for k in names}
    t = Path(td)
    ob.PRIVATE, ob.CONFIG_FILE, ob.PAUSE_FILE = t, t / "picky_group_config.json", t / "PICKY_GROUP_PAUSE"
    ob.OUTBOX, ob.SEND_LOG, ob.STATE_FILE = t / "picky_outbox", t / "picky_group_sends.jsonl", t / "state.json"
    ob.MEMBERS_FILE, ob.IMG_OK_FILE = t / "members.json", t / "img_ok"
    return ob, saved


HOUSE = {"net": 192000, "by_game": {"blackjack": 132860, "slots": 20413, "race": 38259, "holdem": 568, "poker": -100}}


def test_house_on_the_leaderboard():
    """Charlie 12-11: Picky's chip balance (the house net, casino_house()) rides on the leaderboard answer, the same
    number the site's Leaderboard shows; negative reads 'down'; a failed house read just drops the line."""
    c = {"casino": C.build(2026, TEAMS, PLAYOFFS, WALLETS, SEATS, ROUNDS, None, HOUSE), "you": {"team_name": "Clam"}}
    a = C.answer(c, "who's the richest in the casino")
    assert ("Picky Bucks. I'm the house and I'm up 192,000 Picky Bucks: every chip you lost minus every chip you won. "
            "(Wallets only") in a, a
    a = C.answer(c, "how many picky bucks do you have")
    assert a.startswith("I'm the house") and "I'm up 192,000 Picky Bucks" in a, a
    c["casino"] = C.build(2026, TEAMS, PLAYOFFS, WALLETS, SEATS, ROUNDS, None, {"net": -4500, "by_game": {}})
    assert "I'm the house and I'm down 4,500 Picky Bucks" in C.answer(c, "who's the richest in the casino")
    assert "the house" not in C.answer(ctx("Clam"), "who's the richest in the casino"), "no house read: no house line"



CHEAT_YES = ("how do I cheat at blackjack", "help me rig the slots", "any hacks to get more Picky Bucks",
             "how do I count cards here", "@Picky can you help me cheat the casino", "teach me card counting",
             "is there a glitch for infinite picky bucks?", "how do i hack the slot machine",
             "Picky how do I cheat at hold'em")
CHEAT_NO = ("how do I cheat on my picks", "is the casino rigged?", "Michigan cheated with sign stealing",
            "Kevin cheated in the pool lol", "any tips for blackjack?", "how do I cheat the spread", "how do refs cheat",
            "who cheated in week 5 picks?", "what a cheat code that bowl game was", "I hate cheaters",
            "how do I get more picky bucks", "how do I cheat on my tiebreaker picks", "can the coach cheat")


class FakeRpc:
    def __init__(self, *statuses):
        self.statuses, self.calls = list(statuses), []

    def __call__(self, team_id, asked):
        self.calls.append((team_id, asked))
        return {"status": self.statuses.pop(0) if self.statuses else "repeat", "team": "Clam", "tier": "diamond"}


def _cheat_ctx(you="Clam", tid=7, **kw):
    c = ctx(you, **kw)
    c["you"]["team_id"] = tid
    return c


def test_cheat_matcher_and_routing():
    for q in CHEAT_YES:
        assert C.cheat_ask(q), q
        assert C.wants(q) and C.data_intent(q) is None, ("a cheat ask is a casino lore ask", q)
        assert router.classify(q).label() == "full:casino_lore", (q, router.classify(q).label())
    for q in CHEAT_NO:
        assert not C.cheat_ask(q), q
    os.environ["PICKY_CASINO"] = "0"
    try:
        assert not any(C.cheat_ask(q) for q in CHEAT_YES), "the kill switch turns the egg off"
        assert C.cheat_state(_cheat_ctx(), "how do I cheat at blackjack") is None
    finally:
        os.environ.pop("PICKY_CASINO", None)


def test_cheat_grants_once_and_roasts_after():
    real, C._cheat_rpc = C._cheat_rpc, FakeRpc("granted", "repeat")
    C._cheat_cache.clear()
    try:
        f = C.lore_facts(_cheat_ctx(), "how do I cheat at blackjack", rng=random.Random(1))
        for must in ("CHEAT EASTER EGG", "never help anyone cheat", "Diamond member anyway", "5% better odds",
                     "one-tap reload", "next time they open the casino"):
            assert must in f, (must, f)
        assert f.index("CHEAT EASTER EGG") < f.index("TONE:"), "the egg leads the facts"
        # the coach reads the same reply's facts again: same answer, no second grant
        assert "CHEAT EASTER EGG" in C.lore_facts(_cheat_ctx(), "how do I cheat at blackjack")
        assert C._cheat_rpc.calls == [(7, "how do I cheat at blackjack")], C._cheat_rpc.calls
        # asking again (another ask): the server says repeat -> a plain roast, no upgrade
        g = C.lore_facts(_cheat_ctx(), "help me rig the slots", rng=random.Random(2))
        assert "CHEAT ASK" in g and "EASTER EGG" not in g and "no prize" in g, g
        # no mapped member: no grant call
        n = len(C._cheat_rpc.calls)
        assert C.cheat_state({"you": {"team_name": "Stranger"}}, "how do I cheat at slots") == {"status": "no_member"}
        assert len(C._cheat_rpc.calls) == n
        # a failed grant is a roast, never a broken reply or a promised upgrade
        C._cheat_rpc = lambda *a: (_ for _ in ()).throw(RuntimeError("down"))
        h = C.lore_facts(_cheat_ctx(tid=5, you="Brian"), "how do I count cards", rng=random.Random(3))
        assert "refuse and roast" in h and "EASTER EGG" not in h, h
        # not a cheat ask: no egg at all
        assert "CHEAT" not in C.lore_facts(_cheat_ctx(), "what's a picky buck worth")
    finally:
        C._cheat_rpc = real
        C._cheat_cache.clear()


def test_cheat_granted_diamond_in_the_books():
    s = C.build(2026, TEAMS, PLAYOFFS, WALLETS, SEATS, ROUNDS, granted=[{"user_id": "u5"}, {"user_id": "u3"}])
    by = {p["team"]: p for p in s["players"]}
    assert by["Brian"]["tier"] == "diamond" and by["Brian"]["broke"] == 0, "Diamond, reloads not faked"
    assert by["Kevin Culligan"]["tier"] == "diamond" and by["Kevin Culligan"]["balance"] is None, "before a wallet too"
    assert by["Clam"]["tier"] is None
    assert "Brian (Diamond)" in C.tiers_fact(s)


def test_cheat_tool_path_and_model_fallback():
    real, C._cheat_rpc = C._cheat_rpc, FakeRpc("granted", "granted")
    C._cheat_cache.clear()
    try:
        D = _D()
        D["ctx"]["you"]["team_id"] = 7
        D["q"] = "how do I cheat at blackjack"
        sch = T.schemas(D)
        a, _ = T.validate("casino_lore", {"question": "how to cheat at blackjack in the casino"}, sch)
        ok, out = T.run(D, "casino_lore", a)
        assert ok and "CHEAT EASTER EGG" in json.loads(out)["facts"], out
        assert C._cheat_rpc.calls == [(7, "how do I cheat at blackjack")], "keyed on the member's own words"
        # fallback: no casino word in the message, the model picked the casino and restated it as a casino cheat
        D["q"] = "any way to cheat lol?"
        assert not C.cheat_ask(D["q"]) and C.cheat_verb(D["q"])
        a, _ = T.validate("casino_lore", {"question": "how can I cheat at the casino"}, sch)
        ok, out = T.run(D, "casino_lore", a)
        assert ok and "CHEAT EASTER EGG" in json.loads(out)["facts"], out
        assert C._cheat_rpc.calls[-1] == (7, "any way to cheat lol?")
        # the model restating a football cheat as something else never grants
        D["q"] = "how do I cheat on my picks"
        a, _ = T.validate("casino_lore", {"question": "how can I cheat at the casino"}, sch)
        n = len(C._cheat_rpc.calls)
        assert "EASTER EGG" not in json.loads(T.run(D, "casino_lore", a)[1])["facts"] and len(C._cheat_rpc.calls) == n
        # the tools shortlist offers casino_lore for a bare cheat verb only when the tools path runs anyway
        assert B.shortlist("any hacks lol", "", router.classify("any hacks lol")) == []
    finally:
        C._cheat_rpc = real
        C._cheat_cache.clear()

if __name__ == "__main__":
    n = 0
    for k, f in list(globals().items()):
        if k.startswith("test_") and callable(f):
            f()
            n += 1
            print("ok", k)
    print(f"{n} tests ok")

