"""Original score + sound effects for the Santa Picky Christmas video, synthesized from scratch (numpy + scipy).

Every note below was written for this video (no existing song, melody or sample). Cut to the scene windows in
scene.S: 120 bpm, 2 s a bar.
  0-14   sleigh-ride tune, C major 4/4 (glockenspiel + pizzicato chords + oom-pah bass + sleigh bells), whooshes on
         the city whips, a midnight bell in London
  14-20  Italy: a tarantella in A minor, 12/8 (mandolin tremolo, accordion off-beats, tambourine)
  20-28  the climb that fails: tuba ostinato rising, snare roll, slide whistle down, crash, sad tuba
  28-34  Dominick: clip-clop + bell, a fanfare when he stops, accordion vamp
  34-42  the climb that works: the tarantella in C major, building; FIRST DOWN hit at 40 + a run up
  42-49  finale: the sleigh tune again, full, last chord rings out

  python3 music.py out.wav [bray.wav]
"""
from __future__ import annotations

import sys
import wave

import numpy as np
from scipy.signal import butter, lfilter, sosfilt

SR = 44100
DUR = 49.0
N = int(DUR * SR)
rng = np.random.default_rng(2512)


def hz(m: float) -> float:
    return 440.0 * 2 ** ((m - 69) / 12)


def env(n: int, a: float = .005, r: float = .05, d: float | None = None) -> np.ndarray:
    t = np.arange(n) / SR
    e = np.minimum(1, t / max(a, 1e-4))
    if d:
        e = e * np.exp(-t * d)
    rel = int(r * SR)
    if rel and n > rel:
        e[-rel:] *= np.linspace(1, 0, rel)
    return e


class Track:
    def __init__(self, pan: float = 0.0):
        self.x = np.zeros(N + SR * 4)
        self.pan = pan

    def add(self, t: float, sig: np.ndarray, g: float = 1.0):
        i = int(t * SR)
        if i < 0:
            sig, i = sig[-i:], 0
        n = min(len(sig), len(self.x) - i)
        self.x[i:i + n] += g * sig[:n]

    def stereo(self) -> np.ndarray:
        l, r = np.cos((self.pan + 1) * np.pi / 4), np.sin((self.pan + 1) * np.pi / 4)
        return np.stack([self.x[:N] * l, self.x[:N] * r], 1) * np.sqrt(2)


# --- instruments ---------------------------------------------------------------------------------------------------

def glock(m, dur=1.0):
    n = int(max(dur, .9) * SR)
    t = np.arange(n) / SR
    f = hz(m)
    s = sum(a * np.sin(2 * np.pi * f * k * t) * np.exp(-t * dk) for k, a, dk in ((1, 1, 3.2), (2.76, .3, 7), (5.4, .12, 12)))
    return s * env(n, .002, .03)


def bell(m, dur=3.5):
    n = int(dur * SR)
    t = np.arange(n) / SR
    f = hz(m)
    s = sum(a * np.sin(2 * np.pi * f * k * t) * np.exp(-t * dk) for k, a, dk in
            ((.5, .6, .8), (1, 1, 1.1), (1.19, .5, 1.6), (1.56, .35, 2.2), (2, .3, 2.6), (2.51, .2, 3.5), (3.01, .12, 4)))
    return s * env(n, .003, .2)


def pluck(m, dur=.4, bright=.5):
    """Karplus-Strong string."""
    f = hz(m)
    p = max(2, int(SR / f))
    n = int(dur * SR)
    buf = rng.uniform(-1, 1, p)
    buf = lfilter([1 - bright], [1, -bright], buf)
    out = np.empty(n)
    b = buf.copy()
    i = 0
    while i < n:
        k = min(p, n - i)
        out[i:i + k] = b[:k]
        nb = .996 * .5 * (b + np.roll(b, -1))
        b = nb
        i += k
    return out * env(n, .001, .03)


def mandolin(m, dur):
    """Tremolo mandolin: a double course re-plucked ~14 times a second."""
    n = int((dur + .25) * SR)
    out = np.zeros(n)
    step = 1 / 14
    k = 0
    while k * step < dur:
        a = 1.0 if k % 2 == 0 else .72
        s = pluck(m, .28, .35) + .8 * pluck(m + .05, .28, .35)
        i = int(k * step * SR)
        out[i:i + len(s)] += a * s[:n - i]
        k += 1
    return out * .5


