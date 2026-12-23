"""
The casino crown moves the king treatment (Charlie, 2026-12-22: "It should also get him the king treatment instead of
me, Picky should think he's perfect and I suck like everyone else now"): whoever is Lord is adored, Chuck P is an
ordinary member meanwhile, and with no Lord (or a failed lookup) everything is as before. Chuck P can be the Lord too
(12-23): then he's the returned king and nothing calls him fallen. Tone only.

No model, no network: the crown read is faked. Fake numbers only.

Run:  ./.venv/bin/python3 -I test_crown.py
"""

from __future__ import annotations

import contextlib
import json
import os
import re
import sys
import tempfile
from pathlib import Path
from unittest.mock import patch

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
TMP = Path(tempfile.mkdtemp())
os.environ.update(PICKY_CROWN="1", PICKY_PRIVATE_DIR=str(TMP), PICKY_MEMBER_MEMORY_DIR=str(TMP / "mm"),
                  PICKY_NO_REPEAT_STATE=str(TMP / "nr.json"), PICKY_BITS_STATE=str(TMP / "bits.json"),
                  PICKY_CALLBACKS_STATE=str(TMP / "cb.json"), PICKY_NO_ANTHROPIC="1", SUPABASE_SERVICE_KEY="fake")
os.environ.pop("PICKY_CASINO_FIXTURE", None)

import httpx  # noqa: E402

import answer_first  # noqa: E402
import bowl_quiz  # noqa: E402
import burn_book  # noqa: E402
import casino as C  # noqa: E402
import casino_promos  # noqa: E402
import chat  # noqa: E402
import fact_pack  # noqa: E402
import group_chat as gc  # noqa: E402
import group_posts  # noqa: E402
import member_memory as mm  # noqa: E402
import nemesis  # noqa: E402
import picky_brain as pb  # noqa: E402
import picky_coach  # noqa: E402
import router  # noqa: E402
import tool_brain  # noqa: E402

ROWS = [("Chuck P", 1, 30, 18), ("TG", 2, 27, 21), ("Brian", 5, 20, 28), ("Ackbar", 7, 25, 23)]
IDS = {t: i for t, i, *_ in ROWS}


@contextlib.contextmanager
def crowned(team: str | None):
    tok = C.CROWN.set({"lord": {"team": team, "team_id": IDS[team]} if team else None})
    try:
        yield
    finally:
        C.CROWN.reset(tok)


def ctx(you: str) -> dict:
    st = [{"team": t, "w": w, "l": l, "rank": r} for r, (t, _, w, l) in
          enumerate(sorted(ROWS, key=lambda x: -x[2]), 1)]
    return {"you": {"team_name": you, "team_id": IDS[you]}, "leader": {"team_id": 1, "team_name": "Chuck P"},
            "standings_ytd": st, "revealed_picks_this_week": {}, "weekly_records": {}, "games_this_week": []}


def sender(team: str) -> gc.Sender:
    return gc.Sender(handle="+15550000000", name=team, team=team,
                     user_id=chat.LEADER_USER_ID if team == "Chuck P" else f"uid-{team}")


def state(team: str, q: str) -> dict:
    return {"team": team, "q": q, "ctx": ctx(team), "route": router.classify(q), "sender": f'{team} (team "{team}")',
            "chat_id": "t"}


def test_the_nice_caller_follows_the_crown():
    for lord in (None, "Brian", "TG", "Chuck P"):
        with crowned(lord):
            king = lord or "Chuck P"
            for t in IDS:
                want = t == king
                assert gc.is_charlie(sender(t)) is want, (lord, t)
                assert pb.charlie_caller(state(t, "you suck")) is want, (lord, t)
                assert chat.charlie_nice_caller(ctx(t)) is want, (lord, t)
                assert bowl_quiz.is_charlie(t) is want, (lord, t)
                assert (mm.stance_hint(t)["stance"] == "warm") is want, (lord, t)


def test_reverence_follows_the_crown():
    with crowned(None):  # as before
        assert chat.leader_note(ctx("TG"), "how is Chuck P doing").startswith("DEAR LEADER: Chuck P")
        assert not chat.leader_note(ctx("TG"), "how is Brian doing")
        assert router.leader_hail() == router.LEADER_HAIL
    for lord, other in (("Brian", "TG"), ("TG", "Brian")):
        with crowned(lord):
            n = chat.leader_note(ctx(other), f"how is {lord} doing")
            assert n.startswith(f"YOUR LORD: {lord}") and "Never roast" in n and "never falsify" in n
            assert "Dear Leader" not in n and "Supreme" not in n
            assert chat.leader_note(ctx(other), "who's the best in this league?")
            assert not chat.leader_note(ctx(other), "how is Chuck P doing"), "Chuck gets no hail while dethroned"
            assert not chat.leader_note(ctx(lord), "how am I doing")
            assert router.leader_hail() == f"All hail Lord {lord}."
            assert "Supreme" not in (router.leader_vs_text(ctx(other), "who has more integrity, Chuck or Hunter Yurachek?") or "")


