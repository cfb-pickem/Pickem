"""
Picky's voice notes: a rare spoken clip riding along with a scheduled group post (Charlie, 2026-12-02).

The post's first text is rewritten for the ear (speakable(): contractions, short sentences, one filler, no
symbols or abbreviations read out), then spoken sentence by sentence with short breaths between, and afconvert
(built into macOS) makes an AAC .m4a that the watcher attaches through the same Messages file send as
pictures. Local only: no cloud TTS, no API.

Engines (PICKY_VOICE_ENGINE):
  voxtral (default) Mistral Voxtral-4B-TTS-2603, 4-bit MLX (mlx-audio 0.6.9, Metal), preset casual_male. Charlie picked
                    it 2026-12-04 from the v4 bake-off (option 3: "the best but they all suck"). ~3.4-3.5 GB peak,
                    18-39 s per clip. Weights CC BY-NC 4.0 (private group, non-commercial). Install: VOXTRAL_HOME.
  pocket            Kyutai Pocket TTS 4.0.1 (100M, CPU, int8), voice george. The default 12-03 to 12-04 and now
                    Voxtral's fallback. Charlie 2026-12-02: Kokoro's Michael "has to talk more human"; then marius
                    (v2) "sounds too much like a smoker now". v3 default: george.
  kokoro            Kokoro-82M (kokoro-onnx int8). The first version.
Voxtral chain (synth_chain): Voxtral -> pocket george -> no clip (the post goes as text). Voxtral is skipped when free
memory is under VOXTRAL_MIN_FREE_PCT, and stopped mid-clip (its own process group) past VOXTRAL_TIMEOUT, when a
member text comes in (live_flag) or when free memory drops under VOXTRAL_ABORT_FREE_PCT. It never starts while a
member text is in flight. Revert to george in one step: PICKY_VOICE_ENGINE=pocket in the two plists.

Voice options Charlie picks from (v3, 2026-12-02; samples in Pictures/.imessage-stage/picky-voice/v3-video/):
  1  pocket george       (the default; Charlie picked it 2026-12-03) clean, bright, quick
  2  pocket bill_boerst  PICKY_VOICE_NAME=bill_boerst: warmer and smoother
  3  kokoro am_fenrir    PICKY_VOICE_ENGINE=kokoro PICKY_VOICE_NAME=am_fenrir: studio-clean, the most upbeat
  Measured on 3 lines x 3 takes: marius had the lowest voice clarity (cepstral peak / harmonics-to-noise) of 21
  voices tried and Whisper heard a slurred word in ~1 of 6 takes; george / bill_boerst were word-perfect in all 18.

Video: with PICKY_VOICE_VIDEO on (default when voice is on) the clip also goes out as a short MP4 of the site's
Picky football talking. Two engines (PICKY_VIDEO_ENGINE; Charlie 2026-12-03 picked the HyperFrames look):
  hyperframes  voice_video_hf.py: HTML/GSAP scene rendered by a pinned local HyperFrames + headless Chrome
               (/Users/Agent/picky-hyperframes): word-by-word captions, a game/line card and a lock stamp built
               only from the post's own facts. ~100 s and ~1 GB for a 20 s clip (12-04). Default for VOICE_KINDS.
  classic      voice_video.py: the PIL football with a caption bar (PICKY_VOICE_CAPTIONS=0 drops it), ~5 s.
Fallback chain (make_video): HyperFrames, patiently (Charlie 2026-12-04: always the animated one, late beats the
classic look): a member text pauses the render (SIGSTOP, resumed after), and a render blocked by a member text or
low memory is retried for up to HF_WAIT_S. Only when it still fails, runs past HF_VIDEO_TIMEOUT or can't finish
before the post expires (cover alerts live 4 min) -> the classic video -> the .m4a alone (it's always kept; the
watcher also sends it when video can't go). Never a render started while a member text is in flight. The outbox logs which engine made the video ("voice-clip" engine=/why=).
Audio source: the videos only read the clip.wav + times.json synth() leaves in `keep`; a different TTS that writes
those two files swaps in without touching the video code.

  PICKY_VOICE=1        turn it on (default OFF: no clip is ever made while it's unset or 0)
  PICKY_VOICE_ENGINE   voxtral (default) | pocket | kokoro
  PICKY_VOICE_NAME     voice (default casual_male for voxtral, george for pocket, am_michael for kokoro)
  PICKY_VOICE_VIDEO    1 (default) | 0
  PICKY_VIDEO_ENGINE   hyperframes (default for VOICE_KINDS) | classic
  PICKY_VOICE_CAPTIONS 1 (default) | 0
  PICKY_POCKET_HOME    venv/ + hf/ (offline model cache, SHA256SUMS) (default /Users/Agent/pocket-voice)
  PICKY_KOKORO_HOME    venv/ + models/ (default /Users/Agent/kokoro-voice)
  PICKY_VOXTRAL_HOME   venv/ (mlx-audio 0.6.9, requirements.lock) + model/ (HF snapshot f98fc91b, SHA256SUMS)
                       (default /Users/Agent/voxtral-voice)

Memory: the engine is never resident. Each clip is one short subprocess (the engine's venv, python -I) that
loads the model, writes the file and exits. A clip is skipped while a member text is in flight (live_flag) or
free memory is under MIN_FREE_PCT, so live Picky keeps the RAM and the CPU. Measured 2026-12-02 with gemma
loaded, ~8-10 s clips: pocket int8 ~0.7-1.0 GB peak RSS, ~10 s per clip including the torch import (2-5 s of
generation); kokoro int8 ~0.5 GB, ~15-20 s.
v3 (2026-12-02, one ~10 s reveal line): pocket george/bill_boerst 1.0 GB peak, ~13 s; kokoro am_fenrir 0.44 GB,
~19 s; then the video 0.24 GB, ~4.7 s (they run one after the other, never together).

Cold open (Charlie, 2026-12-04): a ONE-SHOT gag in front of the next HyperFrames voice video. `voice.py cold-open
arm` renders it ahead of time, while the box is quiet: Picky in a long blonde wig says `intro` in a Voxtral female
preset, the wig is yanked off and he says `reveal` in his own voice (GAG_VIDEO), then the flag file COLD_OPEN is
written. The next voice post whose video HyperFrames made gets GAG_VIDEO spliced in front (one ffmpeg run, capped
at GAG_SPLICE_TIMEOUT), and both files are deleted the moment it's tried, so it plays once at most. Nothing is
synthesized or rendered at post time. If the splice fails or the result is too big, the normal video goes as is.
A classic/no video leaves it armed for the next one. Disarm: `voice.py cold-open off` (or delete the flag file).

Rationed like rare_bits: at most one clip per rare_bits.BITS["voice"] window, only on VOICE_KINDS posts and
only for a short first text. The budget is spent when a clip is attached to a queued post.

CLI (run by synth() inside the engine's venv; also makes samples; the text is spoken as given):
  <engine venv>/bin/python3 -I voice.py --out clip.m4a [--engine pocket] [--voice george] [--wav clip.wav]
      [--times times.json] "text"
  --wav keeps the mono PCM, --times writes [[start_s, end_s, sentence], ...]: what voice_video.py animates.
"""

