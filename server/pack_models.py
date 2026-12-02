"""
The fact pack's two small CPU models, run in a short-lived worker process (router-slim B + C, 2026-12-01).

  embed   fastembed (github.com/qdrant/fastembed) BAAI/bge-small-en-v1.5, ONNX Runtime: similarity of each facts
          bundle line to the question. Line vectors are cached on disk by line hash, so a question embeds only
          itself plus lines the warm-up hasn't reached.
  check   LettuceDetect (github.com/KRLabsOrg/LettuceDetect) KRLabsOrg/lettucedect-base-modernbert-en-v1 (150M),
          torch CPU: the spans of a draft its fact pack doesn't support. On 12-01 probes it caught a made-up
          "Georgia beat Texas 31-3" and a wrong "Houston covered" that the 68M tinylettuce model passed (~10-30 s,
          ~1.1 GB peak for those seconds, vs ~7 s / ~0.8 GB).

Why a worker and not the sidecar: the 16 GB mini has gemma wired at ~10 GB and no headroom (audit 12-01: swap 2.6 of
3 GB). Resident in the sidecar the two models would cost ~1.3 GB for good (torch ~200 MB, LettuceDetect ~0.6-0.9 GB
during a check, fastembed ~330 MB). As a worker they cost it only for the seconds a job runs (embed ~1 s / ~240 MB,
check ~10-30 s / ~1.1 GB peak), then the memory is returned. One worker at a time (pack_check holds a lock), 2 CPU
threads, never Ollama.

    python -I pack_models.py embed   < {"query": str, "texts": [str], "budget": secs|null}   -> {"sims": [float]}
    python -I pack_models.py warm    < {"texts": [str]}                                      -> {"embedded": n}
    python -I pack_models.py check   < {"passages": [str], "question": str, "answer": str}   -> {"spans": [...]}
    python -I pack_models.py prefetch                                                      (release: fetch both)

Chunking: a pack longer than LettuceDetect's 4096-token window is split by its own passage grouping; a token counts
as unsupported only when EVERY chunk calls it unsupported (LettuceDetect's own multi-chunk rule takes the max,
which flags any fact that sits in a different chunk than the one being scored).
"""
from __future__ import annotations

import hashlib
import json
import os
import sys
import time
from pathlib import Path

MODEL_DIR = Path(os.environ.get("PICKY_MODEL_DIR", str(Path.home() / ".cache" / "picky-models")))
EMBED_MODEL = os.environ.get("PICKY_EMBED_MODEL", "BAAI/bge-small-en-v1.5")
CHECK_MODEL = os.environ.get("PICKY_LETTUCE_MODEL", "KRLabsOrg/lettucedect-base-modernbert-en-v1")
STORE = MODEL_DIR / "fact_vectors.npz"
THREADS = int(os.environ.get("PICKY_MODEL_THREADS", "2"))
BATCH = 8          # small batches keep the ONNX arena small (batch 64 peaked ~600 MB RSS, batch 8 ~290 MB)
MAX_CHARS = 600    # a long unit (a game card) is embedded by its first MAX_CHARS characters
KEEP = 4000        # vectors kept on disk; the oldest bundles' lines drop off first


def key(text: str) -> str:
    return hashlib.sha1(text.encode("utf-8", "ignore")).hexdigest()[:16]


# ------------------------------------------------------------------------------------------------------------
# embed
# ------------------------------------------------------------------------------------------------------------

def _store():
    import numpy as np
    try:
        with np.load(STORE) as z:
            return {str(k): v for k, v in zip(z["keys"], z["vecs"])}
    except Exception:  # noqa: BLE001 - missing or bad cache: rebuilt
        return {}


def _save(vecs: dict) -> None:
    import numpy as np
    keys = list(vecs)[-KEEP:]
    MODEL_DIR.mkdir(parents=True, exist_ok=True)
    tmp = STORE.with_name(f"fact_vectors.{os.getpid()}.tmp.npz")
    np.savez(tmp, keys=np.array(keys), vecs=np.stack([vecs[k] for k in keys]))
    os.replace(tmp, STORE)


def _unit(v):
    import numpy as np
    v = np.asarray(v, dtype=np.float32)
    n = float(np.linalg.norm(v))
    return v / n if n else v


def embed(texts: list[str], query: str | None = None, budget: float | None = None) -> dict:
    from fastembed import TextEmbedding
    m = TextEmbedding(EMBED_MODEL, cache_dir=str(MODEL_DIR / "fastembed"), threads=THREADS)
    vecs = _store()
    todo, seen = [], set()
    for t in texts:
        k = key(t)
        if k not in vecs and k not in seen:
            todo.append((k, t[:MAX_CHARS]))
            seen.add(k)
    t0, done = time.time(), 0
    for i in range(0, len(todo), BATCH):
        if budget is not None and time.time() - t0 > budget:
            break
        chunk = todo[i:i + BATCH]
        for (k, _), v in zip(chunk, m.embed([t for _, t in chunk], batch_size=BATCH)):
            vecs[k] = _unit(v)
        done += len(chunk)
    if done:  # this bundle's lines go last, so KEEP drops older bundles' lines first
        cur = [k for k in dict.fromkeys(key(t) for t in texts) if k in vecs]
        _save({k: v for k, v in vecs.items() if k not in set(cur)} | {k: vecs[k] for k in cur})
    out = {"embedded": done, "missing": len(todo) - done, "secs": round(time.time() - t0, 2)}
    if query is not None:
        qv = _unit(next(iter(m.query_embed([query]))))
        out["sims"] = [float(qv @ vecs[key(t)]) if key(t) in vecs else 0.0 for t in texts]
    return out


# ------------------------------------------------------------------------------------------------------------
# check
# ------------------------------------------------------------------------------------------------------------

def check(passages: list[str], question: str, answer: str) -> dict:
    import torch
    torch.set_num_threads(THREADS)
    os.environ.setdefault("HF_HOME", str(MODEL_DIR / "hf"))
    from lettucedetect.detectors.prompt_utils import PromptUtils
    from lettucedetect.models.inference import HallucinationDetector
    t0 = time.time()
    det = HallucinationDetector(method="transformer", model_path=CHECK_MODEL).detector
    groups = det._group_passages_into_chunks(passages, question, answer)
    per = [det._predict_single(PromptUtils.format_context(g, question, det.lang), answer, "tokens") for g in groups]
    probs = [min(r[i]["prob"] for r in per if i < len(r)) for i in range(len(per[0]))]
    toks = [{"token": per[0][i]["token"], "pred": int(p >= 0.5), "prob": p} for i, p in enumerate(probs)]
    prompt0 = PromptUtils.format_context(groups[0], question, det.lang)
    spans = det._build_spans_from_tokens(toks, prompt0, answer)
    return {"spans": spans, "chunks": len(groups), "secs": round(time.time() - t0, 2)}


def main(argv: list[str]) -> int:
    job = argv[1] if len(argv) > 1 else ""
    req = json.loads(sys.stdin.read() or "{}")
    if job == "embed":
        out = embed(req.get("texts") or [], query=req.get("query") or "", budget=req.get("budget"))
    elif job == "warm":
        out = embed(req.get("texts") or [])
    elif job == "prefetch":  # release.sh: download both models once, so no member's question waits on it
        out = {**embed(["warm-up"]), **check(["Ackbar is 33-23."], "record?", "Ackbar is 33-23.")}
    elif job == "check":
        out = check(req.get("passages") or [""], req.get("question") or "", req.get("answer") or "")
    else:
        print(__doc__, file=sys.stderr)
        return 2
    sys.stdout.write(json.dumps(out))
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv))
