"""
One side sidecar (the tested ref's server/group_chat.py) inside the scorecard's frozen world.

    python3 frozen_side.py --server <worktree>/server --epoch <unix> --tape <net.json> --mode record|replay
                           [--miss-log <file>]

The caller (run.py) sets the side-sidecar env (port, state files in its run dir, PICKY_GROUP_EXAM=1, and for
the Opus arm PICKY_ROLE=live + a private PICKY_LIVE_CLAUDE switch). This wrapper shifts the wall clock to the
snapshot time and puts every outside httpx request on the snapshot's tape (frozen.py) BEFORE the ref's modules
load, then runs group_chat.py as __main__. Nothing in the live server changes. Refuses the live port (8768).
"""
from __future__ import annotations

import argparse
import time as _time_mod
import os
import runpy
import sys
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
import frozen  # noqa: E402

# this dir's module names (run, items, judge...) must never shadow the ref's
sys.path[:] = [p for p in sys.path if p and Path(p).resolve() != HERE]


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--server", required=True)
    ap.add_argument("--epoch", type=float, required=True)
    ap.add_argument("--tape", required=True)
    ap.add_argument("--mode", choices=("record", "replay"), required=True)
    ap.add_argument("--miss-log", default="")
    a = ap.parse_args()
    if os.environ.get("PICKY_GROUP_PORT", "8768") == "8768":
        raise SystemExit("refusing: PICKY_GROUP_PORT is the live group port")
    # third-party libs bind the REAL date/datetime first: some subclass them with their own metaclass
    # (pydantic.v1's ConstrainedDate), which can't mix with the frozen classes' isinstance metaclass
    for mod in frozen.PREIMPORT:
        try:
            __import__(mod)
        except ImportError:
            pass
    off = frozen.shift_clock(a.epoch)
    tape = frozen.NetTape(Path(a.tape), a.mode, Path(a.miss_log) if a.miss_log else None)
    tape.install()
    print(f"frozen world: clock offset {off / 86400:+.2f} days, tape {a.mode} ({len(tape.tape)} responses)", flush=True)
    server = Path(a.server).resolve()
    os.chdir(server)
    sys.path.insert(0, str(server))
    try:  # the live-first gate compares live flag files' mtimes (real time) with "now": give it the REAL clock, or a
        # shifted "now" makes every flag look fresh / the quiet period never pass, and low calls wait forever
        import types
        import live_flag
        live_flag.time = types.SimpleNamespace(time=frozen._REAL["time"], monotonic=_time_mod.monotonic,
                                               sleep=_time_mod.sleep)
    except ImportError:
        pass
    sys.argv = [str(server / "group_chat.py")]
    runpy.run_path(str(server / "group_chat.py"), run_name="__main__")


if __name__ == "__main__":
    main()
