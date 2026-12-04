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
os.environ["PICKY_COLD_OPEN"] = str(Path(_TMP) / "cold_open.json")  # never the live armed cold open
os.environ["PICKY_LIVE_FLAG_DIR"] = str(Path(_TMP) / "live")
os.environ["PICKY_LIVE_CLAUDE"] = str(Path(_TMP) / "switch.json")  # absent = off: the coach leaves posts alone
os.environ["PICKY_COACH_DIR"] = str(Path(_TMP) / "coach")
os.environ["PICKY_CLAUDE_USAGE_DIR"] = str(Path(_TMP) / "usage")
os.environ.pop("PICKY_VOICE", None)
import group_outbox as ob  # noqa: E402
import live_flag  # noqa: E402
import rare_bits  # noqa: E402
import voice  # noqa: E402

voice._real_synth = voice.synth
voice._real_video = voice.video

CALLS = []
KEEPS = []
VIDEOS = []


def fake_synth(text, *a, keep=None, **k):
    CALLS.append(text)
    KEEPS.append(keep)
    return b"\x00\x00\x00\x1cftypM4A fake"


def fake_video(keep, text, *a, **k):
    VIDEOS.append(text)
    return b"\x00\x00\x00\x18ftypmp42 fake"


def fresh(on: bool, free: int = 50, video: bool = True):
    CALLS.clear()
    KEEPS.clear()
    VIDEOS.clear()
    for p in Path(_TMP).glob("**/*"):
        if p.is_file():
            p.unlink()
    if on:
        os.environ["PICKY_VOICE"] = "1"
    else:
        os.environ.pop("PICKY_VOICE", None)
    if video:
        os.environ.pop("PICKY_VOICE_VIDEO", None)  # default: on with the voice
    else:
        os.environ["PICKY_VOICE_VIDEO"] = "0"
    voice.synth = fake_synth
    voice.video = fake_video
    os.environ["PICKY_VIDEO_ENGINE"] = "classic"  # these cover the classic path; test_voice_hf.py covers HyperFrames
    voice._free_pct = lambda: free
    ob.save_config(dry_run=False, group_guid="any;+;league", daily_cap=50)


def _queued() -> list[dict]:
    return [json.loads(p.read_text()) for p in sorted(ob.OUTBOX.glob("*.json"))]


def test_off_by_default_never_synthesizes():
    fresh(on=False)
    assert not voice.enabled()
    assert voice.maybe_clip("saturday", ["It's Saturday, baby!"]) is None
    assert ob.post("saturday", ["It's Saturday, baby!"], "sat-off", echo=lambda *_: None) == "queued"
    assert not CALLS and not VIDEOS and "audio" not in _queued()[0] and "video" not in _queued()[0]


def test_on_attaches_one_clip_then_rationed():
    fresh(on=True)
    assert ob.post("saturday", ["It's Saturday, baby!"], "sat1", echo=lambda *_: None) == "queued"
    assert CALLS == ["It's Saturday, baby!"] and _queued()[0].get("audio") and _queued()[0].get("video")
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


def test_video_is_on_with_the_voice_and_animates_the_spoken_line():
    fresh(on=True)
    assert voice.video_enabled()
    clip = voice.maybe_clip("recap", ["Somebody in here went 2-9 last week, and it is not close."])
    assert set(clip) == {"audio", "voice_engine", "video", "video_engine"} and clip["video_engine"] == "classic" and KEEPS[0] is not None  # the wav + timings kept for the video
    assert VIDEOS == CALLS == ["Look, somebody in here went two and nine last week, and it isn't close."]
    assert __import__("base64").b64decode(clip["video"]).startswith(b"\x00\x00\x00\x18ftyp")


def test_video_off_sends_audio_only():
    fresh(on=True, video=False)
    clip = voice.maybe_clip("saturday", ["go"])
    assert set(clip) == {"audio", "voice_engine"} and clip["voice_engine"] == "voxtral" and KEEPS == [None] and not VIDEOS
    assert not rare_bits.available("voice")


