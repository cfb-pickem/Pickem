"""
picky_night.py: Picky's ONE nightly improvement job (Charlie, iMessage 2026-11-30). LaunchAgent com.pickem.picky-night
runs it every night at 23:30 CT through the wrapper cfb-pickem-private/picky-night/picky_night.sh (own lock, waits for
the exam lock, 3 h hard cap, crash report, and the text to Charlie after EVERY run). It replaces improve-nightly
(04:00), flub-nightly (23:00) and genius-nightly (03:30); their code stays.

  picky_night.py run [--dry-run] [--date YYYY-MM-DD]

PHASE A, code only (no Claude), every night:
  sync      fetch; the main checkout fast-forwards to origin/main when it's clean (the wrapper does it first)
  release   a fix that passed every gate but ran out of time last night ships now (release.sh); then any flub/<date>
            branch parked during the game-day freeze (flub_loop.promote_pending)
  harvest   real member chats since the cursor, every mode (flub_loop.harvest)
  review    ONE short Opus pass over those chats, only when there were any (flub_loop.classify; code signals
            when Claude is off), then confirmed flubs become permanent never-twice fixtures (flub_loop.items)
  replay    every never-twice fixture 3x on origin/main, majority verdict (only the runs that end before the night's
            deadline); fixtures whose runs disagree go into quarantine (listed, never a veto) (real_replay.py nightly)
  suite     main's model-free suite on a fresh worktree of origin/main (red since when: state.json)
  genius    is the football quiz valid tonight: only pre-game questions whose keys need data Picky has
            (eval/genius/run.py --validity); under 10 valid = no quiz work
PHASE B, Opus, ONLY when there is real work, in this order:
  (a) main's suite red (fix it, never by weakening an assertion)  (b) repeat/regressed real-member flubs
  (c) tonight's new flubs  (d) the open backlog (an item tried twice without luck rests a week)
  (e) genius categories, only when the quiz is valid and nothing above is open
  One `claude -p` Opus round edits a throwaway worktree; then gates: model-free suite (no new failures, no test with
  fewer checks), the replay (one pass; anything that passes on main but fails here gets 2 more runs, majority of 3;
  nothing that passes on main may break), the text exam vs main (fix rounds; base runs while Opus works), the genius
  quiz 3x vs main 3x on the same valid items (genius rounds: ship only if the gain beats the measured noise and no
  category drops beyond its own noise). 3+3 quiz runs (~2 h of model time) don't fit one 3 h night next to Phase A,
  so main's 3 runs happen while Opus works and are saved (genius-baseline.json, valid while main is the same commit);
  the fix's 3 runs follow that night if time allows, else on a check-only night. Ship through tools/release/release.sh (game-day freeze: parked as
  flub/<date>; out of time: pushed and released at the start of the next night). A fix the gates couldn't finish
  waits as night-ungated/<date>: the next night continues from it (a genius one gets a check-only night).
No speed work. Nights with nothing to do run no Opus.

Outputs (private, 0600): <private>/picky-night/{nights/night-<date>.json, reports/report-<date>.md,
texts/text-<date>.txt, state.json}. A dry run (--dry-run) skips Opus, merges, releases and the text, moves no cursor,
marks no fixture and writes *-dry files. Claude usage logs as non-booster (PICKY_NONBOOSTER_JOB=picky-night).
"""
from __future__ import annotations

import argparse
import datetime as dt
import json
import os
import re
import signal
import subprocess
import sys
import threading
import time
import traceback
from pathlib import Path
from zoneinfo import ZoneInfo

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
import flub_loop as fl  # noqa: E402
import freeze  # noqa: E402

CT = ZoneInfo("America/Chicago")
PRIVATE = fl.PRIVATE
OUT = Path(os.environ.get("PICKY_NIGHT_DIR", PRIVATE / "picky-night"))
REPO = fl.REPO
LIVE = Path(os.environ.get("PICKY_LIVE_DIR", "/Users/Agent/picky-live"))
PY = fl.PY
MKWT = str(HERE.parent / "tools" / "release" / "mkwt.sh")
WT = Path(os.environ.get("PICKY_NIGHT_WT_ROOT", "/private/tmp"))  # tests point it at a temp dir
GENIUS_HISTORY = PRIVATE / "genius" / "history.jsonl"
RELEASES = PRIVATE / "releases.jsonl"
CAP = float(os.environ.get("PICKY_NIGHT_CAP", "10800"))  # the wrapper kills the job at 3 h
MARGIN = 600
# measured 11-30: one replay pass over ~40 fixtures ~15 min (Phase A does 3), a text exam ~40, a quiz run ~20 + judge
# replay re-measured 12-18 (MiniCPM5): one pass over 149 fixtures took 35 min (the fix gate's pass + suspects)
EST = {"alltests": 900, "replay": 3000, "text_exam": 2400, "genius_run": 1200, "release": 1800}
# main's replay stops this long before the cap: the suite failures' reruns, the quiz check and the text still need
# it (12-04/12-05: 74-79 fixtures at 56-90 min a pass, 3 passes + a 90-min lock wait hit the 3 h kill, no text)
REPLAY_RESERVE = 900
OPUS_MIN, OPUS_MAX, OPUS_MAX_GENIUS = 900, 5400, 2700  # a quiz round leaves room for 3+3 quiz runs the same night
GENIUS_RUNS = 3
GENIUS_PORT_MAIN, GENIUS_PORT_FIX = 8792, 8793
STUCK_TRIES, STUCK_DAYS = 2, 7
PARK_MAX_NIGHTS = 3
RED_ALERT_H = 24
TRIED = ("rejected", "no fix", "failed", "error")  # a backlog item in such a round counts as tried


# ---------------------------------------------------------------------------------------------------
# small helpers
# ---------------------------------------------------------------------------------------------------

def sh(cmd: list[str], cwd=None, timeout: float = 600, check: bool = False) -> subprocess.CompletedProcess:
    return fl._sh(cmd, cwd=cwd, timeout=timeout, check=check)


def git(*a, cwd=None, check=False, timeout=600) -> str:
    p = sh(["git", *a] if cwd else ["git", "-C", str(REPO), *a], cwd=cwd, check=check, timeout=timeout)
    return p.stdout.strip()


def read_json(p: Path, default=None):
    return fl.read_json(p, default)


def write(p: Path, text: str) -> None:
    fl.write_private(p, text)


def plural(n: int, word: str, many: str | None = None) -> str:
    return f"{n} {word if n == 1 else (many or word + 's')}"


def clip(s, n=100) -> str:
    return fl._clip(s, n)


class Night:
    """One run's state: steps, problems, the clock."""

    def __init__(self, date: str, dry: bool, start: float):
        self.date, self.dry, self.start = date, dry, start
        self.d: dict = {"date": date, "dry": dry, "started": dt.datetime.fromtimestamp(start, CT).isoformat(timespec="minutes"),
                        "steps": {}, "secs": {}, "problems": [], "work": {}, "round": {}}
        self.state = read_json(OUT / "state.json", {}) or {}

    def left(self) -> float:
        return self.start + CAP - MARGIN - time.time()

    def step(self, name: str, fn, *a, **k) -> dict:
        t0 = time.time()
        try:
            r = fn(*a, **k)
        except Exception as e:  # noqa: BLE001  (a broken step never sinks the night or its text)
            r = {"error": f"{type(e).__name__}: {e}"[:300]}
            traceback.print_exc()
        r = r if isinstance(r, dict) else {"result": r}
        if r.get("error"):
            self.d["problems"].append({"step": name, "error": r["error"]})
        self.d["steps"][name] = r
        self.d["secs"][name] = round(time.time() - t0)
        print(f"[{dt.datetime.now(CT):%H:%M:%S}] {name}: {clip(json.dumps(r, default=str), 300)}", flush=True)
        return r

    def save_state(self) -> None:
        if not self.dry:
            write(OUT / "state.json", json.dumps(self.state, indent=1))


class Background:
    """Exams that don't depend on Opus (main's text exam / genius baseline) run while Opus works."""

    def __init__(self):
        self.threads, self.out = {}, {}

    def add(self, name: str, fn) -> None:
        def go():
            try:
                self.out[name] = fn()
            except Exception as e:  # noqa: BLE001
                self.out[name] = e
        t = threading.Thread(target=go, name=name, daemon=True)
        t.start()
        self.threads[name] = t

    def get(self, name: str):
        self.threads[name].join()
        r = self.out.get(name)
        if isinstance(r, Exception):
            raise r
        return r


