"""
Picky's HyperFrames voice video (voice.py make_video / hf_video + voice_video_hf.py): engine selection, the
fallback chain (HyperFrames -> classic -> .m4a) with fake renderers that fail, hang or grow too big, no render while
a member text is in flight or memory is low, and cards built only from the post's own facts. No Chrome, no node,
no TTS: the renderer is a fake script and the scene is only built, never rendered.

Run:  ./.venv/bin/python3 -I test_voice_hf.py
"""

from __future__ import annotations

import json
import math
import os
import re
import struct
import sys
import tempfile
import threading
import time
import wave
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
_TMP = tempfile.mkdtemp(prefix="picky-voice-hf-test-")
os.environ["PICKY_PRIVATE_DIR"] = _TMP
os.environ["PICKY_BITS_STATE"] = str(Path(_TMP) / "bits.json")  # never the live budget
os.environ["PICKY_COLD_OPEN"] = str(Path(_TMP) / "cold_open.json")  # never the live armed cold open
os.environ["PICKY_BITS"] = "off"  # Picky's own bits (auto_bits.py) never start a real preview job here
os.environ["PICKY_LIVE_FLAG_DIR"] = str(Path(_TMP) / "live")
os.environ["PICKY_LIVE_CLAUDE"] = str(Path(_TMP) / "switch.json")
os.environ["PICKY_COACH_DIR"] = str(Path(_TMP) / "coach")
os.environ["PICKY_CLAUDE_USAGE_DIR"] = str(Path(_TMP) / "usage")
os.environ.pop("PICKY_VOICE", None)
os.environ.pop("PICKY_VIDEO_ENGINE", None)
import group_outbox as ob  # noqa: E402
import live_flag  # noqa: E402
import voice  # noqa: E402
import voice_video_hf as hf  # noqa: E402

PREVIEW = ("Week 14 update since the breakdown: the market on Texas at Georgia dropped to Georgia -8.5 (was -9.5). "
           "Our line stays locked at Georgia -9.5, so factor that in. Picks lock Fri 5:00 PM CT.")
COVER = ("Cover watch: Iowa 20, Illinois 17, 7:28 left in the 4th. Illinois +8.5 is covering by 5.5. Iowa has it "
         "4th & goal at the Illinois 2, a touchdown flips it.")
SLATE = ("Saturday's pool games: Northwestern -2.5 vs Minnesota (Sat 11am); Iowa -8.5 vs Illinois (Sat 1:30pm). "
         "My sides show at kickoff, when picks lock.")

# A stand-in for voice_video_hf.py. Modes: ok | fail | big | hang (hang also starts a grandchild in its own
# session, like puppeteer's detached Chrome, and writes its pid so the test can check it was stopped too).
FAKE = Path(_TMP) / "fake_hf.py"
FAKE.write_text('''
import os, subprocess, sys, time
from pathlib import Path
a = sys.argv
out = Path(a[a.index("--out") + 1])
mode = Path(os.environ["FAKE_HF_MODE_FILE"]).read_text().strip()
Path(os.environ["FAKE_HF_MODE_FILE"] + ".ran").write_text(" ".join(a))
if mode == "ok":
    out.write_bytes(b"\\x00\\x00\\x00\\x18ftypmp42 hyperframes")
elif mode == "big":
    out.write_bytes(b"x" * (4_000_000 + 1))
elif mode == "fail":
    sys.exit(1)
elif mode == "fail-once":  # the first render fails, the next one works
    n = Path(os.environ["FAKE_HF_MODE_FILE"] + ".n")
    k = int(n.read_text()) if n.exists() else 0
    n.write_text(str(k + 1))
    if k == 0:
        sys.exit(1)
    out.write_bytes(b"\\x00\\x00\\x00\\x18ftypmp42 hyperframes")
elif mode == "slow":  # ~1.2-3 s of work (12 short sleeps; timers run late on a busy box), then the video
    Path(os.environ["FAKE_HF_MODE_FILE"] + ".kid").write_text(str(os.getpid()))
    for _ in range(12):
        time.sleep(0.1)
    out.write_bytes(b"\\x00\\x00\\x00\\x18ftypmp42 hyperframes")
elif mode == "hang":
    kid = subprocess.Popen(["/bin/sleep", "60"], start_new_session=True)
    Path(os.environ["FAKE_HF_MODE_FILE"] + ".kid").write_text(str(kid.pid))
    time.sleep(60)
''')
MODE = Path(_TMP) / "mode"
os.environ["FAKE_HF_MODE_FILE"] = str(MODE)
CLASSIC = []


