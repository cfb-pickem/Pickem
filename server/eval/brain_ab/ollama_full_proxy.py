"""EVAL ONLY (12-08 MiniCPM5 full-replacement arm on the Mac): the brain_ab Ollama->llama-server proxy
(ollama_openai_proxy.py next to this file, imported unchanged) plus the few extra Ollama
endpoints the classic path uses, so EVERY Picky model call (OLLAMA_URL + PICKY_TOOLS_OLLAMA) can point here:
  /api/chat stream=true -> one non-streamed upstream call, returned as Ollama NDJSON (content line + done line)
  /api/generate         -> no-op {"done": true} (gemma prime / keep_alive unload; llama-server caches prefixes itself)
  /api/version, /api/tags, /api/ps -> stubs
Nothing live points here.   usage: ollama_full_proxy.py <port> <upstream> <log.jsonl>
"""
import json
import sys
import time
from pathlib import Path

import httpx
import uvicorn
from starlette.applications import Starlette
from starlette.requests import Request
from starlette.responses import JSONResponse, Response
from starlette.routing import Route

sys.path.insert(0, str(Path(__file__).resolve().parent))
import ollama_openai_proxy as P  # noqa: E402

port, up, logf = int(sys.argv[1]), sys.argv[2].rstrip("/"), sys.argv[3]
client = httpx.AsyncClient(timeout=httpx.Timeout(connect=10, read=900, write=60, pool=10))


def log(row):
    with open(logf, "a") as f:
        f.write(json.dumps(row) + "\n")


async def chat(request: Request):
    req = await request.json()
    stream = bool(req.get("stream"))
    body = P.to_openai(req)
    t0 = time.time()
    row = {"ts": round(t0, 2), "stream": stream, "think": req.get("think"), "fmt": bool(req.get("format")),
           "n_msgs": len(body["messages"]), "n_tools": len(body.get("tools") or [])}
    try:
        r = await client.post(f"{up}/v1/chat/completions", json=body)
        wall = time.time() - t0
        if r.status_code != 200:
            row.update(wall_s=round(wall, 2), err=f"http {r.status_code}: {r.text[:300]}")
            log(row)
            return JSONResponse({"error": r.text[:500]}, status_code=r.status_code)
        j = r.json()
        out = P.to_ollama(j, body["model"], wall)
    except httpx.HTTPError as e:
        row.update(wall_s=round(time.time() - t0, 2), err=repr(e)[:300])
        log(row)
        return JSONResponse({"error": repr(e)}, status_code=502)
    t = j.get("timings") or {}
    msg = out["message"]
    row.update(wall_s=round(wall, 2), prompt_tokens=out["prompt_eval_count"], cached=t.get("cache_n"),
               prompt_ms=t.get("prompt_ms"), gen_tokens=out["eval_count"], gen_ms=t.get("predicted_ms"),
               finish=out["done_reason"], calls=[c["function"]["name"] for c in msg.get("tool_calls") or []],
               content_head=msg["content"][:120])
    log(row)
    if not stream:
        return JSONResponse(out)
    first = {"model": out["model"], "message": {"role": "assistant", "content": msg["content"]}, "done": False}
    last = dict(out, message={"role": "assistant", "content": ""})
    return Response(json.dumps(first) + "\n" + json.dumps(last) + "\n", media_type="application/x-ndjson")


async def generate(request: Request):
    req = await request.json()
    log({"ts": round(time.time(), 2), "generate_noop": True, "keep_alive": req.get("keep_alive"),
         "has_prompt": bool(req.get("prompt"))})
    return JSONResponse({"model": req.get("model"), "response": "", "done": True, "prompt_eval_duration": 0,
                         "load_duration": 0})


async def version(_):
    return JSONResponse({"version": "llama-server-proxy-full"})


async def empty(_):
    return JSONResponse({"models": []})


async def other(request: Request):
    log({"ts": round(time.time(), 2), "unsupported": request.url.path})
    return JSONResponse({"error": f"picky_proxy: {request.url.path} not supported"}, status_code=404)


app = Starlette(routes=[Route("/api/chat", chat, methods=["POST"]), Route("/api/generate", generate, methods=["POST"]),
                        Route("/api/version", version), Route("/api/tags", empty), Route("/api/ps", empty),
                        Route("/{p:path}", other, methods=["GET", "POST"])])
uvicorn.run(app, host="127.0.0.1", port=port, log_level="warning")
