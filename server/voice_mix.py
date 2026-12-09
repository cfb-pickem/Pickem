"""
Picky's clip mixer (Charlie 2026-12-04: "smooth out those transitions ... permanently"). numpy only, so it runs inside
every TTS venv and in the server venv's tests.

Every clip is assembled the same way, whatever engine spoke it:
  1. trim()   each separately rendered piece loses its lead/trail silence the same way (relative to its own level),
              keeping a short head and a soft tail so word ends and breaths aren't chopped.
  2. match()  each piece is brought to the same K-weighted loudness (BS.1770 LUFS), so a shouted sentence and a
              whispered one, or the wig voice and Picky, sit at one level.
  3. join()   pieces are laid on a room-tone bed (low noise at the clip's own noise floor, so the background never
              switches off between sentences) with equal-power fades; a 0 s gap is an equal-power crossfade.
              pause_after() picks natural pauses: comma 0.12 s, sentence 0.22 s, ?/! 0.28 s, speaker change 0.30 s.
  4. master() gain to TARGET_LUFS and a lookahead peak limiter over the finished mix (never per piece). The broadcast
              chain (rumble cut, less box, presence, air, 4:1 compression, exciter by ffmpeg) runs first only with
              PICKY_VOICE_CHAIN=on: OFF by default since 2026-12-08 (Charlie compared raw Higgs vs mastered: "raw best").
The cold open adds rip() + whoosh() on the wig yank (synthesized here: no downloaded sound files).
"""

from __future__ import annotations

import os
import subprocess
import tempfile
import wave
from pathlib import Path

import numpy as np

TARGET_LUFS = -16.0        # finished clip (phone speaker / iMessage video); every engine and the cold open land here
PIECE_LUFS = -20.0         # each piece before the chain (the compressor + makeup add ~4 LU)
PEAK = 0.89                # -1 dBFS ceiling after the limiter
FADE_IN_S = 0.012          # into a piece (keeps the first consonant)
FADE_OUT_S = 0.045         # out of a piece (a soft tail, no click)
XFADE_S = 0.05             # equal-power crossfade when two pieces abut (gap 0)
HEAD_S, TAIL_S = 0.03, 0.12
BED_MAX_RMS = 10 ** (-58 / 20)   # room tone never louder than -58 dBFS
PAUSE = {",": 0.12, ".": 0.22, "?": 0.28, "!": 0.28, "speaker": 0.30}
CHAIN = ",".join([
    "highpass=f=90",                         # rumble out
    "equalizer=f=280:t=q:w=1.2:g=-2.5",      # less boxy
    "equalizer=f=3200:t=q:w=1.0:g=4",        # presence
    "treble=g=2:f=9000",                     # air
    "acompressor=threshold=-22dB:ratio=4:attack=4:release=90:makeup=3",
    "aexciter=amount=1.5:drive=6:freq=4500",
])


# --- loudness ---------------------------------------------------------------------------------------------------
def _k_weight_power(rate: int, n: int) -> np.ndarray:
    """|H(f)|^2 of the BS.1770 K-weighting on rfft bins of length n: the spec's own 48 kHz biquads (pre-filter
    shelf + RLB high-pass) evaluated at each bin's frequency, so any rate up to 48 kHz gets the defined curve."""
    z = np.exp(-2j * np.pi * np.fft.rfftfreq(n, 1 / rate) / 48000)

    def biquad(b, a):
        return (b[0] + b[1] * z + b[2] * z * z) / (a[0] + a[1] * z + a[2] * z * z)

    shelf = biquad([1.53512485958697, -2.69169618940638, 1.19839281085285], [1.0, -1.69065929318241, 0.73248077421585])
    hp = biquad([1.0, -2.0, 1.0], [1.0, -1.99004745483398, 0.99007225036621])
    return np.abs(shelf * hp) ** 2


def lufs(x: np.ndarray, rate: int) -> float:
    """Integrated loudness (BS.1770-4: K-weighted, 400 ms blocks at 75% overlap, -70 LUFS absolute and -10 LU
    relative gates). Pieces shorter than one block are measured whole. -inf for silence."""
    x = np.asarray(x, np.float64).reshape(-1)
    blk, hop = int(0.4 * rate), int(0.1 * rate)
    if len(x) < blk:
        x = np.concatenate([x, np.zeros(blk - len(x))]) if len(x) else np.zeros(blk)
    starts = range(0, len(x) - blk + 1, hop)
    kw = _k_weight_power(rate, blk)
    win = np.array([x[s:s + blk] for s in starts])
    spec = np.fft.rfft(win, axis=1)
    # Parseval for rfft: interior bins count twice
    full = (np.abs(spec[:, 1:-1]) ** 2 * kw[1:-1]).sum(axis=1) * 2 + (np.abs(spec[:, [0, -1]]) ** 2 * kw[[0, -1]]).sum(axis=1)
    z = full / (blk * blk)
    loud = -0.691 + 10 * np.log10(np.maximum(z, 1e-20))
    z = z[loud > -70]
    if not len(z):
        return float("-inf")
    rel = -0.691 + 10 * np.log10(z.mean()) - 10
    z = z[-0.691 + 10 * np.log10(z) > rel]
    return float(-0.691 + 10 * np.log10(z.mean()))