def fake_classic(keep, text, *a, **k):
    CLASSIC.append(text)
    return b"\x00\x00\x00\x18ftypmp42 classic"


def setup(mode: str = "ok", free: int = 50, classic=fake_classic) -> Path:
    MODE.write_text(mode)
    for suffix in (".ran", ".kid", ".n"):
        Path(str(MODE) + suffix).unlink(missing_ok=True)
    CLASSIC.clear()
    for p in (live_flag.DIR.glob("*") if live_flag.DIR.exists() else []):
        p.unlink()
    voice.HF_SCRIPT = FAKE
    voice.HF_VIDEO_TIMEOUT = 20
    voice.HF_POLL_S = 0.1
    voice.HF_WAIT_S = 0.5  # the patient retries, shrunk: tests that want them set their own
    voice.HF_BACKOFF_S = (0.1,)
    voice.HF_LIVE_GRACE_S = 0.1
    voice.HF_PAUSE_MAX_S = 30
    voice.video = classic
    voice._free_pct = lambda: free
    os.environ.pop("PICKY_VIDEO_ENGINE", None)
    keep = Path(tempfile.mkdtemp(dir=_TMP))
    (keep / "clip.wav").write_bytes(b"RIFF")
    return keep


def ran() -> bool:
    return Path(str(MODE) + ".ran").exists()


def _alive(pid: int) -> bool:
    try:
        os.kill(pid, 0)
    except OSError:
        return False
    try:  # a zombie still answers kill(0): ask ps for its state
        st = os.popen(f"/bin/ps -o stat= -p {pid}").read().strip()
    except OSError:
        return True
    return bool(st) and not st.startswith("Z")


# --- engine selection ---------------------------------------------------------------------------------------------

def test_engine_defaults_to_hyperframes_for_scheduled_voice_kinds():
    os.environ.pop("PICKY_VIDEO_ENGINE", None)
    assert [voice.video_engine(k) for k in ("saturday", "preview", "recap", "cover")] == ["hyperframes"] * 4
    assert voice.video_engine("dm") == voice.video_engine("ping") == "classic"


def test_engine_env_switches_back_to_classic_and_ignores_junk():
    try:
        os.environ["PICKY_VIDEO_ENGINE"] = "classic"
        assert voice.video_engine("preview") == "classic"
        os.environ["PICKY_VIDEO_ENGINE"] = " HyperFrames "
        assert voice.video_engine("recap") == "hyperframes"
        os.environ["PICKY_VIDEO_ENGINE"] = "remotion"  # not an engine: the default
        assert voice.video_engine("cover") == "hyperframes" and voice.video_engine("dm") == "classic"
    finally:
        os.environ.pop("PICKY_VIDEO_ENGINE", None)


def test_classic_engine_never_starts_hyperframes():
    keep = setup("ok")
    os.environ["PICKY_VIDEO_ENGINE"] = "classic"
    try:
        mp4, engine, why = voice.make_video(keep, "Alright.", "Alright.", "preview")
    finally:
        os.environ.pop("PICKY_VIDEO_ENGINE", None)
    assert engine == "classic" and mp4.endswith(b"classic") and not ran() and why == ""


# --- the fallback chain -------------------------------------------------------------------------------------------

def test_hyperframes_ok_is_used_and_classic_is_not_run():
    keep = setup("ok")
    (keep / "times.json").write_text("[]")
    mp4, engine, why = voice.make_video(keep, "Alright, go.", PREVIEW, "preview")
    assert engine == "hyperframes" and mp4.endswith(b"hyperframes") and why == "" and not CLASSIC
    cmd = Path(str(MODE) + ".ran").read_text()
    assert "--written" in cmd and "Georgia -8.5" in cmd and "--kind preview" in cmd and "--times" in cmd


def test_hyperframes_failure_falls_back_to_classic():
    keep = setup("fail")
    mp4, engine, why = voice.make_video(keep, "Alright.", "Alright.", "recap")
    assert ran() and engine == "classic" and mp4.endswith(b"classic") and why == "failed"


def test_hyperframes_too_big_falls_back_to_classic():
    keep = setup("big")
    mp4, engine, why = voice.make_video(keep, "Alright.", "Alright.", "recap")
    assert engine == "classic" and why == "too-big"


