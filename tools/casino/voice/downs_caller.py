"""The Picky Downs track announcer: renders his calls with Kokoro (Apache 2.0, runs on this Mac, a stock voice, nobody's
real one) and packs one small mp3 per horse plus one for the calls every race uses.

  /Users/Agent/kokoro-voice/venv/bin/python tools/casino/voice/downs_caller.py <raw dir>     # wavs, resumable
  /Users/Agent/kokoro-voice/venv/bin/python tools/casino/voice/downs_caller.py <raw dir> --pack   # audio/downs/*.mp3 + js/casino/raceVoice.js

The horse names come from racingLogic.js: a new name needs both steps again (downs.test.mjs says so)."""
import json, re, subprocess, sys, wave
from pathlib import Path
import numpy as np

ROOT = Path(__file__).resolve().parents[3]
FFMPEG = "/Users/Agent/picky-video/bin/ffmpeg"
VOICE, RATE, GAP = "am_fenrir", 24000, 0.22
HORSE = {"front": ("It's {n} in front.", 1.12), "lead": ("And {n} takes the lead!", 1.18), "move": ("Here comes {n}!", 1.16),
         "win": ("And {n} wins it!", 1.08), "photo": ("It's {n}!", 1.05)}
RACE = {"track": ("The horses are on the track.", 1.05), "flag": ("The flag is up.", 1.0),
        "off": ("And they're off!", 1.05), "turn": ("Into the far turn!", 1.12), "whips": ("Around the turn, and the whips are coming out!", 1.18),
        "stretch": ("Down the stretch they come!", 1.05), "battle": ("It's a battle to the wire!", 1.2), "camera": ("Photo finish! Too close to call!", 1.12)}

def names():
    src = (ROOT / "js/casino/racingLogic.js").read_text()
    body = src[src.index("export const NAMES = ["):]; body = body[:body.index("];")]
    return [a or b for a, b in re.findall(r"\"([^\"]+)\"|'([^']+)'", body)]

def lines():
    yield "race", RACE, None
    for n in names():
        yield re.sub(r"[^a-z]+", "-", n.lower()).strip("-"), HORSE, n

def render(raw):
    from kokoro_onnx import Kokoro
    k = Kokoro("/Users/Agent/kokoro-voice/models/kokoro-v1.0.onnx", "/Users/Agent/kokoro-voice/models/voices-v1.0.bin")
    for slug, table, n in lines():
        for key, (text, speed) in table.items():
            out = raw / f"{slug}.{key}.wav"
            if out.exists(): continue
            say = text.format(n=(n or "").replace("Hook 'Em", "Hookem"))
            x, sr = k.create(say, voice=VOICE, speed=speed, lang="en-us"); assert sr == RATE
            loud = np.where(np.abs(x) > 0.012)[0]; x = x[max(0, loud[0] - 2400):loud[-1] + 2400]
            with wave.open(str(out), "wb") as w:
                w.setnchannels(1); w.setsampwidth(2); w.setframerate(sr); w.writeframes((np.clip(x, -1, 1) * 32767).astype("<i2").tobytes())
        print(slug, flush=True)

# the track's loudspeakers: no lows, a hard limiter, and the slap of the grandstand coming back
PA = "highpass=f=260,lowpass=f=5200,acompressor=threshold=-20dB:ratio=5:attack=4:release=90:makeup=4,aecho=0.9:0.55:95|190:0.22|0.10,loudnorm=I=-15:TP=-1.5:LRA=5"

def pack(raw):
    dst = ROOT / "audio/downs"; dst.mkdir(parents=True, exist_ok=True); index = {}
    for slug, table, n in lines():
        parts, at, cues = [], 0.0, {}
        for key in table:
            src, wet = raw / f"{slug}.{key}.wav", raw / f"{slug}.{key}.pa.wav"
            subprocess.run([FFMPEG, "-v", "error", "-y", "-i", str(src), "-af", f"apad=pad_dur=0.3,{PA}", "-ar", str(RATE), "-ac", "1", str(wet)], check=True)
            with wave.open(str(wet)) as w: x = np.frombuffer(w.readframes(w.getnframes()), "<i2")
            cues[key] = [round(at, 3), round(len(x) / RATE, 3)]; parts += [x, np.zeros(int(GAP * RATE), "<i2")]; at += len(x) / RATE + GAP
        allw = raw / f"{slug}.all.wav"
        with wave.open(str(allw), "wb") as w: w.setnchannels(1); w.setsampwidth(2); w.setframerate(RATE); w.writeframes(np.concatenate(parts).tobytes())
        subprocess.run([FFMPEG, "-v", "error", "-y", "-i", str(allw), "-c:a", "libmp3lame", "-b:a", "40k", str(dst / f"{slug}.mp3")], check=True)
        index[n or "race"] = {"f": slug, **cues}
    (ROOT / "js/casino/raceVoice.js").write_text("// made by tools/casino/voice/downs_caller.py: which file, and where each line starts and how long it runs (seconds)\nexport const CUES = " + json.dumps(index, indent=1).replace("\n   ", " ").replace("\n  ]", " ]") + ";\n")

if __name__ == "__main__":
    raw = Path(sys.argv[1]); raw.mkdir(parents=True, exist_ok=True)
    pack(raw) if "--pack" in sys.argv else render(raw)