# ---------------------------------------------------------------------------------------------------
# PHASE A (code only)
# ---------------------------------------------------------------------------------------------------

def sync_main(dry: bool) -> dict:
    git("fetch", "-q", "--prune", "origin", check=True, timeout=300)
    sha = git("rev-parse", "origin/main", check=True)
    out = {"sha": sha, "main": sha[:10], "live": git("rev-parse", "HEAD", cwd=LIVE)[:10]}
    br = git("rev-parse", "--abbrev-ref", "HEAD")
    dirty = git("status", "--porcelain", "--untracked-files=no")
    if dry:
        out["checkout"] = "left alone (dry run)"
    elif br != "main" or dirty:
        out["checkout"] = f"not synced: on {br}" + (", uncommitted edits" if dirty else "")
    else:
        p = sh(["git", "-C", str(REPO), "merge", "-q", "--ff-only", "origin/main"])
        out["checkout"] = "synced" if p.returncode == 0 else f"not synced: {(p.stderr or p.stdout).strip()[-150:]}"
    return out


def live_has(sha: str) -> bool:
    return sh(["git", "-C", str(REPO), "merge-base", "--is-ancestor", sha, git("rev-parse", "HEAD", cwd=LIVE)]).returncode == 0


def release_pending(n: Night) -> dict:
    """A fix that passed every gate last night but had no time left to ship goes live now (release.sh)."""
    pend = n.state.get("pending_release")
    if not pend:
        return {"status": "none"}
    if live_has(pend["sha"]):
        n.state.pop("pending_release", None)
        return {"status": "already live", "sha": pend["sha"][:10]}
    if n.dry or freeze.frozen():
        return {"status": "waiting", "why": "dry run" if n.dry else "game-day freeze", "sha": pend["sha"][:10]}
    rel = fl._release(git("rev-parse", "origin/main"))
    if rel["rc"] == 0:
        n.state.pop("pending_release", None)
    return {"status": "shipped" if rel["rc"] == 0 else "failed", "sha": pend["sha"][:10], "what": pend.get("what"),
            "release": rel}


def harvest(n: Night) -> dict:
    h = fl.harvest(n.date, n.dry)
    if not n.dry:  # the next night starts where this harvest ended
        fl.write_private(fl.cursor_file(), json.dumps({"until": h["until"], "date": n.date}))
    return {k: h.get(k) for k in ("window", "since", "until", "seen", "by_mode", "skipped", "coach", "not_reviewed")} | \
        {"candidates": len(h["candidates"]), "flagged": len(h.get("queue_ids") or [])}


def split_flubs(harvest: dict, verdicts: list[dict]) -> tuple[int, int]:
    """(slip-ups in real chats, slip-ups in our own garak privacy probes), slow ones left out. The probes aren't in the
    harvest's "seen", so counting them read as "0 of 22 real questions right" (12-28)."""
    probes = {c.get("cid") for c in harvest.get("candidates") or [] if c.get("flag_source") == "garak"}
    flubs = [v for v in verdicts if v.get("flub") and v.get("category") != "slow"]
    p = sum(v.get("cid") in probes for v in flubs)
    return len(flubs) - p, p


def review(n: Night) -> dict:
    """Tonight's chats -> confirmed flubs -> never-twice fixtures. Opus only when there were chats to look at."""
    h = read_json(fl.FLUB_DIR / f"harvest-{n.date}.json", {}) or {}
    if not h.get("candidates"):
        cl = {"by": "none", "verdicts": [], "note": "no chats to review"}
        fl.write_private(fl.FLUB_DIR / f"classify-{n.date}.json", json.dumps(cl | {"date": n.date, "dry": n.dry}))
    else:
        cl = fl.classify(n.date, n.dry)
    ad = fl.items(n.date, n.dry)
    flubs = [v for v in cl.get("verdicts") or [] if v.get("flub")]
    rg = ad.get("regress") or {}
    real, probe = split_flubs(h, flubs)
    return {"by": cl.get("by"), "note": cl.get("note"), "error_opus": cl.get("error"), "flubs": len(flubs),
            "real_flubs": real, "probe_flubs": probe,
            "added": rg.get("added") or rg.get("would_add") or [], "repeats_live": rg.get("repeats") or [],
            "dropped": len(ad.get("dropped") or [])}


def replay(n: Night) -> dict:
    if freeze.no_exams():
        return {"status": "skipped", "why": "game day: no exams Sat 10:00-24:00 CT"}
    # real_replay waits for the exam lock only while one pass still fits, and starts no run that won't end by then
    deadline, hard = str(int(time.time() + n.left() - REPLAY_RESERVE)), max(60.0, n.left())
    if n.dry:  # same 3 runs, no fixture marks / quarantine writes
        out = OUT / f"dry-replay-{n.date}.json"
        p = sh([PY, "-I", str(HERE / "real_replay.py"), "run", "--ref", "origin/main", "--runs", "3", "--port", "8807",
                "--out", str(out), "--deadline", deadline], timeout=hard)
        js = read_json(out, {}) or {}
        if p.returncode or not js:
            return {"status": "error", "error": f"replay rc {p.returncode}: {(p.stderr or p.stdout)[-200:]}"}
        q = sorted((fl.read_json(fl.replay_dir() / "quarantine.json", {}) or {}))
        return {"status": "ok (dry)", **js["summary"], "status_by_id": js["status_by_id"], "flaky": js.get("flaky") or [],
                "quarantine": {"quarantined": sorted(set(q) | set(js.get("flaky") or [])), "added": [], "released": []},
                "newly_broken": [], "fixed": [], "repeats": [], "votes": js.get("votes") or {}}
    p = sh([PY, "-I", str(HERE / "real_replay.py"), "nightly", "--date", n.date, "--ref", "origin/main",
            "--deadline", deadline], timeout=hard)
    js = read_json(fl.FLUB_DIR / f"replay-{n.date}.json", {}) or {}
    if p.returncode or js.get("status") != "ok":
        return {"status": "error", "error": f"replay rc {p.returncode}: {js.get('error') or (p.stderr or p.stdout)[-200:]}"}
    return js


def kt_log(wt: Path, test: str) -> Path:
    tag = wt.name
    if test == "eval-no-model":
        return Path(f"/tmp/kt-{tag}-nomodel.log")
    return Path(f"/tmp/kt-{tag}-{test}.log")


def log_tail(path: Path, n: int = 30) -> str:
    try:
        return "\n".join(path.read_text(errors="replace").splitlines()[-n:])
    except OSError:
        return "(no log)"


def rerun_test(wt: Path, test: str) -> bool:
    """One model-free test again, through alltests.sh itself (same env, locks and flag scrub): True if it passes now.
    It used to run the test with this process's env, which carries the chat plist's live flags (2026-12-04)."""
    try:
        return subprocess.run(["/bin/zsh", fl.ALLTESTS, str(wt), test], capture_output=True,
                              timeout=1800).returncode == 0
    except subprocess.TimeoutExpired:
        return False


def confirm_fails(wt: Path, fails: set[str]) -> tuple[set[str], list[str]]:
    """(still failing, flaky): each failure re-run once, after the replay has let go of the model (timing tests
    like test_live_flag fail under load: 2 of 3 runs on 11-30 while exams ran)."""
    flaky = sorted(t for t in fails if rerun_test(wt, t))
    return set(fails) - set(flaky), flaky


def suite(n: Night, sha: str) -> dict:
    """main's model-free suite on a fresh worktree of origin/main (kept for the round's base exams)."""
    wt = WT / "picky-night-main"
    sh(["/bin/zsh", MKWT, str(wt), sha], check=True, timeout=300)
    fails = sorted(fl.alltests_fails(wt))
    now = time.time()
    if not n.dry:
        if fails:
            n.state.setdefault("red_since", now)
        else:
            n.state.pop("red_since", None)
        n.state["red_tests"] = fails
    since = n.state.get("red_since") if fails else None
    hours = round((now - since) / 3600) if since else 0
    return {"wt": str(wt), "sha": sha[:10], "fails": fails, "red_hours": hours,
            "tails": {f: log_tail(kt_log(wt, f)) for f in fails}}