def test_hyperframes_timeout_stops_the_whole_render_and_falls_back():
    keep = setup("hang")
    voice.HF_VIDEO_TIMEOUT = 1.5
    t0 = time.monotonic()
    mp4, engine, why = voice.make_video(keep, "Alright.", "Alright.", "saturday")
    took = time.monotonic() - t0
    assert engine == "classic" and why == "timeout" and took < 15, (engine, why, took)
    kid = int(Path(str(MODE) + ".kid").read_text())
    time.sleep(0.3)
    assert not _alive(kid), "the detached grandchild (Chrome's stand-in) is still running"


def test_both_videos_fail_sends_the_audio_alone():
    keep = setup("fail", classic=lambda *a, **k: None)
    assert voice.make_video(keep, "Alright.", "Alright.", "cover") == (None, "none", "failed")
    # through maybe_clip: the .m4a still goes and the budget is spent once
    setup("fail", classic=lambda *a, **k: None)
    os.environ["PICKY_VOICE"] = "1"
    real_synth = voice.synth

    def synth(text, *a, keep=None, **k):
        (keep / "clip.wav").write_bytes(b"RIFF")
        return b"\x00\x00\x00\x1cftypM4A fake"
    voice.synth = synth
    try:
        clip = voice.maybe_clip("cover", ["Cover watch: it's tight."])
    finally:
        voice.synth = real_synth
        os.environ.pop("PICKY_VOICE", None)
    assert clip["audio"] and "video" not in clip and clip["video_engine"] == "none" and clip["video_why"] == "failed"


def test_outbox_logs_the_engine_and_keeps_it_out_of_the_item():
    setup("ok")
    Path(os.environ["PICKY_BITS_STATE"]).unlink(missing_ok=True)  # the voice budget the test above spent
    os.environ["PICKY_VOICE"] = "1"
    real_synth = voice.synth

    def synth(text, *a, keep=None, **k):
        (keep / "clip.wav").write_bytes(b"RIFF")
        return b"\x00\x00\x00\x1cftypM4A fake"
    voice.synth = synth
    try:
        ob.save_config(dry_run=False, group_guid="any;+;league", daily_cap=50)
        assert ob.post("preview", ["Texas at Georgia, picks lock Fri 5 PM CT."], "pv-hf", echo=lambda *_: None) == "queued"
    finally:
        voice.synth = real_synth
        os.environ.pop("PICKY_VOICE", None)
    item = [json.loads(p.read_text()) for p in ob.OUTBOX.glob("*.json")][-1]
    assert item.get("video") and "video_engine" not in item and "video_why" not in item
    ev = [json.loads(ln) for ln in ob.SEND_LOG.read_text().splitlines() if '"voice-clip"' in ln][-1]
    assert ev["engine"] == "hyperframes" and ev["video"] is True


# --- live texts and memory come first -----------------------------------------------------------------------------

def test_no_render_at_all_while_a_member_text_is_in_flight():
    keep = setup("ok")
    live_flag.DIR.mkdir(parents=True, exist_ok=True)
    (live_flag.DIR / "1-1").touch()
    try:
        assert voice.make_video(keep, "Alright.", "Alright.", "preview") == (None, "none", "live")
    finally:
        (live_flag.DIR / "1-1").unlink()
    assert not ran() and not CLASSIC  # neither renderer started


def _stat(pid: int) -> str:
    return os.popen(f"/bin/ps -o stat= -p {pid}").read().strip()


def test_a_member_text_mid_render_pauses_it_and_the_render_finishes_after():
    keep = setup("slow")
    voice.HF_VIDEO_TIMEOUT = 8  # running time only: the 7.5 s pause below doesn't count against it
    live_flag.DIR.mkdir(parents=True, exist_ok=True)
    flag, kid = live_flag.DIR / "2-2", Path(str(MODE) + ".kid")
    seen = {}

    def member_texts_while_it_renders():
        for _ in range(200):
            if kid.exists():
                break
            time.sleep(0.05)
        time.sleep(0.3)
        flag.touch()
        time.sleep(1.0)
        seen["paused"] = _stat(int(kid.read_text()))
        time.sleep(6.5)  # pause + run > the timeout: paused time isn't running time
        flag.unlink()
    th = threading.Thread(target=member_texts_while_it_renders, daemon=True)
    th.start()
    try:
        mp4, engine, why = voice.make_video(keep, "Alright.", "Alright.", "preview")
    finally:
        th.join(10)
        flag.unlink(missing_ok=True)
    assert seen["paused"].startswith("T"), seen  # stopped (SIGSTOP) while live Picky answered
    assert engine == "hyperframes" and mp4.endswith(b"hyperframes") and why == "" and not CLASSIC


