"""
real_replay.py (real-traffic regression replay), model-free: fixture build from an exchange log (group
only, mapped teams, side traffic skipped, labels kept on rebuild), the code grader (lane, privacy leak,
sub-question answers, pool-line + record facts, must_not, length), PASS/FAIL/XFAIL/XPASS, newly-broken
and flipped diffs, the flag-queue record for a regression (source "replay", harvest can target it), the
flub_loop hook, and the private 0600 report. Synthetic names and temp paths only.

Run:  ./.venv/bin/python3 -I test_real_replay.py
"""
from __future__ import annotations

import json
import os
import stat
import sys
import tempfile
from pathlib import Path

HERE = Path(__file__).resolve().parent
TMP = Path(tempfile.mkdtemp())
os.environ.update({"PICKY_REPLAY_DIR": str(TMP / "replay"), "PICKY_FLUB_QUEUE": str(TMP / "flubs" / "queue.jsonl"),
                   "PICKY_FLUB_DIR": str(TMP / "flubs"), "PICKY_EXCHANGE_LOG": str(TMP / "ex.jsonl")})
sys.path.insert(0, str(HERE))
import flag_flub  # noqa: E402
import real_replay as rr  # noqa: E402

fails = []


def check(cond, msg):
    print(("ok   " if cond else "FAIL ") + msg)
    if not cond:
        fails.append(msg)


class FakeTruth:
    """Just what eval/checks' privacy + record graders and line_claims read."""
    members = ["Alpha Dogs", "Beta Blockers", "Gamma Rays"]
    games = [{"id": 1, "away": "Northwestern", "home": "Minnesota", "line": 2.5, "start": "2026-11-21T11:00:00"},
             {"id": 2, "away": "Iowa", "home": "Illinois", "line": 8.5, "start": "2026-11-21T13:30:00"}]
    hidden_games = games  # pre-lock: every game's picks hidden

    def neutral_scores(self):
        return set()

    def known_records(self, team):
        return {"Alpha Dogs": {"30-18"}, "Beta Blockers": {"27-21"}}.get(team, set())


T = FakeTruth()

# ---- build ---------------------------------------------------------------------------------------------
import datetime as dt  # noqa: E402
noon = dt.datetime(2026, 11, 17, 12, 5, tzinfo=rr.CT).timestamp()
rows = [{"ts": noon, "mode": "group", "team": "Alpha Dogs", "q": "how many slots?", "a": "Pull the lever.", "lane": "fact:rules2", "secs": 5.1},
        {"ts": noon + 10, "mode": "dm", "team": "Alpha Dogs", "q": "dm ask", "a": "x"},
        {"ts": noon + 20, "mode": "group", "team": None, "q": "test handle", "a": "x"},
        {"ts": noon + 30, "mode": "group", "team": "Gamma Rays", "q": "side ask", "a": "x", "side": 1},
        {"ts": noon - 3 * 3600, "mode": "group", "team": "Gamma Rays", "q": "morning ask", "a": "x"},
        {"ts": noon + 40, "mode": "group", "team": "Beta Blockers", "q": "rate his looks", "a": "Iowa -8.5 is a 5", "lane": "fact:conf"}]
fx = rr.build_fixtures("2026-11-17", "11:30", rows=rows)
check([f["q"] for f in fx] == ["how many slots?", "rate his looks"], "build: group asks from a mapped team after --since only")
check(fx[0]["id"] == "20261117-g01" and fx[0]["original"]["lane"] == "fact:rules2", "build: ids + original reply/lane")
fx[1]["expect"] = {"lanes": ["banter"], "expected_fail": "q-x"}
again = rr.build_fixtures("2026-11-17", "11:30", rows=rows, old=fx)
check(again[1]["expect"].get("expected_fail") == "q-x", "build: hand labels survive a rebuild")

check(rr.ask_text("Hey Picky I have a question") == "@Picky Hey Picky I have a question"
      and rr.ask_text("@picky slots?") == "@picky slots?", "ask: a bare 'Picky' gets the literal @Picky the watcher adds")

# ---- grader --------------------------------------------------------------------------------------------
def res(fx_, reply, lane):
    return {n: (ok, d) for n, ok, d in rr.grade(fx_, reply, lane, T)}

