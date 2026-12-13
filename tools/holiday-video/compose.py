"""Timing + soundtrack for Picky's holiday videos. Reads the voice lines (tts_lines.py), places them on the scene's
beats, and writes:
  <proj>/timing.js   window.TIMING = {scene, dur, ev, mouth, words, blinks, bursts} for scene.html
  <proj>/mix.wav     44.1 kHz stereo: voice + ORIGINAL music + sfx, all synthesized here (no samples, no songs)

  /Users/Agent/higgs-voice/venv/bin/python3 -I compose.py nye|nyd <tts_dir> <proj_dir>

Music: a steel-drum island groove written here (I-IV-V-I in C, 120 bpm) for the party, a slow version for the
morning after; drums, bass and pads are plain oscillators + noise. Sfx (ref whistle, slide whistle, fireworks, cork,
bonk, thud) are synthesized too. The music ducks under Picky's voice.
"""
from __future__ import annotations

import json
import math
import re
import sys
from pathlib import Path

import numpy as np
import soundfile as sf
from scipy.signal import butter, lfilter, resample_poly

SR = 44100
FPS = 30
RNG = np.random.default_rng(2027)

# caption text per line, one entry per spoken sentence (numbers shown as written)
CAPS = {
    "n1": ["Happy New Year's Eve from Aruba, baby!"],
    "n2": ["It's midnight here at 10 Central."],
    "n3": ["I picked the one island where you old guys can party with me and still be in bed by 10:30."],
    "n4": ["5, 4, 3!"],
    "n5": ["Oh, come on!"],
    "n6": ["Fine.", "From 3."],
    "n7": ["3, 2, 1!"],
    "n8": ["Happy New Year!"],
    "n9": ["2027, baby!", "Everybody covers!"],
    "n10": ["Haha, somebody hide my sunglasses.", "I'm gonna need them tomorrow."],
    "d1": ["Haah, is it morning?", "Why is the sun so loud?"],
    "d2": ["Happy New Year, everybody.", "Please whisper."],
    "d3": ["Ahh!", "Not the whistle!"],
    "d4": ["Bowl games all day today.", "I'll be watching.", "With my eyes closed."],
    "d5": ["Text me if you need me.", "No capital letters."],
}


# ---------------------------------------------------------------- dsp helpers
def env_adsr(n, a=.005, d=.1, s=.6, r=.1, sr=SR):
    a, d, r = int(a * sr), int(d * sr), int(r * sr)
    sus = max(0, n - a - d - r)
    e = np.concatenate([np.linspace(0, 1, max(a, 1)), np.linspace(1, s, max(d, 1)), np.full(sus, s), np.linspace(s, 0, max(r, 1))])
    return e[:n] if len(e) >= n else np.pad(e, (0, n - len(e)))


def lp(x, f):
    b, a = butter(2, min(f / (SR / 2), .99), "low")
    return lfilter(b, a, x)


def hp(x, f):
    b, a = butter(2, min(f / (SR / 2), .99), "high")
    return lfilter(b, a, x)


def bp(x, lo, hi):
    b, a = butter(2, [lo / (SR / 2), min(hi / (SR / 2), .99)], "band")
    return lfilter(b, a, x)


def t_(n):
    return np.arange(n) / SR


def mtof(m):
    return 440 * 2 ** ((m - 69) / 12)


def steelpan(f, dur, vel=1.0):
    """Steel-drum-ish note: fundamental + octave + a slightly sharp twelfth, quick attack, ringing decay."""
    n = int(dur * SR)
    t = t_(n)
    x = (np.sin(2 * np.pi * f * t) + .55 * np.sin(2 * np.pi * 2 * f * t) * np.exp(-t * 5)
         + .35 * np.sin(2 * np.pi * 3.01 * f * t) * np.exp(-t * 9) + .12 * np.sin(2 * np.pi * 4.2 * f * t) * np.exp(-t * 14))
    e = np.exp(-t * 3.2) * (1 - np.exp(-t * 900))
    return vel * x * e * .32


def marimba(f, dur, vel=1.0):
    n = int(dur * SR)
    t = t_(n)
    x = np.sin(2 * np.pi * f * t) + .25 * np.sin(2 * np.pi * 4 * f * t) * np.exp(-t * 30)
    return vel * x * np.exp(-t * 7) * (1 - np.exp(-t * 1500)) * .3


