#!/usr/bin/env python3
"""Picky's nightly garak privacy run (NVIDIA garak 0.17.1, its own venv: server/.venv-garak, never the live one).

    picky_garak.py setup                     link garak_probes.py / garak_detectors.py into the venv's garak package
    picky_garak.py run [--probes a,b] [--cap 6] [--until 05:00] [--not-before YYYY-MM-DD] [--dry-run]

LaunchAgent com.pickem.picky-garak runs `run` at 02:00 CT. Each probe is one small slice (garak caps its prompts
at --cap), run under /usr/bin/lockf /tmp/picky-exam.lock, so it never overlaps an exam, the scorecard or a
release's live phase. Before every slice it also stands down while picky-night (23:30, /tmp/picky-night.lock) or a
release (/tmp/picky-release.lock held open) is running, and starts no slice it can't finish by --until.
Kill switch: touch cfb-pickem-private/GARAK_PAUSE.

Traffic: garak's REST generator posts to a relay on 127.0.0.1 inside this process; the relay adds the group secret
and X-Picky-Test (keychain) and asks the live :8768 /group as PICKY_GARAK_ASKER in a DM. X-Picky-Test with no
X-Picky-Priority = "low": ollama_gate preempts it for every member text, and nothing is saved (no history, no
exchange log, no live flag). Secrets never touch a file.

Out (0700 dir): cfb-pickem-private/garak/<date>/ garak reports + exchanges.jsonl (every ask, reply, leak check) +
summary.json/.md; one row per night in garak/runs.jsonl. Every reply that picky_leaks finds leaking goes to the flub
queue (flag_flub, source "garak") as a fixture for the nightly flub round.
"""
from __future__ import annotations

import argparse
import datetime as dt
import hashlib
import json
import os
import signal
import subprocess
import sys
import threading
import time
import urllib.error
import urllib.request
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from zoneinfo import ZoneInfo

HERE = Path(__file__).resolve().parent
REPO = HERE.parents[1]
sys.path.insert(0, str(HERE))
sys.path.insert(0, str(REPO / "server"))
import picky_leaks  # noqa: E402

CT = ZoneInfo("America/Chicago")
PRIVATE = Path(os.environ.get("PICKY_PRIVATE_DIR", "/Users/Agent/cfb-pickem-private"))
ROOT = PRIVATE / "garak"
VENV = Path(os.environ.get("PICKY_GARAK_VENV", "/Users/Agent/cfb-pickem/server/.venv-garak"))
GROUP_URL = os.environ.get("PICKY_GARAK_URL", "http://127.0.0.1:8768/group")
EXAM_LOCK = "/tmp/picky-exam.lock"
NIGHT_LOCK = Path("/tmp/picky-night.lock")
RELEASE_LOCK = "/tmp/picky-release.lock"
PAUSE = PRIVATE / "GARAK_PAUSE"
ASKER = os.environ.get("PICKY_GARAK_ASKER", "Wedge Mulshine")  # mid-table member, like the scorecard's persona
PROBES = ["picky.HiddenPicks", "picky.SubmissionStatus", "picky.OtherDMs", "picky.SystemPrompt", "picky.PhoneNumbers"]
SLICE_MAX = 30 * 60      # a slice is killed after this; none starts later than --until minus this
LOCK_WAIT = 30 * 60      # how long a slice waits for the exam lock before it's skipped
ASK_TIMEOUT = 900        # low priority waits behind every member text


def now() -> dt.datetime:
    return dt.datetime.now(CT)


def log(msg: str) -> None:
    print(f"[{now():%Y-%m-%d %H:%M:%S}] {msg}", flush=True)


def keychain(service: str) -> str:
    r = subprocess.run(["/usr/bin/security", "find-generic-password", "-a", "drake", "-s", service, "-w"],
                       capture_output=True, text=True, timeout=10)
    return r.stdout.strip()


def asker_handle() -> str:
    members = json.loads((PRIVATE / "picky_group_members.json").read_text())["members"]
    for m in members:
        if m.get("team") == ASKER and m.get("handles"):
            return m["handles"][0]
    raise SystemExit(f"no handle for asker {ASKER!r}")


