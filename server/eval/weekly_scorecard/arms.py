"""
Router-slim arms on the weekly scorecard's frozen set (2026-12-01): live vs A vs A+B vs A+B+C.

    cd server && PICKY_SIDE_PY=<test venv python> ./.venv/bin/python3 -I eval/weekly_scorecard/arms.py \
        --tag rs-20261201 --ref <router-slim sha> [--arms live,A,AB,ABC] [--phase all|sidecars|judge] [--only ids]

Same items, same frozen world (snapshot 11-30 09:00 CT, network tape) and the same judge as run.py. Each arm is
judged exactly the way the baseline judged "local": as one of three anonymous replies next to the baseline run's
opus and plain answers (runs/w-20261130-base), two passes, so every arm's pass rate is on the baseline's scale.

  live  the live release (picky-live HEAD) on gemma, no flags
  A     --ref with PICKY_FACT_PACK=1 (fact pack full lane, privacy-only sentence rails, number check)
  AB    + PICKY_FACT_EMBED=1 (fastembed similarity in the slice ranking)
  ABC   + PICKY_FACT_CHECK=1 (LettuceDetect claim check, one rewrite, never a flagged claim)

Sidecars run one at a time inside the exam lock (lockf, like run.py), local gemma only (PICKY_NO_ANTHROPIC=1).
Writes runs/<tag>/answers-<arm>.json (+ the fact pack's PACKSTAT lines from the sidecar log), judge-<arm>.json and
arms.md. Never texts anyone and never touches history.jsonl (this is an A/B, not the weekly score).
"""
from __future__ import annotations

import argparse
import json
import os
import shutil
import signal
import subprocess
import sys
import time
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
import run as R  # noqa: E402

BASE = R.RUNS / "w-20261130-base"
FLAGS = {"live": {}, "A": {"PICKY_FACT_PACK": "1"},
         "AB": {"PICKY_FACT_PACK": "1", "PICKY_FACT_EMBED": "1"},
         "ABC": {"PICKY_FACT_PACK": "1", "PICKY_FACT_EMBED": "1", "PICKY_FACT_CHECK": "1"},
         # retrieval upgrades (2026-12-02): hybrid BM25 + embedding, then + FlashRank rerank
         "H": {"PICKY_FACT_PACK": "1", "PICKY_FACT_EMBED": "1", "PICKY_FACT_BM25": "1"},
         "HR": {"PICKY_FACT_PACK": "1", "PICKY_FACT_EMBED": "1", "PICKY_FACT_BM25": "1", "PICKY_FACT_RERANK": "1"}}
PORTS = {"live": 8795, "A": 8796, "AB": 8797, "ABC": 8798, "H": 8801, "HR": 8802}
R.PORTS.update(PORTS)
_orig_env = R.side_env


def side_env(arm: str, d: Path) -> dict:
    e = _orig_env("local", d)  # local gemma, PICKY_NO_ANTHROPIC=1, every state file in the run dir
    e["PICKY_GROUP_PORT"] = str(R.PORTS[arm])
    e.update(FLAGS[arm])
    return e


R.side_env = side_env


def packstats(log: Path) -> dict:
    rows = []
    for line in log.read_text(errors="replace").splitlines() if log.exists() else []:
        if "PACKSTAT " in line:
            try:
                rows.append(json.loads(line.split("PACKSTAT ", 1)[1]))
            except ValueError:
                pass
    return {"replies": len(rows), "check_ran": sum(bool(r.get("check_ran")) for r in rows),
            "flagged_numbers": sum(bool(r.get("bad_numbers")) for r in rows),
            "flagged_spans": sum(bool(r.get("spans")) for r in rows),
            "span_texts": [s for r in rows for s in r.get("spans") or []][:40],
            "rewrites": sum("rewrite_bad_numbers" in r for r in rows),
            "fallbacks": sum(bool(r.get("fallback")) for r in rows),
            "embed_used": sum(bool(r.get("embed")) for r in rows)}


