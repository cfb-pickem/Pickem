"""Fake llama-server for the Python-vs-Go differential test (stdlib only).

  fake_upstream.py <port> replay <responses.jsonl> <requests.log.jsonl>
  fake_upstream.py <port> record <responses.jsonl> <requests.log.jsonl> [real_upstream]

Every request it gets is appended to requests.log.jsonl (method, path, content-type, body, sha256).
replay: POST /v1/chat/completions answers the recorded response for sha256(body) (status, content-type, raw bytes;
        "action": "close" drops the connection without answering); unknown body -> 599 MISS.
        GET /health -> 200, or 503 while <responses.jsonl>.health_down exists.
record: forwards POST /v1/chat/completions to the real llama-server (default http://127.0.0.1:18140) only when its one
        slot is idle (Picky's own calls go first), 60 s cap, and appends {sha, status, ctype, body} to responses.jsonl.
"""
import base64
import hashlib
import json
import os
import sys
import threading
import time
import urllib.error
import urllib.request
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

PORT, MODE, RESP, REQLOG = int(sys.argv[1]), sys.argv[2], sys.argv[3], sys.argv[4]
REAL = (sys.argv[5] if len(sys.argv) > 5 else "http://127.0.0.1:18140").rstrip("/")
LOCK = threading.Lock()
TABLE = {}
if MODE == "replay":
    for line in open(RESP):
        r = json.loads(line)
        TABLE.setdefault(r["sha"], r)


def slot_idle() -> bool:
    try:
        with urllib.request.urlopen(REAL + "/slots", timeout=5) as r:
            return not any(s.get("is_processing") for s in json.loads(r.read()))
    except Exception:  # noqa: BLE001
        return False


class H(BaseHTTPRequestHandler):
    protocol_version = "HTTP/1.1"

    def log_message(self, *a):
        pass

    def _log(self, body: bytes):
        row = {"t": time.time(), "method": self.command, "path": self.path, "ctype": self.headers.get("Content-Type"),
               "sha": hashlib.sha256(body).hexdigest(), "body_b64": base64.b64encode(body).decode()}
        with LOCK, open(REQLOG, "a") as f:
            f.write(json.dumps(row) + "\n")

    def _send(self, status, ctype, body: bytes):
        self.send_response(status)
        self.send_header("Content-Type", ctype)
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def do_GET(self):
        self._log(b"")
        if self.path == "/health":
            if os.path.exists(RESP + ".health_down"):
                return self._send(503, "application/json; charset=utf-8", b'{"error":{"code":503,"message":"Loading model"}}')
            return self._send(200, "application/json; charset=utf-8", b'{"status":"ok"}')
        self._send(404, "text/plain", b"nope")

    def do_POST(self):
        n = int(self.headers.get("Content-Length") or 0)
        body = self.rfile.read(n)
        self._log(body)
        sha = hashlib.sha256(body).hexdigest()
        if MODE == "replay":
            r = TABLE.get(sha)
            if r is None:
                return self._send(599, "text/plain", b"MISS " + sha.encode())
            if r.get("action") == "close":
                self.close_connection = True
                self.connection.shutdown(2)
                return
            return self._send(r["status"], r["ctype"], base64.b64decode(r["body_b64"]))
        for _ in range(240):  # record: wait for the one slot to be idle (max ~2 min)
            if slot_idle() and (time.sleep(0.5) or slot_idle()):
                break
            time.sleep(0.5)
        req = urllib.request.Request(REAL + self.path, data=body, method="POST",
                                     headers={"Content-Type": "application/json"})
        try:
            with urllib.request.urlopen(req, timeout=60) as r:
                st, ct, rb = r.status, r.headers.get("Content-Type"), r.read()
        except urllib.error.HTTPError as e:
            st, ct, rb = e.code, e.headers.get("Content-Type"), e.read()
        except Exception as e:  # noqa: BLE001
            return self._send(599, "text/plain", f"record failed {e!r}".encode())
        with LOCK, open(RESP, "a") as f:
            f.write(json.dumps({"sha": sha, "status": st, "ctype": ct, "body_b64": base64.b64encode(rb).decode(),
                                "src": "llama-server"}) + "\n")
        self._send(st, ct, rb)


ThreadingHTTPServer(("127.0.0.1", PORT), H).serve_forever()
