"""Picky's brain proxy (LIVE since 12-08: MiniCPM5 on the Mac). Speaks Ollama to Picky, llama-server to the model.
Since 2026-12-13 com.pickem.brain-proxy runs the Go port, tools/brain/brainproxy (same behavior byte for byte, see its
README). This file is kept for rollback (/Users/Agent/picky-brain-proxy/rollback.sh): change both together.

LaunchAgent com.pickem.brain-proxy (KeepAlive) on 127.0.0.1:18141 -> llama-server com.pickem.minicpm5 on :18140
(llama.cpp b13023 Metal, MiniCPM5-15B-A2.5B IQ4_XS). With brain = minicpm5 every Picky model call points here:
OLLAMA_URL + PICKY_TOOLS_OLLAMA in the com.pickem.* plists (tools/brain/brain_switch.sh sets / clears them).

Same mapping as the eval proxy that won on the PC (eval/brain_ab/ollama_openai_proxy.py, imported unchanged, and
eval/brain_ab/ollama_full_proxy.py's extra endpoints), plus the live rules:
  - thinking is always off (chat_template_kwargs enable_thinking=false), whatever the caller sends
  - raw tool-call markup (MiniCPM5 writes calls as <function name=..><param ..> text; llama-server only parses it
    when the request offered tools): tools on offer -> parsed into tool_calls; no tools and no JSON format -> one
    retry with a plain-text nudge; still markup -> passed back as is (Picky's send guards never send it:
    humanize.reply / tool_brain -> classic). Pure part: fix_markup() (test_brain_proxy.py)
  - /api/tags and /health answer 503 when llama-server is down, so maintenance.py serves canned lines (never a
    stack trace, never silence) until the watchdog restarts it or flips Picky back to gemma
  - /api/generate (gemma prime / keep_alive unload) is a no-op: llama-server caches prefixes itself
Every call -> logs/brain-proxy.jsonl (timings, tokens, markup action; no message text).

  brain_proxy.py [port] [upstream]     defaults 18141 http://127.0.0.1:18140
"""
from __future__ import annotations

import json
import os
import sys
import time
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
sys.path.insert(0, str(HERE / "eval" / "brain_ab"))
import ollama_openai_proxy as P  # noqa: E402
import rawcall  # noqa: E402

NUDGE = "Write your reply in plain text only. No function calls, no tool calls, no markup."
MODEL_NAME = os.environ.get("PICKY_BRAIN_NAME", "minicpm5")
LOG = Path(os.environ.get("PICKY_BRAIN_PROXY_LOG", str(HERE / "logs" / "brain-proxy.jsonl")))


def to_upstream(req: dict) -> dict:
    body = P.to_openai(req)
    body["chat_template_kwargs"] = {"enable_thinking": False}
    return body


def fix_markup(out: dict, body: dict) -> str:
    """Mutates `out` (Ollama-shaped reply). Returns the action: "" (clean), "parsed" (markup -> tool_calls),
    "retry" (no tools on offer: caller retries once with NUDGE), "kept" (JSON-format call: left alone)."""
    msg = out.get("message") or {}
    text = msg.get("content") or ""
    if msg.get("tool_calls") or not rawcall.has_raw(text):
        return ""
    if body.get("tools"):
        calls = rawcall.parse(text)
        if calls:
            msg["tool_calls"], msg["content"] = calls, ""
            return "parsed"
    if body.get("response_format"):
        return "kept"
    return "retry"


def retry_body(body: dict) -> dict:
    return {**body, "messages": body["messages"] + [{"role": "user", "content": NUDGE}]}


