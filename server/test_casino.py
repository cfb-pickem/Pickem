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
                 "95.7%", "horse racing 10-15%", "hold'em 0%", "no rake"):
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
    assert "made the playoffs" in C.answer(c, "Ackbar casino balance?"), "a playoff team is locked out"
    a = C.answer(ctx("Ackbar"), "what's my balance")
    assert a.startswith("You made the playoffs, so you can't get in"), a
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
    assert C.answer(c, "who can play in the casino") == ("Everyone who missed the playoffs gets in, plus Chuck P by "
                                                         "commissioner override. Locked out (playoff teams): Ackbar.")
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
                 "Chuck P (the commissioner) by override", "Locked out this season: Ackbar",
                 "The person asking is Ackbar, a playoff team: locked out", "TONE:", "Never roast Chuck P"):
        assert must in f, (must, f)
    assert "The person asking is Brian: missed the playoffs, so he's in. He hasn't opened it yet" in \
        C.lore_facts(ctx("Brian", wallets=[]))
    assert "he gets in by override even though he made the playoffs" in C.lore_facts(ctx("Chuck P"))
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
                          {"content": "Hit 0 and the refill is 5,000 Picky Bucks."},
                          {"content": "Still 5,000 Picky Bucks."})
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

    os.environ["SUPABASE_SERVICE_KEY"] = "svc-test"
    C._key.clear()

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
        C._key.clear()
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
        C._key.clear()


# ---------------------------------------------------------------- the new Lord (first wallet to 1,000,000)
LORD_ROW = {"team_id": 3, "team_name": "Kevin Culligan", "balance_at_crowning": 1003500,
            "crowned_at": "2026-12-11T02:00:00+00:00"}


def test_lord_snapshot_and_threshold():
    assert C.LORD_AT == 1_000_000 and C.LORD_RULE == "First to 1,000,000 Picky Bucks becomes the new Lord."
    assert snap()["lord"] is None and C.lord(snap()) is None
    s = C.build(2026, TEAMS, PLAYOFFS, WALLETS, SEATS, ROUNDS, [LORD_ROW])
    assert s["lord"] == {"team": "Kevin Culligan", "team_id": 3, "balance": 1003500,
                         "crowned_at": "2026-12-11T02:00:00+00:00"}, s["lord"]
    # the current team name wins over the name stored at the crowning
    renamed = [dict(t, team_name="Kev") if t["team_id"] == 3 else t for t in TEAMS]
    assert C.build(2026, renamed, PLAYOFFS, [], [], [], LORD_ROW)["lord"]["team"] == "Kev"
    assert C.lord({"error": "x", "lord": s["lord"]}) is None
    # the closest-to-the-line fact never counts the commissioner (Chuck P has 25,000, Brian 14,200)
    f = C.lord_fact(snap())
    assert "reaches 1,000,000 (1M, a million) Picky Bucks is crowned the new Lord" in f, f
    assert "Nobody has done it yet: the closest is Brian with 14,200." in f, f
    assert C.lord_fact(C.build(2026, TEAMS, PLAYOFFS, [], [], [])).endswith("Nobody has done it yet.")
    assert "It's done: Kevin Culligan hit 1,003,500 and is the new Lord" in C.lord_fact(s)


def test_lord_routing():
    for q in ("who is the new lord", "who's the lord now", "is Chuck P deposed", "who is your lord and leader"):
        assert C.wants(q) and C.wants_lore(q), q
    for q in ("lord help us, that ref", "the lord of the rings is on"):
        assert not C.wants(q), q