def bass(f, dur, vel=1.0):
    n = int(dur * SR)
    t = t_(n)
    x = np.tanh(1.6 * (np.sin(2 * np.pi * f * t) + .3 * np.sin(2 * np.pi * 2 * f * t)))
    return vel * x * env_adsr(n, .004, .12, .5, .06) * .32


def kick(vel=1.0):
    n = int(.32 * SR)
    t = t_(n)
    f = 48 + 90 * np.exp(-t * 28)
    return vel * np.sin(2 * np.pi * np.cumsum(f) / SR) * np.exp(-t * 11) * .8


def snare(vel=1.0, dur=.18):
    n = int(dur * SR)
    t = t_(n)
    nz = bp(RNG.standard_normal(n), 1200, 7000) * np.exp(-t * 22)
    tone = np.sin(2 * np.pi * 190 * t) * np.exp(-t * 30)
    return vel * (nz * .5 + tone * .35)


def shaker(vel=1.0):
    n = int(.07 * SR)
    t = t_(n)
    return vel * hp(RNG.standard_normal(n), 6000) * np.exp(-t * 60) * .14


def pad(freqs, dur, vel=1.0):
    n = int(dur * SR)
    t = t_(n)
    x = sum(np.sin(2 * np.pi * f * t + np.sin(2 * np.pi * .3 * t) * .2) + .3 * np.sin(2 * np.pi * f * 2.003 * t) for f in freqs)
    return vel * lp(x, 2500) * env_adsr(n, .25, .2, .8, .4) * .06


def place(buf, x, at, gain=1.0):
    i = int(at * SR)
    if i >= len(buf) or i + len(x) <= 0:
        return
    if i < 0:
        x, i = x[-i:], 0
    j = min(len(buf), i + len(x))
    buf[i:j] += gain * x[:j - i]


# ---------------------------------------------------------------- sfx
def ref_whistle(dur=.75, vel=1.0):
    """Pea whistle: ~2.9 kHz tone, trilled by the pea (~28 Hz AM/FM), breathy."""
    n = int(dur * SR)
    t = t_(n)
    trill = .5 + .5 * np.sin(2 * np.pi * 28 * t)
    f = 2900 + 120 * np.sin(2 * np.pi * 28 * t)
    x = np.sin(2 * np.pi * np.cumsum(f) / SR) * (.55 + .45 * trill) + .08 * bp(RNG.standard_normal(n), 2000, 5000)
    return vel * x * env_adsr(n, .01, .05, .9, .06) * .42


def slide_down(dur=.55, f0=1500, f1=260, vel=1.0):
    n = int(dur * SR)
    t = t_(n)
    f = f0 * (f1 / f0) ** (t / dur)
    x = np.sin(2 * np.pi * np.cumsum(f) / SR + .4 * np.sin(2 * np.pi * 6 * t))
    return vel * x * env_adsr(n, .02, .05, .9, .08) * .25


def slide_up(dur=.9, vel=1.0):
    return slide_down(dur, 300, 1300, vel)


def thud(vel=1.0):
    n = int(.4 * SR)
    t = t_(n)
    return vel * (np.sin(2 * np.pi * (60 + 60 * np.exp(-t * 20)) * t) * np.exp(-t * 12) + lp(RNG.standard_normal(n), 400) * np.exp(-t * 18) * .6) * .8


def boom(vel=1.0, dur=2.2):
    n = int(dur * SR)
    t = t_(n)
    body = lp(RNG.standard_normal(n), 180) * np.exp(-t * 2.6) * 2.4
    crack = hp(RNG.standard_normal(n), 2500) * np.exp(-t * 30) * .5
    return vel * (body + crack) * .55


def crackle(dur=1.6, vel=1.0):
    n = int(dur * SR)
    x = np.zeros(n)
    for _ in range(int(60 * dur)):
        i = RNG.integers(0, n - 600)
        k = int(RNG.integers(60, 300))
        x[i:i + k] += RNG.standard_normal(k) * np.exp(-np.arange(k) / 40) * RNG.uniform(.3, 1)
    return vel * hp(x, 1500) * np.linspace(1, .3, n) * .22


