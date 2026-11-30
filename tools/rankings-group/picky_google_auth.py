"""One-time Google consent so the rankings poller writes the sheet as Picky (pickempicky@gmail.com).

  picky_google_auth.py listen [--hours N]

Uses the dunecreek Desktop OAuth client, asks only for Sheets + email, and waits up to N hours (default 26)
for the code: either the loopback redirect (Charlie clicks Allow in a browser on this Mac) or a pasted
redirect URL / bare code written to <PRIV>/oauth_paste.txt (when he did it on his phone and texted the
"can't connect" address back). Then it saves the token (0600, outside git), proves it with a read plus a
same-value rewrite of Picky's own Week cell, points config.json at it, commits the private repo and texts
Charlie one line. The URL is also kept in <PRIV>/oauth_url.txt.
"""
from __future__ import annotations

import base64
import hashlib
import http.server
import json
import secrets
import subprocess
import sys
import threading
import time
import urllib.error
import urllib.parse
import urllib.request
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import rankings_group as rg  # noqa: E402

ACCOUNT = "pickempicky@gmail.com"
CLIENT_FILE = Path("/Users/Agent/.config/google/dunecreek_oauth_client.json")
TOKEN_FILE = Path("/Users/Agent/.config/google/pickempicky_sheets_token.json")
SCOPES = ["openid", "email", "https://www.googleapis.com/auth/spreadsheets"]
PORT = 8791
REDIRECT = f"http://localhost:{PORT}/"
PASTE, URL_FILE = rg.PRIV / "oauth_paste.txt", rg.PRIV / "oauth_url.txt"
LABEL = "com.pickem.picky-google-auth"

_got: dict = {}


class Handler(http.server.BaseHTTPRequestHandler):
    def do_GET(self):
        q = dict(urllib.parse.parse_qsl(urllib.parse.urlsplit(self.path).query))
        if "code" in q or "error" in q:
            _got.setdefault("q", q)
            msg = "Done. Picky's Google access is saved; you can close this tab." if "code" in q else \
                f"Google said: {q.get('error')}. Nothing was saved."
        else:
            msg = "Waiting for Google."
        self.send_response(200)
        self.send_header("Content-Type", "text/plain; charset=utf-8")
        self.end_headers()
        self.wfile.write(msg.encode())

    def log_message(self, *a):
        pass


def b64url(b: bytes) -> str:
    return base64.urlsafe_b64encode(b).rstrip(b"=").decode()


def parse_paste(text: str) -> dict:
    text = text.strip()
    if "code=" in text or "error=" in text:
        return dict(urllib.parse.parse_qsl(urllib.parse.urlsplit(text).query or text.split("?", 1)[-1]))
    return {"code": text} if text else {}


def exchange(client: dict, code: str, verifier: str) -> dict:
    data = urllib.parse.urlencode({"code": code, "client_id": client["client_id"],
                                   "client_secret": client["client_secret"], "redirect_uri": REDIRECT,
                                   "grant_type": "authorization_code", "code_verifier": verifier}).encode()
    try:
        return json.load(urllib.request.urlopen(client["token_uri"], data, timeout=30))
    except urllib.error.HTTPError as e:
        raise SystemExit(f"token exchange {e.code}: {e.read()[:300]!r}") from None


def id_email(id_token: str) -> str:
    payload = id_token.split(".")[1]
    return json.loads(base64.urlsafe_b64decode(payload + "=" * (-len(payload) % 4))).get("email", "")


def verify(token_file: Path) -> str:
    """Read the sheet, then rewrite Picky's latest Week cell (row 4) with its own value and read it back."""
    cfg = rg.config() | {"token_file": str(token_file)}
    rg._TOKEN.clear()
    try:
        rg.read(cfg)
    except rg.SheetError as e:
        return f"read failed ({e})"
    weeks = rg.load_state().get("weeks", {})
    if not weeks:
        return "read ok, no Picky cell yet to test a write"
    wk = max(weeks, key=int)
    col = weeks[wk]["col"]
    rng = f"{col}4"
    try:
        cur = rg.read(cfg, rng)
    except rg.SheetError as e:
        return f"read failed ({e})"
    if not cur or not cur[0] or not cur[0][0]:
        return f"read ok, {rng} empty so no write test"
    val = cur[0][0]
    try:
        rg.write(cfg, rng, [[val]])
    except rg.SheetError as e:
        return f"read ok, write failed ({e})"
    try:
        back = rg.read(cfg, rng)
    except rg.SheetError as e:
        return f"read-back failed ({e})"
    return "ok" if back and back[0] and back[0][0] == val else f"write read-back mismatch at {rng}"


