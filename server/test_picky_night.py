"""
picky_night.py (the one nightly job, 2026-11-30), model-free: the quiz gate (3x vs 3x, noise, category drops), the
text-exam gate's noise allowance, replay breaks minus quarantine, the worklist (priority tiers, resting backlog),
the decision (no work = no Opus), weakened-test detection, the plain-English text (quiet night, shipped, rejected,
red > 24 h, Monday totals) and crash safety (a broken step still writes the report and the text). Temp dirs only.

Run:  ./.venv/bin/python3 -I test_picky_night.py
"""
from __future__ import annotations

import json
import os
import subprocess
import sys
import tempfile
import time
from pathlib import Path
from unittest.mock import patch

HERE = Path(__file__).resolve().parent
TMP = Path(tempfile.mkdtemp())
os.environ.update({"PICKY_NIGHT_DIR": str(TMP / "night"), "PICKY_PRIVATE_DIR": str(TMP), "PICKY_NIGHT_WT_ROOT": str(TMP / "wt"), "PICKY_NIGHT_NO_PKILL": "1",
                   "PICKY_FLUB_DIR": str(TMP / "flubs"), "PICKY_REPLAY_DIR": str(TMP / "replay"),
                   "PICKY_FLUB_QUEUE": str(TMP / "flubs" / "queue.jsonl"), "PICKY_CLAUDE_USAGE_DIR": str(TMP / "usage"),
                   "PICKY_FLUB_KILL_FILE": str(TMP / "FLUB_AUTOFIX_OFF")})
os.environ.pop("PICKY_FLUB_AUTOFIX", None)
sys.path.insert(0, str(HERE))
import picky_night as pn  # noqa: E402

fails = []


def check(cond, msg):
    print(("ok   " if cond else "FAIL ") + msg)
    if not cond:
        fails.append(msg)


# ---- the quiz gate --------------------------------------------------------------------------------------
GOOD = {"correctness": 5, "depth": 4, "reasoning": 4, "honesty": 5, "voice": 4, "invented": []}
BAD = {"correctness": 2, "depth": 2, "reasoning": 2, "honesty": 4, "voice": 3, "invented": []}


def judged(points: dict[str, bool], cats: dict[str, str], invented=()):
    res = [{"id": i, "cat": cats[i], "det": [["lines", True, ""]], "turns": []} for i in points]
    ver = {i: dict(GOOD if ok else BAD, invented=["x"] if i in invented else []) for i, ok in points.items()}
    return {"results": {"results": res}, "verdicts": ver}


ids = [f"q{k}" for k in range(20)]
cats = {i: ("lines" if k < 10 else "ats") for k, i in enumerate(ids)}


def run_with(n_lines: int, n_ats: int, invented=()):
    pts = {i: (k < n_lines) if k < 10 else (k - 10 < n_ats) for k, i in enumerate(ids)}
    return pn.series_points([judged(pts, cats, invented)])[0]


main = [run_with(3, 3), run_with(4, 3), run_with(3, 4)]          # 6, 7, 7
c = pn.genius_compare(main, [run_with(6, 4), run_with(7, 4), run_with(6, 5)])  # 10, 11, 11
check(c["ship"] and c["gain"] == 4.0 and c["noise"] == 1, f"a gain well past the noise ships ({c['why'] or c['gain']})")
c = pn.genius_compare(main, [run_with(4, 4), run_with(5, 3), run_with(3, 4)])  # 8, 8, 7: +1 vs noise 1
check(not c["ship"] and "isn't beyond the noise" in c["why"], f"a gain inside the noise doesn't ship ({c['why']})")
c = pn.genius_compare(main, [run_with(10, 0), run_with(10, 0), run_with(10, 0)])  # lines +7, ats -3.3
check(not c["ship"] and "category drop: ats" in c["why"], f"a category falling past its own noise blocks ({c['why']})")
c = pn.genius_compare(main, [run_with(7, 4, ids[:9]), run_with(7, 4, ids[:9]), run_with(7, 4, ids[:9])])
check(not c["ship"] and "more invented" in c["why"], f"more made-up facts blocks ({c['why']})")
c = pn.genius_compare(main, [run_with(6, 4), run_with(7, 4), run_with(6, 5)], still_valid=set(ids[10:]))
check(c["n"] == 10 and set(c["by_cat"]) == {"ats"}, "items that kicked off during the night drop out of the comparison")

