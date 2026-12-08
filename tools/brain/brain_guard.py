"""com.pickem.brain-guard (every 30 s): while Picky's brain is MiniCPM5, nothing may sit in Ollama next to it.

On the 16 GB Mac MiniCPM5 (llama-server, ~10 GB) and gemma (Ollama, ~7.5 GB) don't fit together. Every Picky
service points at the brain proxy, but anything that still calls Ollama directly (an eval sidecar with its own env,
the private-llm sub-agent, a script with a hard-coded gemma) would load gemma and push MiniCPM5 into swap. So: brain
= minicpm5 and Ollama has a model loaded -> unload it (keep_alive 0) and log who was connected to :11434.
brain = gemma -> does nothing.   Log: cfb-pickem/server/logs/brain-guard.log
  brain_guard.py [--dry-run]
"""
import json
import subprocess
import sys
import time
import urllib.request

STATE = "/Users/Agent/cfb-pickem-private/brain.json"
OLLAMA = "http://127.0.0.1:11434"
LOG = "/Users/Agent/cfb-pickem/server/logs/brain-guard.log"


def brain() -> str:
    try:
        return json.load(open(STATE)).get("brain") or "gemma"
    except (OSError, ValueError):
        return "gemma"


def ollama(path, body=None, timeout=5):
    req = urllib.request.Request(OLLAMA + path, data=None if body is None else json.dumps(body).encode(),
                                 headers={"Content-Type": "application/json"})
    with urllib.request.urlopen(req, timeout=timeout) as r:
        return json.loads(r.read() or b"{}")


def callers() -> str:
    r = subprocess.run(["/usr/sbin/lsof", "-nP", "-iTCP:11434", "-sTCP:ESTABLISHED", "-Fpc"], capture_output=True,
                       text=True)
    pids = {l[1:] for l in r.stdout.splitlines() if l.startswith("p")}
    out = []
    for pid in sorted(pids):
        cmd = subprocess.run(["/bin/ps", "-o", "command=", "-p", pid], capture_output=True, text=True).stdout.strip()
        if cmd and "ollama serve" not in cmd and "ollama runner" not in cmd:
            out.append(f"{pid}:{cmd[:160]}")
    return "; ".join(out) or "-"


def main() -> int:
    if brain() != "minicpm5":
        return 0
    try:
        loaded = [m["name"] for m in ollama("/api/ps").get("models", [])]
    except Exception:
        return 0  # Ollama down or busy: nothing loaded we can see
    if not loaded:
        return 0
    who = callers()
    for name in loaded:
        if "--dry-run" not in sys.argv:
            try:
                ollama("/api/generate", {"model": name, "keep_alive": 0}, timeout=30)
            except Exception as e:  # noqa: BLE001
                who += f" (unload error {e})"
        with open(LOG, "a") as f:
            f.write(f"{time.strftime('%Y-%m-%d %H:%M:%S')} unloaded {name} (brain=minicpm5); callers: {who}\n")
    return 0


if __name__ == "__main__":
    sys.exit(main())