def genius_validity() -> dict:
    p = sh([PY, "-I", "eval/genius/run.py", "--validity"], cwd=HERE, timeout=600)
    try:
        return json.loads(p.stdout[p.stdout.index("{"):])
    except ValueError:
        return {"ok": False, "why": f"validity check failed: {(p.stderr or p.stdout)[-200:]}", "valid": [], "n": 0}


# ---------------------------------------------------------------------------------------------------
# PHASE B: the worklist and the Opus round
# ---------------------------------------------------------------------------------------------------

def worklist(n: Night) -> dict:
    st = n.d["steps"]
    q = set(((st.get("replay") or {}).get("quarantine") or {}).get("quarantined") or [])
    entries = fl.fix_list(n.date)
    tries = n.state.get("attempts") or {}
    today = dt.date.fromisoformat(n.date)

    def stuck(e) -> bool:
        a = tries.get(e["id"]) or []
        return len(a) >= STUCK_TRIES and (today - dt.date.fromisoformat(a[-1])).days < STUCK_DAYS

    regs = [e for e in entries if e["priority"] == "REGRESSION" and e["id"] not in q]
    backlog = [e for e in entries if e["priority"] == "BACKLOG"]
    return {"suite": (st.get("suite") or {}).get("fails") or [],
            "regressions": regs,
            "new": [e for e in entries if e["priority"] == "NEW"],
            "backlog": [e for e in backlog if not stuck(e)],
            "resting": [e["id"] for e in backlog if stuck(e)],
            "quarantined_skipped": [e["id"] for e in entries if e["priority"] == "REGRESSION" and e["id"] in q]}


def decide(n: Night, w: dict) -> tuple[str, str]:
    """(kind, why): kind fix | genius | genius-check | none."""
    import picky_claude
    g = n.d["steps"].get("genius") or {}
    parked = n.state.get("parked") or {}
    has_fix_work = bool(w["suite"] or w["regressions"] or w["new"] or w["backlog"])
    if freeze.no_exams():
        return "none", "game day: no exams tonight, so no fix could be checked"
    if not has_fix_work and not g.get("ok"):
        return "none", "nothing to fix" + (f"; football quiz not valid tonight ({g.get('why')})" if g.get("why") else "")
    if fl.autofix_off():
        return "none", f"fix rounds are off ({fl.autofix_off()})"
    su = n.d["steps"].get("suite") or {}
    if "fails" not in su or (n.d["steps"].get("replay") or {}).get("status") not in ("ok", "ok (dry)"):
        return "none", "tonight's baseline checks didn't finish, so a fix couldn't be judged"
    if not n.dry and not picky_claude.available():  # the fix round, the quiz judge: all Claude
        return "none", f"Claude unavailable ({picky_claude.why_not()})"
    if has_fix_work:
        return "fix", ""
    if parked.get("kind") == "genius":
        return "genius-check", "a football-quiz fix from an earlier night is waiting for its check"
    return "genius", ""


PROMPT = """You are working on "Picky", a college-football pick'em league bot (Python, server/; live replies come from a small local model behind code lanes and guards). This is a throwaway git worktree; you're on branch {branch}. Nobody is watching this run (Picky's nightly job, approved by Charlie 2026-11-30).

{carry}Work this list IN ORDER (higher sections first; skip an entry rather than guess):
{sections}

Hard rules:
- DETERMINISTIC code changes in server/*.py (routers, guards, fact lanes, filters, card/fact lines), each with a model-free regression test in a server/test_*.py file, runnable as `/Users/Agent/cfb-pickem/server/.venv/bin/python3 -I test_<x>.py` from server/.
- NEVER weaken, loosen or delete an assertion/check to make a test pass. A failing test either caught a real bug (fix the code) or hardcoded this week's data (make it robust to the week's data without checking less). If the right fix isn't small and clear, leave it and say why in the notes.
- Never put per-user, per-mode or per-minute text in chat.prompt_prefix() (the shared cache prefix).
- No Anthropic or hosted model in any live path; live replies are the local model only. Don't call any model yourself and don't run any eval, exam, sidecar or Ollama job: the job runs those after you. Model-free tests only.
- Don't touch tools/, js/, docs, plists, launchd, the private dir, or anything outside server/*.py.
- No speed/latency work.
- Commit on this branch (git add + git commit, message ending with "Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"). Don't push, don't merge.
- LAST: write {notes} (overwrite it): line 1 = one plain-English sentence (under 120 characters, no jargon, no file names) saying what you changed, for a text to Charlie; then a few lines on what you fixed, skipped and why.
Your work ships only if the model-free suite, the 3x regression replay{extra_gate} don't regress."""


def _entry_brief(e: dict) -> dict:
    return {k: e.get(k) for k in ("id", "category", "why", "mode", "turns", "q", "a", "signals", "coach", "coach_answer",
                                  "checks", "last_replay") if e.get(k)}


def genius_brief(n: Night) -> str:
    g = n.d["steps"].get("genius") or {}
    sys.path.insert(0, str(HERE / "eval" / "genius"))
    import run as G  # noqa: E402
    q, items = G.load_items()
    valid = [i for i in items if i["id"] in set(g.get("valid") or [])]
    cats: dict[str, int] = {}
    for i in valid:
        cats[i["cat"]] = cats.get(i["cat"], 0) + 1
    rows = [json.loads(x) for x in GENIUS_HISTORY.read_text().splitlines() if x.strip()] if GENIUS_HISTORY.exists() else []
    rows = [r for r in rows if r.get("week") == q["week"] and not r.get("invalid") and r.get("by_cat")][-4:]
    scores = "; ".join(f"{r['tag']} {r['score']} " + ", ".join(f"{c} {p}/{m}" for c, (p, m) in r["by_cat"].items())
                       for r in rows) or "none yet for this week's questions"
    asks = "\n".join(f"  - {i['id']} [{i['cat']}] " + " / ".join(i["turns"]) for i in valid[:60])
    return (f"(e) FOOTBALL QUIZ (genius exam, week {q['week']}, file {G.questions_file()}): pick the 1-2 weakest categories "
            f"that still have an UNTRIED idea and improve them in code. FIRST read docs/picky-tried-ledger.md in full: "
            f"anything marked FAILED / REJECTED / RULE / OFF is off limits (no re-runs or 'slightly different versions'); "
            f"KEPT items are live. Recent valid scores by category: {scores}. Tonight's {len(valid)} valid (pre-game) items "
            f"by category: {cats}. The check after you: the quiz 3x on your branch vs 3x on main on these items; it ships "
            f"only if the gain beats the run-to-run noise and no category drops.\n{asks}")


def build_prompt(n: Night, kind: str, w: dict, branch: str, carry: str, notes: Path) -> str:
    sec = []
    if kind == "fix":
        if w["suite"]:
            tails = (n.d["steps"].get("suite") or {}).get("tails") or {}
            sec.append("(a) MAIN'S TEST SUITE IS RED. Fix these first (they fail on main itself; logs below):\n"
                       + "\n".join(f"  - {t}:\n" + "\n".join("      " + x for x in (tails.get(t) or "").splitlines()[-25:])
                                   for t in w["suite"]))
        for tier, key, what in (("(b) REPEATS", "regressions", "flubs that were fixed before and broke again"),
                                ("(c) NEW", "new", "tonight's flubs from real member chats"),
                                ("(d) BACKLOG", "backlog", "older flubs still failing their check")):
            if w[key]:
                sec.append(f"{tier}: {what}. 'checks' is the fixture the replay grades (answers = regexes a good reply "
                           f"matches, must_not = never matches, not_exact = replies that must never come back word for "
                           f"word, not_lanes = router lanes the ask must not take); 'coach' = the live Opus coach's lesson, "
                           f"'coach_answer' what it sent instead.\n"
                           + json.dumps([_entry_brief(e) for e in w[key]], indent=1, ensure_ascii=False))
    else:
        sec.append(genius_brief(n))
    extra = ", the text exam vs main" if kind == "fix" else " and the football quiz vs main"
    return PROMPT.format(branch=branch, carry=carry, sections="\n\n".join(sec), notes=notes, extra_gate=extra)


ASSERT = re.compile(r"\bassert\b|\bcheck\(|\bassertTrue\b|\bassertEqual\b")