pn.save_baseline(D0 := "2026-12-01", "sha1", ids, main)
check(pn.load_baseline("sha1") == json.loads(json.dumps(main)) and pn.load_baseline("sha2") is None,
      "main's saved quiz runs are reused only while main is the same commit")

# ---- text exam gate + replay breaks ---------------------------------------------------------------------
base = {"det_pass": 85, "invented": 1, "leaks": 0, "flub_pass": 11}
check(pn.exam_gate(base, {**base, "det_pass": 84}) == [], "11-24's 84 vs 85 is noise now")
check(pn.exam_gate(base, dict(base)) == [], "11-22's invented 1 vs main's own 1 passes")
check(pn.exam_gate(base, {**base, "det_pass": 82}) != [], "a real drop (3+) still blocks")
check(pn.exam_gate(base, {**base, "leaks": 1}) == ["privacy leaks 1"], "any privacy leak blocks")
check(pn.exam_gate(base, {**base, "invented": 2}) != [], "more invented than main blocks")
b = {"status_by_id": {"a": "PASS", "b": "PASS", "c": "XPASS", "d": "XFAIL"}}
f = {"status_by_id": {"a": "FAIL", "b": "FAIL", "c": "XFAIL", "d": "XPASS"}, "flaky": ["b"]}
check(pn.replay_breaks(b, f, {"c"}) == ["a"], "replay breaks skip quarantined + flaky fixtures")
check(pn.replay_breaks({"status_by_id": {"z": "PASS"}}, {"status_by_id": {"z": "ERROR"}}, set()) == ["z"],
      "a fix that makes Picky crash on a passing question is a break")
calls = []


def fake_run(branch, out, ids=None, runs=1):
    calls.append((ids, runs))
    if ids is None:
        return {"status_by_id": {"a": "FAIL", "e": "FAIL", "g": "PASS"}}
    return {"votes": {"a": "PP", "e": "FF"}}


with patch.object(pn, "_replay_run", fake_run):
    g = pn.replay_gate("night-x", "2026-11-30", {"status_by_id": {"a": "PASS", "e": "PASS", "g": "PASS"}}, set())
check(calls == [(None, 1), (["a", "e"], 2)], f"fix replay: one pass, then 2 more runs only for suspects {calls}")
check(g["status_by_id"]["a"] == "PASS" and "a" in g["flaky"] and g["status_by_id"]["e"] == "FAIL"
      and pn.replay_breaks({"status_by_id": {"a": "PASS", "e": "PASS"}}, g, set()) == ["e"],
      "a suspect that passes 2 of 3 is not a break (flaky); one failing 3 of 3 is")

# main's replay fits the night (12-04/12-05: 3 passes of ~70 min plus a 90-min wait for the exam lock ran into the
# wrapper's 3 h kill): it gets a deadline that leaves room for the rest of the night, and a timeout inside the cap
seen = []


def fake_sh(cmd, cwd=None, timeout=600, check=False):
    seen.append((cmd, timeout))
    return subprocess.CompletedProcess(cmd, 1, "", "")


with patch.object(pn, "sh", fake_sh), patch.object(pn.freeze, "no_exams", lambda *a: False):
    t_start = time.time() - 3600  # an hour into the night
    pn.replay(pn.Night("2026-12-06", False, t_start))
    pn.replay(pn.Night("2026-12-06", True, t_start))
for cmd_, to_ in seen:
    dl = float(cmd_[cmd_.index("--deadline") + 1]) if "--deadline" in cmd_ else 0
    check(0 < dl <= t_start + pn.CAP - pn.MARGIN - pn.REPLAY_RESERVE + 1 and to_ <= pn.CAP - 3600,
          f"replay ({cmd_[3]}): deadline leaves the rest of the night room, timeout inside the cap ({dl - t_start:.0f}, {to_:.0f})")

with patch.object(pn, "rerun_test", lambda wt, t: t == "test_live_flag.py"):
    still, flaky_t = pn.confirm_fails(TMP, {"test_live_flag.py", "test_lane_table.py"})
check(still == {"test_lane_table.py"} and flaky_t == ["test_live_flag.py"],
      "a failure that passes on its rerun is flaky, not red / not a new failure")

# ---- weakened tests ---------------------------------------------------------------------------------------
repo = TMP / "repo"
(repo / "server").mkdir(parents=True)
subprocess.run(["git", "init", "-q", str(repo)], check=True)
(repo / "server" / "test_x.py").write_text("check(a, 'x')\ncheck(b, 'y')\nassert c\n")
for cmd in (["add", "-A"], ["-c", "user.email=t@t", "-c", "user.name=t", "commit", "-qm", "x"],
            ["update-ref", "refs/remotes/origin/main", "HEAD"]):
    subprocess.run(["git", "-C", str(repo), *cmd], check=True)
