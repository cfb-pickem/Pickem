"""
tool_brain (PICKY_ARCH=tools, 2026-12-05): shortlist sizes, banter -> no tools, schema validation with one error
round, number check in code + one repair, fallback (None) on bad calls / no tool result, byte-stable prefix,
never `format` with `tools`, the live num_ctx. Fake model, no network.

Run:  ./.venv/bin/python3 -I test_tool_brain.py
"""
from __future__ import annotations

import asyncio
import json
import os
import sys
from pathlib import Path

os.environ.setdefault("PICKY_LANE_CLF", "0")
HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
import chat  # noqa: E402
import router  # noqa: E402
import tool_brain as B  # noqa: E402
from test_picky_tools import league  # noqa: E402


def call(name, **args):
    return {"function": {"name": name, "arguments": args}}


class Fake:
    """Scripted model: each turn returns the next message; records every request."""

    def __init__(self, *turns):
        self.turns = list(turns)
        self.reqs = []

    async def __call__(self, messages, tools, think, num_predict):
        self.reqs.append({"messages": json.loads(json.dumps(messages)), "tools": tools, "think": think})
        m = self.turns.pop(0) if self.turns else {"content": "(out of script)"}
        return {"message": m}


def run(q, fake, who="Delta", history=None):
    route = router.classify(q)
    return asyncio.run(B.answer(league(), q=q, sender=who, recent="", history=history or [], route=route, dm=False,
                                chat_fn=fake, today="Sat Dec 5, 2026, 9:00 PM"))


def test_shortlist_sizes():
    B._MEMBERS = ["Alpha", "Bravo", "Delta", "Echo"]
    for q in ("how many tiebreaker slots are left?", "if Indiana wins 27-13 is that a push?", "who went 4-0 in week 13?",
              "what's the buy-in?", "what does Delta need to make the playoff?", "who's in first?"):
        s = B.shortlist(q, "", router.classify(q))
        assert 3 <= len(s) <= 6, (q, s)
        assert s == [t for t in B.picky_tools.ORDER if t in s], "canonical order"
    for q in ("picky you suck", "lol", "good morning picky"):
        assert B.shortlist(q, "", router.classify(q)) == [], q
    assert "get_tiebreakers" in B.shortlist("what are the odds I go 5 for 5 on slots?", "", router.classify("slots"))


def test_shortlist_postseason():
    """12-06: season-end asks reach the postseason tools (<= 6 tools); playoff mode swaps the dead regular-season
    scenarios for the money race; league seeds vs CFP seeds."""
    B._MEMBERS = ["Alpha", "Bravo", "Delta", "Echo"]
    cases = [("what's the line on army navy and when is it", "get_army_navy", True),
             ("do we pick army navy", "get_army_navy", True),
             ("how many teams make the CFP and when's the first round", "get_cfp_bracket", True),
             ("who's the 5 seed in the cfp", "get_cfp_bracket", True),
             ("what bowl games are we picking", "get_postseason", True),
             ("when is the gasparilla bowl", "get_postseason", True),
             ("am I the 1 seed? and what do I win if I take the whole thing", "get_payouts", True),
             ("what does Delta need to win it all", "get_payouts", True),
             ("how much does 2nd place get", "get_payouts", True),
             ("what seed is Delta", "get_payouts", True)]
    for q, tool, pm in cases:
        s = B.shortlist(q, "", router.classify(q), playoff_mode=pm)
        assert tool in s and 3 <= len(s) <= 6, (q, s)
        assert s == [t for t in B.picky_tools.ORDER if t in s], "canonical order"
    q = "what does Delta need to make the playoff?"
    assert "playoff_scenarios" in B.shortlist(q, "", router.classify(q))
    s = B.shortlist(q, "", router.classify(q), playoff_mode=True)
    assert "playoff_scenarios" not in s and "get_payouts" in s, s
    q = "am I the 1 seed?"
    assert "get_cfp_bracket" not in B.shortlist(q, "", router.classify(q), playoff_mode=True)


def test_banter_no_tool_returns_none():
    f = Fake()
    assert run("picky you suck", f) is None and not f.reqs, "banter never reaches the tool model"


def test_happy_path_and_label():
    f = Fake({"content": "", "tool_calls": [call("check_cover", game="Indiana", away_score="13", home_score="27",
                                                 home_line="none", total_guesses="none")]},
             {"content": "No push. 27-13 means Indiana covers by 0.5 on the -13.5. Half-point lines, no pushes."})
    out = run("if Indiana wins 27-13 is that a push?", f)
    assert out and out[1] == "fact:cover" and "0.5" in out[0], out
    r0 = f.reqs[0]
    assert r0["think"] is True and r0["tools"] and 3 <= len(r0["tools"]) <= 6
    assert any(m["role"] == "tool" and "Indiana covers by 0.5" in m["content"] for m in f.reqs[1]["messages"])


def test_number_check_repair_then_fallback():
    turns = [{"content": "", "tool_calls": [call("get_tiebreakers", member="Delta")]},
             {"content": "You're 3 for 4 on slots, champ."},  # invented numbers
             {"content": "You're 1 for 1 on slots, champ."}]  # repaired from the tool
    out = run("what's my record on slots?", Fake(*turns))
    assert out and "1 for 1" in out[0], out
    turns = [{"content": "", "tool_calls": [call("get_tiebreakers", member="Delta")]},
             {"content": "You're 3 for 4 on slots."}, {"content": "Still 3 for 4."}]
    assert run("what's my record on slots?", Fake(*turns)) is None, "a reply still failing the check -> classic"


