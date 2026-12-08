"""
brain_proxy (12-08, MiniCPM5 live on the Mac): thinking always off, raw <function> markup parsed into tool_calls when
tools were offered, one plain-text retry when not, JSON-format calls left alone. Pure functions only (no server).

Run:  ./.venv/bin/python3 -I test_brain_proxy.py
"""
from __future__ import annotations

import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import brain_proxy as B  # noqa: E402

RAW = '<function name="get_standings"><param name="topic">season</param></function>'
TOOLS = [{"type": "function", "function": {"name": "get_standings", "parameters": {"type": "object"}}}]


def out(content, calls=None):
    m = {"role": "assistant", "content": content}
    if calls:
        m["tool_calls"] = calls
    return {"message": m}


def test_thinking_always_off():
    for think in (True, False, "high", None):
        body = B.to_upstream({"model": "minicpm5", "messages": [{"role": "user", "content": "hi"}], "think": think})
        assert body["chat_template_kwargs"] == {"enable_thinking": False}, think


def test_markup_with_tools_is_parsed():
    o = out(RAW)
    assert B.fix_markup(o, {"tools": TOOLS}) == "parsed"
    assert o["message"]["content"] == ""
    assert o["message"]["tool_calls"] == [{"function": {"name": "get_standings", "arguments": {"topic": "season"}}}]


def test_markup_without_tools_retries_once():
    body = {"messages": [{"role": "user", "content": "who leads?"}]}
    assert B.fix_markup(out(RAW), body) == "retry"
    rb = B.retry_body(body)
    assert rb["messages"][-1] == {"role": "user", "content": B.NUDGE} and len(body["messages"]) == 1
    assert B.fix_markup(out("Chuck P leads."), body) == ""


def test_clean_json_and_real_calls_untouched():
    assert B.fix_markup(out(RAW), {"response_format": {"type": "json_object"}}) == "kept"
    real = out("", [{"function": {"name": "get_standings", "arguments": {}}}])
    assert B.fix_markup(real, {"tools": TOOLS}) == ""
    assert B.fix_markup(out("The function of a bye week is rest."), {"tools": TOOLS}) == ""


if __name__ == "__main__":
    n = 0
    for k, fn in list(globals().items()):
        if k.startswith("test_") and callable(fn):
            fn()
            n += 1
            print("ok", k)
    print(f"{n} tests ok")
