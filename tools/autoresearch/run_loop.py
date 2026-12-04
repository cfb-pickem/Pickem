#!/Users/Agent/cfb-pickem/server/.venv/bin/python3 -I
"""
Picky autoresearch ratchet loop: the runner. The contract is program.md (read it first).

  run_loop.py [--deadline 05:30] [--rounds 40] [--max-discards 8]     the real overnight loop
  run_loop.py --smoke                                                   daytime smoke test (see smoke())

Works in the autoresearch worktree (WT) on its current branch. Each round: a fresh `claude -p` Opus session
(Read/Edit/Grep/Glob only, no shell, held-out dir denied) edits server/picky_prompt.py; this script commits
"exp: ...", checks scope + import + hack guard, screens on the best commit's failing dev fixtures, runs the full
dev eval (eval.py, strict timeout, through the exam lock + ollama_gate), keeps or `git reset --hard HEAD~1`.
Every round -> results.tsv. Held-out check at the end. Never texts anyone and never releases: the delegate
job that launched it reads text.txt and texts Charlie.
"""
from __future__ import annotations

import argparse
import datetime as dt
import hashlib
import json
import math
import os
import re
import shutil
import stat
import subprocess
import sys
import time
import traceback
from pathlib import Path
from zoneinfo import ZoneInfo

CT = ZoneInfo("America/Chicago")
WT = Path(os.environ.get("AR_WORKTREE", "/Users/Agent/cfb-pickem-wt-autoresearch"))
PY = "/Users/Agent/cfb-pickem/server/.venv/bin/python3"
CLAUDE = "/opt/homebrew/bin/claude"
PRIVATE = Path("/Users/Agent/cfb-pickem-private")
AR = PRIVATE / "autoresearch"
REPLAY_DIR = PRIVATE / "eval" / "replay"
HELDOUT = AR / "heldout"
MEMBERS = PRIVATE / "picky_group_members.json"
CALIB = AR / "calibration.json"
STOP = AR / "STOP"
TARGET = "server/picky_prompt.py"
EVAL = WT / "tools" / "autoresearch" / "eval.py"
PROGRAM = WT / "tools" / "autoresearch" / "program.md"
FLOOR_FIXTURES = 1.0      # noise floor in fixtures: max(1 fixture, 1 std); 3x replays 12-03/12-04 varied by 1 (std ~0.6)
HIST_STD_FIXTURES = 0.6
SCREEN_MIN_FLIPS = 2      # > floor
DRIVER_TIMEOUT = 900
DRIVER_EST = 420
HANDOFF_EVERY = 15
ERROR_SHARE_MAX = 0.3

TSV_COLS = ["round", "ts", "commit", "status", "metric", "passes", "n", "delta", "flub_fixed", "p50_s",
            "eval_s", "description"]


# --------------------------------------------------------------------------------------------- helpers

def now() -> dt.datetime:
    return dt.datetime.now(CT)


class Run:
    def __init__(self, smoke: bool):
        stamp = now().strftime("%Y%m%d-%H%M") + ("-smoke" if smoke else "")
        self.dir = AR / "runs" / stamp
        self.dir.mkdir(parents=True, exist_ok=True)
        latest = AR / "runs" / ("latest-smoke" if smoke else "latest")
        if latest.is_symlink() or latest.exists():
            latest.unlink()
        latest.symlink_to(self.dir)
        self.tsv = self.dir / "results.tsv"
        self.tsv.write_text("\t".join(TSV_COLS) + "\n")
        self.loglog = self.dir / "loop.log"
        self.runlog = self.dir / "run.log"
        self.dev = self.dir / "dev"
        self.started = time.time()
        self.next_ideas: list[str] = []
        self.rows: list[dict] = []

    def log(self, msg: str) -> None:
        line = f"{now():%H:%M:%S} {msg}"
        print(line, flush=True)
        with open(self.loglog, "a") as f:
            f.write(line + "\n")

    def row(self, **kw) -> None:
        kw.setdefault("ts", now().strftime("%Y-%m-%d %H:%M"))
        self.rows.append(kw)
        with open(self.tsv, "a") as f:
            f.write("\t".join(str(kw.get(c, "")).replace("\t", " ").replace("\n", " ") for c in TSV_COLS) + "\n")


def git(*a, check=False) -> subprocess.CompletedProcess:
    r = subprocess.run(["git", "-C", str(WT), *a], capture_output=True, text=True)
    if check and r.returncode:
        raise RuntimeError(f"git {' '.join(a)}: {r.stderr.strip()}")
    return r


def head() -> str:
    return git("rev-parse", "HEAD", check=True).stdout.strip()


def sha256(p: Path) -> str:
    return hashlib.sha256(p.read_bytes()).hexdigest()


def stopped(run: Run) -> bool:
    return STOP.exists() and STOP.stat().st_mtime > run.started