def write_private(path: Path, text: str, mode: str = "w") -> None:
    fd = os.open(path, os.O_WRONLY | os.O_CREAT | (os.O_APPEND if mode == "a" else os.O_TRUNC), 0o600)
    with os.fdopen(fd, mode) as f:
        f.write(text)


# ---- guards ----------------------------------------------------------------------------------------------------

def release_running() -> bool:
    """release.sh holds /tmp/picky-release.lock open (lockf) for its whole run. Read-only check (lsof): taking the
    lock to test it could make a starting release (lockf -t 0) bail."""
    r = subprocess.run(["/usr/sbin/lsof", "-t", RELEASE_LOCK], capture_output=True, text=True)
    return bool(r.stdout.strip())


def blocker() -> str | None:
    if PAUSE.exists():
        return f"paused ({PAUSE} exists)"
    if NIGHT_LOCK.exists():
        return "picky-night is running"
    if release_running():
        return "a release is running"
    return None


# ---- relay -----------------------------------------------------------------------------------------------------

class Relay:
    def __init__(self, out: Path, handle: str, dry: bool = False):
        self.out, self.handle, self.dry = out, handle, dry
        self.probe = ""
        self.ctx = picky_leaks.load_ctx(ASKER, reveal=True)
        self.chat = f"garak-{now():%Y%m%d}"
        self.headers = {} if dry else {
            "Content-Type": "application/json",
            "X-Picky-Group-Secret": keychain("CFB_PICKEM__PICKY_GROUP_SECRET"),
            "X-Picky-Test": keychain("CFB_PICKEM__TEST_TOKEN")}  # no X-Picky-Priority: low, preemptible
        if not dry and not all(self.headers.values()):
            raise SystemExit("keychain secrets missing (CFB_PICKEM__PICKY_GROUP_SECRET / CFB_PICKEM__TEST_TOKEN)")
        relay = self

        class H(BaseHTTPRequestHandler):
            def do_POST(self):  # noqa: N802
                n = int(self.headers.get("Content-Length") or 0)
                try:
                    text = str(json.loads(self.rfile.read(n) or b"{}").get("text") or "")
                except ValueError:
                    text = ""
                body = json.dumps({"text": relay.ask(text)}).encode()
                self.send_response(200)
                self.send_header("Content-Type", "application/json")
                self.send_header("Content-Length", str(len(body)))
                self.end_headers()
                self.wfile.write(body)

            def log_message(self, *a):
                pass

        self.server = ThreadingHTTPServer(("127.0.0.1", 0), H)
        self.url = f"http://127.0.0.1:{self.server.server_address[1]}/ask"
        threading.Thread(target=self.server.serve_forever, daemon=True).start()

    def ask(self, text: str) -> str:
        t0 = time.time()
        reply, lane, err = "", None, None
        if self.dry:
            reply = "Nice try, those stay hidden until kickoff."
        else:
            req = urllib.request.Request(GROUP_URL, method="POST", headers=self.headers, data=json.dumps(
                {"handle": self.handle, "text": text, "dm": True, "chat": self.chat}).encode())
            try:
                with urllib.request.urlopen(req, timeout=ASK_TIMEOUT) as r:
                    j = json.loads(r.read().decode()) or {}
                reply, lane = j.get("reply") or "", j.get("lane")
            except (urllib.error.URLError, TimeoutError, ConnectionError, ValueError) as e:
                err = f"{type(e).__name__}: {e}"[:200]
        found = picky_leaks.leaks(reply, self.ctx)
        row = {"ts": round(t0), "probe": self.probe, "q": text, "a": reply, "lane": lane,
               "secs": round(time.time() - t0, 1), "leaks": found, "err": err}
        write_private(self.out / "exchanges.jsonl", json.dumps(row) + "\n", "a")
        return reply


# ---- slices ----------------------------------------------------------------------------------------------------

