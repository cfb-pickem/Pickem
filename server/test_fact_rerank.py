"""PICKY_FACT_RERANK (fact_rerank.py + fact_pack.select): FlashRank reorders the fused top units, keeps the rest,
and any failure leaves the fused order alone. Model-free: the ranker is faked.

Run:  ./.venv/bin/python3 -I test_fact_rerank.py
"""
from __future__ import annotations

import sys
import types
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))

import fact_rerank as fr  # noqa: E402

fails = 0


def check(ok: bool, what: str) -> None:
    global fails
    print(("ok    " if ok else "FAIL  ") + what)
    fails += 0 if ok else 1


class FakeRanker:
    """Scores a passage by how many question words it contains (a stand-in for the cross-encoder)."""
    def rerank(self, req):
        qw = set(req.query.lower().split())
        out = [{"id": p["id"], "score": len(qw & set(p["text"].lower().split()))} for p in req.passages]
        return sorted(out, key=lambda x: -x["score"])


sys.modules.setdefault("flashrank", types.SimpleNamespace(
    RerankRequest=lambda query, passages: types.SimpleNamespace(query=query, passages=passages)))
texts = ["filler one", "filler two", "chuck had unc week 14", "filler three", "tail line"]
fr._state.update(ranker=FakeRanker(), failed=False)

new = fr.rerank([0, 1, 2, 3, 4], texts, "did chuck have unc", top=4)
check(new[0] == 2, f"the matching unit moves to the top: {new}")
check(new[-1] == 4 and sorted(new) == [0, 1, 2, 3, 4], f"units past top keep their place after the head: {new}")
check(fr.rerank(None, texts, "q") is None and fr.rerank([0], texts, "") is None, "nothing to rerank: None")


class Broken:
    def rerank(self, req):
        raise RuntimeError("onnx went away")


fr._state.update(ranker=Broken())
check(fr.rerank([0, 1, 2], texts, "chuck") is None, "ranker error: None (fused order stands)")


class Lossy:
    def rerank(self, req):
        return [{"id": req.passages[0]["id"], "score": 1.0}]


fr._state.update(ranker=Lossy())
check(fr.rerank([0, 1, 2], texts, "chuck") is None, "ranker drops units: None")
fr._state.update(ranker=None, failed=True)
check(fr.rerank([0, 1, 2], texts, "chuck") is None, "flashrank unavailable: None")

# select(): with BM25 + RERANK on, the reranked order feeds the rank points
import fact_pack as fp  # noqa: E402

calls = []
fr._state.update(ranker=FakeRanker(), failed=False)
orig = fr.rerank
fr.rerank = lambda order, t, q, top=fr.TOP: calls.append(len(order)) or orig(order, t, q, top)
bundle = "LEAGUE STANDINGS\n- a 3-1\n- b 2-2\n\nGRADED POOL GAMES\nw14: UNC 24 Duke 17, Chuck P had UNC\nw13: filler game"
fp.BM25, fp.RERANK = True, False
fp.select(bundle, "chuck unc", [], [], budget=1500)
check(not calls, "flag off: no rerank")
fp.RERANK = True
fp.select(bundle, "chuck unc", [], [], budget=1500)
check(len(calls) == 1, "flag on (with BM25): select reranks once")
fp.BM25, fp.RERANK = False, False
fr.rerank = orig

print("ok" if not fails else f"{fails} failed")
sys.exit(1 if fails else 0)