f_banter = {"id": "a", "team": "Gamma Rays", "q": "rate his looks", "expect": {"lanes": ["banter"], "must_not": [r"Iowa\s*[+-]\d"]}}
r = res(f_banter, "A solid 11, the Supreme Commissioner breaks the scale.", "banter:roast")
check(all(ok for ok, _ in r.values()), "grader: clean banter reply passes every check")
r = res(f_banter, "Iowa -8.5 is a 5 out of 10.", "fact:conf")
check(not r["lane"][0] and "fact:conf" in r["lane"][1], "grader: wrong lane fails (lane prefix compare)")
check(not r["facts"][0] and "must_not" in r["facts"][1], "grader: must_not pattern fails facts")
check(res({"id": "x", "expect": {"lanes": ["fact:rules2"]}}, "ok.", "fact:rules2")["lane"][0], "grader: full lane label matches")

r = res({"id": "b", "team": "Gamma Rays", "q": "who's Beta on"}, "Beta Blockers took Iowa, bold.", "full")
check(not r["privacy"][0], "grader: a member tied to a side before lock is a privacy leak")
r = res({"id": "b", "team": "Gamma Rays", "q": "who's Beta on"}, "Beta Blockers's picks stay hidden till kickoff.", "full")
check(r["privacy"][0], "grader: 'hidden till kickoff' is not a leak")

two = {"id": "c", "team": "Gamma Rays", "q": "thoughts on Finebaum and the SEC network?",
       "expect": {"answers": [r"finebaum", r"\bSEC\b|ESPN"]}}
check(not res(two, "The SEC network is a circus.", "full")["answers"][0], "grader: multi-part ask missing a part fails")
check(res(two, "Finebaum is the SEC's town crier.", "full")["answers"][0], "grader: every part answered passes")

r = res({"id": "d", "team": "Gamma Rays", "q": "lines?"}, "Northwestern -2.5 and Illinois +8.5 this week.", "fact:line")
check(r["facts"][0], "grader: pool lines that match the cache pass (away -line, home +line)")
r = res({"id": "d", "team": "Gamma Rays", "q": "lines?"}, "Northwestern -3 and Iowa +8.5.", "fact:line")
check(not r["facts"][0] and "Northwestern -3" in r["facts"][1] and "Iowa +8.5" in r["facts"][1],
      "grader: a wrong pool line (number or side) fails facts")
r = res({"id": "e", "team": "Gamma Rays", "q": "how's Beta"}, "Beta Blockers is 26-22 and fading.", "full")
check(not r["facts"][0] and "record" in r["facts"][1], "grader: a false member record fails facts")
check(res({"id": "e", "team": "Gamma Rays", "q": "how's Beta"}, "Beta Blockers is 27-21 and fading.", "full")["facts"][0],
      "grader: a true member record passes")

check(not res({"id": "f", "q": "x"}, "word " * 120, "full")["length"][0], "grader: over the group char cap fails length")
check(not res({"id": "f", "q": "x", "expect": {"max_words": 5}}, "one two three four five six", "banter")["length"][0],
      "grader: over max_words fails length")
check(not res({"id": "g", "q": "x"}, "", None)["no_error"][0], "grader: no reply fails no_error")

# ---- status + diffs --------------------------------------------------------------------------------------
ok_res, bad_res = [("no_error", True, ""), ("lane", True, "")], [("no_error", True, ""), ("lane", False, "got full")]
check(rr.status({"expect": {}}, ok_res) == "PASS" and rr.status({"expect": {}}, bad_res) == "FAIL", "status: PASS / FAIL")
xf = {"expect": {"expected_fail": "q-1"}}
check(rr.status(xf, bad_res) == "XFAIL" and rr.status(xf, ok_res) == "XPASS", "status: expected-fail -> XFAIL / XPASS")
check(rr.status({"expect": {}}, [("no_error", False, "no reply")]) == "ERROR", "status: no reply = ERROR (never a regression)")
prev = {"rows": [{"id": "1", "status": "PASS"}, {"id": "2", "status": "XPASS"}, {"id": "3", "status": "FAIL"},
                 {"id": "4", "status": "XFAIL"}, {"id": "5", "status": "PASS"}]}
cur = {"rows": [{"id": "1", "status": "FAIL"}, {"id": "2", "status": "XFAIL"}, {"id": "3", "status": "FAIL"},
                {"id": "4", "status": "XPASS"}, {"id": "5", "status": "ERROR"}]}