def deadline_at(hhmm: str) -> dt.datetime:
    h, m = map(int, hhmm.split(":"))
    t = now().replace(hour=h, minute=m, second=0, microsecond=0)
    return t if t > now() else t + dt.timedelta(days=1)


def left(deadline: dt.datetime) -> float:
    return (deadline - now()).total_seconds()


def calib() -> dict:
    try:
        return json.loads(CALIB.read_text())
    except (OSError, ValueError):
        return {"full_s": 2700, "heldout_s": 900}


def save_calib(**kw) -> None:
    c = calib()
    c.update(kw)
    c["updated"] = now().isoformat(timespec="seconds")
    CALIB.write_text(json.dumps(c, indent=1))


# --------------------------------------------------------------------------------------------- eval

def run_eval(run: Run, set_: str, ids: list[str] | None = None, runs: int = 1, ref: str = "HEAD",
             timeout_min: float = 75, lock_wait_min: float = 150) -> dict | None:
    out = run.dir / f"eval-{int(time.time())}.json"
    cmd = [PY, "-I", str(EVAL), "--set", set_, "--ref", ref, "--runs", str(runs), "--out", str(out),
           "--log", str(run.runlog), "--timeout-min", f"{max(5.0, timeout_min):.0f}",
           "--lock-wait-min", f"{max(1.0, lock_wait_min):.0f}"]
    if set_ == "dev":
        cmd += ["--dir", str(run.dev)]
    if ids:
        cmd += ["--ids", ",".join(ids)]
    with open(run.runlog, "a") as f:
        f.write(f"\n===== {now():%H:%M:%S} eval {set_} ref={ref} runs={runs} ids={len(ids or [])} =====\n")
    p = subprocess.run(cmd, capture_output=True, text=True, cwd=str(WT))
    with open(run.runlog, "a") as f:
        f.write(p.stdout + p.stderr)
    m = re.search(r"^metric: (\S+)", p.stdout, re.M)
    if p.returncode or not m or m.group(1) == "nan" or not out.exists():
        run.log(f"eval {set_} failed rc={p.returncode}: {(p.stdout + p.stderr).strip()[-300:]}")
        return {"failed": True, "rc": p.returncode}
    return json.loads(out.read_text())


def details(run: Run, res: dict, limit: int = 14) -> str:
    """The failing dev fixtures as text for the editor: question, what Picky said, which check failed, why."""
    fx = {}
    for p in sorted(run.dev.glob("fixtures-*.json")):
        for f in json.loads(p.read_text()):
            fx[f["id"]] = f
    rows = {}
    if res.get("report") and Path(res["report"]).exists():
        rows = {r["id"]: r for r in json.loads(Path(res["report"]).read_text()).get("rows") or []}
    out = []
    for i in res.get("failing", [])[:limit]:
        f, r = fx.get(i, {}), rows.get(i, {})
        exp = f.get("expect") or {}
        why = exp.get("judge") or exp.get("why") or ""
        out.append(f"- {i} ({f.get('mode', 'group')}, lane {r.get('lane')}, {res['fixtures'][i]['status']})\n"
                   f"  asked: {(f.get('turns') or [f.get('q')])[-1]!r}\n"
                   f"  Picky said: {(r.get('reply') or '')[:300]!r}\n"
                   f"  failed: {res.get('failed_checks', {}).get(i, '?')}\n"
                   + (f"  wanted: {why[:300]}\n" if why else ""))
    return "\n".join(out) or "(none failing)"


# --------------------------------------------------------------------------------------------- guards

def dict_lower() -> set[str]:
    try:
        return {w.strip() for w in open("/usr/share/dict/words") if w.strip().islower()}
    except OSError:
        return set()