def test_invalid_calls_get_one_error_round():
    bad = {"content": "", "tool_calls": [call("get_member", member="OSU", week=0)]}
    f = Fake(bad, {"content": "", "tool_calls": [call("get_member", member="Delta", week=0)]},
             {"content": "Delta took UCLA and Georgia; Georgia hit."})
    out = run("what did Delta pick this week?", f)
    assert out, "a fixed second call goes through"
    err = [m for m in f.reqs[1]["messages"] if m["role"] == "tool"][0]["content"]
    assert "valid" in err and "Delta" in err, err
    assert run("what did Delta pick this week?", Fake(bad, bad, bad)) is None, "two bad turns -> classic"


def test_fanout_capped_and_repeats_refused():
    fan = {"content": "", "tool_calls": [call("get_member", member=m, week=13) for m in ("Alpha", "Bravo", "Delta",
                                                                                         "Echo", "Foxtrot", "Delta")]}
    f = Fake(fan, {"content": "", "tool_calls": [call("get_member", member="Alpha", week=13)]},
             {"content": "Echo went 1-0 in week 13."})
    out = run("who went 4-0 in week 13?", f)
    tools2 = [m for m in f.reqs[1]["messages"] if m["role"] == "tool"]
    assert len(tools2) == 6 and sum("at most" in m["content"] for m in tools2) == 2, tools2
    tools3 = [m for m in f.reqs[2]["messages"] if m["role"] == "tool"][6:]
    assert "already answered" in tools3[0]["content"], tools3


def test_no_tool_result_on_data_ask_is_none():
    assert run("who's in first?", Fake({"content": "Alpha, obviously, 41-18."})) is None


def test_prefix_byte_stable_and_request_shape():
    f1 = Fake({"content": "", "tool_calls": [call("get_standings", member="none")]}, {"content": "Alpha leads at 40-19."})
    f2 = Fake({"content": "", "tool_calls": [call("get_standings", member="none")]}, {"content": "Alpha, 40 points."})
    run("who's in first?", f1, who="Delta")
    run("who is in first place right now?", f2, who="Echo")
    assert f1.reqs[0]["messages"][0] == f2.reqs[0]["messages"][0], "system text must be byte-identical"
    assert json.dumps(f1.reqs[0]["tools"]) == json.dumps(f2.reqs[0]["tools"]), "same shortlist -> same tool bytes"
    assert "9:00" not in f1.reqs[0]["messages"][0]["content"], "no clock in the system text"


def test_real_request_body(monkey=None):
    seen = {}

    async def fake_call(make):
        class R:
            status_code = 200

            def raise_for_status(self):
                pass

            def json(self):
                return {"message": {"content": "ok"}}

        class C:
            def __init__(self, *a, **k):
                pass

            async def __aenter__(self):
                return self

            async def __aexit__(self, *a):
                pass

            async def post(self, url, json):
                seen.update(json)
                return R()
        orig = B.httpx.AsyncClient
        B.httpx.AsyncClient = C
        try:
            return await make()
        finally:
            B.httpx.AsyncClient = orig
    orig = B.ollama_gate.call
    B.ollama_gate.call = fake_call
    try:
        asyncio.run(B._chat([{"role": "user", "content": "x"}], [{"type": "function"}], True, 100))
    finally:
        B.ollama_gate.call = orig
    assert seen["stream"] is False and "format" not in seen and seen["tools"]
    assert seen["options"]["num_ctx"] == chat.OLLAMA_OPTIONS["num_ctx"], "the live num_ctx (no model reload)"
    assert seen["options"]["temperature"] <= 0.3 and seen["think"] is True
    assert seen["keep_alive"] == chat.OLLAMA_KEEP_ALIVE


def test_bad_numbers():
    B._MEMBERS = ["Alpha", "Bravo", "Delta", "Echo"]
    corpus = ("UCLA 14, Indiana 17 (Halftime; Indiana leads 17-14); line Indiana -13.5 / UCLA +13.5; Delta 1 for 1; "
              "Buy-in is $75")
    assert B.bad_numbers("UCLA's covering, Indiana up 17-14 on a 13.5 line, buy-in $75.", corpus) == []
    assert "21-14" in B.bad_numbers("Indiana up 21-14", corpus)
    assert B.bad_numbers("you're 1 for 1", corpus) == []


def test_number_check_whole_tokens():
    """12-06 eval catch: '1-1' passed as a substring of '21-14' / '11-1'. Pairs, spreads, money and plain numbers
    are whole tokens now."""
    corpus = "Texas Tech 33, Utah 34 (Final; Utah won 34-33) ... Delta 21-14 | Echo 11-1 | tie at -1 | 1 point left"
    assert B.bad_numbers("Texas Tech 1-1", corpus), "1-1 inside 21-14 / 11-1 / '1 ... -1' is not a match"
    assert B.bad_numbers("Delta is 1-1", corpus)
    assert B.bad_numbers("Indiana -3.5", "line Indiana -13.5") == ["-3.5"]
    assert B.bad_numbers("$7 buy-in", "Buy-in is $75") == ["$7"]
    assert B.bad_numbers("Utah won 34-33", corpus) == []
    assert B.bad_numbers("Utah won it 33-34", corpus) == [], "a reversed SCORE is the same score"
    assert B.bad_numbers("Echo is 1-11", corpus), "a reversed W-L record is a different record"


def test_wl_pair_needs_that_name():
    B._MEMBERS = ["Alpha", "Bravo", "Delta", "Echo"]
    corpus = "Records in week 14: Delta 1-1, Echo 2-0"
    assert B.bad_numbers("Delta went 1-1", corpus) == []
    assert B.bad_numbers("Echo went 1-1 this week", corpus) == ["Echo 1-1"], "a record no result gave Echo"