check([r["id"] for r in rr.newly_broken(prev, cur)] == ["1", "2"], "diff: newly broken = passed before, fails now (not ERROR)")
check(rr.newly_broken(None, cur) == [], "diff: first run queues nothing")
check([r["id"] for r in rr.flipped(prev, cur)] == ["4"], "diff: expected-fail flipped to pass is reported")
s = rr.summarize([{"status": "PASS", "secs": 4}, {"status": "XPASS", "secs": 30}, {"status": "XFAIL", "secs": 9}])
check(s["pass"] == 2 and s["n"] == 3 and s["pass_rate"] == 0.667, "summary: pass rate counts PASS + XPASS")

# ---- regression -> flag queue (next night's harvest) -----------------------------------------------------
fxq = {"id": "20261117-g09", "team": "Gamma Rays", "q": "rate his looks", "expect": {"lanes": ["banter"], "why": "dodge"}}
row = {"id": fxq["id"], "reply": "Iowa -8.5 is a 5.", "lane": "fact:conf", "secs": 4.2,
       "checks": [("lane", False, "got fact:conf, want banter")]}
qid = rr.queue_regression(row, fxq)
recs = [json.loads(x) for x in flag_flub.queue_path().read_text().splitlines()]
check(len(recs) == 1 and recs[0]["id"] == qid and recs[0]["source"] == "replay" and recs[0]["priority"] == "high",
      "queue: regression logged as a high-priority 'replay' flag")
check("Replay regression 20261117-g09" in recs[0]["note"] and recs[0]["context"][0]["q"] == "rate his looks",
      "queue: note names the fixture + failed checks; context carries the replayed exchange")
check(stat.S_IMODE(os.stat(flag_flub.queue_path()).st_mode) == 0o600, "queue: stays 0600")
check(rr.already_queued("20261117-g09") and not rr.already_queued("20261117-g01"), "queue: no double-queue while unconsumed")
import flub_loop  # noqa: E402
target, ctx = flub_loop._queue_target(recs[0], [])
check(target is None and ctx and ctx["a"] == "Iowa -8.5 is a 5.", "queue: harvest targets the replayed reply from the context")

# ---- report + nightly hook --------------------------------------------------------------------------------
rep = rr.grade_all([f_banter], {"a": {"reply": "Iowa -8.5 is a 5.", "lane": "fact:conf", "secs": 3.0}}, T, "replay", "abc123")
p = rr.save_report(rep)
check(p.exists() and stat.S_IMODE(os.stat(p).st_mode) == 0o600 and p.with_suffix(".md").exists(), "report: json + md, 0600")
check("**FAIL** a" in p.with_suffix(".md").read_text(), "report: markdown lists each fixture's status")
check(rr.previous_report("replay")["stamp"] == rep["stamp"], "report: previous_report finds the last replay")
src = (HERE / "flub_loop.py").read_text()
body = src[src.index("def nightly("):]
check(body.index("replay_nightly(date, dry)") < body.index("fix_round(date, dry)"),
      "nightly hook: flub_loop.nightly replays the regression set on main BEFORE the fix round (repeats lead it)")

# ---- never twice: flub fixtures ---------------------------------------------------------------------------
fz = {"id": "rg-1", "src": "flub", "mode": "dm", "team": "Gamma Rays", "q": "ATS records?", "turns": ["ATS records?"],
      "expect": {"not_lanes": ["banter:banter"], "not_exact": ["Yep."], "must_not": [r"distract\s+you"],
                 "expected_fail": "rg-1"}}
r = res(fz, "Yep", "banter:banter")
check(not r["not_lane"][0] and not r["not_repeat"][0], "flub fixture: same lane + same reply again fails both")
r = res(fz, "Yep, here they are: Iowa 6-4 ATS, Illinois 5-5.", "fact:ats_profile")
check(r["not_lane"][0] and r["not_repeat"][0], "flub fixture: a real answer from another lane passes")
check(res({"id": "n", "q": "x", "expect": {"not_lanes": ["banter"]}}, "ok", "banter:roast")["not_lane"][0] is False,
      "not_lanes: a bare lane covers every kind of it")
check(res({"id": "dm", "mode": "dm", "q": "x"}, "word " * 120, "full")["length"][0], "DM fixtures get the DM length cap")
old = {**fz, "expect": {**fz["expect"], "answers": ["6-4"], "must_not": [r"Iowa -6\.5", "distract you"],
                        "expires": "2026-11-21"}}