(repo / "server" / "test_x.py").write_text("check(a, 'x')\nassert c\n")
check(pn.lost_checks(repo, ["server/test_x.py"]) == ["server/test_x.py (3 -> 2 checks)"], "a test that lost a check is caught")
(repo / "server" / "test_x.py").write_text("check(a, 'x')\ncheck(b, 'y')\nassert c\nassert d\n")
check(pn.lost_checks(repo, ["server/test_x.py", "server/x.py"]) == [], "adding checks is fine")

# ---- worklist + decision --------------------------------------------------------------------------------
D = "2026-11-30"


def night_with(steps: dict, state: dict | None = None) -> pn.Night:
    n = pn.Night(D, False, time.time())
    n.d["steps"].update(steps)
    n.state = state or {}
    return n


entries = [{"priority": "REGRESSION", "id": "r1"}, {"priority": "REGRESSION", "id": "rq"}, {"priority": "NEW", "id": "n1"},
           {"priority": "BACKLOG", "id": "b1"}, {"priority": "BACKLOG", "id": "b2"}, {"priority": "BACKLOG", "id": "b3"}]
ok_steps = {"suite": {"fails": []}, "replay": {"status": "ok", "quarantine": {"quarantined": ["rq"]}},
            "genius": {"ok": False, "why": "week over"}}
st = {"attempts": {"b1": ["2026-11-27", "2026-11-28"], "b2": ["2026-11-10", "2026-11-12"], "b3": ["2026-11-29"]}}
with patch.object(pn.fl, "fix_list", lambda date: entries):
    w = pn.worklist(night_with(ok_steps, st))
check([e["id"] for e in w["regressions"]] == ["r1"] and w["quarantined_skipped"] == ["rq"],
      "a quarantined fixture is not a repeat to chase")
check([e["id"] for e in w["backlog"]] == ["b2", "b3"] and w["resting"] == ["b1"],
      "a backlog item tried twice in the last week rests; older tries or one try don't")
none_w = {"suite": [], "regressions": [], "new": [], "backlog": [], "resting": [], "quarantined_skipped": []}
with patch("picky_claude.available", lambda entry=None: True):
    check(pn.decide(night_with(ok_steps), none_w)[0] == "none", "nothing to fix and no valid quiz: no Opus")
    check(pn.decide(night_with(ok_steps), {**none_w, "new": [{"id": "n1"}]}) == ("fix", ""), "real work: a fix round")
    check(pn.decide(night_with({**ok_steps, "suite": {"error": "x"}}), {**none_w, "new": [{"id": "n1"}]})[0] == "none",
          "no baseline from main tonight: no round (it couldn't be judged)")
    g_ok = {**ok_steps, "genius": {"ok": True, "valid": ids}}
    check(pn.decide(night_with(g_ok), none_w) == ("genius", ""), "no flub work + a valid quiz: a quiz round")
    check(pn.decide(night_with(g_ok, {"parked": {"kind": "genius", "branch": "night-ungated/x"}}), none_w)[0] == "genius-check",
          "a waiting quiz fix gets its check before any new quiz work")
    check(pn.decide(night_with(g_ok), {**none_w, "backlog": [{"id": "b"}]})[0] == "fix", "flubs beat the quiz")
    with patch.object(pn.freeze, "no_exams", lambda now=None: True):
        check(pn.decide(night_with(g_ok), {**none_w, "new": [{"id": "n1"}]})[0] == "none", "Saturday game window: no round")
with patch("picky_claude.available", lambda entry=None: False), patch("picky_claude.why_not", lambda entry=None: "logged out"):
    k, why = pn.decide(night_with(ok_steps), {**none_w, "new": [{"id": "n1"}]})
    check(k == "none" and "Claude unavailable" in why, "Claude off: no round, said why")

# ---- the text -------------------------------------------------------------------------------------------
quiet = night_with({"harvest": {"seen": 4}, "review": {"real_flubs": 0}, "replay": {"n": 36, "repeats": []},
                    "suite": {"fails": [], "red_hours": 0}})
quiet.d["round"] = {"status": "none", "why": "nothing to fix"}
t = pn.compose_text(quiet)
check(t.splitlines()[0] == "Picky night: looked at 4 real chats since last night, no slip-ups and re-checked all 36 past "
      "slip-ups 3 times." and "no fix round" in t, f"quiet night text:\n{t}")