def gain_to(x: np.ndarray, rate: int, target: float, peak: float = PEAK) -> np.ndarray:
    """x at `target` LUFS, but never past `peak` (a hot sentence is limited by master() later, not here)."""
    now = lufs(x, rate)
    if not np.isfinite(now):
        return x
    g = 10 ** ((target - now) / 20)
    top = float(np.abs(x).max()) or 1.0
    return x * min(g, 4 * peak / top)  # leaves headroom for the chain's limiter; caps runaway gain on near-silence


def match(pieces: list[np.ndarray], rate: int, target: float = PIECE_LUFS) -> list[np.ndarray]:
    return [gain_to(np.asarray(p, np.float32), rate, target).astype(np.float32) for p in pieces]


# --- edges ------------------------------------------------------------------------------------------------------
def _frame_db(x: np.ndarray, rate: int, frame_s: float = 0.01) -> np.ndarray:
    n = max(1, int(frame_s * rate))
    m = len(x) // n
    if not m:
        return np.array([-120.0])
    e = (x[:m * n].reshape(m, n) ** 2).mean(axis=1)
    return 10 * np.log10(np.maximum(e, 1e-12))


def trim_bounds(x: np.ndarray, rate: int, rel_db: float = -40.0, head_s: float = HEAD_S,
                tail_s: float = TAIL_S) -> tuple[int, int]:
    """(start, end) sample of a piece without its lead/trail silence, the same rule for every piece: frames quieter
    than `rel_db` under the piece's loudest 10 ms are silence; keeps `head_s` before the first loud frame and
    `tail_s` after the last one."""
    x = np.asarray(x, np.float32).reshape(-1)
    db = _frame_db(x, rate)
    loud = np.where(db > max(db.max() + rel_db, -65))[0]
    if not len(loud) or len(x) < 2:
        return 0, len(x)
    n = max(1, int(0.01 * rate))
    return max(0, loud[0] * n - int(head_s * rate)), min(len(x), (loud[-1] + 1) * n + int(tail_s * rate))


def trim(x: np.ndarray, rate: int, **kw) -> np.ndarray:
    a, b = trim_bounds(x, rate, **kw)
    return np.asarray(x, np.float32).reshape(-1)[a:b]


