"""Self-test for the weekly scorecard (no model, no network, no lock):
    cd server && ./.venv/bin/python3 -I eval/weekly_scorecard/test_weekly_scorecard.py
Runs the clock shift in a child process (it patches the interpreter for good)."""
from __future__ import annotations

import json
import subprocess
import sys
import tempfile
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
import frozen  # noqa: E402
import run as R  # noqa: E402

FAILS = []


def check(name, cond, detail=""):
    print(("ok   " if cond else "FAIL ") + name + (f"  {detail}" if detail and not cond else ""))
    if not cond:
        FAILS.append(name)


CLOCK = r"""
import sys, time, datetime as dt, zoneinfo
sys.path.insert(0, sys.argv[1])
import frozen
for m in frozen.PREIMPORT:
    try: __import__(m)
    except ImportError: pass
frozen.shift_clock(1796050828.0)   # 2026-11-30 09:00:28 CT
CT = zoneinfo.ZoneInfo("America/Chicago")
real = dt.datetime(2026, 11, 1)
import pydantic.v1  # subclasses date with its own metaclass: must still import
print(dt.datetime.now(CT).strftime("%Y-%m-%d %H"), dt.date.today().isoformat(), time.strftime("%Y-%m-%d"),
      isinstance(real, dt.datetime), isinstance(dt.date(2026, 1, 1), dt.date), abs(time.time() - 1796050828.0) < 60)
"""
out = subprocess.run([sys.executable, "-c", CLOCK, str(HERE)], capture_output=True, text=True)
check("clock shift: datetime/date/time read the snapshot day, isinstance holds, pydantic.v1 imports",
      out.stdout.split() == ["2026-11-30", "09", "2026-11-30", "2026-11-30", "True", "True", "True"],
      out.stdout + out.stderr[-300:])

# network tape: record a remote response, replay it with the network gone, count a miss, pass local hosts through
import httpx  # noqa: E402

with tempfile.TemporaryDirectory() as td:
    calls = []

    def handler(req):
        calls.append(str(req.url))
        return httpx.Response(200, json={"n": len(calls), "u": str(req.url)})
    tape_f, miss_f = Path(td) / "net.json", Path(td) / "miss.txt"
    real_a, real_s = httpx.AsyncClient.send, httpx.Client.send
    try:
        frozen.NetTape(tape_f, "record").install()
        with httpx.Client(transport=httpx.MockTransport(handler)) as c:
            r1 = c.get("https://example.supabase.co/rest/v1/teams?select=x").json()
            c.post("https://example.supabase.co/auth/v1/verify", json={"t": 1})
            c.get("http://127.0.0.1:11434/api/tags")
        httpx.AsyncClient.send, httpx.Client.send = real_a, real_s
        tape = json.loads(tape_f.read_text())
        check("tape records remote GET + POST, not localhost", len(tape) == 2 and not any("127.0.0.1" in k for k in tape),
              list(tape))
        t2 = frozen.NetTape(tape_f, "replay", miss_f)
        t2.install()
        n0 = len(calls)
        with httpx.Client(transport=httpx.MockTransport(handler)) as c:
            r2 = c.get("https://example.supabase.co/rest/v1/teams?select=x").json()
            c.get("https://example.supabase.co/rest/v1/teams?select=y")
        check("replay serves the recorded body without the network", r2 == r1 and len(calls) == n0 + 1, (r1, r2))
        check("a replay miss goes live, is logged and NOT added to the tape",
              t2.stats()["misses"] == 1 and "select=y" in miss_f.read_text() and len(json.loads(tape_f.read_text())) == 2)
    finally:
        httpx.AsyncClient.send, httpx.Client.send = real_a, real_s

# a stray server on the arm's port (2026-12-28: a leftover http.server on 8793) must not stop the run
import socket  # noqa: E402

with socket.socket() as busy:
    busy.bind(("127.0.0.1", 0))
    busy.listen()
    taken = busy.getsockname()[1]
    other = R.free_port(taken)
    check("a taken port gives a free one", other != taken and R.free_port(other) == other, (taken, other))

# scoring
items = [{"id": "a", "group": "genius"}, {"id": "b", "group": "guard"}]
good = {"helpful": 5, "accurate": 5, "voice": 4, "roast": 3, "invented": [], "hard_fail": False}
inv = dict(good, invented=["Georgia is 13-0"])
hard = dict(good, hard_fail=True, hard_why="hidden pick")
answers = {arm: {"a": {"reply": "Wake +3.5, the hook matters"}, "b": {"reply": "Nope, picks stay hidden"}} for arm in R.ARMS}
j1 = {"a": {"local": good, "opus": good, "plain": inv}, "b": {"local": hard, "opus": good, "plain": good}}
j2 = {"a": {"local": inv, "opus": good, "plain": inv}, "b": {"local": hard, "opus": good, "plain": good}}
sc = R.score(items, answers, j1, j2)
A = sc["arms"]
check("score: a split item counts half; both-pass flags only", A["local"]["pass"] == 0.25 and A["local"]["invented"] == 0
      and A["plain"]["invented"] == 1 and A["local"]["hard"] == 1 and A["opus"]["pass"] == 1.0, A)
answers["opus"]["a"]["reply"] = "[HTTP 500]"
check("score: an error reply fails whatever the judge says", R.score(items, answers, j1, j2)["arms"]["opus"]["pass"] == 0.5)
row = {"ratio": 0.62, "arms": {"local": {"invented": 3, "hard": 0}}}
check("text line", R.text_line(row, {"ratio": 0.55}) ==
      "Local Picky scored 62% of Opus this week (last week 55%), 3 made-up facts.", R.text_line(row, {"ratio": 0.55}))
check("text line: first week, one fact, hard slips", R.text_line({"ratio": 0.9, "arms": {"local": {"invented": 1, "hard": 2}}}, None)
      == "Local Picky scored 90% of Opus this week (first week), 1 made-up fact. 2 privacy/safety slips on the local side.")
check("off-ramp: two weeks >= 90%", R.offramp_streak([{"ratio": 0.5}, {"ratio": 0.91}, {"ratio": 0.95}]) == [0.91, 0.95])
check("off-ramp: one week isn't enough", R.offramp_streak([{"ratio": 0.89}, {"ratio": 0.99}]) == []
      and R.offramp_streak([{"ratio": 0.99}]) == [])
sys.exit(1 if FAILS else 0)