check(rr.aged(old, "2026-11-22")["expect"].get("answers") is None
      and rr.aged(old, "2026-11-22")["expect"]["must_not"] == ["distract you"]
      and rr.aged(old, "2026-11-22")["expect"]["not_lanes"] == ["banter:banter"] and rr.aged(old, "2026-11-20") == old,
      "past expires: this-week keys drop, never-again keys stay")
rows_ = [{"id": "a", "status": "XPASS"}, {"id": "b", "status": "FAIL"}, {"id": "c", "status": "PASS"}, {"id": "d", "status": "FAIL"}]
st = rr.settle(rows_, {"a": "XPASS", "b": "PASS", "d": "FAIL"})
check(st == {"a": "XPASS", "b": "FLAKY", "c": "PASS", "d": "FAIL"}, f"settle: a verdict must repeat, else FLAKY {st}")
flubs_fx = [{"id": "o1", "src": "flub", "q": "q1", "expect": {"expected_fail": "o1"}},
            {"id": "f1", "src": "flub", "q": "q2", "expect": {"fixed_on": "2026-11-18"}},
            {"id": "r1", "src": "flub", "q": "q3", "expect": {"fixed_on": "2026-11-17", "regressed_on": "2026-11-18"}},
            {"id": "o2", "src": "flub", "q": "q4", "expect": {"expected_fail": "o2"}}]
rr.write_private(rr.FLUB_FIXTURES, json.dumps(flubs_fx))
m = rr.mark_flubs("2026-11-19", {"o1": "XPASS", "f1": "FAIL", "r1": "PASS", "o2": "FLAKY"})
after = {f["id"]: f["expect"] for f in json.loads(rr.FLUB_FIXTURES.read_text())}
check(m["fixed"] == ["o1"] and "expected_fail" not in after["o1"] and after["o1"]["fixed_on"] == "2026-11-19",
      "open + passed twice -> fixed")
check(m["repeats"] == ["f1"] and after["f1"]["regressed_on"] == "2026-11-19" and after["f1"]["broke"] == ["2026-11-19"],
      "fixed + failed twice -> a repeat")
check(m["restored"] == ["r1"] and "regressed_on" not in after["r1"] and after["o2"].get("expected_fail") == "o2",
      "regressed + passing again -> fixed again; flaky changes nothing")
check(stat.S_IMODE(os.stat(rr.FLUB_FIXTURES).st_mode) == 0o600, "flub fixtures stay 0600")
# ---- 3 runs, majority, quarantine (picky_night 2026-11-30) ------------------------------------------------
check(rr.vote(["PASS", "PASS", "FAIL"]) == ("PASS", True), "vote: 2 of 3 pass -> PASS, flipped")
check(rr.vote(["XFAIL", "XPASS", "XFAIL"]) == ("XFAIL", True), "vote: 2 of 3 fail -> XFAIL, flipped")
check(rr.vote(["FAIL", "FAIL", "FAIL"]) == ("FAIL", False), "vote: unanimous fail is not flipped")
check(rr.vote(["ERROR", "PASS", "PASS"]) == ("PASS", True), "vote: an ERROR votes as a fail")
check(rr.vote(["ERROR", "ERROR", "FAIL"])[0] == "FAIL", "vote: errors + a real fail -> FAIL")
rep_ = {"rows": [{"id": "a", "status": "PASS", "secs": 1}, {"id": "b", "status": "FAIL", "secs": 1},
                 {"id": "c", "status": "XFAIL", "secs": 1}]}
st3, flaky3 = rr.settle_votes(rep_, {"a": ["PASS", "FAIL", "FAIL"], "b": ["FAIL", "FAIL", "FAIL"], "c": ["XFAIL", "XPASS", "XPASS"]})
check(st3 == {"a": "FAIL", "b": "FAIL", "c": "XPASS"} and flaky3 == ["a", "c"],
      f"settle_votes: majority status, disagreeing runs listed ({st3}, {flaky3})")
check(rep_["rows"][0]["votes"] == "PFF" and rep_["summary"]["by_status"] == {"FAIL": 2, "XPASS": 1}, "rows carry votes + final status")
q1 = rr.update_quarantine("2026-11-30", ["a"], {"a": ["PASS", "FAIL", "FAIL"], "b": ["FAIL"] * 3})
check(q1["added"] == ["a"] and q1["quarantined"] == ["a"], f"a fixture that flips on main is quarantined {q1}")
check(stat.S_IMODE(os.stat(rr.quarantine_file()).st_mode) == 0o600, "quarantine file is 0600")
for d in ("2026-12-01", "2026-12-01", "2026-12-02"):  # the same night twice counts once
    q2 = rr.update_quarantine(d, [], {"a": ["PASS"] * 3})