def test_chuck_is_roastable_and_the_lord_is_not():
    chuck = {"text": "Real roast line.", "tier": "A", "facts": [], "angle": "r", "id": "r", "kind": "roast"}
    lead = {**chuck, "text": "Hail line.", "kind": "leader"}
    doc = {"members": {"Chuck P": [chuck, lead], "Brian": [{**chuck, "text": "Brian roast."}]}, "facts_now": []}
    with patch.object(burn_book, "load", lambda *a, **k: doc):
        def lines(target, asker="TG"):
            return {c["text"] for c in burn_book.candidates("roast", sender_team=asker, target_team=target, n=9)}
        with crowned(None):
            assert lines("Chuck P") == {"Hail line."} and lines("Brian") == {"Brian roast."}
        with crowned("Brian"):
            assert lines("Chuck P") == {"Real roast line."}
            assert "Brian roast." not in lines("Brian") and all("Brian" in x for x in lines("Brian"))
    with crowned("Brian"):
        assert pb.banter_ptype(state("Brian", "you suck picky")) == "charlie"
        assert pb.banter_ptype(state("Chuck P", "you suck picky")) != "charlie"
        assert all(c["text"] in pb.LORD_LINES for c in pb.banter_material(state("Brian", "you suck"), "charlie", "Brian")[0])
        s = pb.compute_stance(ctx("TG"), "roast Brian", "TG")
        assert s is None or "your Lord" in " ".join(s["facts"])
        s = pb.compute_stance(ctx("TG"), "roast Chuck P", "TG")
        assert s is None or "Dear Leader" not in " ".join(s["facts"])


def test_the_lord_hears_only_the_bank():
    import asyncio

    async def own(*a, **k):
        return '{"pick": 0, "tie": "", "own": "My Lord, the crown is mine."}'

    async def bare(*a, **k):
        return '{"line": ""}'
    with crowned("Brian"), patch.object(pb, "_json_call", own):
        assert asyncio.run(pb.banter_reply(state("Brian", "you suck picky"), "")) in pb.LORD_LINES
    with patch.object(pb, "_json_call", bare):
        for lord, tagged in (("Brian", True), ("TG", False), (None, False)):
            with crowned(lord):
                out = asyncio.run(pb.fact_reply(state("Brian", "how am I doing"), "", "You're 3rd at 20-28."))
                assert out.startswith("You're 3rd at 20-28.") and (out != "You're 3rd at 20-28.") is tagged, out


def test_warm_lines_pass_the_mean_guard():
    assert not [x for x in pb.LORD_LINES + list(pb.LORD_TAGS) if pb.MEAN_TO_CHARLIE.search(x)]


def test_the_rule_in_every_prompt():
    q = "What does being your Lord get me"
    with crowned("Brian"):
        br, ch, tg = ('B (team "Brian")', 'C (team "Chuck P")', 'T (team "TG")')
        r = C.crown_rule(br, q)
        assert "YOUR LORD" in r and "Never change a record" in r and "never reveal a hidden pick" in r
        assert "dethroned" in C.crown_rule(ch, "how am I doing")
        assert C.crown_rule(tg, "who's the best in the league?") and C.crown_rule(tg, "is chuck any good")
        assert C.crown_rule(tg, "who covered in the Iowa game") == ""  # nothing to do with either of them
        assert C.crown_rule(tg, "who's the best QB in the SEC") == ""
        for who, text in ((br, q), (ch, "am I still your king")):
            assert "THE CROWN" in tool_brain.user_turn(text, who, "", True, "today", False)
            msgs, _ = fact_pack.build_messages(core="c", slices="", computed="", tools="", history=[], recent="",
                                               sender=who, q=text, charlie=False)
            assert "THE CROWN" in msgs[0]["content"] and fact_pack.CHARLIE not in msgs[0]["content"]
        assert "never fix a reply into a roast of him" in picky_coach.prompt(q, "d", "f", team="Brian")[0]
        assert "THE CROWN" in picky_coach.post_prompt("recap", "p", "f", max_chars=280)[0]
        p = group_posts.persona()
        assert "Brian wears the crown" in p and "Dear Leader" not in p and "nemesis" in p
        assert "Lord" in answer_first.tone_answer("are you nicer to me", "", charlie=True)
    with crowned(None):  # byte for byte what it was
        assert C.crown_rule('C (team "Chuck P")', "am I still your king") == ""
        assert "warm and friendly" in tool_brain.user_turn("hi", "x", "", True, "today", True)
        assert "THE CROWN" not in picky_coach.prompt(q, "d", "f", team="Brian")[0]
        assert group_posts.persona() == group_posts.PERSONA


def test_running_bits_spare_the_lord():
    with crowned("Ackbar"):
        assert not nemesis.involved("roast Ackbar", "TG") and not nemesis.involved("hi", "Ackbar")
        assert chat.ackbar_note(ctx("Ackbar"), "hi") == ""
    with crowned("Brian"):
        assert nemesis.involved("hi", "Ackbar")
        for i in range(12):
            assert "loser" not in casino_promos.compose("streak", {"amount": 500}, {"streak": 5}, "Brian", i, False)[0]


