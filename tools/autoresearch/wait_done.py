#!/usr/bin/python3 -I
"""Block up to --max seconds for the newest autoresearch run (started after --since) to write DONE.
Prints 'done <run dir>' or 'waiting'. The overnight delegate job calls it in <10 min slices."""
import argparse
import os
import time
from pathlib import Path

ap = argparse.ArgumentParser()
ap.add_argument("--since", type=float, required=True, help="epoch seconds the loop was started")
ap.add_argument("--max", type=float, default=540)
ap.add_argument("--latest", default="/Users/Agent/cfb-pickem-private/autoresearch/runs/latest")
a = ap.parse_args()
t0 = time.time()
while True:
    d = Path(a.latest)
    done = d / "DONE"
    if done.exists() and os.path.getmtime(done) > a.since:
        print(f"done {d.resolve()}")
        break
    if time.time() - t0 > a.max:
        print("waiting")
        break
    time.sleep(15)
