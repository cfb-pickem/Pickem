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
os.environ["PICKY_BITS"] = "off"  # Picky's own bits (auto_bits.py) never start a real preview job here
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
    assert set(clip) == {"audio", "voice_engine", "video", "video_engine", "auto_bit"} and clip["video_engine"] == "classic" and KEEPS[0] is not None
    assert clip["auto_bit"] == "no-hyperframes"  # Picky's own bits ride only on a HyperFrames video  # the wav + timings kept for the video
    assert VIDEOS == CALLS == ["Look, somebody in here went two and nine last week, and it isn't close."]
    assert __import__("base64").b64decode(clip["video"]).startswith(b"\x00\x00\x00\x18ftyp")


def test_video_off_sends_audio_only():
    fresh(on=True, video=False)
    clip = voice.maybe_clip("saturday", ["go"])
    assert set(clip) == {"audio", "voice_engine"} and clip["voice_engine"] == "higgs" and KEEPS == [None] and not VIDEOS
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
        assert "--kind" not in seen["cmd"]
        assert real("Hi.", home=home, engine="pocket", kind="recap") and seen["cmd"][seen["cmd"].index("--kind") + 1] == "recap"
    finally:
        voice.subprocess.run = real_run
    assert voice.ENGINE == "higgs" and voice.HOMES["higgs"].name == "higgs-voice" and voice.DEFAULT_VOICE["higgs"] == "picky"
    assert voice.HOMES["voxtral"].name == "voxtral-voice" and voice.DEFAULT_VOICE["voxtral"] == "casual_male"
    assert voice.HOMES["pocket"].name == "pocket-voice"
    assert voice.FALLBACK == {"higgs": "voxtral", "voxtral": "pocket"}  # Higgs -> Voxtral -> george -> text


def _chain(results, free=50, deadline=None, kind=""):
    """synth stubbed per engine: results = {engine: bytes | None}; free = a % or a list of readings (the last one
    repeats); the memory wait's sleep is instant. Returns (synth_chain(...), engines tried, seconds slept)."""
    tried, slept, reads = [], [], list(free) if isinstance(free, list) else [free]

    def fake(text, voice=None, home=None, engine=None, keep=None, kind=""):
        e = engine or voice_mod().ENGINE
        tried.append((e, kind) if kind else e)
        return results.get(e)

    def free_pct():
        return reads.pop(0) if len(reads) > 1 else reads[0]
    v = voice_mod()
    v.synth, v._free_pct, v._sleep = fake, free_pct, slept.append
    return v.synth_chain("Hi.", keep=None, kind=kind, deadline=deadline), tried, sum(slept)


def voice_mod():
    return globals()["voice"]


def test_chain_higgs_first_then_voxtral_then_george_then_text():
    assert _chain({"higgs": b"hg", "voxtral": b"vx"})[:2] == ((b"hg", "higgs", ""), ["higgs"])
    assert _chain({"higgs": None, "voxtral": b"vx"})[:2] == ((b"vx", "voxtral", "failed"), ["higgs", "voxtral"])
    assert _chain({"voxtral": None, "pocket": b"pk"})[:2] == ((b"pk", "pocket", "failed"), ["higgs", "voxtral", "pocket"])
    assert _chain({})[:2] == ((None, "none", "failed"), ["higgs", "voxtral", "pocket"])
    assert _chain({"higgs": b"hg"}, kind="recap")[1] == [("higgs", "recap")]  # the kind reaches the engine (tags)


def test_chain_low_memory_waits_for_higgs_then_hands_over():
    # under Higgs's floor the whole wait: Voxtral speaks; it never loads Higgs
    out, tried, slept = _chain({"higgs": b"hg", "voxtral": b"vx"}, free=voice.HIGGS_MIN_FREE_PCT - 1)
    assert out == (b"vx", "voxtral", "low-memory") and tried == ["voxtral"] and slept == voice.HIGGS_WAIT_S
    # under Voxtral's floor too: george
    out, tried, _ = _chain({"higgs": b"hg", "voxtral": b"vx", "pocket": b"pk"}, free=voice.VOXTRAL_MIN_FREE_PCT - 1)
    assert out == (b"pk", "pocket", "low-memory") and tried == ["pocket"]
    # memory comes back during the wait: Higgs after all
    out, tried, slept = _chain({"higgs": b"hg"}, free=[20, 20, 20, 50])
    assert out == (b"hg", "higgs", "") and tried == ["higgs"] and 0 < slept < voice.HIGGS_WAIT_S
    # a post that expires soon (a cover alert) never waits
    import time
    out, tried, slept = _chain({"higgs": b"hg", "voxtral": b"vx"}, free=[20, 50],
                               deadline=time.time() + voice.HIGGS_RESERVE_S - 1)
    assert out == (b"vx", "voxtral", "low-memory") and slept == 0


def test_chain_member_text_mid_clip_means_text_only():
    live_flag.DIR.mkdir(parents=True, exist_ok=True)
    flag = live_flag.DIR / "1-2"
    flag.touch()  # Higgs was stopped because a member text came in: no Voxtral or george either
    try:
        out, tried, _ = _chain({"higgs": None, "voxtral": b"vx", "pocket": b"pk"})
    finally:
        flag.unlink()
    assert out == (None, "none", "live") and tried == ["higgs"]


def test_chain_member_text_during_the_memory_wait_never_starts_higgs():
    live_flag.DIR.mkdir(parents=True, exist_ok=True)
    flag = live_flag.DIR / "1-4"
    flag.touch()
    try:  # memory is back, but a member text is in flight the whole wait: Higgs never loads
        out, tried, slept = _chain({"higgs": b"hg", "voxtral": b"vx"}, free=[20, 50])
    finally:
        flag.unlink()
    assert tried == ["voxtral"] and slept == voice.HIGGS_WAIT_S and out[2] == "low-memory"


def test_chain_reaches_the_outbox_log():
    fresh(on=True)
    voice.synth = lambda text, voice=None, home=None, engine=None, keep=None, kind="": None if engine == "higgs" else b"vx"
    assert ob.post("cover", ["Baylor +5.5 is covering."], "cv-chain", echo=lambda *_: None) == "queued"
    q = _queued()[0]
    assert q.get("audio") and "voice_engine" not in q and "voice_why" not in q  # logged, not queued
    log = (Path(_TMP) / "picky_group_sends.jsonl").read_text()
    row = [json.loads(x) for x in log.splitlines() if '"voice-clip"' in x][-1]
    assert row["tts"] == "voxtral" and row["tts_why"] == "failed", row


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
    old = voice.HIGGS_TIMEOUT
    voice.HIGGS_TIMEOUT = 0.5
    try:  # Higgs: its own timeout and its own abort floor
        voice._free_pct = lambda: 50
        assert voice._watched(["/bin/sleep", "30"], Path(_TMP) / "hg.log", engine="higgs") == "timeout"
        voice.HIGGS_TIMEOUT = 30
        voice._free_pct = lambda: voice.HIGGS_ABORT_FREE_PCT - 1
        assert voice._watched(["/bin/sleep", "30"], Path(_TMP) / "hg.log", engine="higgs") == "low-memory"
    finally:
        voice.HIGGS_TIMEOUT = old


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
