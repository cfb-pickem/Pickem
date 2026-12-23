"""Picky's lines for the Christmas video in his live voice (Higgs v3, voice `picky`, same takes/Whisper/speaker
checks as every live clip: voice_higgs.speak from the live server code). Mac only (MLX).

  /Users/Agent/higgs-voice/venv/bin/python3 -I tts.py <outdir>
  -> outdir/<id>.wav (trimmed, mono, engine rate) + outdir/lines.json [{"id", "who", "text", "file", "sents"}]
"""
from __future__ import annotations

import json
import sys
import time
from pathlib import Path

SRV = "/Users/Agent/cfb-pickem/server"   # the live voice code, imported read-only
sys.path.insert(0, SRV)
import voice  # noqa: E402
import voice_higgs  # noqa: E402
import voice_mix as vm  # noqa: E402

LINES = [  # (id, who, text): Picky unless who says otherwise
    ("L1", "picky", "Ho, ho, ho! Santa Picky, cleared for takeoff!"),
    ("L2", "picky", "Paris, check!"),
    ("L3", "picky", "London, check!"),
    ("L4", "picky", "Cairo, check! Sand in my beard!"),
    ("L5", "picky", "Italy! Last stop, Nonna's house. Top of that hill."),
    ("L6", "picky", "Come on, boys! Pull!"),
    ("L7", "picky", "Uh oh, the reindeer can't climb the hills of Italy."),
    ("L8", "picky", "No problem. Dominick will help me climb the hills!"),
    ("L10", "picky", "Fourth and a mile, all uphill. Somebody give this donkey a scholarship!"),
    ("L10b", "picky", "First down!"),
    ("L11", "picky", "Merry Christmas, everybody! Buon Natale!"),
    ("BRAY", "donkey", "<|emotion:elation|><|style:shouting|>Hee-haw!"),
]


def main(out: Path) -> int:
    out.mkdir(parents=True, exist_ok=True)
    t0 = time.time()
    eng = voice_higgs.Engine(voice.HOMES["higgs"])
    ref = voice.DEFAULT_VOICE["higgs"]
    rate = eng.rate
    log = lambda m: print(m, flush=True)  # noqa: E731
    only = set(sys.argv[sys.argv.index("--only") + 1].split(",")) if "--only" in sys.argv else None  # retakes
    keep = [x for x in LINES if only is None or x[0] in only]
    picky = [(i, t) for i, w, t in keep if w == "picky"]
    pieces = voice_higgs.speak(eng, [(ref, t) for _, t in picky], "", log=log, budget_s=voice_higgs.BUDGET_S * len(picky),
                               takes=4 if only else None)
    bray = voice_higgs.speak(eng, [("male", t) for i, w, t in keep if w == "donkey"], "", log=log, budget_s=60, takes=4)
    log(f"tts done in {time.time() - t0:.0f}s, {len(pieces)} + {len(bray)} pieces")
    import numpy as np
    rows = []
    queue = list(pieces)
    for lid, text in picky:
        need = len(voice.phrases(text) or [text])
        got, n = [], 0
        while n < need and queue:
            p = queue.pop(0)
            got.append(p)
            n += len(p["sents"])
        rows.append((lid, "picky", text, got))
    if bray:
        rows.append(("BRAY", "donkey", "Hee-haw!", bray))
    meta = []
    for lid, who, text, ps in rows:
        audio, sents, t = [], [], 0.0
        for p in ps:
            x = np.asarray(p["audio"], np.float32)
            a, b = vm.trim_bounds(x, rate)
            off = a / rate
            for s0, s1, said in p["sents"]:
                sents.append([round(max(0, t + s0 - off), 3), round(max(0, t + s1 - off), 3), said])
            audio.append(x[a:b])
            t += (b - a) / rate + 0.18
            audio.append(np.zeros(int(.18 * rate), np.float32))
        y = np.concatenate(audio[:-1]) if audio else np.zeros(1, np.float32)
        f = out / f"{lid}.wav"
        vm.write_wav(f, y, rate)
        meta.append({"id": lid, "who": who, "text": text, "file": f.name, "dur": round(len(y) / rate, 3), "sents": sents,
                     "wer": [round(p["wer"], 3) for p in ps], "spk": [p.get("spk") for p in ps]})
    (out / "lines.json").write_text(json.dumps({"rate": rate, "lines": meta}, indent=1))
    log(json.dumps([[m["id"], m["dur"], m["wer"]] for m in meta]))
    return 0


if __name__ == "__main__":
    sys.exit(main(Path(sys.argv[1])))