def reeds(m, dur, bright=10, det=.07):
    """Accordion: two reeds a few cents apart (musette beat), harmonics 1/k."""
    n = int(dur * SR)
    t = np.arange(n) / SR
    s = np.zeros(n)
    for d in (0, det):
        f = hz(m + d)
        for k in range(1, bright + 1):
            if f * k > 9000:
                break
            s += np.sin(2 * np.pi * f * k * t + k) / k
    return s * env(n, .02, .06) * .35


def tuba(m, dur, vib=0.0, scoop=True):
    n = int(dur * SR)
    t = np.arange(n) / SR
    f0 = hz(m)
    bend = 1 - (.04 * np.exp(-t * 30) if scoop else 0)
    ph = 2 * np.pi * np.cumsum(f0 * bend * (1 + vib * np.sin(2 * np.pi * 5.2 * t))) / SR
    s = sum(a * np.sin(k * ph) for k, a in ((1, 1), (2, .6), (3, .35), (4, .2), (5, .1), (6, .05)))
    return s * env(n, .03, .08) * .5


def brass(m, dur):
    n = int(dur * SR)
    t = np.arange(n) / SR
    ph = 2 * np.pi * hz(m) * t
    s = sum(np.sin(k * ph) * (1 / k) * (1 - np.exp(-t * (40 / k))) for k in range(1, 12))
    return s * env(n, .015, .12) * .4


def noise(n):
    return rng.uniform(-1, 1, n)


def hp(x, f, order=2):
    return sosfilt(butter(order, f, "highpass", fs=SR, output="sos"), x)


def lp(x, f, order=2):
    return sosfilt(butter(order, f, "lowpass", fs=SR, output="sos"), x)


def bp(x, lo, hi, order=2):
    return sosfilt(butter(order, [lo, hi], "bandpass", fs=SR, output="sos"), x)


def jingle(strength=1.0):
    n = int(.22 * SR)
    t = np.arange(n) / SR
    s = np.zeros(n)
    for _ in range(7):
        f = rng.uniform(3200, 9000)
        s += np.sin(2 * np.pi * f * t + rng.uniform(0, 6)) * np.exp(-t * rng.uniform(18, 35))
    s += .5 * hp(noise(n), 5000) * np.exp(-t * 40)
    return s * .12 * strength


def woodblock(hi=True):
    n = int(.12 * SR)
    t = np.arange(n) / SR
    f = 1250 if hi else 900
    return (np.sin(2 * np.pi * f * t) + .4 * np.sin(2 * np.pi * f * 1.6 * t)) * np.exp(-t * 55) * .5


def tamb(strength=1.0):
    n = int(.12 * SR)
    t = np.arange(n) / SR
    return hp(noise(n), 6000) * np.exp(-t * 45) * .25 * strength


def snare(strength=1.0):
    n = int(.18 * SR)
    t = np.arange(n) / SR
    return (bp(noise(n), 1500, 7000) * np.exp(-t * 28) + .4 * np.sin(2 * np.pi * 190 * t) * np.exp(-t * 35)) * .4 * strength


def kick():
    n = int(.25 * SR)
    t = np.arange(n) / SR
    return np.sin(2 * np.pi * np.cumsum(55 + 90 * np.exp(-t * 30)) / SR) * np.exp(-t * 14) * .8


def crash(dur=1.6):
    n = int(dur * SR)
    t = np.arange(n) / SR
    return hp(noise(n), 3000) * np.exp(-t * 2.6) * .35


def whoosh(dur=.45, up=True):
    n = int(dur * SR)
    t = np.arange(n) / SR
    x = noise(n)
    out = np.zeros(n)
    seg = 512
    for i in range(0, n, seg):
        p = i / n
        f = 400 + 5000 * (p if up else 1 - p)
        out[i:i + seg] = bp(x[i:i + seg + 256], f * .7, min(f * 1.4, 20000), 1)[:len(out[i:i + seg])]
    return out * np.sin(np.pi * t / dur) ** 2 * .5


