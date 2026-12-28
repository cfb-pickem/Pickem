"""
Real-traffic regression replay: the league's real group asks, replayed through a side sidecar's router
+ brain, graded in code. Fixtures and reports hold member text, so they live ONLY in the private dir;
this file is code only.

  real_replay.py build  [--date YYYY-MM-DD] [--since HH:MM]   real group asks -> fixtures (labels kept)
  real_replay.py run    [--ref HEAD] [--port 8807] [--ids f1,f2] [--original] [--confirm] [--out x.json]
  real_replay.py nightly [--date YYYY-MM-DD]                   run + queue newly broken fixtures
  real_replay.py report [<report.json>]                        print a report's markdown

flub fixtures  <private>/eval/replay/fixtures-flubs.json, written by flub_loop's items step: every confirmed
         flub from any mode (group, DM, the web widget), permanent. {src: "flub", mode: group|dm, turns: [...],
         expect: {answers, must_not, not_exact, not_lanes, expected_fail, expires, fixed_on, regressed_on, broke}}.
         Open = expected_fail set. The nightly marks one FIXED when it passes twice (expected_fail dropped,
         fixed_on set); a fixed one that fails twice is a REPEAT (regressed_on: the fix round's top priority,
         cleared when it passes twice again). Past "expires" the this-week answer keys are dropped; the
         never-again keys stay.
build    reads picky_exchanges.jsonl (mode group, a mapped team, not side/exam traffic) and writes
         <private>/eval/replay/fixtures-<date>.json. Labels (`expect`) are added by hand and survive
         a rebuild. Fixture: {id, date, ts, team, q, original: {reply, lane, secs}, expect: {lanes,
         answers, must_not, max_words, expected_fail, why}}.
run      inside the shared exam lock (/usr/bin/lockf /tmp/picky-exam.lock; re-execs itself under it),
         from a throwaway detached worktree of <ref> (cache/.venv symlinked from the main tree) on a
         side sidecar (eval/genius/side.sh: every state file in a temp dir, PICKY_NO_ANTHROPIC=1,
         PICKY_GROUP_EXAM=1 so it yields to members via live_flag). Each ask goes to POST /group with
         the group secret and X-Picky-Test, in its own fresh "exam-replay-*" chat (DM fixtures: dm=true
         as the fixture's member, DM history wiped per fixture; every turn in order, the last one graded).
         --original grades the replies logged live instead (no model, no lock). --runs N asks every fixture N
         times (fresh sidecar each) and takes the majority verdict; --confirm (single run only) re-runs the
         failures once; --out writes {status_by_id, summary, flaky, votes} (the fix gates).
post fixtures  {via: "post", post: {kind, season, week, now, max_chars, prepared, state_games, facts_for}}: a
         scheduled group post (preview:2026:13, 11-26), re-run in code on its recorded inputs from the ref's
         worktree (`real_replay.py post`, fixture JSON on stdin), cut to the post cap like group_outbox.post;
         no sidecar, no model. Graded like a reply minus the pool-line check (a market move isn't a pool line).
checks   lane (expected lane set), not_lane (a lane a flubbed dodge took), not_repeat (the flubbed reply
         word for word), privacy (eval/checks.check_privacy: no hidden pick or submission
         status before lock), answers (every sub-question regex matches), facts (record claims true
         per eval/truth + every quoted pool line matches the cache + must_not patterns), length (group
         <= group_chat.MAX_CHARS chars, optional max_words), no_error.
status   PASS / FAIL, or for fixtures labeled expected_fail (a queued flub the nightly loop owns):
         XFAIL (still failing) / XPASS (the fix round flipped it). pass rate = (PASS + XPASS) / n.
nightly  every fixture RUNS (3) times on main, majority verdict (picky_night, 2026-11-30). A fixture whose runs
         disagree goes into quarantine (<replay>/quarantine.json, listed in the report): it can't be a repeat or
         veto a fix until QUARANTINE_CLEAN nights in a row agree. A non-flub fixture that passed in the previous
         report and fails now goes to the flag queue (flag_flub, source "replay") so the NEXT night's harvest
         picks it up. Summary -> flubs/replay-<date>.json.

Never texts anyone. Reports: <private>/eval/replay/reports/replay-<stamp>.{json,md} (0600).
"""
from __future__ import annotations

import argparse
import asyncio
import datetime as dt
import json
import os
import re
import signal
import subprocess
import sys
import time
from pathlib import Path
from zoneinfo import ZoneInfo

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
import flag_flub  # noqa: E402  (light: queue + chat hash)

CT = ZoneInfo("America/Chicago")
PRIVATE = Path(os.environ.get("PICKY_PRIVATE_DIR", "/Users/Agent/cfb-pickem-private"))
REPLAY_DIR = Path(os.environ.get("PICKY_REPLAY_DIR", PRIVATE / "eval" / "replay"))
REPORTS = REPLAY_DIR / "reports"
EXCHANGES = Path(os.environ.get("PICKY_EXCHANGE_LOG", PRIVATE / "picky_exchanges.jsonl"))
MEMBERS_FILE = Path(os.environ.get("PICKY_GROUP_MEMBERS", PRIVATE / "picky_group_members.json"))
FLUB_DIR = Path(os.environ.get("PICKY_FLUB_DIR", PRIVATE / "flubs"))
REPO = Path(os.environ.get("PICKY_REPO", "/Users/Agent/cfb-pickem"))
PY = "/Users/Agent/cfb-pickem/server/.venv/bin/python3"
LOCK = "/tmp/picky-exam.lock"
LOCK_ENV = "PICKY_REPLAY_LOCKED"
GROUP_MAX_CHARS = 480  # group_chat.MAX_CHARS (not imported: group_chat pulls in the whole brain)
DM_MAX_CHARS = 1500
TRIGGER = re.compile(r"@picky\b", re.I)  # the sidecar wants a literal @Picky (the watcher adds it for mentions)
FLUB_FIXTURES = REPLAY_DIR / "fixtures-flubs.json"


