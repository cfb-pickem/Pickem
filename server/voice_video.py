"""
Picky talking: a voice note as a short square MP4 of the site's Picky football saying it (Charlie, 2026-12-02:
"Keep animating him, I want that as part of this").

Picky is the inline-SVG football from js/picky.js (the web chat launcher): brown ball, cream end stripes and laces,
two white eyes, a smirk. He's redrawn here with PIL from the same viewBox (120 x 80) shapes. The smirk is his
closed mouth; three open shapes (small / medium / wide, the wider two with a tongue) are drawn in the same dark
brown. The mouth follows the clip's loudness (RMS per video frame, one frame early so the lips lead the sound) and
shuts in the pauses. Idle motion: a slow bob and tilt (the site's pk-bounce), a blink every few seconds, a glance
now and then. A caption bar shows the line being said, sentence by sentence (on by default, --no-captions).

Frames go raw into ffmpeg (a pinned static build, PICKY_FFMPEG, default /Users/Agent/picky-video/bin/ffmpeg):
H.264 yuv420p + AAC in an .mp4 with faststart, 720 x 720, 24 fps, so an iPhone plays it inline. ~0.5-1 MB for 10 s.
No model, no network: PIL + numpy + ffmpeg. Measured 2026-12-02: ~3-5 s to render a 10 s clip.

CLI (voice.py runs it with a timeout and falls back to the plain .m4a on any failure):
  python3 -I voice_video.py --wav clip.wav --out clip.mp4 [--times times.json] [--text "..."] [--no-captions]
times.json: [[start_s, end_s, "sentence"], ...] from voice.py's renderer; without it the text is split by sentence
and timed by the pauses in the audio.
"""

from __future__ import annotations

import argparse
import json
import math
import os
import random
import re
import subprocess
import sys
import wave
from pathlib import Path

import numpy as np
from PIL import Image, ImageDraw, ImageFilter, ImageFont

FFMPEG = os.environ.get("PICKY_FFMPEG", "/Users/Agent/picky-video/bin/ffmpeg")
ROOT = Path(__file__).resolve().parent.parent
BG = ROOT / "stadium-bg.webp"
FONT = ("/System/Library/Fonts/Avenir Next Condensed.ttc", 0)      # Bold; the site's Oswald is web-only
FONT_FALLBACK = ("/System/Library/Fonts/HelveticaNeue.ttc", 4)     # Condensed Bold
W = H = 720
FPS = 24
SCALE = 5.0               # viewBox units -> px (ball 600 px wide)
SS = 2                    # supersampling for smooth edges
GOLD = (218, 165, 32)
BODY, BODY_EDGE, HIGHLIGHT, CREAM, INK = "#8B4A1C", "#4a2810", "#a7622a", "#f5efe4", "#2a1708"
TONGUE = "#b5452f"
LEVELS = (0.10, 0.32, 0.62)  # loudness (x the clip's 90th percentile) where the mouth opens to shape 1 / 2 / 3


# --- audio -------------------------------------------------------------------------------------------------------

def read_wav(path: Path) -> tuple[np.ndarray, int]:
    with wave.open(str(path)) as w:
        rate, n, ch = w.getframerate(), w.getnframes(), w.getnchannels()
        x = np.frombuffer(w.readframes(n), "<i2").astype(np.float32) / 32768
    return (x.reshape(-1, ch).mean(axis=1) if ch > 1 else x), rate


def mouth_track(x: np.ndarray, rate: int, frames: int, lead_s: float = 1 / FPS) -> list[int]:
    """Mouth shape 0-3 per video frame from the loudness envelope (0 = closed smirk)."""
    hop = rate / FPS
    rms = np.zeros(frames, np.float32)
    for i in range(frames):
        c = (i / FPS + lead_s) * rate
        seg = x[max(0, int(c - 0.6 * hop)):max(0, int(c + 0.6 * hop))]
        rms[i] = float(np.sqrt(np.mean(seg ** 2))) if len(seg) else 0.0
    voiced = rms[rms > 0.01]
    ref = float(np.percentile(voiced, 90)) if len(voiced) else 1.0
    lv = rms / max(ref, 1e-4)
    shape = np.searchsorted(np.array(LEVELS), lv, side="right")
    # a 3-frame median: no one-frame flickers, but a pause between words still shuts the mouth
    out = shape.copy()
    for i in range(1, frames - 1):
        out[i] = int(np.median(shape[i - 1:i + 2]))
    return [int(v) for v in out]


