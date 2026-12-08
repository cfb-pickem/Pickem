"""Raw tool-call markup guard (12-08, MiniCPM5 brain).

MiniCPM5 writes tool calls as XML: <function name="search_facts"><param name="query">...</param></function>.
llama-server turns that into tool_calls only when the request offered tools; on a no-tools turn (tool_brain's last
"answer now" round, a repair call, the classic path) it comes back as plain reply text. On the Mac eval (12-08,
b13056) 6 of 29 tool-path replies were that markup, sent as Picky's text. Rule: markup is never sent.
  has_raw(t)  any <function ...>, <param ...>, </function>, </param>, <tool_call> tag
  parse(t)    the calls in it, Ollama-shaped [{"function": {"name", "arguments": {..}}}] (tool_brain runs them)
  scrub(t)    t minus every call block and stray tag; "" when nothing human is left
"""
from __future__ import annotations

import re

TAG = re.compile(r"</?\s*(?:function|param|parameter|tool_call)\b[^>]*>", re.I)
_CALL = re.compile(r"<function\s+name\s*=\s*[\"']?([\w.-]+)[\"']?\s*>(.*?)(?:</function>|$)", re.I | re.S)
_PARAM = re.compile(r"<param(?:eter)?\s+name\s*=\s*[\"']?([\w.-]+)[\"']?\s*>(.*?)(?:</param(?:eter)?>|(?=<param)|$)",
                    re.I | re.S)
_BLOCK = re.compile(r"<function\b.*?(?:</function>|$)|<tool_call>.*?(?:</tool_call>|$)", re.I | re.S)


def has_raw(text) -> bool:
    return isinstance(text, str) and bool(TAG.search(text))


def parse(text) -> list[dict]:
    if not isinstance(text, str):
        return []
    calls = []
    for name, inner in _CALL.findall(text):
        args = {k: v.strip() for k, v in _PARAM.findall(inner)}
        calls.append({"function": {"name": name, "arguments": args}})
    return calls


def scrub(text):
    """Non-strings pass through. A reply that was only markup comes back "" (callers treat that as no reply)."""
    if not has_raw(text):
        return text
    t = TAG.sub(" ", _BLOCK.sub(" ", text))
    t = re.sub(r"[ \t]{2,}", " ", t)
    t = re.sub(r"\n\s*\n+", "\n", t).strip()
    return t if re.search(r"[A-Za-z]{2}", t) else ""