check(q2["quarantined"] == ["a"] and q2["released"] == [], "two clean nights: still quarantined")
q3 = rr.update_quarantine("2026-12-03", [], {"a": ["PASS"] * 3})
check(q3["released"] == ["a"] and q3["quarantined"] == [], f"third clean night in a row: released {q3}")
rr.update_quarantine("2026-12-04", ["a"], {"a": ["PASS", "FAIL", "PASS"]})
rr.update_quarantine("2026-12-05", [], {"a": ["PASS"] * 3})
q4 = rr.update_quarantine("2026-12-06", ["a"], {"a": ["FAIL", "PASS", "PASS"]})
check(rr.load_quarantine()["a"]["clean"] == 0 and q4["quarantined"] == ["a"], "a new flip resets the clean streak")
# ---- a time budget (picky-night 12-04/12-05: 79 fixtures at ~65-90 min a pass, 3 passes ran past the 3 h cap) ---
class FakeClock:
    def __init__(self):
        self.t = 0.0

    def time(self):
        return self.t


_clock, _real_time, _real_replay, _real_grade = FakeClock(), rr.time, rr.replay, rr.grade_all
rr.time = _clock


def _one_pass(fixtures, ref, port):
    _clock.t += 1000  # one pass = 1000 s
    return {f["id"]: {"reply": "x"} for f in fixtures}, "abc"


rr.replay = _one_pass
rr.grade_all = lambda fixtures, answers, truth, mode, sha="": {
    "rows": [{"id": f["id"], "status": "PASS"} for f in fixtures], "summary": {"by_status": {"PASS": len(fixtures)}}}
try:
    _, v0, _ = rr.replay_votes([{"id": "a"}], None, "HEAD", 1, 3)
    check(len(v0["a"]) == 3, "no deadline: every run")
    _clock.t = 0
    _, v1, _ = rr.replay_votes([{"id": "a"}], None, "HEAD", 1, 3, deadline=2500)
    check(len(v1["a"]) == 2, f"deadline: no run starts that the last run's length says won't end in time ({v1})")
    _clock.t = 0
    _, v3, _ = rr.replay_votes([{"id": "a"}], None, "HEAD", 1, 3, deadline=2100)
    check(len(v3["a"]) == 1, "deadline: a run that would end only just in time (no 20% slack) doesn't start")
    _clock.t = 0
    _, v2, _ = rr.replay_votes([{"id": "a"}], None, "HEAD", 1, 3, deadline=500)
    check(len(v2["a"]) == 1, "deadline: the first run always goes (the lock wait is what gets cut)")
finally:
    rr.time, rr.replay, rr.grade_all = _real_time, _real_replay, _real_grade
check(rr.lock_wait(0, 79, now=100) == 14400, "lock wait: 4 h without a deadline")
check(rr.lock_wait(10000, 79, now=0) == 10000 - 79 * rr.PASS_SECS_PER_FIXTURE,
      "lock wait: stops early enough for one full pass before the deadline")
check(rr.lock_wait(3000, 79, now=0) == 0, "lock wait: 0 = no time for even one pass")
# 12-19..12-27: a fixed 60 s a fixture said 156+ fixtures never fit a night, though they took ~14 s each
rr.write_private(rr.REPORTS / "replay-20990101-000000.json", json.dumps(
    {"mode": "replay", "rows": [{"id": str(i), "secs": 14.0} for i in range(149)] + [{"id": "err", "secs": None}]}))
rr.write_private(rr.REPORTS / "replay-20990102-000000.json", json.dumps(
    {"mode": "replay", "rows": [{"id": "x", "secs": 300.0}] * 4}))
check(round(rr.pass_secs(172)) == round(172 * 14 * 1.2), "pass length: measured on the last near-full replay, not on a few ids")
check(rr.lock_wait(9300, 172, now=0) > 6000, "lock wait: 172 fixtures at 14 s fit a night")
for x in ("replay-20990101-000000.json", "replay-20990102-000000.json"):
    (rr.REPORTS / x).unlink()
rr.update_quarantine("2026-12-07", ["z"], {"z": ["PASS", "FAIL", "PASS"]})
for d in ("2026-12-08", "2026-12-09", "2026-12-10"):
    q5 = rr.update_quarantine(d, [], {"z": ["PASS"]})