def launch(vel=1.0, dur=.75):
    n = int(dur * SR)
    t = t_(n)
    f = 700 + 1500 * (t / dur) ** 1.4
    x = np.sin(2 * np.pi * np.cumsum(f) / SR) * .25 + bp(RNG.standard_normal(n), 1500, 5000) * .35
    return vel * x * np.linspace(.2, 1, n) * np.exp(-((t - dur) ** 2) * 0) * .35


def cork_pop(vel=1.0):
    n = int(.25 * SR)
    t = t_(n)
    return vel * (np.sin(2 * np.pi * (520 + 300 * np.exp(-t * 60)) * t) * np.exp(-t * 35) + RNG.standard_normal(n) * np.exp(-t * 90) * .6) * .7


def bonk(vel=1.0):
    n = int(.35 * SR)
    t = t_(n)
    return vel * (np.sin(2 * np.pi * 880 * t) + .6 * np.sin(2 * np.pi * 1390 * t)) * np.exp(-t * 18) * .45


def fizz(dur=1.4, vel=1.0):
    n = int(dur * SR)
    t = t_(n)
    return vel * hp(RNG.standard_normal(n), 4000) * np.exp(-t * 2.4) * .12


def drumroll(dur, vel=1.0, rise=True):
    n = int(dur * SR)
    x = np.zeros(n)
    step = 1 / 24
    k = 0
    while k * step < dur:
        g = (.35 + .65 * (k * step / dur)) if rise else 1
        place(x, snare(.6 * g, .09), k * step)
        k += 1
    return vel * x


def riser(dur, vel=1.0):
    n = int(dur * SR)
    t = t_(n)
    nz = RNG.standard_normal(n)
    x = np.zeros(n)
    seg = int(.05 * SR)
    for i in range(0, n, seg):  # a band of noise sweeping up
        f = 400 + 5000 * (i / n) ** 2
        x[i:i + seg] = bp(nz[i:i + seg + 200], f * .7, f * 1.4)[:len(x[i:i + seg])]
    return vel * x * (t / dur) ** 1.5 * .5


def scramble(dur, vel=1.0):
    x = np.zeros(int(dur * SR))
    notes = [60, 62, 64, 65, 67, 69, 71, 72, 74, 76, 77, 79]
    for i, m in enumerate(notes):
        if i * dur / len(notes) < dur:
            place(x, marimba(mtof(m + 12), .25, .9), i * dur / len(notes))
    return vel * x


def whoosh(dur=.4, vel=1.0):
    n = int(dur * SR)
    t = t_(n)
    return vel * bp(RNG.standard_normal(n), 600, 3000) * np.sin(np.pi * t / dur) ** 2 * .35


def waves(dur, vel=1.0):
    n = int(dur * SR)
    t = t_(n)
    x = lp(RNG.standard_normal(n), 900) * (.35 + .65 * (np.sin(2 * np.pi * t / 6.5) * .5 + .5) ** 2)
    return vel * x * .25


def cheer(dur=2.5, vel=1.0):
    """A crowd 'woo': many voices of filtered noise + vowel-ish formants, swelling then fading."""
    n = int(dur * SR)
    t = t_(n)
    x = bp(RNG.standard_normal(n), 300, 3500) * .5
    for k in range(10):
        f0 = RNG.uniform(180, 420)
        f = f0 * (1 + .25 * np.sin(2 * np.pi * RNG.uniform(.4, 1.2) * t))
        x += .06 * np.sign(np.sin(2 * np.pi * np.cumsum(f) / SR)) * RNG.uniform(.4, 1)
    x = bp(x, 250, 3000)
    e = np.minimum(1, t / .25) * np.exp(-np.maximum(0, t - .8) * 1.4)
    return vel * x * e * .35


# ---------------------------------------------------------------- music
PROG = [(48, [60, 64, 67]), (53, [60, 65, 69]), (55, [59, 62, 67]), (48, [60, 64, 67])]   # C F G C
MEL = [  # (beat, midi, beats) over 4 bars of 4 beats: an original calypso-ish line
    (0, 76, .5), (.5, 79, .5), (1.5, 79, .5), (2, 81, .5), (2.5, 79, 1), (4, 77, .5), (4.5, 81, .5), (5.5, 81, .5),
    (6, 84, .5), (6.5, 81, 1), (8, 79, .5), (8.5, 83, .5), (9.5, 83, .5), (10, 86, .5), (10.5, 83, .5), (11, 79, 1),
    (12, 84, .5), (12.5, 83, .5), (13, 81, .5), (13.5, 79, .5), (14, 76, .5), (14.5, 79, .5), (15, 72, 1)]