def main():
    import httpx
    import uvicorn
    from starlette.applications import Starlette
    from starlette.requests import Request
    from starlette.responses import JSONResponse, Response
    from starlette.routing import Route

    port = int(sys.argv[1]) if len(sys.argv) > 1 else 18141
    up = (sys.argv[2] if len(sys.argv) > 2 else "http://127.0.0.1:18140").rstrip("/")
    client = httpx.AsyncClient(timeout=httpx.Timeout(connect=10, read=900, write=60, pool=900))
    LOG.parent.mkdir(parents=True, exist_ok=True)

    def log(row):
        with open(LOG, "a") as f:
            f.write(json.dumps(row) + "\n")

    async def upstream_ok() -> bool:
        try:
            r = await client.get(f"{up}/health", timeout=1.0)
            return r.status_code == 200
        except httpx.HTTPError:
            return False

    async def call(body: dict):
        t0 = time.time()
        r = await client.post(f"{up}/v1/chat/completions", json=body)
        if r.status_code != 200:
            return None, r, time.time() - t0
        j = r.json()
        return (P.to_ollama(j, body["model"], time.time() - t0), j), r, time.time() - t0

    async def chat(request: Request):
        req = await request.json()
        stream = bool(req.get("stream"))
        body = to_upstream(req)
        row = {"ts": round(time.time(), 2), "stream": stream, "fmt": bool(req.get("format")),
               "n_msgs": len(body["messages"]), "n_tools": len(body.get("tools") or [])}
        try:
            res, r, wall = await call(body)
            if res is None:
                row.update(wall_s=round(wall, 2), err=f"http {r.status_code}: {r.text[:300]}")
                log(row)
                return JSONResponse({"error": r.text[:500]}, status_code=r.status_code)
            out, j = res
            act = fix_markup(out, body)
            if act == "retry":
                res2, r2, wall2 = await call(retry_body(body))
                wall += wall2
                if res2 is not None:
                    out, j = res2
                    act = "retry-clean" if not fix_markup(out, body) else "retry-markup"
                else:
                    act = f"retry-http-{r2.status_code}"
        except httpx.HTTPError as e:
            row.update(wall_s=round(time.time() - row["ts"], 2), err=repr(e)[:300])
            log(row)
            return JSONResponse({"error": repr(e)}, status_code=502)
        t = j.get("timings") or {}
        msg = out["message"]
        row.update(wall_s=round(wall, 2), prompt_tokens=out["prompt_eval_count"], cached=t.get("cache_n"),
                   gen_tokens=out["eval_count"], finish=out["done_reason"],
                   calls=[c["function"]["name"] for c in msg.get("tool_calls") or []],
                   chars=len(msg.get("content") or ""), think_chars=len(msg.get("thinking") or ""),
                   markup=act or None)
        log(row)
        if not stream:
            return JSONResponse(out)
        first = {"model": out["model"], "message": {"role": "assistant", "content": msg["content"]}, "done": False}
        last = dict(out, message={"role": "assistant", "content": ""})
        return Response(json.dumps(first) + "\n" + json.dumps(last) + "\n", media_type="application/x-ndjson")

    async def generate(request: Request):
        req = await request.json()
        return JSONResponse({"model": req.get("model"), "response": "", "done": True, "prompt_eval_duration": 0,
                             "load_duration": 0})

    async def version(_):
        return JSONResponse({"version": "picky-brain-proxy"})

    async def tags(_):
        if not await upstream_ok():
            return JSONResponse({"error": "llama-server down"}, status_code=503)
        return JSONResponse({"models": [{"name": MODEL_NAME, "model": MODEL_NAME}]})

    async def health(_):
        ok = await upstream_ok()
        return JSONResponse({"ok": ok, "upstream": up}, status_code=200 if ok else 503)

    async def ps(_):
        return JSONResponse({"models": []})

    async def other(request: Request):
        return JSONResponse({"error": f"brain proxy: {request.url.path} not supported"}, status_code=404)

    app = Starlette(routes=[Route("/api/chat", chat, methods=["POST"]), Route("/api/generate", generate, methods=["POST"]),
                            Route("/api/version", version), Route("/api/tags", tags), Route("/api/ps", ps),
                            Route("/health", health), Route("/{p:path}", other, methods=["GET", "POST"])])
    uvicorn.run(app, host="127.0.0.1", port=port, log_level="warning")


if __name__ == "__main__":
    main()
