"""Picky's live brain (12-08, Charlie: "Just go live"): MiniCPM5 on llama-server, or gemma on Ollama as the rollback.

One state file, cfb-pickem-private/brain.json {"brain": "minicpm5" | "gemma"}, written only by
tools/brain/brain_switch.sh (by hand, or by the uptime watchdog's automatic revert). Every module that talks to the
model takes its default URL / model name from here, so scheduled jobs (dossier, game cards, league material, ...)
follow the switch at their next run without a reload. An explicit OLLAMA_URL / PICKEM_CHAT_MODEL env still wins
(evals, A/B arms, the KeepAlive services' plists). No file or a bad file -> gemma, the old default.
"""
from __future__ import annotations

import json
import os
from pathlib import Path

STATE = Path(os.environ.get("PICKY_BRAIN_STATE", "/Users/Agent/cfb-pickem-private/brain.json"))
PROXY_URL = "http://127.0.0.1:18141"   # server/brain_proxy.py (com.pickem.brain-proxy) -> llama-server :18140
GEMMA_URL = "http://127.0.0.1:11434"   # Ollama
MODELS = {"minicpm5": "minicpm5-12b", "gemma": "gemma4:12b-it-qat"}


def current() -> str:
    try:
        b = json.loads(STATE.read_text()).get("brain")
    except (OSError, ValueError, AttributeError):
        return "gemma"
    return b if b in MODELS else "gemma"


def ollama_url() -> str:
    return PROXY_URL if current() == "minicpm5" else GEMMA_URL


def chat_model() -> str:
    return MODELS[current()]