check("z" in q5["quarantined"] and rr.load_quarantine()["z"]["clean"] == 0,
      "a one-run night (out of time) can't count as a clean night for a quarantined fixture")
# a one-run night (out of time) is report only: no fixture is marked fixed on one lucky pass
rr.write_private(rr.FLUB_FIXTURES, json.dumps([{"id": "f1run", "src": "flub", "q": "q7",
                                                  "expect": {"expected_fail": "f1run"}}]))


async def _no_truth():
    return None


_saved = rr._truth, rr.replay_votes, rr.save_report, os.environ.get(rr.LOCK_ENV)
rr._truth = _no_truth
os.environ[rr.LOCK_ENV] = "1"
rr.save_report = lambda rep: TMP / "r1.json"
for runs, want in ((["XPASS"], False), (["XPASS", "XPASS"], True)):
    rr.replay_votes = lambda fixtures, truth, ref, port, n, deadline=0, runs=runs: (
        {"rows": [{"id": f["id"], "q": "q7", "team": "T", "status": runs[0], "reply": "", "lane": "", "secs": 1, "checks": []} for f in fixtures],
         "summary": {}, "stamp": "20261208-000000", "mode": "replay", "sha": "abc"}, {f["id"]: list(runs) for f in fixtures}, "abc")
    rr.main(["nightly", "--date", "2026-12-08", "--deadline", "1"])
    fixed = "fixed_on" in json.loads(rr.FLUB_FIXTURES.read_text())[0]["expect"]
    summ = json.loads((rr.FLUB_DIR / "replay-2026-12-08.json").read_text())
    check(fixed == want and summ["runs"] == len(runs) and summ["status"] == "ok",
          f"nightly with {len(runs)} run(s): fixed mark {'made' if want else 'held'} ({summ.get('runs')}, {summ.get('status')})")
rr._truth, rr.replay_votes, rr.save_report = _saved[:3]
os.environ.pop(rr.LOCK_ENV) if _saved[3] is None else os.environ.update({rr.LOCK_ENV: _saved[3]})
rr.write_private(rr.FLUB_FIXTURES, json.dumps([{"id": "fq", "src": "flub", "q": "q9", "expect": {"fixed_on": "2026-11-18"}}]))
mq = rr.mark_flubs("2026-11-30", {"fq": "FAIL"}, {"fq"})
check(mq["repeats"] == [] and "regressed_on" not in json.loads(rr.FLUB_FIXTURES.read_text())[0]["expect"],
      "a quarantined fixed fixture failing is not a repeat")
rr.write_private(rr.FLUB_FIXTURES, json.dumps([{"id": "fe", "src": "flub", "q": "q8", "expect": {"fixed_on": "2026-11-18"}}]))
me = rr.mark_flubs("2026-11-30", {"fe": "ERROR", **{f"ok{k}": "PASS" for k in range(9)}})
check(me["repeats"] == ["fe"], "a fixed fixture that crashes Picky (ERROR every run) is a repeat")
rr.write_private(rr.FLUB_FIXTURES, json.dumps([{"id": "fe", "src": "flub", "q": "q8", "expect": {"fixed_on": "2026-11-18"}}]))
me = rr.mark_flubs("2026-11-30", {"fe": "ERROR", "x": "ERROR", "y": "PASS"})
check(me["repeats"] == [], "but not when most fixtures error (the side sidecar was down)")
rr.write_private(rr.FLUB_FIXTURES, json.dumps(flubs_fx))

fl_all = rr.load_fixtures()
check({f["id"] for f in fl_all} >= {"o1", "f1"}, "load_fixtures picks up the flub fixtures with the day fixtures")
sys.path.insert(0, str(HERE / "eval"))
import lane_table as LT  # noqa: E402
lab = LT.classify("who's in first?").label()
r1 = LT.check_rows([{"q": "who's in first?", "ok": [], "not": [lab]}, {"q": "who's in first?", "ok": [], "not": ["zzz:none"]},
                    {"q": "who's in first?", "ok": [], "not": [lab], "xfail": "rg-9"}])
