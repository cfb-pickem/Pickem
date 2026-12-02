"""FlashRank rerank of the fact pack's top units (PICKY_FACT_RERANK=1, fact_pack.select), 2026-12-02.

The fused BM25 + embedding order (fact_bm25.fused_order) picks the candidates; FlashRank's smallest cross-encoder
(ms-marco-TinyBERT-L-2-v2, ~4 MB ONNX, CPU) reorders the top TOP of them against the question. Measured on the mini:
~1 s to load once, ~25 ms per rerank of 40 units, ~110 MB process peak, so it runs in the sidecar (lazy), no worker.
Any failure (not installed, model missing, bad output) returns None and the fused order stands. Never Ollama.
"""
from __future__ import annotations

import logging
import os
import threading
from pathlib import Path

log = logging.getLogger("picky.fact_rerank")

MODEL = os.environ.get("PICKY_RERANK_MODEL", "ms-marco-TinyBERT-L-2-v2")
CACHE = Path(os.environ.get("PICKY_MODEL_DIR", str(Path.home() / ".cache" / "picky-models"))) / "flashrank"
TOP = int(os.environ.get("PICKY_RERANK_TOP", "40"))
_lock = threading.Lock()
_state: dict = {"ranker": None, "failed": False}


def _ranker():
    with _lock:
        if _state["ranker"] is None and not _state["failed"]:
            try:
                from flashrank import Ranker
                _state["ranker"] = Ranker(model_name=MODEL, cache_dir=str(CACHE))
            except Exception as e:  # noqa: BLE001 - rerank is optional
                log.warning("fact pack: flashrank unavailable, rerank off: %r", e)
                _state["failed"] = True
        return _state["ranker"]


def rerank(order: list[int] | None, texts: list[str], q: str, top: int = TOP) -> list[int] | None:
    """`order` (unit indexes, best first) with its first `top` entries reordered by FlashRank against q; the rest
    keep their place after them. None when there's nothing to rerank or FlashRank failed."""
    if not order or not q or not texts:
        return None
    head = [i for i in order[:top] if 0 <= i < len(texts)]
    r = _ranker()
    if r is None or not head:
        return None
    try:
        from flashrank import RerankRequest
        out = r.rerank(RerankRequest(query=q, passages=[{"id": i, "text": texts[i]} for i in head]))
        new = [int(x["id"]) for x in out]
    except Exception as e:  # noqa: BLE001
        log.warning("fact pack: rerank failed: %r", e)
        return None
    if sorted(new) != sorted(head):
        return None
    return new + [i for i in order if i not in set(head)]