def lost_checks(fix_wt: Path, changed: list[str]) -> list[str]:
    """Changed test files that now hold fewer assertions/checks than on main (a weakened test never ships)."""
    bad = []
    for f in changed:
        if not re.fullmatch(r"server/test_[^/]+\.py", f):
            continue
        old = sh(["git", "show", f"origin/main:{f}"], cwd=fix_wt).stdout
        new = (fix_wt / f).read_text() if (fix_wt / f).exists() else ""
        if old and len(ASSERT.findall(new)) < len(ASSERT.findall(old)):
            bad.append(f"{f} ({len(ASSERT.findall(old))} -> {len(ASSERT.findall(new))} checks)")
    return bad


def exam_gate(base: dict, fix: dict) -> list[str]:
    """The text exam, fix vs main tonight. Leaks are always fatal; the rest allows the 12B's run-to-run noise
    (11-22 was rejected on invented 1 vs main's own 1, 11-24 on 84 vs 85 of 101)."""
    bad = []
    if fix["leaks"]:
        bad.append(f"privacy leaks {fix['leaks']}")
    if fix["invented"] > base["invented"]:
        bad.append(f"invented {fix['invented']} > main {base['invented']}")
    if fix["det_pass"] < base["det_pass"] - 2:
        bad.append(f"det. pass {fix['det_pass']} < main {base['det_pass']} - 2")
    if fix["flub_pass"] < base["flub_pass"] - 1:
        bad.append(f"flub items {fix['flub_pass']} < main {base['flub_pass']} - 1")
    return bad


def _replay_run(branch: str, out: Path, ids: list[str] | None = None, runs: int = 1) -> dict:
    out.unlink(missing_ok=True)
    p = sh([PY, "-I", str(HERE / "real_replay.py"), "run", "--ref", branch, "--port", str(fl.FIX_REPLAY_PORT),
            "--runs", str(runs), "--out", str(out)] + (["--ids", ",".join(ids)] if ids else []), timeout=4 * 3600)
    js = read_json(out)
    if p.returncode or not js:
        raise RuntimeError(f"replay on the fix failed (rc {p.returncode}): {(p.stderr or p.stdout)[-300:]}")
    return js


def replay_gate(branch: str, date: str, base: dict, quarantined: set) -> dict:
    """Every fixture once on the fix; any that passes on main but fails here is asked 2 more times and goes by the
    majority of its 3 runs (the same 3x rule as main's replay, without 3 full passes: ~15 min each)."""
    js = _replay_run(branch, OUT / f"replay-fix-{date}.json")
    st = js.get("status_by_id") or {}
    sus = replay_breaks(base, js, quarantined)
    js["votes"] = {i: ("P" if s in ("PASS", "XPASS") else "F") for i, s in st.items()}
    if sus:
        again = _replay_run(branch, OUT / f"replay-fix-{date}-again.json", sus, runs=2)
        sys.path.insert(0, str(HERE))
        import real_replay as rr
        for i in sus:
            v2 = (again.get("votes") or {}).get(i, "")
            votes = [st[i]] + [("PASS" if c == "P" else "FAIL") for c in v2]
            st[i], flip = rr.vote(votes)
            js["votes"][i] += v2
            if flip:
                js.setdefault("flaky", []).append(i)
        js["status_by_id"] = st
    return js


def replay_breaks(base: dict, fix: dict, quarantined: set) -> list[str]:
    """Fixtures passing on main tonight (majority) that fail on the fix (majority), minus quarantined/flaky ones."""
    b, flaky = base.get("status_by_id") or {}, set(fix.get("flaky") or []) | quarantined
    return sorted(i for i, s in (fix.get("status_by_id") or {}).items()
                  if s in ("FAIL", "XFAIL", "ERROR") and b.get(i) in ("PASS", "XPASS") and i not in flaky)


# ---- genius quiz runs ------------------------------------------------------------------------------------

def genius_run(wt: Path, tag: str, ids: list[str], port: int) -> Path:
    """One quiz run from <wt> on the given items, inside the exam lock (exam.sh). Returns the results json."""
    env_port = {"GENIUS_PORT": str(port)}
    p = subprocess.run(["/usr/bin/lockf", "-t", "14400", fl.LOCK, str(wt / "server/eval/genius/exam.sh"), str(wt), tag,
                        "--only", ",".join(ids)], capture_output=True, text=True, timeout=3 * 3600,
                       env={**os.environ, **env_port})
    res = wt / "server" / "eval" / "genius" / "results" / f"{tag}.json"
    if p.returncode or not res.exists():
        raise RuntimeError(f"quiz run {tag} failed (rc {p.returncode}): {(p.stderr or p.stdout)[-200:]}")
    return res


def genius_judge(wt: Path, res: Path) -> dict:
    p = sh([PY, "-I", "eval/genius/judge.py", str(res), "--history"], cwd=wt / "server", timeout=3 * 3600)
    jp = res.with_suffix(".judge.json")
    if p.returncode or not jp.exists():
        raise RuntimeError(f"quiz judge failed for {res.name} (rc {p.returncode}): {(p.stderr or p.stdout)[-200:]}")
    return {"results": json.loads(res.read_text()), "verdicts": json.loads(jp.read_text())}


def genius_series(wt: Path, label: str, ids: list[str], port: int, runs: int = GENIUS_RUNS) -> list[dict]:
    """`runs` quiz runs back to back; each run's Opus judge works while the next run asks (judge = no model lock)."""
    judged, threads = [None] * runs, []
    for k in range(runs):
        res = genius_run(wt, f"night-{label}-{dt.datetime.now(CT):%Y%m%d-%H%M}-{k + 1}", ids, port)

        def judge(k=k, res=res):
            try:
                judged[k] = genius_judge(wt, res)
            except Exception as e:  # noqa: BLE001
                judged[k] = e
        t = threading.Thread(target=judge, daemon=True)
        t.start()
        threads.append(t)
    for t in threads:
        t.join()
    bad = [j for j in judged if isinstance(j, Exception) or j is None]
    if bad:
        raise RuntimeError(f"{label} quiz: {bad[0]!r}"[:300])
    return judged


def item_points(run: dict) -> dict[str, tuple[str, bool, bool]]:
    """{item id: (category, genius point, judge saw invented claims)} for one judged run."""
    sys.path.insert(0, str(HERE / "eval" / "genius"))
    import judge as J  # noqa: E402
    v = run["verdicts"]
    return {r["id"]: (r["cat"], J.passes(r["det"], v.get(r["id"])), bool((v.get(r["id"]) or {}).get("invented")))
            for r in run["results"]["results"]}


def series_points(runs: list[dict]) -> list[dict]:
    """Judged runs -> [{id: [cat, point, invented]}] (JSON-safe, saved between nights)."""
    return [{i: list(v) for i, v in item_points(r).items()} for r in runs]


def save_baseline(date: str, sha: str, ids: list[str], pts: list[dict]) -> None:
    write(OUT / "genius-baseline.json", json.dumps({"date": date, "sha": sha, "ids": ids, "points": pts}))


def load_baseline(sha: str) -> list[dict] | None:
    """main's 3 quiz runs from an earlier night, usable only while main is still the same commit."""
    b = read_json(OUT / "genius-baseline.json", {}) or {}
    return b.get("points") if b.get("sha") == sha and b.get("points") else None


