"""The Picky Downs track announcer: Kokoro (Apache 2.0, runs on this Mac, a stock voice, nobody's real one) says every
phrase, then WORLD (pyworld, MIT) turns it into a race call: the pitch is held to a narrow chant that climbs with the race, and the
later he gets the harder he pushes. One small mp3 per horse plus one for the phrases every race uses. raceSound.js strings them
together from the running order on the screen.

  python3.13 -m venv V && V/bin/pip install kokoro-onnx pyworld scipy "setuptools<80"
  V/bin/python tools/casino/voice/downs_caller.py <raw dir>          # wavs, resumable
  V/bin/python tools/casino/voice/downs_caller.py <raw dir> --pack   # audio/downs/*.mp3 + js/casino/raceVoice.js
Both steps take --more: only the second file per horse (MORE, <horse>-2.mp3), which leaves the first ones as they are.

The horse names come from racingLogic.js: a new name needs both steps again (downs.test.mjs says so)."""
import json, os, re, subprocess, sys, wave
from pathlib import Path
import numpy as np

ROOT = Path(__file__).resolve().parents[3]
MODELS = Path(os.environ.get("KOKORO", "/Users/Agent/kokoro-voice/models"))
FFMPEG = "/Users/Agent/picky-video/bin/ffmpeg"
VOICE, RATE, GAP = "am_fenrir", 24000, 0.12
# how far into the race he sounds: Kokoro's speed, the note he chants on (Hz), how much of the speech melody is left, push (dB of edge)
PUSH = [(1.16, 128, .55, 0), (1.27, 150, .50, 2), (1.36, 186, .45, 5), (1.36, 226, .45, 8)]
SLOW = {"off": .82, "stretch": 1.02, "camera": 1.12, "win": 1.12, "photo": 1.02, "whips": 1.25, "neck": 1.05, "day1": 1.1, "day2": 1.1, **{f"m{i}": .98 for i in range(8)}}   # the lines he leans on
HORSE = {"a1": ("{n} goes to the front,", 0), "a2": ("{n} is second,", 0), "a3": ("then {n},", 0), "a4": ("back to {n},", 0), "a6": ("and {n} is last of all.", 0),
         "b1": ("{n} still leads them,", 1), "b2": ("{n} right there in second,", 1), "b3": ("{n} is third,", 1), "b4": ("then comes {n},", 1),
         "lead": ("{n} takes the lead!", 2), "move": ("Here comes {n}!", 2), "c1": ("{n} in front!", 2), "c2": ("{n} is second!", 2), "c3": ("{n} is third!", 2),
         "d1": ("{n}!", 3), "win": ("{n} wins it!", 3), "photo": ("It's {n}!", 2)}
RACE = {"track": ("The horses are on the track.", 0), "flag": ("The flag is up.", 0), "off": ("And they're off!", 2),
        "back": ("Down the backstretch they go,", 0), "quarter": ("That's the opening quarter,", 1), "turn": ("Into the far turn,", 1), "three": ("Three furlongs to go,", 1),
        "gap": ("Two lengths back,", 1), "bunch": ("They're all in a bunch,", 1), "whips": ("Around the turn, and the whips are coming out!", 2),
        "stretch": ("And down the stretch they come!", 3), "furlong": ("A furlong to go!", 3), "heads": ("Heads apart!", 3), "clear": ("Clear of the field!", 3), "wire": ("Here comes the wire!", 3),
        "camera": ("Photo finish! Too close to call!", 3), "official": ("The result is official.", 0)}

# the second round (12-26): post parade, gaps, who's fading and where, how far he won by. In files of their own.
HORSE2 = {"p": ("{n}.", 0), "fav": ("{n} is your favorite.", 0), "rail": ("{n} saves ground on the rail,", 1), "fade": ("{n} is dropping back,", 1), "wide": ("{n} on the outside!", 2), "away": ("{n} is drawing away!", 3)}
RACE2 = {**{f"n{i + 1}": (f"Number {w},", 0) for i, w in enumerate("one two three four five six".split())}, "post": ("It's post time!", 0), "load": ("They're loading the gate.", 0),
         "day1": ("A length in front,", 1), "day2": ("Two in front,", 1), "day3": ("Daylight behind the leader,", 1), "neck": ("Neck and neck!", 2),
         "m0": ("By a nose!", 2), "m1": ("By a head!", 2), "m2": ("By a neck!", 2), "m3": ("By one length!", 2), "m4": ("By two lengths!", 2), "m5": ("By three lengths!", 2), "m6": ("By four lengths!", 2), "m7": ("All by himself!", 3),
         "upset": ("What an upset!", 2), "chalk": ("The favorite gets it done!", 2)}

# the riders, heard only from the saddle: other stock voices, shouting at their horses and never about the race
SHOUT = {"j0": ("Hyah! Hyah!", "am_puck"), "j1": ("Go on! Go on!", "bm_george"), "j2": ("Get up there!", "am_michael"), "j3": ("Yah! Yah! Yah!", "am_eric")}

def names():
    src = (ROOT / "js/casino/racingLogic.js").read_text(encoding="utf-8")
    body = src[src.index("export const NAMES = ["):]; body = body[:body.index("];")]
    return [a or b for a, b in re.findall(r"\"([^\"]+)\"|'([^']+)'", body)]