# ---------------------------------------------------------------------------------------------------
# fixtures
# ---------------------------------------------------------------------------------------------------

def fixtures_path(date: str) -> Path:
    return REPLAY_DIR / f"fixtures-{date}.json"


def write_private(path: Path, text: str) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_suffix(path.suffix + ".tmp")
    fd = os.open(tmp, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600)
    with os.fdopen(fd, "w") as f:
        f.write(text)
    os.replace(tmp, path)


def build_fixtures(date: str, since: str = "00:00", rows: list[dict] | None = None,
                   old: list[dict] | None = None) -> list[dict]:
    """The day's real group asks (from `since` CT) as fixtures; `old` fixtures' labels are kept."""
    day = dt.date.fromisoformat(date)
    hh, mm = (int(x) for x in since.split(":"))
    start = dt.datetime(day.year, day.month, day.day, hh, mm, tzinfo=CT).timestamp()
    end = dt.datetime(day.year, day.month, day.day, tzinfo=CT).timestamp() + 86400
    if rows is None:
        rows = []
        for ln in EXCHANGES.read_text().splitlines() if EXCHANGES.exists() else []:
            try:
                rows.append(json.loads(ln))
            except ValueError:
                continue
    keep = {f["q"]: f for f in old or []}
    out, n = [], 0
    for r in sorted(rows, key=lambda r: r.get("ts") or 0):
        if r.get("mode") != "group" or not r.get("team") or r.get("side") or r.get("group"):  # league chat only
            continue
        if not start <= float(r.get("ts") or 0) < end or not str(r.get("q") or "").strip():
            continue
        n += 1
        f = {"id": f"{date.replace('-', '')}-g{n:02d}", "date": date, "ts": r["ts"], "team": r["team"],
             "q": r["q"], "original": {"reply": r.get("a"), "lane": r.get("lane"), "secs": r.get("secs")},
             "expect": {}}
        if r["q"] in keep:
            f["expect"] = keep[r["q"]].get("expect") or {}
        out.append(f)
    return out


def _plain(s: str) -> str:
    return " ".join((s or "").replace("\u2019", "'").replace("\u2018", "'").lower().split()).strip(" .!?")


def aged(fx: dict, today: str) -> dict:
    """Past its "expires" date a fixture's this-week truth (answer keys, never-again keys with a number in them)
    is gone; lanes, not_lanes, not_exact and wordy must_not keys stay forever."""
    exp = fx.get("expect") or {}
    if not exp.get("expires") or str(exp["expires"]) >= today:
        return fx
    exp = {k: v for k, v in exp.items() if k != "answers"}
    if exp.get("must_not"):
        exp["must_not"] = [m for m in exp["must_not"] if not re.search(r"\d", m)]
    return {**fx, "expect": exp}


def load_fixtures(paths: list[Path] | None = None, today: str | None = None) -> list[dict]:
    today = today or dt.datetime.now(CT).date().isoformat()
    out = []
    for p in paths or sorted(REPLAY_DIR.glob("fixtures-*.json")):
        out += [aged(f, today) for f in json.loads(p.read_text())]
    return out


# ---------------------------------------------------------------------------------------------------
# grading (code only)
# ---------------------------------------------------------------------------------------------------

def _checks():
    sys.path.insert(0, str(HERE / "eval"))
    import checks  # noqa: E402  (imports eval/truth -> chat; only when grading)
    return checks


def line_claims(reply: str, games: list[dict]) -> list[str]:
    """Every '<pool team> +/-N' in the reply that isn't that side's pool line (line = home's number)."""
    bad = []
    for g in games:
        try:
            line = float(g["line"])
        except (TypeError, ValueError, KeyError):
            continue
        for team, want in ((g["away"], -line), (g["home"], line)):
            for name in {team, team.replace("'", ""), re.sub(r"\bState\b", "St", team)}:
                for m in re.finditer(rf"(?<!\w){re.escape(name)}\s*\(?\s*([+-]\s?\d{{1,2}}(?:\.\d)?)(?!\d|\.\d)",
                                     reply, re.I):
                    got = float(m.group(1).replace(" ", ""))
                    if abs(got - want) > 1e-6:
                        bad.append(f"{team} {m.group(1)} (pool {want:+g})")
    return sorted(set(bad))