def test_failed_video_falls_back_to_audio_and_spends_once():
    fresh(on=True)
    voice.video = lambda *a, **k: None  # render failed or ran past VIDEO_TIMEOUT
    clip = voice.maybe_clip("saturday", ["go"])
    assert "video" not in clip and clip["audio"] and clip["video_engine"] == "none"
    assert not rare_bits.available("voice")


def test_video_timeout_missing_wav_and_size_cap_are_none():
    import subprocess as sp_mod
    real_video = voice.__dict__.get("_real_video")
    keep = Path(_TMP) / "keep"
    keep.mkdir(parents=True, exist_ok=True)
    assert real_video(keep, "hi") is None  # no wav: nothing to animate
    (keep / "clip.wav").write_bytes(b"RIFF")
    real_run = sp_mod.run
    seen = {}

    def slow(cmd, **k):
        seen["cmd"], seen["timeout"] = cmd, k.get("timeout")
        raise sp_mod.TimeoutExpired(cmd, k.get("timeout"))
    voice.subprocess.run = slow
    try:
        assert real_video(keep, "hi") is None and seen["timeout"] == voice.VIDEO_TIMEOUT == 20
        assert seen["cmd"][1] == "-I" and seen["cmd"][2].endswith("voice_video.py") and "--no-captions" not in seen["cmd"]
        os.environ["PICKY_VOICE_CAPTIONS"] = "0"
        real_video(keep, "hi")
        assert "--no-captions" in seen["cmd"]
        os.environ.pop("PICKY_VOICE_CAPTIONS")

        def big(cmd, **k):
            Path(cmd[cmd.index("--out") + 1]).write_bytes(b"x" * (voice.VIDEO_MAX_BYTES + 1))
            return sp_mod.CompletedProcess(cmd, 0, b"", b"")
        voice.subprocess.run = big
        assert real_video(keep, "hi") is None

        def good(cmd, **k):
            Path(cmd[cmd.index("--out") + 1]).write_bytes(b"mp4")
            return sp_mod.CompletedProcess(cmd, 0, b"", b"")
        voice.subprocess.run = good
        assert real_video(keep, "hi") == b"mp4"
    finally:
        voice.subprocess.run = real_run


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
    assert new and new.get("audio") and "video" not in new and new["chat"] == "any;+;league"


def test_outbox_hands_video_only_to_video_ok_watcher():
    fresh(on=True)
    ob.post("recap", ["Somebody went oh for five."], "rc2", echo=lambda *_: None)
    it = ob.next_item(audio_ok=True, video_ok=True)
    assert it and it.get("video") and it.get("audio")  # the .m4a rides along: the watcher's fallback


def test_speakable_spells_out_what_a_reader_would_skip():
    sp = voice.speakable
    out = sp("Picks are locked: OSU -3.5 vs. MICH. Bama over AUB 31-17!!! 🔥 https://x.co/a #3 UGA, 62% @Picky")
    assert "Ohio State minus three and a half versus Michigan" in out and "thirty-one to seventeen" in out
    assert "number three georgia" in out.lower() and "sixty-two percent" in out and "Picky" in out
    assert not __import__("re").search(r"[0-9#@%$&/🔥]|https?|\bvs\b|!!", out), out
    assert sp("We went 2-9. 2-9!") == "We went two and nine. Two and nine!"  # a record, both times
    assert sp("9-2 TCU is out.") == "Nine and two T C U is out."
    assert "eleven A M central" in sp("Picks by 11am CT") and sp("2:14 left") == "Two fourteen left."
    assert sp("o/u 54.5") == "Over under fifty-four and a half."
    assert sp("I am sure it is not over and you will not cover") == "I'm sure it isn't over and you won't cover."
    assert sp("it is time for picks, that is it") == "It's time for picks, that's it."
    assert "Sun Belt" in sp("the Sun Belt title") and "loaded" in sp("The slate is LOADED")


def test_speakable_opener_once_and_only_when_it_fits():
    sp = voice.speakable
    assert sp("Somebody in here went 2-9 last week.", "recap").startswith("Look, somebody")
    assert sp("Michigan can't run the ball at all.", "saturday").startswith("Alright, Michigan")  # a name keeps its cap
    assert sp("Look, nobody covered this week.", "recap").count("Look") == 1  # already opens with one
    assert sp("It's Saturday, baby!", "saturday") == "It's Saturday, baby!"  # too short for an opener
    assert sp("Somebody in here went 2-9 last week.", "ping") == "Somebody in here went two and nine last week."