from __future__ import annotations

import base64
import os
import re
import subprocess
import sys
import tempfile
from pathlib import Path

ENGINE = os.environ.get("PICKY_VOICE_ENGINE", "voxtral")
HOMES = {"pocket": Path(os.environ.get("PICKY_POCKET_HOME", "/Users/Agent/pocket-voice")),
         "kokoro": Path(os.environ.get("PICKY_KOKORO_HOME", "/Users/Agent/kokoro-voice")),
         "voxtral": Path(os.environ.get("PICKY_VOXTRAL_HOME", "/Users/Agent/voxtral-voice"))}
KOKORO_HOME = HOMES["kokoro"]
DEFAULT_VOICE = {"pocket": "george", "kokoro": "am_michael", "voxtral": "casual_male"}
FALLBACK = {"voxtral": "pocket"}  # engine -> the engine tried when it fails (pocket george: the 12-03 voice)
VOICE = os.environ.get("PICKY_VOICE_NAME") or DEFAULT_VOICE.get(ENGINE, "george")
SPEED = 1.0                       # kokoro only (1.1 sounded rushed); pocket talks at its speaker's pace
MODEL = "kokoro-v1.0.int8.onnx"
VOICES = "voices-v1.0.bin"
GAP_S = 0.3                       # breath after a sentence
GAP_LOUD_S = 0.4                  # ... after a ? or !
VOICE_KINDS = ("saturday", "preview", "recap", "cover")  # group_outbox post kinds that may get a clip
MAX_CHARS = 220                   # ~12 s of speech; longer posts stay text-only
TIMEOUT = 120
MIN_FREE_PCT = 20                 # kern.memorystatus_level below this: skip (pocket int8 peaks ~0.7-1.0 GB RSS)
VIDEO_TIMEOUT = 20                # s for the talking-Picky MP4 (~4-5 s for a 10 s clip); past it the .m4a goes alone
VIDEO_MAX_BYTES = 4_000_000       # an MP4 bigger than this isn't sent (a 10 s clip is ~0.3-0.6 MB)
VIDEO_ENGINES = ("hyperframes", "classic")
HF_SCRIPT = Path(__file__).resolve().parent / "voice_video_hf.py"
HF_VIDEO_TIMEOUT = 330            # s of running time for one HyperFrames render (paused time not counted): ~3x the
                                  # worst of 7 measured 12-04 (114 s, 22 s clip, see below); past it the classic video
HF_ABORT_FREE_PCT = 10            # free memory under this mid-render: stop it (Chrome and all), try again later
HF_POLL_S = 0.5                   # how often the render is checked against the timeout, live_flag and memory
HF_WAIT_S = 600                   # Charlie 12-04: "always" the animated video, a late post beats the classic look. A
                                  # render blocked by a member text or low memory is retried for up to this long
HF_BACKOFF_S = (30, 60, 90, 120)  # waits between low-memory retries (the last one repeats)
HF_LIVE_GRACE_S = 20              # after a member text is answered, wait this long (a follow-up text often comes)
HF_PAUSE_MAX_S = 600              # a render paused for member texts longer than this in total is stopped
HF_COST_PER_S = 4.0               # render s per s of clip (3 workers, software raster; median 12-04), +HF_COST_FIXED_S:
HF_COST_FIXED_S = 15              # only to skip a render that can't finish before the post expires (a cover alert)
HF_SEND_MARGIN_S = 40             # kept free before the post's expiry: the classic video (VIDEO_TIMEOUT) + the send
# Measured 2026-12-04 (3 workers, software raster, from a Background launchd job like the posting jobs, gemma
# loaded): 15-22 s Voxtral clips in 75-103 s quiet, 96-114 s with gemma generating the whole time; 0.9-1.4 GB peak
# for the render tree, free memory never under 15%. The old setup (1 worker, GPU) took 222-308 s for the same clips.
VOXTRAL_TIMEOUT = 80              # s for a Voxtral clip (18-39 s measured on a busy box); past it pocket george speaks
VOXTRAL_MIN_FREE_PCT = 21         # free memory under this at the start: pocket george instead (Voxtral peaks ~3.5 GB)
VOXTRAL_ABORT_FREE_PCT = 7        # free memory under this mid-clip: stop Voxtral, pocket george instead
# Measured 2026-12-04 07:15 with gemma loaded (a 21 s line): 24 s, free 21% -> 9% at the low point, ~2 GB of idle
# pages pushed to swap, gemma's RSS 7.6 -> 7.36 GB. The box idles at ~19-22% free with gemma alone.
VOXTRAL_CACHE_MB = 256            # MLX buffer-cache cap inside the Voxtral process
SPEECH_RMS = 0.115                # Voxtral comes out ~9 dB quieter than george: each sentence is brought to george's
SPEECH_PEAK = 0.89                # speech RMS (0.11-0.12 measured), peak-limited to -1 dBFS
COLD_OPEN = Path(os.environ.get("PICKY_COLD_OPEN", "/Users/Agent/cfb-pickem-private/picky_cold_open_next.json"))
GAG_VIDEO = COLD_OPEN.with_suffix(".mp4")  # the pre-rendered cold open the flag points at
GAG_SPLICE_TIMEOUT = 20           # s for the ffmpeg splice at post time (~2-4 s); past it the normal video goes
GAG_ARM_TIMEOUT = 120             # s for the arm-time Voxtral run (two short lines, ~12 s measured)
WIG_LEAD_S = 0.35                 # the wig starts flying this long before the reveal's first word
FFMPEG = os.environ.get("PICKY_FFMPEG", "/Users/Agent/picky-video/bin/ffmpeg")
GAG_DEFAULT = {"intro": "Hey boys... miss me? I've been thinking about your picks all week.",
               "voice": "cheerful_female", "reveal": "Sike! Horny TG, I'm not a chick!"}


def enabled() -> bool:
    return os.environ.get("PICKY_VOICE", "0") == "1"


def video_enabled() -> bool:
    return os.environ.get("PICKY_VOICE_VIDEO", "1") != "0"


def video_engine(kind: str) -> str:
    """PICKY_VIDEO_ENGINE if it names an engine; otherwise hyperframes for the scheduled voice kinds, else classic."""
    v = os.environ.get("PICKY_VIDEO_ENGINE", "").strip().lower()
    if v in VIDEO_ENGINES:
        return v
    return "hyperframes" if kind in VOICE_KINDS else "classic"


