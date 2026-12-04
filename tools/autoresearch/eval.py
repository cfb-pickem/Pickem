#!/Users/Agent/cfb-pickem/server/.venv/bin/python3 -I
"""
IMMUTABLE GRADER for the Picky autoresearch ratchet loop (program.md). The loop never edits this file:
run_loop.py chmods it 444, pins its sha256 at the start of a run and re-checks it before every keep.

  eval.py --set dev     [--ref SHA] [--runs N] [--ids a,b] [--dir DIR] [--out res.json] [--timeout-min M]
  eval.py --set heldout [--ref SHA] [--runs N]                         [--out res.json] [--timeout-min M]

What it runs: the existing real-traffic replay (server/real_replay.py `run`) on the fixtures in DIR
(dev: the loop's nightly snapshot of eval/replay/fixtures-*.json = the real-day fixtures + the flub
never-twice set; heldout: <private>/autoresearch/heldout, which the loop's editor can't read). The
candidate's code (--ref) runs in a side sidecar (eval/genius/side.sh: temp state, PICKY_GROUP_EXAM=1,
so every model call goes through ollama_gate and a live text preempts it), inside the shared exam lock
(/tmp/picky-exam.lock: one runner at a time). The replay/grading code itself comes from a frozen
worktree of GRADER_REF, so a candidate can't change how it's graded.

Prints (last lines, one "key: value" each):
  metric: <mean per-run pass rate>   (PASS + XPASS) / n, the replay's own pass rate
  metric_std, runs, n, passes_per_run
  flub_fixed_pass: <rate> (k/m)      fixed never-twice flubs passing (majority); the loop's hard guardrail
  flub_fixed_failing: ids
  p50_s, p95_s, errors, failing (majority-failing ids), sha, fixtures_sha256, report
--out writes the same as JSON plus per-fixture {status, votes}.
"""
from __future__ import annotations

import argparse
import hashlib
import json
import os
import re
import signal
import statistics
import subprocess
import sys
import time
from pathlib import Path

REPO = Path("/Users/Agent/cfb-pickem")
PY = "/Users/Agent/cfb-pickem/server/.venv/bin/python3"
PRIVATE = Path("/Users/Agent/cfb-pickem-private")
DIRS = {"dev": PRIVATE / "autoresearch" / "dev", "heldout": PRIVATE / "autoresearch" / "heldout"}
GRADER_REF = "f9cfcad"  # real_replay.py + eval/checks + eval/truth as of the harness commit (== main c5d5606's)
GRADER_WT = Path(f"/private/tmp/picky-ar-grader-{GRADER_REF}")
LOCK = "/tmp/picky-exam.lock"
PORT = 8809  # not picky-night's 8807
PASSING = {"PASS", "XPASS"}


def sh(*a, **k):
    return subprocess.run(list(a), capture_output=True, text=True, **k)


def grader_worktree() -> Path:
    if not (GRADER_WT / "server" / "real_replay.py").exists():
        sh("git", "-C", str(REPO), "worktree", "prune")
        r = sh("git", "-C", str(REPO), "worktree", "add", "-q", "--detach", str(GRADER_WT), GRADER_REF)
        if r.returncode:
            raise SystemExit(f"grader worktree: {r.stderr.strip()}")
    for d in ("cache", ".venv"):
        p = GRADER_WT / "server" / d
        if not p.exists():
            p.symlink_to(REPO / "server" / d)
    return GRADER_WT


def fixtures(d: Path) -> list[dict]:
    out = []
    for p in sorted(d.glob("fixtures-*.json")):
        out += json.loads(p.read_text())
    return out


def fixtures_sha(d: Path) -> str:
    h = hashlib.sha256()
    for p in sorted(d.glob("fixtures-*.json")):
        h.update(p.name.encode() + b"\0" + p.read_bytes())
    return h.hexdigest()[:16]