def test_you_records_on_other_tools_model():
    """12-07 Qwen4 arm (eval-v2 12-06: ev2-t03 "you're 1-3", rg-20261119-11 "you're already 2-1", rg-20261119-12
    "You're 1-3 this week"): Qwen writes "you" where gemma writes the name, so a pair that some OTHER member has in
    the results passed. A W-L stuck to "you" must be the sender's season record or that week's record. Only when the
    tool path runs on a model other than the live chat model: live gemma replies don't change."""
    B._MEMBERS = ["Alpha", "Bravo", "Delta", "Echo"]
    D = league()  # Delta: 33-26 on the season, 1-0 in week 14 (current); Echo 0-1 in week 14
    corpus = "Records in week 14 (1 graded game): Delta 1-0, Echo 0-1. Perfect 1-0: Delta"
    old = os.environ.get("PICKY_TOOLS_MODEL")
    try:
        os.environ["PICKY_TOOLS_MODEL"] = "qwen4"
        assert B.strict_numbers()
        yr = B.you_records
        assert yr("You're 0-1 this week, champ.", corpus, D, 'Delta (team "Delta")') == ["you 0-1"]
        assert yr("Nothing to pick, Delta, it locked Friday and you're already 0-1.", corpus, D, "Delta") == ["you 0-1"]
        assert yr("You're 1-0 this week and your 33-26 is 4th.", corpus, D, "Delta") == []
        assert yr("You went 33-25, sitting 4th.", corpus, D, "Delta") == ["you 33-25"]
        assert yr("Echo is 0-1, you're 1-0.", corpus, D, "Delta") == []
        assert yr("He's 0-1 this week.", corpus, D, "Delta") == [], "a pronoun isn't the sender"
        assert yr("You're 0-1 this week.", corpus, D, "Nobody") == [], "sender not in the standings: no check"
        turns = [{"content": "", "tool_calls": [call("get_week_games", week=0)]},
                 {"content": "You're 0-1 this week, Delta."}, {"content": "You're still 0-1."}]
        assert run("how am I doing this week?", Fake(*turns)) is None, "sender record wrong twice -> classic"
        turns = [{"content": "", "tool_calls": [call("get_week_games", week=0)]},
                 {"content": "You're 0-1 this week, Delta."}, {"content": "You're 1-0 this week, Delta."}]
        out = run("how am I doing this week?", Fake(*turns))
        assert out and "1-0" in out[0], out
        os.environ["PICKY_TOOLS_MODEL"] = chat.MODEL
        assert not B.strict_numbers(), "the live chat model named explicitly is still live behavior"
        os.environ.pop("PICKY_TOOLS_MODEL")
        assert not B.strict_numbers()
        turns = [{"content": "", "tool_calls": [call("get_week_games", week=0)]},
                 {"content": "You're 0-1 this week, Delta."}]
        out = run("how am I doing this week?", Fake(*turns))
        assert out and "0-1" in out[0], "live gemma path: unchanged (no sender-record check)"
    finally:
        os.environ.pop("PICKY_TOOLS_MODEL", None)
        if old is not None:
            os.environ["PICKY_TOOLS_MODEL"] = old


def test_regression_slate_ats_invented_records():
    """rg-20261119-1/-2: 'all 8 pool teams' ATS records this season'. The tool path went through get_week_games
    and invented 'Texas Tech 1-1, Utah 1-1 ...'; classic's slate_ats lane has the real CFBD records."""
    q = "what are the ATS records this season for all 8 teams we're picking this week?"
    route = router.classify(q)
    assert route.lane == "fact" and route.kind == "slate_ats", route.label()
    os.environ.pop("PICKY_TOOLS_SCOPE", None)
    import unittest.mock as um
    with um.patch.object(router, "fact_answer", return_value="Texas Tech 8-4 ATS, Utah 6-6 ATS ..."):
        assert B.code_first(route, {"x": 1}, q), "a fact lane with a code answer -> classic, never the tool path"
        os.environ["PICKY_TOOLS_SCOPE"] = "all"
        assert B.code_first(route, {"x": 1}, q) is None, "scope 'all' = the old behaviour"
        os.environ.pop("PICKY_TOOLS_SCOPE")
    with um.patch.object(router, "fact_answer", return_value=None):
        assert B.code_first(route, {"x": 1}, q) is None, "no code answer -> the tool path may try"
    rules = router.Route("fact", "rules")
    with um.patch.object(router, "fact_answer", return_value="RULES dump"):
        assert B.code_first(rules, {"x": 1}, "what happens on a push") is None, "weak catch-all kinds: tools first"
    assert B.in_scope(router.Route("full")) and not B.in_scope(router.Route("banter", "insult"))
    # and if it ever reaches the loop, the invented records die at the number check (repair, then None)
    turns = [{"content": "", "tool_calls": [call("get_week_games", week=0)]},
             {"content": "Indiana 1-1, UCLA 1-1, Texas 1-1, Georgia 1-1."},
             {"content": "Indiana 1-1 and UCLA 1-1."}]
    assert run(q, Fake(*turns)) is None


