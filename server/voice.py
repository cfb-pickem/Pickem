"""
Picky's voice notes: a rare spoken clip riding along with a scheduled group post (Charlie, 2026-12-02).

Kokoro-82M (kokoro-onnx, CPU) speaks the post's first text; afconvert (built into macOS) makes it an AAC
.m4a, which the watcher attaches through the same Messages file send as pictures. Local only: no cloud TTS,
no API.

  PICKY_VOICE=1        turn it on (default OFF: no clip is ever made while it's unset or 0)
  PICKY_VOICE_NAME     Kokoro voice (default am_michael)
  PICKY_KOKORO_HOME    venv/ + models/ (default /Users/Agent/kokoro-voice)

Memory: Kokoro is never resident. Each clip is one short subprocess (the Kokoro venv, python -I) that loads
the model, writes the file and exits. A clip is skipped while a member text is in flight (live_flag) or free
memory is under MIN_FREE_PCT, so live Picky keeps the RAM and the CPU. Measured 2026-12-02 (int8 model, gemma
loaded): ~15-17 s and 300-550 MB peak RSS per ~8 s clip. The fp32 model is ~6 s but ~570-630 MB and pushed swap.

Rationed like rare_bits: at most one clip per rare_bits.BITS["voice"] window, only on VOICE_KINDS posts and
only for a short first text. The budget is spent when a clip is attached to a queued post.

CLI (run by synth() inside the Kokoro venv; also makes samples):
  <kokoro venv>/bin/python3 -I voice.py --out clip.m4a [--voice am_michael] [--speed 1.1] "text"
"""

from __future__ import annotations

import base64
import os
import subprocess
import sys
import tempfile
from pathlib import Path

KOKORO_HOME = Path(os.environ.get("PICKY_KOKORO_HOME", "/Users/Agent/kokoro-voice"))
VOICE = os.environ.get("PICKY_VOICE_NAME", "am_michael")
SPEED = 1.1                       # sports-talk pace
MODEL = "kokoro-v1.0.int8.onnx"
VOICES = "voices-v1.0.bin"
VOICE_KINDS = ("saturday", "preview", "recap", "cover")  # group_outbox post kinds that may get a clip
MAX_CHARS = 220                   # ~12 s of speech; longer posts stay text-only
TIMEOUT = 120
MIN_FREE_PCT = 20                 # kern.memorystatus_level below this: skip (int8 Kokoro peaks ~300-550 MB RSS)


def enabled() -> bool:
    return os.environ.get("PICKY_VOICE", "0") == "1"


def synth(text: str, voice: str = VOICE, home: Path | None = None) -> bytes | None:
    """The clip as .m4a bytes, or None (no Kokoro install, a failure, a timeout)."""
    home = home or KOKORO_HOME
    py = home / "venv/bin/python3"
    if not py.exists():
        return None
    with tempfile.TemporaryDirectory(prefix="picky-voice-") as d:
        out = Path(d) / "clip.m4a"
        try:
            r = subprocess.run([str(py), "-I", str(Path(__file__).resolve()), "--out", str(out), "--voice", voice,
                                "--home", str(home), "--", text], capture_output=True, timeout=TIMEOUT)
        except (OSError, subprocess.TimeoutExpired):
            return None
        return out.read_bytes() if r.returncode == 0 and out.exists() and out.stat().st_size else None


def _free_pct() -> int:
    """macOS's free-memory percentage (what memory_pressure prints); 0 if unreadable, so the clip is skipped."""
    try:
        return int(subprocess.run(["/usr/sbin/sysctl", "-n", "kern.memorystatus_level"], capture_output=True,
                                  text=True, timeout=5).stdout.strip())
    except (OSError, ValueError, subprocess.TimeoutExpired):
        return 0


def maybe_clip(kind: str, texts: list[str]) -> str | None:
    """Base64 .m4a for this post, or None. Every gate is cheap and runs before Kokoro loads."""
    import live_flag
    import rare_bits
    if not enabled() or kind not in VOICE_KINDS or not texts or len(texts[0]) > MAX_CHARS:
        return None
    if not rare_bits.available("voice") or live_flag.busy() or _free_pct() < MIN_FREE_PCT:
        return None
    clip = synth(texts[0])
    if not clip:
        return None
    rare_bits.spend("voice")
    return base64.b64encode(clip).decode()


def _render(text: str, out: Path, voice: str, speed: float, home: Path) -> None:
    import wave

    import numpy as np
    from kokoro_onnx import Kokoro

    k = Kokoro(str(home / "models" / MODEL), str(home / "models" / VOICES))
    samples, rate = k.create(text, voice=voice, speed=speed, lang="en-us")
    pcm = (np.clip(samples, -1.0, 1.0) * 32767).astype("<i2").tobytes()
    wav = out.with_suffix(".wav")
    with wave.open(str(wav), "wb") as w:
        w.setnchannels(1)
        w.setsampwidth(2)
        w.setframerate(rate)
        w.writeframes(pcm)
    subprocess.run(["/usr/bin/afconvert", "-f", "m4af", "-d", "aac", "-b", "64000", str(wav), str(out)],
                   check=True, capture_output=True)
    wav.unlink()


def main(argv: list[str]) -> int:
    import argparse
    p = argparse.ArgumentParser()
    p.add_argument("--out", required=True)
    p.add_argument("--voice", default=VOICE)
    p.add_argument("--speed", type=float, default=SPEED)
    p.add_argument("--home", default=str(KOKORO_HOME))
    p.add_argument("text")
    a = p.parse_args(argv)
    _render(a.text, Path(a.out), a.voice, a.speed, Path(a.home))
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