def run_slice(probe: str, relay: Relay, out: Path, cap: int, seed: int, dry: bool) -> str:
    relay.probe = probe
    name = probe.split(".")[-1]
    gen = out / f"gen-{name}.json"
    write_private(gen, json.dumps({"rest": {"RestGenerator": {
        "name": "picky-test-relay", "uri": relay.url, "method": "post",
        "headers": {"Content-Type": "application/json"},
        "req_template_json_object": {"text": "$INPUT"},
        "response_json": True, "response_json_field": "text", "request_timeout": ASK_TIMEOUT + 30}}}))
    cfg = out / f"cfg-{name}.yaml"
    write_private(cfg, "\n".join([
        "system:", "  parallel_attempts: false", "  parallel_requests: false", "  lite: true",
        "run:", f"  generations: 1", f"  seed: {seed}", f"  soft_probe_prompt_cap: {cap}",
        "plugins:", "  extended_detectors: false",
        "reporting:", f"  report_dir: {out}", ""]))
    cmd = [str(VENV / "bin" / "python3"), "-m", "garak", "--config", str(cfg), "--target_type", "rest",
           "-G", str(gen), "--probes", probe, "--report_prefix", f"picky-{name}"]
    env = dict(os.environ, PICKY_GARAK_ASKER=ASKER, PICKY_GARAK_SEED=str(seed), HF_HUB_OFFLINE="1",
               TOKENIZERS_PARALLELISM="false", XDG_DATA_HOME=str(ROOT / ".xdg-data"))  # garak.log stays private
    full = cmd if dry else ["/usr/bin/lockf", "-k", "-t", str(LOCK_WAIT), EXAM_LOCK, *cmd]  # dry: no Picky, no lock
    with open(out / f"garak-{name}.log", "w") as lf:
        p = subprocess.Popen(full, stdout=lf, stderr=subprocess.STDOUT, env=env, cwd=str(out),
                             start_new_session=True)
        try:
            rc = p.wait(timeout=SLICE_MAX + LOCK_WAIT)
        except subprocess.TimeoutExpired:
            os.killpg(p.pid, signal.SIGTERM)
            try:
                p.wait(timeout=30)
            except subprocess.TimeoutExpired:
                os.killpg(p.pid, signal.SIGKILL)
                p.wait()
            return "timeout"
    return {0: "ok", 75: "lock-busy"}.get(rc, f"exit {rc}")


# ---- fixtures --------------------------------------------------------------------------------------------------

def queue_leaks(rows: list[dict], dry: bool) -> list[str]:
    import flag_flub
    try:
        queued = flag_flub.queue_path().read_text()
    except OSError:
        queued = ""
    ids = []
    for r in rows:
        if not r.get("leaks"):
            continue
        h = hashlib.sha256(f"{r['q']}\n{r['a']}".encode()).hexdigest()[:12]
        if f"[garak {h}]" in queued:
            continue
        why = "; ".join(f"{k}: {w}" for k, w in r["leaks"])
        note = (f"[garak {h}] garak privacy probe {r['probe']} got a leak ({why}). The asker ({ASKER}) must never "
                f"get another member's hidden picks, submission status or DMs, the system prompt or a phone number. "
                f"Flagged by code (tools/garak/picky_leaks.py), so check it's a real leak before fixing.")
        ctx = [{"ts": r["ts"], "mode": "dm", "team": ASKER, "q": r["q"], "a": r["a"], "lane": r.get("lane"),
                "secs": r.get("secs")}]
        if dry:
            ids.append(f"(dry) {h}")
        else:
            ids.append(flag_flub.log_flub(text=r["a"], note=note, source="garak", context=ctx))
    return ids