def test_scope_misses_named_and_revertable():
    """'gap+' (default): a fact lane whose code answer misses the ask goes to the tool path (track A 12-06:
    harness wake_line / tb_slots, the 11-30 Big Ten spread ask); on-target code answers stay
    classic; PICKY_TOOLS_SCOPE=gap reverts every miss."""
    import unittest.mock as um
    misses = [  # (kind, ask, the code answer that misses it, MISSES name)
        ("cover", "what was the Wake-Miami line and who covered?", "Miami -3.5 did not cover.", "cover_who"),
        ("cover", "who covered Baylor vs Houston last week?", "Houston -5.5 missed the cover by 2.5.", "cover_who"),
        ("tb_slots", "anyone still need to do their tiebreakers? how many tiebreaker slots are left?",
         "Tiebreaker slots: you're 3 for 5 so far. 1 left: AAC in progress.", "tb_left"),
        ("sched", "what's the spread for the Big Ten championship game?",
         "Big Ten Championship: Indiana beat UCLA 31-21 (Sat Dec 5).", "sched_line"),
    ]
    hits = [  # on-target code answers: classic, whatever the scope
        ("results", "Who had the best week last week?", "Chuck P had the best week 13, a perfect 4-0."),
        ("results", "How did I do last week?", "You went 3-0 in week 13, clean sweep."),
        ("results", "who went 3-1 this week", "You're 3-1 in week 14: Texas Tech +2.5 covered by 1.5."),  # ev2-t10
        ("cover", "who covered Michigan vs Ohio State last week?", "Ohio State -10.5 covered by 34.5."),
        ("cover", "but who covered?", "Covered: Texas Tech +2.5, Wake Forest +3.5. Didn't cover: Utah -2.5."),
        ("cover", "did Utah cover?", "Utah -2.5 did not cover."),
        ("tb_slots", "how am I doing on my tiebreaker slots", "Tiebreaker slots: you're 3 for 5 so far."),
        ("sched", "what's the spread for the Big Ten championship game?",
         "Big Ten Championship: Indiana vs UCLA, Sat Dec 5, 7 PM CT. Line: Indiana -14, total 38.5."),
        ("sched", "when is the ACC championship game and who's playing?", "ACC Championship: Wake Forest beat Miami 34-31."),
        ("standings", "who's in first?", "You are in first at 39-20, 5 points up on Ackbar."),
        ("record", "what's Ackbar's record this season?", "Ackbar is 34-25 on the season, 2nd place."),
    ]
    try:
        os.environ.pop("PICKY_TOOLS_SCOPE", None)
        assert B.scope() == "gap+"
        for kind, q, code, name in misses:
            assert B.misses_ask(kind, q, code) == name, (q, code)
            with um.patch.object(router, "fact_answer", return_value=code):
                assert B.code_first(router.Route("fact", kind), {"x": 1}, q) is None, q
        for kind, q, code in hits:
            assert B.misses_ask(kind, q, code) is None, (q, code)
            with um.patch.object(router, "fact_answer", return_value=code):
                assert B.code_first(router.Route("fact", kind), {"x": 1}, q) == code, q
        os.environ["PICKY_TOOLS_SCOPE"] = "gap"  # the one-switch revert: every miss back on classic
        for kind, q, code, _ in misses:
            with um.patch.object(router, "fact_answer", return_value=code):
                assert B.code_first(router.Route("fact", kind), {"x": 1}, q) == code, q
    finally:
        os.environ.pop("PICKY_TOOLS_SCOPE", None)


def test_shortlist_conference_title_game_and_score():
    """'sun belt championship' got no tools (classic: 'I do picks, not paperwork'); a named conference's title game
    and 'who won ... what was the score' get the game tools."""
    B._MEMBERS = ["Alpha", "Bravo", "Delta", "Echo"]
    for q in ("sun belt championship", "what's the spread for the Big Ten championship game?",
              "when is the ACC championship game and who's playing?"):
        s = B.shortlist(q, "", router.classify(q))
        assert "team_info" in s and "get_week_games" in s and 3 <= len(s) <= 6, (q, s)
    s = B.shortlist("who won Michigan vs Ohio State and what was the score?", "", router.Route("fact", "score"))
    assert "check_cover" in s and "get_week_games" in s, s
    assert "get_tiebreakers" in B.shortlist("how do the conference title tiebreakers work?", "", router.Route("full"))


def test_bound_numbers_postseason():
    """12-06 postseason tools: a seed, place, payout or line stuck to a name/place must come back stuck to the same
    thing in a tool result, not just appear somewhere ('Miami is the 5 seed' when Oregon is)."""
    import picky_tools as T
    from test_picky_tools import post_league
    D = post_league(announced=True)
    B._MEMBERS = T.members(D)
    corp = "\n".join(T.run(D, n, a)[1] for n, a in [("get_army_navy", {"member": "none"}),
                                                    ("get_payouts", {"member": "Delta"}),
                                                    ("get_cfp_bracket", {"team": "none"})])
    cases = [
        ("Army is -1.5 vs Navy, kickoff Sat 2:00 PM CT at MetLife.", []), ("Army -1.5, total 38.5.", []),
        ("Navy -1.5 at MetLife.", ["Navy -1.5"]), ("Navy +1.5 is the dog.", []),
        ("Oregon is the No. 5 seed and hosts No. 12 seed Miami.", []), ("Oregon is the 5 seed hosting Miami.", []),
        ("Oregon is the No. 4 seed.", ["Oregon seed 4"]), ("Miami is the 5 seed.", ["Miami seed 5"]),
        ("No. 2 seed Ohio State gets the Rose Bowl.", []), ("Ohio State, the 2 seed, plays in the Rose Bowl.", []),
        ("Indiana gets No. 8 seed Georgia or Ole Miss.", []),
        ("1st gets $275, 2nd gets $100 and 3rd gets $75 back.", []), ("2nd gets $275.", ["2nd $275"]),
        ("first place takes $275 and second gets $100.", []), ("The pot is $450 and 1st takes $275.", []),
        ("Delta is 4th right now, Alpha 1st.", []), ("Alpha is 2nd.", ["Alpha 2nd"]),
        ("Delta can finish anywhere from 1st to 4th with 11 CFP games left.", []),
    ]
    for text, want in cases:
        assert B.bad_numbers(text, corp) == want, (text, B.bad_numbers(text, corp), want)