def lines(more="--more" in sys.argv):
    yield "race-2" if more else "race", RACE2 if more else {**RACE, **{k: (t, 3) for k, (t, _) in SHOUT.items()}}, None
    for n in names():
        yield re.sub(r"[^a-z]+", "-", n.lower()).strip("-") + ("-2" if more else ""), HORSE2 if more else HORSE, n

def save(p, x):
    with wave.open(str(p), "wb") as w: w.setnchannels(1); w.setsampwidth(2); w.setframerate(RATE); w.writeframes((np.clip(x, -1, 1) * 32767).astype("<i2").tobytes())

def load(p):
    with wave.open(str(p)) as w: return np.frombuffer(w.readframes(w.getnframes()), "<i2") / 32768

def chant(x, push):
    """hold the melody near one note, let it lean up a little to the end the way a caller does, and push"""
    import pyworld as pw
    from scipy.signal import lfilter, butter
    _, note, keep, edge = PUSH[push]; x = x.astype(np.float64)
    f0, t = pw.harvest(x, RATE, f0_floor=60, f0_ceil=380); sp = pw.cheaptrick(x, f0, t, RATE); ap = pw.d4c(x, f0, t, RATE)
    v = f0 > 0
    if v.sum() > 5:
        mid = np.exp(np.log(f0[v]).mean()); u = np.linspace(0, 1, len(f0)); f0 = np.where(v, note * (np.maximum(f0, 1) / mid) ** keep * (0.97 + 0.05 * u), 0)
        # a raised voice opens the throat: the formants go up a touch too
        k = 1 + .025 * push; n = sp.shape[1]; at = np.arange(n) / k; sp = np.stack([np.interp(at, np.arange(n), s) for s in sp]).copy(order="C")
    y = pw.synthesize(f0, sp, ap, RATE)
    if edge:   # shouting tilts the spectrum: more from 1.2 kHz up, then it is driven a little
        b, a = butter(1, 1200 / (RATE / 2), "high"); y = y + lfilter(b, a, y) * (10 ** (edge / 20) - 1); y = y / np.abs(y).max(); y = np.tanh(y * (1 + edge * .12)) / np.tanh(1 + edge * .12)
    return y / max(1e-6, np.abs(y).max()) * .9

def render(raw):
    from kokoro_onnx import Kokoro
    k = Kokoro(str(MODELS / "kokoro-v1.0.onnx"), str(MODELS / "voices-v1.0.bin"))
    for slug, table, n in list(lines())[::-1 if "--back" in sys.argv else 1]:   # --back: a second machine works from the other end
        for key, (text, push) in table.items():
            out = raw / f"{slug}.{key}.wav"
            if out.exists(): continue
            say = text.format(n=(n or "").replace("Hook 'Em", "Hookem"))
            x, sr = k.create(say, voice=SHOUT[key][1] if key in SHOUT else VOICE, speed=SLOW.get(key, PUSH[push][0]), lang="en-us"); assert sr == RATE
            loud = np.where(np.abs(x) > 0.012)[0]; x = x[max(0, loud[0] - 480):loud[-1] + 960]
            save(out, chant(x, push))
        print(slug, flush=True)

# a broadcast chain: no lows, held level. The loudspeakers and the grandstand's echo are put on in raceSound.js, per camera.
CHAIN = "highpass=f=190,equalizer=f=320:t=q:w=.8:g=-5,equalizer=f=2900:t=q:w=.7:g=7,lowpass=f=8500,acompressor=threshold=-20dB:ratio=5:attack=3:release=70:makeup=4,alimiter=limit=0.8:level=0"

def pack(raw):
    dst = ROOT / "audio/downs"; dst.mkdir(parents=True, exist_ok=True); index = {}
    for slug, table, n in lines():
        parts, at, cues = [], 0.0, {}
        for key in table:
            src, wet = raw / f"{slug}.{key}.wav", raw / f"{slug}.{key}.air.wav"
            subprocess.run([FFMPEG, "-v", "error", "-y", "-i", str(src), "-af", CHAIN, "-ar", str(RATE), "-ac", "1", str(wet)], check=True)
            x = load(wet); x = x * (.17 / np.sqrt((x ** 2).mean())); x = np.tanh(x * 1.1) / 1.1
            cues[key] = [round(at, 3), round(len(x) / RATE, 3)]; parts += [x, np.zeros(int(GAP * RATE))]; at += len(x) / RATE + GAP
        allw = raw / f"{slug}.all.wav"; save(allw, np.concatenate(parts))
        subprocess.run([FFMPEG, "-v", "error", "-y", "-i", str(allw), "-c:a", "libmp3lame", "-b:a", "40k", str(dst / f"{slug}.mp3")], check=True)
        index[n or "race"] = {"f": slug, **cues}
    js = ROOT / "js/casino/raceVoice.js"; what = "MORE" if "--more" in sys.argv else "CUES"
    new = f"export const {what} = {{\n" + ",\n".join(f" {json.dumps(k)}: {json.dumps(v)}" for k, v in index.items()) + "\n};\n"; old = js.read_text()
    js.write_text(re.sub(rf"export const {what} = \{{\n.*?\n\}};\n", lambda _: new, old, flags=re.S) if f"export const {what} =" in old else old + new)

if __name__ == "__main__":
    raw = Path(sys.argv[1]); raw.mkdir(parents=True, exist_ok=True)
    pack(raw) if "--pack" in sys.argv else render(raw)
