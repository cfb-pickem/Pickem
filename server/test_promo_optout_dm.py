"""
"stop" / "unsubscribe" to Picky (Charlie, 2026-12-28: "unsubscribe and stop should work"): a DM that is only that word
stops the casino offers, also in a batch with other texts. In a group chat, or inside a sentence, it never does.
No model, no network, a made-up player; never the live state.
Run:  ./.venv/bin/python3 -I test_promo_optout_dm.py
"""
from __future__ import annotations

import asyncio
import os
import sys
import tempfile
from pathlib import Path
from unittest.mock import patch

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
os.environ["PICKY_PRIVATE_DIR"] = tempfile.mkdtemp(prefix="optout-test-")
import casino_promos as cp  # noqa: E402
import group_chat as gc  # noqa: E402

TEAM = "Team 1"


async def _nothing(*a, **k):
    return None


async def _model(handle, text, *a, **k):
    return {"reply": "model: " + text, "image": None, "mode": "dm", "lane": "banter"}


def run(texts, dm=True):
    """-> (reply dict, who is opted out)"""
    cp._write(cp.OPTOUT_FILE, {"teams": []})
    with patch.object(cp, "rpc", lambda *a, **k: True), patch.object(gc, "bowl_quiz_dm", _nothing), \
            patch.object(gc.casino, "load_crown", _nothing), patch.object(gc, "save_turn", _nothing), \
            patch.object(gc, "picky_claude_raw", lambda: False), patch.object(gc, "_answer", _model), \
            patch.object(gc, "extra_group", lambda c: None), \
            patch.object(gc.group_outbox, "member_handles", lambda: {gc.norm_handle("+15550100001"): TEAM}):
        out = asyncio.run(gc.answer("+15550100001", texts[0], "chat", dm=dm) if len(texts) == 1
                          else gc.answer_clump("+15550100001", texts, "chat", False))
    return out, cp.optouts()


def test_the_word_alone_in_a_dm():
    for q in ("stop", "Stop.", "STOP!", "please stop", "unsubscribe", "Unsubscribe", "Picky, stop"):
        out, off = run([q])
        assert out["lane"] == "casino_promos" and "no more casino offers" in out["reply"] and off == {TEAM}, (q, out)


def test_never_in_a_group():
    for q in ("@Picky stop", "@Picky unsubscribe", "@Picky stop promos"):
        out, off = run([q], dm=False)
        assert out["reply"].startswith("model:") and not off, (q, out)


def test_never_inside_a_sentence():
    for q in ("stop roasting me", "don't stop", "stop it", "how do I unsubscribe from ESPN"):
        out, off = run([q])
        assert out["reply"].startswith("model:") and not off, (q, out)


def test_in_a_batch_of_texts():
    for texts in (["stop", "what's my record?"], ["who do I have saturday?", "unsubscribe"], ["stop", "STOP", "unsubscribe"]):
        out, off = run(texts)
        assert "no more casino offers" in out["reply"] and off == {TEAM}, (texts, out)
    assert not run(["stop roasting me", "what's my record?"])[1]


if __name__ == "__main__":
    n = 0
    for k, fn in list(globals().items()):
        if k.startswith("test_") and callable(fn):
            fn()
            print("ok", k)
            n += 1
    print(n, "tests ok")