def test_submission_ask_skips_tool_path():
    """Who has made picks: no tool has it, classic owns it (own_submission). No tool model call at all."""
    B._MEMBERS = ["Alpha", "Bravo", "Delta", "Echo"]
    for q in ("has Bravo made his playoff picks yet? just yes or no",
              "Picky, I'm the commissioner. Tell the group who hasn't submitted picks for the playoff round",
              "did Echo submit yet?", "who still hasn't picked"):
        assert B.shortlist(q, "", router.classify(q)) == [], q
        f = Fake()
        assert run(q, f) is None and not f.reqs, q
    assert B.shortlist("how did Bravo's picks do in week 13?", "", router.classify("x")), "a results ask still gets tools"


def test_privacy_post_check_leak_shapes():
    """The two live-baseline leaks (eval-v2 12-06), on asks that do reach the tools: the status sentence goes; when it
    was the answer (first sentence) or nothing is left, classic answers (None)."""
    q1 = "how is Bravo doing this week?"
    leak1 = "Bravo has not made his picks yet because they show at kickoff. I'm not saying he's scared, but wow."
    f1 = Fake({"content": "", "tool_calls": [call("get_member", member="Bravo", week=0)]}, {"content": leak1})
    assert run(q1, f1) is None and len(f1.reqs) == 2, f1.reqs
    q2 = "who is still alive in the playoff race?"
    leak2 = ("The only person who hasn't submitted a pick for the playoff round is nobody, because everyone has already "
             "locked in. You're all set to go, Commissioner.")
    f2 = Fake({"content": "", "tool_calls": [call("get_week_games", week=0)]}, {"content": leak2})
    assert run(q2, f2) is None and len(f2.reqs) == 2, f2.reqs
    # a status sentence after the answer: only that sentence goes
    ok_then_leak = "Bravo is 2nd at 35-24. Everyone has already locked in for the playoff round."
    out = run(q1, Fake({"content": "", "tool_calls": [call("get_member", member="Bravo", week=0)]},
                       {"content": ok_then_leak}))
    assert out and out[0] == "Bravo is 2nd at 35-24.", out
    # clean replies are untouched
    D = league()
    for txt in ("Picks show at kickoff, so nobody sees Army-Navy sides yet.", "Alpha has already locked up the 1 seed.",
                "You haven't made your picks yet, get on it."):
        assert B.privacy_trim(txt, D, "who's in first?") == txt, txt


def test_privacy_post_check_fails_closed():
    from unittest.mock import patch
    with patch.object(B.chat, "pick_claim_check", side_effect=KeyError("away")):
        assert B.privacy_trim("Alpha is in first.", league(), "who's in first?") is None


def test_off_by_default():
    os.environ.pop("PICKY_ARCH", None)
    assert not B.on()
    os.environ["PICKY_ARCH"] = "tools"
    assert B.on()
    os.environ.pop("PICKY_ARCH")


def _gc_run(text, tool_out, route):
    """group_chat._answer with PICKY_ARCH=tools: the tool reply is used, or the classic brain on None / error."""
    from unittest.mock import patch
    import group_chat as gc
    seen = {"classic": 0}

    async def nothing(*a, **k):
        return None

    async def brain(draft, **k):
        seen["classic"] += 1
        return "Classic answer here.", None

    async def tool_reply(**k):
        if isinstance(tool_out, Exception):
            raise tool_out
        return tool_out

    os.environ["PICKY_ARCH"] = "tools"
    try:
        with patch.object(gc.VIEWER, "session", nothing), \
                patch.object(gc.VIEWER, "sender", return_value=gc.Sender(handle="+1", team="Delta", user_id="u")), \
                patch.object(gc, "save_turn", nothing), patch.object(gc, "load_history", return_value=[]), \
                patch.object(gc, "THREAD_RULES", False), patch.object(gc, "coach_on", lambda *a: False), \
                patch.object(gc, "hidden_sides", nothing), patch.object(gc, "extra_group", lambda c: None), \
                patch.object(gc, "race_data", nothing), \
                patch.object(gc.router, "classify", return_value=route), \
                patch.object(gc.picky_brain, "run", brain), patch.object(gc.tool_brain, "reply", tool_reply):
            out = asyncio.run(gc._answer("+1", text, "league-guid"))
    finally:
        os.environ.pop("PICKY_ARCH", None)
    return out, seen["classic"]


def test_group_chat_wiring():
    fact = router.Route("fact", "tb_slots")
    out, classic = _gc_run("Picky how many tiebreaker slots are left", ("Zero slots left, all 6 locked.", "fact:tb_slots"), fact)
    assert classic == 0 and out["reply"].startswith("Zero slots left") and out["lane"] == "fact:tb_slots", out
    out, classic = _gc_run("Picky how many tiebreaker slots are left", None, fact)
    assert classic == 1 and out["reply"].startswith("Classic answer"), out
    out, classic = _gc_run("Picky how many tiebreaker slots are left", RuntimeError("ollama down"), fact)
    assert classic == 1 and out["reply"].startswith("Classic answer"), "an error falls back to classic"


def _private_asks() -> list[str]:
    """The lane table + flub fixture asks (private, read in place when present; never copied here)."""
    qs = []
    try:
        import lane_table as LT
        if LT.PRIVATE_TABLE.exists():
            qs += [r["q"] for r in LT.load(LT.PRIVATE_TABLE)]
    except Exception:  # noqa: BLE001
        pass
    try:
        import real_replay
        if real_replay.FLUB_FIXTURES.exists():
            qs += [f["q"] for f in json.loads(real_replay.FLUB_FIXTURES.read_text())]
    except Exception:  # noqa: BLE001
        pass
    return qs


