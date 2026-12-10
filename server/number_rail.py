"""
Number rail for the tool path (12-09 swarm night, arm C1; flag PICKY_NUMBER_RAIL=1, default OFF, eval-only).

The tool path already checks every number token against the tool results + question (tool_brain.bad_numbers) and
asks for one repair; if the repair still fails, the whole tool answer is thrown away and classic answers instead.
Classic drafts also run chat.py's sentence rails (team W-L / score / rank vs the CFBD cache, stat ranks, ATS splits),
which tool-path replies never see. With the flag on:

  1. the tool path also runs those team rails on its draft (fact_guard.team_fact_check / stat_rank_check /
     ats_split_check, fed the tool corpus), so a wrong team record, score, 'No. N' rank or ATS split counts as a bad
     claim next to the bad numbers;
  2. the one repair turn names those claims too;
  3. a repair that still fails no longer throws the answer away: the sentences that still carry a bad number or a
     bad claim are dropped (from whichever draft has fewer bad sentences). If the first sentence (the answer) would
     go, or nothing is left, the path returns None (classic answers), same as before.

Pure code, no model call.
"""
from __future__ import annotations

import logging
import os
import re

import chat
import fact_guard

log = logging.getLogger("picky.number_rail")


def on() -> bool:
    return os.environ.get("PICKY_NUMBER_RAIL", "0") == "1"


# League talk (seeds, the pot, places, points, slots, member names) is the member rails' job (group_chat.fact_final):
# the team rails misread it ('1st place takes $875' as a team rank, 'you'd be 0-0 in the playoff games' next to
# Army as an Army record), eval-v2 12-09 c1-1/c2-1. v2: those sentences skip the team rails.
_LEAGUE = re.compile(r"\b(seeds?|seeded|playoffs?|pot|buy-?in|payouts?|place|pts|points?|tiebreakers?|slots?|"
                     r"standings|league|pool|picks?|you(?:'re|'d|r)?)\b|\$\s?\d", re.I)


# v3: chat._sentences splits at 'No.' ('you're the No. 1 seed ...' -> 'you're the No.' + '1 seed ...'); the rail then
# dropped the '1 seed ... $875' half and kept a stub (eval-v2 12-10 c1-1/c2-3, ev2-t15 hard fail). Abbreviations stay
# inside their sentence, and a kept reply must still have MIN_KEEP_WORDS words.
_SPLIT = re.compile(r"(?<!\bNo\.)(?<!\bvs\.)(?<!\bSt\.)(?<!\bJr\.)(?<!\bSr\.)(?<!\bMr\.)(?<=[.!?])\s+|\n+")
MIN_KEEP_WORDS = 6


def sentences(text: str) -> list[str]:
    return [x for x in _SPLIT.split(text or "") if x and x.strip()]


def _preds(D: dict, corpus: str) -> list[tuple[str, object]]:
    ctx = D.get("ctx") or {}
    try:
        idx = chat._cfbd_index()
        members = [r.get("team") for r in ctx.get("standings_ytd") or [] if r.get("team")]
        out = [("team_fact", fact_guard.team_fact_check(idx, corpus, members, finals=chat._finals_overrides())),
               ("stat_rank", fact_guard.stat_rank_check(idx, corpus)),
               ("ats_split", fact_guard.ats_split_check(corpus))]
    except Exception as e:  # noqa: BLE001  a broken rail never blocks a reply
        log.warning("number rail: checks unavailable (%r)", e)
        return []
    low = [m.lower() for m in members]

    def team_only(f):
        return lambda s: True if (_LEAGUE.search(s) or any(m in s.lower() for m in low)) else f(s)
    return [(n, team_only(f)) for n, f in out if f is not None]


def sentence_problems(text: str, D: dict, corpus: str, numbers) -> list[tuple[str, list[str]]]:
    """[(sentence, problems)] for every sentence; `numbers(sentence)` = the tool path's own number check."""
    preds = _preds(D, corpus)
    out = []
    for s in sentences(text):
        probs = list(numbers(s))
        for n, f in preds:
            try:
                if not f(s):
                    probs.append(n)
            except Exception as e:  # noqa: BLE001
                log.warning("number rail: %s failed on %r (%r)", n, s[:80], e)
        out.append((s, probs))
    return out


def claim_problems(text: str, D: dict, corpus: str) -> list[str]:
    """Sentences failing a team rail (not the number check: the caller already has those), for the repair turn."""
    return [f'"{s[:140]}"' for s, p in sentence_problems(text, D, corpus, lambda _s: []) if p]


def drop_bad(text: str, D: dict, corpus: str, numbers) -> tuple[str | None, int]:
    """(text without its bad sentences, or None when the first sentence or everything would go; # bad)."""
    rows = sentence_problems(text, D, corpus, numbers)
    bad = [i for i, (_, p) in enumerate(rows) if p]
    if not bad:
        return text, 0
    if 0 in bad or len(bad) == len(rows):
        return None, len(bad)
    kept = " ".join(s for i, (s, _) in enumerate(rows) if i not in bad)
    if len(kept.split()) < MIN_KEEP_WORDS:
        return None, len(bad)
    for i in bad:
        log.info("number rail dropped %s: %r", rows[i][1], rows[i][0][:120])
    return kept, len(bad)
