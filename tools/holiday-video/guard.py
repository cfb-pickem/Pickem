"""Run a heavy Mac job (the Higgs TTS pass) politely next to live Picky:
  - SIGSTOP the job's process group while a member text is being answered (live_flag.busy()), SIGCONT after;
  - pause it too while free memory (kern.memorystatus_level) is under ABORT_PCT; kill it after LOW_MAX_S of that.
  python3 -I guard.py -- <cmd ...>     exit code = the job's (or 9 when it was killed for memory)
"""
import os
import signal
import subprocess
import sys
import time

sys.path.insert(0, os.environ.get("HV_SRV", "/Users/Agent/picky-live/server"))
import live_flag  # noqa: E402

ABORT_PCT = int(os.environ.get("HV_ABORT_PCT", "5"))
LOW_MAX_S = 900  # paused this long for memory: give up


def free_pct() -> int:
    return int(subprocess.run(["sysctl", "-n", "kern.memorystatus_level"], capture_output=True, text=True).stdout or 0)


cmd = sys.argv[sys.argv.index("--") + 1:]
p = subprocess.Popen(cmd, start_new_session=True)
stopped, low_since = False, None
while p.poll() is None:
    busy = live_flag.busy()
    low = free_pct() < ABORT_PCT if not stopped or low_since else free_pct() < ABORT_PCT
    if low and low_since is None:
        low_since = time.time(); print(f"guard: free memory under {ABORT_PCT}%: pausing", flush=True)
    elif low_since is not None and free_pct() >= ABORT_PCT + 4:
        low_since = None; print("guard: memory back", flush=True)
    if low_since is not None and time.time() - low_since > LOW_MAX_S:
        print("guard: memory stayed low: killing the job", flush=True)
        os.killpg(p.pid, signal.SIGCONT); os.killpg(p.pid, signal.SIGKILL); p.wait(); sys.exit(9)
    want_stop = busy or low_since is not None
    if want_stop and not stopped:
        os.killpg(p.pid, signal.SIGSTOP); stopped = True; print("guard: paused" + (" for a live text" if busy else ""), flush=True)
    elif not want_stop and stopped:
        os.killpg(p.pid, signal.SIGCONT); stopped = False; print("guard: resumed", flush=True)
    time.sleep(0.5)
sys.exit(p.returncode)