def pauses_to_times(x: np.ndarray, rate: int, sentences: list[str]) -> list[tuple[float, float, str]]:
    """Without the renderer's timings: cut the audio at its longest silences, one cut per sentence break."""
    dur = len(x) / rate
    if len(sentences) <= 1:
        return [(0.0, dur, sentences[0] if sentences else "")]
    hop = int(0.01 * rate)
    env = np.array([np.abs(x[i:i + hop]).max() for i in range(0, len(x) - hop, hop)])
    quiet = env < 0.01
    runs, start = [], None
    for i, q in enumerate(quiet):
        if q and start is None:
            start = i
        elif not q and start is not None:
            runs.append((i - start, start, i))
            start = None
    inner = [r for r in runs if r[1] > 0 and r[2] < len(quiet) - 1]
    cuts = sorted((s + e) / 2 * 0.01 for _, s, e in sorted(inner, reverse=True)[:len(sentences) - 1])
    if len(cuts) < len(sentences) - 1:  # not enough pauses: split by length
        total = sum(len(s) for s in sentences)
        acc, cuts = 0, []
        for s in sentences[:-1]:
            acc += len(s)
            cuts.append(dur * acc / total)
    edges = [0.0] + cuts + [dur]
    return [(edges[i], edges[i + 1], s) for i, s in enumerate(sentences)]


# --- drawing -----------------------------------------------------------------------------------------------------

def _q(p0, p1, p2, n=24):
    """Points on a quadratic Bezier (SVG 'Q')."""
    return [((1 - t) ** 2 * p0[0] + 2 * (1 - t) * t * p1[0] + t * t * p2[0],
             (1 - t) ** 2 * p0[1] + 2 * (1 - t) * t * p1[1] + t * t * p2[1]) for t in (i / n for i in range(n + 1))]


MOUTHS = {  # (left corner, right corner, upper control y, lower control y) in viewBox units
    1: ((53, 52), (67, 52), 54.5, 60.5),
    2: ((52.5, 51.8), (67.5, 51.8), 54.0, 64.0),
    3: ((51.5, 51.5), (68.5, 51.5), 53.5, 67.5),
}