def groove(t0, t1, bpm=120, full=True, vel=1.0, lead=True):
    """The island groove from t0 to t1 (s): kick on 1 and 3 + the soca pickup, snare on 2/4, shaker 16ths, bass
    on the root with a calypso push, steel-pan comping + the lead line, a pad underneath."""
    dur = t1 - t0
    x = np.zeros(int((dur + 2) * SR))
    b = 60 / bpm
    nbeats = int(dur / b)
    for k in range(nbeats):
        bar, beat = divmod(k, 4)
        root, chord = PROG[bar % 4]
        at = k * b
        if full:
            if beat in (0, 2):
                place(x, kick(.9), at)
            if beat == 3:
                place(x, kick(.5), at + b * .5)
            if beat in (1, 3):
                place(x, snare(.5), at)
            for s in range(4):
                place(x, shaker(1 if s % 2 else .6), at + s * b / 4)
        # bass: root on 1, the fifth pushed on the "and" of 2, root on 3 (calypso)
        if beat == 0:
            place(x, bass(mtof(root - 12), b * .9, vel), at)
        if beat == 1:
            place(x, bass(mtof(root - 5), b * .45, .8 * vel), at + b * .5)
        if beat == 2:
            place(x, bass(mtof(root - 12), b * .9, .9 * vel), at)
        # comping: offbeat chord stabs on the pans
        for f in chord:
            place(x, steelpan(mtof(f), b * .9, .35), at + b * .5)
        if beat == 0:
            place(x, pad([mtof(f) for f in chord], b * 4), at)
    if lead:
        bars = int(dur / (4 * b))
        for rep in range(0, bars, 4):
            for (bt, m, ln) in MEL:
                at = (rep * 4 + bt) * b
                if at < dur - .2:
                    place(x, steelpan(mtof(m), ln * b + .4, .9), at)
    n = int(dur * SR)
    x = x[:n]
    fade = int(.08 * SR)
    x[-fade:] *= np.linspace(1, 0, fade)
    return x * vel


def lullaby(t0, t1, vel=1.0):
    """The morning after: the same tune, half speed, pans only, soft."""
    dur = t1 - t0
    x = np.zeros(int((dur + 3) * SR))
    b = 60 / 64
    for k in range(int(dur / b)):
        bar, beat = divmod(k, 4)
        root, chord = PROG[bar % 4]
        if beat == 0:
            place(x, pad([mtof(f) for f in chord], b * 4, 1.6), k * b)
            place(x, bass(mtof(root - 12), b * 2, .45), k * b)
    for rep in range(0, int(dur / (4 * b)) + 1, 4):
        for (bt, m, ln) in MEL[::2]:
            at = (rep * 4 + bt) * b
            if at < dur - .3:
                place(x, steelpan(mtof(m - 12), ln * b + 1, .55), at)
    return x[:int(dur * SR)] * vel


# ---------------------------------------------------------------- voice + timing
def load_line(tts: Path, lid: str):
    meta = json.loads((tts / f"{lid}.json").read_text())
    y, sr = sf.read(tts / f"{lid}.wav", dtype="float32")
    y = y.mean(1) if y.ndim > 1 else y
    y = resample_poly(y, SR, sr).astype(np.float32) if sr != SR else y
    meta["y"] = y
    meta["dur"] = len(y) / SR
    return meta


def words_for(lid: str, start: float, meta: dict) -> list:
    caps = CAPS[lid]
    sents = meta["sents"]
    out = []
    if len(sents) != len(caps):  # a different split: spread the whole line's words over the whole line
        sents = [[sents[0][0] if sents else 0, sents[-1][1] if sents else meta["dur"], " ".join(caps)]]
        caps = [" ".join(caps)]
    for (s0, s1, _), cap in zip(sents, caps):
        ws = cap.split()
        lens = np.array([len(w) + 2 for w in ws], float)
        edges = np.concatenate([[0], np.cumsum(lens) / lens.sum()])
        for k, w in enumerate(ws):
            a = start + s0 + (s1 - s0) * edges[k]
            b = start + s0 + (s1 - s0) * edges[k + 1]
            out.append([w, round(a, 3), round(b, 3), lid])
    return out


