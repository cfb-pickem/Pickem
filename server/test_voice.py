"""
Picky's voice notes (voice.py): off by default, rationed, gated, and carried by the outbox only to a watcher that
says audio_ok. Kokoro is never loaded here (synth is stubbed). No network, no LLM.

Run:  ./.venv/bin/python3 -I test_voice.py
"""

from __future__ import annotations

import json
import os
import sys
import tempfile
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
_TMP = tempfile.mkdtemp(prefix="picky-voice-test-")
os.environ["PICKY_PRIVATE_DIR"] = _TMP
os.environ["PICKY_BITS_STATE"] = str(Path(_TMP) / "bits.json")  # never the live budget
os.environ["PICKY_LIVE_FLAG_DIR"] = str(Path(_TMP) / "live")
os.environ["PICKY_LIVE_CLAUDE"] = str(Path(_TMP) / "switch.json")  # absent = off: the coach leaves posts alone
os.environ["PICKY_COACH_DIR"] = str(Path(_TMP) / "coach")
os.environ["PICKY_CLAUDE_USAGE_DIR"] = str(Path(_TMP) / "usage")
os.environ.pop("PICKY_VOICE", None)
import group_outbox as ob  # noqa: E402
import live_flag  # noqa: E402
import rare_bits  # noqa: E402
import voice  # noqa: E402

CALLS = []


def fake_synth(text, *a, **k):
    CALLS.append(text)
    return b"\x00\x00\x00\x1cftypM4A fake"


def fresh(on: bool, free: int = 50):
    CALLS.clear()
    for p in Path(_TMP).glob("**/*"):
        if p.is_file():
            p.unlink()
    if on:
        os.environ["PICKY_VOICE"] = "1"
    else:
        os.environ.pop("PICKY_VOICE", None)
    voice.synth = fake_synth
    voice._free_pct = lambda: free
    ob.save_config(dry_run=False, group_guid="any;+;league", daily_cap=50)


def _queued() -> list[dict]:
    return [json.loads(p.read_text()) for p in sorted(ob.OUTBOX.glob("*.json"))]


def test_off_by_default_never_synthesizes():
    fresh(on=False)
    assert not voice.enabled()
    assert voice.maybe_clip("saturday", ["It's Saturday, baby!"]) is None
    assert ob.post("saturday", ["It's Saturday, baby!"], "sat-off", echo=lambda *_: None) == "queued"
    assert not CALLS and "audio" not in _queued()[0]


def test_on_attaches_one_clip_then_rationed():
    fresh(on=True)
    assert ob.post("saturday", ["It's Saturday, baby!"], "sat1", echo=lambda *_: None) == "queued"
    assert CALLS == ["It's Saturday, baby!"] and _queued()[0].get("audio")
    assert not rare_bits.available("voice")  # spent: the next post is text only
    assert ob.post("preview", ["what changed"], "pv1", echo=lambda *_: None) == "queued"
    assert len(CALLS) == 1 and sum(1 for i in _queued() if i.get("audio")) == 1
    assert rare_bits.note_sent("") == [] and rare_bits.note_sent("voice note") == []  # text never spends it


def test_gates_kind_length_live_memory():
    fresh(on=True)
    assert voice.maybe_clip("ping", ["score"]) is None  # not a voice kind
    assert voice.maybe_clip("saturday", ["x" * (voice.MAX_CHARS + 1)]) is None  # too long to speak
    live_flag.DIR.mkdir(parents=True, exist_ok=True)
    flag = live_flag.DIR / "1-1"  # a member text in flight: live Picky first
    flag.touch()
    try:
        assert live_flag.busy() and voice.maybe_clip("saturday", ["go"]) is None
    finally:
        flag.unlink()
    voice._free_pct = lambda: voice.MIN_FREE_PCT - 1  # memory tight
    assert voice.maybe_clip("saturday", ["go"]) is None
    assert not CALLS and rare_bits.available("voice")  # nothing synthesized, budget untouched


def test_failed_synth_keeps_budget():
    fresh(on=True)
    voice.synth = lambda *a, **k: None
    assert voice.maybe_clip("saturday", ["go"]) is None and rare_bits.available("voice")


def test_outbox_hands_audio_only_to_audio_ok_watcher():
    fresh(on=True)
    ob.post("recap", ["Somebody went oh for five."], "rc1", echo=lambda *_: None)
    old = ob.next_item(now=None)
    assert old and "audio" not in old and old["texts"] == ["Somebody went oh for five."]
    for p in ob.OUTBOX.glob("*.json"):  # unclaim it
        d = json.loads(p.read_text())
        d.pop("claimed_at", None)
        p.write_text(json.dumps(d))
    new = ob.next_item(audio_ok=True)
    assert new and new.get("audio") and new["chat"] == "any;+;league"


def test_synth_without_install_is_none():
    import importlib
    v = importlib.reload(voice)
    assert v.synth("hi", home=Path(_TMP) / "no-kokoro") is None
    globals()["voice"] = v
    ob.voice = v


if __name__ == "__main__":
    tests = [v for k, v in dict(globals()).items() if k.startswith("test_") and callable(v)]
    failed = 0
    for fn in tests:
        try:
            fn()
            print(f"  ok  {fn.__name__}")
        except AssertionError as e:
            print(f"FAIL  {fn.__name__}: {e}")
            failed += 1
        except Exception as e:  # noqa: BLE001
            print(f"ERR   {fn.__name__}: {type(e).__name__}: {e}")
            failed += 1
    print("\nALL GREEN" if not failed else f"\n{failed} FAILED")
    sys.exit(1 if failed else 0)