def cleanup(child_pid: int) -> None:
    """After a timeout: the replay's side sidecar (own session, on PORT) and its throwaway worktree."""
    pids = sh("/usr/sbin/lsof", "-ti", f"tcp:{PORT}", "-sTCP:LISTEN").stdout.split()
    for p in pids:
        try:
            os.kill(int(p), signal.SIGTERM)
        except (ProcessLookupError, ValueError):
            pass
    wt = Path(f"/private/tmp/picky-wt-replay-{child_pid}")
    if wt.exists():
        sh("git", "-C", str(REPO), "worktree", "remove", "--force", str(wt))


def inner(a) -> int:
    """Holds the exam lock (lockf re-exec'd us): one replay run with a strict timeout."""
    wt = grader_worktree()
    d = Path(a.dir)
    out = Path(a.out_raw)
    cmd = [PY, "-I", str(wt / "server" / "real_replay.py"), "run", "--ref", a.ref, "--port", str(PORT),
           "--out", str(out)]
    if a.runs > 1:
        cmd += ["--runs", str(a.runs)]
    if a.ids:
        cmd += ["--ids", a.ids]
    env = dict(os.environ, PICKY_REPLAY_LOCKED="1", PICKY_REPLAY_DIR=str(d))
    env.pop("PICKY_NONBOOSTER_JOB", None)
    log = open(a.log, "a") if a.log else None
    p = subprocess.Popen(cmd, env=env, stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True,
                         start_new_session=True)
    deadline = time.time() + a.timeout_min * 60
    report = ""
    try:
        import selectors
        sel = selectors.DefaultSelector()
        sel.register(p.stdout, selectors.EVENT_READ)
        while True:
            if time.time() > deadline:
                raise subprocess.TimeoutExpired(cmd, a.timeout_min * 60)
            if not sel.select(timeout=5):
                if p.poll() is not None:
                    break
                continue
            line = p.stdout.readline()
            if not line:
                if p.poll() is not None:
                    break
                continue
            if log:
                log.write(line)
                log.flush()
            m = re.match(r"report: (\S+)", line)
            if m:
                report = m.group(1)
        p.wait(30)
    except subprocess.TimeoutExpired:
        os.killpg(p.pid, signal.SIGTERM)
        time.sleep(3)
        try:
            os.killpg(p.pid, signal.SIGKILL)
        except ProcessLookupError:
            pass
        cleanup(p.pid)
        print(f"TIMEOUT after {a.timeout_min} min", flush=True)
        return 124
    Path(str(out) + ".report").write_text(report)
    return p.returncode


def pct(xs: list[float], q: float) -> float:
    if not xs:
        return 0.0
    xs = sorted(xs)
    return round(xs[min(len(xs) - 1, int(q * len(xs)))], 1)