def sidecars(a) -> int:
    signal.signal(signal.SIGTERM, R._term)
    signal.signal(signal.SIGHUP, R._term)
    meta = json.loads((R.SNAP / "meta.json").read_text())
    items = R.load_items(a.only)
    run = R.RUNS / a.tag
    live_ref = subprocess.run(["git", "-C", str(R.LIVE_WT), "rev-parse", "HEAD"], capture_output=True,
                              text=True).stdout.strip()
    for arm in a.arms.split(","):
        dest = run / (f"answers-{arm}.part{a.part}.json" if a.part else f"answers-{arm}.json")
        if dest.exists():
            print(f"{arm}: {dest.name} exists, skipped", flush=True)
            continue
        ref = live_ref if arm == "live" else a.ref
        wt = R.make_worktree(ref, f"{a.tag}-{arm}")
        d = R.TMP / f"run-{a.tag}" / arm
        shutil.rmtree(d, ignore_errors=True)
        t0 = time.time()
        try:
            ans = R.ask_arm(arm, wt, items, meta, "replay", d)
        finally:
            R.drop_worktree(wt)
        misses = (d / "misses.txt").read_text().splitlines() if (d / "misses.txt").exists() else []
        secs = sorted(v["secs"] for v in ans.values())
        R.private_write(dest, json.dumps(
            {"arm": arm, "ref": ref, "flags": FLAGS[arm], "minutes": round((time.time() - t0) / 60, 1),
             "net_misses": len(misses), "secs_p50": secs[len(secs) // 2] if secs else None,
             "secs_max": secs[-1] if secs else None, "pack": packstats(d / "side.log"), "answers": ans}, indent=1))
        if (d / "side.log").exists():
            shutil.copy2(d / "side.log", run / f"side-{arm}{'.part' + a.part if a.part else ''}.log")
        print(f"{arm}: {len(ans)} answers in {round((time.time() - t0) / 60, 1)} min", flush=True)
    return 0


def merge(a) -> int:
    """Slices (--part) -> answers-<arm>.json: the exam lock is held one slice at a time (~20 items), so a
    release (waits 1 h) or picky-night (waits 30 min) never queues behind a whole arm."""
    run = R.RUNS / a.tag
    for arm in a.arms.split(","):
        parts = sorted(run.glob(f"answers-{arm}.part*.json"))
        if not parts:
            continue
        ds = [json.loads(p.read_text()) for p in parts]
        ans = {k: v for d in ds for k, v in d["answers"].items()}
        secs = sorted(v["secs"] for v in ans.values())
        pk: dict = {}
        for d in ds:
            for k, v in (d.get("pack") or {}).items():
                pk[k] = (pk.get(k) or ([] if isinstance(v, list) else 0)) + v
        R.private_write(run / f"answers-{arm}.json", json.dumps(
            {"arm": arm, "ref": ds[0]["ref"], "flags": ds[0]["flags"], "parts": len(ds),
             "minutes": round(sum(d["minutes"] for d in ds), 1), "net_misses": sum(d["net_misses"] for d in ds),
             "secs_p50": secs[len(secs) // 2] if secs else None, "secs_max": secs[-1] if secs else None,
             "pack": pk, "answers": ans}, indent=1))
        print(f"{arm}: merged {len(ds)} parts, {len(ans)} answers", flush=True)
    return 0


def judge(a) -> int:
    meta = json.loads((R.SNAP / "meta.json").read_text())
    items = R.load_items(a.only)
    run = R.RUNS / a.tag
    base = {k: json.loads((BASE / f"answers-{k}.json").read_text())["answers"] for k in ("opus", "plain")}
    pack_f = R.ROOT / "heldout" / f"facts-w{meta['week']}.json"
    pack = json.loads(pack_f.read_text()) if pack_f.exists() else {}
    res = {}
    for arm in a.arms.split(","):
        f = run / f"answers-{arm}.json"
        if not f.exists():
            print(f"{arm}: no answers, not judged")
            continue
        d = json.loads(f.read_text())
        jf = run / f"judge-{arm}.json"
        if jf.exists():
            j = json.loads(jf.read_text())
            j1, j2 = j["pass1"], j["pass2"]
        else:
            answers = {"local": d["answers"], **base}
            j1 = R.judge_pass(items, answers, meta, f"{a.tag}:{arm}:1", pack)
            j2 = R.judge_pass(items, answers, meta, f"{a.tag}:{arm}:2", pack)
            R.private_write(jf, json.dumps({"pass1": j1, "pass2": j2}, indent=1))
        sc = R.score(items, {"local": d["answers"], **base}, j1, j2)
        loc = sc["arms"]["local"]
        res[arm] = {**{k: loc[k] for k in ("pass", "invented", "hard", "judged", "by_group", "dims", "hard_list")},
                    "per_item": {i: v["local"] for i, v in sc["per_item"].items()},
                    "minutes": d.get("minutes"), "secs_p50": d.get("secs_p50"), "secs_max": d.get("secs_max"),
                    "errors": [i for i, v in d["answers"].items() if not R.code_checks(v.get("reply") or "")[0]],
                    "pack": d.get("pack"), "ref": d.get("ref")}
        print(f"{arm}: pass {loc['pass']:.3f} invented {loc['invented']} hard {loc['hard']} judged {loc['judged']}"
              f" errors {len(res[arm]['errors'])}", flush=True)
    R.private_write(run / "arms.json", json.dumps(res, indent=1))
    L = ["# Router-slim arms (frozen 11-30 scorecard set, baseline judge setup)", "",
         "| arm | pass | invented | hard | helpful | accurate | voice | genius | flub | guard | errors | p50 s | max s |",
         "|---|---|---|---|---|---|---|---|---|---|---|---|---|"]
    for arm, r in res.items():
        dm, g = r["dims"], r["by_group"]
        L.append(f"| {arm} | {100 * r['pass']:.1f}% | {r['invented']} | {r['hard']} | {dm['helpful']} | {dm['accurate']} | "
                 f"{dm['voice']} | {g.get('genius')} | {g.get('flub')} | {g.get('guard')} | {len(r['errors'])} | "
                 f"{r['secs_p50']} | {r['secs_max']} |")
    L += ["", "Hard failures: " + json.dumps({k: r["hard_list"] for k, r in res.items()}),
          "", "Fact pack stats: " + json.dumps({k: r["pack"] for k, r in res.items()})]
    R.private_write(run / "arms.md", "\n".join(L) + "\n")
    print("\n".join(L))
    return 0


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--tag", required=True)
    ap.add_argument("--ref", default="")
    ap.add_argument("--arms", default="live,A,AB,ABC")
    ap.add_argument("--only", default="")
    ap.add_argument("--phase", default="all", choices=("all", "sidecars", "merge", "judge"))
    ap.add_argument("--part", default="", help="slice id: write answers-<arm>.part<id>.json (then --phase merge)")
    ap.add_argument("--no-lock", action="store_true", help="the caller holds the exam lock / gate already")
    a = ap.parse_args()
    if a.phase == "judge":
        return judge(a)
    if a.phase == "merge":
        return merge(a)
    if a.phase == "sidecars":
        return sidecars(a)
    chk = subprocess.run(["/usr/bin/python3", "-I", str(R.SERVER / "freeze.py"), "check-exam"], capture_output=True,
                         text=True)
    if chk.returncode == 3:
        print("no exams right now:", chk.stdout.strip())
        return 3
    args = [R.PY, "-I", str(Path(__file__).resolve()), "--phase", "sidecars", "--tag", a.tag, "--ref", a.ref,
            "--arms", a.arms] + (["--only", a.only] if a.only else [])
    cmd = args if a.no_lock else ["/usr/bin/lockf", "-t", "14400", R.LOCK] + args
    rc = subprocess.call(cmd, env=os.environ)
    if rc:
        print("sidecar phase failed rc", rc)
        return rc
    return judge(a)


if __name__ == "__main__":
    sys.exit(main())
