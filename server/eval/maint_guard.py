#!/usr/bin/env python3
"""Eval guard: a replay run that served canned maintenance lines is INVALID, never a score.

server/maintenance.py answers with a canned line (no model) when the flag file exists OR the Ollama probe
(GET $OLLAMA_URL/api/tags, 1.5s timeout, cached 10s) misses once. In an exam that cascades: every canned reply
takes ~0s, so the rest of the set lands inside the 10s cache and gets graded as real answers (12-07 Qwen arm:
one PC Ollama probe timeout at 07:02:28 -> 36 of 95 items canned). Live behavior is unchanged; this only checks
eval output.

  maint_guard.py <outdir> [<outdir> ...]

<outdir> = an eval_v2 / run_gate.sh output dir (result.json + run.log; retry/ is checked too). Signals:
  - "maintenance reply" lines in the side sidecar's side.log (found via run.log "evalv2-shim pid=N")
  - replies equal to a canned line (private bank + maintenance.FALLBACK)
Writes <outdir>/MAINT_GUARD.txt. Exit 0 = clean, 1 = maintenance replies (run invalid), 2 = can't verify.
"""
from __future__ import annotations

import glob
import json
import re
import sys
from pathlib import Path

RUNROOT = Path("/private/tmp/picky-replay-run")
BANK = Path("/Users/Agent/cfb-pickem-private/picky_maintenance_lines.json")
sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from maintenance import FALLBACK  # noqa: E402


def canned() -> set[str]:
    try:
        d = json.loads(BANK.read_text())
    except (OSError, ValueError):
        d = {}
    return {s.strip() for v in d.values() if isinstance(v, list) for s in v if isinstance(s, str)} | set(FALLBACK)


def check(out: Path, lines: set[str]) -> tuple[int, str]:
    hits, ids, logs = 0, [], 0
    for d in [out, out / "retry"]:
        log = d / "run.log"
        if not log.exists():
            continue
        for pid in re.findall(r"evalv2-shim pid=(\d+)", log.read_text(errors="ignore")):
            for rd in glob.glob(str(RUNROOT / f"{pid}-*")):
                side = Path(rd) / "side.log"
                if side.exists():
                    logs += 1
                    hits += side.read_text(errors="ignore").count("maintenance reply")
        try:
            res = json.loads((d / "result.json").read_text())
            rows = json.loads(Path(res["report"]).read_text())["rows"]
        except (OSError, ValueError, KeyError, TypeError):
            continue
        ids += [r["id"] for r in rows if (r.get("reply") or "").strip() in lines]
    if not logs:
        return 2, f"CANNOT VERIFY {out}: no side.log found (run dir gone?)"
    if hits or ids:
        return 1, f"INVALID {out}: {hits} maintenance replies in side.log, canned replies graded: {','.join(ids) or '-'}"
    return 0, f"CLEAN {out}: 0 maintenance replies ({logs} side.log)"


def main(argv: list[str]) -> int:
    if not argv:
        print(__doc__)
        return 2
    lines, rc = canned(), 0
    for a in argv:
        code, msg = check(Path(a), lines)
        (Path(a) / "MAINT_GUARD.txt").write_text(msg + "\n")
        print(msg)
        rc = max(rc, code)
    return rc


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
