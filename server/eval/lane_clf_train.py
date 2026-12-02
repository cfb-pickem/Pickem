#!/usr/bin/env python3
"""Train the router's second-chance lane classifier (lane_clf.py) offline, on CPU. No Ollama.

  <train venv>/bin/python eval/lane_clf_train.py [--out DIR]

The train venv needs model2vec[train] (torch) + server/requirements.txt; the live venv needs only model2vec.
Data: the synthetic lane table (repo), the private lane table, and the flub fixtures with a hand label (by id
below, so no member text lands in git). 20% is held out (stratified, fixed seed) to calibrate the threshold:
the lowest of THRESHOLDS where reroutes on held-out rows are >= 95% right, both on the fall-through rows (what
the router would actually reroute) and on every held-out row the classifier calls a fact lane. The shipped model
is the one trained on the other 80%, so the held-out numbers are its numbers.

Writes <out>/ (the model2vec pipeline + calibration.json) and <out>/report.json. <out> holds member asks: keep it
in cfb-pickem-private, never in git.
"""

from __future__ import annotations

import argparse
import collections
import json
import random
import sys
import time
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE.parent))
sys.path.insert(0, str(HERE))

import lane_table as LT  # noqa: E402

BASE = "minishlab/blink-8M"
SEED = 0
HOLDOUT = 0.2
THRESHOLDS = [x / 100 for x in range(85, 100)]
BAR = 0.95
EPOCHS = 40
LR = 3e-3
# fact kinds that read the previous reply or a parsed claim: never a classifier guess
NO_REROUTE = {"why", "recall", "defend", "other_side", "change_mind", "premise"}
# flub fixtures (cfb-pickem-private/eval/replay/fixtures-flubs.json) whose right lane is clear
FIXTURE_LANES = {
    "rg-20261119-1": "fact:slate_ats", "rg-20261117-4": "fact:pick", "rg-20261117-5": "fact:read",
    "rg-20261117-6": "fact:jackpot_odds", "rg-20261117-7": "banter", "rg-20261119-4": "fact:slate",
    "rg-20261119-11": "fact:slate", "rg-20261119-5": "fact:slate", "rg-20261119-12": "fact:slate",
    "rg-20261119-8": "fact:blackjack", "rg-20261119-13": "fact:results", "rg-20261120-1": "fact:qb",
    "rg-20261122-1": "fact:results", "rg-20261122-2": "fact:injury_slate", "rg-20261122-4": "banter",
    "rg-20261117-1": "banter", "rg-20261117-3": "banter", "rg-20261117-8": "banter", "rg-20261117-9": "banter",
    "rg-20261128-3": "fact:playoff_today", "rg-20261130-1": "fact:standings",
}


def train_label(ok: list[str]) -> str | None:
    if not ok:
        return None
    x = ok[0]
    return "banter" if x.startswith("banter") else x


def load_rows() -> list[dict]:
    rows = json.loads(LT.SYNTHETIC.read_text())
    if LT.PRIVATE_TABLE.exists():
        rows += json.loads(LT.PRIVATE_TABLE.read_text())
    fx = LT.REPLAY_DIR / "fixtures-flubs.json"
    if fx.exists():
        rows += [{"q": f["q"], "ok": [FIXTURE_LANES[f["id"]]], "src": "fixture"}
                 for f in json.loads(fx.read_text()) if f["id"] in FIXTURE_LANES]
    out, seen = [], set()
    for r in rows:
        n, y = LT.norm(r["q"]), train_label(r.get("ok") or [])
        if not n or y is None or n in seen:
            continue
        seen.add(n)
        rt = LT.classify(r["q"])
        out.append({"q": LT.TRIGGER.sub("", r["q"]).strip(), "ok": r.get("ok") or [], "y": y, "src": r.get("src"),
                    "fall": rt.lane == "full" and rt.why == "no rule"})
    return out


def split(rows: list[dict]) -> tuple[list[dict], list[dict]]:
    rng = random.Random(SEED)
    by = collections.defaultdict(list)
    for r in rows:
        by[r["y"]].append(r)
    tr, ho = [], []
    for y in sorted(by):
        g = by[y]
        rng.shuffle(g)
        k = int(round(len(g) * HOLDOUT)) if len(g) >= 3 else 0
        ho += g[:k]
        tr += g[k:]
    return tr, ho


def right(r: dict, label: str) -> bool:
    return label in r["ok"] or label.split(":")[0] in r["ok"] or not r["ok"]


