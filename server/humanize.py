"""
The last pass on everything Picky sends: a small, deterministic scrub of high-confidence AI-writing tells, so a
reply or post reads like a guy texting, not an assistant. Runs at the sidecar's send points (group_chat.py /group,
/web, /outbox). No model call.

Ideas from blader/humanizer (MIT License, Copyright (c) 2025 Siqi Chen, https://github.com/blader/humanizer):
its pattern catalog (#8 dashes as the universal connector, #12 overused AI words, #22 chatbot residue, #2 summary
closers) plus our own stop-slop list. Only the tells Picky showed in his real replies and replay outputs
(2026-12-04 count: filler "honestly"/"basically", stray em dashes, a few closers) or that are pure assistant
residue. Style that needs judgment ("it's not X, it's Y", rule of three) is left to the prompt.

Conservative by rule: URLs, `code` and quoted text are never touched; no digit, sign, team name or line changes
(an em dash between two numbers becomes a hyphen, that's all); a Chinese reply goes out as is; an opener or a
closer is only dropped when something else is left. Every change is logged (logger picky.humanize).

Off switch: PICKY_HUMANIZE=0 in the sidecar's environment (default on).
"""
import logging
import os
import re

import bowl_trivia
import hangover
import line_rail
import rawcall

log = logging.getLogger("picky.humanize")


def enabled() -> bool:
    return os.environ.get("PICKY_HUMANIZE", "1").strip().lower() not in ("0", "off", "false", "no")


_CJK = re.compile(r"[　-〿㐀-鿿＀-￯]")
_PROTECT = re.compile(r"```[\s\S]*?```|`[^`\n]*`|https?://\S+|www\.\S+|\"[^\"\n]*\"|“[^”\n]*”")
_START = r"(?:^|(?<=[.!?]\s)|(?<=[.!?]\x00\s))"  # start of the text, a line, or a sentence

# --- dashes (humanizer #8): an em dash anywhere, an en dash or double hyphen used as a spaced dash
_NUM_DASH = re.compile(r"(?<=\d)[ \t]*—[ \t]*(?=\d)")
_DASH = re.compile(r"[ \t]*(?:—|(?<=\s)–(?=\s)|(?<=\s)--(?=\s))[ \t]*")


def _dash(m: re.Match) -> str:
    s, i, j = m.string, m.start(), m.end()
    before, after = s[:i], s[j:]
    if not before.strip() or before.endswith("\n") or not after.strip() or after.startswith("\n"):
        return ""  # leads or ends a line
    if before.rstrip()[-1] in ".!?,;:(":
        return " "
    return ", "


# --- chatbot residue (humanizer #22): a sycophantic opener, a sign-off closer
_OPENER = re.compile(r"^\s*(?:(?:what an?|that'?s an?)\s+)?(?:great|good|excellent|fantastic|awesome|interesting)\s+"
                     r"question[!.,]*\s+|^\s*certainly[!,]+\s+|^\s*(?:i'?d be\s+)?happy to help[!.,]*\s+", re.I)
_CLOSER = re.compile(r"(?:(?<=[.!?])\s+|\n\s*)(?:let me know\b|(?:i\s+)?hope (?:this|that) helps\b|feel free to\b|"
                     r"if you (?:have|need) any (?:other |more )?(?:questions|help)\b|happy to help\b)"
                     r"[^.!?\n]*[.!?]*\s*$", re.I)

# --- summary lead-ins (humanizer #2) and filler (stop-slop adverbs; Picky's top two tells)
_LEADIN = re.compile(_START + r"(?:in summary|in conclusion|overall|ultimately|all in all|to sum up|in short),\s+(\w)",
                     re.I | re.M)
_FILLER_START = re.compile(_START + r"(?:honestly|basically|frankly|to be honest|truth be told|"
                           r"if i'?m being honest)(?:\?|[,:]|\b)\s+(\w)", re.I | re.M)
_FILLER_W = r"(?:honestly|basically|frankly|to be honest)"
_FILLER_MID = [
    (re.compile(r"(?<=\w)\s*,\s*" + _FILLER_W + r"\s*,\s*", re.I), ", "),  # ", honestly, "
    (re.compile(r"\b(but|and|so|yet)\s+" + _FILLER_W + r"\s*,\s*", re.I), r"\1 "),  # "but honestly, you"
    (re.compile(r"\s*,?\s+" + _FILLER_W + r"(?=[.!?,;:])", re.I), ""),  # "a lock honestly."
    (re.compile(r"(?<=[\w,] )" + _FILLER_W + r"\s+(?=\w)", re.I), ""),  # "is basically a"
]