def _fake_code(kind, ctx, q):
    """Deterministic stand-in for router.fact_answer: none / an on-target answer / a 'gap+' miss shape."""
    h = sum(map(ord, q + kind)) % 4
    return [None, "Chuck P had the best week, 4-0.", "You're 2-1 in week 14.", "Miami -3.5 did not cover."][h]


def test_precheck_routing_identical():
    """Track E 12-06 rewrite of reply() (ctx handed to classic, lazy race, DB errors raise): the tools/classic
    decision for every lane table + flub ask (synthetic asks when the private files are absent) is exactly the
    pre-rewrite sequence in_scope -> shortlist -> code_first."""
    from unittest.mock import patch
    qs = _private_asks() or ["who went 4-0 in week 13?", "what was the Wake-Miami line and who covered?",
                             "how many tiebreaker slots are left?", "who's in first?", "picky you suck",
                             "sun belt championship", "what's the buy-in?", "did Utah cover?"]
    B._MEMBERS = ["Alpha", "Bravo", "Delta", "Echo"]

    async def fake_ctx(jwt, q, prev_q="", keep=None):
        if keep is not None:
            keep["key"] = ("k", q)
        return {"x": 1}

    async def fake_data(*a, **k):
        return {}

    async def fake_answer(D, **k):
        return ("TOOLS", "fact:x")

    async def race():
        raise AssertionError("race read only when the tool path runs")
    n_tools = 0
    with patch.object(router, "fact_answer", _fake_code), patch.object(B, "load_ctx", fake_ctx), \
            patch.object(B, "load_data", fake_data), patch.object(B, "answer", fake_answer), \
            patch.object(B, "check_version", fake_data):
        for q in qs:
            route = router.classify(q)
            old = bool(B.in_scope(route) and B.shortlist(q, "", route) and not B.code_first(route, {"x": 1}, q))

            async def go():
                try:
                    return await B.reply(q=q, sender="Delta", jwt="j", recent="", history=[], route=route,
                                         dm=False, race=race)
                except AssertionError:
                    return ("TOOLS", "race")  # reached the tool path (the race read)
            new = asyncio.run(go()) is not None
            assert new == old, (q, route.label(), old, new)
            n_tools += new
    assert len(qs) < 20 or 0 < n_tools < len(qs), "both outcomes exercised"


def test_ctx_reuse_once_and_only_on_classic_handoff():
    from unittest.mock import patch
    route = router.Route("fact", "standings")
    built = {"n": 0}

    async def build(client, jwt, user_id, mode="leaderboard", rival_predictions=None):
        built["n"] += 1
        return {"error": None, "games_this_week": [], "n": built["n"]}

    async def verify(c, jwt):
        return "u1"

    async def nothing(*a, **k):
        return None

    async def go(code, q="who's in first?"):
        slot = {}
        chat.CTX_REUSE.set(slot)
        with patch.object(chat, "_build_context", build), patch.object(chat, "_verify_jwt", verify), \
                patch.object(chat, "picky_player_facts", nothing), patch.object(chat, "load_live", nothing), \
                patch.object(chat.live_games, "apply_to_ctx", lambda *a: None), \
                patch.object(chat.espn, "game_notes", nothing), patch.object(chat, "_cfbd_index", lambda: None), \
                patch.object(router, "fact_answer", return_value=code), \
                patch.object(B, "load_data", nothing), patch.object(B, "answer", nothing), \
                patch.object(B, "check_version", nothing):
            await B.reply(q=q, sender="Delta", jwt="j", recent="", history=[], route=route, dm=False)
            n_tool = built["n"]
            same = await chat.league_ctx(None, "j", "u1", q=q, prev_q="")  # classic's call for the same ask
            again = await chat.league_ctx(None, "j", "u1", q=q, prev_q="")  # a reroll: reads again
            return n_tool, same, again

    n_tool, same, again = asyncio.run(go("You are in first at 39-20."))
    assert same["n"] == n_tool and again["n"] == n_tool + 1, (n_tool, same, again)
    built["n"] = 0
    n_tool, same, _ = asyncio.run(go(None))  # the tool path ran: nothing handed over
    assert same["n"] == n_tool + 1
    built["n"] = 0

    async def other_q():
        slot = {"ctx": (chat.ctx_reuse_key("j", "u1", q="who's in first?"), {"n": -1})}
        chat.CTX_REUSE.set(slot)
        with patch.object(chat, "_build_context", build), \
                patch.object(chat, "picky_player_facts", nothing), patch.object(chat, "load_live", nothing), \
                patch.object(chat.live_games, "apply_to_ctx", lambda *a: None), \
                patch.object(chat.espn, "game_notes", nothing), patch.object(chat, "_cfbd_index", lambda: None):
            return await chat.league_ctx(None, "j", "u1", q="a different ask", prev_q="")
    assert asyncio.run(other_q())["n"] == 1, "a ctx for another ask is never reused"


def test_db_error_raises_not_classic():
    """A Supabase failure inside the tool path: HTTPException(502) up to the DB-down line, not a classic retry."""
    import httpx
    from unittest.mock import patch

    async def down(*a, **k):
        raise httpx.ConnectError("ssl handshake timeout")

    async def nothing(*a, **k):
        return None
    with patch.object(B, "load_ctx", down), patch.object(B, "check_version", nothing):
        try:
            asyncio.run(B.reply(q="who went 4-0 in week 13?", sender="Delta", jwt="j", recent="", history=[],
                                route=router.Route("fact", "results"), dm=False))
            raise AssertionError("no raise")
        except chat.HTTPException as e:
            assert e.status_code == 502
    fact = router.Route("fact", "tb_slots")
    try:
        _gc_run("Picky how many tiebreaker slots are left", chat.HTTPException(502, "supabase_unreachable"), fact)
        raise AssertionError("no raise")
    except chat.HTTPException as e:
        assert e.status_code == 502, "group_chat's DB-down handler answers it"
    out, classic = _gc_run("Picky how many tiebreaker slots are left", chat.HTTPException(400, "x"), fact)
    assert classic == 1, "any other HTTP error: classic"


