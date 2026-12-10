"""
Small groundedness checker on tool-path replies (12-09 swarm night, arm C2; flag PICKY_GROUND_CHECK=1, default OFF,
eval-only). Runs after the number rail (number_rail.py, C1) for the claims numbers can't cover.

Every sentence of the reply without a digit and with at least MIN_WORDS words goes to a tiny checker model
(granite3-guardian:2b, Ollama 'groundedness' risk: context = the tool results + the question, assistant = the
sentence; answer "Yes" = not grounded). Flagged sentences get one rewrite turn; sentences still flagged after it are
dropped, except the first one (the answer: the checker is weak, and the numbers already passed the rail). Every call
goes through ollama_gate (low priority). Any checker error = no check (fail open, logged).

Env: PICKY_GROUND_URL (Ollama base URL of the checker, e.g. the Windows PC), PICKY_GROUND_MODEL
(default granite3-guardian:2b), PICKY_GROUND_MAX (sentences checked per reply, default 4).
"""
from __future__ import annotations

import logging
import os
import re

import httpx

import chat
import ollama_gate

log = logging.getLogger("picky.ground_check")
MIN_WORDS = 6
CTX_CHARS = 12000
TIMEOUT_S = 90.0


def on() -> bool:
    return os.environ.get("PICKY_GROUND_CHECK", "0") == "1" and bool(os.environ.get("PICKY_GROUND_URL"))


def candidates(text: str) -> list[int]:
    """Indexes of sentences worth checking: no digit, MIN_WORDS+ words."""
    sents = chat._sentences(text)
    return [i for i, s in enumerate(sents) if not re.search(r"\d", s) and len(s.split()) >= MIN_WORDS]


async def _ask(context: str, sentence: str) -> bool | None:
    """True = grounded, False = not grounded, None = checker unavailable."""
    url = os.environ["PICKY_GROUND_URL"].rstrip("/")
    body = {"model": os.environ.get("PICKY_GROUND_MODEL", "granite3-guardian:2b"), "stream": False,
            "keep_alive": "30m", "options": {"temperature": 0, "num_ctx": 8192, "num_predict": 3},
            "messages": [{"role": "system", "content": "groundedness"},
                         {"role": "context", "content": context[-CTX_CHARS:]},
                         {"role": "assistant", "content": sentence}]}

    async def make():
        async with httpx.AsyncClient(timeout=TIMEOUT_S) as c:
            r = await c.post(f"{url}/api/chat", json=body)
            r.raise_for_status()
            return r.json()
    try:
        res = await ollama_gate.call(make)
    except Exception as e:  # noqa: BLE001  fail open
        log.warning("ground check unavailable (%r)", e)
        return None
    ans = ((res.get("message") or {}).get("content") or "").strip().lower()
    if ans.startswith("yes"):
        return False
    if ans.startswith("no"):
        return True
    log.info("ground check: unclear answer %r", ans[:20])
    return None


async def flagged(text: str, context: str) -> list[int]:
    """Indexes of sentences the checker calls ungrounded."""
    sents = chat._sentences(text)
    out = []
    for i in candidates(text)[: int(os.environ.get("PICKY_GROUND_MAX", "4"))]:
        if await _ask(context, sents[i]) is False:
            out.append(i)
    return out


async def apply(text: str, context: str, repair) -> str:
    """The reply after the checker: one rewrite (`repair(bad_sentences) -> str | None`) when something is flagged,
    then non-first sentences still flagged are dropped."""
    bad = await flagged(text, context)
    if not bad:
        return text
    sents = chat._sentences(text)
    log.info("ground check flagged %r -> one rewrite", [sents[i][:100] for i in bad])
    fixed = await repair([sents[i] for i in bad])
    if fixed:
        bad2 = await flagged(fixed, context)
        if not bad2:
            return fixed
        if len(bad2) < len(bad) or (len(bad2) == len(bad) and 0 not in bad2):
            text, bad, sents = fixed, bad2, chat._sentences(fixed)
    keep = [s for i, s in enumerate(sents) if i not in bad or i == 0]
    for i in bad:
        if i:
            log.info("ground check dropped: %r", sents[i][:120])
    return " ".join(keep)