def synth(text: str, voice: str | None = None, home: Path | None = None, engine: str | None = None,
          keep: Path | None = None) -> bytes | None:
    """The clip as .m4a bytes, or None (no engine install, a failure, a timeout). `text` is spoken as given.
    With `keep` (a directory), clip.wav and times.json are left there for the video."""
    engine = engine or ENGINE
    voice = voice or (VOICE if engine == ENGINE else DEFAULT_VOICE.get(engine, VOICE))
    home = home or HOMES.get(engine) or HOMES["pocket"]
    py = home / "venv/bin/python3"
    if not py.exists():
        return None
    with tempfile.TemporaryDirectory(prefix="picky-voice-") as d:
        out = Path(d) / "clip.m4a"
        extra = ["--wav", str(keep / "clip.wav"), "--times", str(keep / "times.json")] if keep else []
        cmd = [str(py), "-I", str(Path(__file__).resolve()), "--out", str(out), "--voice", voice,
               "--engine", engine, "--home", str(home), *extra, "--", text]
        if engine == "voxtral":
            if _watched(cmd, Path(d) / "voxtral.log") != "ok":
                return None
        else:
            try:
                r = subprocess.run(cmd, capture_output=True, timeout=TIMEOUT)
            except (OSError, subprocess.TimeoutExpired):
                return None
            if r.returncode != 0:
                return None
        return out.read_bytes() if out.exists() and out.stat().st_size else None


def _watched(cmd: list[str], log_path: Path, timeout: float | None = None) -> str:
    """Run a Voxtral clip in its own process group: "ok" | "live" | "low-memory" | "timeout" | "failed". Checked every
    HF_POLL_S s and stopped past VOXTRAL_TIMEOUT, when a member text comes in or free memory drops under
    VOXTRAL_ABORT_FREE_PCT, so live Picky gets the GPU and the RAM back at once."""
    import time

    import live_flag
    timeout = VOXTRAL_TIMEOUT if timeout is None else timeout
    if live_flag.busy():
        return "live"
    try:
        with open(log_path, "wb") as log:
            p = subprocess.Popen(cmd, stdin=subprocess.DEVNULL, stdout=log, stderr=log, start_new_session=True)
    except OSError:
        return "failed"
    t0 = time.monotonic()
    while p.poll() is None:
        why = ("timeout" if time.monotonic() - t0 > timeout else "live" if live_flag.busy()
               else "low-memory" if _free_pct() < VOXTRAL_ABORT_FREE_PCT else "")
        if why:
            _kill_tree(p)
            return why
        time.sleep(HF_POLL_S)
    return "ok" if p.returncode == 0 else "failed"


def synth_chain(text: str, keep: Path | None = None) -> tuple[bytes | None, str, str]:
    """(the .m4a or None, the engine that spoke it, why the first engine didn't: "" when it did). ENGINE first; when
    it has a FALLBACK (voxtral -> pocket) and is skipped for low memory or fails, the fallback speaks instead."""
    import live_flag
    engine, why = ENGINE, ""
    fb = FALLBACK.get(engine)
    if fb and engine == "voxtral" and _free_pct() < VOXTRAL_MIN_FREE_PCT:
        engine, why = fb, "low-memory"
    else:
        audio = synth(text, keep=keep)
        if audio or not fb:
            return audio, engine, ""
        engine, why = fb, "failed"
        if live_flag.busy():  # a member text came in mid-clip: live Picky first, the post goes as text
            return None, "none", "live"
    audio = synth(text, engine=engine, keep=keep)
    return (audio, engine, why) if audio else (None, "none", why)


def video(keep: Path, text: str, timeout: float = VIDEO_TIMEOUT) -> bytes | None:
    """The talking-Picky MP4 for a clip synth() left in `keep`, or None (no wav, a failure, over `timeout` s,
    too big). Its own process (this interpreter, -I) so a hang is killed and the .m4a still goes."""
    wav, out = keep / "clip.wav", keep / "clip.mp4"
    if not wav.exists():
        return None
    cmd = [sys.executable, "-I", str(Path(__file__).resolve().parent / "voice_video.py"), "--wav", str(wav),
           "--out", str(out), "--text", text]
    if (keep / "times.json").exists():
        cmd += ["--times", str(keep / "times.json")]
    if os.environ.get("PICKY_VOICE_CAPTIONS", "1") == "0":
        cmd.append("--no-captions")
    try:
        r = subprocess.run(cmd, capture_output=True, timeout=timeout)
    except (OSError, subprocess.TimeoutExpired):
        return None
    if r.returncode != 0 or not out.exists() or not 0 < out.stat().st_size <= VIDEO_MAX_BYTES:
        return None
    return out.read_bytes()


def _descendants(pid: int) -> list[int]:
    try:
        ps = subprocess.run(["/bin/ps", "-A", "-o", "pid=,ppid="], capture_output=True, text=True, timeout=5).stdout
    except (OSError, subprocess.TimeoutExpired):
        return []
    kids: dict[int, list[int]] = {}
    for ln in ps.splitlines():
        f = ln.split()
        if len(f) == 2 and f[0].isdigit() and f[1].isdigit():
            kids.setdefault(int(f[1]), []).append(int(f[0]))
    out, todo = [], [pid]
    while todo:
        for k in kids.get(todo.pop(), []):
            out.append(k)
            todo.append(k)
    return out


def _kill_tree(p: subprocess.Popen) -> None:
    """Stop a render and everything it started. Chrome runs in its own process group (puppeteer detaches it), so
    the descendants are found by parent pid as well as by our group. TERM first (puppeteer closes Chrome), then KILL."""
    import signal
    pids: set[int] = set()
    for sig in (signal.SIGTERM, signal.SIGKILL):
        pids |= set(_descendants(p.pid))  # kept across rounds: Chrome's helpers are orphaned once it exits
        try:
            os.killpg(p.pid, sig)
        except OSError:
            pass
        for pid in pids:
            try:
                os.kill(pid, sig)
            except OSError:
                pass
        try:
            p.wait(timeout=5)
            if sig == signal.SIGTERM and not any(_alive(x) for x in pids):
                return
        except subprocess.TimeoutExpired:
            pass


def _alive(pid: int) -> bool:
    try:
        os.kill(pid, 0)
        return True
    except OSError:
        return False


def _signal_tree(p: subprocess.Popen, sig: int) -> None:
    """Send `sig` to the render's process group and every descendant (Chrome detaches into its own group)."""
    for pid in [p.pid, *_descendants(p.pid)]:
        try:
            os.kill(pid, sig)
        except OSError:
            pass
    try:
        os.killpg(p.pid, sig)
    except OSError:
        pass


