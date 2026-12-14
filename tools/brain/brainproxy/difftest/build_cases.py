"""Builds the differential test's request cases (Ollama-side bodies, what Picky sends the proxy).

  build_cases.py <proxy-bodies.jsonl> <outdir>

Source of real bodies: cfb-pickem-private/tools-fanout-20261206/research/proxy-bodies.jsonl = 881 real Picky
tool-path calls (12-06, upstream format, as the eval proxy forwarded them). They are turned back into the Ollama
bodies tool_brain sent (model minicpm5, options, think, keep_alive, dict tool arguments, tool_name on tool turns), and
every one is checked: brain_proxy.to_openai(rebuilt) must equal the recorded upstream body (model and thinking
kwargs aside), so the rebuilt bodies are exactly the ones that produced the recorded traffic.
Plus the other live callers' shapes (chat.py classic stream + warmup, picky_brain/local_llm JSON format, the uptime and
brain_switch canaries) with real prompts, and edge cases.
Writes <outdir>/cases.jsonl ({id, kind, method, path, body}) and <outdir>/record_ids.txt (the subset recorded live).
"""
import json
import random
import sys
from pathlib import Path

sys.path.insert(0, "/Users/Agent/picky-live/server")
sys.path.insert(0, "/Users/Agent/picky-live/server/eval/brain_ab")
import ollama_openai_proxy as P  # noqa: E402

src, out = sys.argv[1], Path(sys.argv[2])
out.mkdir(parents=True, exist_ok=True)
rows = [json.loads(line) for line in open(src)]
random.seed(1213)
cases = []


def add(kind, body, method="POST", path="/api/chat", raw=None):
    cases.append({"id": f"{kind}-{len(cases):04d}", "kind": kind, "method": method, "path": path,
                  "body": raw if raw is not None else json.dumps(body)})
    return cases[-1]["id"]


def rebuild(up: dict) -> dict:
    msgs = []
    for m in up["messages"]:
        if m["role"] == "assistant" and m.get("tool_calls"):
            am = {"role": "assistant", "content": m["content"],
                  "tool_calls": [{"function": {"name": tc["function"]["name"],
                                               "arguments": json.loads(tc["function"]["arguments"])}}
                                 for tc in m["tool_calls"]]}
            if m.get("reasoning_content"):
                am["thinking"] = m["reasoning_content"]
            msgs.append(am)
        elif m["role"] == "tool":
            msgs.append({"role": "tool", "tool_call_id_hint": m["tool_call_id"], "content": m["content"]})
        else:
            msgs.append({"role": m["role"], "content": m["content"]})
    # tool_name from the matching call id (call_N = Nth call in the conversation)
    calls = [tc["function"]["name"] for m in up["messages"] if m["role"] == "assistant" for tc in m.get("tool_calls") or []]
    for m in msgs:
        if "tool_call_id_hint" in m:
            m["tool_name"] = calls[int(m.pop("tool_call_id_hint").split("_")[1])]
            m["role"], m["tool_name"], m["content"] = "tool", m["tool_name"], m.pop("content")
    opts = {"num_ctx": 16384}
    for k in P.SAMPLING:
        if k in up:
            opts[k] = up[k]
    opts["num_predict"] = up["max_tokens"]
    kw = up["chat_template_kwargs"]
    think = "high" if kw.get("reasoning_effort") == "high" else (kw.get("reasoning_effort") == "low")
    body = {"model": "minicpm5", "messages": msgs, "stream": False, "keep_alive": "24h", "think": think, "options": opts}
    if up.get("tools"):
        body["tools"] = up["tools"]
    return body


bad = 0
real = []
for r in rows:
    body = rebuild(r["req"])
    want = dict(r["req"], model="minicpm5")
    got = P.to_openai(body)
    got["chat_template_kwargs"] = want["chat_template_kwargs"]
    # key order of the rebuilt tool messages: role, tool_name, content (tool_brain's order)
    if json.dumps(got) != json.dumps(want):
        bad += 1
        continue
    real.append(body)
print(f"rebuilt {len(real)}/{len(rows)} real tool-path bodies exactly ({bad} mismatches)", file=sys.stderr)

record = []
for b in real:
    cid = add("toolpath", b)
    if not b.get("tools"):
        record.append((len(json.dumps(b)), cid))
# the live-record subset: every no-tools final round is long, so take a spread of all three kinds
tools_first = [c for c in cases if c["kind"] == "toolpath" and '"tool_name"' not in c["body"] and '"tools"' in c["body"]]
tools_later = [c for c in cases if c["kind"] == "toolpath" and '"tool_name"' in c["body"] and '"tools"' in c["body"]]
no_tools = [c for c in cases if c["kind"] == "toolpath" and '"tools"' not in c["body"]]
rec_ids = [c["id"] for c in random.sample(tools_first, 16) + random.sample(tools_later, 14) + random.sample(no_tools, 8)]