def fade(x: np.ndarray, rate: int, in_s: float = FADE_IN_S, out_s: float = FADE_OUT_S) -> np.ndarray:
    """Equal-power (sin/cos) fade in and out."""
    x = np.array(x, np.float32)
    i, o = min(len(x) // 2, int(in_s * rate)), min(len(x) // 2, int(out_s * rate))
    if i:
        x[:i] *= np.sin(np.linspace(0, np.pi / 2, i, dtype=np.float32))
    if o:
        x[len(x) - o:] *= np.cos(np.linspace(0, np.pi / 2, o, dtype=np.float32))
    return x


def noise_floor(pieces: list[np.ndarray], rate: int) -> float:
    """RMS of the quietest 10% of 10 ms frames across the pieces (their own background), capped at BED_MAX_RMS."""
    db = np.concatenate([_frame_db(np.asarray(p, np.float32), rate) for p in pieces if len(p)] or [np.array([-120.0])])
    q = np.percentile(db, 10)
    return float(min(10 ** (q / 20), BED_MAX_RMS))


def room_tone(n: int, rate: int, rms: float, seed: int = 0) -> np.ndarray:
    """Soft pinkish noise at `rms` (a 1/f tilt by FFT shaping), the bed under the whole clip."""
    if n <= 0 or rms <= 0:
        return np.zeros(max(0, n), np.float32)
    rng = np.random.default_rng(seed)
    spec = np.fft.rfft(rng.standard_normal(n))
    f = np.fft.rfftfreq(n, 1 / rate)
    spec /= np.sqrt(np.maximum(f, 60.0))
    spec[f > 8000] *= 0.3
    y = np.fft.irfft(spec, n)
    return (y * (rms / (np.sqrt((y ** 2).mean()) or 1))).astype(np.float32)


def pause_after(sentence: str, speaker_change: bool = False) -> float:
    """Natural pause after a piece: by its last punctuation mark, longer on a speaker change."""
    if speaker_change:
        return PAUSE["speaker"]
    s = sentence.rstrip().rstrip("\"')]")
    return PAUSE.get(s[-1:], PAUSE["."]) if s else PAUSE["."]


def join(pieces: list[np.ndarray], gaps: list[float], rate: int, lead_s: float = 0.1, tail_s: float = 0.25,
         bed_rms: float | None = None, seed: int = 0) -> tuple[np.ndarray, list[float]]:
    """(the clip, each piece's start in s). pieces[i] is followed by gaps[i] s (the last gap is ignored). Pieces get
    equal-power edges and sit on one room-tone bed; a gap of 0 overlaps the two pieces by XFADE_S (an equal-power
    crossfade: the first piece's fade-out under the second's fade-in)."""
    if not pieces:
        return np.zeros(int(lead_s * rate), np.float32), []
    xf = int(XFADE_S * rate)
    starts, at = [], int(lead_s * rate)
    shaped = []
    for i, p in enumerate(pieces):
        p = np.asarray(p, np.float32)
        last, nxt_gap = i == len(pieces) - 1, (0.0 if i == len(pieces) - 1 else gaps[i])
        prev_gap = gaps[i - 1] if i else None
        in_s = XFADE_S if prev_gap == 0 else FADE_IN_S
        out_s = XFADE_S if (not last and nxt_gap == 0) else FADE_OUT_S
        shaped.append(fade(p, rate, in_s, out_s))
        starts.append(at)
        if not last:
            at += len(p) + (int(nxt_gap * rate) if nxt_gap > 0 else -min(xf, len(p) // 2))
    total = max(s + len(p) for s, p in zip(starts, shaped)) + int(tail_s * rate)
    bed = room_tone(total, rate, noise_floor(pieces, rate) if bed_rms is None else bed_rms, seed)
    y = np.zeros(total, np.float32)
    duck = np.ones(total, np.float32)  # the bed dips under speech (the piece carries its own background there)
    for s, p in zip(starts, shaped):
        y[s:s + len(p)] += p
        env = np.abs(p) > 1e-4
        duck[s:s + len(p)] = np.minimum(duck[s:s + len(p)], np.where(env, 0.5, 1.0))
    y += bed * duck
    return y, [round(s / rate, 3) for s in starts]


# --- master -----------------------------------------------------------------------------------------------------
def limit(x: np.ndarray, rate: int, peak: float = PEAK, look_s: float = 0.005, release_s: float = 0.06) -> np.ndarray:
    """Lookahead peak limiter. need = min(1, peak/|x|); a forward min over the lookahead L then a backward mean over L
    (each averaged value already covers the current sample, so the gain is never above `need`: no overshoot, a
    smooth L-long attack); a backward mean over the release window lets it recover gradually. Hard clip at `peak`
    only covers float rounding."""
    x = np.asarray(x, np.float32)
    if not len(x) or float(np.abs(x).max()) <= peak:
        return x
    need = np.minimum(1.0, peak / np.maximum(np.abs(x), 1e-9)).astype(np.float32)
    L, r = max(1, int(look_s * rate)), max(1, int(release_s * rate))
    mins = np.lib.stride_tricks.sliding_window_view(np.concatenate([need, np.ones(L - 1, np.float32)]), L).min(axis=1)
    g = np.convolve(np.concatenate([np.ones(L - 1, np.float32), mins]), np.ones(L, np.float32) / L, "valid")
    rel = np.convolve(np.concatenate([np.ones(r - 1, np.float32), g]), np.ones(r, np.float32) / r, "valid")
    g = np.minimum(g, rel)
    return np.clip(x * g, -peak, peak).astype(np.float32)


def chain(x: np.ndarray, rate: int, ffmpeg: str | None) -> np.ndarray:
    """The broadcast EQ/compression/exciter (CHAIN) by ffmpeg, only with PICKY_VOICE_CHAIN=on (default off: raw tone);
    x untouched when off, or if ffmpeg is missing or fails."""
    if os.environ.get("PICKY_VOICE_CHAIN", "off").strip().lower() != "on":
        return x
    if not ffmpeg or not Path(ffmpeg).exists():
        return x
    with tempfile.TemporaryDirectory(prefix="picky-mix-") as d:
        a, b = Path(d) / "in.wav", Path(d) / "out.wav"
        write_wav(a, x, rate)
        try:
            r = subprocess.run([ffmpeg, "-nostdin", "-v", "error", "-y", "-i", str(a), "-af", CHAIN, "-ar", str(rate),
                                "-ac", "1", "-c:a", "pcm_f32le", str(b)], capture_output=True, timeout=30)
        except (OSError, subprocess.TimeoutExpired):
            return x
        if r.returncode != 0 or not b.exists():
            return x
        y = read_wav(b)[0]
    return y[:len(x)] if len(y) >= len(x) else np.concatenate([y, np.zeros(len(x) - len(y), np.float32)])


def master(x: np.ndarray, rate: int, ffmpeg: str | None, target: float = TARGET_LUFS) -> np.ndarray:
    """The finished clip: chain() once over the whole mix (a no-op unless PICKY_VOICE_CHAIN=on), then gain to `target`
    LUFS and the peak limiter.
    Same length as x, so times.json stays true."""
    y = chain(np.asarray(x, np.float32), rate, ffmpeg)
    now = lufs(y, rate)
    if np.isfinite(now):
        y = y * 10 ** ((target - now) / 20)
    return limit(y, rate)


# --- the wig yank -----------------------------------------------------------------------------------------------
def _resonant_sweep(noise: np.ndarray, rate: int, f0: float, f1: float, q: float) -> np.ndarray:
    """White noise through a 2-pole resonator whose centre glides f0 -> f1 (exponential)."""
    n = len(noise)
    f = f0 * (f1 / f0) ** (np.arange(n) / max(1, n - 1))
    r = np.exp(-np.pi * f / (q * rate))
    c = 2 * r * np.cos(2 * np.pi * f / rate)
    y = np.zeros(n)
    y1 = y2 = 0.0
    for i in range(n):
        v = noise[i] + c[i] * y1 - r[i] * r[i] * y2
        y[i], y2, y1 = v, y1, v
    return y


def whoosh(rate: int, dur: float = 0.5, seed: int = 3) -> np.ndarray:
    """A rising air whoosh for the wig flying off (accelerating, like the power2.in tween): band-swept noise,
    quiet start, peak near the end, quick tail."""
    n = int(dur * rate)
    rng = np.random.default_rng(seed)
    y = _resonant_sweep(rng.standard_normal(n), rate, 350, 2600, 1.6)
    t = np.linspace(0, 1, n)
    env = (t ** 2.2) * np.exp(-((t - 0.82) ** 2) / 0.02) + 0.04 * t
    env = env / env.max()
    env[-int(0.06 * rate):] *= np.linspace(1, 0, int(0.06 * rate))
    y = y * env
    return (y / (np.abs(y).max() or 1)).astype(np.float32)


def rip(rate: int, dur: float = 0.14, seed: int = 5) -> np.ndarray:
    """A short tearing rip (velcro-ish crackle) for the yank: dense random clicks through a bright resonance."""
    n = int(dur * rate)
    rng = np.random.default_rng(seed)
    clicks = (rng.random(n) < 0.18) * rng.standard_normal(n) * 3 + 0.25 * rng.standard_normal(n)
    y = _resonant_sweep(clicks, rate, 2400, 1500, 2.5)
    t = np.linspace(0, 1, n)
    env = np.minimum(1, t / 0.08) * np.exp(-3.2 * t)
    y = y * env
    return (y / (np.abs(y).max() or 1)).astype(np.float32)


def yank_sfx(rate: int, level_lufs: float = PIECE_LUFS - 4) -> tuple[np.ndarray, float]:
    """(rip at 0 s + whoosh from 0.08 s, the whoosh's start): lined up with gag_js (tug at w, flight w+.08..w+.63).
    A touch under the voices (level_lufs)."""
    a, b = rip(rate), whoosh(rate, 0.55)
    off = int(0.08 * rate)
    y = np.zeros(off + len(b), np.float32)
    y[:len(a)] += 0.8 * a
    y[off:] += b
    return gain_to(y, rate, level_lufs), 0.08


# --- wav io -----------------------------------------------------------------------------------------------------
def write_wav(path: Path, x: np.ndarray, rate: int) -> None:
    with wave.open(str(path), "wb") as w:
        w.setnchannels(1)
        w.setsampwidth(2)
        w.setframerate(rate)
        w.writeframes((np.clip(np.asarray(x, np.float32), -1, 1) * 32767).astype("<i2").tobytes())


def read_wav(path: Path) -> tuple[np.ndarray, int]:
    """Mono float32 from a 16-bit or float32 WAV (first channel)."""
    with open(path, "rb") as f:
        head = f.read(64)
    if b"WAVE" in head[:12] and int.from_bytes(head[20:22], "little") == 3:  # IEEE float
        data = Path(path).read_bytes()
        i = data.find(b"data")
        ch = int.from_bytes(data[22:24], "little")
        rate = int.from_bytes(data[24:28], "little")
        x = np.frombuffer(data[i + 8:i + 8 + int.from_bytes(data[i + 4:i + 8], "little")], "<f4")
        return x[::ch].astype(np.float32), rate
    with wave.open(str(path)) as w:
        ch, rate = w.getnchannels(), w.getframerate()
        x = np.frombuffer(w.readframes(w.getnframes()), "<i2").astype(np.float32) / 32768
    return x[::ch], rate