def test_maybe_clip_speaks_the_rewritten_line():
    fresh(on=True)
    assert voice.maybe_clip("recap", ["Somebody in here went 2-9 last week, and it is not close."])
    assert CALLS == ["Look, somebody in here went two and nine last week, and it isn't close."]


def test_phrases_split_on_sentence_ends():
    assert voice.phrases("Alright. You ready? Let's go!  ") == ["Alright.", "You ready?", "Let's go!"]
    assert voice.phrases("no stop at all") == ["no stop at all"]


def test_synth_runs_the_engine_venv_with_the_engine():
    import subprocess as sp_mod
    home = Path(_TMP) / "pocket-home"
    (home / "venv/bin").mkdir(parents=True, exist_ok=True)
    (home / "venv/bin/python3").touch()
    seen = {}
    real_run = sp_mod.run

    def fake_run(cmd, **k):
        seen["cmd"] = cmd
        Path(cmd[cmd.index("--out") + 1]).write_bytes(b"m4a")
        return sp_mod.CompletedProcess(cmd, 0, b"", b"")
    voice.subprocess.run = fake_run
    try:
        real = voice.__dict__.get("_real_synth") or voice.synth
        assert real("Hi.", home=home, engine="pocket") == b"m4a"
        cmd = seen["cmd"]
        assert cmd[:2] == [str(home / "venv/bin/python3"), "-I"]
        assert cmd[cmd.index("--engine") + 1] == "pocket" and cmd[cmd.index("--voice") + 1] == "george"
        assert cmd[-2:] == ["--", "Hi."] and "--wav" not in cmd
        keep = Path(_TMP) / "keep2"
        assert real("Hi.", home=home, engine="pocket", keep=keep) == b"m4a"
        cmd = seen["cmd"]
        assert cmd[cmd.index("--wav") + 1] == str(keep / "clip.wav") and cmd[cmd.index("--times") + 1] == str(keep / "times.json")
        assert cmd[-2:] == ["--", "Hi."]
        assert real("Hi.", home=home, engine="kokoro") and seen["cmd"][seen["cmd"].index("--voice") + 1] == "am_michael"
    finally:
        voice.subprocess.run = real_run
    assert voice.ENGINE == "voxtral" and voice.HOMES["pocket"].name == "pocket-voice"
    assert voice.HOMES["voxtral"].name == "voxtral-voice" and voice.DEFAULT_VOICE["voxtral"] == "casual_male"
    assert voice.FALLBACK == {"voxtral": "pocket"}


def _chain(results, free=50):
    """synth stubbed per engine: results = {engine: bytes | None}; returns (synth_chain(...), engines tried)."""
    tried = []

    def fake(text, voice=None, home=None, engine=None, keep=None):
        e = engine or voice_mod().ENGINE
        tried.append(e)
        return results.get(e)
    v = voice_mod()
    v.synth, v._free_pct = fake, (lambda: free)
    return v.synth_chain("Hi.", keep=None), tried


def voice_mod():
    return globals()["voice"]


def test_chain_voxtral_first_then_george_then_text():
    assert _chain({"voxtral": b"vx", "pocket": b"pk"}) == ((b"vx", "voxtral", ""), ["voxtral"])
    assert _chain({"voxtral": None, "pocket": b"pk"}) == ((b"pk", "pocket", "failed"), ["voxtral", "pocket"])
    assert _chain({"voxtral": None, "pocket": None}) == ((None, "none", "failed"), ["voxtral", "pocket"])


def test_chain_low_memory_never_loads_voxtral():
    out, tried = _chain({"voxtral": b"vx", "pocket": b"pk"}, free=voice.VOXTRAL_MIN_FREE_PCT - 1)
    assert out == (b"pk", "pocket", "low-memory") and tried == ["pocket"]