def hf_video(keep: Path, text: str, written: str = "", kind: str = "",
             timeout: float = HF_VIDEO_TIMEOUT, gag: dict | None = None,
             wall: float | None = None) -> tuple[bytes | None, str]:
    """(the HyperFrames MP4 or None, why: "ok" | "no-wav" | "live" | "low-memory" | "timeout" | "failed" |
    "too-big"). Its own process group, checked every HF_POLL_S s. While a member text is being answered the whole
    render (Chrome too) is paused with SIGSTOP and resumed after, so live Picky gets the CPU and nothing is lost;
    `timeout` counts running time only, `wall` (if given) running + paused. Stopped past either, after HF_PAUSE_MAX_S
    of pauses, or when free memory
    drops under HF_ABORT_FREE_PCT. Never starts while a member text is in flight or free memory is under
    MIN_FREE_PCT."""
    import signal
    import time

    import live_flag
    wav, out = keep / "clip.wav", keep / "clip-hf.mp4"
    if not wav.exists():
        return None, "no-wav"
    if live_flag.busy():
        return None, "live"
    if _free_pct() < MIN_FREE_PCT:
        return None, "low-memory"
    cmd = [sys.executable, "-I", str(HF_SCRIPT), "--wav", str(wav), "--out", str(out), "--text", text,
           "--written", written or text, "--kind", kind]
    if (keep / "times.json").exists():
        cmd += ["--times", str(keep / "times.json")]
    if gag:
        import json
        (keep / "gag.json").write_text(json.dumps(gag))
        cmd += ["--gag", str(keep / "gag.json")]
    try:
        with open(keep / "hf.log", "wb") as log:
            p = subprocess.Popen(cmd, stdin=subprocess.DEVNULL, stdout=log, stderr=log, start_new_session=True)
    except OSError:
        return None, "failed"
    ran = held = 0.0
    paused, last = False, time.monotonic()
    while p.poll() is None:
        now = time.monotonic()
        if paused:
            held += now - last
        else:
            ran += now - last
        last = now
        why = ("timeout" if ran > timeout or held > HF_PAUSE_MAX_S or (wall is not None and ran + held > wall)
               else "low-memory" if _free_pct() < HF_ABORT_FREE_PCT else "")
        if why:
            if paused:
                _signal_tree(p, signal.SIGCONT)  # a stopped process can't act on TERM
            _kill_tree(p)
            return None, why
        busy = live_flag.busy()
        if busy != paused:
            _signal_tree(p, signal.SIGSTOP if busy else signal.SIGCONT)
            paused = busy
        time.sleep(HF_POLL_S)
    if p.returncode != 0 or not out.exists() or not out.stat().st_size:
        return None, "failed"
    if out.stat().st_size > VIDEO_MAX_BYTES:
        return None, "too-big"
    return out.read_bytes(), "ok"


def _clip_secs(wav: Path) -> float:
    import wave
    try:
        with wave.open(str(wav)) as w:
            return w.getnframes() / w.getframerate()
    except (OSError, EOFError, wave.Error):
        return 0.0


def hf_video_patient(keep: Path, text: str, written: str = "", kind: str = "",
                     deadline: float | None = None) -> tuple[bytes | None, str]:
    """hf_video, retried while a member text or low memory blocks it: up to HF_WAIT_S of waiting (low memory backs
    off HF_BACKOFF_S; a member text: until it's answered + HF_LIVE_GRACE_S), one more try after a failed render.
    `deadline` (epoch s, the post's expiry): no render that can't finish HF_SEND_MARGIN_S before it ("no-time")."""
    import time

    import live_flag
    give_up = time.monotonic() + HF_WAIT_S
    est = HF_COST_FIXED_S + HF_COST_PER_S * _clip_secs(keep / "clip.wav")
    waits = fails = 0
    why = ""
    while True:
        budget, left = HF_VIDEO_TIMEOUT, None
        if deadline is not None:
            left = deadline - time.time() - HF_SEND_MARGIN_S
            if left < est:
                return None, why or "no-time"
            budget = min(budget, left)
        mp4, why = hf_video(keep, text, written, kind, timeout=budget, wall=left)
        if mp4 or why in ("no-wav", "too-big", "timeout"):
            return mp4, why
        if why == "failed":
            fails += 1
            if fails > 1:
                return None, why
            continue
        pause = HF_LIVE_GRACE_S if why == "live" else HF_BACKOFF_S[min(waits, len(HF_BACKOFF_S) - 1)]
        waits += why != "live"
        while True:
            if time.monotonic() + pause > give_up:
                return None, why
            time.sleep(pause)
            if not live_flag.busy():
                break
            pause = HF_LIVE_GRACE_S


def make_video(keep: Path, text: str, written: str = "", kind: str = "",
               deadline: float | None = None) -> tuple[bytes | None, str, str]:
    """(the MP4 or None, the engine that made it: hyperframes | classic | none, why HyperFrames didn't: "" when it
    did or wasn't asked). The chain: HyperFrames (patient: waits out member texts and low memory, see
    hf_video_patient) -> classic, the last resort -> none (the caller sends the .m4a)."""
    import live_flag
    why = ""
    if video_engine(kind) == "hyperframes":
        mp4, why = hf_video_patient(keep, text, written, kind, deadline=deadline)
        if mp4:
            return mp4, "hyperframes", ""
    if live_flag.busy():  # a member text came in: no render at all, the .m4a goes
        return None, "none", why or "live"
    mp4 = video(keep, text)
    return (mp4, "classic", why) if mp4 else (None, "none", why or "classic-failed")


def cold_open_armed() -> dict | None:
    """The armed cold open {"intro", "voice", "reveal"} or None (no flag, one that doesn't parse, or no video)."""
    import json
    try:
        d = json.loads(COLD_OPEN.read_text())
    except (OSError, ValueError):
        return None
    if not isinstance(d, dict) or not all(isinstance(d.get(k), str) and d[k].strip() for k in GAG_DEFAULT):
        return None
    return d if GAG_VIDEO.exists() else None


def cold_open_arm(spec: dict) -> str:
    """Render the cold open now (Voxtral for the two lines, then HyperFrames) and arm it. Run by hand, never by a
    post; the same live/memory guards as a real clip. Returns a one-line status."""
    import json
    if not (HOMES["voxtral"] / "venv/bin/python3").exists():
        return "no Voxtral install"
    if _free_pct() < VOXTRAL_MIN_FREE_PCT:
        return f"memory too low ({_free_pct()}% free), try again when it's quiet"
    with tempfile.TemporaryDirectory(prefix="picky-gag-") as d:
        k, home = Path(d), HOMES["voxtral"]
        lines = [[spec["voice"], spec["intro"]], [DEFAULT_VOICE["voxtral"] if ENGINE != "voxtral" else VOICE,
                                                  spec["reveal"]]]
        cmd = [str(home / "venv/bin/python3"), "-I", str(Path(__file__).resolve()), "--out", str(k / "gag.m4a"),
               "--engine", "voxtral", "--home", str(home), "--wav", str(k / "clip.wav"), "--times",
               str(k / "times.json"), "--lines", json.dumps(lines), "--", spec["reveal"]]
        why = _watched(cmd, k / "voxtral.log", timeout=GAG_ARM_TIMEOUT)
        if why != "ok":
            return f"voice failed ({why})"
        times = json.loads((k / "times.json").read_text())
        n_intro = len(phrases(spec["intro"]) or [1])
        if len(times) <= n_intro:
            return "voice failed (no reveal)"
        gag = {"wig_off": round(max(0.3, times[n_intro][0] - WIG_LEAD_S), 3)}
        text = " ".join(t for _, t in lines)
        mp4, why = hf_video(k, text, text, "", timeout=GAG_ARM_TIMEOUT * 4, gag=gag)
        if not mp4:
            return f"video failed ({why})"
        GAG_VIDEO.parent.mkdir(parents=True, exist_ok=True)
        GAG_VIDEO.write_bytes(mp4)
    tmp = COLD_OPEN.with_suffix(".tmp")
    tmp.write_text(json.dumps({k: spec[k] for k in GAG_DEFAULT}, indent=1))
    os.replace(tmp, COLD_OPEN)  # the flag goes last: armed only once the video is on disk
    return "armed"