# --- overused AI words (humanizer #12): only the ones with a plain swap that keeps the grammar
_VOCAB = [
    (r"\bdelv(?:e|es)\s+into\b", "dig into"), (r"\bdelved\s+into\b", "dug into"), (r"\bdelving\s+into\b", "digging into"),
    (r"\b(?:a\s+)?testament\s+to\b", "proof of"),
    (r"\bpivotal\b", "big"), (r"\bcrucial\b", "big"),
    (r"\bshowcases\b", "shows"), (r"\bshowcased\b", "showed"), (r"\bshowcasing\b", "showing"), (r"\bshowcase\b", "show"),
    (r"\bunderscores\b", "shows"), (r"\ba\s+tapestry\s+of\b", "a mix of"),
]
_VOCAB = [(re.compile(p, re.I), r) for p, r in _VOCAB]
_CONNECT = re.compile(_START + r"(?:additionally|furthermore|moreover),", re.I | re.M)
_NOTE = re.compile(_START + r"it(?:'s| is) (?:worth noting|important to note) that\s+(\w)", re.I | re.M)


# --- his data sources by their internal names ("I don't have them in FACTS", "anything in the fact pack", 12-20/12-27)
_SOURCE = [
    (re.compile(r"\b([Ii]n|[Ff]rom|[Pp]er|[Oo]utside) (?:the |my |your )?(?:LEAGUE )?(?:FACTS|DATA)\b"), r"\1 my notes"),
    (re.compile(r"\b(?:the|my|your) fact (?:pack|sheet)\b"), "my notes"),
]


def _cap(m: re.Match) -> str:
    """The word after a dropped lead-in, capitalized only if the lead-in was (a lowercase texter stays lowercase)."""
    return m.group(1).upper() if m.group(0)[:1].isupper() else m.group(1)


def _case(rep: str):
    return lambda m: rep[0].upper() + rep[1:] if m.group(0)[:1].isupper() else rep


def _scrub(t: str, hits: list) -> str:
    def step(name, new):
        nonlocal t
        if new != t:
            hits.append(name)
            t = new

    step("em_dash", _DASH.sub(_dash, _NUM_DASH.sub("-", t)))
    o = _OPENER.sub("", t, count=1)
    if o != t and re.search(r"\w", o):
        step("opener", o[:1].upper() + o[1:] if t.lstrip()[:1].isupper() else o)
    for _ in range(2):  # "Hope this helps! Let me know..."
        c = _CLOSER.sub("", t)
        if re.search(r"\w", c):
            step("closer", c)
    step("summary", _LEADIN.sub(_cap, t))
    f = _FILLER_START.sub(_cap, t)
    for rx, rep in _FILLER_MID:
        f = rx.sub(rep, f)
    step("filler", f)
    d = t
    for rx, rep in _SOURCE:
        d = rx.sub(rep, d)
    step("source", d)
    v = _NOTE.sub(_cap, _CONNECT.sub(lambda m: "Also,", t))
    for rx, rep in _VOCAB:
        v = rx.sub(_case(rep), v)
    step("ai_vocab", v)
    return t


def humanize(text, where: str = ""):
    """Picky's outgoing text minus the high-confidence AI tells (see the module doc). Non-text passes through.
    Raw tool-call markup is cut first, even with PICKY_HUMANIZE=0 (rawcall.py): it's never sent."""
    if rawcall.has_raw(text):
        clean = rawcall.scrub(text)
        log.warning("raw tool-call markup at send [%s]: %r -> %r", where or "-", text[:200], clean[:200])
        text = clean
    if not isinstance(text, str) or not text.strip() or not enabled() or _CJK.search(text):
        return text
    kept: list[str] = []

    def mask(m: re.Match) -> str:
        kept.append(m.group(0))
        return f"\x00{len(kept) - 1}\x00"

    hits: list[str] = []
    out = _scrub(_PROTECT.sub(mask, text), hits)
    out = re.sub(r"\x00(\d+)\x00", lambda m: kept[int(m.group(1))], out)
    if out != text:
        log.info("humanize[%s] %s: %r -> %r", where or "-", ",".join(hits), text[:200], out[:200])
    return out


# a member reply that was ONLY tool-call markup (12-08 MiniCPM5): a short honest line, never silence, never the markup
RAW_FALLBACK = "My brain glitched on that one. Ask me again."


def reply(text, where: str = "", q: str = ""):
    """humanize() for a member reply (group / DM / web / beef send points): markup that scrubs to nothing gets the
    safe fallback line instead of no reply; then every pool-line claim is checked against the real lines
    (line_rail, 12-08; `q` = the member's text, whose own lines may be quoted back); then any bowl-history sentence
    that isn't on the bowl trivia card is dropped (bowl_trivia.rail, 12-09); last, on New Year's Day only, Picky's
    hangover (hangover.flavor: an opener/closer from a fixed bank, the checked reply itself untouched)."""
    out = humanize(text, where)
    if out == "" and rawcall.has_raw(text):
        log.warning("raw tool-call markup only [%s] -> safe fallback line", where or "-")
        return RAW_FALLBACK
    out = bowl_trivia.rail(line_rail.fix(out, where=where, q=q), q=q, where=where)
    return hangover.flavor(out, where)  # New Year's Day only: a groggy opener/closer around the checked reply


def texts(items, where: str = ""):
    """humanize() over a list of texts (an outbox post); anything else passes through."""
    if not isinstance(items, list):
        return items
    out = [y for y in (humanize(x, where) for x in items) if y != ""]
    return hangover.texts(out, where)  # New Year's Day only (skips the hungover morning post itself)
