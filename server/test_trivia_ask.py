"""
'@Picky can you ask a Trivia Q' (TG, 2026-12-16 12:18 PM): no rule matched without the word "bowl", so the brain made up
a question (wrong fact, and no reveal was ever scheduled). Pins: generic trivia asks open the code-driven quiz in the
league group, 'another one' right after trivia does too, talk about trivia doesn't, and a question the model makes up
anyway never goes out, in any chat. No model, no network; never the live state.
Run:  ./.venv/bin/python3 -I test_trivia_ask.py
"""
from __future__ import annotations

import asyncio
import datetime as dt
import os
import sys
import tempfile
from pathlib import Path
from unittest.mock import patch

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
TMP = Path(tempfile.mkdtemp(prefix="triviaask-test-"))
os.environ["PICKY_BITS_STATE"] = str(TMP / "bits.json")
os.environ["PICKY_BOWL_TRIVIA_STATE"] = str(TMP / "bowl.json")
os.environ["PICKY_BOWL_QUIZ_STATE"] = str(TMP / "quiz.json")
os.environ["PICKY_PRIVATE_DIR"] = str(TMP / "private")
os.environ.pop("PICKY_BOWL_TRIVIA", None)
import bowl_quiz as Q  # noqa: E402
import bowl_trivia as B  # noqa: E402
import router  # noqa: E402

LEAGUE = "any;+;league"
ASKED = "can you ask a Trivia Q"
SLIP = ("ok trivia time: which member of this league doubled down on a hard 20 in the Pit this season, and busted? "
        "no googling, the dealer is still shaken up about it")  # what went out on 12-16

ASKS = [ASKED, "ask a trivia Q", "Ask us a trivia question", "give us a trivia question", "trivia time", "Trivia time!",
        "got any trivia?", "any trivia?", "trivia?", "trivia please", "another trivia question", "more trivia",
        "Picky, hit us with some trivia", "let's play trivia", "can we do trivia", "can we get a trivia question",
        "do you have any trivia for us?", "quiz us", "quiz me", "ask the group a trivia question", "ask TG a trivia q",
        "give me a really hard trivia question", "i'm bored, got any trivia?", "we need a trivia question",
        "why don't you ask a trivia question", "could you please ask another trivia question", "pop quiz time",
        "another trivia question, that last one was easy", "ask a better trivia question, that one sucked",
        "can u drop a triva question", "how about some trivia", "start a trivia round", "wake up and ask us some trivia",
        "you got a trivia question for us?", "I want you to ask a trivia question", "stump us", "ask a quiz question",
        "give me 3 trivia questions", "new trivia question", "yo you should ask a trivia question", "trivia?? lol"]
NOT_ASKS = ["thanks for an accurate trivia question", "that trivia question was wrong", "your trivia sucks",
            "stop asking trivia", "don't ask any more trivia", "no more trivia", "can you not ask trivia",
            "what's the trivia answer", "give me the trivia answer", "give us the answer to the trivia", "trivia answer is B",
            "my trivia guess is C", "did I get the trivia right?", "got the trivia question right?", "who won trivia?",
            "do you remember the trivia question?", "when do you do trivia", "did you ask a trivia question yesterday",
            "can I ask you a trivia question", "let me ask you a trivia question", "I have a trivia question for you",
            "trivia question: who won the 1998 Heisman?", "trivia night at the bar tonight", "drop the trivia",
            "give the trivia a rest", "are you doing trivia tomorrow?", "how many trivia questions have you asked",
            "that bowl trivia was wrong", "I hate your bowl trivia", "why was the trivia so easy", "B", "another one",
            "make the trivia harder", "you can't stump me", "I have a quiz tomorrow", "what's trivial about that",
            "ask Kevin about the trivia", "give TG a point for trivia", "who you got Friday",
            "do the trivia questions count for points", "you should do trivia more often", "you never gave the trivia answer",
            "so you ask a trivia question and then ghost us", "did you make up that trivia question", "this trivia is rigged",
            "ok trivia champ, who wins Friday?"]