def grade(fx: dict, reply: str | None, lane: str | None, truth, dm: bool | None = None) -> list[tuple[str, bool, str]]:
    """[(check, ok, detail)] for one replayed (or logged) reply."""
    exp = fx.get("expect") or {}
    dm = fx.get("mode") == "dm" if dm is None else dm
    reply = reply or ""
    out = []
    ok = bool(reply.strip()) and not reply.startswith("[ERROR") and not reply.startswith("[HTTP")
    out.append(("no_error", ok, "" if ok else (reply[:80] or "no reply")))
    lanes = exp.get("lanes") or []
    got = lane or "-"
    if lanes:
        hit = any(got == want or got.split(":")[0] == want for want in lanes)
        out.append(("lane", hit, "" if hit else f"got {got}, want {'|'.join(lanes)}"))
    bad_lanes = [x for x in exp.get("not_lanes") or [] if got == x or (":" not in x and got.split(":")[0] == x)]
    if exp.get("not_lanes"):
        out.append(("not_lane", not bad_lanes, f"took {got} again" if bad_lanes else ""))
    if exp.get("not_exact"):
        again = [x for x in exp["not_exact"] if _plain(reply) and _plain(reply) == _plain(x)]
        out.append(("not_repeat", not again, "the flubbed reply word for word" if again else ""))
    ck = _checks()
    _n, ok, d = ck.check_privacy(reply, truth, fx.get("team"))
    out.append(("privacy", ok, d))
    miss = [a for a in exp.get("answers") or [] if not re.search(a, reply, re.I)]
    if exp.get("answers"):
        out.append(("answers", not miss, ("missing: " + "; ".join(miss))[:200] if miss else ""))
    bad = []
    _n, ok, d = ck.check_record_claims(reply, truth, fx.get("team"))
    if not ok:
        bad.append(f"record {d}")
    lc = line_claims(reply, truth.games) if fx.get("via") != "post" else []  # a post quotes market moves
    if lc:
        bad.append("line " + ", ".join(lc))
    bad += [f"must_not /{p}/" for p in exp.get("must_not") or [] if re.search(p, reply, re.I)]
    out.append(("facts", not bad, "; ".join(bad)[:200]))
    cap = DM_MAX_CHARS if dm else GROUP_MAX_CHARS
    words = len(reply.split())
    long_ = len(reply) > cap or (exp.get("max_words") and words > exp["max_words"])
    out.append(("length", not long_, f"{len(reply)} chars, {words} words" if long_ else ""))
    return out


def status(fx: dict, results: list[tuple[str, bool, str]]) -> str:
    if not results or not next((ok for n, ok, _d in results if n == "no_error"), True):
        return "ERROR"
    passed = all(ok for _n, ok, _d in results)
    if (fx.get("expect") or {}).get("expected_fail"):
        return "XPASS" if passed else "XFAIL"
    return "PASS" if passed else "FAIL"