def test_a_render_paused_too_long_is_stopped():
    keep = setup("hang")
    voice.HF_PAUSE_MAX_S = 0.5
    live_flag.DIR.mkdir(parents=True, exist_ok=True)
    flag, kid = live_flag.DIR / "3-3", Path(str(MODE) + ".kid")

    def member_texts_once_the_render_is_up():
        for _ in range(200):
            if kid.exists():
                flag.touch()
                return
            time.sleep(0.05)
    threading.Thread(target=member_texts_once_the_render_is_up, daemon=True).start()
    t0 = time.monotonic()
    try:
        out = voice.make_video(keep, "Alright.", "Alright.", "preview")
    finally:
        flag.unlink(missing_ok=True)
    # stopped as a timeout (no retry), and with the member text still in flight no classic render either
    assert out == (None, "none", "timeout") and time.monotonic() - t0 < 15 and not CLASSIC, out
    time.sleep(0.3)
    assert not _alive(int(kid.read_text()))


def test_a_member_text_before_the_render_waits_then_renders():
    keep = setup("ok")
    voice.HF_WAIT_S = 10
    live_flag.DIR.mkdir(parents=True, exist_ok=True)
    flag = live_flag.DIR / "4-4"
    flag.touch()
    threading.Timer(0.6, lambda: flag.unlink(missing_ok=True)).start()
    t0 = time.monotonic()
    mp4, engine, why = voice.make_video(keep, "Alright.", "Alright.", "saturday")
    assert engine == "hyperframes" and why == "" and not CLASSIC and time.monotonic() - t0 >= 0.6


def test_low_memory_waits_and_retries_instead_of_going_classic():
    keep = setup("ok")
    voice.HF_WAIT_S = 10
    calls = []

    def free():
        calls.append(1)
        return voice.MIN_FREE_PCT - 1 if len(calls) <= 3 else 50  # tight for the first checks, then it frees up
    voice._free_pct = free
    mp4, engine, why = voice.make_video(keep, "Alright.", "Alright.", "recap")
    assert ran() and engine == "hyperframes" and why == "" and not CLASSIC


def test_a_failed_render_gets_one_more_try():
    keep = setup("fail-once")
    mp4, engine, why = voice.make_video(keep, "Alright.", "Alright.", "recap")
    assert engine == "hyperframes" and why == "" and not CLASSIC


def test_no_render_that_cant_finish_before_the_post_expires():
    keep = setup("ok")
    _wav(keep / "clip.wav", secs=20.0)
    # a cover alert with ~100 s left: a 20 s clip needs more than that, so the classic video goes, no render started
    mp4, engine, why = voice.make_video(keep, "Alright.", "Alright.", "cover", deadline=time.time() + 100)
    assert not ran() and engine == "classic" and why == "no-time"
    # plenty of time: HyperFrames
    keep = setup("ok")
    voice.HF_VIDEO_TIMEOUT = voice.HF_COST_FIXED_S  # the cost estimate is checked against the time left, not this
    _wav(keep / "clip.wav", secs=20.0)
    mp4, engine, why = voice.make_video(keep, "Alright.", "Alright.", "cover", deadline=time.time() + 6 * 3600)
    assert ran() and engine == "hyperframes"


def test_the_outbox_hands_the_posts_expiry_to_the_clip():
    seen = {}
    real = voice.maybe_clip
    voice.maybe_clip = lambda kind, texts, deadline=None: seen.update(kind=kind, deadline=deadline)
    try:
        ob.save_config(dry_run=False, group_guid="any;+;league", daily_cap=50)
        t0 = time.time()
        assert ob.post("cover", ["Cover watch: tight."], "cv-deadline", expires_s=240, echo=lambda *_: None) == "queued"
    finally:
        voice.maybe_clip = real
    assert seen["kind"] == "cover" and t0 + 230 < seen["deadline"] <= time.time() + 240


def test_low_memory_skips_hyperframes_for_the_classic_video():
    keep = setup("ok", free=voice.MIN_FREE_PCT - 1)
    mp4, engine, why = voice.make_video(keep, "Alright.", "Alright.", "recap")
    assert not ran() and engine == "classic" and why == "low-memory"