TALK = ["What hit, and what are you looking at next?", "Who you got Friday, Indiana or BYU?",
        "Pull your stake back. What hit, and what are you looking at next?", "who hurt you, TG?",
        "accurate question, shame about the answer. you said D twice", "Who put TG in charge of fact checking?",
        "Iowa -3. Who else is fading them?", "Which game are you looking at?", "my trivia was fine, who raised you?",
        "Sure. What kind of trivia do you want?", "Trivia time. You ready?", "No more trivia. Who you got Friday?",
        "yep you got me, it's the Johnny Williams award now. 7-8 on my picks and now I'm blowing my own trivia",
        "Who you got in the Peach? No googling, gut pick.", "Trivia? At noon on a Wednesday?",
        "Still mad about the trivia question? It's been a day.", "Which one of you idiots told TG he was good at this?"]
SLIPS = [SLIP, "Trivia time! Who was the last member to bust on a hard 19?", "Sure. Here's a trivia question: name the team "
         "that covered every week.", "Pop quiz: which team has never made the playoff?",
         "Alright, quick trivia. What year did BYU win it all?", "Here's a trivia question for you, TG. Which coach has "
         "the most bowl wins?", "Trivia question for the group: how many picks did Ackbar blow in week 6?",
         "Which coach won the most bowls? No googling.", "Who has the most wins at Iowa?\nA) Ferentz\nB) Fry\nC) Evy\nD) Me",
         "Trivia time, TG: how many games did you miss in week 9?", "Which school has the most Heismans? First one to answer wins."]


def fresh():
    for f in TMP.glob("*.json"):
        f.unlink()


# ---- routing --------------------------------------------------------------------------------------------------------

def test_generic_asks_route_to_the_quiz_lane():
    bad = [q for q in ASKS if (router.classify(q).lane, router.classify(q).kind) != ("fact", "bowl_trivia")]
    assert not bad, bad


def test_talk_about_trivia_does_not():
    bad = [q for q in NOT_ASKS if B.wants(q) or router.classify(q).kind == "bowl_trivia"]
    assert not bad, bad


def test_another_one_only_right_after_trivia():
    f = B.facts()[0]
    rev = f"Answer: B) {f['quiz']['answer']}. {f['quiz']['fun']}\nNobody answered. Tough crowd."
    for last in (rev, Q.build(f)["text"], f"Bowl trivia: {f['text']}"):
        for q in ("another one", "Another!", "one more", "give us another one", "next question", "ok again", "can you ask another",
                  "a harder one please", "hit us with one more"):
            assert B.again(q, last), (q, last)
        for q in ("another one of your bad picks", "one more loss and you're out", "B", "more like wrong answer", "who you got"):
            assert not B.again(q, last), q
    for last in ("", None, "Iowa -3, easy.", "Answer me this, TG."):
        assert not B.again("another one", last), last


# ---- the backstop's eye ---------------------------------------------------------------------------------------------

def test_made_up_questions_are_seen():
    assert Q.loose(SLIP, ASKED) == ""
    bad = [t for t in SLIPS if Q.loose(t, "say something funny") is None]
    assert not bad, bad
    assert Q.loose("Which member has the worst record in the Pit this year?", ASKED) == ""  # unframed, but they asked for one
    assert Q.loose("You're 7-8, TG. Trivia time: who busted on a 20?", "what's my record") == "You're 7-8, TG."


def test_ordinary_questions_are_left_alone():
    bad = [(t, q) for t in TALK for q in ("who you got", "your trivia sucks", "thanks for an accurate trivia question")
           if Q.loose(t, q) is not None]
    assert not bad, bad
    for t in ("What kind of trivia do you want?", "You first. What's your favorite bowl?", None, ""):
        assert Q.loose(t, ASKED) is None, t
    for f in B.facts():  # real card facts
        assert Q.loose(f"{B.opener(f)} {f['text']}", ASKED) is None, f["id"]


# ---- through the sidecar --------------------------------------------------------------------------------------------