def main(argv=None) -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--set", choices=sorted(DIRS), default="dev")
    ap.add_argument("--dir", default="", help="fixtures dir (default: the set's dir)")
    ap.add_argument("--ref", default="HEAD")
    ap.add_argument("--runs", type=int, default=1)
    ap.add_argument("--ids", default="")
    ap.add_argument("--out", default="")
    ap.add_argument("--log", default="", help="append the replay's own output here (run.log)")
    ap.add_argument("--timeout-min", type=float, default=75.0, help="strict, per eval, once the lock is held")
    ap.add_argument("--lock-wait-min", type=float, default=150.0)
    ap.add_argument("--inner", action="store_true", help=argparse.SUPPRESS)
    ap.add_argument("--out-raw", default="", help=argparse.SUPPRESS)
    a = ap.parse_args(argv)
    a.dir = a.dir or str(DIRS[a.set])
    if a.inner:
        return inner(a)

    d = Path(a.dir)
    fx = {f["id"]: f for f in fixtures(d)}
    if a.ids:
        fx = {k: v for k, v in fx.items() if k in set(a.ids.split(","))}
    if not fx:
        print("no fixtures")
        return 2
    # resolve the ref here: the replay makes its worktree from the main repo, where HEAD is main's
    ref = sh("git", "rev-parse", a.ref, cwd=os.getcwd()).stdout.strip() or a.ref
    raw = Path(f"/private/tmp/picky-ar-eval-{os.getpid()}.json")
    argv2 = ["--inner", "--set", a.set, "--dir", a.dir, "--ref", ref, "--runs", str(a.runs), "--ids", a.ids,
             "--out-raw", str(raw), "--timeout-min", str(a.timeout_min), "--log", a.log]
    t0 = time.time()
    rc = subprocess.call(["/usr/bin/lockf", "-t", str(int(a.lock_wait_min * 60)), LOCK, PY, "-I",
                          str(Path(__file__).resolve())] + argv2)
    secs = round(time.time() - t0)
    if rc == 75:
        print(f"LOCK: exam lock busy for {a.lock_wait_min} min")
        print("metric: nan")
        return 75
    if rc != 0 or not raw.exists():
        print(f"EVAL FAILED rc={rc}")
        print("metric: nan")
        return rc or 1
    res = json.loads(raw.read_text())
    report = Path(str(raw) + ".report").read_text().strip()
    raw.unlink(missing_ok=True)
    Path(str(raw) + ".report").unlink(missing_ok=True)

    status = res["status_by_id"]
    votes = res.get("votes") or {}
    n = len(status)
    k = max([len(v) for v in votes.values()] or [1])
    if votes and k > 1:
        per_run = [sum(1 for i in status if len(votes.get(i, "")) > r and votes[i][r] == "P") for r in range(k)]
    else:
        per_run = [sum(1 for s in status.values() if s in PASSING)]
    rates = [p / n for p in per_run]
    metric = statistics.mean(rates)
    std = statistics.stdev(rates) if len(rates) > 1 else 0.0
    fixed = [i for i, f in fx.items() if f.get("src") == "flub" and not (f.get("expect") or {}).get("expected_fail")
             and i in status]
    fixed_fail = sorted(i for i in fixed if status[i] not in PASSING)
    secs_l, errors = [], 0
    if report and Path(report).exists():
        rows = json.loads(Path(report).read_text()).get("rows") or []
        secs_l = [r["secs"] for r in rows if r.get("secs") is not None]
        errors = sum(1 for r in rows if (r.get("reply") or "").startswith("[ERROR"))
    out = {
        "metric": round(metric, 4), "metric_std": round(std, 4), "runs": k, "n": n, "passes_per_run": per_run,
        "flub_fixed_pass": round((len(fixed) - len(fixed_fail)) / len(fixed), 4) if fixed else 1.0,
        "flub_fixed": f"{len(fixed) - len(fixed_fail)}/{len(fixed)}", "flub_fixed_failing": fixed_fail,
        "p50_s": pct(secs_l, 0.5), "p95_s": pct(secs_l, 0.95), "errors": errors,
        "failing": sorted(i for i, s in status.items() if s not in PASSING),
        "sha": res.get("sha") or ref[:7], "ref": ref, "set": a.set, "fixtures_sha256": fixtures_sha(d),
        "eval_s": secs, "report": report,
        "fixtures": {i: {"status": status[i], "votes": votes.get(i, "")} for i in status},
        "failed_checks": res.get("failed") or {},
    }
    if a.out:
        Path(a.out).write_text(json.dumps(out, indent=1))
    for key in ("metric", "metric_std", "runs", "n", "passes_per_run"):
        print(f"{key}: {out[key]}")
    print(f"flub_fixed_pass: {out['flub_fixed_pass']} ({out['flub_fixed']})")
    print(f"flub_fixed_failing: {','.join(fixed_fail) or '-'}")
    for key in ("p50_s", "p95_s", "errors", "eval_s", "sha", "fixtures_sha256", "report"):
        print(f"{key}: {out[key]}")
    print(f"failing: {','.join(out['failing']) or '-'}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
