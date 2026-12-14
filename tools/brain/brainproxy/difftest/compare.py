"""Python vs Go brain proxy, byte for byte, on spare ports (never the live :18141 / :18140).

  compare.py <go-binary> <cases.jsonl> <responses.jsonl> <workdir>

Three phases, each: two replay fake llama-servers (one per proxy, same recorded replies), brain_proxy.py on :18163
and the Go binary on :18164, every case sent to each (one at a time), then compared:
  client responses: status, Content-Type, Allow (as a set: Starlette's order is a Python set's), body bytes
                    (total_duration masked: it's wall time), Content-Length = body length
  upstream requests: the full sequence of (method, path, Content-Type, sha256(body)) each fake llama-server saw
  jsonl log rows:   line bytes with ts and wall_s masked
phases: normal (all cases) | health-down (llama /health 503) | upstream-dead (nothing listening).
Exit 0 only when nothing differs.
"""
import json
import os
import re
import subprocess
import sys
import time
import urllib.request
import base64

GO, CASES, RESP, W = sys.argv[1:5]
PY = "/Users/Agent/cfb-pickem/server/.venv/bin/python3"
HERE = os.path.dirname(os.path.abspath(__file__))
PROXY_PY = "/Users/Agent/picky-live/server/brain_proxy.py"
os.makedirs(W, exist_ok=True)
DUR = re.compile(rb'"total_duration": ?-?\d+')
TSW = re.compile(r'"(ts|wall_s)": -?[0-9.e+-]+')


def wait(url):
    for _ in range(100):
        try:
            urllib.request.urlopen(url, timeout=1)
            return
        except urllib.error.HTTPError:
            return
        except Exception:  # noqa: BLE001
            time.sleep(0.1)
    raise SystemExit(f"{url} never came up")


def phase(name, ids, dead=False, health_down=False):
    d = os.path.join(W, name)
    os.makedirs(d, exist_ok=True)
    for f in os.listdir(d):
        os.remove(os.path.join(d, f))
    procs = []
    flag = RESP + ".health_down"
    if health_down:
        open(flag, "w").close()
    elif os.path.exists(flag):
        os.remove(flag)
    ports = {"py": (18161, 18163), "go": (18162, 18164)}
    for who, (up, px) in ports.items():
        if not dead:
            procs.append(subprocess.Popen([PY, "-I", os.path.join(HERE, "fake_upstream.py"), str(up), "replay", RESP,
                                           os.path.join(d, f"{who}-upstream.jsonl")]))
        env = dict(os.environ, PICKY_BRAIN_PROXY_LOG=os.path.join(d, f"{who}-proxy.jsonl"))
        cmd = [PY, "-I", PROXY_PY] if who == "py" else [GO]
        procs.append(subprocess.Popen(cmd + [str(px), f"http://127.0.0.1:{up + (100 if dead else 0)}/"], env=env,
                                      stdout=open(os.path.join(d, f"{who}-stdout.log"), "w"), stderr=subprocess.STDOUT))
    try:
        for who, (up, px) in ports.items():
            if not dead:
                wait(f"http://127.0.0.1:{up}/health")
            wait(f"http://127.0.0.1:{px}/api/version")
        idf = os.path.join(d, "ids.txt")
        open(idf, "w").write("\n".join(ids) + "\n")
        for who, (up, px) in ports.items():
            subprocess.run([PY, "-I", os.path.join(HERE, "driver.py"), f"http://127.0.0.1:{px}", CASES,
                            os.path.join(d, f"{who}-client.jsonl"), idf], check=True)
    finally:
        for p in procs:
            p.terminate()
        for p in procs:
            p.wait()
        if os.path.exists(flag):
            os.remove(flag)
    diffs = []
    cl = {who: [json.loads(x) for x in open(os.path.join(d, f"{who}-client.jsonl"))] for who in ports}
    for a, b in zip(cl["py"], cl["go"]):
        assert a["id"] == b["id"]
        ba, bb = base64.b64decode(a.get("body_b64", "")), base64.b64decode(b.get("body_b64", ""))
        case = by_id[a["id"]]
        # the fake llama-servers differ only by port: /health echoes the upstream URL
        ba, bb = re.sub(rb'"upstream":"http://127.0.0.1:18[12]6[12]"', b'"upstream":"UP"', ba), \
            re.sub(rb'"upstream":"http://127.0.0.1:18[12]6[12]"', b'"upstream":"UP"', bb)
        for r, body in ((a, ba), (b, bb)):
            if case["method"] != "HEAD" and "clen" in r and r["clen"] is not None and int(r["clen"]) != len(base64.b64decode(r.get("body_b64", ""))):
                diffs.append((a["id"], "content-length", r["clen"]))
        allow = lambda r: sorted((r.get("allow") or "").replace(" ", "").split(","))  # noqa: E731
        for k in ("status", "ctype", "exc"):
            if a.get(k) != b.get(k):
                diffs.append((a["id"], k, a.get(k), b.get(k)))
        if allow(a) != allow(b):
            diffs.append((a["id"], "allow", a.get("allow"), b.get("allow")))
        if DUR.sub(b'"total_duration":0', ba).replace(b'"total_duration": 0', b'"total_duration":0') != \
                DUR.sub(b'"total_duration":0', bb).replace(b'"total_duration": 0', b'"total_duration":0'):
            diffs.append((a["id"], "body", ba[:300], bb[:300]))
    ups = {}
    for who in ports:
        f = os.path.join(d, f"{who}-upstream.jsonl")
        ups[who] = [(r["method"], r["path"], r["ctype"], r["sha"]) for r in map(json.loads, open(f))] if os.path.exists(f) else []
    if ups["py"] != ups["go"]:
        n = next((i for i, (x, y) in enumerate(zip(ups["py"], ups["go"])) if x != y), min(len(ups["py"]), len(ups["go"])))
        diffs.append(("upstream", f"first difference at request {n}", ups["py"][n:n + 1], ups["go"][n:n + 1]))
    logs = {}
    for who in ports:
        f = os.path.join(d, f"{who}-proxy.jsonl")
        logs[who] = [TSW.sub(r'"\1": X', x) for x in open(f)] if os.path.exists(f) else []
    if logs["py"] != logs["go"]:
        n = next((i for i, (x, y) in enumerate(zip(logs["py"], logs["go"])) if x != y), min(len(logs["py"]), len(logs["go"])))
        diffs.append(("jsonl", f"first difference at row {n} (py {len(logs['py'])} rows, go {len(logs['go'])})",
                      logs["py"][n:n + 1], logs["go"][n:n + 1]))
    stat = {}
    for r in cl["py"]:
        stat[r.get("status")] = stat.get(r.get("status"), 0) + 1
    print(f"[{name}] {len(cl['py'])} requests, statuses {dict(sorted(stat.items(), key=str))}, upstream calls "
          f"{len(ups['py'])}, log rows {len(logs['py'])}: {len(diffs)} differences")
    for x in diffs[:20]:
        print("   ", x)
    return len(diffs)


cases = [json.loads(x) for x in open(CASES)]
by_id = {c["id"]: c for c in cases}
all_ids = [c["id"] for c in cases]
sub = [c["id"] for c in cases if c["kind"] in ("route-get", "route-post", "uptime-canary", "switch-canary", "generate",
                                               "method", "warmup")] + [c["id"] for c in cases if c["kind"] == "toolpath"][:20]
n = phase("normal", all_ids)
n += phase("health-down", sub, health_down=True)
n += phase("upstream-dead", sub, dead=True)
print("TOTAL differences:", n)
sys.exit(1 if n else 0)
