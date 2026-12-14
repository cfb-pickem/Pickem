"""Function-level differential cases: random inputs through the real Python code (brain_proxy, rawcall,
ollama_openai_proxy, json) with the answers, for the Go test TestPyCases.

  pycases.py <out.jsonl> [n]          then: BRAINPROXY_PYCASES=<out.jsonl> go test -run TestPyCases
Every case: {"op", "in" (JSON text or str), "want" (str) or "exc": true}.
"""
import json
import math
import random
import sys

sys.path.insert(0, "/Users/Agent/picky-live/server")
sys.path.insert(0, "/Users/Agent/picky-live/server/eval/brain_ab")
import brain_proxy as B  # noqa: E402
import ollama_openai_proxy as P  # noqa: E402
import rawcall  # noqa: E402

out_f = sys.argv[1]
N = int(sys.argv[2]) if len(sys.argv) > 2 else 3000
R = random.Random(1213)
FRAG = ["<function", "<FUNCTION", "<functİon", "<functıon", " name", "NAME", "=", " = ", '"', "'", "x", "get_standings",
        "a.b-c", "é", "名", ">", "</function>", "</FUNCTİON>", "<param", "<PARAM", "eter", "</param>", "</parameter>",
        "<parameters>", "<tool_call>", "</tool_call>", "\n", " ", "\t", "　", "\xa0", " ", "<", "/", "</",
        "value", " v ", "<paramX", "functional", "_", "1", "?", "\x85", "\x1c", "🏈", "\\", "<function name=f>",
        "<param name=p>", "\n\n", "<function\nname='q'>", "> ", "</ function>", "< param"]
HTTP = dict(ensure_ascii=False, separators=(",", ":"), allow_nan=False)


def rcall():
    """near-valid MiniCPM5 call markup with noise"""
    def tag(kw):
        q = pick('"', "'", "", '"')
        return (pick("<", "<", "< ") + kw + pick(" ", "  ", "\n", "\u3000", "") + pick("name", "NAME", "Name") + pick("=", " = ", "=\t")
                + q + pick("get_standings", "search_facts", "a.b-c", "名前", "x y", "") + pick(q, q, "", '"') + pick(">", " >", "", ">>"))
    out = pick("", "Sure. ", "\n")
    for _ in range(R.randint(1, 3)):
        out += tag(pick("function", "FUNCTION", "functİon", "funct"))
        for _ in range(R.randint(0, 3)):
            out += tag(pick("param", "parameter", "PARAM", "params")) + pick(" season ", "2026", "", "a<b", "\n v \n", "é") + pick("</param>", "</parameter>", "", "</PARAM>", "</paramx>")
        out += pick("</function>", "", "</FUNCTION>", "\n", "</function>\n")
    return out + pick("", "\n", " trailing", "<tool_call>")


def rstr(n=8):
    if R.random() < 0.3:
        return rcall()
    return "".join(R.choice(FRAG) for _ in range(R.randint(0, n)))


def rnum():
    k = R.random()
    if k < 0.2:
        return R.randint(-10**R.randint(0, 25), 10**R.randint(0, 25))
    if k < 0.3:
        return R.choice([0.0, -0.0, 1.0, 0.1, 1e16, 1e15, 1e-5, 1e-4, 123456789.125, 5e-324, 1.7976931348623157e308])
    if k < 0.35:
        return R.choice([True, False, None])
    m = R.uniform(-10, 10)
    return m * 10 ** R.randint(-30, 30)


def rval(d=0):
    k = R.random()
    if d > 3 or k < 0.35:
        return rnum()
    if k < 0.6:
        return rstr(4) + R.choice(["", "\x01", "\x7f", "\u0000", "🏈", "\x1f", "\"", "\\/", "\b\f"])
    if k < 0.8:
        return [rval(d + 1) for _ in range(R.randint(0, 3))]
    return {rstr(2) or "k": rval(d + 1) for _ in range(R.randint(0, 3))}


def pick(*xs):
    return R.choice(xs)


def rmsg():
    role = pick("user", "system", "assistant", "tool", None, 5, "assistant")
    m = {}
    if R.random() < 0.95:
        m["role"] = role
    if R.random() < 0.9:
        m["content"] = pick(rstr(5), "", None, 0, [1], "plain")
    if role == "assistant" and R.random() < 0.6:
        m["tool_calls"] = pick([], [{"function": {"name": pick("a", "b", None, 3), "arguments": pick({"x": rval()}, "{\"a\":1}", None, {}, [], 0, rval())},
                                 **({"id": pick("id1", 7, "", None)} if R.random() < 0.3 else {})} for _ in range(R.randint(1, 3))],
                               "x", {"function": {}}, [{"nofn": 1}], [{"function": "str"}])
        if R.random() < 0.3:
            m["thinking"] = pick("t", "", None, 5)
    if role == "tool":
        if R.random() < 0.7:
            m["tool_name"] = pick("a", "b", "", None, 3)
        if R.random() < 0.3:
            m["name"] = pick("a", "b", "c")
    return m


