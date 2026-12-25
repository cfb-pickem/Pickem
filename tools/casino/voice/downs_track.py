"""The sounds of Picky Downs: cuts and mixes the free recordings (docs/race-realism.md has every source and license) into two small mp3s
and writes where each piece starts into js/casino/raceVoice.js (TRACK).

  python tools/casino/voice/downs_track.py <dir with the downloads: 675425.mp3 ... FirstCall.ogg>     # needs numpy, scipy and ffmpeg"""
import json, re, subprocess, sys, wave
from pathlib import Path
import numpy as np
from scipy.signal import butter, sosfilt, resample

ROOT, D, R = Path(__file__).resolve().parents[3], Path(sys.argv[1]), 24000
FF = "/Users/Agent/picky-video/bin/ffmpeg"
rng = np.random.default_rng(4)
def load(n, a=0, b=None, af="anull"):
    f = next(D.glob(n + ".*")); x = subprocess.run([FF, "-v", "error", "-i", str(f), "-af", af, "-ac", "1", "-ar", str(R), "-f", "f32le", "-"], capture_output=True, check=True).stdout
    x = np.frombuffer(x, "<f4").astype(float); return x[int(a * R):int(b * R) if b else None].copy()
def flt(x, lo=None, hi=None, n=2):
    if lo: x = sosfilt(butter(n, lo, "high", fs=R, output="sos"), x)
    if hi: x = sosfilt(butter(n, hi, "low", fs=R, output="sos"), x)
    return x
def fade(x, a=.002, b=.03):
    x = x.copy(); i, j = int(a * R), int(b * R); x[:i] *= np.linspace(0, 1, i); x[-j:] *= np.linspace(1, 0, j) ** 2; return x
def peak(x, p=.8): return x * p / np.abs(x).max()
def rms(x, r): return x * r / np.sqrt((x ** 2).mean())
def even(x, sec=1.2, k=.8):   # take the slow swells out, so a loop has no landmark
    e = np.sqrt(np.convolve(x ** 2, np.ones(int(sec * R)) / (sec * R), "same") + 1e-9); return x * (np.median(e) / e) ** k
def ring(x, sec, x_=1.0):     # a seamless loop: the tail is folded over the head with equal power
    n, m = int(sec * R), int(x_ * R); y = x[:n + m].copy(); u = np.linspace(0, np.pi / 2, m); y[:m] = y[:m] * np.sin(u) + y[n:n + m] * np.cos(u); return y[:n]
def sat(x, d=1.5): return np.tanh(x * d) / np.tanh(d)
def pitch(x, k): return resample(x, int(len(x) / k))

field, crowd = {}, {}
# single hooves on dirt, close up. Bodies under 90 Hz are no use to a phone; the knock at 200 Hz to 2 kHz is lifted
hits = [("675425", t) for t in (8.75, 7.91, 7.485, 8.335, 10.74, 7.065, 5.84, 6.64)] + [("479722", t) for t in (12.26, 8.51, 13.93, 8.925)]
for k, (n, t) in enumerate(hits):
    x = load(n, t - .012, t + .17); y = flt(x, 95); y = y + 1.1 * flt(y, 260, 2200); y = y + .7 * flt(x, 2500)   # the dirt it throws
    field[f"hoof{k}"] = fade(peak(sat(peak(y, 1), 1.6), .85), .002, .07)
# the field as one rolling body, for when it is too close or too far to count
a = even(flt(load("479742", 24, 39), 110, 6000), .8); b = even(flt(load("564626", .6, 9.0), 110, 7000), .8); m = min(len(b), int(8 * R))
bed = rms(a, .12)[:int(12 * R)]; b2 = np.tile(ring(b, 7.2, .8), 3)[:len(bed)]; bed = bed + rms(b2, .11); bed = bed + .8 * flt(bed, 300, 1800)
field["herd"] = rms(sat(ring(bed, 9.5, 1.2) * 2, 1.2), .15)
# breath: out (the snort of a gallop) and in, from one blown horse; two real snorts for the gate
for k, t in enumerate((1.24, 1.98)): field[f"out{k}"] = fade(peak(pitch(flt(load("275388", t, t + .33), 180), 1.25), .7), .02, .12)
for k, t in enumerate((1.02, 1.70)): field[f"in{k}"] = fade(peak(pitch(flt(load("275388", t, t + .17), 400), 1.2), .6), .03, .05)
for k, (a, b) in enumerate(((2.0, 2.52), (6.12, 6.72))): field[f"snort{k}"] = fade(peak(flt(load("437111", a, b), 160), .7), .02, .12)
for k, t in enumerate((1.33, 7.6, 5.475)):   # a riding crop is a pop, not a bullwhip
    field[f"whip{k}"] = fade(peak(flt(load("80995", t - .006, t + .12), 350, 5200), .8), .001, .07)