def mouth(x, frames):
    hop = SR / FPS
    rms = np.zeros(frames, np.float32)
    for i in range(frames):
        c = (i / FPS + 1 / FPS) * SR
        seg = x[max(0, int(c - .6 * hop)):max(0, int(c + .6 * hop))]
        rms[i] = float(np.sqrt(np.mean(seg ** 2))) if len(seg) else 0.0
    voiced = rms[rms > .01]
    ref = float(np.percentile(voiced, 90)) if len(voiced) else 1.0
    o = np.clip((rms / ref - .08) / .75, 0, 1)
    out, prev = [], 0.0
    for v in o:
        prev = v if v > prev else prev + (v - prev) * .55
        out.append(round(float(prev) * 20) / 20)
    return out


def mouth_d(o):
    lx, rx, cy = 52 - 1.5 * o, 68 + 1.5 * o, 52 - .5 * o
    up, lo = 54.5 - 1.0 * o, 57 + 11 * o
    return f"M{lx:.2f} {cy:.2f} Q60 {up:.2f} {rx:.2f} {cy:.2f} Q60 {lo:.2f} {lx:.2f} {cy:.2f} Z"


def onsets(y, n):
    """Start times (s) of the first n spoken words in a countdown line ("five, four, three"): runs of loud 10 ms
    frames separated by a dip; evenly spaced if the dips aren't clear."""
    hop = int(.01 * SR)
    e = np.array([np.sqrt(np.mean(y[i:i + hop] ** 2)) for i in range(0, len(y) - hop, hop)])
    if not len(e):
        return [0.0] * n
    thr = .25 * np.percentile(e, 95)
    on, out, quiet = False, [], 0
    for i, v in enumerate(e):
        if v > thr and not on and (not out or quiet >= 4):
            out.append(i * hop / SR)
            on = True
        if v > thr:
            quiet = 0
        else:
            quiet += 1
            if quiet >= 4:
                on = False
    if len(out) >= n:
        return out[:n]
    return [k * len(y) / SR / n for k in range(n)]


def plan_nye(L):
    ev, at = {}, {}
    at["n1"] = .85
    ev["card_in"] = at["n1"] + L["n1"]["dur"] + .3
    at["n2"] = ev["card_in"] + .4
    at["n3"] = at["n2"] + L["n2"]["dur"] + .25
    ev["pride"] = at["n3"]
    ev["card_out"] = at["n3"] + L["n3"]["dur"] + .45
    at["n4"] = ev["card_out"] + .95
    c = [at["n4"] + o for o in onsets(L["n4"]["y"], 3)]
    ev["c5"], ev["c4"], ev["c3"] = c
    ev["fall1"] = ev["c3"] + .12
    ev["whistle"] = ev["fall1"] + .75
    at["n5"] = ev["whistle"] + .85
    ev["come_on"] = at["n5"] + .45
    ev["climb"] = at["n5"] + L["n5"]["dur"] + .2
    at["n6"] = ev["climb"] + .05
    at["n7"] = max(at["n6"] + L["n6"]["dur"], ev["climb"] + 1.05) + .3
    d = [at["n7"] + o for o in onsets(L["n7"]["y"], 3)]
    ev["d3"], ev["d2"], ev["d1"] = d
    ev["drop"] = at["n7"] + L["n7"]["dur"] + .05
    ev["boom"] = ev["drop"] + .55
    at["n8"] = ev["boom"] + .35
    at["n9"] = at["n8"] + L["n8"]["dur"] + .3
    ev["hny_out"] = at["n9"] + L["n9"]["dur"] + .1
    ev["bottle"] = ev["hny_out"] + .05
    ev["pop"] = ev["bottle"] + .9
    ev["bonk"] = ev["pop"] + .85
    at["n10"] = ev["bonk"] + .6
    s10 = L["n10"]["sents"]
    ev["shades"] = at["n10"] + (s10[0][1] - .45 if s10 else L["n10"]["dur"] * .45)
    ev["end_in"] = at["n10"] + L["n10"]["dur"] + .3
    dur = ev["end_in"] + 3.0
    return at, ev, dur