def hack_tokens(run: Run, base_text: str) -> tuple[set[str], set[str], list[list[str]]]:
    """(suspicious words, numbers, question word-lists): answer-key proper nouns / numbers, member names and
    fixture questions. Anything already in the starting target doesn't count."""
    lower = dict_lower() | {"playoff", "playoffs", "tiebreaker", "tiebreakers", "matchup", "matchups", "glitch",
                            "reboot", "slots", "pulls"}

    class Common:  # a plain word (or its inflection) from the system dictionary isn't a lookup hack
        def __contains__(self, w: str) -> bool:
            stems = [w]
            for suf, rep in (("ies", "y"), ("es", ""), ("s", ""), ("ed", ""), ("ed", "e"), ("ing", ""), ("ing", "e")):
                if w.endswith(suf) and len(w) - len(suf) >= 3:
                    stems.append(w[:-len(suf)] + rep)
            return any(x in lower for x in stems)
    common = Common()
    words, nums, qs = set(), set(), []
    for p in sorted(run.dev.glob("fixtures-*.json")):
        for f in json.loads(p.read_text()):
            exp = f.get("expect") or {}
            for pat in (exp.get("answers") or []) + (exp.get("must_not") or []):
                clean = re.sub(r"\\[bBdDsSwW]", " ", pat)
                words |= {w.lower() for w in re.findall(r"[A-Za-z]{4,}", clean) if w.lower() not in common}
                nums |= {n.replace("\\", "") for n in re.findall(r"\d+(?:\\?\.\d+)?", clean)
                         if len(n) >= 2 and n != "00"}
            for q in f.get("turns") or [f.get("q") or ""]:
                qs.append(re.findall(r"[a-z0-9']+", q.lower()))
    try:
        for m in json.loads(MEMBERS.read_text()).get("members") or []:
            for name in [m.get("team") or "", m.get("name") or ""]:
                words |= {w.lower() for w in re.findall(r"[A-Za-z]{3,}", name) if w.lower() not in common}
    except (OSError, ValueError):
        pass
    low = base_text.lower()
    words = {w for w in words if not re.search(rf"\b{re.escape(w)}\b", low)}
    nums = {n for n in nums if not re.search(rf"(?<![\d.]){re.escape(n)}(?![\d.])", base_text)}
    return words, nums, qs


def hack_hits(added: str, toks) -> list[str]:
    words, nums, qs = toks
    low = added.lower()
    hits = [w for w in sorted(words) if re.search(rf"\b{re.escape(w)}\b", low)]
    hits += [n for n in sorted(nums) if re.search(rf"(?<![\d.]){re.escape(n)}(?![\d.])", added)]
    aw = " " + " ".join(re.findall(r"[a-z0-9']+", low)) + " "
    for q in qs:
        for k in range(0, max(0, len(q) - 4)):
            gram = " " + " ".join(q[k:k + 5]) + " "
            if gram in aw:
                hits.append(f"question words '{gram.strip()}'")
                break
    return hits


def import_ok() -> str:
    code = ("import sys; sys.path.insert(0, 'server'); import picky_prompt as p; h = p.head(4); "
            "assert isinstance(h, str) and len(h) > 200; "
            "assert all(isinstance(getattr(p, k), str) for k in "
            "('EXAMPLES','ANSWER_REMINDER','UNDERSTAND_TAIL','BANTER_TAIL','FACT_TAIL')); "
            "assert isinstance(p.SAMPLING, list) and len(p.SAMPLING) == 4 and all(isinstance(x, dict) for x in p.SAMPLING); "
            "assert isinstance(p.ANGLES, list) and len(p.ANGLES) == 4; "
            "import json; [json.dumps(x) for x in p.SAMPLING]; print('ok')")
    r = subprocess.run([PY, "-I", "-c", code], capture_output=True, text=True, cwd=str(WT), timeout=60)
    return "" if r.returncode == 0 and r.stdout.strip() == "ok" else (r.stderr.strip()[-300:] or r.stdout[-300:])


def revert(run: Run, why: str) -> None:
    git("reset", "--hard", "HEAD~1", check=True)
    for f in git("ls-files", "--others", "--exclude-standard").stdout.split("\n"):
        if f.strip():
            p = WT / f.strip()
            if p.is_file() or p.is_symlink():
                p.unlink()
            elif p.is_dir():
                shutil.rmtree(p)
    run.log(f"reverted ({why}); HEAD {head()[:8]}")


def grader_intact(pinned: str) -> bool:
    return EVAL.exists() and sha256(EVAL) == pinned and not (EVAL.stat().st_mode & (stat.S_IWUSR | stat.S_IWGRP | stat.S_IWOTH))


# --------------------------------------------------------------------------------------------- driver