# ---- other live callers, real prompts (system prompts + user asks from the recorded traffic)
systems = [m["content"] for r in rows for m in r["req"]["messages"][:1] if m["role"] == "system"]
users = [m["content"] for r in rows for m in r["req"]["messages"] if m["role"] == "user"]
sysp = sorted(set(systems))
print(f"{len(sysp)} distinct system prompts", file=sys.stderr)
asks = random.sample(sorted(set(users)), 20)
OPT = {"num_ctx": 16384, "temperature": 0.2, "presence_penalty": 0, "num_predict": 600}  # chat.OLLAMA_OPTIONS
for i in range(6):  # chat.py _ollama_stream_raw (classic reply, streamed)
    cid = add("classic-stream", {"model": "minicpm5-12b", "messages": [{"role": "system", "content": sysp[i % len(sysp)]},
                                 {"role": "user", "content": asks[i]}], "stream": True, "options": OPT,
                                 "keep_alive": "24h", "think": False})
    rec_ids.append(cid)
cid = add("warmup", {"model": "minicpm5-12b", "messages": [{"role": "user", "content": "ready?"}], "stream": False,
                     "options": OPT, "keep_alive": "24h", "think": False})
rec_ids.append(cid)
SCHEMA = {"type": "object", "properties": {"line": {"type": "string"}}, "required": ["line"]}
for i in range(6, 11):  # picky_brain JSON tail calls (format = schema)
    cid = add("format-schema", {"model": "minicpm5-12b", "messages": [{"role": "system", "content": sysp[i % len(sysp)]},
                                {"role": "user", "content": asks[i] + "\n\nAnswer as JSON: {\"line\": ...}"}],
                                "stream": False, "options": {**OPT, "num_predict": 300}, "keep_alive": "24h",
                                "think": False, "format": SCHEMA})
    rec_ids.append(cid)
for i in range(11, 13):  # local_llm.json_call
    cid = add("local-llm-json", {"model": "minicpm5-12b", "stream": False, "think": False, "format": SCHEMA,
                                 "keep_alive": "24h", "options": {"temperature": 0.3, "num_ctx": 16384, "num_predict": 200},
                                 "messages": [{"role": "system", "content": "Summarize the ask in one line."},
                                              {"role": "user", "content": asks[i]}]})
    rec_ids.append(cid)
for s in (True, False):  # format "json"
    rec_ids.append(add("format-json", {"model": "minicpm5-12b", "stream": s, "format": "json", "options": OPT,
                                       "messages": [{"role": "user", "content": "Reply as JSON {\"ok\": true}."}]}))
canary = {"model": "minicpm5", "stream": False, "options": {"num_predict": 4},
          "messages": [{"role": "user", "content": "Say OK."}]}
rec_ids.append(add("uptime-canary", None, raw=json.dumps(canary)))  # uptime.py's exact bytes (json.dumps default)
rec_ids.append(add("switch-canary", None, raw='{"model":"minicpm5","stream":false,"messages":[{"role":"user","content":"Say OK."}],"options":{"num_predict":4}}'))
rec_ids.append(add("unicode", {"model": "minicpm5", "stream": True, "options": {"num_predict": 30, "temperature": 0},
                               "messages": [{"role": "user", "content": "Reply with exactly: Café 🏈 “quoted” — ok"}]}))
open(out / "record_ids.txt", "w").write("\n".join(rec_ids) + "\n")

# ---- non-chat routes (no upstream call)
for path in ("/api/version", "/api/tags", "/api/ps", "/health", "/", "/api/show", "/api/chat/", "/v1/chat/completions",
             "/a%20b", "/x?y=1", "/api/embed"):
    add("route-get", None, method="GET", path=path, raw="")
for path in ("/api/version", "/api/tags", "/api/pull", "/api/show", "/health"):
    add("route-post", {"model": "minicpm5"}, path=path)
for b in ({"model": "minicpm5-12b", "keep_alive": 0}, {"model": "gemma4:12b-it-qat", "prompt": "x", "keep_alive": "24h"},
          {"prompt": "x"}, {"model": None}, {"model": "é🏈"}):
    add("generate", b, path="/api/generate")
add("generate-bad", None, path="/api/generate", raw="not json")
add("generate-list", None, path="/api/generate", raw="[1]")
for m, path in (("PUT", "/api/chat"), ("DELETE", "/api/tags"), ("PATCH", "/x"), ("OPTIONS", "/api/generate"),
                ("HEAD", "/api/version"), ("HEAD", "/health"), ("HEAD", "/api/chat"), ("GET", "/api/chat"),
                ("GET", "/api/generate")):
    add("method", None, method=m, path=path, raw="")
# ---- malformed chat bodies (500 before any upstream call)
for raw in ("", "{", "[]", "null", '"x"', '{"messages": "hi"}', '{"messages": [1]}', '{"messages": {"a": 1}}',
            '{"options": "temperature"}', '{"options": [1]}', '{"options": 5}', '{"tools": 5}', '{"tools": true}',
            '{"messages": [{"role": "user", "content": "x"}], "options": {"num_predict": "abc"}}',
            '{"messages": [{"role": "user", "content": "\\ud800"}]}', '{"messages": [], "options": {"temperature": NaN}}',
            '{"messages": [], "options": {"num_predict": Infinity}}', '﻿{"messages": []}', '{"a":1} x'):
    add("bad-body", None, raw=raw)
open(out / "cases.jsonl", "w").write("".join(json.dumps(c) + "\n" for c in cases))
print(f"{len(cases)} cases, {len(rec_ids)} to record live", file=sys.stderr)
