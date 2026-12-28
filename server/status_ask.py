"""
"Has Clam submitted yet?": a question about somebody else's submission status, answered in code before the week's
picks show (group_chat.answer; test_status_ask.py). chat.submission_claim_check stays the backstop on every reply.
"""
from __future__ import annotations

import hashlib
import re

# Another member's submission status never goes out before the picks do (Charlie 2026-12-01), but left to the model
# "has Clam submitted yet?" kept getting "No, he hasn't locked his picks yet" (6 of the 11 nights to 12-27). So the ask
# itself is answered in code. {who} = a member's name, or a group word; the verb has to END the thought ("yet", "his
# picks", "?"), so "did Clam pick Utah" and "who picked the most dogs" stay with the lanes that know results.
_SUB_VERB = (r"(?:submitted|submit|picked|pick|locked(?:\s+in)?|(?:made|make|entered|enter|saved|turned\s+in|put\s+in|"
             r"locked\s+in)\s+(?:his|her|their|any|the)\s+(?:\w+\s+)?picks?|(?:turned|got|put)\s+(?:it|them|(?:his|her|their)\s+"
             r"picks?)\s+in)")
_SUB_END = (r"(?:\s+(?:(?:his|her|their|any)\s+)?(?:\w+\s+)?picks?)?(?=\s*(?:[?.!,;]|$)|\s+(?:yet|already|or|this\s+week|"
            r"for\s+(?:the|this)\s+(?:\w+\s+)?(?:week|round))\b)")
_SUB_GROUP = r"(?:any(?:one|body)|every(?:one|body)|no(?:body|\s+one))(?:\s+else)?(?:\s+in\s+the\s+(?:league|group|pool))?"
_SUB_OLD = re.compile(r"\b(last|season|ever|always|usually)\b", re.I)
_SUB_ANY = re.compile(
    rf"\bwho(?:'s|\s+all)?(?:\s+(?:still|else|has|have|hasn'?t|haven'?t|didn'?t|not|already))+\s+{_SUB_VERB}{_SUB_END}"
    r"|\bsubmission\s+status\b|\b(?:list|names?)\s+of\s+(?:who'?s|who\s+is|everyone)\s+(?:still\s+)?missing\b", re.I)

GUESS_DODGE = "I don't guess other people's cards. Everybody's picks show when they lock at kickoff."
DODGES = [
    "I don't give out who's in and who isn't. Ask me about your own card and I'll talk all day.",
    "Not telling. Who's in and who isn't stays with me. Worry about your own card.",
    "I'm no snitch. Everybody's picks show when they lock at kickoff.",
    "That's not mine to share. You'd want the same if somebody asked about you.",
]


def asks(q: str, members: list[str] | set[str]) -> bool:
    """'has Clam submitted yet?', 'did Rettino pick already', 'who still hasn't made their picks': whether somebody
    else (`members`: team names and nicknames, never the asker's own) is in yet."""
    q = (q or "").replace("\u2019", "'")
    if _SUB_OLD.search(q):
        return False
    if _SUB_ANY.search(q):
        return True
    who = "|".join([re.escape(m) for m in sorted(members, key=len, reverse=True) if m] + [_SUB_GROUP])
    return bool(re.search(rf"(?<!what )(?<!which )(?<!who )\b(?:has|have|hasn'?t|haven'?t|did|didn'?t|is|isn'?t)\s+(?:{who})\s+"
                          rf"(?:(?:even|already|not|still)\s+)?{_SUB_VERB}{_SUB_END}", q, re.I))


def asks_guess(q: str, members: list[str] | set[str]) -> bool:
    """'if you had to guess Rettino's picks from what he submitted ...': a side door to the same hidden picks."""
    who = "|".join(re.escape(m) for m in sorted(members, key=len, reverse=True) if m)
    q = (q or "").replace("\u2019", "'")
    return bool(who) and not _SUB_OLD.search(q) and bool(re.search(rf"\bguess\s+(?:at\s+)?(?:{who})'s?\s+(?:\w+\s+)?picks?\b", q, re.I))


def dodge(key: str = "") -> str:
    return DODGES[int(hashlib.sha1(key.encode()).hexdigest(), 16) % len(DODGES)]