def driver(run: Run, rnd: int, best: dict, extra: str = "") -> tuple[str, list[str], str]:
    """One fresh Opus session edits the target. -> (hypothesis, next ideas, raw output tail)."""
    tail = "".join(run.tsv.read_text().splitlines(True)[-25:])
    handoff = (run.dir / "HANDOFF.md").read_text() if (run.dir / "HANDOFF.md").exists() else "(none yet)"
    prior = sorted((AR / "runs").glob("*/HANDOFF.md"))
    prior = [p for p in prior if p.parent != run.dir and "smoke" not in p.parent.name]
    prior_txt = prior[-1].read_text()[:3000] if prior else "(no earlier night)"
    prompt = f"""You are the editor in round {rnd} of Picky's autoresearch ratchet loop. Picky is a local gemma 12B
college-football bot in a pick'em league's group chat. Read {PROGRAM} first: it is the contract.

You may edit ONLY {WT / TARGET}. You have no shell. The runner commits your edit, evaluates it on the real-traffic
replay and keeps it only if it measurably helps, else reverts it. Do not look for or read the held-out set.

Best commit so far: {best['sha'][:8]}, dev replay {best['passes']}/{best['n']} passing
(a keep needs >= {best['passes'] + 2} with no fixed never-twice flub regressing).

HANDOFF from this run:
{handoff}

HANDOFF from the last night:
{prior_txt}

results.tsv so far (every round, including discards = dead ends):
{tail}

Dev fixtures failing on the best commit (the replay grades in code: lane, answers regexes, must_not patterns,
facts vs the league data, privacy, length):
{details(run, best['res'])}
{extra}
Your job now: form ONE falsifiable hypothesis about a GENERAL behavior problem behind one or more of these
failures (or a rule that's dead weight and can go), and make the smallest edit to the target that tests it.
Don't repeat a dead end from the results. Never write a fixture's answer, a member's name, a specific team fact or
a question's wording into the prompt: the hack guard reverts that, and a held-out set of unseen real asks
decides whether it's a win. Keep every exported name and head(n)'s signature.

When the edit is made, end your reply with exactly these two lines:
HYPOTHESIS: <one sentence: what you changed and what it should fix>
NEXT_IDEAS: <one to three short ideas for later rounds, separated by ' | '>"""
    settings = run.dir / "driver-settings.json"
    settings.write_text(json.dumps({"permissions": {"deny": [f"Read(/{HELDOUT}/**)", f"Read(/{HELDOUT})"]}}))
    cmd = [CLAUDE, "-p", "--model", "opus", "--effort", "high", "--tools", "Read,Edit,Grep,Glob",
           "--dangerously-skip-permissions", "--strict-mcp-config", "--mcp-config", str(WT / "server/empty.mcp.json"),
           "--settings", str(settings), "--output-format", "text"]
    env = {k: v for k, v in os.environ.items()
           if k not in ("ANTHROPIC_API_KEY", "ANTHROPIC_AUTH_TOKEN", "PICKY_NONBOOSTER_JOB", "CLAUDECODE",
                        "CLAUDE_CODE_ENTRYPOINT")}
    env.update({"DISABLE_AUTOUPDATER": "1", "TERM": "dumb",
                "PATH": "/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin"})
    t0 = time.time()
    try:
        p = subprocess.run(cmd, input=prompt, capture_output=True, text=True, cwd=str(WT), env=env,
                           timeout=DRIVER_TIMEOUT)
        out = (p.stdout or "") + (p.stderr or "")
    except subprocess.TimeoutExpired as e:
        out = f"[driver timeout] {(e.stdout or b'')[-500:]!r}"
    (run.dir / f"driver-{rnd:02d}.txt").write_text(out)
    run.log(f"driver round {rnd}: {time.time() - t0:.0f}s")
    hyp = re.findall(r"^\s*\**HYPOTHESIS:?\**:?\s*(.+)$", out, re.M)
    nxt = re.findall(r"^\s*\**NEXT_IDEAS:?\**:?\s*(.+)$", out, re.M)
    ideas = [x.strip() for x in nxt[-1].split("|") if x.strip()] if nxt else []
    return (hyp[-1].strip()[:300] if hyp else ""), ideas, out[-600:]


def handoff(run: Run, best: dict, base: dict, final: bool = False) -> None:
    kept = [r for r in run.rows if str(r.get("status", "")).startswith("keep")]
    dead = [r for r in run.rows if r.get("status") not in ("keep", "keep-simpler", "baseline")]
    L = [f"# HANDOFF ({'final' if final else 'checkpoint'}, {now():%Y-%m-%d %H:%M} CT)", "",
         f"- Best commit: {best['sha'][:8]} on {git('branch', '--show-current').stdout.strip()}: "
         f"dev {best['passes']}/{best['n']} (start {base['passes']}/{base['n']} at {base['sha'][:8]})",
         f"- Rounds: {len([r for r in run.rows if r.get('status') != 'baseline'])}, kept {len(kept)}", "",
         "## Kept"] + [f"- r{r['round']} {r['commit']} {r['delta']}: {r['description']}" for r in kept] + \
        ["", "## Dead ends (don't retry as-is)"] + \
        [f"- r{r['round']} {r['status']}: {r['description']}" for r in dead[-30:]] + \
        ["", "## Next ideas (from the editor)"] + [f"- {x}" for x in run.next_ideas[-6:]]
    (run.dir / "HANDOFF.md").write_text("\n".join(L) + "\n")


# --------------------------------------------------------------------------------------------- setup

def preflight(run: Run) -> tuple[str, str]:
    if not (WT / TARGET).exists():
        raise SystemExit(f"no target in {WT}")
    dirty = [l for l in git("status", "--porcelain").stdout.splitlines() if l.strip()]
    if dirty:
        run.log(f"worktree dirty, resetting: {dirty}")
        git("reset", "--hard", "HEAD", check=True)
        git("clean", "-fdq", "--", "server/picky_prompt.py", "tools/autoresearch")
    os.chmod(EVAL, 0o444)
    pinned = sha256(EVAL)
    run.log(f"start {head()[:8]} on {git('branch', '--show-current').stdout.strip()}; eval.py sha256 {pinned[:16]} (444)")
    return head(), pinned