def test_memory_dropping_mid_render_stops_it_for_the_classic_video():
    keep = setup("hang")
    kid = Path(str(MODE) + ".kid")
    voice._free_pct = lambda: voice.HF_ABORT_FREE_PCT - 1 if kid.exists() else 50  # drops once the render is up
    mp4, engine, why = voice.make_video(keep, "Alright.", "Alright.", "recap")
    assert engine == "classic" and why == "low-memory"
    time.sleep(0.3)
    assert not _alive(int(Path(str(MODE) + ".kid").read_text()))


# --- cards: only the post's facts ---------------------------------------------------------------------------------

def test_preview_card_copies_the_post():
    c = hf.card_for(PREVIEW, "preview")
    assert c["chip"] == "WEEK 14 UPDATE" and c["lock"] == "PICKS LOCK · FRI 5:00 PM CT"
    g = c["game"]
    assert (g["away"], g["home"], g["sep"]) == ("Texas", "Georgia", "@")
    assert g["rows"] == [{"label": "MARKET", "team": "Georgia", "spread": "-8.5", "was": "-9.5", "lock": False},
                         {"label": "OUR LINE", "team": "Georgia", "spread": "-9.5", "was": None, "lock": True}]


def test_cover_card_has_the_score_and_clock_from_the_post():
    g = hf.card_for(COVER, "cover")["game"]
    assert g["score"] == {"Iowa": "20", "Illinois": "17"} and g["clock"] == "7:28 LEFT · 4TH"
    assert [(r["team"], r["spread"]) for r in g["rows"]] == [("Illinois", "+8.5")]


def test_no_game_card_for_a_slate_an_unknown_team_or_no_matchup():
    assert hf.card_for(SLATE, "saturday")["game"] is None  # two games: no single card
    assert hf.card_for(SLATE, "saturday")["lock"] == "PICKS LOCK AT KICKOFF"
    assert hf.card_for("Hogwarts at Georgia -3.5 tonight.", "preview")["game"] is None  # not in the team feed
    c = hf.card_for("Somebody in here went 2-9 last week.", "recap")
    assert c == {"chip": "RECAP", "game": None, "lock": None}


def test_grounded_rejects_numbers_or_teams_not_in_the_post():
    card = hf.card_for(PREVIEW, "preview")
    assert hf.grounded(card, PREVIEW)
    bad = json.loads(json.dumps(card))
    bad["game"]["rows"][0]["spread"] = "-7.5"  # a number the post never said
    assert not hf.grounded(bad, PREVIEW)
    bad = json.loads(json.dumps(card))
    bad["game"]["home"] = "Alabama"
    assert not hf.grounded(bad, PREVIEW)
    assert not hf.grounded({"lock": "PICKS LOCK · FRI 6:00 PM CT"}, PREVIEW)


def test_every_number_drawn_in_the_scene_is_in_the_post():
    for text, kind in ((PREVIEW, "preview"), (COVER, "cover"), (SLATE, "saturday")):
        info = _build(text, kind)
        have = set(re.findall(r"\d+(?:[.:]\d+)?", text))
        drawn = [n for s in info["drawn"] for n in re.findall(r"\d+(?:[.:]\d+)?", s)]
        assert all(n in have for n in drawn), (kind, drawn)


# --- the scene ----------------------------------------------------------------------------------------------------