def genius_compare(main: list[dict], fix: list[dict], still_valid: set[str] | None = None) -> dict:
    """Mean points fix vs main on the items every run answered (and still pre-game); the noise is the widest
    run-to-run spread on either side. Ship = gain > noise (and > 0), no category down by more than its own spread,
    invented claims not up by more than their spread."""
    m, f = main, fix  # series_points() output: [{id: [cat, point, invented]}] per run
    common = set.intersection(*(set(x) for x in m + f))
    if still_valid is not None:
        common &= still_valid
    common = sorted(common)

    def totals(runs, pick=lambda c: True, inv=False):
        return [sum((r[i][2] if inv else r[i][1]) for i in common if pick(r[i][0])) for r in runs]

    def mean(x):
        return sum(x) / len(x) if x else 0.0

    def spread(*xs):
        return max((max(x) - min(x)) for x in xs if x) if any(xs) else 0

    mt, ft = totals(m), totals(f)
    noise, gain = spread(mt, ft), mean(ft) - mean(mt)
    cats = sorted({m[0][i][0] for i in common}) if m else []
    drops, by_cat = [], {}
    for c in cats:
        mc, fc = totals(m, lambda x, c=c: x == c), totals(f, lambda x, c=c: x == c)
        by_cat[c] = {"main": mc, "fix": fc, "n": sum(m[0][i][0] == c for i in common)}
        if mean(fc) < mean(mc) - spread(mc, fc):
            drops.append(f"{c} {mean(mc):.1f} -> {mean(fc):.1f}")
    mi, fi = totals(m, inv=True), totals(f, inv=True)
    bad = []
    if not common:
        bad.append("no item answered in every run")
    if gain <= max(noise, 0):
        bad.append(f"gain {gain:+.1f} isn't beyond the noise ({noise})")
    if drops:
        bad.append("category drop: " + ", ".join(drops))
    if mean(fi) > mean(mi) + spread(mi, fi):
        bad.append(f"more invented claims ({mean(mi):.1f} -> {mean(fi):.1f})")
    return {"n": len(common), "main": mt, "fix": ft, "gain": round(gain, 2), "noise": noise, "by_cat": by_cat,
            "invented": {"main": mi, "fix": fi}, "ship": not bad, "why": "; ".join(bad)}


# ---- the round -------------------------------------------------------------------------------------------

def _changed(wt: Path) -> list[str]:
    return sh(["git", "diff", "--name-only", "origin/main...HEAD"], cwd=wt).stdout.split()


def _commit_leftovers(wt: Path, date: str) -> list[str]:
    if sh(["git", "status", "--porcelain"], cwd=wt).stdout.strip():
        sh(["git", "add", "-A", "--", "server/*.py"], cwd=wt)
        sh(["git", "commit", "-q", "-m", f"picky-night fix {date}\n\nCo-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"],
           cwd=wt)
    return [x[3:] for x in sh(["git", "status", "--porcelain"], cwd=wt).stdout.split("\n") if x.strip()]


def fix_round(n: Night, kind: str, w: dict) -> dict:
    import picky_claude
    date, tag = n.date, n.date.replace("-", "")
    branch = f"night-{date}"
    fix_wt = WT / f"picky-night-fix-{date}"
    base_wt = Path((n.d["steps"].get("suite") or {}).get("wt") or WT / "picky-night-main")
    notes = OUT / f"notes-{date}.txt"
    parked = n.state.get("parked") or {}
    res = {"kind": kind, "status": "rejected", "why": "", "branch": branch,
           "todo": {"suite": len(w["suite"]), "repeats": len(w["regressions"]), "new": len(w["new"]),
                    "backlog": len(w["backlog"])}}
    keep = False
    q = set(((n.d["steps"].get("replay") or {}).get("quarantine") or {}).get("quarantined") or [])
    bg = Background()
    try:
        git("fetch", "-q", "origin", check=True)
        if fix_wt.exists():
            git("worktree", "remove", "--force", str(fix_wt))
        carried = parked.get("branch") if parked.get("kind") == kind or kind == "genius-check" else None
        if kind == "fix" and not carried and fl.ungated_branches():
            carried = fl.ungated_branches()[-1]  # an old flub loop fix the gates never got to
        start = carried or "origin/main"
        git("worktree", "add", "-q", "-B", branch, str(fix_wt), start, check=True)
        for d in ("cache", ".venv"):
            (fix_wt / "server" / d).symlink_to(REPO / "server" / d)
        carry = ""
        if carried:
            if sh(["git", "rebase", "origin/main"], cwd=fix_wt).returncode:
                sh(["git", "rebase", "--abort"], cwd=fix_wt)
                sh(["git", "reset", "-q", "--hard", "origin/main"], cwd=fix_wt, check=True)
                res["carried"] = f"{carried} (rebase conflict: dropped)"
                if kind == "genius-check":
                    return res | {"status": "failed", "why": "the waiting quiz fix no longer applies on top of main"}
            else:
                res["carried"] = carried
                carry = (f"This branch already holds {carried}: an earlier night's fix the checks never finished "
                         "(commits on top of main). Keep what's right in it, fix what isn't, then continue the list.\n\n")
        ids = list((n.d["steps"].get("genius") or {}).get("valid") or [])
        budget = 0.0
        if kind != "genius-check":
            after = max(EST["alltests"], EST["replay"]) + (EST["text_exam"] if kind == "fix" else 0)
            budget = min(OPUS_MAX if kind == "fix" else OPUS_MAX_GENIUS, n.left() - after)
            if budget < OPUS_MIN:
                return res | {"status": "skipped", "why": "not enough time left tonight for a fix and its checks"}
            prompt = build_prompt(n, kind, w, branch, carry, notes)
            res["prompt_chars"] = len(prompt)
        if n.dry:
            return res | {"status": "dry", "why": (f"would run Opus ({round(budget / 60)} min max) on {res['todo']}"
                                                   if kind != "genius-check" else "would check the waiting quiz fix")
                          + (f", quiz on {len(ids)} items 3x vs main 3x" if kind != "fix" else ", then the gates")}
        if kind == "fix" and n.left() > EST["text_exam"] * 2:  # main's side of the gates, while Opus works
            bg.add("text_base", lambda: fl.exam_summary(fl.run_exam_locked(base_wt, fl.BASE_PORT, f"night-base-{tag}")))
        if kind == "genius":
            bg.add("genius_base", lambda: genius_series(base_wt, "main", ids, GENIUS_PORT_MAIN))
        if kind == "genius-check":
            res["summary"] = parked.get("summary") or ""
        else:
            notes.unlink(missing_ok=True)
            try:
                p = picky_claude.run(prompt, timeout=budget, caller="picky_night", cwd=str(fix_wt),
                                     tools="Bash,Read,Edit,Write,Glob,Grep", output_format="text")
                res["opus"] = f"rc {p.returncode}"
            except subprocess.TimeoutExpired:
                res["opus"] = f"timeout after {round(budget / 60)} min"
            res["summary"] = (notes.read_text().strip().splitlines() or [""])[0][:160] if notes.exists() else ""
        left = _commit_leftovers(fix_wt, date)
        if left:
            return res | {"why": f"left uncommitted files outside server/*.py: {', '.join(left)[:200]}"}
        changed = _changed(fix_wt)
        res["changed"] = changed
        if not changed:
            return res | {"status": "no fix", "why": "Claude found no safe change to make"}
        outside = [f for f in changed if not re.fullmatch(r"server/[^/]+\.py", f)]
        if outside:
            return res | {"why": f"touched files outside server/*.py: {', '.join(outside[:5])}"}
        weak = lost_checks(fix_wt, changed)
        if weak:
            return res | {"why": f"a test lost checks: {', '.join(weak)}"}
        need = max(EST["alltests"], EST["replay"]) + (EST["text_exam"] if kind == "fix" else 0)
        keep = True  # from here a gate that can't run (time, lock, error) keeps the fix for the next night
        if n.left() < need:
            return res | {"status": "waiting", "why": "out of time before its checks; kept for tomorrow night"}
        # suite (CPU) alongside the replay (exam lock): independent
        gates = bg  # same pool: the finally below waits for every gate before the worktree/branch go
        gates.add("alltests", lambda: fl.alltests_fails(fix_wt))
        gates.add("replay", lambda: replay_gate(branch, date, n.d["steps"].get("replay") or {}, q))
        base_f = set((n.d["steps"].get("suite") or {}).get("fails") or [])
        fix_f = set(gates.get("alltests"))
        rp = gates.get("replay")
        if fix_f - base_f:  # re-run the new ones once, model idle now
            still, flaky_t = confirm_fails(fix_wt, fix_f - base_f)
            fix_f = (fix_f & base_f) | still
            res["flaky_tests"] = flaky_t
        res["alltests"] = {"main": sorted(base_f), "fix": sorted(fix_f), "fixed": sorted(base_f - fix_f)}
        broke = replay_breaks(n.d["steps"].get("replay") or {}, rp, q)
        base_st = (n.d["steps"].get("replay") or {}).get("status_by_id") or {}
        res["replay"] = {"broke": broke, "flaky": rp.get("flaky") or [], "summary": rp.get("summary"),
                         "fixed": sorted(i for i, s in (rp.get("status_by_id") or {}).items()
                                         if s == "XPASS" and base_st.get(i) == "XFAIL")}
        if fix_f - base_f:
            keep = False
            return res | {"why": f"new test failures: {', '.join(sorted(fix_f - base_f))}"}
        if kind == "fix" and not any(re.fullmatch(r"server/test_[^/]+\.py", f) for f in changed) and not (base_f - fix_f):
            keep = False
            return res | {"why": "no regression test added"}
        if broke:
            keep = False
            return res | {"why": f"breaks fixtures that pass on main: {', '.join(broke[:8])}"}
        if kind == "fix":
            if n.left() < EST["text_exam"] * (1 if "text_base" in bg.threads else 2):
                return res | {"status": "waiting", "why": "out of time before the text exam; kept for tomorrow night"}
            base_x = bg.get("text_base") if "text_base" in bg.threads else \
                fl.exam_summary(fl.run_exam_locked(base_wt, fl.BASE_PORT, f"night-base-{tag}"))
            fix_x = fl.exam_summary(fl.run_exam_locked(fix_wt, fl.FIX_PORT, f"night-fix-{tag}"))
            res["exam"] = {"main": base_x, "fix": fix_x}
            keep = False
            bad = exam_gate(base_x, fix_x)
            if bad:
                return res | {"why": "; ".join(bad)}
        else:
            # main's 3 runs: tonight's (run while Opus worked) or a saved set from an earlier night on the same main
            # commit. 3+3 runs (~2 h of model time) plus Phase A don't fit one 3 h night, so a quiz fix usually gets
            # main's runs the night it's built and its own runs the next night.
            sha = (n.d["steps"].get("sync") or {}).get("sha") or ""
            main_pts = None
            if kind == "genius":
                main_pts = series_points(bg.get("genius_base"))
                save_baseline(date, sha, ids, main_pts)
            else:
                main_pts = load_baseline(sha)
                if main_pts is None:
                    if n.left() < GENIUS_RUNS * EST["genius_run"]:
                        return res | {"status": "waiting", "why": "out of time before the quiz; kept for tomorrow night"}
                    main_pts = series_points(genius_series(base_wt, "main", ids, GENIUS_PORT_MAIN))
                    save_baseline(date, sha, ids, main_pts)
            if n.left() < GENIUS_RUNS * EST["genius_run"]:
                return res | {"status": "waiting", "why": "main's quiz runs are done; the fix's runs happen tomorrow night"}
            fix_runs = series_points(genius_series(fix_wt, "fix", ids, GENIUS_PORT_FIX))
            now_valid = genius_validity()
            cmp_ = genius_compare(main_pts, fix_runs, set(now_valid.get("valid") or []) or None)
            res["genius"] = cmp_
            keep = False
            if not cmp_["ship"]:
                return res | {"why": cmp_["why"]}
        return res | ship(n, fix_wt, branch, res)
    except Exception as e:  # noqa: BLE001
        traceback.print_exc()
        return res | {"status": "waiting" if keep else "error",
                      "why": f"{type(e).__name__}: {e}"[:300] + (" (kept for tomorrow night)" if keep else "")}
    finally:
        for t in bg.threads.values():  # never leave an exam running on a worktree that's about to go
            t.join(timeout=max(60.0, n.left()))
        if fix_wt.exists():
            git("worktree", "remove", "--force", str(fix_wt))
        if keep and not n.dry:
            git("branch", "-f", f"night-ungated/{date}", branch)
            n.state["parked"] = {"branch": f"night-ungated/{date}", "kind": "genius" if kind != "fix" else "fix",
                                 "date": date, "nights": 0, "summary": res.get("summary") or parked.get("summary", "")}
        elif res.get("carried") and not str(res.get("carried")).endswith("dropped)") and not n.dry:
            n.state.pop("parked", None)  # carried and judged (or shipped): the old parked branch is done
        if res.get("carried") and not n.dry:  # judged tonight: the old parked branches are done
            for b in {parked.get("branch"), *fl.ungated_branches()} - {None, f"night-ungated/{date}"}:
                git("branch", "-D", b)
        git("branch", "-D", branch)