def rreq():
    q = {}
    for k, gen in (("model", lambda: pick("minicpm5", None, "", 5)), ("messages", lambda: pick([rmsg() for _ in range(R.randint(0, 6))], [rmsg() for _ in range(R.randint(1, 6))], None, "s", {}, [])),
                   ("stream", lambda: pick(True, False, None, 1, "")), ("think", lambda: pick(True, False, "high", "low", "", "off", None, 2)),
                   ("options", lambda: pick({k2: rnum() for k2 in R.sample(list(P.SAMPLING) + ["num_ctx", "num_predict", "stop"], R.randint(0, 5))},
                                            {"num_predict": pick(" 12 ", "1_000", "-0", "abc", 3.9, -2.5, True, 0, "0", 1e30, float("nan"), float("inf"), [1], None)},
                                            None, {}, "temperature", ["top_p"], [], 5)),
                   ("tools", lambda: pick([{"type": "function", "function": {"name": "f"}}], [], None, "s", {"a": 1}, 5, True)),
                   ("format", lambda: pick({"type": "object"}, {}, "json", "JSON", None, "", 1, [1])),
                   ("keep_alive", lambda: pick("24h", 0))):
        if R.random() < 0.6:
            q[k] = gen()
    return q


def rresp():
    msg = {}
    if R.random() < 0.9:
        msg["content"] = pick(rstr(10), "", None, "Chuck P leads.", 5, ["x"])
    if R.random() < 0.3:
        msg["reasoning_content"] = pick("why", "", None)
    if R.random() < 0.4:
        msg["tool_calls"] = pick([{"function": {"name": pick("f", None, 1), "arguments": pick('{"a": 1}', "{bad", "", "﻿{}", '"s"', "1e400", None, {"x": 1}, 0, [])}} for _ in range(R.randint(1, 2))],
                                 [], None, "x", [{}], [{"function": None}])
    ch = {"finish_reason": pick("stop", "length", "tool_calls", None, "")}
    if R.random() < 0.95:
        ch["message"] = msg
    j = {}
    if R.random() < 0.95:
        j["choices"] = pick([ch], [], None, [ch, ch], "c", {"0": ch})
    if R.random() < 0.8:
        j["usage"] = pick({"prompt_tokens": R.randint(0, 9000), "completion_tokens": pick(R.randint(0, 99), None, 1.5)}, {}, None, [1])
    if R.random() < 0.8:
        j["timings"] = pick({"prompt_ms": pick(R.uniform(0, 9999), 0, 5, True, None, "x", 1e300), "predicted_ms": R.uniform(0, 999), "cache_n": R.randint(0, 99)}, {}, None)
    return j


def run(f):
    try:
        return {"want": f()}
    except Exception:  # noqa: BLE001
        return {"exc": True}


rows = []
for _ in range(N):  # rawcall on markup-ish strings
    s = rstr(14)
    rows.append({"op": "has_raw", "in": json.dumps(s), "want": json.dumps(rawcall.has_raw(s))})
    rows.append({"op": "parse", "in": json.dumps(s), "want": json.dumps(rawcall.parse(s))})
for _ in range(N):  # json round trips and floats
    v = rval()
    t = json.dumps(v)
    rows.append({"op": "dumps_py", "in": t, "want": json.dumps(json.loads(t))})
    rows.append({"op": "dumps_http", "in": t, **run(lambda: json.dumps(json.loads(t), **HTTP).encode().decode())})
    x = rnum() if R.random() < 0.5 else R.uniform(0, 1e4)
    if isinstance(x, float) and math.isfinite(x):
        rows.append({"op": "round2", "in": repr(x), "want": repr(round(x, 2))})
for _ in range(N):  # requests -> upstream bodies (+ the log row's counters)
    q = rreq()
    t = json.dumps(q)

    def up():
        req = json.loads(t)
        body = B.to_upstream(req)
        row = {"stream": bool(req.get("stream")), "fmt": bool(req.get("format")), "n_msgs": len(body["messages"]),
               "n_tools": len(body.get("tools") or [])}
        return json.dumps(body, **HTTP).encode().decode() + "\n" + json.dumps(row) + "\n" + json.dumps(B.retry_body(body), **HTTP)
    rows.append({"op": "upstream", "in": t, **run(up)})
for _ in range(N):  # upstream replies -> ollama replies + fix_markup
    j = rresp()
    t = json.dumps(j)
    tools = pick(None, [{"type": "function"}], [])
    rf = pick(None, {"type": "json_object"})
    body = {"messages": [], **({"tools": tools} if tools is not None else {}), **({"response_format": rf} if rf else {})}

    def down():
        out = P.to_ollama(json.loads(t), "minicpm5", 1.25)
        act = B.fix_markup(out, body)
        return act + "\n" + json.dumps(out)
    rows.append({"op": "downstream", "in": t, "body": json.dumps(body), **run(down)})
with open(out_f, "w") as f:
    for r in rows:
        f.write(json.dumps(r) + "\n")
print(len(rows), "cases,", sum("exc" in r for r in rows), "expect an exception", file=sys.stderr)
