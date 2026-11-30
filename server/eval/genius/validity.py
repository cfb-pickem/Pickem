"""
Which genius-exam items measure anything tonight (picky_night, Charlie 2026-11-30).

1. Pre-game only: every game an item names must still be before kickoff (ESPN state "pre", the state run.py's
   market_now already pulls). After kickoff the pre-game ask is stale: week 13's 0/53 on 11-29 and 11-30 was
   Picky answering "no game in my live feed" about games already final. Items with no game count only while
   at least one game item is still valid (the question week is live).
2. Data Picky has: an item whose key cites a web source (http) and names someone or something that appears
   nowhere in Picky's data (the fact pack, his news feed, fact store, rosters, slate_intel notes) is
   web-search-only: Picky can't know it, so it's dropped from scoring, not counted as his miss.

    cd server && ./.venv/bin/python3 -I eval/genius/run.py --validity     # JSON: valid ids + why each was skipped
"""

from __future__ import annotations

import json
import re
import sqlite3
from pathlib import Path

HERE = Path(__file__).resolve().parent
CACHE = HERE.parents[1] / "cache"
MIN_VALID = 10  # fewer valid items than this: no genius scoring tonight

_WORD = re.compile(r"[a-z][a-z0-9'&.\-]*[a-z0-9]|[a-z]")
_NAME = re.compile(r"\b[A-Z][A-Za-z'&.\-]{2,}")


def _words(text: str) -> set[str]:
    out = set()
    for w in _WORD.findall(text.lower()):
        out.add(w)
        out.update(p for p in re.split(r"['.\-&]", w) if p)  # "houston's" -> houston, s
    return out


def knowledge_words(facts: dict, cache: Path = CACHE) -> set[str]:
    """Every word in the data Picky can answer from: the week's fact pack plus his caches."""
    parts = [json.dumps(facts, default=str)]
    for name in ("slate_intel.json", "news.json", "factstore.json", "polls.json"):
        try:
            parts.append((cache / name).read_text(errors="replace"))
        except OSError:
            pass
    try:
        with sqlite3.connect(f"file:{cache / 'personnel.sqlite'}?mode=ro", uri=True) as db:
            parts += [r[0] or "" for r in db.execute("select json from rosters")]
    except sqlite3.Error:
        pass
    return _words("\n".join(parts))


_DICT: set[str] | None = None


def _common(word: str) -> bool:
    """A plain English word (lowercase entry in the system word list), not a name."""
    global _DICT
    if _DICT is None:
        try:
            _DICT = {w for w in Path("/usr/share/dict/words").read_text().split() if w.islower()}
        except OSError:
            _DICT = set()
    return word.lower() in _DICT or word.lower().rstrip("s") in _DICT


def names(term: str) -> list[str]:
    """The proper names in a key string: capitalized words that don't start a sentence, aren't a short acronym
    (ACL, QB) and aren't plain English words."""
    out = []
    for m in _NAME.finditer(term):
        tok, before = m.group(0), term[:m.start()].rstrip()
        if not before or before[-1] in ".:;!?(\"" or (tok.isupper() and len(tok) <= 4) or _common(tok.strip("'.")) \
                or tok.lower() == "picky":
            continue
        out.append(tok)
    return out


def web_only(item: dict, words: set[str]) -> str | None:
    """Why the item needs a fact only a web search had, or None."""
    key = item.get("key") or {}
    if not any(str(s).startswith("http") for s in key.get("sources") or []):
        return None
    missing = []
    for term in key.get("must_include") or []:
        for tok in names(str(term)):
            parts = [p for p in re.split(r"['.\-&]", tok.lower()) if p and len(p) >= 3]
            if parts and not all(p in words for p in parts) and tok not in missing:
                missing.append(tok)
    return f"key needs web-only facts Picky doesn't have: {', '.join(missing[:5])}" if missing else None


def pregame(item: dict, market: dict) -> str | None:
    """Why the item is stale (a game kicked off or has no state), or None."""
    for g in item.get("games") or []:
        st = (market.get(str(g)) or {}).get("state")
        if st != "pre":
            return f"game {g} {'already kicked off (' + st + ')' if st else 'has no ESPN state'}"
    return None


def split(items: list[dict], market: dict, words: set[str]) -> tuple[list[str], dict[str, str]]:
    """(valid ids, {skipped id: why})."""
    valid, skipped = [], {}
    for it in items:
        why = pregame(it, market) or web_only(it, words)
        if why:
            skipped[it["id"]] = why
        else:
            valid.append(it)
    if not any(it.get("games") for it in valid):  # no live game item left: the week is over
        for it in valid:
            skipped[it["id"]] = "no game in this question week is still before kickoff"
        valid = []
    return [it["id"] for it in valid], skipped


def report(items: list[dict], market: dict, words: set[str], week) -> dict:
    valid, skipped = split(items, market, words)
    ok = len(valid) >= MIN_VALID
    stale = sum("kicked off" in w or "still before kickoff" in w for w in skipped.values())
    web = sum(w.startswith("key needs web-only") for w in skipped.values())
    return {"week": week, "n": len(items), "valid": valid, "skipped": skipped, "ok": ok, "stale": stale, "web_only": web,
            "why": "" if ok else f"only {len(valid)} of {len(items)} week-{week} questions are still valid "
                                 f"({stale} about games already started, {web} need web-only facts)"}