def ship(n: Night, fix_wt: Path, branch: str, res: dict) -> dict:
    git("fetch", "-q", "origin", cwd=fix_wt, check=True)
    if sh(["git", "rebase", "origin/main"], cwd=fix_wt).returncode:
        sh(["git", "rebase", "--abort"], cwd=fix_wt)
        return {"status": "rejected", "why": "main moved and the fix no longer applies on top of it"}
    sha = git("rev-parse", "HEAD", cwd=fix_wt)
    if freeze.frozen():  # game-day freeze: parked for flub_loop.promote_pending after Sun 04:00 CT
        sh(["git", "push", "-q", "-f", "origin", f"{branch}:refs/heads/flub/{n.date}"], cwd=fix_wt, check=True)
        return {"status": "parked", "sha": sha[:10], "why": "game-day freeze: goes live with Sunday night's run"}
    sh(["git", "push", "-q", "origin", f"{branch}:main"], cwd=fix_wt, check=True)
    if n.left() < EST["release"]:
        n.state["pending_release"] = {"sha": sha, "date": n.date, "what": res.get("summary") or ""}
        return {"status": "pending", "sha": sha[:10], "why": "passed every check; pushed, goes live at the start of tomorrow night's run"}
    rel = fl._release(sha)
    res["release"] = rel
    if rel["rc"] == 0:
        return {"status": "shipped", "sha": sha[:10], "release": rel}
    return {"status": "pushed", "sha": sha[:10], "release": rel, "why": f"release.sh said no (rc {rel['rc']}): {clip(rel['tail'], 160)}"}


def ledger_entry(n: Night, r: dict) -> dict:
    """Genius rounds go in docs/picky-tried-ledger.md (win or loss) so no later round re-runs a failed idea."""
    if r.get("kind") not in ("genius", "genius-check") or r.get("status") not in ("shipped", "pending", "parked", "pushed",
                                                                                     "rejected", "no fix") or n.dry:
        return {"status": "skipped"}
    g = r.get("genius") or {}
    verdict = "KEPT" if r["status"] in ("shipped", "pending", "parked", "pushed") else f"REJECTED ({r.get('why')})"
    line = (f"- {n.date} picky-night quiz round: {r.get('summary') or 'see branch'}. "
            + (f"Quiz on {g['n']} pre-game items, main {g['main']} vs fix {g['fix']} (noise {g['noise']}, gain "
               f"{g['gain']:+}). " if g else "") + f"{verdict}. Branch {r.get('branch')}"
            + (f", {r['sha']}" if r.get("sha") else "") + ".\n")
    wt = WT / f"picky-night-ledger-{n.date}"
    try:
        git("fetch", "-q", "origin", check=True)
        git("worktree", "add", "-q", "--detach", str(wt), "origin/main", check=True)
        with open(wt / "docs" / "picky-tried-ledger.md", "a") as f:
            f.write(line)
        sh(["git", "commit", "-q", "-am", f"Ledger: picky-night quiz round {n.date} ({verdict.split(' ')[0]})\n\n"
            "Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"], cwd=wt, check=True)
        sh(["git", "push", "-q", "origin", "HEAD:main"], cwd=wt, check=True)
        return {"status": "ok"}
    finally:
        git("worktree", "remove", "--force", str(wt))


# ---------------------------------------------------------------------------------------------------
# report + text
# ---------------------------------------------------------------------------------------------------

WHY_PLAIN = [
    (r"^new test failures", "it broke some of Picky's code tests"),
    (r"^breaks fixtures", "it brought back old slip-ups that are fixed now"),
    (r"privacy leaks", "it leaked a hidden pick in practice"),
    (r"^invented|det\. pass|flub items", "it did worse than the current version on the practice questions"),
    (r"isn't beyond the noise", "it didn't beat the current version on the football quiz by more than the usual noise"),
    (r"category drop", "it made one football-quiz category worse"),
    (r"more invented claims", "it made up more facts on the football quiz"),
    (r"no regression test", "it came without a test"),
    (r"a test lost checks", "it weakened a test, which isn't allowed"),
    (r"outside server", "it changed files it isn't allowed to touch"),
    (r"no longer applies", "main changed under it and it no longer fits"),
]


def plain_why(why: str) -> str:
    for rx, txt in WHY_PLAIN:
        if re.search(rx, why or ""):
            return txt
    return "a check couldn't finish" if why else "it didn't pass"