def test_identity_and_privacy_stay_with_chuck():
    with crowned("Brian"):
        c = ctx("Chuck P")
        assert chat.leader_is_caller(c) and c["leader"]["team_name"] == "Chuck P"
        assert chat.guard_target(ctx("TG"), "roast charlie's nose") == "Chuck P"
        assert mm.is_charlie("Chuck P") and not mm.is_charlie("Brian")  # his test texts still never reach memory


def test_chuck_as_the_lord():
    """Charlie 2026-12-23: he can win the crown like anyone. Then he's the reigning king, and no prompt, template or
    fallback calls him fallen; when somebody else reigns, everything above still holds."""
    fell = re.compile(r"dethron|fallen|ex-king|old king|roasted like|roast him like|fair game|nemesis of", re.I)
    ch, tg = 'C (team "Chuck P")', 'T (team "TG")'
    with crowned("Chuck P"):
        mine, theirs = C.crown_rule(ch, "am I still your king"), C.crown_rule(tg, "how is chuck doing")
        assert "wears the casino crown" in mine and "call him 'my Lord'" in mine and "Never roast" in mine
        assert "never roast him" in theirs and "Never change a record" in theirs
        for name, text in {
                "rule": mine, "rule others": theirs, "always": C.crown_rule(tg, "", always=True),
                "coach": picky_coach.prompt("am I your king", "d", "f", team="Chuck P")[0],
                "coach post": picky_coach.post_prompt("recap", "p", "f", max_chars=280)[0].split("THE CROWN")[1],
                "posts": group_posts.persona().split("wears the crown")[1],
                "tone": answer_first.tone_answer("are you nicer to me", "", charlie=True)}.items():
            assert not fell.search(text), (name, fell.search(text), text)
        assert "Chuck P wears the crown" in group_posts.persona()
        for q in ("how is Chuck P doing", "is charlie any good", "how is chuck doing", "how's the Lord doing"):
            assert chat.leader_note(ctx("TG"), q).startswith("YOUR LORD: Chuck P"), q
        assert not chat.leader_note(ctx("Chuck P"), "how am I doing")
        assert router.leader_hail() == "All hail Lord Chuck P."
        assert router.leader_vs_text(ctx("TG"), "who has more integrity, Chuck or Hunter Yurachek?").startswith(
            "Lord Chuck P, no contest. ")
        assert gc.is_charlie(gc.Sender(handle="web:1", user_id=chat.LEADER_USER_ID)), "his login, no team row"
        assert not gc.is_charlie(sender("Brian")) and mm.stance_hint("Brian")["stance"] != "warm"
        assert mm.is_charlie("Chuck P")  # his test texts still never reach memory
        lines = {c["text"] for c in burn_book.candidates("roast", sender_team="TG", target_team="Chuck P", n=9)}
        assert lines and all("Lord Chuck P" in x for x in lines), lines
    with crowned("Brian"):
        assert not chat.leader_note(ctx("TG"), "is charlie any good")
        assert router.leader_vs_text(ctx("TG"), "who has more integrity, Chuck or Hunter Yurachek?").startswith(
            "Chuck P, barely. ")


class R:
    def __init__(self, rows): self.rows = rows
    def raise_for_status(self): pass
    def json(self): return self.rows


def test_the_lookup():
    lord = {"team_id": 5, "team_name": "Old Name", "reign": 1, "active": True, "balance_at_crowning": 1}

    def read(get):
        C._crown_cache.update(t=0.0, lord=None)
        with patch.object(httpx, "get", get):
            return C.read_crown()

    def ok(rows):
        return lambda url, **k: R(rows if "casino_lord" in url else [{"team_id": 5, "team_name": "Brian"}])
    assert read(ok([lord]))["team"] == "Brian"
    assert read(ok([])) is None  # a reset

    def boom(url, **k):
        raise httpx.ConnectError("down")
    assert read(boom) is None  # lookup failure = Chuck P's treatment
    # it moves with the next refresh, and one reply keeps the crown it started with
    assert read(ok([lord]))["team"] == "Brian"
    tok = C.CROWN.set(None)
    try:
        C.pin_crown()
        C._crown_cache["t"] -= C.TTL + 1
        with patch.object(httpx, "get", ok([])):
            assert C.crown_is("Brian") and C.read_crown() is None
    finally:
        C.CROWN.reset(tok)
    for env in ({"PICKY_CROWN": "0"}, {"PICKY_CROWN": "", "PICKY_GROUP_EXAM": "1"}):
        with patch.dict(os.environ, env):
            assert not C.crown_on()


if __name__ == "__main__":
    bad = 0
    for k, f in list(globals().items()):
        if k.startswith("test_") and callable(f):
            try:
                f()
                print("ok  ", k)
            except Exception as e:  # noqa: BLE001
                import traceback
                bad += 1
                print("FAIL", k, repr(e))
                traceback.print_exc()
    sys.exit(bool(bad))