def cold_open_splice(mp4: bytes) -> tuple[bytes, str]:
    """(the video with the armed cold open in front, "played") or (the video untouched, "" when nothing is armed |
    "dropped-<why>"). Claims the gag first: the flag and its video are gone after this, whatever happens."""
    import shutil
    if not mp4 or not cold_open_armed():
        return mp4, ""
    with tempfile.TemporaryDirectory(prefix="picky-gag-") as d:
        k = Path(d)
        try:
            shutil.move(str(GAG_VIDEO), k / "gag.mp4")
            COLD_OPEN.unlink()
        except OSError:  # another post claimed it a moment ago
            return mp4, ""
        (k / "post.mp4").write_bytes(mp4)
        norm = "fps=24,scale=720:720,setsar=1,format=yuv420p"
        cmd = [FFMPEG, "-nostdin", "-v", "error", "-y", "-i", str(k / "gag.mp4"), "-i", str(k / "post.mp4"),
               "-filter_complex", f"[0:v]{norm}[v0];[1:v]{norm}[v1];[0:a]aresample=48000[a0];[1:a]aresample=48000[a1];"
               "[v0][a0][v1][a1]concat=n=2:v=1:a=1[v][a]", "-map", "[v]", "-map", "[a]", "-c:v", "libx264",
               "-preset", "veryfast", "-crf", "23", "-pix_fmt", "yuv420p", "-c:a", "aac", "-b:a", "96k", "-ac", "1",
               "-movflags", "+faststart", str(k / "out.mp4")]
        try:
            r = subprocess.run(cmd, capture_output=True, timeout=GAG_SPLICE_TIMEOUT)
        except (OSError, subprocess.TimeoutExpired):
            return mp4, "dropped-splice"
        out = k / "out.mp4"
        if r.returncode != 0 or not out.exists() or not out.stat().st_size:
            return mp4, "dropped-splice"
        if out.stat().st_size > VIDEO_MAX_BYTES:
            return mp4, "dropped-too-big"
        return out.read_bytes(), "played"


def _free_pct() -> int:
    """macOS's free-memory percentage (what memory_pressure prints); 0 if unreadable, so the clip is skipped."""
    try:
        return int(subprocess.run(["/usr/sbin/sysctl", "-n", "kern.memorystatus_level"], capture_output=True,
                                  text=True, timeout=5).stdout.strip())
    except (OSError, ValueError, subprocess.TimeoutExpired):
        return 0


# --- written -> said --------------------------------------------------------------------------------------------

ONES = ["zero", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten", "eleven", "twelve",
        "thirteen", "fourteen", "fifteen", "sixteen", "seventeen", "eighteen", "nineteen"]
TENS = ["", "", "twenty", "thirty", "forty", "fifty", "sixty", "seventy", "eighty", "ninety"]
ORD = {"one": "first", "two": "second", "three": "third", "five": "fifth", "eight": "eighth", "nine": "ninth",
       "twelve": "twelfth"}