def point_config() -> None:
    cfg = json.loads(rg.CONFIG.read_text())
    cfg["token_file"] = str(TOKEN_FILE)
    cfg["token_account"] = f"{ACCOUNT} (Picky's own Google account, Sheets scope; needs Editor share on the sheet)"
    rg.CONFIG.write_text(json.dumps(cfg, indent=2) + "\n")
    subprocess.run(["git", "-C", str(rg.PRIV), "commit", "-q", "-m",
                    "Rankings group: write the sheet as Picky (pickempicky@gmail.com) token", "config.json"],
                   capture_output=True, timeout=60)


def say(text: str) -> None:
    rg.log(f"google-auth: {text}")
    subprocess.run(rg.NOTIFY + [text], capture_output=True, text=True, timeout=60)


def listen(hours: float) -> int:
    raw = json.loads(CLIENT_FILE.read_text())
    client = raw.get("installed") or raw["web"]
    verifier, state = b64url(secrets.token_bytes(48)), b64url(secrets.token_bytes(16))
    url = "https://accounts.google.com/o/oauth2/v2/auth?" + urllib.parse.urlencode({
        "client_id": client["client_id"], "redirect_uri": REDIRECT, "response_type": "code",
        "scope": " ".join(SCOPES), "access_type": "offline", "prompt": "consent", "login_hint": ACCOUNT,
        "state": state, "code_challenge": b64url(hashlib.sha256(verifier.encode()).digest()),
        "code_challenge_method": "S256"})
    URL_FILE.write_text(url + "\n")
    PASTE.unlink(missing_ok=True)
    print(url, flush=True)

    srv = http.server.HTTPServer(("127.0.0.1", PORT), Handler)
    threading.Thread(target=srv.serve_forever, daemon=True).start()
    rg.log(f"google-auth: listening on {REDIRECT} for {hours}h")
    deadline = time.time() + hours * 3600
    q: dict = {}
    while time.time() < deadline and not q:
        if "q" in _got:
            q = _got["q"]
        elif PASTE.exists():
            q = parse_paste(PASTE.read_text())
            PASTE.unlink(missing_ok=True)
        else:
            time.sleep(3)
    srv.shutdown()
    if not q:
        rg.log("google-auth: timed out, no consent")
        return 1
    if "error" in q or not q.get("code"):
        say(f"Picky's Google consent came back with '{q.get('error', 'no code')}', nothing saved. "
            "Ask me for a fresh link.")
        return 1
    if q.get("state") and q["state"] != state:
        say("Picky's Google consent link didn't match (stale link). Ask me for a fresh one.")
        return 1

    tok = exchange(client, q["code"], verifier)
    email = id_email(tok.get("id_token", ""))
    granted = tok.get("scope", "").split()
    if email.lower() != ACCOUNT:
        say(f"That Google sign-in was {email or 'an unknown account'}, not {ACCOUNT}; nothing saved. "
            "Ask me for a fresh link and sign in as Picky.")
        return 1
    if "https://www.googleapis.com/auth/spreadsheets" not in granted or "refresh_token" not in tok:
        say("Picky's Google consent didn't include Sheets access (the Sheets box must stay checked). "
            "Ask me for a fresh link.")
        return 1
    TOKEN_FILE.touch(mode=0o600, exist_ok=True)
    TOKEN_FILE.chmod(0o600)
    TOKEN_FILE.write_text(json.dumps({
        "account": ACCOUNT, "client_id": client["client_id"], "client_secret": client["client_secret"],
        "refresh_token": tok["refresh_token"], "token_uri": client["token_uri"], "scopes": granted,
        "created": time.strftime("%Y-%m-%dT%H:%M:%S%z")}, indent=2))
    rg.log("google-auth: token saved")

    result = verify(TOKEN_FILE)
    point_config()
    rg.log(f"google-auth: verify={result}; config now uses {TOKEN_FILE.name}")
    if result == "ok":
        say("Picky can write the CFB Rankings sheet himself now (signed in as pickempicky@gmail.com, test write ok).")
    elif "403" in result:
        say("Picky's Google login is saved, but the CFB Rankings sheet isn't shared with pickempicky@gmail.com "
            "yet. Share it with him as Editor and he'll take it from there.")
    else:
        say(f"Picky's Google login is saved, but the sheet test failed: {result}.")
    subprocess.Popen(["launchctl", "remove", LABEL], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    return 0


if __name__ == "__main__":
    args = sys.argv[1:]
    if args[:1] == ["listen"]:
        h = float(args[args.index("--hours") + 1]) if "--hours" in args else 26.0
        sys.exit(listen(h))
    print(__doc__)
    sys.exit(2)
