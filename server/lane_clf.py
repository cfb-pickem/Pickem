"""The router's second chance (model2vec lane classifier, 2026-12-01).

When no rule in router.classify matches ('no rule' -> full), a static-embedding classifier trained on the lane
table (eval/lane_clf_train.py) may send the ask to a fact lane. Only at or above the calibrated threshold, only to
the fact lanes listed in calibration.json, and never over a rule hit. A fact lane that can't answer still falls
back to the full brain (picky_brain 'fact miss').

  PICKY_LANE_CLF=0       off (default on)
  PICKY_LANE_CLF_DIR     the trained model (default <private>/models/lane_clf; it was trained on member asks, so
                         it never goes in git)
  PICKY_LANE_CLF_LOG     one jsonl row per reroute: question hash, lane, prob (picky-night reviews them)

Fail-safe: no model, no calibration, an import or predict error -> None (the ask stays on the full brain).
Runtime needs only model2vec (numpy head), no torch.
"""

from __future__ import annotations

import hashlib
import json
import logging
import os
import threading
import time
from pathlib import Path

log = logging.getLogger("lane_clf")

PRIVATE = Path(os.environ.get("PICKY_PRIVATE_DIR", "/Users/Agent/cfb-pickem-private"))
MODEL_DIR = Path(os.environ.get("PICKY_LANE_CLF_DIR", PRIVATE / "models" / "lane_clf"))
LOG = Path(os.environ.get("PICKY_LANE_CLF_LOG", PRIVATE / "lane_clf_reroutes.jsonl"))

_lock = threading.Lock()
_state: dict = {}  # "pipe", "threshold", "lanes" once loaded; "failed" after a load error (never retried)


def enabled() -> bool:
    return os.environ.get("PICKY_LANE_CLF", "1") != "0"


def _load() -> dict | None:
    with _lock:
        if not _state:
            try:
                cal = json.loads((MODEL_DIR / "calibration.json").read_text())
                from model2vec.inference import StaticModelPipeline
                _state.update(pipe=StaticModelPipeline.from_pretrained(str(MODEL_DIR)),
                              threshold=float(cal["threshold"]), lanes=set(cal["lanes"]))
            except Exception as e:  # noqa: BLE001  no model = no second chance, never an error
                log.warning("lane classifier off: %r", e)
                _state["failed"] = True
        return None if _state.get("failed") else _state


def predict(q: str) -> tuple[str, float]:
    """(top label, its probability). Raises when the model isn't there."""
    st = _load()
    if st is None:
        raise RuntimeError("lane classifier not loaded")
    row = st["pipe"].predict_proba([q])[0]
    i = int(row.argmax())
    return str(st["pipe"].classes_[i]), float(row[i])


def reroute(q: str) -> tuple[str, float] | None:
    """(fact kind, prob) when the classifier is sure enough of a fact lane for a fall-through ask, else None."""
    if not enabled() or not (q or "").strip():
        return None
    try:
        st = _load()
        if st is None:
            return None
        label, p = predict(q)
        lane, _, kind = label.partition(":")
        if lane != "fact" or kind not in st["lanes"] or p < st["threshold"]:
            return None
    except Exception as e:  # noqa: BLE001
        log.warning("lane classifier predict failed: %r", e)
        return None
    try:
        with LOG.open("a") as f:
            f.write(json.dumps({"ts": int(time.time()), "q_hash": hashlib.sha256(q.encode()).hexdigest()[:16],
                                "lane": f"fact:{kind}", "p": round(p, 3)}) + "\n")
    except OSError as e:
        log.warning("lane classifier log failed: %r", e)
    return kind, p
