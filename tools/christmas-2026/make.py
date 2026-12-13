"""Place the voiced lines on the video's timeline: voice track + timing.json for scene.py.

  python3 -I make.py <tts_dir> <out_dir>
  -> out_dir/voice.wav (mono, TTS rate: Picky + Dominick's bray), out_dir/timing.json
Each line starts at its planned time (PLAN) or right after the line before it, whichever is later;
a line that runs past its scene's end is reported (fix the plan or re-voice it).
"""
from __future__ import annotations

import json
import sys
import wave
from pathlib import Path

import numpy as np

sys.path.insert(0, "/Users/Agent/cfb-pickem/server")   # live helpers, read-only: captions + mouth shapes
import voice_video_hf as vhf  # noqa: E402

FPS = 30
DUR = 49.0
# id: (planned start, must end by)
PLAN = {"L1": (.15, 5.2), "L2": (5.45, 7.9), "L3": (8.45, 10.9), "L4": (11.25, 13.9), "L5": (15.15, 19.95),
        "L6": (20.4, 23.3), "L7": (24.85, 27.9), "L8": (30.05, 33.4), "L10": (34.45, 39.95), "L10b": (40.15, 41.9),
        "L11": (42.85, 48.0)}
TAIL_S = .3   # a line's audio ends this long after its last sentence (a stray tail after the words is cut)
BRAYS = (33.45, 46.55)


def read(p: Path) -> tuple[np.ndarray, int]:
    with wave.open(str(p)) as w:
        x = np.frombuffer(w.readframes(w.getnframes()), "<i2").astype(np.float32) / 32768
        return x.reshape(-1, w.getnchannels()).mean(1), w.getframerate()


def mouth(x: np.ndarray, rate: int, frames: int, lead: float = 1 / FPS) -> list[float]:
    """voice_video_hf.mouth at this video's frame rate: openness 0..1 per frame, fast open, slower close."""
    hop = rate / FPS
    rms = np.zeros(frames, np.float32)
    for i in range(frames):
        c = (i / FPS + lead) * rate
        seg = x[max(0, int(c - 0.6 * hop)):max(0, int(c + 0.6 * hop))]
        rms[i] = float(np.sqrt(np.mean(seg ** 2))) if len(seg) else 0.0
    voiced = rms[rms > 0.01]
    ref = float(np.percentile(voiced, 90)) if len(voiced) else 1.0
    o = np.clip((rms / ref - 0.08) / 0.75, 0, 1)
    out, prev = [], 0.0
    for v in o:
        prev = v if v > prev else prev + (v - prev) * 0.55
        out.append(round(float(prev) * 20) / 20)
    return out


def main(tts: Path, out: Path) -> int:
    out.mkdir(parents=True, exist_ok=True)
    meta = json.loads((tts / "lines.json").read_text())
    rate = meta["rate"]
    lines = {m["id"]: m for m in meta["lines"]}
    n = int(DUR * rate)
    picky = np.zeros(n, np.float32)
    donkey = np.zeros(n, np.float32)
    placed, words, warn, t_prev = [], [], [], 0.0
    for lid, (start, end_by) in PLAN.items():
        m = lines[lid]
        x, r = read(tts / m["file"])
        assert r == rate
        cut = int((m["sents"][-1][1] + TAIL_S) * rate)
        if cut < len(x):
            f = min(int(.08 * rate), cut)
            x = x[:cut].copy()
            x[-f:] *= np.linspace(1, 0, f)
        t0 = max(start, t_prev + .15)
        i = int(t0 * rate)
        picky[i:i + len(x)] += x[:n - i]
        t1 = t0 + len(x) / rate
        t_prev = t1
        if t1 > end_by:
            warn.append(f"{lid} ends {t1:.2f} > {end_by}")
        times = [[t0 + a, t0 + b, s] for a, b, s in m["sents"]]
        words += vhf.word_times(times, m["text"])
        placed.append({"id": lid, "start": round(t0, 3), "end": round(t1, 3), "who": "picky", "text": m["text"]})
    bray, brays = None, []
    if "BRAY" in lines and max(lines["BRAY"]["wer"]) < .5:   # a voiced hee-haw only if one came out as words
        bray, r = read(tts / lines["BRAY"]["file"])
        for t in BRAYS:
            i = int(t * rate)
            donkey[i:i + len(bray)] += bray[:n - i]
            brays.append([t, round(t + len(bray) / rate, 3)])
    else:  # the bubble + the score's two-note hee-haw (music.py) carry it
        brays = [[t, round(t + .7, 3)] for t in BRAYS]
    frames = int(DUR * FPS)
    mo = mouth(picky, rate, frames)
    keys, prev = [], None
    for k, o in enumerate(mo):
        if o != prev:
            keys.append([round(k / FPS, 4), o, vhf.mouth_d(o)])
            prev = o
    timing = {"dur": DUR, "lines": placed, "words": [[w[0], round(w[1], 3), round(w[2], 3)] for w in words],
              "mouth": keys, "bray": brays}
    (out / "timing.json").write_text(json.dumps(timing))
    y = np.clip(picky + donkey, -1, 1)
    with wave.open(str(out / "voice.wav"), "wb") as w:
        w.setnchannels(1)
        w.setsampwidth(2)
        w.setframerate(rate)
        w.writeframes((y * 32767).astype("<i2").tobytes())
    # Picky only, for the music ducking (the bray ducks too: it's in voice.wav)
    print(json.dumps({"placed": [[p["id"], p["start"], p["end"]] for p in placed], "brays": brays, "warn": warn,
                      "words": len(words), "mouth_keys": len(keys)}))
    return 0


if __name__ == "__main__":
    sys.exit(main(Path(sys.argv[1]), Path(sys.argv[2])))