class Picky:
    """Sprites of the ball in every face state, cached. Coordinates are the SVG's viewBox units."""

    def __init__(self, scale: float = SCALE):
        self.k = scale * SS
        self.pad = 14  # viewBox units of room for the shadow and the tilt
        self.cache: dict = {}

    def P(self, x, y):
        return ((x + self.pad) * self.k, (y + self.pad) * self.k)

    def _poly(self, d, pts, **kw):
        d.polygon([self.P(*p) for p in pts], **kw)

    def _line(self, d, pts, width, fill):
        d.line([self.P(*p) for p in pts], fill=fill, width=max(1, round(width * self.k)), joint="curve")
        r = width * self.k / 2
        for p in (pts[0], pts[-1]):  # round caps
            x, y = self.P(*p)
            d.ellipse([x - r, y - r, x + r, y + r], fill=fill)

    def _ellipse(self, d, cx, cy, rx, ry, **kw):
        if "width" in kw:
            kw["width"] = max(1, round(kw["width"] * self.k))
        x0, y0 = self.P(cx - rx, cy - ry)
        x1, y1 = self.P(cx + rx, cy + ry)
        d.ellipse([x0, y0, x1, y1], **kw)

    def sprite(self, mouth: int, eyes: str, glance: float) -> Image.Image:
        key = (mouth, eyes, glance)
        if key in self.cache:
            return self.cache[key]
        size = (round((120 + 2 * self.pad) * self.k), round((80 + 2 * self.pad) * self.k))
        im = Image.new("RGBA", size, (0, 0, 0, 0))
        # shadow under the ball
        sh = Image.new("RGBA", size, (0, 0, 0, 0))
        self._ellipse(ImageDraw.Draw(sh), 60, 74, 44, 6, fill=(0, 0, 0, 150))
        im.alpha_composite(sh.filter(ImageFilter.GaussianBlur(4 * self.k)))
        d = ImageDraw.Draw(im)
        self._ellipse(d, 60, 40, 52, 28, fill=BODY, outline=BODY_EDGE, width=2.5)
        hl = Image.new("RGBA", size, (0, 0, 0, 0))
        self._ellipse(ImageDraw.Draw(hl), 46, 30, 18, 6, fill=HIGHLIGHT + "8c")
        im.alpha_composite(hl)
        d = ImageDraw.Draw(im)
        self._poly(d, _q((10, 40), (18, 28), (18, 40)) + _q((18, 40), (18, 52), (10, 40))[1:], fill=CREAM)
        self._poly(d, _q((110, 40), (102, 28), (102, 40)) + _q((102, 40), (102, 52), (110, 40))[1:], fill=CREAM)
        x0, y0 = self.P(56, 34)
        x1, y1 = self.P(64, 46)
        d.rounded_rectangle([x0, y0, x1, y1], radius=1.5 * self.k, fill=CREAM)
        self._line(d, [(52, 38), (68, 38)], 1.8, CREAM)
        self._line(d, [(52, 42), (68, 42)], 1.8, CREAM)
        for cx in (48, 72):
            if eyes == "open":
                self._ellipse(d, cx, 26, 6, 6, fill="#fff")
                self._ellipse(d, cx + 1 + glance, 27, 2.5, 2.5, fill="#111")
            elif eyes == "half":
                self._ellipse(d, cx, 27.5, 6, 3.2, fill="#fff")
                self._ellipse(d, cx + 1 + glance, 28, 2.5, 1.8, fill="#111")
                self._line(d, _q((cx - 6, 27), (cx, 23.5), (cx + 6, 27)), 1.6, INK)
            else:  # closed: a lid line
                self._line(d, _q((cx - 6, 26), (cx, 29.5), (cx + 6, 26)), 2.2, INK)
        if mouth == 0:
            self._line(d, _q((52, 52), (60, 58), (68, 52)), 2.5, INK)  # the smirk
        else:
            (lx, ly), (rx, ry), up, lo = MOUTHS[mouth]
            top = _q((lx, ly), (60, up), (rx, ry))
            bot = _q((rx, ry), (60, lo), (lx, ly))
            shape = top + bot[1:]
            self._poly(d, shape, fill=INK)
            if mouth >= 2:  # tongue, kept inside the mouth
                m = Image.new("L", size, 0)
                self._poly(ImageDraw.Draw(m), shape, fill=255)
                t = Image.new("RGBA", size, (0, 0, 0, 0))
                bottom = 0.25 * ly + 0.5 * lo + 0.25 * ry
                self._ellipse(ImageDraw.Draw(t), 60, bottom - 0.6, 5.0 if mouth == 3 else 4.0, 2.6, fill=TONGUE)
                im.paste(t, (0, 0), Image.composite(t, Image.new("RGBA", size), m).getchannel("A"))
                d = ImageDraw.Draw(im)
            self._line(d, top, 1.6, INK)
            self._line(d, bot, 1.6, INK)
        out = im.resize((size[0] // SS, size[1] // SS), Image.LANCZOS)
        self.cache[key] = out
        return out


def _font(size: int):
    for path, idx in (FONT, FONT_FALLBACK):
        try:
            return ImageFont.truetype(path, size, index=idx)
        except OSError:
            continue
    return ImageFont.load_default(size)


def background() -> Image.Image:
    try:
        bg = Image.open(BG).convert("RGB")
        s = min(bg.size)
        bg = bg.crop(((bg.width - s) // 2, (bg.height - s) // 2, (bg.width + s) // 2, (bg.height + s) // 2))
        bg = bg.resize((W, H), Image.LANCZOS).filter(ImageFilter.GaussianBlur(5))
        bg = Image.blend(Image.new("RGB", (W, H), (8, 8, 8)), bg, 0.38)
    except OSError:
        bg = Image.new("RGB", (W, H), (14, 14, 14))
    d = ImageDraw.Draw(bg)
    f = _font(46)
    label = "PICKY"
    tw = d.textlength(label, font=f)
    d.text(((W - tw) / 2, 26), label, font=f, fill=GOLD)
    d.line([(W / 2 - 70, 86), (W / 2 + 70, 86)], fill=GOLD, width=3)
    return bg


def wrap(text: str, font, width: int, draw: ImageDraw.ImageDraw) -> list[str]:
    lines, cur = [], ""
    for w in text.split():
        trial = (cur + " " + w).strip()
        if draw.textlength(trial, font=font) <= width or not cur:
            cur = trial
        else:
            lines.append(cur)
            cur = w
    if cur:
        lines.append(cur)
    return lines


def caption_chunks(times, font, draw, width, max_lines=3) -> list[tuple[float, float, list[str]]]:
    """Each sentence as one caption; a sentence longer than max_lines is split, timed by its share of letters."""
    out = []
    for start, end, text in times:
        lines = wrap(text, font, width, draw)
        groups = [lines[i:i + max_lines] for i in range(0, len(lines), max_lines)] or [[]]
        total = sum(len(" ".join(g)) for g in groups) or 1
        t = start
        for g in groups:
            span = (end - start) * len(" ".join(g)) / total
            out.append((t, t + span, g))
            t += span
    return out


def caption_layer(lines: list[str], font) -> Image.Image:
    layer = Image.new("RGBA", (W, H), (0, 0, 0, 0))
    if not lines:
        return layer
    d = ImageDraw.Draw(layer)
    lh = font.size + 8
    box_h = lh * len(lines) + 40
    y0 = H - 24 - box_h
    d.rounded_rectangle([24, y0, W - 24, H - 24], radius=22, fill=(0, 0, 0, 200))
    d.line([(46, y0 + 1), (W - 46, y0 + 1)], fill=GOLD + (255,), width=4)
    y = y0 + 20
    for ln in lines:
        tw = d.textlength(ln, font=font)
        d.text(((W - tw) / 2 + 2, y + 2), ln, font=font, fill=(0, 0, 0, 255))
        d.text(((W - tw) / 2, y), ln, font=font, fill=(255, 255, 255, 255))
        y += lh
    return layer


# --- the clip ----------------------------------------------------------------------------------------------------

def face_plan(frames: int, seed: int) -> tuple[list[str], list[float]]:
    """Eyes ("open"/"half"/"closed") and pupil offset per frame: a blink every 2.2-4.5 s, a glance now and then."""
    rnd = random.Random(seed)
    eyes, glance = ["open"] * frames, [0.0] * frames
    t = rnd.uniform(0.8, 2.0)
    while t * FPS < frames:
        i = int(t * FPS)
        for j, st in enumerate(("half", "closed", "half")):
            if i + j < frames:
                eyes[i + j] = st
        t += rnd.uniform(2.2, 4.5)
    t = rnd.uniform(2.5, 4.0)
    while t * FPS < frames:
        i, n, g = int(t * FPS), int(rnd.uniform(0.6, 1.2) * FPS), rnd.choice((-1.5, 1.2))
        for j in range(i, min(frames, i + n)):
            glance[j] = g
        t += rnd.uniform(4.0, 7.0)
    return eyes, glance


def render(wav: Path, out: Path, text: str = "", times=None, captions: bool = True, ffmpeg: str = FFMPEG,
           tail_s: float = 0.35, seed: int = 7) -> dict:
    x, rate = read_wav(wav)
    dur = len(x) / rate + tail_s
    frames = int(math.ceil(dur * FPS))
    mouth = mouth_track(np.concatenate([x, np.zeros(int(tail_s * rate), np.float32)]), rate, frames)
    if not times:
        sentences = [s for s in re.split(r"(?<=[.!?])\s+", text.strip()) if s]
        times = pauses_to_times(x, rate, sentences) if sentences else []
    eyes, glance = face_plan(frames, seed)
    pk = Picky()
    bg = background()
    font = _font(46)
    chunks = caption_chunks(times, font, ImageDraw.Draw(bg), W - 100) if captions else []
    layers: dict[int, Image.Image] = {}
    cy = 300 if captions else 380
    cmd = [ffmpeg, "-hide_banner", "-loglevel", "error", "-y",
           "-f", "rawvideo", "-pix_fmt", "rgb24", "-s", f"{W}x{H}", "-r", str(FPS), "-i", "-",
           "-i", str(wav),
           "-c:v", "libx264", "-preset", "veryfast", "-tune", "animation", "-crf", "26",
           "-pix_fmt", "yuv420p", "-profile:v", "high", "-level", "4.0", "-g", str(FPS * 2),
           "-c:a", "aac", "-b:a", "80k", "-ar", "44100", "-ac", "1", "-af", f"apad=pad_dur={tail_s}",
           "-t", f"{dur:.3f}", "-movflags", "+faststart", str(out)]
    p = subprocess.Popen(cmd, stdin=subprocess.PIPE, stderr=subprocess.PIPE)
    try:
        for i in range(frames):
            t = i / FPS
            talk = min(mouth[i], 2) / 2
            bob = 7 * math.sin(2 * math.pi * t / 2.6) - 5 * talk
            tilt = round(2 * math.sin(2 * math.pi * t / 3.7) * 2) / 2  # 0.5 degree steps: a few cached rotations
            key = (mouth[i], eyes[i], glance[i], tilt)
            spr = pk.cache.get(key)
            if spr is None:
                spr = pk.sprite(mouth[i], eyes[i], glance[i])
                if tilt:
                    spr = spr.rotate(tilt, resample=Image.BICUBIC)
                pk.cache[key] = spr
            frame = bg.copy()
            frame.paste(spr, (round((W - spr.width) / 2), round(cy - spr.height / 2 + bob)), spr)
            if chunks:
                ci = next((j for j, c in reversed(list(enumerate(chunks))) if c[0] <= t + 0.05), 0)
                if ci not in layers:
                    layers[ci] = caption_layer(chunks[ci][2], font)
                frame.paste(layers[ci], (0, 0), layers[ci])
            p.stdin.write(frame.tobytes())
        p.stdin.close()
        err = p.stderr.read().decode(errors="replace")
        rc = p.wait()
    except BrokenPipeError:
        rc, err = p.wait(), p.stderr.read().decode(errors="replace")
    if rc != 0 or not out.exists() or not out.stat().st_size:
        raise RuntimeError(f"ffmpeg rc={rc}: {err[-300:]}")
    return {"frames": frames, "seconds": round(dur, 2), "bytes": out.stat().st_size,
            "mouth_open_pct": round(100 * sum(1 for m in mouth if m) / max(1, frames))}


def main(argv: list[str]) -> int:
    a = argparse.ArgumentParser()
    a.add_argument("--wav", required=True)
    a.add_argument("--out", required=True)
    a.add_argument("--times")
    a.add_argument("--text", default="")
    a.add_argument("--no-captions", action="store_true")
    a.add_argument("--ffmpeg", default=FFMPEG)
    o = a.parse_args(argv)
    times = json.loads(Path(o.times).read_text()) if o.times else None
    info = render(Path(o.wav), Path(o.out), o.text, times, not o.no_captions, o.ffmpeg)
    print(json.dumps(info))
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
