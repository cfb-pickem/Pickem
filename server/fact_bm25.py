"""BM25 keyword ranking for the fact pack (PICKY_FACT_BM25=1, fact_pack.select), fused with fastembed's ranking.

Small dense embedders are weakest on exact tokens, which is where Picky's facts live: member names, team
abbreviations (UNC vs UNLV), "week 14", "$75". fact_pack's own keyword score only counts letter words of 4+
characters, so numbers, dollar amounts and 3-letter abbreviations score nothing there. bm25s (numpy only, no model,
milliseconds) ranks the same units fact_pack embeds; reciprocal rank fusion merges that with the embedding rank,
or stands alone when B (PICKY_FACT_EMBED) is off or its worker failed. fact_pack turns the fused order into its
usual rank points.

Tokens keep numbers and $ amounts ("$75" also matches a bare 75), and "week 14" / "wk 14" become the bundle's own
"w14". No stemming; the fact pack's stopwords are dropped.
"""
from __future__ import annotations

import hashlib
import logging
import re

log = logging.getLogger("picky.fact_bm25")

RRF_K = 60  # the usual reciprocal-rank-fusion constant
_WEEK = re.compile(r"\b(?:week|wk)\.?\s*(\d{1,2})\b", re.I)
_TOKEN = re.compile(r"\$\d[\d,]*(?:\.\d+)?|\d+(?:\.\d+)?%?|[a-z][a-z0-9&']*")
_index: dict = {"key": None, "bm": None}
_warned = False


def tokenize(text: str, stop: frozenset | set = frozenset()) -> list[str]:
    t = _WEEK.sub(lambda m: f" w{int(m.group(1))} ", (text or "").lower().replace("’", "'"))
    out = []
    for tok in _TOKEN.findall(t):
        tok = tok.replace(",", "") if tok[0] in "$0123456789" else tok.rstrip("'")
        if tok.endswith("'s"):
            tok = tok[:-2]
        if tok.startswith("$"):
            out += [tok, tok[1:]]
        elif tok and tok not in stop and (len(tok) >= 2 or tok.isdigit()):
            out.append(tok)
    return out


def scores(texts: list[str], q: str, stop: frozenset | set = frozenset()) -> list[float] | None:
    """One BM25 score per text for question q (0 = no shared token); None when bm25s isn't installed. The index
    is cached per text list (the bundle changes a few times a day; a question only tokenizes itself)."""
    global _warned
    try:
        import bm25s
    except ImportError as e:
        if not _warned:
            log.warning("fact pack: bm25s unavailable, keyword ranking off: %r", e)
            _warned = True
        return None
    key = hashlib.sha1("\x00".join(texts).encode()).hexdigest()
    if _index["key"] != key:
        bm = bm25s.BM25()
        bm.index([tokenize(t, stop) or ["_"] for t in texts], show_progress=False)
        _index.update(key=key, bm=bm)
    bm = _index["bm"]
    qt = [t for t in dict.fromkeys(tokenize(q, stop)) if t in bm.vocab_dict]
    if not qt or not texts:
        return [0.0] * len(texts)
    return [float(s) for s in bm.get_scores(qt)]


def fused_order(bm: list[float] | None, sims: list[float] | None) -> list[int] | None:
    """Unit indexes best first: reciprocal rank fusion of the BM25 rank (units with a positive score only) and
    the embedding rank (every unit, when sims is given). None when there is neither."""
    rankings = []
    if bm is not None:
        rankings.append(sorted((i for i, s in enumerate(bm) if s > 0), key=lambda i: -bm[i]))
    if sims:
        rankings.append(sorted(range(len(sims)), key=lambda i: -sims[i]))
    if not rankings:
        return None
    rrf: dict[int, float] = {}
    for ranking in rankings:
        for r, i in enumerate(ranking):
            rrf[i] = rrf.get(i, 0.0) + 1.0 / (RRF_K + r + 1)
    return sorted(rrf, key=lambda i: (-rrf[i], i))