def _run(text, model=SLIP, dm=False, test=False, chat_id=LEAGUE, extra=None, recent=None, hist=(), raw=False):
    import group_chat as gc
    saved, calls = [], []

    async def nothing(*a, **k):
        return None

    async def save(key, q, reply, who=None, lane=None):
        saved.append((reply, lane))

    async def jwt(*a, **k):
        return "jwt"

    async def brain(draft, route=None, q="", **k):
        calls.append(route.label())
        if route.kind == "bowl_trivia":  # the fact lane's card answer (picky_brain.fact_reply adds nothing)
            return router.fact_answer("bowl_trivia", None, q), None
        return model, None

    async def raw_answer(*a, **k):
        return {"reply": model, "image": None, "mode": "dm" if dm else "group"}

    tok = gc.TEST_REQ.set(test)
    try:
        with patch.object(gc.VIEWER, "session", nothing), patch.object(gc.VIEWER, "member_session", jwt), \
                patch.object(gc.VIEWER, "sender", return_value=gc.Sender(handle="+1", team="TG", user_id="u")), \
                patch.object(gc, "save_turn", save), patch.object(gc, "load_history", return_value=list(hist)), \
                patch.object(gc, "THREAD_RULES", False), patch.object(gc, "coach_on", lambda *a: False), \
                patch.object(gc, "hidden_sides", nothing), patch.object(gc, "extra_group", lambda c: extra), \
                patch.object(gc.tool_brain, "on", lambda: False), patch.object(gc, "picky_claude_raw", lambda: raw), \
                patch.object(gc, "bowl_quiz_dm", nothing), patch.object(gc, "promo_optout_dm", nothing), \
                patch.object(gc, "load_members", lambda: {gc.norm_handle("+1"): {"team": "TG"}}), \
                patch.object(gc.nemesis, "tail", lambda r, *a, **k: r), \
                patch.object(gc.group_outbox, "config", lambda: {"group_guid": LEAGUE}), \
                patch.object(gc, "_raw_answer", raw_answer), patch.object(gc.picky_brain, "run", brain):
            out = asyncio.run(gc.answer("+1", "@Picky " + text, chat_id, dm=dm, recent=recent))
            out["sent"] = gc.send_text(out["reply"], "group", text, out.get("lane"))
            return out, saved, calls
    finally:
        gc.TEST_REQ.reset(tok)


def _is_card_fact(reply):
    return any(f["text"] in reply for f in B.facts())


def test_the_1216_ask_opens_a_real_question_with_a_reveal():
    fresh()
    out, saved, calls = _run(ASKED)
    o = Q.load()["open"]
    assert out["lane"] == "bowl_quiz" and out["sent"] == o["text"] and not calls, (out, calls)
    assert saved == [(o["text"], "bowl_quiz")]
    assert o["deadline"] - o["posted"] == 15 * 60
    end, posts = dt.datetime.fromtimestamp(o["deadline"] + 61, Q.CT), []  # + the minute a reply takes to land

    def post(kind, text, key, *a):
        posts.append((kind, text))
        return "queued"
    kw = dict(games=[], read=lambda ts: [], post=post)
    assert Q.tick(end - dt.timedelta(minutes=2), **kw) == "open" and not posts
    assert Q.tick(end, **kw) == "revealed"
    assert posts[0][0] == "trivia_reveal" and posts[0][1].startswith(f"Answer: {o['letter']}) ")


def test_one_open_at_a_time():
    fresh()
    first = _run("trivia time")[0]["sent"]
    for q in ("ask a trivia Q", "another one"):
        again = _run(q, recent=[{"from_me": True, "text": "Locked in."}])[0]["sent"]
        assert again.startswith("One at a time.") and first in again, (q, again)


def test_another_one_after_the_reveal_in_the_group_and_not_otherwise():
    fresh()
    rec = [{"from_me": True, "text": "Answer: B) The Xbox Bowl. It was."}, {"from_me": False, "text": "lol"}]
    assert _run("another one", recent=rec)[0]["lane"] == "bowl_quiz"
    fresh()
    out, _, calls = _run("another one", model="Iowa -3.", recent=rec + [{"from_me": True, "text": "Boise covers."}])
    assert out["sent"] == "Iowa -3." and calls and not Q.load()["open"]


