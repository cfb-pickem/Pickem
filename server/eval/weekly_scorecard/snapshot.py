"""
Freeze the data world the weekly scorecard runs in (one time; re-run only to start a new fixed set).

    cd server && ./.venv/bin/python3 -I eval/weekly_scorecard/snapshot.py [--force]

Writes <private>/scorecard/snapshot/ (0700, private: league data):
  cache/          a consistent copy of server/cache (sqlite via the backup API, the rest copied)
  meta.json       epoch (the frozen "now"), as_of, live release sha, week
  raw_facts.txt   the league facts bundle raw/coach mode reads (flub_loop.build_facts + Picky's CFP bracket, member
                  pick lines stripped), as of the snapshot: the plain-Opus arm's facts and the judge's truth
  raw_system.txt  group_chat.RAW_SYSTEM (the plain-Opus arm's system prompt, frozen)
  net.json        the network tape (Supabase / ESPN responses), filled by the first run (run.py --record)
"""
from __future__ import annotations

import argparse
import ast
import datetime as dt
import json
import os
import re
import shutil
import sqlite3
import subprocess
import sys
import time
from pathlib import Path

HERE = Path(__file__).resolve().parent
SERVER = HERE.parents[1]
sys.path.insert(0, str(SERVER))
PRIVATE = Path(os.environ.get("PICKY_PRIVATE_DIR", "/Users/Agent/cfb-pickem-private"))
ROOT = Path(os.environ.get("PICKY_SCORECARD_DIR", PRIVATE / "scorecard"))
SNAP = ROOT / "snapshot"
LIVE_WT = Path("/Users/Agent/picky-live")
RAW_DROP = re.compile(r"^\s*(picks in games|PICKY \(the bot's own)", re.I)  # group_chat._RAW_DROP


def private_write(path: Path, text: str) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    fd = os.open(path, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600)
    with os.fdopen(fd, "w") as f:
        f.write(text)


def copy_cache(src: Path, dst: Path) -> int:
    n = 0
    for p in sorted(src.rglob("*")):
        rel = p.relative_to(src)
        out = dst / rel
        if p.is_dir():
            out.mkdir(parents=True, exist_ok=True)
            continue
        out.parent.mkdir(parents=True, exist_ok=True)
        if p.suffix == ".sqlite":
            with sqlite3.connect(f"file:{p}?mode=ro", uri=True) as a, sqlite3.connect(out) as b:
                a.backup(b)
        elif p.suffix in (".sqlite-wal", ".sqlite-shm") or p.name.endswith((".lock", ".tmp")):
            continue
        else:
            shutil.copy2(p, out)
        n += 1
    return n


def raw_system(server: Path) -> str:
    tree = ast.parse((server / "group_chat.py").read_text())
    for node in tree.body:
        if isinstance(node, ast.Assign) and any(getattr(t, "id", "") == "RAW_SYSTEM" for t in node.targets):
            return ast.literal_eval(node.value)
    raise RuntimeError("RAW_SYSTEM not found")


def raw_facts() -> str:
    """group_chat._raw_facts, from code: the same bundle the live coach / raw mode read right now."""
    import flub_loop
    f = flub_loop.build_facts()["facts"]
    f = "\n".join(line for line in f.splitlines() if not RAW_DROP.match(line))
    try:
        import bcs
        b = bcs.current()
        if b and b.get("text"):
            f += ("\n\nPICKY'S OWN CFP BRACKET (BCS formula, computed in code). When asked about the real College "
                  "Football Playoff projection, bracket, seeds or who's in, send these lines exactly as written "
                  "(you may add one short take after), don't invent or change any team or seed:\n" + b["text"])
    except Exception as e:  # noqa: BLE001
        print("bcs bracket skipped:", repr(e)[:120])
    return f


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--force", action="store_true", help="replace an existing snapshot (starts a NEW fixed set)")
    ap.add_argument("--week", type=int, default=14)
    a = ap.parse_args()
    if (SNAP / "meta.json").exists() and not a.force:
        print(f"snapshot exists ({SNAP}); --force starts a new fixed set")
        return 1
    if SNAP.exists():
        shutil.rmtree(SNAP)
    SNAP.mkdir(parents=True)
    os.chmod(ROOT, 0o700)
    epoch = time.time()
    n = copy_cache(SERVER / "cache", SNAP / "cache")
    facts = raw_facts()
    private_write(SNAP / "raw_facts.txt", facts)
    private_write(SNAP / "raw_system.txt", raw_system(SERVER))
    sha = subprocess.run(["git", "-C", str(LIVE_WT), "rev-parse", "HEAD"], capture_output=True, text=True).stdout.strip()
    meta = {"epoch": epoch, "as_of": dt.datetime.fromtimestamp(epoch).astimezone().isoformat(timespec="seconds"),
            "week": a.week, "season": 2026, "live_sha_at_snapshot": sha, "cache_files": n,
            "raw_facts_chars": len(facts)}
    private_write(SNAP / "meta.json", json.dumps(meta, indent=1))
    print(json.dumps(meta))
    return 0


if __name__ == "__main__":
    sys.exit(main())