def slide_whistle(f0, f1, dur):
    n = int(dur * SR)
    t = np.arange(n) / SR
    f = f0 * (f1 / f0) ** (t / dur) * (1 + .012 * np.sin(2 * np.pi * 6 * t))
    s = np.sin(2 * np.pi * np.cumsum(f) / SR) + .08 * hp(noise(n), 2000)
    return s * env(n, .02, .08) * .3


def thud():
    n = int(.5 * SR)
    t = np.arange(n) / SR
    return (np.sin(2 * np.pi * np.cumsum(45 + 60 * np.exp(-t * 20)) / SR) * np.exp(-t * 9) + .3 * lp(noise(n), 400) * np.exp(-t * 12)) * .9


def chord(fn, t0, ms, dur, tr: Track, g=1.0):
    for m in ms:
        tr.add(t0, fn(m, dur), g / max(1, len(ms) ** .5))


# --- the score -----------------------------------------------------------------------------------------------------

def score(bray: np.ndarray | None = None) -> np.ndarray:
    T = {k: Track(p) for k, p in (("mel", .1), ("harm", -.25), ("bass", 0), ("bells", .35), ("perc", -.1), ("sfx", 0),
                                  ("mand", .2), ("acc", -.3))}
    B = .5  # a beat

    # A: 0-14 sleigh ride, C major
    mel_a = [(0, 1, 76), (1, 1, 79), (2, 1.5, 84), (3.5, .5, 83), (4, 1, 81), (5, 1, 77), (6, .5, 81), (6.5, .5, 84), (7, 1, 81),
             (8, 1, 79), (9, 1, 74), (10, .5, 77), (10.5, .5, 76), (11, 1, 74), (12, .5, 76), (12.5, .5, 77), (13, 1, 79), (14, 2, 84),
             (16, 1, 81), (17, 1, 84), (18, .5, 83), (18.5, .5, 81), (19, 1, 79), (20, 1, 77), (21, 1, 81), (22, 1, 79), (23, 1, 83),
             (24, 1.5, 84), (25.5, .5, 79), (26, 1, 84)]
    chords_a = [[48, 60, 64, 67], [41, 57, 60, 65], [43, 55, 59, 62], [48, 60, 64, 67], [45, 57, 60, 64], [41, 57, 60, 65],
                [48, 60, 64, 67]]
    for bt, d, m in mel_a:
        T["mel"].add(bt * B, glock(m, d * B + .5), .55 if bt * B < 5 else .38)
        T["mel"].add(bt * B, reeds(m - 12, d * B * .95, 6, .03), .12)
    for bar, ch in enumerate(chords_a):
        t0 = bar * 2
        root = ch[0] if bar != 5 else 41
        for k in range(4):
            if bar == 5 and k >= 2:  # F then G in bar 6
                root, ch = 43, [43, 55, 59, 62]
            if k % 2 == 0:
                T["bass"].add(t0 + k * B, tuba(root if k == 0 or bar == 5 else root - 5, B * .9), .45)
            else:
                for m in ch[1:]:
                    T["harm"].add(t0 + k * B, pluck(m, .3, .45), .22)
    for i in range(int(14 / (B / 2))):
        t = i * B / 2
        thin = .4 if t >= 5 else 1.0  # flyby lines from 5 s on: bells back off so the words land
        T["bells"].add(t, jingle(1.0 if i % 2 == 0 else .6), thin)
    for i in range(14):
        T["perc"].add(i * 1.0 + .5, snare(.35))
    for t in (4.78, 7.78, 10.78, 13.78):
        T["sfx"].add(t, whoosh(.45), .9)
    T["sfx"].add(3.5, whoosh(1.3, up=True), .5)  # takeoff
    T["sfx"].add(9.3, bell(40, 1.6), .4)          # midnight in London (short: Cairo's line follows)
    T["sfx"].add(9.3, bell(52, 1.4), .2)

    # B: 14-20 Italy, tarantella in A minor (12/8, an eighth = 1/6 s)
    E = 2 / 12
    mel_b = [(0, 2, 76), (2, 1, 81), (3, 2, 83), (5, 1, 84), (6, 2, 83), (8, 1, 81), (9, 3, 76),
             (12, 2, 80), (14, 1, 83), (15, 2, 86), (17, 1, 84), (18, 2, 83), (20, 1, 80), (21, 3, 76),
             (24, 2, 81), (26, 1, 84), (27, 2, 88), (29, 1, 86), (30, 2, 84), (32, 1, 83), (33, 3, 81)]
    for e, d, m in mel_b:
        T["mand"].add(14 + e * E, mandolin(m - 12, d * E * .95), .5)
    for bar, (root, ch) in enumerate(((45, [57, 60, 64]), (40, [56, 59, 64]), (45, [57, 60, 64]))):
        t0 = 14 + bar * 2
        for q in range(4):
            T["bass"].add(t0 + q * 6 * E / 2, tuba(root if q % 2 == 0 else root + 7, 2 * E * .9, scoop=False), .35)
            chord(lambda m, d: reeds(m, d, 8), t0 + q * 3 * E + E, ch, E * .8, T["acc"], .3)
        for e in range(12):
            T["perc"].add(t0 + e * E, tamb(1.0 if e % 3 == 0 else .5))

    # C: 20-28 the reindeer fail
    for bar, base in enumerate((45, 46, 47)):
        t0 = 20 + bar * 1.1
        for k, iv in enumerate((0, 3, 7, 3)):
            T["bass"].add(t0 + k * .275, tuba(base - 12 + iv, .26, scoop=False), .55)
    for i in range(int(.95 / .05)):  # snare roll, getting louder
        T["perc"].add(22.4 + i * .05, snare(.3 + .7 * i / 19))
    T["sfx"].add(23.35, slide_whistle(1500, 260, .62), .8)
    T["sfx"].add(23.95, thud(), .9)
    T["sfx"].add(23.97, crash(1.4), .5)
    for t, m, d in ((24.6, 52, .55), (25.2, 48, .55), (25.8, 45, 1.6)):  # sad tuba, my own three-note fall
        T["bass"].add(t, tuba(m - 12, d, vib=.012 if d > 1 else .0), .6)
    for k, m in enumerate((69, 64, 60, 57)):
        T["mel"].add(26.2 + k * .45, glock(m + 12, .8), .18)

    # D: 28-34 Dominick arrives
    k = 0
    t = 28.25
    while t < 29.55:
        T["perc"].add(t, woodblock(k % 2 == 0), .9)
        if k % 2 == 0:
            T["bells"].add(t, jingle(.7))
        t += .2
        k += 1
    for i, m in enumerate((67, 72, 76)):
        T["mel"].add(29.55 + i * .08, brass(m, .14), .5)
    chord(brass, 29.8, [60, 64, 67, 72], .7, T["mel"], .7)
    T["sfx"].add(29.8, crash(1.0), .25)
    for bar, (root, ch) in enumerate(((48, [60, 64, 67]), (43, [59, 62, 67]))):
        t0 = 30 + bar * 2
        for q in range(4):
            if q % 2 == 0:
                T["bass"].add(t0 + q * B, tuba(root if q == 0 else root + 7, B * .8, scoop=False), .3)
            else:
                chord(lambda m, d: reeds(m, d, 8), t0 + q * B, ch, B * .7, T["acc"], .25)
    for i in range(8):
        T["bells"].add(30 + i * .5, jingle(.35))

    # E: 34-42 the climb that works, tarantella in C major
    mel_e = [(0, 2, 72), (2, 1, 76), (3, 2, 79), (5, 1, 81), (6, 2, 79), (8, 1, 76), (9, 3, 72),
             (12, 2, 71), (14, 1, 74), (15, 2, 79), (17, 1, 77), (18, 2, 76), (20, 1, 74), (21, 3, 71),
             (24, 2, 76), (26, 1, 79), (27, 2, 84), (29, 1, 83), (30, 2, 81), (32, 1, 79), (33, 3, 76)]
    for e, d, m in mel_e:
        T["mand"].add(34 + e * E, mandolin(m - 12, d * E * .95), .55)
    for bar, (root, ch) in enumerate(((48, [60, 64, 67]), (43, [59, 62, 67]), (48, [60, 64, 67]))):
        t0 = 34 + bar * 2
        for q in range(4):
            T["bass"].add(t0 + q * 3 * E, tuba(root if q % 2 == 0 else root + 7, 2 * E * .9, scoop=False), .4)
            chord(lambda m, d: reeds(m, d, 9), t0 + q * 3 * E + E, ch, E * .8, T["acc"], .32 + .04 * bar)
        for e in range(12):
            T["perc"].add(t0 + e * E, tamb((1.0 if e % 3 == 0 else .5) * (1 + .2 * bar)))
            if e % 6 == 0:
                T["perc"].add(t0 + e * E, kick(), .5)
    # FIRST DOWN at 40: the hit, then a run up into the finale
    chord(brass, 40.0, [48, 60, 64, 67, 72], .9, T["mel"], .9)
    T["sfx"].add(40.0, crash(1.6), .55)
    T["perc"].add(40.0, kick(), .9)
    for i, m in enumerate((72, 74, 76, 77, 79, 81, 83, 84, 86, 88)):
        T["mand"].add(40.75 + i * E * .7, mandolin(m - 12, E * .65), .5)
    T["sfx"].add(41.55, whoosh(.45), .7)

    # F: 42-49 finale, the sleigh tune again
    mel_f = [(0, 1, 76), (1, 1, 79), (2, 1.5, 84), (3.5, .5, 83), (4, 1, 81), (5, 1, 77), (6, .5, 81), (6.5, .5, 84), (7, 1, 81),
             (8, .5, 76), (8.5, .5, 77), (9, 1, 79), (10, 2, 84)]
    for bt, d, m in mel_f:
        T["mel"].add(42 + bt * B, glock(m, d * B + .6), .5)
        T["mand"].add(42 + bt * B, mandolin(m - 12, d * B * .9), .3)
        T["mel"].add(42 + bt * B, reeds(m - 12, d * B * .95, 8, .05), .14)
    for bar, ch in enumerate(([48, 60, 64, 67], [41, 57, 60, 65], [43, 55, 59, 62])):
        t0 = 42 + bar * 2
        for q in range(4):
            if q % 2 == 0:
                T["bass"].add(t0 + q * B, tuba(ch[0] if q == 0 else ch[0] + 7, B * .9), .45)
            else:
                chord(lambda m, d: reeds(m, d, 8), t0 + q * B, ch[1:], B * .8, T["acc"], .3)
                T["perc"].add(t0 + q * B, snare(.4))
            T["perc"].add(t0 + q * B, kick(), .35 if q % 2 == 0 else 0)
    for i in range(int(6 / (B / 2))):
        T["bells"].add(42 + i * B / 2, jingle(1.0 if i % 2 == 0 else .6))
    # the last chord at 48, rings out
    chord(brass, 48.0, [36, 48, 60, 64, 67, 72], 1.0, T["mel"], 1.0)
    chord(lambda m, d: bell(m, d), 48.0, [72, 76, 79, 84], 2.5, T["sfx"], .35)
    T["sfx"].add(48.0, crash(2.0), .5)
    for i in range(6):
        T["bells"].add(48.0 + i * .12, jingle(.6 - .08 * i))

    # Dominick's hee-haw (the speech bubble): a high reed note sliding down to a low one, twice
    for t0 in (33.45, 46.55):
        for k, (hi, lo) in enumerate(((79, 67), (77, 65))):
            t = t0 + k * .36
            T["sfx"].add(t, reeds(hi, .14, 10, .12), .9)
            T["sfx"].add(t + .15, reeds(lo, .2, 10, .12), .9)
    if bray is not None:  # Dominick (only if a synthesized bray was asked for)
        T["sfx"].add(33.3, bray, 1.0)

    gains = {"mel": 1.0, "harm": .8, "bass": .9, "bells": .55, "perc": .6, "sfx": .8, "mand": .9, "acc": .7}
    mix = sum(T[k].stereo() * g for k, g in gains.items())
    mix = hp(mix.T, 35).T
    # fade the tail to silence at DUR
    f = int(.8 * SR)
    mix[-f:] *= np.linspace(1, 0, f)[:, None]
    peak = np.abs(mix).max()
    return mix / peak * .89


def write(path, x):
    y = (np.clip(x, -1, 1) * 32767).astype("<i2")
    with wave.open(path, "wb") as w:
        w.setnchannels(2)
        w.setsampwidth(2)
        w.setframerate(SR)
        w.writeframes(y.tobytes())


if __name__ == "__main__":
    write(sys.argv[1], score())
    print("ok", sys.argv[1])