def reroutable(label: str) -> bool:
    return label.startswith("fact:") and label.split(":", 1)[1] not in NO_REROUTE


def score(ho: list[dict], preds: list[tuple[str, float]], th: float) -> dict:
    ft = [(r, p) for r, p in zip(ho, preds) if r["fall"]]
    re_ft = [(r, p) for r, p in ft if reroutable(p[0]) and p[1] >= th]
    want_ft = [r for r, _ in ft if any(reroutable(x) for x in r["ok"])]
    allf = [(r, p) for r, p in zip(ho, preds) if reroutable(p[0]) and p[1] >= th]
    want_all = [r for r in ho if reroutable(r["y"])]
    ok_ft = sum(right(r, p[0]) for r, p in re_ft)
    ok_all = sum(right(r, p[0]) for r, p in allf)
    return {
        "threshold": th,
        "fallthrough_rows": len(ft), "fallthrough_reroutes": len(re_ft), "fallthrough_right": ok_ft,
        "fallthrough_precision": round(ok_ft / len(re_ft), 3) if re_ft else None,
        "fallthrough_rescuable": len(want_ft),
        "fallthrough_recall": round(sum(right(r, p[0]) for r, p in re_ft if r in want_ft) / len(want_ft), 3)
        if want_ft else None,
        "fallthrough_wrong": [{"lane": p[0], "p": round(p[1], 3), "ok": r["ok"]} for r, p in re_ft
                              if not right(r, p[0])],
        "all_fact_calls": len(allf), "all_fact_right": ok_all,
        "all_precision": round(ok_all / len(allf), 3) if allf else None,
        "all_recall": round(sum(right(r, p[0]) for r, p in allf if reroutable(r["y"])) / len(want_all), 3)
        if want_all else None,
    }


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--out", default=str(LT.PRIVATE / "models" / "lane_clf"))
    ap.add_argument("--epochs", type=int, default=EPOCHS)
    ap.add_argument("--lr", type=float, default=LR)
    a = ap.parse_args()
    t0 = time.time()
    rows = load_rows()
    tr, ho = split(rows)
    print(f"rows {len(rows)} (train {len(tr)}, held out {len(ho)}), classes {len({r['y'] for r in rows})}, "
          f"fall-through held out {sum(r['fall'] for r in ho)}", flush=True)

    from model2vec.train import StaticModelForClassification
    clf = StaticModelForClassification.from_pretrained(model_name=BASE)
    # ~600 rows over ~60 lanes: the default early stop (patience 5 on a 10% split) quits before it learns
    clf.fit([r["q"] for r in tr], [r["y"] for r in tr], learning_rate=a.lr, min_epochs=a.epochs,
            max_epochs=a.epochs, early_stopping_patience=None)
    pipe = clf.to_pipeline()
    proba = pipe.predict_proba([r["q"] for r in ho])
    classes = list(pipe.classes_)
    preds = [(classes[int(row.argmax())], float(row.max())) for row in proba]

    grid = [score(ho, preds, th) for th in THRESHOLDS]
    pick = next((s for s in grid if s["all_precision"] is not None and s["all_precision"] >= BAR
                 and (s["fallthrough_precision"] is None or s["fallthrough_precision"] >= BAR)), None)
    th = pick["threshold"] if pick else 1.01  # no threshold clears the bar: the classifier never reroutes
    out = Path(a.out)
    out.mkdir(parents=True, exist_ok=True)
    pipe.save_pretrained(str(out))
    lanes = sorted(c.split(":", 1)[1] for c in classes if reroutable(c))
    (out / "calibration.json").write_text(json.dumps(
        {"threshold": th, "lanes": lanes, "base": BASE, "trained": time.strftime("%Y-%m-%dT%H:%M:%S"),
         "rows": len(tr), "held_out": len(ho)}, indent=1))
    report = {"base": BASE, "rows": len(rows), "train": len(tr), "held_out": len(ho), "threshold": th,
              "chosen": pick, "grid": grid, "secs": round(time.time() - t0, 1),
              "held_out_top1_acc": round(sum(p[0] == r["y"] or right(r, p[0]) for r, p in zip(ho, preds)) / len(ho), 3)}
    (out / "report.json").write_text(json.dumps(report, indent=1))
    for s in grid:
        print({k: v for k, v in s.items() if k != "fallthrough_wrong"})
    print(f"threshold {th}  top1 {report['held_out_top1_acc']}  -> {out}  ({report['secs']} s)")


if __name__ == "__main__":
    main()