# the bell, then what the doors do: six stalls of sprung steel within a tenth of a second, and the frame shaking after
bell = load("882928", 0, 1.35); tail = load("882928", 3.45, 4.5); j = int(.03 * R); u = np.linspace(0, 1, j); bell[-j:] = bell[-j:] * (1 - u) + tail[:j] * u
field["bell"] = fade(peak(np.concatenate([bell, tail[j:]]), .8), .002, .3)
c1, c2 = load("406557", 0, 1.2), load("399247", 0, 1.0); g = np.zeros(int(1.5 * R))
for k in range(6):
    at = int((.015 + rng.random() * .085) * R)
    for c, v, p in ((c1, 1, .55 + rng.random() * .15), (c2, .7, .62 + rng.random() * .2)): y = pitch(c, p); n = min(len(y), len(g) - at); g[at:at + n] += v * y[:n]
    th = np.exp(-np.arange(int(.14 * R)) / (.035 * R)) * np.sin(2 * np.pi * np.cumsum(np.linspace(310, 120, int(.14 * R))) / R); g[at:at + len(th)] += 1.1 * th
rat = load("399241", 1.1, 2.0); g[int(.16 * R):int(.16 * R) + len(rat)] += .5 * rat * np.linspace(1, 0, len(rat)) ** 2
field["gate"] = fade(sat(peak(flt(g, 110), 1), 2.2) * .85, .001, .4)
field["clank"] = fade(peak(pitch(c2[:int(.5 * R)], .7), .6), .001, .2)
# people: a restless crowd between races, a roar that never lands on one voice, and one close cheer for the wire
mur = load("634880", 4, 27); mur = rms(even(flt(mur, 180, 6500), 1.5), .1); half = len(mur) // 2; mur = mur[:half] + mur[half:2 * half]   # twice as many people
crowd["murmur"] = rms(ring(mur, 9.8, 1.4), .12)
crowd["roar"] = rms(sat(ring(even(flt(load("130568", 2, 18.8), 170, 8000), 1.0), 11, 2.0) * 2, 1.1), .17)
crowd["cheer"] = fade(rms(sat(flt(load("397434", .3, 9.8), 200, 8500) * 1.5, 1.2), .17), .5, 4)
bug = load("FirstCall"); on = np.where(np.abs(bug) > .02 * np.abs(bug).max())[0]; bug = bug[max(0, on[0] - 400):on[-1] + 2000]
crowd["bugle"] = fade(peak(flt(bug, 200, 7000), .7), .005, .3)

out = {}
for name, parts in (("field", field), ("crowd", crowd)):
    at, xs, cues = 0.0, [], {}
    for k, x in parts.items(): cues[k] = [round(at, 3), round(len(x) / R, 3)]; gap = np.zeros(int(.06 * R)); xs += [x, gap]; at += (len(x) + len(gap)) / R
    x = np.clip(np.concatenate(xs), -1, 1); w = D / f"{name}.wav"
    with wave.open(str(w), "wb") as f: f.setnchannels(1); f.setsampwidth(2); f.setframerate(R); f.writeframes((x * 32767).astype("<i2").tobytes())
    dst = ROOT / f"audio/downs/{name}.mp3"; subprocess.run([FF, "-v", "error", "-y", "-i", str(w), "-c:a", "libmp3lame", "-b:a", "56k", str(dst)], check=True)
    out[name] = cues; print(name, round(at, 1), "s", dst.stat().st_size, "bytes")
p = ROOT / "js/casino/raceVoice.js"; s = re.sub(r"// made by tools/casino/voice/downs_track.*\n|export const TRACK = .*\n", "", p.read_text())
p.write_text(s.rstrip("\n") + "\n// made by tools/casino/voice/downs_track.py: the recordings, the same way\nexport const TRACK = " + json.dumps(out) + ";\n")