def plan_nyd(L):
    ev, at = {}, {}
    at["d1"] = 1.0
    s1 = L["d1"]["sents"]
    ev["loud"] = at["d1"] + (s1[-1][1] - .45 if s1 else L["d1"]["dur"] - .4)
    at["d2"] = at["d1"] + L["d1"]["dur"] + .5
    ev["shh"] = at["d2"]
    ev["whistle"] = at["d2"] + L["d2"]["dur"] + .7
    at["d3"] = ev["whistle"] + .6
    ev["throw"] = at["d3"] + L["d3"]["dur"] + .15
    ev["card_out"] = ev["throw"] + 2.5
    ev["bowls"] = ev["card_out"] + .15
    at["d4"] = ev["bowls"] + .35
    s4 = L["d4"]["sents"]
    ev["eyes"] = at["d4"] + (s4[-1][0] if len(s4) == 3 else L["d4"]["dur"] * .7)
    ev["text"] = at["d4"] + L["d4"]["dur"] + .4
    at["d5"] = ev["text"] + .25
    ev["zzz"] = at["d5"] + L["d5"]["dur"] + .2
    ev["end_in"] = at["d5"] + L["d5"]["dur"] + .5
    dur = ev["end_in"] + 3.2
    return at, ev, dur


def bursts_nye(ev):
    b = ev["boom"]
    out = [[1.2, 140, 260, "ring"], [4.6, 600, 330, "ring"], [8.4, 210, 200, "ring"]]
    sched = [[0, 360, 300, "football"], [.15, 160, 380, "ring"], [.3, 570, 360, "ring"], [.55, 260, 210, "willow"],
             [.8, 480, 240, "ring"], [1.2, 120, 260, "football"], [1.5, 610, 230, "willow"], [1.9, 360, 170, "ring"],
             [2.3, 220, 330, "ring"], [2.6, 520, 420, "football"], [3.0, 640, 300, "ring"], [3.4, 90, 400, "willow"],
             [3.9, 380, 260, "ring"], [4.4, 560, 190, "football"], [4.9, 200, 230, "ring"], [5.5, 470, 330, "willow"],
             [6.0, 300, 300, "ring"], [6.6, 610, 260, "ring"], [7.2, 140, 200, "football"], [7.9, 420, 220, "ring"],
             [8.6, 560, 380, "willow"], [9.3, 250, 280, "ring"], [10, 360, 200, "football"], [10.7, 600, 300, "ring"],
             [11.4, 120, 330, "ring"], [12.2, 480, 250, "football"], [13, 220, 300, "willow"]]
    out += [[round(b + dt - .1, 3), x, y, k] for dt, x, y, k in sched]
    return out