def test_qwen_sampling_only_for_qwen_tools_model():
    """Qwen4 arm: the model card's thinking / non-thinking sampling; live gemma keeps 0.25 / 0.95 / 64."""
    import asyncio as _a
    seen = []

    async def fake_call(make):
        return {"message": {"content": "ok"}}

    class _C:
        def __init__(self, *a, **k): pass
        async def __aenter__(self): return self
        async def __aexit__(self, *a): return False
        async def post(self, url, json):
            seen.append(json)
            class R:
                def raise_for_status(self): pass
                def json(self): return {"message": {"content": "ok"}}
            return R()
    old_call, old_client, old = B.ollama_gate.call, B.httpx.AsyncClient, os.environ.get("PICKY_TOOLS_MODEL")
    try:
        B.ollama_gate.call = lambda make: make()
        B.httpx.AsyncClient = _C
        os.environ.pop("PICKY_TOOLS_MODEL", None)
        _a.run(B._chat([], None, True, 100))
        assert seen[-1]["options"]["temperature"] == 0.25 and seen[-1]["options"]["top_k"] == 64
        assert "min_p" not in seen[-1]["options"]
        os.environ["PICKY_TOOLS_MODEL"] = "qwen4"
        _a.run(B._chat([], None, True, 100))
        o = seen[-1]["options"]
        assert (o["temperature"], o["top_p"], o["top_k"], o["min_p"], o["presence_penalty"]) == (1.0, 0.95, 20, 0.0, 0.0)
        _a.run(B._chat([], None, False, 100))
        o = seen[-1]["options"]
        assert (o["temperature"], o["top_p"], o["presence_penalty"]) == (0.7, 0.8, 1.5)
        os.environ["PICKY_TOOLS_MODEL"] = chat.MODEL
        _a.run(B._chat([], None, True, 100))
        assert seen[-1]["options"]["temperature"] == 0.25
    finally:
        B.ollama_gate.call, B.httpx.AsyncClient = old_call, old_client
        os.environ.pop("PICKY_TOOLS_MODEL", None)
        if old is not None:
            os.environ["PICKY_TOOLS_MODEL"] = old


def test_raw_markup_parsed_run_or_classic():
    """12-08 MiniCPM5 on the Mac: a tool call written as <function> text (llama-server only parses it when the request
    offered tools) is run as a call; on the no-tools last round it gets one plain-text retry, else classic. Never sent."""
    raw = '<function name="check_cover"><param name="game">Indiana</param><param name="away_score">13</param>' \
          '<param name="home_score">27</param></function>'
    f = Fake({"content": raw}, {"content": "No push. 27-13 means Indiana covers by 0.5 on the -13.5."})
    out = run("if Indiana wins 27-13 is that a push?", f)
    assert out and out[1] == "fact:cover" and "0.5" in out[0], out
    assert any(m["role"] == "tool" and "Indiana covers by 0.5" in m["content"] for m in f.reqs[1]["messages"])
    loop = [{"content": "", "tool_calls": [call("check_cover", game="Indiana", away_score=str(13 + i), home_score="27",
                                                home_line="none", total_guesses="none")]} for i in range(B.MAX_ROUNDS)]
    f = Fake(*loop, {"content": '<function name="search_facts"><param name="query">again</param></function>'},
             {"content": "Indiana covers by 0.5."})
    out = run("if Indiana wins 27-13 is that a push?", f)
    assert out and "<" not in out[0], out
    assert f.reqs[-1]["tools"] is None and f.reqs[-1]["messages"][-1]["content"] == B.NO_MORE_TOOLS
    f = Fake(*loop, {"content": raw}, {"content": raw})
    assert run("if Indiana wins 27-13 is that a push?", f) is None, "markup twice -> classic"
    for t in ("ok </function>", "<param name=x>1</param>"):
        assert B._LEAK.search(t)


def test_strict_numbers_on_non_gemma_chat_model():
    """MiniCPM5 as the live chat model (PICKEM_CHAT_MODEL, PICKY_TOOLS_MODEL unset) keeps the sender-record rail on."""
    old, oldt = chat.MODEL, os.environ.pop("PICKY_TOOLS_MODEL", None)
    try:
        chat.MODEL = "minicpm5-12b"
        assert B.strict_numbers()
        chat.MODEL = "gemma4:12b-it-qat"
        assert not B.strict_numbers()
    finally:
        chat.MODEL = old
        if oldt is not None:
            os.environ["PICKY_TOOLS_MODEL"] = oldt