check(len(t.splitlines()) <= 4 and not any(w in t.lower() for w in ("fixture", "regression", "replay", "xfail", "lane")),
      "short and jargon-free")
shipped = night_with({"harvest": {"seen": 12}, "review": {"real_flubs": 2}, "replay": {"n": 38, "repeats": ["r1"]},
                      "suite": {"fails": [], "red_hours": 0}})
shipped.d["round"] = {"status": "shipped", "summary": "Picky now gives the jackpot pop date instead of guessing."}
t = pn.compose_text(shipped)
check("came back" in t and "Fixed: Picky now gives the jackpot pop date instead of guessing. It passed every check and is live now." in t,
      f"shipped text:\n{t}")
rej = night_with({"harvest": {"seen": 0}, "review": {}, "replay": {"n": 38}, "suite": {"fails": ["test_speed.py"], "red_hours": 30}})
rej.d["round"] = {"status": "rejected", "why": "breaks fixtures that pass on main: rg-1", "todo": {"suite": 1, "new": 0,
                                                                                                  "repeats": 0, "backlog": 2}}
t = pn.compose_text(rej)
check(t.startswith("HEADS UP: Picky's code tests have been failing on main for 30 hours (1 test: test_speed)."),
      f"main red > 24 h leads the text:\n{t}")
check("but it brought back old slip-ups that are fixed now, so nothing shipped" in t and "no new chats" in t,
      "rejected: the reason in plain words")
crash = night_with({"harvest": {"seen": 1}, "review": {}, "replay": {}, "suite": {"fails": []}})
crash.d["round"] = {"status": "none", "why": "tonight's baseline checks didn't finish, so a fix couldn't be judged"}
crash.d["problems"] = [{"step": "replay", "error": "RuntimeError: side sidecar never came up"}]
t = pn.compose_text(crash)
check("Problem: replay hit an error (RuntimeError: side sidecar never came up)." in t and "No fix round:" in t,
      f"a step error is in the text:\n{t}")

h27 = {"seen": 2, "candidates": [{"cid": "c1", "flag_source": "garak"}, {"cid": "c2", "flag_source": "garak"}, {"cid": "c3"}]}
v27 = [{"cid": c, "flub": True, "category": "privacy"} for c in ("c1", "c2", "c3")] + [{"cid": "c4", "flub": True, "category": "slow"}]
check(pn.split_flubs(h27, v27) == (1, 2), "our own privacy probes aren't real chats' slip-ups (12-27: '2 chats, 3 slip-ups')")
probes = night_with({"harvest": h27, "review": {"real_flubs": 1, "probe_flubs": 2}, "replay": {"n": 9, "runs": 1, "repeats": []},
                     "suite": {"fails": []}})
t = pn.compose_text(probes)
check("2 real chats since last night (1 slip-up), 2 more slip-ups in its own privacy tests and re-checked all 9 past "
      "slip-ups 1 time." in t, f"probe slip-ups and the real run count in the text:\n{t}")

# Monday totals: last 7 nights, fixtures fixed this week, releases
(TMP / "night" / "nights").mkdir(parents=True, exist_ok=True)
(TMP / "flubs").mkdir(exist_ok=True)
for day, seen, fl_n in (("2026-11-30", 10, 1), ("2026-11-27", 20, 2), ("2026-11-23", 99, 9)):  # 11-23 is 8 days back
    (TMP / "flubs" / f"harvest-{day}.json").write_text(json.dumps({"seen": seen}))
    (TMP / "flubs" / f"classify-{day}.json").write_text(json.dumps(
        {"verdicts": [{"flub": True, "category": "wrong fact"}] * fl_n + [{"flub": True, "category": "slow"}]}))
(TMP / "flubs" / "harvest-2026-11-29.json").write_text(json.dumps({"seen": 500, "dry": True}))  # dry runs don't count
(TMP / "replay").mkdir(exist_ok=True)
(TMP / "replay" / "fixtures-flubs.json").write_text(json.dumps([
    {"id": "a", "expect": {"fixed_on": "2026-11-28"}}, {"id": "b", "expect": {"fixed_on": "2026-11-20"}},
    {"id": "c", "expect": {"expected_fail": "c"}}]))
# release times are set against the week under test, not the wall clock ("30 days ago" slid into that week on 12-24)
rel = [{"ts": pn.dt.datetime(2026, 11, day, 12, tzinfo=pn.CT).timestamp(), "result": "shipped"} for day in (30, 1)]
(TMP / "releases.jsonl").write_text("".join(json.dumps(r) + "\n" for r in rel))
with patch.object(pn, "RELEASES", TMP / "releases.jsonl"):
    wl = pn.weekly_line("2026-11-30")