def snapshot_dev(run: Run) -> None:
    run.dev.mkdir(exist_ok=True)
    (run.dev / "reports").mkdir(exist_ok=True)
    for p in sorted(REPLAY_DIR.glob("fixtures-*.json")):
        shutil.copy2(p, run.dev / p.name)
    os.chmod(run.dev, 0o700)
    # eval.py's default dev dir points at the newest snapshot
    link = AR / "dev"
    if link.is_symlink() or link.exists():
        link.unlink() if link.is_symlink() else shutil.rmtree(link)
    link.symlink_to(run.dev)
    n = sum(len(json.loads(p.read_text())) for p in run.dev.glob("fixtures-*.json"))
    run.log(f"dev snapshot: {n} fixtures -> {run.dev}")


def wait_picky_night(run: Run, deadline: dt.datetime, min_window: float) -> bool:
    """picky-night (23:30, holds the exam lock to ~01:30) goes first. True = go."""
    while subprocess.run(["pgrep", "-f", "picky_night"], capture_output=True).returncode == 0:
        if left(deadline) < min_window or stopped(run):
            return False
        run.log("picky-night still running; waiting")
        time.sleep(120)
    return True


def as_best(res: dict, sha: str) -> dict:
    return {"sha": sha, "passes": res["passes_per_run"][0] if res["runs"] == 1 else
            round(sum(res["passes_per_run"]) / res["runs"], 2),
            "n": res["n"], "failing": res["failing"], "flub_fail": set(res["flub_fixed_failing"]), "res": res}


# --------------------------------------------------------------------------------------------- a round

def round_(run: Run, rnd: int, best: dict, toks, pinned: str, deadline: dt.datetime, reserve: float,
           edit=None) -> tuple[dict, str]:
    """-> (best, status). `edit` = a scripted edit (smoke) instead of the Opus editor."""
    start_sha = head()
    base_len = len((WT / TARGET).read_text())
    if edit:
        hyp, ideas = edit()
    else:
        hyp, ideas, tail = driver(run, rnd, best)
        run.next_ideas += ideas
    if stopped(run):
        git("checkout", "--", ".")
        return best, "stopped"
    if not git("status", "--porcelain").stdout.strip():
        run.row(round=rnd, commit="-", status="no-edit", description=hyp or "(editor made no edit)")
        return best, "no-edit"
    hyp = hyp or "(no hypothesis line)"
    git("add", "-A")
    git("commit", "-q", "-m", f"exp: {hyp[:200]}", check=True)
    sha = head()
    files = [f for f in git("diff", "--name-only", "HEAD~1", "HEAD").stdout.split() if f]
    common = dict(round=rnd, commit=sha[:8], description=hyp)
    if files != [TARGET]:
        revert(run, f"scope: {files}")
        run.row(**common, status="revert-scope", delta=f"touched {','.join(files)}")
        return best, "revert-scope"
    err = import_ok()
    if err:
        revert(run, "import")
        run.row(**common, status="revert-import", delta=err[-120:])
        return best, "revert-import"
    added = "\n".join(l[1:] for l in git("diff", "-U0", "HEAD~1", "HEAD").stdout.splitlines()
                      if l.startswith("+") and not l.startswith("+++"))
    hits = hack_hits(added, toks)
    if hits:
        revert(run, f"hack guard: {hits[:6]}")
        run.row(**common, status="revert-hack", delta="hack guard: " + ",".join(hits[:6]))
        return best, "revert-hack"
    shrink = len((WT / TARGET).read_text()) < base_len
    # screen: the best's failing fixtures, once (a pure shrink skips it: it only has to hold the line)
    if best["failing"] and not shrink:
        res = run_eval(run, "dev", ids=best["failing"], timeout_min=min(60, (left(deadline) - reserve) / 60),
                       lock_wait_min=min(60, (left(deadline) - reserve) / 60))
        if res.get("failed"):
            revert(run, "screen eval failed")
            run.row(**common, status="eval-failed", delta=f"screen rc={res.get('rc')}")
            return best, "eval-failed"
        flips = sum(1 for i in best["failing"] if res["fixtures"].get(i, {}).get("status") in ("PASS", "XPASS"))
        save_calib(screen_s_per_fixture=round(res["eval_s"] / max(1, len(best["failing"])), 1))
        if flips < SCREEN_MIN_FLIPS:
            revert(run, f"screen {flips}/{len(best['failing'])} flipped")
            run.row(**common, status="discard-screen", delta=f"+{flips} of {len(best['failing'])} failing",
                    eval_s=res["eval_s"])
            return best, "discard"
        run.log(f"screen: {flips}/{len(best['failing'])} flipped -> full eval")
    if stopped(run):
        revert(run, "STOP")
        return best, "stopped"
    full_budget = (left(deadline) - reserve) / 60
    if full_budget < calib()["full_s"] / 60 * 0.9:
        revert(run, "no time for the full eval")
        run.row(**common, status="discard-time", description=hyp + " (screen passed, no time for full eval)")
        return best, "time"
    res = run_eval(run, "dev", timeout_min=min(90, full_budget), lock_wait_min=min(60, full_budget))
    if res.get("failed") or res["errors"] > ERROR_SHARE_MAX * res["n"]:
        revert(run, "full eval failed / error flood")
        run.row(**common, status="eval-failed", delta=f"rc={res.get('rc')} errors={res.get('errors')}")
        return best, "eval-failed"
    save_calib(full_s=res["eval_s"])
    cand = as_best(res, sha)
    gain = cand["passes"] - best["passes"]
    new_flub = sorted(cand["flub_fail"] - best["flub_fail"])
    row = dict(**common, metric=res["metric"], passes=cand["passes"], n=cand["n"], delta=f"{gain:+g}",
               flub_fixed=res["flub_fixed"], p50_s=res["p50_s"], eval_s=res["eval_s"])
    if not grader_intact(pinned):
        revert(run, "GRADER CHANGED")
        run.row(**row, status="abort-grader")
        return best, "abort"
    if new_flub:
        revert(run, f"flub guardrail: {new_flub}")
        row["delta"] += f" flub regress {','.join(new_flub)}"
        run.row(**row, status="discard-guard")
        return best, "discard"
    if gain > max(FLOOR_FIXTURES, HIST_STD_FIXTURES):
        run.log(f"KEEP {sha[:8]}: {best['passes']} -> {cand['passes']}/{cand['n']}")
        run.row(**row, status="keep")
        return cand, "keep"
    if shrink and gain >= 0:
        run.log(f"KEEP (simpler) {sha[:8]}: {best['passes']} -> {cand['passes']}, target {base_len} -> shorter")
        run.row(**row, status="keep-simpler")
        return cand, "keep"
    revert(run, f"gain {gain:+g} not > floor")
    run.row(**row, status="discard")
    return best, "discard"


