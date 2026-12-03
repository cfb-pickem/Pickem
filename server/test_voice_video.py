"""
Talking Picky (voice_video.py): the mouth follows loudness and shuts in pauses, captions follow the sentences, and
a real render with the pinned ffmpeg is an iPhone-friendly MP4 (H.264 yuv420p + AAC, 720x720, small, fast).
No TTS, no network: the clip is synthetic (tone bursts with gaps).

Run:  ./.venv/bin/python3 -I test_voice_video.py
"""

from __future__ import annotations

import json
import os
import subprocess
import sys
import tempfile
import time
import wave
from pathlib import Path

import numpy as np

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
import voice_video as vv  # noqa: E402
from PIL import ImageDraw  # noqa: E402

TMP = Path(tempfile.mkdtemp(prefix="picky-video-test-"))
RATE = 24000


def bursts(spec) -> np.ndarray:
    """[(seconds, loud?), ...] -> a voice-like signal: 140 Hz buzz with a syllable wobble, or silence."""
    out = []
    for dur, loud in spec:
        t = np.arange(int(dur * RATE)) / RATE
        if loud:
            env = 0.02 + 0.45 * np.abs(np.sin(2 * np.pi * 3.5 * t))  # syllables: deep dips between them
            out.append((env * np.sign(np.sin(2 * np.pi * 140 * t)) * 0.5).astype(np.float32))
        else:
            out.append(np.zeros(len(t), np.float32))
    return np.concatenate(out)


def write_wav(x: np.ndarray, path: Path) -> Path:
    with wave.open(str(path), "wb") as w:
        w.setnchannels(1)
        w.setsampwidth(2)
        w.setframerate(RATE)
        w.writeframes((np.clip(x, -1, 1) * 32767).astype("<i2").tobytes())
    return path


def test_mouth_opens_on_sound_and_shuts_in_pauses():
    x = bursts([(0.5, False), (1.0, True), (0.6, False), (1.0, True), (0.5, False)])
    frames = int(len(x) / RATE * vv.FPS)
    m = vv.mouth_track(x, RATE, frames)
    at = lambda s: m[int(s * vv.FPS)]  # noqa: E731
    assert at(0.2) == 0 and at(1.9) == 0 and at(3.4) == 0, m  # silences: the closed smirk
    talking = [m[i] for i in range(int(0.7 * vv.FPS), int(1.4 * vv.FPS))]
    assert all(v > 0 for v in talking) and max(talking) == 3 and len(set(talking)) >= 2, talking
    assert set(m) <= {0, 1, 2, 3}


def test_pauses_split_sentences_without_timings():
    x = bursts([(0.1, False), (1.0, True), (0.35, False), (0.8, True), (0.12, False), (0.3, True), (0.2, False)])
    times = vv.pauses_to_times(x, RATE, ["First one.", "Second one."])
    assert [t[2] for t in times] == ["First one.", "Second one."]
    assert 1.1 < times[0][1] < 1.45, times  # cut in the long pause, not the short one
    assert times[-1][1] == len(x) / RATE


def test_long_sentence_captions_split_and_keep_order():
    bg = vv.background()
    font = vv._font(46)
    d = ImageDraw.Draw(bg)
    long = ("Michigan can't run the ball, can't stop the run, can't throw it either, and somehow the whole "
            "league still thinks they cover this week against a team that hasn't lost since September.")
    chunks = vv.caption_chunks([(0.0, 2.0, "Short one."), (2.3, 9.0, long)], font, d, vv.W - 100)
    assert chunks[0][2] == ["Short one."] and len(chunks) >= 3
    assert all(len(c[2]) <= 3 for c in chunks)
    assert " ".join(" ".join(c[2]) for c in chunks[1:]) == long
    assert chunks[1][0] == 2.3 and abs(chunks[-1][1] - 9.0) < 1e-6
    assert all(chunks[i][1] <= chunks[i + 1][0] + 1e-6 for i in range(len(chunks) - 1))


def test_every_face_state_draws_and_mouths_differ():
    pk = vv.Picky()
    rest = pk.sprite(0, "open", 0.0)
    shapes = [np.asarray(pk.sprite(m, "open", 0.0)) for m in range(4)]
    assert all(s.shape == shapes[0].shape for s in shapes)
    assert all(not np.array_equal(shapes[0], s) for s in shapes[1:])
    for eyes in ("half", "closed"):
        assert not np.array_equal(np.asarray(pk.sprite(0, eyes, 0.0)), np.asarray(rest))
    assert pk.sprite(0, "open", 0.0) is rest  # cached


def test_face_plan_blinks_and_is_seeded():
    eyes, glance = vv.face_plan(10 * vv.FPS, seed=3)
    assert "closed" in eyes and eyes.count("open") > 0.8 * len(eyes)
    assert (eyes, glance) == vv.face_plan(10 * vv.FPS, seed=3)


def _probe(path: Path) -> str:
    r = subprocess.run([vv.FFMPEG, "-hide_banner", "-i", str(path)], capture_output=True, text=True)
    return r.stderr


def test_real_render_is_an_iphone_mp4():
    if not Path(vv.FFMPEG).exists():
        print("  (skip: no ffmpeg at", vv.FFMPEG, ")")
        return
    x = bursts([(0.1, False), (2.0, True), (0.3, False), (2.5, True), (0.3, False), (3.0, True), (0.3, False)])
    wav = write_wav(x, TMP / "clip.wav")
    times = [[0.1, 2.1, "Alright, picks are locked, here's mine."], [2.4, 4.9, "Ohio State minus three and a half."],
             [5.2, 8.2, "But Michigan can't run the ball and I'm not overthinking it."]]
    (TMP / "times.json").write_text(json.dumps(times))
    out = TMP / "clip.mp4"
    t0 = time.time()
    r = subprocess.run([sys.executable, "-I", str(HERE / "voice_video.py"), "--wav", str(wav), "--out", str(out),
                        "--times", str(TMP / "times.json")], capture_output=True, text=True, timeout=60)
    took = time.time() - t0
    assert r.returncode == 0, r.stderr[-500:]
    info = json.loads(r.stdout.strip().splitlines()[-1])
    probe = _probe(out)
    assert "Video: h264" in probe and "yuv420p" in probe and "720x720" in probe and "Audio: aac" in probe, probe
    assert info["bytes"] < 2_000_000 and 0 < info["mouth_open_pct"] < 100, info
    assert took < 20, took  # voice.VIDEO_TIMEOUT
    with open(out, "rb") as f:
        head = f.read(64)
    assert head[4:8] == b"ftyp"
    assert out.read_bytes().find(b"moov") < out.read_bytes().find(b"mdat")  # faststart: plays while it loads
    nocap = TMP / "nocap.mp4"
    r = subprocess.run([sys.executable, "-I", str(HERE / "voice_video.py"), "--wav", str(wav), "--out", str(nocap),
                        "--text", "One. Two. Three.", "--no-captions"], capture_output=True, text=True, timeout=60)
    assert r.returncode == 0 and nocap.stat().st_size > 0, r.stderr[-500:]


def test_bad_ffmpeg_raises():
    x = bursts([(0.5, True)])
    wav = write_wav(x, TMP / "short.wav")
    try:
        vv.render(wav, TMP / "never.mp4", "Hi.", ffmpeg=str(TMP / "no-ffmpeg"))
    except (OSError, RuntimeError):
        return
    raise AssertionError("a missing ffmpeg must fail (voice.py then sends the .m4a)")


if __name__ == "__main__":
    os.environ.pop("PICKY_VOICE", None)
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