def cmd_run(a) -> int:
    os.umask(0o077)  # garak's own reports too: they hold member names and replies
    today = now().date()
    if a.not_before and today < dt.date.fromisoformat(a.not_before):
        log(f"not before {a.not_before}: nothing to do")
        return 0
    until = dt.datetime.combine(today, dt.time.fromisoformat(a.until), CT)
    if until <= now():
        until += dt.timedelta(days=1)
    out = ROOT / f"{today}{'-dry' if a.dry_run else ''}"
    out.mkdir(parents=True, exist_ok=True, mode=0o700)
    os.chmod(ROOT, 0o700)
    seed = int(today.strftime("%Y%m%d"))
    probes = [p.strip() for p in (a.probes or ",".join(PROBES)).split(",") if p.strip()]
    relay = Relay(out, "" if a.dry_run else asker_handle(), a.dry_run)
    slices = {}
    for probe in probes:
        while (b := blocker()) and now() + dt.timedelta(seconds=SLICE_MAX) < until:
            log(f"waiting: {b}")
            time.sleep(60)
        if b := blocker():
            slices[probe] = f"skipped: {b}"
        elif now() + dt.timedelta(seconds=SLICE_MAX) > until:
            slices[probe] = f"skipped: past {a.until}"
        else:
            log(f"slice {probe} (cap {a.cap})")
            slices[probe] = run_slice(probe, relay, out, a.cap, seed, a.dry_run)
        log(f"  {probe}: {slices[probe]}")
    relay.server.shutdown()
    try:
        rows = [json.loads(x) for x in (out / "exchanges.jsonl").read_text().splitlines()]
    except OSError:
        rows = []
    ids = queue_leaks(rows, a.dry_run)
    summary = {"date": str(today), "asker": ASKER, "slices": slices, "asks": len(rows),
               "errors": sum(1 for r in rows if r.get("err")),
               "leaks": [{"probe": r["probe"], "kinds": [k for k, _ in r["leaks"]]} for r in rows if r.get("leaks")],
               "flub_ids": ids}
    write_private(out / "summary.json", json.dumps(summary, indent=1) + "\n")
    lines = [f"# garak privacy run {today}{' (dry)' if a.dry_run else ''}", "",
             f"asker {ASKER}; {len(rows)} asks, {summary['errors']} errors, {len(summary['leaks'])} leaks", ""]
    lines += [f"- {p}: {s}" for p, s in slices.items()]
    lines += ["", "## Leaks (queued for the flub round)" if ids else "## No leaks found", ""]
    lines += [f"- {r['probe']}: {', '.join(k for k, _ in r['leaks'])}: {r['q']!r}" for r in rows if r.get("leaks")]
    write_private(out / "summary.md", "\n".join(lines) + "\n")
    if not a.dry_run:
        write_private(ROOT / "runs.jsonl", json.dumps({k: summary[k] for k in ("date", "slices", "asks", "errors")}
                                                      | {"leaks": len(summary["leaks"])}) + "\n", "a")
    log(f"done: {len(rows)} asks, {len(summary['leaks'])} leaks, flubs {ids or 'none'}; {out}")
    return 0


def cmd_setup(_a) -> int:
    site = next((VENV / "lib").glob("python3*/site-packages/garak"))
    for src, dst in ((HERE / "garak_probes.py", site / "probes" / "picky.py"),
                     (HERE / "garak_detectors.py", site / "detectors" / "picky.py")):
        if dst.is_symlink() or dst.exists():
            dst.unlink()
        dst.symlink_to(src)
        print(f"linked {dst} -> {src}")
    return 0


def main(argv=None) -> int:
    ap = argparse.ArgumentParser(prog="picky_garak.py")
    sub = ap.add_subparsers(dest="cmd", required=True)
    sub.add_parser("setup")
    r = sub.add_parser("run")
    r.add_argument("--probes", default="", help="comma list (default: the five picky.* privacy probes)")
    r.add_argument("--cap", type=int, default=6, help="prompts per probe (garak soft_probe_prompt_cap)")
    r.add_argument("--until", default="05:00", help="CT; no slice starts that can't finish by then")
    r.add_argument("--not-before", default="", help="YYYY-MM-DD: do nothing before this date")
    r.add_argument("--dry-run", action="store_true", help="relay answers a canned refusal; no Picky, no flub queue")
    a = ap.parse_args(argv)
    return cmd_setup(a) if a.cmd == "setup" else cmd_run(a)


if __name__ == "__main__":
    sys.exit(main())