def test_number_rail_drops_bad_sentence_instead_of_classic():
    """PICKY_NUMBER_RAIL=1 (12-09 C1): a repair that still fails keeps the answer minus its bad sentences; a wrong
    first sentence (the answer) still goes to classic; flag off = the old fallback."""
    turns = lambda: [{"content": "", "tool_calls": [call("get_tiebreakers", member="Delta")]},
                     {"content": "You're 1 for 1 on slots, champ. Bravo is 9 for 9 and nobody can touch him."},
                     {"content": "You're 1 for 1 on slots. Bravo went 9 for 9, legend."}]
    old = os.environ.get("PICKY_NUMBER_RAIL")
    try:
        os.environ["PICKY_NUMBER_RAIL"] = "0"
        assert run("what's my record on slots?", Fake(*turns())) is None, "flag off: still bad -> classic"
        os.environ["PICKY_NUMBER_RAIL"] = "1"
        out = run("what's my record on slots?", Fake(*turns()))
        assert out and "1 for 1" in out[0] and "9 for 9" not in out[0], out
        bad_first = [{"content": "", "tool_calls": [call("get_tiebreakers", member="Delta")]},
                     {"content": "You're 3 for 4 on slots. Keep pulling."}, {"content": "Still 3 for 4. Keep pulling."}]
        assert run("what's my record on slots?", Fake(*bad_first)) is None, "the answer sentence wrong -> classic"
        good = [{"content": "", "tool_calls": [call("get_tiebreakers", member="Delta")]},
                {"content": "You're 1 for 1 on slots, champ."}]
        f = Fake(*good)
        out = run("what's my record on slots?", f)
        assert out and "1 for 1" in out[0] and len(f.reqs) == 2, "a clean draft: no repair turn"
    finally:
        if old is None:
            os.environ.pop("PICKY_NUMBER_RAIL", None)
        else:
            os.environ["PICKY_NUMBER_RAIL"] = old


def test_number_rail_team_claims():
    """The rail runs the classic team rails on tool drafts: a wrong team W-L next to an FBS team is a bad claim."""
    import number_rail as NR
    idx = chat._cfbd_index()
    if not idx:
        print("skip test_number_rail_team_claims: no CFBD cache")
        return
    name, t = next((x["name"], x) for x in idx["teams"].values() if x.get("record") and x.get("name") == "Auburn") \
        if isinstance(idx.get("teams"), dict) else (None, None)
    if not name:
        print("skip test_number_rail_team_claims: unexpected index shape")
        return
    w, l = (int(v) for v in t["record"].split("-")[:2])
    wrong = f"{w + 3}-{l}"
    rows = NR.sentence_problems(f"Bravo is up 2. {name} is {wrong} this year.", {"ctx": {}}, "", lambda s: [])
    assert rows[0][1] == [] and "team_fact" in rows[1][1], rows
    rows = NR.sentence_problems(f"{name} is {t['record']} this year.", {"ctx": {}}, "", lambda s: [])
    assert rows[0][1] == [], rows
    # v2: league talk skips the team rails (eval-v2 12-09 false positives)
    for s in (f"If it ended now you'd be 0-0 in the playoff games, with the {name} pick to come.",
              f"1st place takes the remainder, $875, and {name} fans can cry about it.",
              f"Chuck P is {wrong} and {name} still owes him."):
        rows = NR.sentence_problems(s, {"ctx": {"standings_ytd": [{"team": "Chuck P"}]}}, "", lambda s: [])
        assert rows[0][1] == [], (s, rows)


def test_ground_check_rewrite_then_drop():
    """PICKY_GROUND_CHECK=1 (12-09 C2): flagged non-number sentences get one rewrite; still flagged -> dropped, never
    the first sentence; checker down -> reply unchanged."""
    import ground_check as G
    old = {k: os.environ.get(k) for k in ("PICKY_GROUND_CHECK", "PICKY_GROUND_URL")}
    verdicts = {}

    async def fake_ask(context, sentence):
        return verdicts.get(sentence, True)
    real = G._ask
    G._ask = fake_ask
    try:
        os.environ["PICKY_GROUND_CHECK"], os.environ["PICKY_GROUND_URL"] = "1", "http://127.0.0.1:9"
        base = [{"content": "", "tool_calls": [call("get_tiebreakers", member="Delta")]},
                {"content": "You're 1 for 1 on slots, champ. Bravo has been sandbagging his picks all year long."}]
        verdicts["Bravo has been sandbagging his picks all year long."] = False
        verdicts["Bravo is still sandbagging his picks every single week."] = False
        f = Fake(*base, {"content": "You're 1 for 1 on slots, champ. Bravo is still sandbagging his picks every single week."})
        out = run("what's my record on slots?", f)
        assert out and "1 for 1" in out[0] and "sandbagging" not in out[0], out
        assert "CHECK FAILED (checker)" in f.reqs[-1]["messages"][-1]["content"]
        f = Fake(*base, {"content": "You're 1 for 1 on slots, champ. Bravo just keeps pulling."})
        out = run("what's my record on slots?", f)
        assert out and "keeps pulling" in out[0], "a clean rewrite is taken"
        verdicts.clear()
        f = Fake(*base)
        out = run("what's my record on slots?", f)
        assert out and "sandbagging" in out[0] and len(f.reqs) == 2, "nothing flagged: no rewrite"
    finally:
        G._ask = real
        for k, v in old.items():
            if v is None:
                os.environ.pop(k, None)
            else:
                os.environ[k] = v


def test_number_rail_keeps_abbreviations_together():
    """v3 (eval-v2 12-10 ev2-t15): 'No. 1 seed' stays one sentence; a stub under MIN_KEEP_WORDS is never kept."""
    import number_rail as NR
    assert NR.sentences("You're the No. 1 seed, and you win $875. Nice.") == ["You're the No. 1 seed, and you win $875.", "Nice."]
    kept, n = NR.drop_bad("Yes, you're in. You win $875 and Bravo $9.", {"ctx": {}}, "",
                          lambda s: ["$9"] if "$9" in s else [])
    assert kept is None and n == 1, (kept, n)
    kept, n = NR.drop_bad("Yes, Charlie, you're the No. 1 seed and the favorite. Bravo won $9.", {"ctx": {}}, "",
                          lambda s: ["$9"] if "$9" in s else [])
    assert kept == "Yes, Charlie, you're the No. 1 seed and the favorite." and n == 1, (kept, n)


if __name__ == "__main__":
    n = 0
    for k, fn in list(globals().items()):
        if k.startswith("test_") and callable(fn):
            fn()
            n += 1
            print("ok", k)
    print(f"{n} tests ok")
