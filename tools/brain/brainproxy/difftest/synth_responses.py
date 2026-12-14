"""llama-server replies for the cases that weren't recorded live: built from the 12-06 recorded model reply of the same
real request (content, tool calls, reasoning) in the exact shape and key order of a recorded MiniCPM5 llama-server
reply, plus deterministic fault injection: raw MiniCPM5 markup (-> parsed / plain-text retry), retry replies (clean,
markup again, 500, dropped connection), 500 Compute error, 503 loading, dropped connection, non-JSON 200, bad
tool-call JSON.   synth_responses.py <proxy-bodies.jsonl> <cases.jsonl> <recorded.jsonl> <out.jsonl>
"""
import base64
import hashlib
import json
import random
import sys

sys.path.insert(0, "/Users/Agent/picky-live/server")
sys.path.insert(0, "/Users/Agent/picky-live/server/eval/brain_ab")
import brain_proxy as B  # noqa: E402

src, cases_f, rec_f, out_f = sys.argv[1:5]
R = random.Random(1213)
recorded = {json.loads(line)["sha"] for line in open(rec_f)}
rows = [json.loads(line) for line in open(src)]
cases = [json.loads(line) for line in open(cases_f)]
HTTP = dict(ensure_ascii=False, separators=(",", ":"), allow_nan=False)
out = []


def key(body: dict) -> str:
    return hashlib.sha256(json.dumps(body, **HTTP).encode()).hexdigest()


def reply(i, content, calls=None, reasoning=None, finish="stop"):
    msg = {"role": "assistant", "content": content}
    if reasoning:
        msg["reasoning_content"] = reasoning
    if calls:
        msg["tool_calls"] = [{"type": "function", "function": {"name": n, "arguments": a}, "id": f"id{i}x{k}"}
                             for k, (n, a) in enumerate(calls)]
        finish = "tool_calls"
    pt, cn = R.randint(800, 9000), R.randint(0, 800)
    gen = R.randint(1, 300)
    j = {"choices": [{"finish_reason": finish, "index": 0, "message": msg}], "created": 1797216000 + i,
         "model": "/Users/Agent/models/MiniCPM5-15B-A2.5B-IQ4_XS.gguf", "system_fingerprint": "b13023-7258196bf",
         "object": "chat.completion", "usage": {"completion_tokens": gen, "prompt_tokens": pt, "total_tokens": pt + gen,
                                                "prompt_tokens_details": {"cached_tokens": cn}},
         "id": f"chatcmpl-synth{i}", "timings": {"cache_n": cn, "prompt_n": pt - cn, "prompt_ms": R.uniform(1, 20000),
                                                 "prompt_per_token_ms": R.random() * 3, "prompt_per_second": R.uniform(100, 900),
                                                 "predicted_n": gen, "predicted_ms": R.uniform(1, 9000),
                                                 "predicted_per_token_ms": R.random() * 40, "predicted_per_second": R.uniform(10, 60)}}
    return json.dumps(j, ensure_ascii=False, separators=(",", ":")).encode()


def put(sha, status=200, body=b"", ctype="application/json; charset=utf-8", action=None, tag=""):
    if sha in recorded:
        return
    r = {"sha": sha, "status": status, "ctype": ctype, "body_b64": base64.b64encode(body).decode(), "src": "synth " + tag}
    if action:
        r["action"] = action
    out.append(r)


MARKUP = ['<function name="get_standings"><param name="topic">season</param></function>',
          "<function name=search_facts>\n<param name=query>Army Navy line</param>\n</function>",
          "Let me check.\n<function name=\"get_week_games\"><parameter name=\"week\">14</parameter>",
          "</param> Chuck P leads by two."]
ERR500 = b'{"error":{"code":500,"message":"Compute error.","type":"server_error"}}'
ERR503 = b'{"error":{"code":503,"message":"Loading model","type":"unavailable_error"}}'
kinds = {}
tp = [c for c in cases if c["kind"] == "toolpath"]
for i, (c, row) in enumerate(zip(tp, rows)):
    req = json.loads(c["body"])
    body = B.to_upstream(req)
    sha = key(body)
    resp = row["resp"]
    calls = [(tc["function"]["name"], json.dumps(tc["function"]["arguments"], ensure_ascii=False, separators=(",", ":")))
             for tc in resp.get("tool_calls") or []]
    x = R.random()
    if x < 0.10:  # raw markup in the reply text
        kind = "markup"
        put(sha, body=reply(i, R.choice(MARKUP)), tag=kind)
        if not body.get("tools"):
            y = R.random()
            rb = key(B.retry_body(body))
            if y < 0.6:
                put(rb, body=reply(i + 5000, resp.get("content") or "Plain answer."), tag="retry-clean")
            elif y < 0.8:
                put(rb, body=reply(i + 5000, R.choice(MARKUP)), tag="retry-markup")
            elif y < 0.9:
                put(rb, status=500, body=ERR500, tag="retry-500")
            else:
                put(rb, action="close", tag="retry-close")
    elif x < 0.14:
        kind = "500"
        put(sha, status=500, body=ERR500, tag=kind)
    elif x < 0.16:
        kind = "503"
        put(sha, status=503, body=ERR503, tag=kind)
    elif x < 0.18:
        kind = "close"
        put(sha, action="close", tag=kind)
    elif x < 0.20:
        kind = "garbage"
        put(sha, body=b"<html>bad gateway</html>", ctype="text/html", tag=kind)
    elif x < 0.22 and calls:
        kind = "badargs"
        put(sha, body=reply(i, "", [(n, "{bad json") for n, _ in calls]), tag=kind)
    else:
        kind = "as-recorded"
        put(sha, body=reply(i, resp.get("content") or "", calls, resp.get("thinking")), tag=kind)
    kinds[kind] = kinds.get(kind, 0) + 1
with open(out_f, "w") as f:
    for r in out:
        f.write(json.dumps(r) + "\n")
print(f"{len(out)} synthetic replies; first-call kinds {kinds}", file=sys.stderr)