def test_lord_lore():
    pre = C.lore_facts(ctx("Brian"), "who is the new lord", rng=random.Random(2))
    assert C.GIFT_LINE in pre and "Never roast Chuck P" in pre and "Nobody has done it yet" in pre, pre
    assert "1,000,000" in pre and "First one ever only" in pre
    c = {"casino": C.build(2026, TEAMS, PLAYOFFS, WALLETS, SEATS, ROUNDS, [LORD_ROW]), "you": {"team_name": "Brian"}}
    post = C.lore_facts(c, "who is the new lord", rng=random.Random(2))
    for must in ("Your lord and leader, Kevin Culligan, has gifted you $10,000 picky bucks to play!",
                 "Hail Kevin Culligan like state media", "Chuck P is the deposed former lord: mock him freely",
                 "Never roast Kevin Culligan", "It's done: Kevin Culligan hit 1,003,500 and is the new Lord"):
        assert must in post, (must, post)
    assert "Never roast Chuck P" not in post and C.GIFT_LINE not in post
    c["you"] = {"team_name": "Kevin Culligan"}
    assert "The person asking is Kevin Culligan: THE NEW LORD" in C.lore_facts(c)
    c["you"] = {"team_name": "Chuck P"}
    assert "He's also the deposed former lord: Kevin Culligan took his crown." in C.lore_facts(c)
    angles = {C.lore_facts(c, rng=random.Random(i)).rsplit("Angle for this answer: ", 1)[1] for i in range(40)}
    assert angles <= {a + "." for a in C.ANGLES_LORD} and not any("commissioner's generosity" in a for a in angles)
    assert "\u2014" not in post and "\u2014" not in pre, "no em dashes"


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


def test_lord_announcement_once():
    import datetime as dt
    with tempfile.TemporaryDirectory() as td:
        ob, saved = _temp_outbox(td)
        try:
            asks, echoed = [], []

            def get(rows):
                def g(path):
                    asks.append(path)
                    return rows
                return g
            noon = dt.datetime(2026, 12, 11, 12, 0, tzinfo=ob.CT)
            assert C.tick_lord(get([]), dry_run=True, now=noon, echo=echoed.append) is None, "no lord: nothing"
            assert asks == [C.LORD_SELECT] and asks[0].startswith("casino_lord?select=")
            # quiet hours on a live outbox: wait, don't burn the key
            assert C.tick_lord(get([LORD_ROW]), dry_run=False, now=noon.replace(hour=2), echo=echoed.append) == \
                "wait-quiet"
            assert not ob.done("casino-lord:3")
            r1 = C.tick_lord(get([LORD_ROW]), dry_run=True, now=noon, echo=echoed.append)
            r2 = C.tick_lord(get([LORD_ROW]), dry_run=True, now=noon, echo=echoed.append)
            r3 = C.tick_lord(get([LORD_ROW]), dry_run=False, now=noon, echo=echoed.append)
            assert (r1, r2, r3) == ("dry-run", "dup", "dup"), (r1, r2, r3)
            assert ob.done(C.lord_key(3)) and C.lord_key(3) == "casino-lord:3"
            ev = [json.loads(x) for x in ob.SEND_LOG.read_text().splitlines()]
            posts = [e for e in ev if e["event"] == "dry-run"]
            assert len(posts) == 1 and posts[0]["kind"] == "announce" and posts[0]["key"] == "casino-lord:3", ev
            txt = posts[0]["texts"][0]
            assert txt == C.lord_post_texts("Kevin Culligan")[0] and len(txt) <= ob.config()["max_chars_long"]
            for must in ("Kevin Culligan", "1,000,000 Picky Bucks", "new Lord", "Chuck P, my former lord", "deposed",
                         "All hail Lord Kevin Culligan"):
                assert must in txt, (must, txt)
            assert "\u2014" not in txt, "no em dashes"
            assert not ob.OUTBOX.exists() or not any(ob.OUTBOX.iterdir()), "nothing queued for the group"
            # PICKY_CASINO=0: no read, no post
            os.environ["PICKY_CASINO"] = "0"
            asks.clear()
            assert C.tick_lord(get([LORD_ROW]), dry_run=True, now=noon) is None and asks == []
        finally:
            os.environ.pop("PICKY_CASINO", None)
            for k, v in saved.items():
                setattr(ob, k, v)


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


if __name__ == "__main__":
    n = 0
    for k, f in list(globals().items()):
        if k.startswith("test_") and callable(f):
            f()
            n += 1
            print("ok", k)
    print(f"{n} tests ok")