def _wav(path: Path, secs: float = 4.0, rate: int = 24000) -> None:
    with wave.open(str(path), "wb") as w:
        w.setnchannels(1)
        w.setsampwidth(2)
        w.setframerate(rate)
        w.writeframes(b"".join(struct.pack("<h", int(8000 * math.sin(i / 9) * (1 if (i // 4000) % 2 else 0.05)))
                               for i in range(int(secs * rate))))


def _build(written: str, kind: str, spoken: str | None = None) -> dict:
    d = Path(tempfile.mkdtemp(dir=_TMP))
    _wav(d / "clip.wav")
    spoken = spoken or voice.speakable(written, kind)
    sents = voice.phrases(spoken)
    step = 3.8 / max(1, len(sents))
    times = [[round(0.1 + i * step, 3), round(0.1 + (i + 1) * step - 0.2, 3), s] for i, s in enumerate(sents)]
    gsap = d / "gsap.min.js"
    gsap.write_text("/* gsap stand-in */")
    font = d / "font.ttf"
    font.write_bytes(b"ttf stand-in")
    info = hf.build(d / "clip.wav", times, spoken, written, kind, d / "scene", gsap=gsap, font=font)
    info["page"] = (d / "scene/compositions/picky.html").read_text()
    info["index"] = (d / "scene/index.html").read_text()
    return info


def test_scene_shows_spoken_numbers_as_written_and_stays_local():
    info = _build(PREVIEW, "preview")
    caps = info["captions"]
    assert "-8.5," in caps and "-9.5." in caps and "14" in caps and "5:00 PM" in caps, caps
    page = info["page"]
    assert "Georgia" in page and 'id="linecard"' in page and 'id="lockchip"' in page and "WEEK 14 UPDATE" in page
    assert "http" not in page and "http" not in info["index"]  # nothing fetched: GSAP and the font are local files
    assert '@font-face { font-family: "Picky Oswald"' in page and 'font-family: "Picky Oswald"' in page
    plain = _build("Somebody in here went 2-9 last week, and it is not close.", "recap")
    assert 'id="linecard"' not in plain["page"] and 'id="lockchip"' not in plain["page"] and ">RECAP<" in plain["page"]


def test_post_text_is_escaped_in_the_scene():
    info = _build("Texas at Georgia <script>alert(1)</script> picks lock Fri 5 PM CT.", "preview",
                  spoken="Texas at Georgia <script>alert(1)</script> picks lock Friday five P M central.")
    assert "<script>alert" not in info["page"] and "&lt;script&gt;" in info["page"]


# --- the one-shot cold open (voice.cold_open_splice) --------------------------------------------------------------

FAKE_FF = Path(_TMP) / "fake_ffmpeg.py"
FAKE_FF.write_text("""#!/usr/bin/env python3
import os, sys, time
from pathlib import Path
mode = Path(os.environ["FAKE_FF_MODE"]).read_text().strip()
Path(os.environ["FAKE_FF_MODE"] + ".ran").write_text(" ".join(sys.argv))
if mode == "hang":
    time.sleep(30)
if mode == "fail":
    sys.exit(1)
Path(sys.argv[-1]).write_bytes(b"x" * 4_000_001 if mode == "big" else b"\\x00\\x00\\x00\\x18ftypmp42 gag+post")
""")
FAKE_FF.chmod(0o755)
FF_MODE = Path(_TMP) / "ff_mode"
os.environ["FAKE_FF_MODE"] = str(FF_MODE)


def arm_gag(ff: str = "ok") -> None:
    FF_MODE.write_text(ff)
    Path(str(FF_MODE) + ".ran").unlink(missing_ok=True)
    voice.FFMPEG = str(FAKE_FF)
    voice.GAG_VIDEO.write_bytes(b"\x00\x00\x00\x18ftypmp42 gag")
    voice.COLD_OPEN.write_text(json.dumps(voice.GAG_DEFAULT))


def _clip(kind: str = "preview") -> dict:
    Path(os.environ["PICKY_BITS_STATE"]).unlink(missing_ok=True)
    os.environ["PICKY_VOICE"] = "1"
    real_synth = voice.synth

    def synth(text, *a, keep=None, **k):
        (keep / "clip.wav").write_bytes(b"RIFF")
        return b"\x00\x00\x00\x1cftypM4A fake"
    voice.synth = synth
    try:
        return voice.maybe_clip(kind, ["Texas at Georgia, picks lock Fri 5 PM CT."])
    finally:
        voice.synth = real_synth
        os.environ.pop("PICKY_VOICE", None)


def test_cold_open_plays_once_in_front_of_a_hyperframes_video():
    setup("ok")
    arm_gag("ok")
    assert "Horny T.G., I'm not a chick!" in voice.cold_open_armed()["reveal"]
    clip = _clip()
    import base64
    assert base64.b64decode(clip["video"]).endswith(b"gag+post") and clip["voice_gag"] == "played"
    cmd = Path(str(FF_MODE) + ".ran").read_text()
    assert cmd.index("gag.mp4") < cmd.index("post.mp4") and "concat=n=2" in cmd  # the gag goes first
    assert not voice.COLD_OPEN.exists() and not voice.GAG_VIDEO.exists() and not voice.cold_open_armed()
    again = _clip()  # the next post: plain video, nothing armed, nothing logged
    assert base64.b64decode(again["video"]).endswith(b"hyperframes") and "voice_gag" not in again


def test_cold_open_failure_drops_the_gag_and_sends_the_normal_video():
    import base64
    for ff, why in (("fail", "dropped-splice"), ("big", "dropped-too-big"), ("hang", "dropped-splice")):
        setup("ok")
        arm_gag(ff)
        voice.GAG_SPLICE_TIMEOUT = 1.5
        t0 = time.monotonic()
        clip = _clip()
        voice.GAG_SPLICE_TIMEOUT = 20
        assert base64.b64decode(clip["video"]).endswith(b"hyperframes") and clip["voice_gag"] == why, (ff, clip.get("voice_gag"))
        assert time.monotonic() - t0 < 10 and not voice.COLD_OPEN.exists() and not voice.GAG_VIDEO.exists(), ff


def test_cold_open_waits_when_the_video_is_classic_or_missing():
    setup("fail")  # HyperFrames fails: the classic video goes, the gag stays armed for the next HyperFrames one
    arm_gag("ok")
    clip = _clip()
    assert clip["video_engine"] == "classic" and clip["voice_gag"] == "waiting" and voice.cold_open_armed()
    assert not Path(str(FF_MODE) + ".ran").exists()
    voice.GAG_VIDEO.unlink()  # a flag without its video is not armed
    assert voice.cold_open_armed() is None
    voice.COLD_OPEN.write_text("{not json")
    assert voice.cold_open_armed() is None
    voice.COLD_OPEN.unlink()


def test_cold_open_off_disarms_and_outbox_logs_it():
    setup("ok")
    arm_gag("ok")
    voice.cold_open_cli(["off"])
    assert not voice.COLD_OPEN.exists() and not voice.GAG_VIDEO.exists()
    arm_gag("ok")
    os.environ["PICKY_VOICE"] = "1"
    Path(os.environ["PICKY_BITS_STATE"]).unlink(missing_ok=True)
    real_synth = voice.synth

    def synth(text, *a, keep=None, **k):
        (keep / "clip.wav").write_bytes(b"RIFF")
        return b"\x00\x00\x00\x1cftypM4A fake"
    voice.synth = synth
    try:
        ob.save_config(dry_run=False, group_guid="any;+;league", daily_cap=50)
        assert ob.post("preview", ["Texas at Georgia, picks lock Fri 5 PM CT."], "pv-gag", echo=lambda *_: None) == "queued"
    finally:
        voice.synth = real_synth
        os.environ.pop("PICKY_VOICE", None)
    item = [json.loads(p.read_text()) for p in sorted(ob.OUTBOX.glob("*.json"))][-1]
    assert "voice_gag" not in item
    ev = [json.loads(ln) for ln in ob.SEND_LOG.read_text().splitlines() if '"voice-clip"' in ln][-1]
    assert ev["gag"] == "played"


def test_cold_open_arm_renders_both_voices_with_the_yank_then_arms():
    """arm: one watched Higgs run (--lines wig voice + Picky, --gag), wig_off = the reveal's first word minus
    WIG_LEAD_S, then HyperFrames with the gag, and the flag only after the video is on disk."""
    home = Path(_TMP) / "higgs-arm"
    (home / "venv/bin").mkdir(parents=True, exist_ok=True)
    (home / "venv/bin/python3").touch()
    seen = {}
    real = (voice._watched, voice.hf_video, voice._free_pct, dict(voice.HOMES))

    def watched(cmd, log, timeout=None, engine="voxtral"):
        seen["cmd"], seen["engine"] = cmd, engine
        times = [[0.1, 2.5, "Hey boys... miss me?"], [2.8, 4.1, "Careful, boys."], [4.3, 5.2, "Hehe."],
                 [5.5, 7.4, "I only go home with winners."], [8.4, 10.1, "Hahaha!"], [10.4, 11.1, "Sike!"],
                 [11.4, 13.4, "Horny TG, I'm not a chick!"]]
        Path(cmd[cmd.index("--times") + 1]).write_text(json.dumps(times))
        return "ok"

    def hf(keep, text, written, kind, timeout=None, gag=None):
        seen["gag"], seen["text"] = gag, text
        return b"\x00\x00\x00\x18ftypmp42 gag", ""
    voice._watched, voice.hf_video, voice._free_pct = watched, hf, (lambda: 50)
    voice.HOMES["higgs"] = home
    try:
        voice.COLD_OPEN.unlink(missing_ok=True)
        assert voice.cold_open_arm(dict(voice.GAG_DEFAULT)) == "armed"
    finally:
        voice._watched, voice.hf_video, voice._free_pct = real[:3]
        voice.HOMES.clear()
        voice.HOMES.update(real[3])
    cmd = seen["cmd"]
    lines = json.loads(cmd[cmd.index("--lines") + 1])
    assert seen["engine"] == "higgs" and cmd[cmd.index("--engine") + 1] == "higgs" and "--gag" in cmd
    assert [v for v, _ in lines] == ["female", "picky"] and "<|style:whispering|>" in lines[0][1]
    assert seen["gag"] == {"wig_off": round(8.4 - voice.WIG_LEAD_S, 3)}  # 4 intro sentences, then the reveal
    assert "<|" not in seen["text"] and seen["text"].startswith("Hey boys")
    assert voice.cold_open_armed() and voice.GAG_VIDEO.read_bytes().endswith(b"gag")
    voice.cold_open_cli(["off"])


def test_cold_open_lines_per_engine():
    hg = voice._gag_lines(voice.GAG_DEFAULT, "higgs")
    vx = voice._gag_lines(voice.GAG_DEFAULT, "voxtral")
    assert hg[0][0] == "female" and hg[1][0] == "picky" and hg[1][1] == voice.GAG_DEFAULT["reveal"]
    assert vx[0][0] == "cheerful_female" and "<|" not in vx[0][1] + vx[1][1]  # Voxtral: its preset, no tags
    assert vx[1][1] == "Hahaha! Sike! Horny TG, I'm not a chick!"
    old = dict(voice.GAG_DEFAULT, voice="cheerful_female")  # an old Voxtral-era spec on Higgs: the Higgs wig voice
    assert voice._gag_lines(old, "higgs")[0][0] == "female"
    assert len(voice._sentences(voice.GAG_DEFAULT["intro"])) == 4  # what wig_off counts


def test_cold_open_scene_has_the_wig_only_when_armed():
    d = Path(tempfile.mkdtemp(dir=_TMP))
    _wav(d / "clip.wav", secs=6.0)
    gsap, font = d / "gsap.min.js", d / "font.ttf"
    gsap.write_text("/* gsap */")
    font.write_bytes(b"ttf")
    times = [[0.1, 1.5, "Hey boys..."], [1.8, 2.6, "miss me?"], [3.0, 3.6, "Sike!"], [4.0, 5.8, "Horny TG, I'm not a chick!"]]
    text = "Hey boys... miss me? Sike! Horny TG, I'm not a chick!"
    info = hf.build(d / "clip.wav", times, text, text, "", d / "s1", gsap=gsap, font=font, gag={"wig_off": 2.65})
    page = (d / "s1/compositions/picky.html").read_text()
    assert info["gag"] and 'id="wig"' in page and "SPECIAL GUEST" in page and 'tl.to("#wig"' in page and "2.650" in page
    assert "Sike!" in info["captions"] and "chick!" in info["captions"] and "http" not in page
    assert 'id="linecard"' not in page
    plain = _build(PREVIEW, "preview")
    assert 'id="wig"' not in plain["page"] and "#wig" not in plain["page"] and not plain["gag"]
    assert 'id="boobs"' not in plain["page"] and "#boobs" not in plain["page"]


def test_every_wig_bit_has_the_fake_chest_and_it_comes_off_with_the_wig():
    """Charlie 12-04: "He doesn't have boobs in the wig bit." Cartoon balloons in a little top, part of the wig
    template for good: they bounce while the wig voice talks, and fly off in the same shake as the wig."""
    assert 'id="boobs"' in hf.WIG and 'id="boobL"' in hf.WIG and 'id="boobR"' in hf.WIG and "http" not in hf.WIG
    js = hf.gag_js(7.09, 12.0)
    lines = [ln.strip() for ln in js.split("\n")]
    def at(sel, prop):
        return [float(re.search(r",(\d+\.\d+)\);$", ln).group(1)) for ln in lines
                if ln.startswith(f'tl.to("{sel}"') and prop in ln]
    assert at("#wig", "y:3") == at("#boobs", "y:3") == [7.09]  # the same tug ...
    assert at("#wig", "rotation:55") == at("#boobs", "rotation:-60") == [7.17]  # ... and the same flight
    assert 'tl.set("#boobs",{opacity:0},7.740);' in js and 'tl.set("#wig",{opacity:0},7.740);' in js
    rep = int(re.search(r'tl.fromTo\("#boobs",\{y:0\},\{y:-1.8,duration:.2,yoyo:true,repeat:(\d+)', js).group(1))
    assert rep % 2 == 1 and 0.8 + 0.2 * (rep + 1) <= 7.09  # bouncing the whole intro, at rest before the yank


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