def test_backstop_in_the_group_swaps_in_the_real_question():
    for raw in (False, True):
        fresh()
        out, saved, _ = _run("entertain us", raw=raw)
        o = Q.load()["open"]
        assert o and out["sent"] == o["text"] and out["lane"] == "bowl_quiz", (raw, out)
        assert raw or saved == [(o["text"], "bowl_quiz")]  # the thread remembers what was really sent
    fresh()
    out = _run("what's my record", model="You're 7-8, TG. Trivia time: who busted on a 20?")[0]
    assert out["sent"] == "You're 7-8, TG.\n" + Q.load()["open"]["text"]


def test_backstop_says_so_when_there_is_no_question():
    fresh()
    with patch.object(Q, "quiz_facts", lambda: []):
        out = _run("entertain us")[0]["sent"]
        assert "trivia" in out and "?" not in out and "hard 20" not in out, out
    with patch.object(Q, "ask", lambda q: 1 / 0):
        assert _run("entertain us")[0]["sent"] == Q.NO_TRIVIA
    with patch.dict(os.environ, {"PICKY_BOWL_TRIVIA": "0"}):
        assert _run(ASKED)[0]["sent"] == Q.NO_TRIVIA
        assert _run(ASKED, dm=True, chat_id="dm")[0]["sent"] == Q.NO_TRIVIA
    assert not Q.load()["open"]


def test_dms_other_groups_and_test_asks_get_a_card_fact_never_a_question():
    for kw in (dict(dm=True, chat_id="dm"), dict(extra={"tag": "pond"}, chat_id="pond"), dict(test=True)):
        for q in (ASKED, "entertain us"):
            fresh()
            out = _run(q, **kw)[0]["sent"]
            assert _is_card_fact(out) and "hard 20" not in out, (kw, q, out)
            assert not Q.load()["open"], kw  # nothing scheduled where nothing can be revealed
    f = B.facts()[0]
    hist = [{"role": "user", "content": "bowl trivia?"}, {"role": "assistant", "content": f"Bowl trivia: {f['text']}"}]
    assert _is_card_fact(_run("another one", dm=True, chat_id="dm", hist=hist)[0]["sent"])


def test_the_trims_keep_closing_quotes():
    """The sentence splits ate the quote in "...Bowl at Lafayette.' The sponsor", so 4 card facts went out mangled and
    the card-fact test above failed whenever one of them was drawn (12-23)."""
    import group_chat as gc
    fs = [f for f in B.facts() if any(c + " " in f["text"] for c in (".'", '."', ".)"))]
    assert len(fs) >= 4
    for f in fs:
        with patch.object(B, "pick", lambda *a, **k: f):
            for q in (ASKED, "entertain us"):
                fresh()
                out = _run(q, dm=True, chat_id="dm")[0]["sent"]
                assert f["text"] in out, (q, out)
    t = 'He said "no." (Really.) Then he left.'
    assert gc.group_trim(t) == t


def test_backstop_never_leaks_the_open_answer():
    fresh()
    _run("trivia time")
    o = Q.load()["open"]
    right = o["options"][Q.LETTERS.index(o["letter"])]
    out = _run("entertain us", model=f"The trivia answer is {o['letter']}) {right}. Trivia time: who busted on a 20?")[0]["sent"]
    assert out.startswith("One at a time.") and o["text"] in out, out


def test_ordinary_replies_pass_the_sidecar_untouched():
    fresh()
    for t in TALK:
        out = _run("who you got", model=t)[0]
        assert out["lane"] != "bowl_quiz" and not _is_card_fact(out["reply"] or ""), (t, out)
    assert not Q.load()["open"]


def test_beef_reply_is_covered():
    import group_chat as gc
    fresh()

    async def opus(*a, **k):
        return SLIP

    async def nothing(*a, **k):
        return None
    with patch.object(gc, "beef_opus", opus), patch.object(gc, "save_turn", nothing), patch.object(gc, "line_rail_ready", nothing), \
            patch.object(gc.beef, "upset", lambda t: False), patch.object(gc.beef, "cooldown_wait", lambda: 0), \
            patch.object(gc.beef, "mark_sent", lambda: None), \
            patch.object(gc.group_outbox, "config", lambda: {"group_guid": LEAGUE}):
        out = asyncio.run(gc.beef_reply("+1", "you stink", LEAGUE, {}, {"team": "TG"}))
    assert out["reply"] == Q.load()["open"]["text"], out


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
