"""
brain.py (12-08): the live brain switch file decides the default model URL / name; env still wins; no file -> gemma.

Run:  ./.venv/bin/python3 -I test_brain.py
"""
from __future__ import annotations

import json
import sys
import tempfile
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import brain  # noqa: E402


def test_switch_file():
    old = brain.STATE
    with tempfile.TemporaryDirectory() as d:
        brain.STATE = Path(d) / "brain.json"
        try:
            assert brain.current() == "gemma" and brain.ollama_url() == brain.GEMMA_URL
            assert brain.chat_model() == "gemma4:12b-it-qat"
            brain.STATE.write_text(json.dumps({"brain": "minicpm5"}))
            assert brain.current() == "minicpm5" and brain.ollama_url() == brain.PROXY_URL
            assert brain.chat_model() == "minicpm5-12b"
            for bad in ("{", '{"brain": "qwen"}', "[]"):
                brain.STATE.write_text(bad)
                assert brain.current() == "gemma", bad
        finally:
            brain.STATE = old


def test_strict_numbers_rail_holds_for_minicpm5():
    """the sender-record rail (tool_brain.strict_numbers) is on for the MiniCPM5 chat model name brain.py hands out"""
    assert not brain.MODELS["minicpm5"].lower().startswith("gemma")


if __name__ == "__main__":
    n = 0
    for k, fn in list(globals().items()):
        if k.startswith("test_") and callable(fn):
            fn()
            n += 1
            print("ok", k)
    print(f"{n} tests ok")
