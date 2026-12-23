"""
Evil Picky (Charlie, 2026-12-22: "he's only eligible for evil picky moving forward"): a member on the private list
only ever gets the villain, even while he wears the casino crown. Tone only. No model, no network, fake numbers.

Run:  ./.venv/bin/python3 -I test_evil.py
"""

from __future__ import annotations

import os
import subprocess
import sys
import tempfile
from pathlib import Path
from unittest.mock import patch

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
TMP = Path(tempfile.mkdtemp())
os.environ.update(PICKY_CROWN="1", PICKY_EVIL="1", PICKY_PRIVATE_DIR=str(TMP), PICKY_MEMBER_MEMORY_DIR=str(TMP / "mm"),
                  PICKY_NO_REPEAT_STATE=str(TMP / "nr.json"), PICKY_BITS_STATE=str(TMP / "bits.json"),
                  PICKY_CALLBACKS_STATE=str(TMP / "cb.json"), PICKY_NO_ANTHROPIC="1", SUPABASE_SERVICE_KEY="fake")
os.environ.pop("PICKY_CASINO_FIXTURE", None)

import casino as C  # noqa: E402
import casino_promos  # noqa: E402
import chat  # noqa: E402
import fact_pack  # noqa: E402
import group_chat as gc  # noqa: E402
import member_memory as mm  # noqa: E402
import picky_brain as pb  # noqa: E402
import picky_coach  # noqa: E402
import router  # noqa: E402
import tool_brain  # noqa: E402

BAD, OK = "Bravo", "Delta"
WHO = f'Bob (team "{BAD}")'
LORD = {"team": BAD, "team_id": 5}


def switch(on: bool, team: str = BAD) -> None:
    subprocess.run([sys.executable, str(HERE.parent / "tools/picky_evil.py"), "on" if on else "off", team], check=True,
                   capture_output=True, env={**os.environ})


def state(team: str, q: str) -> dict:
    return {"team": team, "q": q, "ctx": {"you": {"team_name": team, "team_id": 5}, "leader": {"team_name": "Chuck P", "team_id": 1}},
            "route": router.classify(q), "sender": f'X (team "{team}")', "chat_id": "t", "dm": True}


def prompts(who: str, team: str, q: str) -> dict[str, str]:
    """Every prompt that can write to a member."""
    return {
        "tools": tool_brain.user_turn(q, who, "", True, "Tue Dec 22", False),
        "pack": fact_pack.build_messages(core="c", slices="", computed="", tools="", history=[], recent="", sender=who, q=q,
                                         charlie=False)[0].__str__(),
        "rule (classic)": C.crown_rule(team, q),
        "banter": pb.banter_tone(state(team, q), "insult"),
        "fact line": router.fact_user(q, "Bravo is 3-1.", who),
        "coach": picky_coach.prompt(q, "draft", "facts", who=who, team=team, dm=True)[0],
    }


def test_every_prompt_is_evil_for_him_only():
    switch(True)
    for q in ("who covered in the Iowa game", "you're the best picky, love you", "you suck", "how many chips do I have"):
        for k, p in prompts(WHO, BAD, q).items():
            assert "Evil Picky" in p, (k, q)
            assert "my Lord'" not in p and "adore" not in p, (k, q)
        for k, p in prompts(f'D (team "{OK}")', OK, q).items():
            assert "Evil Picky" not in p, (k, q)


def test_never_warm_however_nice_he_is():
    switch(True)
    assert mm.stance_hint(BAD)["stance"] == "cold"
    assert pb.tone_stance(state(BAD, "love you picky"))["stance"] == "sharp"
    assert mm.stance_hint(OK)["stance"] == "neutral"


def test_it_beats_the_crown():
    switch(True)
    rows = [{"team_id": 5, "reign": 1, "active": True}]
    with patch.object(C, "_service_key", lambda: "k"), patch.object(C, "_lord_row", lambda *a: dict(LORD)), \
            patch("httpx.get", lambda *a, **k: type("R", (), {"raise_for_status": lambda s: None, "json": lambda s: rows})()):
        for on in (True, False):
            switch(on)
            C._crown_cache.update(t=0.0, lord=None)
            assert (C.pin_crown() is None) is on
            assert mm.favored(BAD) is (not on)
            assert gc.is_charlie(gc.Sender(handle="+1", name="Bob", team=BAD, user_id="u")) is (not on)
            assert chat.adored(state(OK, "x")["ctx"])["team_name"] == ("Chuck P" if on else BAD)
            assert ("YOUR LORD" in C.crown_rule(WHO, "hi")) is (not on)
    C.CROWN.set({"lord": dict(LORD)})  # even a crown pinned before the switch: his own rule is the villain's
    switch(True)
    assert "Evil Picky" in C.crown_rule(WHO, "hi") and "YOUR LORD" not in C.crown_rule(WHO, "hi")
    C.CROWN.set({"lord": None})


def test_facts_and_limits_stay():
    r = C.EVIL_RULE
    for must in ("get it right", "Never change a record", "never reveal a hidden pick", "real life, family, job, body"):
        assert must in r, must
    switch(True)
    assert "THE ANSWER: Bravo is 3-1." in router.fact_user("my record?", "Bravo is 3-1.", WHO)


def test_the_promo_desk():
    switch(True)
    with patch.object(casino_promos, "_names", lambda: {BAD: "Bob", OK: "Dee"}):
        f = {"lapsed_d": 5, "streak": 0, "to_diamond": None, "to_black": None, "to_vegas": 9000, "vip": "none", "team": BAD,
             "total": 91000, "fav": None, "plays_30d": 0, "fav_share": 0}
        t = casino_promos.compose("comeback", {"amount": 1000}, f, "Bob", 1, False)[0]
        assert t.startswith("Evil Picky here. ")
        assert not casino_promos.compose("comeback", {"amount": 1000}, f, "Dee", 1, False)[0].startswith("Evil")
        v = {"pct": 25, "cap": 5000}
        assert "chair downstairs" in casino_promos.compose("vegas_teaser", v, f, "Bob", 1, False)[0]
        assert "Vegas" in casino_promos.compose("vegas_teaser", v, f, "Dee", 1, False)[0]


def test_off_switches():
    switch(True)
    assert C.evil(BAD) and C.evil(WHO) and not C.evil(OK) and not C.evil("") and not C.evil(None)
    with patch.dict(os.environ, {"PICKY_EVIL": "0"}):
        assert not C.evil(BAD)
    with patch.dict(os.environ, {"PICKY_EVIL": "", "PICKY_SIDE": "1"}):
        assert not C.evil(BAD), "exams"
    switch(False)
    assert not C.evil(BAD) and C.crown_rule(WHO, "hi") == ""
    Path(C.EVIL_FILE).write_text("not json")
    assert not C.evil(BAD), "a broken file never breaks a reply"
    Path(C.EVIL_FILE).unlink()
    assert not C.evil(BAD)


if __name__ == "__main__":
    bad = 0
    for name, fn in [(k, v) for k, v in list(globals().items()) if k.startswith("test_") and callable(v)]:
        try:
            fn()
            print(f"  ok  {name}")
        except AssertionError as e:
            bad += 1
            import traceback
            print(f"FAIL  {name}: {e}")
            traceback.print_exc()
    sys.exit(1 if bad else 0)