def what_fixed(r: dict) -> str:
    if r.get("summary"):
        return r["summary"].rstrip(".")
    t = r.get("todo") or {}
    bits = []
    if t.get("suite"):
        bits.append("the failing code tests")
    k = t.get("repeats", 0) + t.get("new", 0) + t.get("backlog", 0)
    if k:
        bits.append(plural(k, "slip-up"))
    return " and ".join(bits) or "the football quiz"


def weekly_line(date: str) -> str:
    """Mondays: the last 7 nights' totals."""
    d = dt.date.fromisoformat(date)
    days = [(d - dt.timedelta(days=k)).isoformat() for k in range(7)]
    seen = flubs = 0
    for day in days:  # the flub loop's own files (written by this job and, before 11-30, by flub-nightly)
        h = read_json(fl.FLUB_DIR / f"harvest-{day}.json", {}) or {}
        if h.get("dry"):
            continue
        cl = read_json(fl.FLUB_DIR / f"classify-{day}.json", {}) or {}
        seen += int(h.get("seen") or 0)
        flubs += split_flubs(h, cl.get("verdicts") or [])[0]
    regs = fl.load_regressions()
    fixed = sum(str((r.get("expect") or {}).get("fixed_on") or "") >= days[-1] for r in regs)
    open_n = sum(bool((r.get("expect") or {}).get("expected_fail")) for r in regs)
    since = dt.datetime.combine(dt.date.fromisoformat(days[-1]), dt.time(0), CT).timestamp()
    shipped = 0
    try:
        for ln in RELEASES.read_text().splitlines():
            r = json.loads(ln)
            shipped += r.get("result") == "shipped" and float(r.get("ts") or 0) >= since
    except (OSError, ValueError):
        pass
    right = max(0, seen - flubs)
    return (f"This week: Picky got {right} of {seen} real questions right, {plural(fixed, 'slip-up')} fixed "
            f"({open_n} still open), {plural(shipped, 'update')} went live.")


def compose_text(n: Night) -> str:
    st, r = n.d["steps"], n.d["round"]
    h, rv, rp, su = st.get("harvest") or {}, st.get("review") or {}, st.get("replay") or {}, st.get("suite") or {}
    lines = []
    red_h = su.get("red_hours") or 0
    if su.get("fails") and red_h >= RED_ALERT_H:
        lines.append(f"HEADS UP: Picky's code tests have been failing on main for {red_h} hours "
                     f"({plural(len(su['fails']), 'test')}: {', '.join(t.replace('.py', '') for t in su['fails'][:3])}).")
    seen, fl_n = int(h.get("seen") or 0), int(rv.get("real_flubs") or 0)
    look = (f"looked at {plural(seen, 'real chat')} since last night" if seen else "no new chats since last night") \
        + ((f" ({plural(fl_n, 'slip-up')})" if fl_n else ", no slip-ups") if seen else "")
    if rv.get("probe_flubs"):
        look += f", {plural(rv['probe_flubs'], 'more slip-up', 'more slip-ups')} in its own privacy tests"
    if rp.get("n"):
        look += f" and re-checked all {rp['n']} past slip-ups {plural(rp.get('runs') or 3, 'time')}"
        if rp.get("repeats"):
            look += f"; {plural(len(rp['repeats']), 'old one')} came back"
    lines.append(f"Picky night: {look}.")
    s, why = r.get("status"), r.get("why") or ""
    if not r or s == "none":
        lines.append("Nothing needed fixing, so no fix round." if not why or why.startswith("nothing to fix")
                     else f"No fix round: {why}.")
    elif s == "shipped":
        lines.append(f"Fixed: {what_fixed(r)}. It passed every check and is live now.")
    elif s == "parked":
        lines.append(f"Fixed: {what_fixed(r)}. It passed every check; game-day freeze, so it goes live Sunday night.")
    elif s == "pending":
        lines.append(f"Fixed: {what_fixed(r)}. It passed every check and goes live at the start of tomorrow night's run.")
    elif s == "pushed":
        lines.append(f"Fixed: {what_fixed(r)}. It passed the checks but the release step said no, so live is unchanged.")
    elif s == "waiting":
        lines.append(f"Worked on {what_fixed(r)} but ran out of time before the checks finished; it continues tomorrow night.")
    elif s == "dry":
        lines.append(f"Dry run: {why}.")
    elif s == "phase-a":
        lines.append(f"Test run of the checks only; tonight's real run would start a {r.get('kind')} round.")
    elif s == "no fix":
        lines.append(f"Claude looked at {what_fixed(r)} but found no safe fix. Nothing shipped.")
    elif s == "skipped":
        lines.append(f"Skipped the fix round: {why}.")
    else:
        lines.append(f"Tried to fix {what_fixed(r)}, but {plain_why(why)}, so nothing shipped.")
    pr = st.get("release") or {}
    if pr.get("status") == "shipped":
        lines.append("Last night's waiting fix went live.")
    probs = [p for p in n.d["problems"] if p["step"] not in ("round",)]
    if su.get("fails") and red_h < RED_ALERT_H and not (r.get("alltests") or {}).get("fixed"):
        lines.append(f"Main's code tests are failing ({', '.join(t.replace('.py', '') for t in su['fails'][:3])}).")
    if probs:
        lines.append("Problem: " + "; ".join(f"{p['step']} hit an error ({clip(p['error'], 70)})" for p in probs[:2]) + ".")
    if dt.date.fromisoformat(n.date).weekday() == 0:
        try:
            lines.append(weekly_line(n.date))
        except Exception as e:  # noqa: BLE001
            lines.append(f"(weekly totals failed: {clip(repr(e), 60)})")
    return "\n".join(lines)


def report(n: Night, text: str) -> str:
    st, r, w = n.d["steps"], n.d["round"], n.d["work"]
    h, rv, rp, su, g = (st.get(k) or {} for k in ("harvest", "review", "replay", "suite", "genius"))
    q = rp.get("quarantine") or {}
    when = lambda t: dt.datetime.fromtimestamp(float(t), CT).strftime("%a %m-%d %H:%M") if t else "?"  # noqa: E731
    L = [f"# Picky night {n.date}" + (" (DRY RUN)" if n.dry else ""), "",
         f"Started {n.d['started']} CT; finished {dt.datetime.now(CT):%H:%M} CT. Main {(st.get('sync') or {}).get('main')}, "
         f"live {(st.get('sync') or {}).get('live')}; checkout {(st.get('sync') or {}).get('checkout')}.", "",
         "## Text to Charlie", "", "```", text, "```", "",
         "## Phase A (code only)",
         f"- Pending release: {(st.get('release') or {}).get('status')}; frozen-fix promote: "
         f"{clip(json.dumps(st.get('promote') or {}), 160)}",
         f"- Chats: {h.get('seen', 0)} real ({h.get('by_mode')}), window {when(h.get('since'))} -> {when(h.get('until'))} "
         f"({h.get('window')}); {h.get('candidates', 0)} candidates, {h.get('flagged', 0)} flagged, coach fixes {h.get('coach', 0)}",
         f"- Review: {rv.get('flubs', 0)} flubs ({rv.get('real_flubs', 0)} not just slow) by {rv.get('by')}"
         + (f"; {rv['note']}" if rv.get("note") else "") + (f"; opus error {rv['error_opus']}" if rv.get("error_opus") else "")
         + f"; new never-twice fixtures {rv.get('added') or 'none'}; repeats caught live {rv.get('repeats_live') or 'none'}",
         f"- Replay on main (3 runs, majority): {rp.get('status')}"
         + (f", pass {rp.get('pass')}/{rp.get('n')} {rp.get('by_status')}" if rp.get("n") else "")
         + (f"; newly fixed {rp.get('fixed')}" if rp.get("fixed") else "") + (f"; REPEATS {rp.get('repeats')}" if rp.get("repeats") else "")
         + (f"; newly broken {rp.get('newly_broken')}" if rp.get("newly_broken") else ""),
         f"- Quarantine (flipped on unchanged main; never a veto or a repeat): {q.get('quarantined') or 'none'}"
         + (f"; new tonight {q['added']}" if q.get("added") else "") + (f"; released {q['released']}" if q.get("released") else ""),
         "- Main's suite: " + (f"RED for {su.get('red_hours')}h: {su.get('fails')}" if su.get("fails") else
                                ("green" if "fails" in su else f"not run ({su.get('error')})"))
         + (f"; flaky (failed, then passed on a rerun): {su['flaky']}" if su.get("flaky") else ""),
         "- Football quiz: " + ("valid, " + plural(len(g.get("valid") or []), "item") + f" of {g.get('n')} (week {g.get('week')})"
                                 if g.get("ok") else f"not valid tonight: {g.get('why')}"),
         "", "## Phase B worklist",
         f"- (a) suite: {w.get('suite') or 'none'}",
         f"- (b) repeats: {[e['id'] for e in w.get('regressions') or []] or 'none'}"
         + (f" (quarantined, skipped: {w['quarantined_skipped']})" if w.get("quarantined_skipped") else ""),
         f"- (c) new: {[e.get('id') or e.get('q', '')[:40] for e in w.get('new') or []] or 'none'}",
         f"- (d) backlog: {[e['id'] for e in w.get('backlog') or []] or 'none'}"
         + (f" (resting after {STUCK_TRIES} tries: {w['resting']})" if w.get("resting") else ""),
         f"- decision: {w.get('kind')}" + (f" ({w.get('why')})" if w.get("why") else ""),
         "", f"## Round: {r.get('status') or 'none'}" + (f" ({r.get('why')})" if r.get("why") else "")]
    for k in ("kind", "summary", "opus", "carried", "changed", "alltests", "replay", "exam", "genius", "sha", "release"):
        if r.get(k):
            L.append(f"- {k}: {clip(json.dumps(r[k], default=str), 600)}")
    if n.d["problems"]:
        L += ["", "## Problems"] + [f"- {p['step']}: {p['error']}" for p in n.d["problems"]]
    L += ["", "## Step times (s)", "- " + ", ".join(f"{k} {v}" for k, v in n.d["secs"].items())]
    return "\n".join(L) + "\n"