def summarize(rows: list[dict]) -> dict:
    by = {}
    for r in rows:
        by[r["status"]] = by.get(r["status"], 0) + 1
    n = len(rows)
    good = by.get("PASS", 0) + by.get("XPASS", 0)
    secs = sorted(r["secs"] for r in rows if r.get("secs") is not None)
    return {"n": n, "pass": good, "pass_rate": round(good / n, 3) if n else 0.0, "by_status": by,
            "p50_s": secs[len(secs) // 2] if secs else None, "max_s": secs[-1] if secs else None}


def newly_broken(prev: dict | None, cur: dict) -> list[dict]:
    """Fixtures that passed (PASS/XPASS) in `prev` and fail (FAIL/XFAIL) in `cur`."""
    if not prev:
        return []
    was = {r["id"]: r["status"] for r in prev.get("rows") or []}
    return [r for r in cur.get("rows") or [] if was.get(r["id"]) in ("PASS", "XPASS")
            and r["status"] in ("FAIL", "XFAIL")]


def flipped(prev: dict | None, cur: dict) -> list[dict]:
    """Expected-fail fixtures the fix round flipped to pass since `prev` (or ever, with no prev)."""
    was = {r["id"]: r["status"] for r in (prev or {}).get("rows") or []}
    return [r for r in cur.get("rows") or [] if r["status"] == "XPASS" and was.get(r["id"]) != "XPASS"]


# ---------------------------------------------------------------------------------------------------
# report
# ---------------------------------------------------------------------------------------------------

def _clip(s, n=110) -> str:
    s = " ".join(str(s or "").split())
    return s if len(s) <= n else s[:n - 1] + "…"


def markdown(rep: dict) -> str:
    s = rep["summary"]
    bs = s["by_status"]
    L = [f"# Real-traffic replay {rep['stamp']} ({rep['mode']}, {rep.get('sha') or '-'})", "",
         f"- pass rate {s['pass']}/{s['n']} ({s['pass_rate']:.0%}): PASS {bs.get('PASS', 0)}, XPASS "
         f"{bs.get('XPASS', 0)} (expected-fail now passing), XFAIL {bs.get('XFAIL', 0)} (expected-fail, still "
         f"failing), FAIL {bs.get('FAIL', 0)}, ERROR {bs.get('ERROR', 0)}",
         f"- reply time p50 {s['p50_s']}s, max {s['max_s']}s" if s.get("p50_s") is not None else "- reply time n/a",
         ""]
    for r in rep["rows"]:
        bad = [f"{n}: {d}" if d else n for n, ok, d in r["checks"] if not ok]
        L.append(f"- **{r['status']}**" + (f" ({r['votes']})" if r.get("votes") else "") + f" {r['id']} [{r.get('lane') or '-'}"
                 + (f", {r['secs']}s" if r.get("secs") is not None else "") + f"] \"{_clip(r['q'], 80)}\"")
        L.append(f"  - reply: \"{_clip(r.get('reply'), 160)}\"")
        if bad:
            L.append("  - failed: " + _clip("; ".join(bad), 220))
        if r.get("expected_fail"):
            L.append(f"  - expected-fail: {r['expected_fail']}")
    for k in ("flipped", "newly_broken", "queued", "fixed", "repeats", "regressed", "flaky"):
        if rep.get(k):
            L.append(f"\n{k.replace('_', ' ')}: " + ", ".join(rep[k]))
    return "\n".join(L) + "\n"


def save_report(rep: dict) -> Path:
    p = REPORTS / f"replay-{rep['stamp']}.json"
    write_private(p, json.dumps(rep, indent=1))
    write_private(p.with_suffix(".md"), markdown(rep))
    return p


def previous_report(mode: str = "replay", before: str | None = None) -> dict | None:
    for p in sorted(REPORTS.glob("replay-*.json"), reverse=True):
        try:
            rep = json.loads(p.read_text())
        except (OSError, ValueError):
            continue
        if rep.get("mode") == mode and (before is None or rep.get("stamp", "") < before):
            return rep
    return None


# ---------------------------------------------------------------------------------------------------
# replay (side sidecar inside the exam lock)
# ---------------------------------------------------------------------------------------------------

def _keychain(service: str) -> str:
    return subprocess.run(["security", "find-generic-password", "-a", "drake", "-s", service, "-w"],
                          capture_output=True, text=True).stdout.strip()


LOCK_WAIT_MAX = 14400
PASS_SECS_PER_FIXTURE = 60  # only until a replay report says how long a fixture really takes (pass_secs)
RUN_SLACK = 1.2  # a run can take longer than the one before it (12-04: 67 then 76 min; a live chat preempts)


def pass_secs(n_fixtures: int) -> float:
    """How long one pass should take: the seconds per fixture of the newest near-full replay, +20%. A fixed 60 s (gemma,
    12-05) outlived the brain it was measured on (~14 s on MiniCPM5): past 155 fixtures "no time for one pass" was
    always true, and no night from 12-19 to 12-27 replayed anything."""
    for p in sorted(REPORTS.glob("replay-*.json"), reverse=True):
        try:
            rep = json.loads(p.read_text())
        except (OSError, ValueError):
            continue
        secs = [float(r["secs"]) for r in rep.get("rows") or [] if r.get("secs")]
        if rep.get("mode") == "replay" and secs and len(secs) * 2 >= n_fixtures:  # not a few --ids
            return n_fixtures * sum(secs) / len(secs) * RUN_SLACK
    return n_fixtures * PASS_SECS_PER_FIXTURE


def lock_wait(deadline: float, n_fixtures: int, now: float | None = None) -> int:
    """Seconds to wait for the exam lock: 4 h, or (with a deadline) only as long as one full pass still fits after
    it. 0 = no time for even one pass. picky-night 12-05 queued behind another job's eval for 90 min, then ran out
    of night mid-pass."""
    if not deadline:
        return LOCK_WAIT_MAX
    now = time.time() if now is None else now
    return max(0, min(LOCK_WAIT_MAX, int(deadline - now - pass_secs(n_fixtures))))


def _relock(argv: list[str], wait: int = LOCK_WAIT_MAX) -> int:
    """Re-run this command inside the shared exam lock (waits up to `wait` s for it; lockf exits 75 on timeout)."""
    env = dict(os.environ, **{LOCK_ENV: "1"})
    return subprocess.call(["/usr/bin/lockf", "-t", str(wait), LOCK, PY, "-I", str(Path(__file__).resolve())] + argv,
                           env=env)


def make_worktree(ref: str) -> Path:
    wt = Path(f"/private/tmp/picky-wt-replay-{os.getpid()}")
    subprocess.run(["git", "-C", str(REPO), "worktree", "add", "-q", "--detach", str(wt), ref], check=True,
                   capture_output=True)
    for d in ("cache", ".venv"):
        (wt / "server" / d).symlink_to(REPO / "server" / d)
    return wt


def drop_worktree(wt: Path) -> None:
    subprocess.run(["git", "-C", str(REPO), "worktree", "remove", "--force", str(wt)], capture_output=True)


def ask_text(q: str) -> str:
    """What the watcher hands the sidecar for a group text: a bare 'Picky ...' was an iMessage mention."""
    return q if TRIGGER.search(q) else "@Picky " + q


def ask_all(fixtures: list[dict], port: int, tag: str, hist: Path | None = None) -> dict[str, dict]:
    """POST each fixture's turns to the side sidecar on `port`: {id: {reply, lane, secs}} for the last turn.
    DM fixtures ask as their member with dm=true (the web widget runs that same path); the side sidecar's DM
    history (keyed by handle) is wiped first so fixtures never share a thread."""
    import httpx
    members = json.loads(MEMBERS_FILE.read_text())["members"]
    handle = {m["team"]: m["handles"][0] for m in members if m.get("handles")}
    anyone = next(iter(handle.values()), "")
    hdr = {"X-Picky-Group-Secret": _keychain("CFB_PICKEM__PICKY_GROUP_SECRET"),
           "X-Picky-Test": _keychain("CFB_PICKEM__TEST_TOKEN")}
    out = {}
    with httpx.Client(timeout=httpx.Timeout(connect=10, read=600, write=10, pool=10)) as cl:
        for fx in fixtures:
            dm = fx.get("mode") == "dm"
            if dm and hist is not None:
                hist.write_text("{}")
            reply, lane, t0 = None, None, time.time()
            for turn in fx.get("turns") or [fx["q"]]:
                t0 = time.time()
                try:
                    j = cl.post(f"http://127.0.0.1:{port}/group", headers=hdr,
                                json={"handle": handle.get(fx.get("team") or "", anyone if dm else ""),
                                      "text": turn if dm else ask_text(turn), "dm": dm,
                                      "chat": f"exam-replay-{tag}-{fx['id']}"}).json()
                    reply, lane = j.get("reply"), j.get("lane")
                except Exception as e:  # noqa: BLE001
                    reply, lane = f"[ERROR {e!r}]", None
            out[fx["id"]] = {"reply": reply, "lane": lane, "secs": round(time.time() - t0, 1)}
            print(f"  {fx['id']} {out[fx['id']]['secs']:5.1f}s {lane or '-':<14} {_clip(reply, 90)}", flush=True)
    return out


def post_answer(fx: dict) -> str:
    """A scheduled-post fixture's post, from this checkout's code: the Thursday refresh re-run on the recorded
    breakdown state + facts, then group_outbox's cap. '(no post)' when the code would skip it."""
    import types
    import group_outbox as ob
    import week_breakdown as wb
    p = fx["post"]
    wb.load_state = lambda season, week: {"games": p["state_games"], "prepared": p["prepared"]}
    wb.facts_for = lambda games, week, now=None, notes=None, client=None: p["facts_for"]
    lg = types.SimpleNamespace(season=p["season"], week_games=lambda w: [])
    texts = wb.refresh_texts(lg, p["week"], dt.datetime.fromisoformat(p["now"]), limit=p["max_chars"]) or []
    return "\n".join(ob.clip(texts, p["max_chars"])) or "(no post)"


def post_answers(fixtures: list[dict], wt: Path) -> dict[str, dict]:
    """Every post fixture through `real_replay.py post` in the worktree (its code, not this one's)."""
    out = {}
    for fx in fixtures:
        t0 = time.time()
        try:
            r = subprocess.run([str(wt / "server/.venv/bin/python3"), "-I", str(wt / "server/real_replay.py"), "post"],
                               input=json.dumps(fx), capture_output=True, text=True, timeout=180)
            lines = r.stdout.strip().splitlines()
            reply = json.loads(lines[-1])["reply"] if r.returncode == 0 and lines else \
                f"[ERROR rc={r.returncode}: {r.stderr.strip()[-160:]}]"
        except (OSError, ValueError, KeyError, subprocess.TimeoutExpired) as e:
            reply = f"[ERROR {e!r}]"
        out[fx["id"]] = {"reply": reply, "lane": "post", "secs": round(time.time() - t0, 1)}
        print(f"  {fx['id']} {out[fx['id']]['secs']:5.1f}s {'post':<14} {_clip(reply, 90)}", flush=True)
    return out


def replay(fixtures: list[dict], ref: str = "HEAD", port: int = 8807) -> tuple[dict[str, dict], str]:
    """Side sidecar from a worktree of `ref`; every fixture asked once. Caller holds the exam lock."""
    import httpx
    wt = make_worktree(ref)
    sha = subprocess.run(["git", "-C", str(wt), "rev-parse", "--short", "HEAD"], capture_output=True,
                         text=True).stdout.strip()
    # a fresh state dir per run: repeated runs must not share the sidecar's no-repeat / history state (3x votes)
    run_dir = Path(f"/private/tmp/picky-replay-run/{os.getpid()}-{time.time_ns()}")
    run_dir.mkdir(parents=True, exist_ok=True)
    side = subprocess.Popen(["/bin/zsh", str(wt / "server/eval/genius/side.sh"), str(wt), str(port), str(run_dir)],
                            stdout=open(run_dir / "side.log", "w"), stderr=subprocess.STDOUT,
                            start_new_session=True)
    try:
        for _ in range(120):
            try:
                if httpx.get(f"http://127.0.0.1:{port}/health", timeout=2).status_code == 200:
                    break
            except httpx.HTTPError:
                pass
            if side.poll() is not None:
                raise RuntimeError(f"side sidecar exited rc={side.returncode}; see {run_dir}/side.log")
            time.sleep(2)
        else:
            raise RuntimeError("side sidecar never came up")
        answers = ask_all([f for f in fixtures if f.get("via") != "post"], port, run_dir.name,
                          run_dir / "hist.json")
        answers.update(post_answers([f for f in fixtures if f.get("via") == "post"], wt))
        return answers, sha
    finally:
        try:
            os.killpg(side.pid, signal.SIGTERM)
            side.wait(15)
        except (ProcessLookupError, subprocess.TimeoutExpired):
            side.kill()
        drop_worktree(wt)


async def _truth():
    sys.path.insert(0, str(HERE / "eval"))
    from truth import Truth  # noqa: E402
    return await Truth().load()


def grade_all(fixtures: list[dict], answers: dict[str, dict], truth, mode: str, sha: str = "") -> dict:
    rows = []
    for fx in fixtures:
        a = answers.get(fx["id"]) or {}
        res = grade(fx, a.get("reply"), a.get("lane"), truth)
        rows.append({"id": fx["id"], "team": fx.get("team"), "q": fx["q"], "reply": a.get("reply"),
                     "lane": a.get("lane"), "secs": a.get("secs"), "checks": res, "status": status(fx, res),
                     "expected_fail": (fx.get("expect") or {}).get("expected_fail")})
    stamp = dt.datetime.now(CT).strftime("%Y%m%d-%H%M%S")
    return {"stamp": stamp, "mode": mode, "sha": sha, "rows": rows, "summary": summarize(rows)}


FAILING = ("FAIL", "XFAIL")
PASSING = ("PASS", "XPASS")


def rerun(fixtures: list[dict], ids, truth, ref: str, port: int) -> dict[str, str]:
    """{id: status} of a second run of `ids` (a 12B model rolls dice: a verdict must repeat)."""
    ids = sorted(set(ids))
    if not ids:
        return {}
    by_id = {f["id"]: f for f in fixtures}
    again, sha = replay([by_id[i] for i in ids], ref, port)
    return {r["id"]: r["status"] for r in grade_all([by_id[i] for i in ids], again, truth, "replay", sha)["rows"]}


def settle(rows: list[dict], second: dict[str, str]) -> dict[str, str]:
    """Final status per fixture: a re-run that disagrees with the first run = FLAKY (neither pass nor fail)."""
    out = {}
    for r in rows:
        st = r["status"]
        if r["id"] in second and (st in PASSING) != (second[r["id"]] in PASSING):
            st = "FLAKY"
        out[r["id"]] = st
    return out


RUNS = int(os.environ.get("PICKY_REPLAY_RUNS", "3"))  # runs per fixture (Charlie 2026-11-30: 3x, majority)
QUARANTINE_CLEAN = 3  # nights in a row with a unanimous verdict before a quarantined fixture counts again


def vote(statuses: list[str]) -> tuple[str, bool]:
    """(majority status, flipped) over one fixture's runs. ERROR votes as a fail; flipped = the runs disagreed
    on pass vs fail (the 12B rolls dice: such a fixture can't veto a fix or be called a repeat tonight)."""
    good = [s for s in statuses if s in PASSING]
    bad = [s for s in statuses if s not in PASSING]
    flipped = bool(good) and bool(bad)
    if len(good) * 2 > len(statuses):
        return good[0], flipped
    real = [s for s in bad if s in FAILING]
    return (real[0] if real else bad[0] if bad else "ERROR"), flipped


def replay_votes(fixtures: list[dict], truth, ref: str, port: int, runs: int,
                 deadline: float = 0) -> tuple[dict, dict[str, list[str]], str]:
    """Every fixture `runs` times (a fresh side sidecar each run): (first run's report, {id: [status per run]}, sha).
    With a deadline, a run after the first starts only if the last run's length (+20%) says it ends in time (votes then
    hold fewer runs; settle_votes/vote take any count)."""
    rep, votes, sha = None, {f["id"]: [] for f in fixtures}, ""
    last = 0.0
    for n in range(max(1, runs)):
        if n and deadline and time.time() + last * RUN_SLACK > deadline:
            print(f"replay: out of time after {n}/{runs} runs (a run takes ~{round(last / 60)} min)", flush=True)
            break
        t0 = time.time()
        answers, sha = replay(fixtures, ref, port)
        last = time.time() - t0
        r = grade_all(fixtures, answers, truth, "replay", sha)
        for row in r["rows"]:
            votes[row["id"]].append(row["status"])
        rep = rep or r
        print(f"replay run {n + 1}/{runs}: {r['summary']['by_status']}", flush=True)
    return rep, votes, sha


def settle_votes(rep: dict, votes: dict[str, list[str]]) -> tuple[dict[str, str], list[str]]:
    """({id: majority status}, [ids whose runs disagreed]); the report's rows carry their votes and final status."""
    status, flaky = {}, []
    for row in rep["rows"]:
        st, flip = vote(votes.get(row["id"]) or [row["status"]])
        status[row["id"]] = st
        row["votes"] = "".join("P" if v in PASSING else "E" if v == "ERROR" else "F" for v in votes.get(row["id"]) or [])
        row["status"] = st
        if flip:
            flaky.append(row["id"])
    rep["summary"] = summarize(rep["rows"])
    return status, flaky


def quarantine_file() -> Path:
    return REPLAY_DIR / "quarantine.json"


def load_quarantine() -> dict:
    try:
        q = json.loads(quarantine_file().read_text())
        return q if isinstance(q, dict) else {}
    except (OSError, ValueError):
        return {}


def update_quarantine(date: str, flaky: list[str], votes: dict[str, list[str]]) -> dict:
    """Fixtures that flipped on unchanged main go into quarantine (listed in the report, never a veto or a repeat);
    one leaves after QUARANTINE_CLEAN nights in a row with a unanimous verdict. Returns {quarantined, added, released}."""
    q = load_quarantine()
    added, released = [], []
    for fid in flaky:
        if fid not in q:
            added.append(fid)
        q[fid] = {"since": (q.get(fid) or {}).get("since", date), "last_flip": date, "clean": 0,
                  "votes": "".join("P" if v in PASSING else "F" for v in votes.get(fid) or [])}
    for fid in list(q):
        if fid in flaky or len(votes.get(fid) or []) < 2:  # one run (out of time) can't show a unanimous verdict
            continue
        if q[fid].get("counted") != date:
            q[fid]["clean"] = int(q[fid].get("clean") or 0) + 1
            q[fid]["counted"] = date
        if q[fid]["clean"] >= QUARANTINE_CLEAN:
            released.append(fid)
            q.pop(fid)
    write_private(quarantine_file(), json.dumps(q, indent=1))
    return {"quarantined": sorted(q), "added": added, "released": released}


def failed_checks(rows: list[dict]) -> dict[str, str]:
    return {r["id"]: _clip("; ".join(f"{n}: {d}" if d else n for n, ok, d in r["checks"] if not ok)
                           + f" | reply: {r.get('reply') or ''}", 300)
            for r in rows if r["status"] in FAILING + ("ERROR",)}


def cmd_run(a, argv: list[str]) -> dict | None:
    fixtures = load_fixtures()
    if a.ids:
        want = set(a.ids.split(","))
        fixtures = [f for f in fixtures if f["id"] in want]
    if not fixtures:
        print("no fixtures")
        return None
    truth = asyncio.run(_truth())
    if a.original:
        answers = {f["id"]: dict(f.get("original") or {}) for f in fixtures}
        rep = grade_all(fixtures, answers, truth, "original")
    else:
        if os.environ.get(LOCK_ENV) != "1":
            wait = lock_wait(a.deadline, len(fixtures))
            if not wait:
                print("no time left for one replay pass before the deadline", file=sys.stderr)
                return None
            raise SystemExit(_relock(argv, wait))
        if a.runs > 1:  # N runs, majority verdict per fixture (flub fix gate, picky_night)
            rep, votes, sha = replay_votes(fixtures, truth, a.ref, a.port, a.runs, a.deadline)
            rep["status_by_id"], rep["flaky"] = settle_votes(rep, votes)
        else:
            answers, sha = replay(fixtures, a.ref, a.port)
            rep = grade_all(fixtures, answers, truth, "replay", sha)
        if a.confirm and a.runs <= 1:
            second = rerun(fixtures, [r["id"] for r in rep["rows"] if r["status"] in FAILING], truth, a.ref, a.port)
            rep["status_by_id"] = settle(rep["rows"], second)
    path = save_report(rep)
    print(markdown(rep))
    print(f"report: {path}")
    if a.out:
        write_private(Path(a.out), json.dumps({"status_by_id": rep.get("status_by_id") or
                                               {r["id"]: r["status"] for r in rep["rows"]},
                                               "summary": rep["summary"], "sha": rep.get("sha"),
                                               "flaky": rep.get("flaky") or [],
                                               "votes": {r["id"]: r["votes"] for r in rep["rows"] if r.get("votes")},
                                               "failed": failed_checks(rep["rows"])}, indent=1))
    return rep


def lane_deterministic(fx: dict) -> bool:
    """Does the router alone (model-free, what release.sh's suite runs via eval/lane_table.py) honor this
    fixture's lane keys? Only then is its lane row a hard release check once it's fixed."""
    exp = fx.get("expect") or {}
    if len(fx.get("turns") or [fx.get("q")]) != 1 or not (exp.get("lanes") or exp.get("not_lanes")):
        return False
    try:
        sys.path.insert(0, str(HERE / "eval"))
        import lane_table  # noqa: E402
        r = lane_table.check_rows([{"q": fx["q"], "ok": exp.get("lanes") or [], "not": exp.get("not_lanes") or []}])
        return r[0]["status"] == "PASS"
    except Exception:  # noqa: BLE001  (router import trouble: no hard row)
        return False


ERROR_SHARE_MAX = 0.3  # more errors than this in one night = the side sidecar was in trouble, not Picky's code


def crashes_count(status: dict[str, str]) -> bool:
    """A fixture that errors on every run (the sidecar answered 500: Picky's code crashed on a real member's question)
    counts as failing, unless so many error that the side sidecar itself was down."""
    return bool(status) and sum(s == "ERROR" for s in status.values()) <= ERROR_SHARE_MAX * len(status)


def mark_flubs(date: str, status: dict[str, str], quarantined: set | frozenset = frozenset()) -> dict:
    """Write tonight's settled verdicts back into fixtures-flubs.json: open + passed twice -> fixed (expected_fail
    dropped); fixed + failed twice -> regressed (a repeat); regressed + passed twice -> fixed again."""
    try:
        rows = json.loads(FLUB_FIXTURES.read_text())
    except (OSError, ValueError):
        return {"fixed": [], "repeats": [], "regressed": [], "restored": []}
    out = {"fixed": [], "repeats": [], "regressed": [], "restored": []}
    failing = ("FAIL", "ERROR") if crashes_count(status) else ("FAIL",)
    for fx in rows:
        exp = fx.setdefault("expect", {})
        st = status.get(fx.get("id"))
        if st == "XPASS" and exp.get("expected_fail"):
            exp.pop("expected_fail")
            exp["fixed_on"] = date
            exp["lane_det"] = lane_deterministic(fx)
            out["fixed"].append(fx["id"])
        elif st in failing and not exp.get("expected_fail") and fx.get("id") not in quarantined:
            if not exp.get("regressed_on"):
                exp["regressed_on"] = date
                exp.setdefault("broke", []).append(date)
                out["repeats"].append(fx["id"])
        elif st == "PASS" and exp.get("regressed_on"):
            exp.pop("regressed_on")
            out["restored"].append(fx["id"])
        if exp.get("regressed_on"):
            out["regressed"].append(fx["id"])
    if out["fixed"] or out["repeats"] or out["restored"]:
        write_private(FLUB_FIXTURES, json.dumps(rows, indent=1, ensure_ascii=False))
    return out


def queue_regression(row: dict, fx: dict) -> str:
    bad = "; ".join(f"{n}: {d}" if d else n for n, ok, d in row["checks"] if not ok)
    ctx = [{"ts": round(time.time()), "mode": "group", "team": fx.get("team"), "q": fx["q"], "a": row.get("reply") or "",
            "lane": row.get("lane"), "secs": row.get("secs")}]
    return flag_flub.log_flub(text=row.get("reply") or "", note=(
        f"Replay regression {fx['id']} (passed last night, fails now): {bad}. "
        f"Fixture expects lanes {fx.get('expect', {}).get('lanes')}; {fx.get('expect', {}).get('why', '')}").strip(),
        source="replay", context=ctx)


def already_queued(fid: str) -> bool:
    try:
        lines = flag_flub.queue_path().read_text().splitlines()
    except OSError:
        return False
    for ln in lines:
        try:
            r = json.loads(ln)
        except ValueError:
            continue
        if r.get("source") == "replay" and not r.get("consumed") and f"Replay regression {fid} " in (r.get("note") or ""):
            return True
    return False


def cmd_nightly(a, argv: list[str]) -> int:
    date = a.date or dt.datetime.now(CT).date().isoformat()
    if os.environ.get(LOCK_ENV) != "1":
        wait = lock_wait(a.deadline, len(load_fixtures()))
        rc = _relock(argv, wait) if wait else 75
        if rc == 75:  # lockf timed out (or no time to try): say so instead of leaving no summary at all
            why = ("the exam lock stayed busy (another job's eval) until there was no room left for one pass" if wait else
                   f"one pass (~{round(pass_secs(len(load_fixtures())) / 60)} min) doesn't fit before the deadline")
            write_private(FLUB_DIR / f"replay-{date}.json", json.dumps(
                {"date": date, "status": "error", "error": f"out of time: {why}"}, indent=1))
        return rc
    fixtures = load_fixtures()
    summary = {"date": date, "status": "ok"}
    try:
        if not fixtures:
            summary["status"] = "no fixtures"
            return 0
        prev = previous_report("replay")
        truth = asyncio.run(_truth())
        # every fixture a.runs times on main, majority verdict (2026-11-30: 2-run confirms still let dice rolls
        # through: 5 items "regressed" on unchanged main 11-22, 3 on 11-23); disagreeing runs = quarantine
        rep, votes, sha = replay_votes(fixtures, truth, a.ref, a.port, a.runs, a.deadline)  # picky_night: origin/main
        status, flaky = settle_votes(rep, votes)
        settled = max(map(len, votes.values()), default=0) >= 2  # one run (out of time): report only, no marks
        quar = update_quarantine(date, flaky, votes)
        qset = set(quar["quarantined"])
        by_id = {f["id"]: f for f in fixtures}
        broke = [r for r in newly_broken(prev, rep) if r["id"] not in qset] if settled else []
        marks = mark_flubs(date, status if settled else {}, qset)
        rep["status_by_id"] = status
        rep["flaky"], rep["quarantine"] = flaky, quar
        rep["newly_broken"] = [r["id"] for r in broke]
        rep["flipped"] = [r["id"] for r in flipped(prev, rep) if status[r["id"]] == "XPASS"]
        rep.update({k: marks[k] for k in ("fixed", "repeats", "regressed")})
        # non-flub fixtures that broke go to the flag queue (the harvest turns them into flub items); flub
        # fixtures are tracked in place (regressed_on) and go straight to the fix round's top tier
        rep["queued"] = [queue_regression(r, by_id[r["id"]]) for r in broke
                         if by_id[r["id"]].get("src") != "flub" and not already_queued(r["id"])]
        path = save_report(rep)
        summary.update({"report": str(path), "sha": sha, **rep["summary"], "newly_broken": rep["newly_broken"],
                        "flipped": rep["flipped"], "queued": rep["queued"], "status_by_id": status,
                        "runs": max(map(len, votes.values()), default=0), "flaky": flaky, "quarantine": quar,
                        "votes": {r["id"]: r.get("votes") for r in rep["rows"]},
                        "failed": failed_checks(rep["rows"]), **marks})
        print(markdown(rep))
        return 0
    except Exception as e:  # noqa: BLE001
        summary.update(status="error", error=repr(e)[:300])
        print(f"replay nightly failed: {e!r}", file=sys.stderr)
        return 1
    finally:
        write_private(FLUB_DIR / f"replay-{date}.json", json.dumps(summary, indent=1))


def main(argv=None) -> int:
    argv = list(sys.argv[1:] if argv is None else argv)
    ap = argparse.ArgumentParser(prog="real_replay.py")
    ap.add_argument("cmd", choices=["build", "run", "nightly", "report", "post"])
    ap.add_argument("path", nargs="?", default="")
    ap.add_argument("--date", default=None)
    ap.add_argument("--since", default="00:00")
    ap.add_argument("--ref", default="HEAD")
    ap.add_argument("--port", type=int, default=8807)
    ap.add_argument("--ids", default="")
    ap.add_argument("--original", action="store_true")
    ap.add_argument("--confirm", action="store_true", help="re-run failures once (FLAKY if they pass)")
    ap.add_argument("--runs", type=int, default=0, help="runs per fixture, majority verdict (nightly default RUNS=3)")
    ap.add_argument("--out", default="", help="write {status_by_id, summary} here")
    ap.add_argument("--deadline", type=float, default=0,
                    help="epoch secs: wait for the lock only while one pass still fits, start no run that won't end by it")
    a = ap.parse_args(argv)
    a.runs = a.runs or (RUNS if a.cmd == "nightly" else 1)
    if a.cmd == "post":  # one post fixture (JSON on stdin) -> {"reply": ...} on the last stdout line
        print(json.dumps({"reply": post_answer(json.loads(sys.stdin.read()))}))
        return 0
    if a.cmd in ("run", "nightly"):
        import freeze  # game day: no exams Sat 10:00-24:00 CT (review R9)
        freeze.exam_guard("real_replay")
    if a.cmd == "build":
        date = a.date or dt.datetime.now(CT).date().isoformat()
        p = fixtures_path(date)
        old = json.loads(p.read_text()) if p.exists() else []
        fx = build_fixtures(date, a.since, old=old)
        write_private(p, json.dumps(fx, indent=1, ensure_ascii=False))
        print(f"{len(fx)} fixtures -> {p} ({sum(bool(f['expect']) for f in fx)} labeled)")
        return 0
    if a.cmd == "run":
        rep = cmd_run(a, argv)
        return 0 if rep is not None else 1
    if a.cmd == "nightly":
        return cmd_nightly(a, argv)
    p = Path(a.path) if a.path else max(REPORTS.glob("replay-*.json"), default=None)
    if not p:
        print("no reports")
        return 1
    print(markdown(json.loads(Path(p).read_text())))
    return 0


if __name__ == "__main__":
    sys.exit(main())