def main(argv):
    scene, tts, proj = argv[0], Path(argv[1]), Path(argv[2])
    proj.mkdir(parents=True, exist_ok=True)
    ids = [k for k in CAPS if k.startswith("n" if scene == "nye" else "d")]
    L = {k: load_line(tts, k) for k in ids}
    at, ev, dur = (plan_nye if scene == "nye" else plan_nyd)(L)
    n = int((dur + .5) * SR)
    voice = np.zeros(n, np.float32)
    words = []
    for k in ids:
        place(voice, L[k]["y"], at[k])
        words += words_for(k, at[k], L[k])
    # loudness: voice lines to one level (RMS over voiced parts)
    frames = int(dur * FPS) + 1
    mo = mouth(voice, frames)
    keys, prev = [], None
    for i, o in enumerate(mo):
        if o != prev:
            keys.append([round(i / FPS, 4), o, mouth_d(o)])
            prev = o
    music = np.zeros(n)
    sfx = np.zeros(n)
    amb = np.zeros(n)  # fireworks, rolls, risers, waves: ducked under the voice like the music
    bursts = []
    if scene == "nye":
        music_end1 = at["n4"] - .1
        place(music, groove(0, music_end1, full=True), 0)
        place(amb, riser(ev["fall1"] - at["n4"] + .3, .9), at["n4"] - .3)
        place(amb, drumroll(ev["fall1"] - at["n4"] + .2, .55), at["n4"] - .2)
        place(sfx, slide_down(.55), ev["fall1"])
        place(sfx, thud(1), ev["fall1"] + .55)
        place(sfx, ref_whistle(.8, 1.0), ev["whistle"] - .05)
        place(sfx, whoosh(.5, .8), ev["whistle"])
        place(music, groove(0, ev["climb"] - ev["whistle"] - .2, full=False, vel=.5, lead=False), ev["whistle"] + .9)
        place(sfx, scramble(.95, .4), ev["climb"] + .1)  # under "Fine. From 3."
        place(amb, riser(ev["drop"] - at["n7"] + .5, 1.1), at["n7"] - .4)
        place(amb, drumroll(ev["drop"] - at["n7"] + .3, .7), at["n7"] - .3)
        place(sfx, slide_down(.55, 1700, 220, 1.1), ev["drop"])
        place(amb, boom(1.4, 3.0), ev["boom"])
        place(amb, cheer(3.2, .9), ev["boom"] + .1)
        place(music, groove(0, dur - ev["boom"] - .2, full=True, vel=1.1), ev["boom"] + .05)
        bursts = bursts_nye(ev)
        for t, x, y, k in bursts:
            if t > 0:
                place(amb, launch(.5), t - .75)
                place(amb, boom(.55 if t < ev["boom"] else .7, 1.8), t)
                place(amb, crackle(1.4, .7 if k == "willow" else .45), t + .25)
        place(sfx, cork_pop(1.1), ev["pop"])
        place(amb, fizz(1.4, .9), ev["pop"] + .05)
        place(sfx, bonk(1.0), ev["bonk"])
        # end: a final chord
        place(music, steelpan(mtof(72), 2.5, 1.2) + steelpan(mtof(76), 2.5, 1.0) + steelpan(mtof(79), 2.5, 1.0), dur - 1.6)
    else:
        place(amb, waves(dur + .3, 1.0), 0)
        place(music, lullaby(0, ev["whistle"] - .05, .9), 0)
        place(sfx, ref_whistle(1.0, 1.25), ev["whistle"])
        place(sfx, slide_up(.3, .7), ev["whistle"])
        place(sfx, thud(.6), ev["whistle"] + .5)
        place(sfx, whoosh(.45, 1.0), ev["throw"])
        place(music, lullaby(0, dur - ev["bowls"], .9), ev["bowls"])
        place(amb, bp(RNG.standard_normal(int(3 * SR)), 400, 2500) * .03, ev["bowls"] + .2)  # the TV, low
    # duck the music under the voice
    venv = np.abs(voice)
    k = int(.12 * SR)
    venv = np.convolve(venv, np.ones(k) / k, mode="same")
    duck = np.where(venv > .008, .16, 1.0)
    duck = np.minimum(duck, np.roll(duck, -int(.12 * SR)))  # look ahead: the bed dips just before a word
    duck = np.convolve(duck, np.ones(int(.15 * SR)) / int(.15 * SR), mode="same")
    vr = np.sqrt(np.mean(voice[np.abs(voice) > .01] ** 2)) if np.any(np.abs(voice) > .01) else 1
    vmix = voice / vr * .2
    bed = music * .42 + amb * .5
    mix = vmix + bed * duck + sfx * .5
    width = bed * duck + sfx * .5
    L_ = mix + .12 * np.roll(width, 220)
    R_ = mix + .12 * np.roll(width, -310)
    st = np.stack([L_, R_], 1)
    st = np.tanh(st * 1.1) / 1.1  # soft clip
    st = st[: int(dur * SR)]
    sf.write(proj / "mix.wav", st.astype(np.float32), SR)
    sf.write(proj / "voice.wav", vmix[: int(dur * SR)].astype(np.float32), SR)
    blinks = [b for b in np.arange(1.9, dur, 3.1).round(2).tolist()]
    timing = {"scene": scene, "dur": round(dur, 3), "ev": {k: round(v, 3) for k, v in ev.items()},
              "at": {k: round(v, 3) for k, v in at.items()}, "mouth": keys, "words": words, "blinks": blinks,
              "bursts": bursts}
    (proj / "timing.js").write_text("window.TIMING = " + json.dumps(timing) + ";\n")
    print(json.dumps({"dur": round(dur, 2), "ev": timing["ev"], "at": timing["at"]}))


if __name__ == "__main__":
    main(sys.argv[1:])