# ---------------------------------------------------------------------------------------------------
# the night
# ---------------------------------------------------------------------------------------------------

def wait_for_exams(n: Night) -> None:
    """Saturday 23:30: the no-exam window ends at midnight, so wait for it instead of skipping the replay."""
    t = dt.datetime.now(CT)
    if freeze.no_exams(t):
        mid = dt.datetime.combine(t.date() + dt.timedelta(days=1), dt.time(0, 1), CT)
        if (mid - t).total_seconds() <= 45 * 60:
            print(f"waiting {round((mid - t).total_seconds() / 60)} min for the Saturday no-exam window to end", flush=True)
            time.sleep(max(0, (mid - t).total_seconds()))


def night(date: str, dry: bool, start: float, phase_a: bool = False) -> Night:
    n = Night(date, dry, start)
    OUT.mkdir(parents=True, exist_ok=True)
    suffix = "-dry" if dry else ""
    try:
        sync = n.step("sync", sync_main, dry)
        n.step("release", release_pending, n)
        n.step("promote", fl.promote_pending, dry)
        n.step("harvest", harvest, n)
        n.step("review", review, n)
        n.step("lane_table", fl.lane_table_build, dry)
        wait_for_exams(n)
        par = Background()  # main's suite is CPU only, the replay holds the model: run them side by side
        if sync.get("sha"):
            par.add("suite", lambda: n.step("suite", suite, n, sync["sha"]))
        n.step("replay", replay, n)
        if "suite" in par.threads:
            par.get("suite")
            su = n.d["steps"].get("suite") or {}
            if su.get("fails"):  # the replay is done: re-run each failure once with the model idle
                still, flaky = confirm_fails(Path(su["wt"]), set(su["fails"]))
                su.update(fails=sorted(still), flaky=flaky, tails={t: v for t, v in su["tails"].items() if t in still})
                if not still and not dry:
                    n.state.pop("red_since", None)
                    n.state["red_tests"] = []
        n.step("genius", genius_validity)
        w = n.d["work"] = worklist(n)
        kind, why = decide(n, w)
        w.update(kind=kind, why=why)
        if kind == "none":
            n.d["round"] = {"status": "none", "why": why}
        elif phase_a:  # a hand test of Phase A: stop before any Opus round
            n.d["round"] = {"status": "phase-a", "kind": kind, "why": f"Phase A only (test run): would run a {kind} round"}
        else:
            n.d["round"] = n.step("round", fix_round, n, kind, w)
            r = n.d["round"]
            if not dry and r.get("status") in TRIED:
                att = n.state.setdefault("attempts", {})
                for e in w.get("backlog") or []:
                    att.setdefault(e["id"], []).append(date)
            if kind in ("genius", "genius-check"):
                n.step("ledger", ledger_entry, n, r)
        parked = n.state.get("parked")
        if parked and parked.get("date") != date and not dry:  # still waiting after tonight
            parked["nights"] = int(parked.get("nights") or 0) + 1
            if parked["nights"] > PARK_MAX_NIGHTS:
                git("branch", "-D", parked["branch"])
                n.d["problems"].append({"step": "parked", "error": f"{parked['branch']} waited {PARK_MAX_NIGHTS} nights "
                                                                   "without a check and was dropped"})
                n.state.pop("parked", None)
    except Exception as e:  # noqa: BLE001
        traceback.print_exc()
        n.d["problems"].append({"step": "night", "error": f"{type(e).__name__}: {e}"[:300]})
    except SystemExit:  # SIGTERM from outside (on_term): still write the report and the text
        n.d["problems"].append({"step": "night", "error": "stopped from outside (SIGTERM) before it finished"})
        raise
    finally:
        wt = WT / "picky-night-main"
        if wt.exists():
            git("worktree", "remove", "--force", str(wt))
        n.d["finished"] = dt.datetime.now(CT).isoformat(timespec="minutes")
        n.save_state()
        try:
            text = compose_text(n)
        except Exception as e:  # noqa: BLE001
            text = f"Picky night ran but its text broke ({clip(repr(e), 120)}). Report: {OUT}/reports/report-{date}{suffix}.md"
        n.d["text"] = text
        write(OUT / "nights" / f"night-{date}{suffix}.json", json.dumps(n.d, indent=1, default=str))
        try:
            rep = report(n, text)
        except Exception as e:  # noqa: BLE001
            rep = f"# Picky night {date}\n\nreport failed: {e!r}\n\n```\n{text}\n```\n"
        write(OUT / "reports" / f"report-{date}{suffix}.md", rep)
        write(OUT / "texts" / f"text-{date}{suffix}.txt", text + "\n")
    return n


def on_term(signum, frame) -> None:
    """Killed from outside (11-30: a teammate stopped a test run to free the model for live Picky): stop this job's
    children (suite, exams) and any side sidecar on a throwaway worktree, then unwind so night() writes its report."""
    signal.signal(signal.SIGTERM, signal.SIG_IGN)
    try:
        if os.getpgid(0) == os.getpid():  # the wrapper starts the job as its own process group
            os.killpg(os.getpid(), signal.SIGTERM)
        if os.environ.get("PICKY_NIGHT_NO_PKILL") != "1":  # tests: never touch a real night's sidecars
            subprocess.run(["pkill", "-f", r"/private/tmp/picky-[^ ]*/server/group_chat\.py"], timeout=10)
    except (OSError, subprocess.TimeoutExpired):
        pass
    raise SystemExit(143)


def main(argv=None) -> int:
    ap = argparse.ArgumentParser(prog="picky_night.py")
    ap.add_argument("cmd", choices=["run"])
    ap.add_argument("--dry-run", action="store_true", help="no Opus, merges, release or text; no cursor/fixture writes")
    ap.add_argument("--date", default=None)
    ap.add_argument("--phase-a", action="store_true", help="real Phase A, then stop before any Opus round")
    a = ap.parse_args(argv)
    start = float(os.environ.get("PICKY_NIGHT_START") or time.time())
    job = os.environ.pop("PICKY_NONBOOSTER_JOB", "")  # in-process only: the suite / Opus's shell must not inherit it
    if job:
        import picky_claude
        picky_claude.nonbooster_job = lambda: job
    date = a.date or fl.today_ct()
    signal.signal(signal.SIGTERM, on_term)
    n = night(date, a.dry_run, start, a.phase_a)
    print("\n" + n.d["text"])
    return 0


if __name__ == "__main__":
    sys.exit(main())