def num(n: int) -> str:
    if n < 20:
        return ONES[n]
    if n < 100:
        return TENS[n // 10] + ("" if n % 10 == 0 else "-" + ONES[n % 10])
    if n < 1000:
        rest = n % 100
        return ONES[n // 100] + " hundred" + ("" if not rest else " " + num(rest))
    if 2000 <= n < 2100:  # years: twenty twenty-six
        return "twenty " + (num(n % 100) if n % 100 >= 10 else "oh " + ONES[n % 100] if n % 100 else "hundred")
    if n < 1_000_000:
        rest = n % 1000
        return num(n // 1000) + " thousand" + ("" if not rest else " " + num(rest))
    return str(n)


def ordinal(n: int) -> str:
    w = num(n)
    head, _, last = w.rpartition("-")
    last_ord = ORD.get(last) or (last[:-1] + "ieth" if last.endswith("y") else last + "th")
    return (head + "-" if head else "") + last_ord


def decimal(s: str) -> str:
    """'3.5' -> 'three and a half', '54' -> 'fifty-four', '2.25' -> 'two point two five'."""
    whole, _, frac = s.partition(".")
    w = num(int(whole)) if whole else "zero"
    if not frac or int(frac) == 0:
        return w
    if frac == "5":
        return ("a half" if whole in ("", "0") else w + " and a half")
    return w + " point " + " ".join(ONES[int(d)] for d in frac)


# Spoken names for the abbreviations Picky writes (exact case: "MISS" is Ole Miss, "miss" is a word). Letter-names (LSU, USC) are spelled with spaces so no engine
# tries to say them as a word.
TEAMS = {
    "OSU": "Ohio State", "MICH": "Michigan", "UGA": "Georgia", "BAMA": "Bama", "ALA": "Bama", "AUB": "Auburn",
    "ND": "Notre Dame", "PSU": "Penn State", "TENN": "Tennessee", "TEX": "Texas", "TAMU": "Texas A and M",
    "FSU": "Florida State", "UF": "Florida", "FLA": "Florida", "UNC": "North Carolina", "OU": "Oklahoma",
    "OKST": "Oklahoma State", "ORE": "Oregon", "UW": "Washington", "WASH": "Washington", "MIZ": "Mizzou",
    "MIZZ": "Mizzou", "ARK": "Arkansas", "MISS": "Ole Miss", "MSST": "Mississippi State", "MSU": "Michigan State",
    "UK": "Kentucky", "SCAR": "South Carolina", "VT": "Virginia Tech", "UVA": "Virginia", "CLEM": "Clemson",
    "LOU": "Louisville", "ISU": "Iowa State", "KU": "Kansas", "KSU": "K State", "TTU": "Texas Tech",
    "NEB": "Nebraska", "WIS": "Wisconsin", "MINN": "Minnesota", "ILL": "Illinois", "IND": "Indiana",
    "IU": "Indiana", "PUR": "Purdue", "NW": "Northwestern", "RUTG": "Rutgers", "MD": "Maryland",
    "COLO": "Colorado", "UTAH": "Utah", "ARIZ": "Arizona", "ASU": "Arizona State", "CIN": "Cincinnati",
    "BSU": "Boise State", "BOIS": "Boise State", "ORST": "Oregon State", "WSU": "Wazzu", "NCST": "N C State",
    "GT": "Georgia Tech", "DUKE": "Duke", "WAKE": "Wake", "SYR": "Syracuse", "PITT": "Pitt", "MIA": "Miami",
    "BC": "B C", "VAN": "Vandy", "VANDY": "Vandy", "BAY": "Baylor", "HOU": "Houston", "WVU": "West Virginia",
    "UNT": "North Texas", "TULN": "Tulane", "ARMY": "Army", "NAVY": "Navy", "JMU": "J M U", "USF": "U S F",
    "LSU": "L S U", "USC": "U S C", "UCLA": "U C L A", "SMU": "S M U", "TCU": "T C U", "BYU": "B Y U",
    "UCF": "U C F", "UNLV": "U N L V", "UTSA": "U T S A", "UTEP": "U-tep", "UAB": "U A B", "FIU": "F I U",
    "FAU": "F A U", "UConn": "U Conn", "UCONN": "U Conn", "NIU": "N I U", "WMU": "Western Michigan",
    "CMU": "Central Michigan", "EMU": "Eastern Michigan", "A&M": "A and M",
}
WORDS = {
    "CFP": "playoff", "ATS": "against the spread", "OT": "overtime", "2OT": "double overtime", "QB": "Q B",
    "QBs": "Q Bs", "TD": "touchdown", "TDs": "touchdowns", "FG": "field goal", "FGs": "field goals",
    "HC": "head coach", "OC": "O C", "DC": "D C", "NFL": "N F L", "SEC": "S E C", "ACC": "A C C",
    "ESPN": "E S P N", "FOX": "Fox", "CBS": "C B S", "NBC": "N B C", "ABC": "A B C",
    "lol": "", "LOL": "", "lmao": "", "LMAO": "", "smh": "", "imo": "if you ask me", "IMO": "if you ask me",
    "tbh": "honestly", "TBH": "honestly", "ngl": "not gonna lie", "rn": "right now", "w/": "with", "pts": "points",
    "yds": "yards", "Wk": "week", "wk": "week", "Sat": "Saturday", "Fri": "Friday", "Thu": "Thursday",
    "Thurs": "Thursday", "CT": "central", "ET": "eastern", "PT": "pacific", "o/u": "over under",
    "O/U": "over under", "aka": "a k a", "etc": "and so on", "vs": "versus", "VS": "versus", "v": "versus",
}
CONTRACT = [
    (r"\bdo not\b", "don't"), (r"\bdoes not\b", "doesn't"), (r"\bdid not\b", "didn't"), (r"\bis not\b", "isn't"),
    (r"\bare not\b", "aren't"), (r"\bwas not\b", "wasn't"), (r"\bwere not\b", "weren't"),
    (r"\bhave not\b", "haven't"), (r"\bhas not\b", "hasn't"), (r"\bcannot\b", "can't"), (r"\bcan not\b", "can't"),
    (r"\bwill not\b", "won't"), (r"\bwould not\b", "wouldn't"), (r"\bshould not\b", "shouldn't"),
    (r"\bcould not\b", "couldn't"), (r"\bI am\b", "I'm"), (r"\bI will\b", "I'll"), (r"\bI have\b(?= (?:been|got|seen|never|had|to)\b)", "I've"),
    (r"\byou are\b", "you're"), (r"\bwe are\b", "we're"), (r"\bthey are\b", "they're"), (r"\byou will\b", "you'll"),
    (r"\b(I|you|we|they|he|she) would\b", r"\1'd"), (r"\bwe will\b", "we'll"), (r"\bthey will\b", "they'll"), (r"\blet us\b", "let's"),
    (r"\b(it|that|there|what|who|here|he|she) is\b(?=\s+[A-Za-z])", r"\1's"),
]
STIFF = [
    (r"^\s*(ladies and gentlemen|attention(,)? (everyone|league|all)[^,.:!]*)[,.:!]\s*", ""),
    (r"\bwithout further ado,?\s*", ""), (r"\bin conclusion,?\s*", ""), (r"\bit is (now )?time for\b", "it's time for"),
    (r"\bplease be advised( that)?,?\s*", ""), (r"\bwelcome to (this week's|the) [^.!?]*?(edition|installment) of\b", "here's"),
    (r"\bkindly\s+", ""), (r"\bat this time\b", "now"), (r"\bprior to\b", "before"), (r"\bcommence\b", "start"),
    (r"\butilize\b", "use"), (r"(^|[.!?]\s+)in addition,\s*", r"\1plus, "), (r"(^|[.!?]\s+)however,\s*", r"\1but "),
    (r"(^|[.!?]\s+)therefore,?\s*", r"\1so "),
]
_PROPER = {w for name in TEAMS.values() for w in name.split()[:1]}
# One opener per clip (clips are rare: one per rare_bits "voice" window), by post kind.
FILLERS = {"saturday": "Alright,", "preview": "Alright,", "recap": "Look,", "cover": "Okay,",
           "reveal": "Alright,", "roast": "Look,", "hype": "Okay,"}
_FILLER_START = re.compile(r"^(alright|all right|okay|ok|look|so|well|yo|man|oh|listen|hey|folks|but|and|plus)\b", re.I)
_RECORD_LEAD = re.compile(r"\b(went|go|goes|going|is|are|was|were|at|sitting|record|finish|finished|be|now|start|started|stands?)\s*$", re.I)
_EMOJI = re.compile("[\U0001F000-\U0001FAFF\U00002600-\U000027BF\U0001F900-\U0001F9FF️‍←-⇿⬀-⯿]")


def _score(m: re.Match) -> str:
    a, b = int(m.group(1)), int(m.group(2))
    before = m.string[:m.start()]
    after = m.string[m.end():]
    nxt = re.match(r"\s+([A-Za-z&]+)", after)
    if a <= 15 and b <= 15 and nxt and (nxt.group(1) in TEAMS or nxt.group(1)[0].isupper()):
        return f"{'oh' if a == 0 else num(a)} and {'oh' if b == 0 else num(b)}"  # "9-2 TCU": a record
    if re.search(rf"\b{a}\s*-\s*{b}\b", before) and _RECORD_LEAD.search(before[:before.find(f"{a}-")] if f"{a}-" in before else "") or _RECORD_LEAD.search(before) or (a <= 15 and b <= 15 and re.search(r"\brecord\b|\bseason\b", m.string, re.I)):
        sa = "oh" if a == 0 else num(a)
        sb = "oh" if b == 0 else num(b)
        return f"{sa} and {sb}"
    return f"{num(a)} to {num(b)}"


def _time(m: re.Match) -> str:
    h, mi, ap = int(m.group(1)), m.group(2), (m.group(3) or "").lower()
    out = num(h)
    if mi and mi != "00":
        out += " " + ("oh " + ONES[int(mi)] if mi.startswith("0") else num(int(mi)))
    if ap:
        out += " " + ("A M" if ap.startswith("a") else "P M")
    return out


def speakable(text: str, kind: str = "") -> str:
    """A written post as a line someone would say: no URLs, emoji or symbols, numbers/scores/spreads/times/team
    abbreviations spelled out, contractions, short sentences, commas for breath, one opener by post kind."""
    t = text
    t = re.sub(r"https?://\S+", "", t)
    t = _EMOJI.sub("", t)
    t = re.sub(r"@(\w+)", r"\1", t)
    t = re.sub(r"#(\d+)\b", lambda m: "number " + num(int(m.group(1))), t)
    t = re.sub(r"\bNo\.\s*(\d+)\b", lambda m: "number " + num(int(m.group(1))), t)
    t = re.sub(r"#(\w+)", r"\1", t)
    t = re.sub(r"[—–]|\s--?\s", ", ", t)          # dashes -> breath
    t = re.sub(r"\.{2,}|…", ",", t)                    # trailing off -> comma
    t = re.sub(r"\bvs\.|\bv\.(?=\s)", "vs", t, flags=re.I)
    t = re.sub(r"(^|[.!?]\s+)((?:\S+\s+){0,3}\S+):\s+", r"\1\2, ", t)   # "My lock: X" -> "My lock, X"
    t = re.sub(r"[;:]\s+", ". ", t)                          # short sentences
    t = re.sub(r"\(([^)]*)\)", r", \1,", t)
    t = re.sub(r"\s*\n+\s*", ". ", t)
    t = re.sub(r"([!?])[!?1]+", r"\1", t)
    t = re.sub(r"\s*/\s*(?=[A-Za-z])", " or ", t) if not re.search(r"\b[oO]/[uU]\b|\bw/", t) else t
    for pat, rep in STIFF:
        t = re.sub(pat, rep, t, flags=re.I)
    for pat, rep in CONTRACT:
        t = re.sub(pat, lambda m, rep=rep: m.expand(rep) if m.group(0)[0].islower() else m.expand(rep)[0].upper() + m.expand(rep)[1:], t, flags=re.I)
    t = re.sub(r"\b(\d{1,2}):(\d\d)(?:\s*([ap])\.?m\b\.?)?", _time, t, flags=re.I)
    t = re.sub(r"\b(\d{1,2})\s*([ap])\.?m\.?\b", lambda m: num(int(m.group(1))) + (" A M" if m.group(2).lower() == "a" else " P M"), t, flags=re.I)
    t = re.sub(r"\b(\d{1,3})\s*-\s*(\d{1,3})\b(?!\s*-)", _score, t)          # 31-17 / 9-2
    t = re.sub(r"(?<![\w.])([+-])(\d+(?:\.\d+)?)\b", lambda m: ("plus " if m.group(1) == "+" else "minus ") + decimal(m.group(2)), t)
    t = re.sub(r"\$(\d+(?:\.\d\d)?)", lambda m: decimal(m.group(1).split(".")[0]) + " bucks", t)
    t = re.sub(r"(\d+(?:\.\d+)?)\s*%", lambda m: decimal(m.group(1)) + " percent", t)
    t = re.sub(r"\b(\d+)(st|nd|rd|th)\b", lambda m: ordinal(int(m.group(1))), t)
    t = re.sub(r"\b(\d+\.\d+)\b", lambda m: decimal(m.group(1)), t)
    t = re.sub(r"\b(\d+)\b", lambda m: num(int(m.group(1))), t)
    t = t.replace("&", " and ")
    t = re.sub(r"(?<![\w'/])(o/u|O/U|w/|A&M|2OT|[A-Za-z]{1,6})(?![\w'/])",
               lambda m: TEAMS.get(m.group(1), WORDS.get(m.group(1), m.group(0))), t)
    t = re.sub(r"\b[A-Z]{4,}\b", lambda m: m.group(0).lower(), t)   # shouting: LOADED -> loaded
    t = re.sub(r"[*_~`^|<>\[\]{}\\\"]", "", t)
    t = re.sub(r"\s+([,.!?])", r"\1", t)
    t = re.sub(r"[,]\s*([.!?])", r"\1", t)
    t = re.sub(r"([.!?])(?:\s*[,.])+", r"\1", t)
    t = re.sub(r",(?:\s*,)+", ",", t)
    t = re.sub(r"^[\s,.]+", "", t)
    t = re.sub(r"\s{2,}", " ", t).strip()
    # long sentences: break on ", and " / ", but " once they run past ~18 words
    out = []
    for s in re.split(r"(?<=[.!?])\s+", t):
        if len(s.split()) > 18:
            s = re.sub(r",\s+(and|but|so)\s+", lambda m: ". " + m.group(1).capitalize() + " ", s, count=1)
        out.append(s[:1].upper() + s[1:])
    t = " ".join(out)
    if t and not re.search(r"[.!?]$", t):
        t += "."
    filler = FILLERS.get(kind)
    if filler and t and not _FILLER_START.match(t) and len(t.split()) > 4:
        first = t.split()[0].strip(",.!?")
        proper = (first == "I" or first.startswith("I'") or first.isupper() or first in _PROPER
                  or re.search(rf"[a-z,]\s+{re.escape(first)}\b", t))
        t = f"{filler} {t if proper else t[:1].lower() + t[1:]}"
    return t


def maybe_clip(kind: str, texts: list[str], deadline: float | None = None) -> dict | None:
    """{"audio": base64 .m4a, "voice_engine": the TTS that spoke it, "voice_why": why Voxtral didn't (when it
    didn't), "video": base64 .mp4 (when PICKY_VOICE_VIDEO is on and it rendered in time), "video_engine": hyperframes
    | classic | none, "video_why": why HyperFrames didn't make it (when it didn't), "voice_gag": the cold open's
    outcome when one is armed (played | dropped-<why> | waiting)} for this post, or None. Every gate
    is cheap and runs before the engine loads. The outbox logs and drops the voice_* and video_* keys."""
    import live_flag
    import rare_bits
    if not enabled() or kind not in VOICE_KINDS or not texts or len(texts[0]) > MAX_CHARS:
        return None
    if not rare_bits.available("voice") or live_flag.busy() or _free_pct() < MIN_FREE_PCT:
        return None
    line = speakable(texts[0], kind)
    with tempfile.TemporaryDirectory(prefix="picky-voice-") as d:
        want_video = video_enabled()
        audio, voice_engine, voice_why = synth_chain(line, keep=Path(d) if want_video else None)
        if not audio:
            return None
        out = {"audio": base64.b64encode(audio).decode(), "voice_engine": voice_engine}
        if voice_why:
            out["voice_why"] = voice_why
        if want_video:
            mp4, engine, why = make_video(Path(d), line, texts[0], kind, deadline=deadline)
            gag_why = ""
            if mp4 and engine == "hyperframes":  # the one-shot cold open rides only on a HyperFrames video
                mp4, gag_why = cold_open_splice(mp4)
            elif cold_open_armed():
                gag_why = "waiting"  # stays armed for the next HyperFrames video
            if gag_why:
                out["voice_gag"] = gag_why
            if mp4:
                out["video"] = base64.b64encode(mp4).decode()
            out["video_engine"] = engine
            if why:
                out["video_why"] = why
    rare_bits.spend("voice")
    return out


def phrases(text: str) -> list[str]:
    """Sentences, each spoken on its own so the breaths between them are ours (and a stumble stays short)."""
    return [p.strip() for p in re.split(r"(?<=[.!?])\s+", text) if p.strip()]


def _speak_pieces(pieces: list[str], engine: str, voice: str, speed: float, home: Path):
    """Yield (float32 samples, sample rate) per piece. Imports happen here, inside the engine's venv."""
    if engine == "voxtral":
        os.environ["HF_HUB_OFFLINE"] = "1"  # the model is a plain local directory; never the network
        os.environ["HF_HUB_DISABLE_TELEMETRY"] = "1"
        import mlx.core as mx
        import numpy as np
        from mlx_audio.tts.utils import load_model
        mx.set_cache_limit(VOXTRAL_CACHE_MB * 2**20)
        model = load_model(home / "model")
        for i, p in enumerate(pieces):
            v = voice[i] if isinstance(voice, list) else voice  # a list: one preset per piece (the cold open)
            x = np.concatenate([np.asarray(r.audio, np.float32).reshape(-1)
                                for r in model.generate(text=p, voice=v, verbose=False)])
            yield _level(x), model.sample_rate
    elif engine == "pocket":
        os.environ["HF_HOME"] = str(home / "hf")  # pinned revisions, cached; never the network
        os.environ["HF_HUB_OFFLINE"] = "1"
        os.environ["HF_HUB_DISABLE_TELEMETRY"] = "1"
        import torch
        from pocket_tts import TTSModel
        torch.set_num_threads(4)
        model = TTSModel.load_model(quantize=True)
        state = model.get_state_for_audio_prompt(voice)
        for p in pieces:
            yield model.generate_audio(state, p).numpy().reshape(-1), model.sample_rate
    else:
        from kokoro_onnx import Kokoro
        k = Kokoro(str(home / "models" / MODEL), str(home / "models" / VOICES))
        for p in pieces:
            yield k.create(p, voice=voice, speed=speed, lang="en-us")


def _level(x):
    """A sentence brought to george's speech loudness (SPEECH_RMS over the voiced samples), peak-limited."""
    import numpy as np
    voiced = x[np.abs(x) > 0.01]
    if not len(voiced) or not np.abs(x).max():
        return x
    return x * min(SPEECH_RMS / float(np.sqrt(np.mean(voiced ** 2))), SPEECH_PEAK / float(np.abs(x).max()))


def _trim(x, rate: int, thr: float = 0.005):
    import numpy as np
    loud = np.where(np.abs(x) > thr)[0]
    if not len(loud):
        return x
    return x[max(0, loud[0] - int(0.03 * rate)):min(len(x), loud[-1] + int(0.15 * rate))]  # keep soft word ends


def _render(text: str, out: Path, voice: str, speed: float, home: Path, engine: str = "pocket",
            keep_wav: Path | None = None, times_out: Path | None = None, lines: list | None = None) -> None:
    import json
    import wave

    import numpy as np

    if lines:  # [[voice, text], ...]: each line's sentences in its own voice (voxtral only)
        pairs = [(v, p) for v, t in lines for p in (phrases(t) or [t])]
        pieces, voice = [p for _, p in pairs], [v for v, _ in pairs]
    else:
        pieces = phrases(text) or [text]
    segs, rate, times, at = [], 24000, [], 0
    for piece, (x, rate) in zip(pieces, _speak_pieces(pieces, engine, voice, speed, home)):
        if not segs:
            segs.append(np.zeros(int(0.1 * rate), np.float32))
            at = len(segs[0])
        said = _trim(np.asarray(x, np.float32), rate)
        times.append([round(at / rate, 3), round((at + len(said)) / rate, 3), piece])
        gap = np.zeros(int((GAP_LOUD_S if piece.endswith(("?", "!")) else GAP_S) * rate), np.float32)
        segs += [said, gap]
        at += len(said) + len(gap)
    samples = np.concatenate(segs)
    pcm = (np.clip(samples, -1.0, 1.0) * 32767).astype("<i2").tobytes()
    if times_out:
        times_out.write_text(json.dumps(times))
    wav = keep_wav or out.with_suffix(".wav")
    with wave.open(str(wav), "wb") as w:
        w.setnchannels(1)
        w.setsampwidth(2)
        w.setframerate(rate)
        w.writeframes(pcm)
    subprocess.run(["/usr/bin/afconvert", "-f", "m4af", "-d", "aac", "-b", "64000", str(wav), str(out)],
                   check=True, capture_output=True)
    if not keep_wav:
        wav.unlink()


def cold_open_cli(argv: list[str]) -> int:
    """voice.py cold-open arm [--intro ..] [--voice ..] [--reveal ..] | off | status (run with the server venv)"""
    import argparse
    sys.path.insert(0, str(Path(__file__).resolve().parent))  # live_flag etc. when run as a script under -I
    p = argparse.ArgumentParser(prog="voice.py cold-open")
    p.add_argument("cmd", choices=("arm", "off", "status"))
    for k, v in GAG_DEFAULT.items():
        p.add_argument(f"--{k}", default=v)
    a = p.parse_args(argv)
    if a.cmd == "arm":
        print(cold_open_arm({k: getattr(a, k) for k in GAG_DEFAULT}))
    elif a.cmd == "off":
        COLD_OPEN.unlink(missing_ok=True)
        GAG_VIDEO.unlink(missing_ok=True)
    spec = cold_open_armed()
    print(f"cold open ARMED for the next HyperFrames voice video: {spec}" if spec else "cold open off")
    return 0


def main(argv: list[str]) -> int:
    import argparse
    import json
    if argv[:1] == ["cold-open"]:
        return cold_open_cli(argv[1:])
    p = argparse.ArgumentParser()
    p.add_argument("--out", required=True)
    p.add_argument("--voice")
    p.add_argument("--speed", type=float, default=SPEED)
    p.add_argument("--engine", default=ENGINE, choices=sorted(HOMES))
    p.add_argument("--home")
    p.add_argument("--wav")
    p.add_argument("--times")
    p.add_argument("--lines", help='JSON [[voice, text], ...] spoken in order (voxtral only); replaces text')
    p.add_argument("text")
    a = p.parse_args(argv)
    lines = json.loads(a.lines) if a.lines else None
    if lines and a.engine != "voxtral":
        p.error("--lines needs --engine voxtral")
    _render(a.text, Path(a.out), a.voice or DEFAULT_VOICE[a.engine], a.speed, Path(a.home or HOMES[a.engine]), a.engine,
            Path(a.wav) if a.wav else None, Path(a.times) if a.times else None, lines)
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