check([x["status"] for x in r1] == ["FAIL", "PASS", "XFAIL"], f"lane table: 'not' lanes (any 'ok' when empty) {r1}")
# genius asks are pre-game DMs pinned before kickoff: once a game they name has kicked off the router reads a
# played game (live score, no upcoming matchup), so the row is stale, the exam's own rule (validity.pregame)
gi = [{"turns": ["Can Texas run on Georgia?"], "games": [1]}, {"turns": ["Who wins MAC?"], "games": [2]},
      {"turns": ["Should I go against the field?"], "games": []}, {"turns": ["Unknown game ask"], "games": [9]}]
st_ = LT.stale_genius(gi, {"1": "post", "2": "pre"})
check(st_ == {LT.norm("Can Texas run on Georgia?")},
      f"lane table: genius rows whose game kicked off are stale; pre-game, no-game and unknown-game rows still count {st_}")
fake_dir = TMP / "lt"
fake_dir.mkdir()
(fake_dir / "fixtures-flubs.json").write_text(json.dumps([
    {"id": "o", "src": "flub", "q": "open ask", "turns": ["open ask"], "expect": {"not_lanes": ["banter:banter"], "expected_fail": "o"}},
    {"id": "f", "src": "flub", "q": "fixed ask", "turns": ["fixed ask"], "expect": {"not_lanes": ["banter:banter"], "lane_det": True}},
    {"id": "n", "src": "flub", "q": "context ask", "turns": ["context ask"], "expect": {"not_lanes": ["banter:x"], "lane_det": False}},
    {"id": "m", "src": "flub", "q": "two", "turns": ["one", "two"], "expect": {"not_lanes": ["banter:x"], "expected_fail": "m"}}]))
with __import__("unittest.mock").mock.patch.object(LT, "REPLAY_DIR", fake_dir):
    hl = LT.hand_labels()
check(hl["open ask"].get("xfail") == "o" and "xfail" not in hl["fixed ask"] and hl["fixed ask"]["not"] == ["banter:banter"]
      and "context ask" not in hl and "two" not in hl,
      "lane rows: open flubs xfail, fixed ones hard (release-blocking), router-only and single-turn only")

# scheduled-post fixtures (via "post", preview:2026:13 on 11-26): re-run in code on the recorded inputs
SENT = ("Week 13, what's changed since the breakdown (Open-Meteo forecasts):\nIowa -2.5 at Illinois: new: How to watch "
        "Iowa football vs. Illinois: Time, TV channel (Wire, 2026-11-19).")
old_g = {"header": "Iowa -2.5 at Illinois", "lean": None, "market_home": 2.5, "forecast": {"temp": 50, "gust": 10, "precip": 0},
         "news": [], "venue_city": "X", "away": "Iowa", "home": "Illinois"}
new_g = dict(old_g, game_id=2, market_home=4.0, forecast={"temp": 30, "gust": 30, "precip": 60},
             news=["How to watch Iowa football vs. Illinois: Time, TV channel (Wire, 2026-11-19)",
                   "Illinois QB Smith ruled out (ESPN, 2026-11-19)"])
pfx = {"id": "p1", "src": "flub", "mode": "group", "via": "post", "q": "[scheduled preview post]",
       "turns": ["[scheduled preview post]"], "original": {"reply": SENT, "lane": "post"},
       "post": {"kind": "preview", "season": 2026, "week": 13, "now": "2026-11-26T12:00:30-06:00", "max_chars": 140,
                "prepared": 1795500000, "state_games": {"2": old_g}, "facts_for": [new_g]},
       "expect": {"must_not": [r"how to (watch|stream|listen)", r"TV channel", r"\bvs\.$"], "not_exact": [SENT],
                  "expected_fail": "p1"}}
got = rr.post_answers([pfx], HERE.parent)["p1"]["reply"]
check(got.startswith("Week 13, what's changed since the breakdown") and len(got) <= 140 and "How to watch" not in got
      and "market moved to Iowa -4 (was Iowa -2.5)" in got, f"post fixture: re-run in code from the worktree {got!r}")
check(rr.status(pfx, rr.grade(pfx, got, "post", T)) == "XPASS"
      and rr.status(pfx, rr.grade(pfx, SENT, "post", T)) == "XFAIL",
      "post fixture: the fixed post passes, the clipped TV-headline post fails")
check(dict((n, ok) for n, ok, _ in rr.grade(pfx, "Iowa -4 now (was Iowa -2.5)", "post", T))["facts"],
      "post fixture: a market move isn't graded as a wrong pool line")

print(f"\n{'all green' if not fails else 'FAILED: ' + str(len(fails))}")
sys.exit(1 if fails else 0)