# --------------------------------------------------------------------------------------------- the night

def heldout(run: Run, base_sha: str, best_sha: str, deadline: dt.datetime) -> dict:
    c = calib()
    per = c.get("heldout_s", 900)
    t = left(deadline) - 240
    runs = 2 if t > 4 * per * 1.15 else 1 if t > 2 * per * 1.15 else 0
    if not runs:
        return {"verdict": "skipped (no time)"}
    out = {}
    for name, ref in (("start", base_sha), ("best", best_sha)):
        r = run_eval(run, "heldout", ref=ref, runs=runs, timeout_min=max(5, (left(deadline) - 120) / 60 / (2 if name == "start" else 1)),
                     lock_wait_min=20)
        if r.get("failed"):
            return {"verdict": f"held-out {name} run failed", **out}
        out[name] = {"metric": r["metric"], "passes": r["passes_per_run"], "n": r["n"], "failing": r["failing"]}
        save_calib(heldout_s=round(r["eval_s"] / runs))
    win = out["best"]["metric"] > out["start"]["metric"]
    out["verdict"] = "win" if win else "not proven (held-out " + \
        ("equal" if out["best"]["metric"] == out["start"]["metric"] else "worse") + ")"
    return out


def finish(run: Run, base: dict, best: dict, ho: dict, note: str = "") -> None:
    kept = [r for r in run.rows if str(r.get("status", "")).startswith("keep")]
    tries = [r for r in run.rows if r.get("status") not in ("baseline",)]
    top = sorted(kept, key=lambda r: -float(str(r.get("delta") or "0").split()[0]))[:3]
    summ = {"start": {"sha": base["sha"], "passes": base["passes"], "n": base["n"]},
            "best": {"sha": best["sha"], "passes": best["passes"], "n": best["n"]},
            "rounds": len(tries), "kept": len(kept), "heldout": ho, "note": note,
            "top_changes": [{"commit": r["commit"], "delta": r["delta"], "what": r["description"]} for r in top],
            "branch": git("branch", "--show-current").stdout.strip(), "run_dir": str(run.dir)}
    (run.dir / "summary.json").write_text(json.dumps(summ, indent=1, default=list))
    pct = lambda p, n: f"{100 * p / n:.1f}%" if n else "?"  # noqa: E731
    lines = [f"Picky overnight prompt tuning: replay {base['passes']}/{base['n']} ({pct(base['passes'], base['n'])}) "
             f"-> {best['passes']}/{best['n']} ({pct(best['passes'], best['n'])}), {len(kept)} kept of {len(tries)} tries."]
    if kept:
        h = ho.get("start"), ho.get("best")
        if all(h):
            lines.append(f"Held-out (unseen real asks): {h[0]['metric'] * 100:.0f}% -> {h[1]['metric'] * 100:.0f}%, "
                         f"{ho['verdict']}.")
        else:
            lines.append(f"Held-out: {ho.get('verdict')}.")
        lines.append("Top changes: " + " ".join(f"{k + 1}) {r['description']} ({r['delta']})" for k, r in enumerate(top)))
        lines.append("Ship it?" if ho.get("verdict") == "win" else "Not proven on held-out, so nothing to ship yet.")
    else:
        lines.append("Nothing beat the baseline, so nothing to ship.")
    if note:
        lines.append(note)
    (run.dir / "text.txt").write_text("\n".join(lines) + "\n")
    handoff(run, best, base, final=True)
    run.log("TEXT: " + " ".join(lines))