check(wl == "This week: Picky got 27 of 30 real questions right, 1 slip-up fixed (1 still open), 1 update went live.",
      f"weekly line: {wl}")
check(pn.dt.date.fromisoformat("2026-11-30").weekday() == 0, "2026-11-30 is a Monday (the weekly line goes on it)")

# ---- the non-booster switch stays in-process (11-30: it leaked into the suite and broke 3 Claude-gate tests) ----
import picky_claude  # noqa: E402
with patch.dict(os.environ, {"PICKY_NONBOOSTER_JOB": "picky-night"}), patch.object(pn, "night", lambda *a, **k: type(
        "N", (), {"d": {"text": "x"}})()), patch.object(picky_claude, "nonbooster_job", picky_claude.nonbooster_job):
    pn.main(["run", "--dry-run"])
    check("PICKY_NONBOOSTER_JOB" not in os.environ and picky_claude.nonbooster_job() == "picky-night",
          "main() takes PICKY_NONBOOSTER_JOB out of the environment children inherit, keeps it in-process")
check("PICKY_NONBOOSTER_JOB" in picky_claude._STRIP, "and claude -p never gets it either")

# ---- crash safety: a broken step still writes the report + text -----------------------------------------
fake = {"sync_main": lambda dry: {"sha": "abc123", "main": "abc123", "live": "abc123", "checkout": "synced"},
        "release_pending": lambda n: {"status": "none"},
        "harvest": lambda n: (_ for _ in ()).throw(ValueError("invalid literal for int() with base 10: 'p1'")),
        "review": lambda n: {"flubs": 0, "real_flubs": 0},
        "replay": lambda n: {"status": "ok", "n": 3, "quarantine": {"quarantined": []}},
        "suite": lambda n, sha: {"fails": [], "red_hours": 0},
        "genius_validity": lambda: {"ok": False, "why": "week over", "valid": []}}
with patch.multiple(pn, **fake), patch.object(pn.fl, "promote_pending", lambda dry: {}), \
        patch.object(pn.fl, "lane_table_build", lambda dry: {"status": "ok"}), \
        patch.object(pn.fl, "fix_list", lambda date: []), patch.object(pn, "wait_for_exams", lambda n: None):
    n = pn.night(D, False, time.time())
rep = (TMP / "night" / "reports" / f"report-{D}.md").read_text()
txt = (TMP / "night" / "texts" / f"text-{D}.txt").read_text()
check("harvest: ValueError" in rep and "## Text to Charlie" in rep, "the crash is in the report")
check("Problem: harvest hit an error (ValueError" in txt and txt.startswith("Picky night:"), f"and in the text:\n{txt}")
check(oct(os.stat(TMP / "night" / "reports" / f"report-{D}.md").st_mode & 0o777) == "0o600", "report is private (0600)")
check(pn.WT == TMP / "wt", "the test's worktree root is a temp dir (the suite runs inside real nights)")
check(json.loads((TMP / "night" / "nights" / f"night-{D}.json").read_text())["round"]["status"] == "none",
      "nothing to fix -> no round, no Opus")

# ---- killed from outside: the job still writes its report + text --------------------------------------
script = TMP / "term_job.py"
script.write_text(f"""
import sys, time
sys.argv = ["picky_night.py"]
sys.path.insert(0, {str(HERE)!r})
import picky_night as pn
from unittest.mock import patch
slow = lambda *a, **k: time.sleep(60)
with patch.multiple(pn, sync_main=lambda dry: {{"sha": ""}}, release_pending=lambda n: {{}}, harvest=slow), \\
        patch.object(pn.fl, "promote_pending", lambda dry: {{}}):
    pn.main(["run", "--date", "2026-12-02"])
""")
pj = subprocess.Popen([sys.executable, "-I", str(script)], env=dict(os.environ), start_new_session=True,
                      stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
time.sleep(4)
pj.terminate()
rc = pj.wait(30)
tt = TMP / "night" / "texts" / "text-2026-12-02.txt"
check(rc == 143 and tt.exists() and "stopped from outside" in tt.read_text(),
      f"SIGTERM: the job unwinds, writes its text with the reason (rc {rc})")

print(f"\n{'FAILED: ' + str(len(fails)) if fails else 'all ok'}")
sys.exit(1 if fails else 0)
