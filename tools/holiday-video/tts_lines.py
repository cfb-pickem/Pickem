"""Picky's voice for the holiday videos: one Higgs pass per script line, the SAME voice path as every live clip
(voice_higgs.speak: Higgs v3 'picky' voice, Whisper word check + retries, ECAPA same-speaker gate), with each line
continuing the previous line's voice context so it's one performance. Each line is saved on its own so the scene can
place it on its own beat (countdowns, gags), and compose.py mixes it with the music + sfx.

  /Users/Agent/higgs-voice/venv/bin/python3 -I tts_lines.py <script.json> <outdir> [--takes N] [--only id,id]
  script.json: {"lines": [{"id": "n1", "text": "<|emotion:...|>Words."}, ...]}
  -> outdir/<id>.wav (24 kHz mono, trimmed) + outdir/<id>.json {"text", "dur", "sents": [[t0, t1, said], ...],
     "words": [[t0, t1, word], ...], "wer", "spk"}
Runs on the Mac only (MLX). Needs free memory: refuses under MIN_FREE_PCT.
"""
from __future__ import annotations

import inspect
import json
import os
import subprocess
import sys
import time
from pathlib import Path

SRV = os.environ.get("HV_SRV", "/Users/Agent/picky-live/server")
sys.path.insert(0, SRV)
import voice  # noqa: E402
import voice_higgs  # noqa: E402
import voice_mix as vm  # noqa: E402

MIN_FREE_PCT = int(os.environ.get("HV_MIN_FREE_PCT", "25"))


def free_pct() -> int:
    return int(subprocess.run(["sysctl", "-n", "kern.memorystatus_level"], capture_output=True, text=True).stdout or 0)


def chained_speak():
    """voice_higgs.speak, unchanged except its per-call context memories carry over between calls (_INIT_STATE ->
    _LAST_STATE), so line N+1 continues line N's voice (same trick as the weekend preview's tts_long.py)."""
    src = inspect.getsource(voice_higgs.speak)
    a = "    prev: dict = {}  # voice -> context (codes, heard words) of its last accepted take\n"
    b = "    heard_as: dict = {}  # voice -> speaker embeddings of its accepted pieces (sim_to's \"voice so far\")\n"
    c = "    return pieces\n"
    assert a in src and b in src and src.endswith(c), "voice_higgs.speak changed: re-check chained_speak"
    src = src.replace(a, "    prev: dict = dict(_INIT_STATE[0])\n").replace(
        b, "    heard_as: dict = {k: list(v) for k, v in _INIT_STATE[1].items()}\n")
    src = src[: -len(c)] + "    globals()['_LAST_STATE'] = (prev, heard_as)\n" + c
    src = src.replace("def speak(", "def speak_chained(", 1)
    exec(compile(src, voice_higgs.__file__, "exec"), voice_higgs.__dict__)
    return voice_higgs.speak_chained


def main(argv: list[str]) -> int:
    import numpy as np
    import soundfile as sf
    script = json.loads(Path(argv[0]).read_text())["lines"]
    out = Path(argv[1])
    out.mkdir(parents=True, exist_ok=True)
    takes = int(argv[argv.index("--takes") + 1]) if "--takes" in argv else 4
    only = set(argv[argv.index("--only") + 1].split(",")) if "--only" in argv else None
    if free_pct() < MIN_FREE_PCT:
        print(f"free memory {free_pct()}% < {MIN_FREE_PCT}%: not now", flush=True)
        return 3
    log = lambda m: print(m, flush=True)  # noqa: E731
    speak = chained_speak()
    eng = voice_higgs.Engine(voice.HOMES["higgs"])
    ref = voice.DEFAULT_VOICE["higgs"]
    voice_higgs._INIT_STATE = ({}, {})
    for it in script:
        if only and it["id"] not in only:
            continue
        if free_pct() < 6:
            log("free memory under 6%: stopping")
            return 4
        t0 = time.time()
        pieces = speak(eng, [(ref, it["text"])], "holiday", log=log, budget_s=240, takes=takes)
        voice_higgs._INIT_STATE = voice_higgs._LAST_STATE
        rate = eng.rate if hasattr(eng, "rate") else 24000
        cut, sents, off = [], [], 0.0
        for p in pieces:
            a, b = vm.trim_bounds(p["audio"], rate)
            x = np.asarray(p["audio"], np.float32)[a:b]
            for s0, s1, said in p["sents"]:
                sents.append([round(off + max(0.0, s0 - a / rate), 3), round(off + max(0.0, s1 - a / rate), 3), said])
            cut.append(x)
            off += len(x) / rate + 0.12
            cut.append(np.zeros(int(0.12 * rate), np.float32))
        y = np.concatenate(cut[:-1]) if cut else np.zeros(1, np.float32)
        sf.write(out / f"{it['id']}.wav", y, rate)
        meta = {"text": it["text"], "dur": round(len(y) / rate, 3), "sents": sents, "rate": rate,
                "wer": [p.get("wer") for p in pieces], "spk": [p.get("spk") for p in pieces]}
        (out / f"{it['id']}.json").write_text(json.dumps(meta, indent=1))
        log(f"LINE {it['id']} {meta['dur']}s wer={meta['wer']} spk={meta['spk']} in {time.time() - t0:.0f}s")
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