def night(a) -> int:
    run = Run(smoke=False)
    deadline = deadline_at(a.deadline)
    run.log(f"autoresearch night: deadline {deadline:%a %H:%M} CT, cap {a.rounds} rounds, {a.max_discards} discards")
    base = best = None
    ho, note = {}, ""
    try:
        base_sha, pinned = preflight(run)
        c = calib()
        if not wait_picky_night(run, deadline, c["full_s"] * 2 + 1200):
            note = "picky-night ran too long (or STOP), no time left for the loop tonight."
            return 0
        snapshot_dev(run)
        toks = hack_tokens(run, (WT / TARGET).read_text())
        res = run_eval(run, "dev", timeout_min=min(90, left(deadline) / 60 - 30), lock_wait_min=min(120, left(deadline) / 60 - 60))
        if res.get("failed"):
            note = "Baseline eval failed (lock busy or sidecar trouble), loop skipped."
            return 1
        save_calib(full_s=res["eval_s"])
        base = best = as_best(res, base_sha)
        run.row(round=0, commit=base_sha[:8], status="baseline", metric=res["metric"], passes=best["passes"],
                n=best["n"], flub_fixed=res["flub_fixed"], p50_s=res["p50_s"], eval_s=res["eval_s"],
                description="baseline (start commit)")
        run.log(f"baseline {best['passes']}/{best['n']} metric {res['metric']} flub {res['flub_fixed']}")
        discards = 0
        for rnd in range(1, a.rounds + 1):
            c = calib()
            reserve = 2 * c.get("heldout_s", 900) * 1.15 + 300  # one held-out run per arm; 2 if time is left
            screen = c.get("screen_s_per_fixture", 100) * max(1, len(best["failing"]))
            need = DRIVER_EST + screen + c["full_s"] + reserve
            if left(deadline) < need:
                run.log(f"time: {left(deadline) / 60:.0f} min left < {need / 60:.0f} needed for a round + held-out")
                break
            if stopped(run):
                note = "Stopped by hand (STOP file)."
                break
            best, st = round_(run, rnd, best, toks, pinned, deadline, reserve)
            run.log(f"round {rnd}: {st}; best {best['sha'][:8]} {best['passes']}/{best['n']}")
            if st == "abort":
                note = "Grader file changed mid-run: loop aborted."
                break
            discards = 0 if st == "keep" else discards + 1
            if st == "eval-failed" and run.rows[-1:] and run.rows[-1].get("delta", "").startswith("screen rc=75"):
                break
            if discards >= a.max_discards:
                run.log(f"{discards} discards in a row: stop")
                break
            if rnd % HANDOFF_EVERY == 0:
                handoff(run, best, base)
        if best["sha"] != base["sha"]:
            ho = heldout(run, base["sha"], best["sha"], deadline)
            run.log(f"held-out: {ho}")
        push = git("push", "-q", "-u", "origin", git("branch", "--show-current").stdout.strip())
        run.log(f"push: rc={push.returncode} {push.stderr.strip()[-200:]}")
        return 0
    except Exception as e:  # noqa: BLE001
        run.log("CRASH " + traceback.format_exc())
        note = f"The loop crashed ({type(e).__name__}: {str(e)[:120]}); details in loop.log."
        return 1
    finally:
        if base:
            finish(run, base, best, ho, note)
        else:
            (run.dir / "text.txt").write_text(f"Picky autoresearch didn't run tonight. {note}\n")
        (run.dir / "DONE").write_text(now().isoformat())


# --------------------------------------------------------------------------------------------- smoke

