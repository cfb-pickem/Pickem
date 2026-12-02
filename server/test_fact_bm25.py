"""PICKY_FACT_BM25 (fact_bm25.py + fact_pack.select): exact member / team names and numbers rank into the fact
pack. Model-free: bm25s is numpy only; the embedding similarities are faked."""
from __future__ import annotations

import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))

import fact_bm25 as fb  # noqa: E402
import fact_pack as fp  # noqa: E402

fails = 0


def check(cond, msg):
    global fails
    if not cond:
        fails += 1
        print("FAIL", msg)


# tokens: numbers, $ amounts and the bundle's w14 survive; abbreviations stay distinct
toks = fb.tokenize("How did Wedge Mulshine's UNLV pick do in week 14 for $1,050 at -3.5?", fp._STOP)
for t in ("wedge", "mulshine", "unlv", "w14", "$1050", "1050", "3.5"):
    check(t in toks, f"token {t!r} kept: {toks}")
check("unc" not in toks and "did" not in toks, f"no stray tokens: {toks}")
check(fb.tokenize("wk 9 / Week 9") == ["w9", "w9"], "week forms -> w9")

FILLER_TEAMS = ["Iowa", "Nebraska", "Utah", "BYU", "Oregon", "Washington", "Texas", "Baylor", "Auburn", "Georgia",
                "Clemson", "Duke", "Purdue", "Indiana", "Kansas", "Missouri", "Tulane", "Memphis", "Rice", "Navy"]
graded = [f"  w{w}: {a} 24 at {h} 20 (final). Pool line {a} +2.5. {a} covered. Alpha, Bravo took {a}."
          for w in range(1, 13) for a, h in zip(FILLER_TEAMS[::2], FILLER_TEAMS[1::2])]
TARGETS = {
    "unlv": "  w13: UNLV 27 at Boise State 24 (final). Pool line UNLV -3.5. UNLV covered. Zulu took UNLV.",
    "unc": "  w13: UNC 10 at NC State 30 (final). Pool line UNC +7. UNC did not cover. Bravo took UNC.",
    "money": "  - Zulu owes Alpha the $75 side bet from week 9.",
    "w14": "  - w14: Delta went 4-0, the only perfect week of the season.",
}
lore = [f"  - {t} has a {n}-pick hit streak." for t in ("Alpha", "Bravo", "Zulu") for n in range(3, 9)]
BUNDLE = "\n\n".join([
    "Season 2026, current week 14.",
    "SEASON STANDINGS (rank team W-L):\n  1. Alpha 37-19\n  2. Bravo 33-23\n  3. Zulu 24-28\n  4. Delta 22-30",
    "GRADED POOL GAMES THIS SEASON (all final):\n" + "\n".join(graded + [TARGETS["unlv"], TARGETS["unc"]]),
    "LEAGUE LORE (true):\n" + "\n".join(lore + [TARGETS["money"], TARGETS["w14"]]),
])
units = fp.units(BUNDLE)
texts = [u[3] for u in units]
idx = {k: next(i for i, u in enumerate(units) if u[2] == v) for k, v in TARGETS.items()}


def top(q, n=1):
    s = fb.scores(texts, q, fp._STOP)
    return sorted(range(len(s)), key=lambda i: -s[i])[:n], s


for q, want in (("is UNLV any good", "unlv"), ("what about UNC", "unc"), ("who owes the $75", "money"),
                ("who had the perfect week 14", "w14"), ("did anyone go 4-0", "w14")):
    order, s = top(q)
    check(order[0] == idx[want], f"{q!r}: top is {texts[order[0]][:60]!r}, want {want}")
check(fb.scores(texts, "UNLV", fp._STOP)[idx["unc"]] == 0, "UNLV never scores the UNC line")
check(fb.scores(texts, "", fp._STOP) == [0.0] * len(texts), "empty question: all zero")

# fused with an embedding rank that likes the filler: the exact match still ranks into the top EMBED_TOP
sims = [0.9 - 0.001 * i if i not in idx.values() else 0.1 for i in range(len(units))]
for q, want in (("is UNLV any good", "unlv"), ("who owes the $75", "money")):
    order = fb.fused_order(fb.scores(texts, q, fp._STOP), sims)
    check(order.index(idx[want]) < fp.EMBED_TOP, f"{q!r} fused rank {order.index(idx[want])} < {fp.EMBED_TOP}")
check(fb.fused_order(None, None) is None, "no BM25 and no sims: no order")

# select(): the entity tagger missed (no members / teams), B off. Flag off: "$75" and "UNLV" score nothing in
# fact_pack's keyword pass (letters-only, 4+ chars) and stay out; flag on, BM25 ranks them in.
for q, want in (("the $75 thing?", "money"), ("UNC at +7?", "unc"), ("anyone 4-0?", "w14")):
    fp.BM25 = False
    _, off = fp.select(BUNDLE, q, [], [], budget=1500)
    fp.BM25 = True
    _, on = fp.select(BUNDLE, q, [], [], budget=1500)
    check(TARGETS[want].strip() in on, f"flag on: {want} line in the pack for {q!r}")
    check(TARGETS[want].strip() not in off, f"flag off (baseline gap): {want} line not in the pack for {q!r}")
fp.BM25 = False

print("ok" if not fails else f"{fails} failed")
sys.exit(1 if fails else 0)
