"""Voice over the score: the music ducks under every word (~-13 dB), then one stereo premix.

  python3 -I mix.py voice.wav music.wav premix.wav
Loudness is set after this by ffmpeg loudnorm (-16 LUFS, -1 dBTP), the same target as Picky's live clips.
"""
from __future__ import annotations

import sys
import wave
from math import gcd

import numpy as np
from scipy.signal import resample_poly, lfilter

SR = 44100


def read(p):
    with wave.open(p) as w:
        x = np.frombuffer(w.readframes(w.getnframes()), "<i2").astype(np.float32) / 32768
        return x.reshape(-1, w.getnchannels()), w.getframerate()


def main(vp, mp, op):
    v, vr = read(vp)
    m, mr = read(mp)
    assert mr == SR
    v = v.mean(1)
    g = gcd(SR, vr)
    v = resample_poly(v, SR // g, vr // g).astype(np.float32)
    n = len(m)
    v = np.pad(v, (0, max(0, n - len(v))))[:n]
    # voice level to the music's: voice RMS while talking ~ 2.2x the music's RMS
    talk = np.abs(v) > 0.01
    vr_ = np.sqrt(np.mean(v[talk] ** 2)) if talk.any() else 1
    mr_ = np.sqrt(np.mean(m ** 2))
    # ducking envelope: 30 ms attack, 350 ms release on the voice's level
    a = np.abs(v)
    env = np.zeros_like(a)
    att, rel = np.exp(-1 / (0.03 * SR)), np.exp(-1 / (0.35 * SR))
    e = 0.0
    # block-wise peak follower (fast enough in numpy): 10 ms blocks
    blk = int(.01 * SR)
    pk = np.array([a[i:i + blk].max() for i in range(0, n, blk)])
    eb = np.zeros_like(pk)
    for i, p in enumerate(pk):
        c = att ** blk if p > e else rel ** blk
        e = c * e + (1 - c) * p
        eb[i] = e
    env = np.repeat(eb, blk)[:n]
    on = np.clip(env / (vr_ * .6), 0, 1)
    duck = 1 - 0.78 * on                     # ~ -13 dB under speech
    music = m * duck[:, None] * (vr_ / (2.2 * mr_))
    y = music + v[:, None]
    y = y / max(1.0, np.abs(y).max() / .95)
    with wave.open(op, "wb") as w:
        w.setnchannels(2)
        w.setsampwidth(2)
        w.setframerate(SR)
        w.writeframes((np.clip(y, -1, 1) * 32767).astype("<i2").tobytes())
    print("ok", op, f"voice/music rms {vr_:.3f}/{mr_:.3f}")


if __name__ == "__main__":
    main(*sys.argv[1:4])
