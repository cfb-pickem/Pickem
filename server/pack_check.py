"""
The sidecar side of pack_models.py (router-slim B + C, 2026-12-01): runs the worker process, one at a time.

  similarities()  B, PICKY_FACT_EMBED=1: fastembed similarity of each facts-bundle line to the question
  warm()          B: embed a rebuilt bundle's lines in the background (group_chat, after each rebuild)
  flagged()       C, PICKY_FACT_CHECK=1: LettuceDetect claim spans in a draft its fact pack doesn't support

Both flags default off until a release turns them on. Any failure (not installed, timeout, bad output) returns None
and fact_pack carries on without that step.
"""
from __future__ import annotations

import asyncio
import json
import logging
import os
import re
import sys
import time
from pathlib import Path

log = logging.getLogger("picky.pack_check")

EMBED_ON = os.environ.get("PICKY_FACT_EMBED", "0") == "1"
CHECK_ON = os.environ.get("PICKY_FACT_CHECK", "0") == "1"
WORKER = str(Path(__file__).resolve().parent / "pack_models.py")
EMBED_TIMEOUT = 25.0     # load (~2 s) + the question + lines the warm-up hasn't reached (capped at EMBED_BUDGET)
EMBED_BUDGET = 6.0
CHECK_TIMEOUT = 75.0     # torch import + model load (~4 s) + ~7k chars of evidence (10-30 s measured 12-01)
WARM_TIMEOUT = 300.0
MIN_CONF = float(os.environ.get("PICKY_FACT_CHECK_CONF", "0.6"))

_lock: asyncio.Lock | None = None
_warming = [False]


def _get_lock() -> asyncio.Lock:
    global _lock
    if _lock is None:
        _lock = asyncio.Lock()
    return _lock


async def _run(job: str, payload: dict, timeout: float) -> dict | None:
    t0 = time.time()
    async with _get_lock():
        try:  # an exam / side sidecar: the worker's CPU and RAM wait for any member text in flight (live first)
            import live_flag
            await live_flag.wait_clear()
        except Exception:  # noqa: BLE001
            pass
        proc = await asyncio.create_subprocess_exec(
            sys.executable, "-I", WORKER, job, stdin=asyncio.subprocess.PIPE, stdout=asyncio.subprocess.PIPE,
            stderr=asyncio.subprocess.PIPE, env={**os.environ, "TOKENIZERS_PARALLELISM": "false"})
        try:
            out, err = await asyncio.wait_for(proc.communicate(json.dumps(payload).encode()), timeout)
        except asyncio.TimeoutError:
            proc.kill()
            await proc.wait()
            log.warning("pack worker %s: timed out after %.0fs", job, time.time() - t0)
            return None
        except asyncio.CancelledError:
            proc.kill()
            raise
    if proc.returncode:
        log.warning("pack worker %s failed rc=%s: %s", job, proc.returncode, err.decode(errors="replace")[-400:])
        return None
    try:
        res = json.loads(out.decode() or "{}")
    except ValueError:
        log.warning("pack worker %s: bad output %r", job, out[:200])
        return None
    log.info("pack worker %s: %.1fs wall (%s)", job, time.time() - t0,
             {k: v for k, v in res.items() if k not in ("sims", "spans")})
    return res


async def similarities(query: str, texts: list[str]) -> list[float] | None:
    if not EMBED_ON or not (query or "").strip() or not texts:
        return None
    res = await _run("embed", {"query": query, "texts": texts, "budget": EMBED_BUDGET}, EMBED_TIMEOUT)
    sims = (res or {}).get("sims")
    return sims if isinstance(sims, list) and len(sims) == len(texts) else None


def warm(texts: list[str]) -> None:
    """Embed a rebuilt bundle's lines in the background (skipped while one warm-up is already running)."""
    if not EMBED_ON or _warming[0] or not texts:
        return
    _warming[0] = True

    async def go():
        try:
            await _run("warm", {"texts": texts}, WARM_TIMEOUT)
        finally:
            _warming[0] = False
    try:
        asyncio.get_running_loop().create_task(go())
    except RuntimeError:
        _warming[0] = False


_NUMERIC = re.compile(r"\d")


def is_claim(text: str, names: list[str]) -> bool:
    """A span worth acting on: it carries a number or a known member / FBS team name. LettuceDetect was trained on
    prose QA, not trash talk: jokes and opinions aren't in the facts by design and are left alone."""
    if _NUMERIC.search(text or ""):
        return True
    low = (text or "").lower()
    if any(re.search(rf"(?<![\w']){re.escape(n.lower())}(?![\w'])", low) for n in names if n and len(n) >= 3):
        return True
    try:
        import factstore
        return bool(factstore.teams_in(text))
    except Exception:  # noqa: BLE001
        return False


async def flagged(passages: list[str], question: str, answer: str, names: list[str]) -> list[dict] | None:
    """Claim spans to act on (confidence >= MIN_CONF, a number or a name); None when the check is off or failed."""
    if not CHECK_ON or not (answer or "").strip():
        return None
    res = await _run("check", {"passages": passages, "question": question, "answer": answer}, CHECK_TIMEOUT)
    if res is None or not isinstance(res.get("spans"), list):
        return None
    raw = res["spans"]
    keep = [s for s in raw if s.get("confidence", 0) >= MIN_CONF and is_claim(s.get("text", ""), names)]
    if raw:
        log.info("fact check spans: %s", [(s.get("text", "")[:60], round(s.get("confidence", 0), 2), s in keep)
                                          for s in raw])
    return keep