def test_chain_member_text_mid_clip_means_text_only():
    live_flag.DIR.mkdir(parents=True, exist_ok=True)
    flag = live_flag.DIR / "1-2"
    flag.touch()  # Voxtral was stopped because a member text came in: no george either
    try:
        out, tried = _chain({"voxtral": None, "pocket": b"pk"})
    finally:
        flag.unlink()
    assert out == (None, "none", "live") and tried == ["voxtral"]


def test_chain_reaches_the_outbox_log():
    fresh(on=True)
    voice.synth = lambda text, voice=None, home=None, engine=None, keep=None: None if engine is None else b"pk"
    assert ob.post("cover", ["Baylor +5.5 is covering."], "cv-chain", echo=lambda *_: None) == "queued"
    q = _queued()[0]
    assert q.get("audio") and "voice_engine" not in q and "voice_why" not in q  # logged, not queued
    log = (Path(_TMP) / "picky_group_sends.jsonl").read_text()
    row = [json.loads(x) for x in log.splitlines() if '"voice-clip"' in x][-1]
    assert row["tts"] == "pocket" and row["tts_why"] == "failed", row


def test_voxtral_runs_watched_and_is_stopped_for_a_member_text():
    import subprocess as sp_mod
    home = Path(_TMP) / "voxtral-home"
    (home / "venv/bin").mkdir(parents=True, exist_ok=True)
    (home / "venv/bin/python3").touch()
    real = voice.__dict__.get("_real_synth")
    seen = {}
    real_popen = sp_mod.Popen

    def popen(cmd, *a, **k):  # stands in for the engine: sleeps, never writes the clip (ps etc. run for real)
        if "-I" not in cmd and cmd[:2] != ["/bin/sleep", "30"]:
            return real_popen(cmd, *a, **k)
        seen["cmd"], seen["k"] = cmd, k
        return real_popen(["/bin/sleep", "30"], *a, **k)
    voice.subprocess.Popen = popen
    voice._free_pct = lambda: 50
    live_flag.DIR.mkdir(parents=True, exist_ok=True)
    flag = live_flag.DIR / "1-3"
    import threading
    import time
    t = threading.Timer(0.6, flag.touch)
    t.start()
    try:
        t0 = time.monotonic()
        assert real("Hi.", home=home, engine="voxtral") is None
        assert time.monotonic() - t0 < 5  # cut within a poll or two, not at the timeout
        cmd = seen["cmd"]
        assert cmd[:2] == [str(home / "venv/bin/python3"), "-I"] and cmd[cmd.index("--voice") + 1] == "casual_male"
        assert seen["k"].get("start_new_session") is True
        assert real("Hi.", home=home, engine="voxtral") is None  # still busy: never even started
    finally:
        voice.subprocess.Popen = real_popen
        flag.unlink(missing_ok=True)
    old = voice.VOXTRAL_TIMEOUT
    voice.VOXTRAL_TIMEOUT = 0.5
    voice.subprocess.Popen = popen
    try:
        assert voice._watched(["/bin/sleep", "30"], Path(_TMP) / "vx.log") == "timeout"
        voice._free_pct = lambda: voice.VOXTRAL_ABORT_FREE_PCT - 1
        voice.VOXTRAL_TIMEOUT = 30
        assert voice._watched(["/bin/sleep", "30"], Path(_TMP) / "vx.log") == "low-memory"
    finally:
        voice.VOXTRAL_TIMEOUT = old
        voice.subprocess.Popen = real_popen


def test_level_brings_quiet_speech_up_to_george():
    import numpy as np
    x = (0.03 * np.sin(np.linspace(0, 400, 24000))).astype(np.float32)  # Voxtral-quiet
    y = voice._level(x)
    voiced = y[np.abs(x) > 0.01]  # the same samples the gain was measured on
    assert abs(float(np.sqrt(np.mean(voiced ** 2))) - voice.SPEECH_RMS) < 0.01 and np.abs(y).max() <= voice.SPEECH_PEAK + 1e-6
    spiky = np.zeros(24000, np.float32)
    spiky[100] = 0.5
    spiky[200:300] = 0.02
    assert np.abs(voice._level(spiky)).max() <= voice.SPEECH_PEAK + 1e-6  # peak-limited
    assert not voice._level(np.zeros(10, np.float32)).any()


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