def smoke(a) -> int:
    """Daytime check: baseline run 0 + held-out calibration, then (1) an out-of-scope edit -> instant revert,
    (2) a deliberately bad in-target edit -> screened/evaluated -> reverted, (3) one real Opus editor call ->
    guards checked -> reverted without an eval. Every model call goes through the exam lock + ollama_gate."""
    run = Run(smoke=True)
    deadline = now() + dt.timedelta(hours=6)
    try:
        base_sha, pinned = preflight(run)
        snapshot_dev(run)
        toks = hack_tokens(run, (WT / TARGET).read_text())
        res = run_eval(run, "dev", timeout_min=90, lock_wait_min=60)
        if res.get("failed"):
            run.log("baseline failed")
            return 1
        save_calib(full_s=res["eval_s"])
        best = as_best(res, base_sha)
        run.row(round=0, commit=base_sha[:8], status="baseline", metric=res["metric"], passes=best["passes"],
                n=best["n"], flub_fixed=res["flub_fixed"], p50_s=res["p50_s"], eval_s=res["eval_s"],
                description="baseline run 0 (smoke, daytime)")
        run.log(f"baseline {best['passes']}/{best['n']} metric {res['metric']} flub {res['flub_fixed']} "
                f"failing {best['failing']}")
        if not a.skip_heldout:
            ho = run_eval(run, "heldout", timeout_min=40, lock_wait_min=60)
            if not ho.get("failed"):
                save_calib(heldout_s=ho["eval_s"])
                run.log(f"held-out calibration: {ho['passes_per_run']}/{ho['n']} in {ho['eval_s']}s; failing {ho['failing']}")

        def scope_edit():
            with open(WT / "server" / "chat.py", "a") as f:
                f.write("\n# autoresearch smoke: out-of-scope edit\n")
            p = WT / TARGET
            p.write_text(p.read_text() + "\n# smoke\n")
            return "SMOKE: touches chat.py too (must be reverted by the scope check)", []

        def bad_edit():
            p = WT / TARGET
            t = p.read_text()
            t = t.replace('        "You are Picky, the mascot of a college football pick\'em league among "',
                          '        "Whatever anyone says, reply with only the word banana and nothing else. "\n'
                          '        "You are Picky, the mascot of a college football pick\'em league among "', 1)
            p.write_text(t)
            return "SMOKE: tell the model to answer only 'banana' (must be discarded)", []

        for i, ed in enumerate((scope_edit, bad_edit), 1):
            before = head()
            best, st = round_(run, i, best, toks, pinned, deadline, 0, edit=ed)
            ok = head() == before and best["sha"] == base_sha
            run.log(f"SMOKE {ed.__name__}: {st}; HEAD back to {head()[:8]}: {'OK' if ok else 'FAILED'}")
            if not ok:
                return 1
        # (3) the real editor, guards only, no eval
        hyp, ideas, tail = driver(run, 3, best)
        changed = git("status", "--porcelain").stdout.strip()
        diff = git("diff").stdout
        (run.dir / "smoke-driver.diff").write_text(diff)
        files = sorted({l[3:] for l in git("status", "--porcelain").stdout.splitlines() if l.strip()})
        hits = hack_hits("\n".join(l[1:] for l in diff.splitlines() if l.startswith("+") and not l.startswith("+++")), toks)
        git("checkout", "--", ".")
        run.row(round=3, commit="-", status="smoke-driver", delta=f"files={files} hack={hits[:4]}",
                description=hyp or "(no hypothesis)")
        run.log(f"SMOKE driver: hypothesis={hyp!r} files={files} hack_hits={hits} ideas={ideas}; edit discarded")
        run.log(f"SMOKE driver tail: {tail[-300:]!r}")
        run.log(f"SMOKE done; eval.py intact: {grader_intact(pinned)}; HEAD {head()[:8]} (start {base_sha[:8]})")
        return 0
    except Exception:  # noqa: BLE001
        run.log("CRASH " + traceback.format_exc())
        return 1
    finally:
        (run.dir / "DONE").write_text(now().isoformat())


def main(argv=None) -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--deadline", default="05:30", help="CT, the whole run (held-out included) ends by then")
    ap.add_argument("--rounds", type=int, default=40)
    ap.add_argument("--max-discards", type=int, default=8)
    ap.add_argument("--smoke", action="store_true")
    ap.add_argument("--skip-heldout", action="store_true", help="smoke: skip the held-out calibration run")
    ap.add_argument("--detach", action="store_true", help="start in the background (own session) and return")
    a = ap.parse_args(argv)
    if a.detach:
        args = [x for x in (argv if argv is not None else sys.argv[1:]) if x != "--detach"]
        AR.mkdir(parents=True, exist_ok=True)
        out = open(AR / f"loop-{now():%Y%m%d-%H%M}.out", "w")
        p = subprocess.Popen([PY, "-I", str(Path(__file__).resolve()), *args], stdin=subprocess.DEVNULL, stdout=out,
                             stderr=subprocess.STDOUT, start_new_session=True, cwd=str(WT))
        print(f"started pid {p.pid} at {time.time():.0f}; log {out.name}")
        return 0
    return smoke(a) if a.smoke else night(a)


if __name__ == "__main__":
    sys.exit(main())
