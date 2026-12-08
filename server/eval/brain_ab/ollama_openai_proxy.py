"""EVAL ONLY (brain A/B, 2026-12-06): speak Ollama's /api/chat to tool_brain, forward to an OpenAI-style
llama-server (/v1/chat/completions). Lets the live tool path (server/tool_brain.py, unchanged) run against
Qwen4-35B-A3B on llama-server: point PICKY_TOOLS_OLLAMA at this proxy. Nothing live points here (default off).

  ollama_openai_proxy.py <listen_port> <upstream_base_url> <log.jsonl>

Mapping (non-streaming only, which is all tool_brain sends):
  request : model/messages/tools pass through; assistant tool_calls get ids + JSON-string arguments, each
            role=tool message gets the id of the matching earlier call (by tool_name, in order);
            options.temperature/top_p/top_k/min_p/seed/num_predict -> sampling fields + max_tokens (num_ctx is
            fixed by the server's -c); think true/false -> chat_template_kwargs from BRAIN_AB_THINK_KWARGS /
            BRAIN_AB_NOTHINK_KWARGS (JSON; default {"reasoning_effort":"low"} / {"enable_thinking":false});
            a think LEVEL string ("low"/"high"/"xhigh") -> {"reasoning_effort": LEVEL}; an assistant message's
            "thinking" -> reasoning_content (Qwen4 template, preserve_thinking); format (JSON schema dict or
            "json") -> response_format json_schema / json_object (llama-server grammar-constrained output).
  response: choices[0].message -> {"message": {role, content, thinking, tool_calls[{function{name, arguments
            as dict}}]}, "done": true, prompt_eval_count, eval_count, *_duration in ns}.
Every call is logged to the JSONL (wall time, token counts, n tool calls, error).
"""
from __future__ import annotations

import json
import os
import sys
import time

import httpx
import uvicorn
from starlette.applications import Starlette
from starlette.requests import Request
from starlette.responses import JSONResponse
from starlette.routing import Route

THINK = json.loads(os.environ.get("BRAIN_AB_THINK_KWARGS") or '{"reasoning_effort": "low"}')
NOTHINK = json.loads(os.environ.get("BRAIN_AB_NOTHINK_KWARGS") or '{"enable_thinking": false}')
BODIES = os.environ.get("BRAIN_AB_BODIES")  # optional JSONL of every request body + parsed reply (debugging)
SAMPLING = ("temperature", "top_p", "top_k", "min_p", "seed", "repeat_penalty", "presence_penalty")


def to_openai(req: dict) -> dict:
    out_msgs, pending = [], []  # pending: [(id, name)] calls not yet answered by a tool message
    n = 0
    for m in req.get("messages") or []:
        role = m.get("role")
        if role == "assistant" and m.get("tool_calls"):
            tcs = []
            for tc in m["tool_calls"]:
                fn = tc.get("function") or {}
                args = fn.get("arguments")
                cid = tc.get("id") or f"call_{n}"
                n += 1
                tcs.append({"id": cid, "type": "function", "function": {
                    "name": fn.get("name", ""),
                    "arguments": args if isinstance(args, str) else json.dumps(args or {})}})
                pending.append((cid, fn.get("name", "")))
            am = {"role": "assistant", "content": m.get("content") or "", "tool_calls": tcs}
            if m.get("thinking"):  # Ollama-style reasoning passback -> the template's reasoning_content
                am["reasoning_content"] = m["thinking"]
            out_msgs.append(am)
        elif role == "tool":
            name = m.get("tool_name") or m.get("name") or ""
            hit = next((p for p in pending if p[1] == name), None) or (pending[0] if pending else None)
            if hit:
                pending.remove(hit)
            out_msgs.append({"role": "tool", "tool_call_id": hit[0] if hit else f"call_x{n}",
                             "content": m.get("content") or ""})
        else:
            out_msgs.append({"role": role, "content": m.get("content") or ""})
    opts = req.get("options") or {}
    think = req.get("think")
    if isinstance(think, str) and think not in ("", "false", "off"):  # Ollama think levels -> Qwen4 reasoning_effort
        kw = {"reasoning_effort": think}
    else:
        kw = dict(THINK if think else NOTHINK)
    body = {"model": req.get("model") or "qwen4", "messages": out_msgs, "stream": False, "chat_template_kwargs": kw}
    for k in SAMPLING:
        if k in opts:
            body[k] = opts[k]
    if opts.get("num_predict"):
        body["max_tokens"] = int(opts["num_predict"])
    if req.get("tools"):
        body["tools"] = req["tools"]
    fmt = req.get("format")  # Ollama structured output: a JSON schema dict, or "json"
    if isinstance(fmt, dict):
        body["response_format"] = {"type": "json_schema", "json_schema": {"name": "out", "schema": fmt, "strict": True}}
    elif fmt == "json":
        body["response_format"] = {"type": "json_object"}
    return body


