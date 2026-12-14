"""Sends cases to one proxy, one at a time, and records exactly what came back.

  driver.py <base_url> <cases.jsonl> <out.jsonl> [ids.txt]
"""
import base64
import http.client
import json
import sys
import time
from urllib.parse import urlsplit

base, cases_f, out_f = sys.argv[1], sys.argv[2], sys.argv[3]
ids = set(open(sys.argv[4]).read().split()) if len(sys.argv) > 4 else None
u = urlsplit(base)
with open(out_f, "w") as out:
    for line in open(cases_f):
        c = json.loads(line)
        if ids is not None and c["id"] not in ids:
            continue
        body = c["body"].encode("utf-8", "surrogatepass")
        conn = http.client.HTTPConnection(u.hostname, u.port, timeout=180)
        t0 = time.time()
        try:
            hdr = {"Content-Type": "application/json"} if c["method"] in ("POST", "PUT", "PATCH") else {}
            conn.request(c["method"], c["path"], body=body if body or c["method"] == "POST" else None, headers=hdr)
            r = conn.getresponse()
            rb = r.read()
            row = {"id": c["id"], "status": r.status, "ctype": r.getheader("Content-Type"), "allow": r.getheader("Allow"),
                   "clen": r.getheader("Content-Length"), "body_b64": base64.b64encode(rb).decode()}
        except Exception as e:  # noqa: BLE001
            row = {"id": c["id"], "exc": repr(e)}
        finally:
            conn.close()
        row["secs"] = round(time.time() - t0, 2)
        out.write(json.dumps(row) + "\n")
        out.flush()