def to_ollama(j: dict, model: str, wall: float) -> dict:
    ch = (j.get("choices") or [{}])[0]
    m = ch.get("message") or {}
    tcs = []
    for tc in m.get("tool_calls") or []:
        fn = tc.get("function") or {}
        a = fn.get("arguments")
        try:
            a = json.loads(a) if isinstance(a, str) else (a or {})
        except ValueError:
            pass  # leave the raw string: picky_tools.validate turns it into a fix-the-JSON error
        tcs.append({"function": {"name": fn.get("name", ""), "arguments": a}})
    msg = {"role": "assistant", "content": m.get("content") or ""}
    if m.get("reasoning_content"):
        msg["thinking"] = m["reasoning_content"]
    if tcs:
        msg["tool_calls"] = tcs
    u = j.get("usage") or {}
    t = j.get("timings") or {}
    return {"model": model, "message": msg, "done": True, "done_reason": ch.get("finish_reason") or "stop",
            "prompt_eval_count": u.get("prompt_tokens"), "eval_count": u.get("completion_tokens"),
            "prompt_eval_duration": int(t.get("prompt_ms", 0) * 1e6), "eval_duration": int(t.get("predicted_ms", 0) * 1e6),
            "total_duration": int(wall * 1e9)}


def main():
    port, up, logf = int(sys.argv[1]), sys.argv[2].rstrip("/"), sys.argv[3]
    client = httpx.AsyncClient(timeout=httpx.Timeout(connect=10, read=900, write=60, pool=10))

    def log(row):
        with open(logf, "a") as f:
            f.write(json.dumps(row) + "\n")

    async def version(_):
        return JSONResponse({"version": "llama-server-proxy"})

    async def chat(request: Request):
        req = await request.json()
        body = to_openai(req)
        t0 = time.time()
        row = {"ts": round(t0, 2), "think": req.get("think"), "kw": body["chat_template_kwargs"],
               "samp": {k: body[k] for k in SAMPLING if k in body}, "n_msgs": len(body["messages"]),
               "n_tools": len(body.get("tools") or [])}
        try:
            r = await client.post(f"{up}/v1/chat/completions", json=body)
            wall = time.time() - t0
            if r.status_code != 200:
                row.update(wall_s=round(wall, 2), err=f"http {r.status_code}: {r.text[:300]}")
                log(row)
                return JSONResponse({"error": r.text[:500]}, status_code=r.status_code)
            out = to_ollama(r.json(), body["model"], wall)
        except httpx.HTTPError as e:
            row.update(wall_s=round(time.time() - t0, 2), err=repr(e)[:300])
            log(row)
            return JSONResponse({"error": repr(e)}, status_code=502)
        msg = out["message"]
        row.update(wall_s=round(wall, 2), prompt_tokens=out["prompt_eval_count"], gen_tokens=out["eval_count"],
                   finish=out["done_reason"], n_calls=len(msg.get("tool_calls") or []),
                   calls=[c["function"]["name"] for c in msg.get("tool_calls") or []],
                   think_chars=len(msg.get("thinking") or ""), content_head=msg["content"][:160])
        log(row)
        if BODIES:
            with open(BODIES, "a") as f:
                f.write(json.dumps({"ts": row["ts"], "req": body, "resp": msg}) + "\n")
        return JSONResponse(out)

    async def other(request: Request):
        return JSONResponse({"error": f"brain_ab proxy: {request.url.path} not supported"}, status_code=404)

    app = Starlette(routes=[Route("/api/version", version), Route("/api/chat", chat, methods=["POST"]),
                            Route("/{p:path}", other, methods=["GET", "POST"])])
    uvicorn.run(app, host="127.0.0.1", port=port, log_level="warning")


if __name__ == "__main__":
    main()
