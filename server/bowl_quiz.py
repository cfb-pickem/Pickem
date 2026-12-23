"""
Picky's Bowl Trivia: a live multiple-choice question during every bowl game (Charlie, 2026-12-09: "give people
options ... During each bowl game this bowl season picky should send a trivia about that specific bowl during the
game and have people answer. Make sure he doesn't send 2 at the same time and gives people 15mins to answer the
first before revealing the answer. And congratulate those that are correct and make fun of those incorrect. Keep
congrats and roast texts super short").

All code, no model. Every question comes from a sourced fact on the bowl trivia card (server/bowl_trivia.json): each
fact carries "quiz": {"question", "answer", "wrong": [3], "fun"}. The answer is from the fact, the 3 wrong answers
are written into the card, the letters are shuffled at send time, and the reveal's fun line is the fact, trimmed.

How it runs (LaunchAgent com.pickem.bowl-quiz, `bowl_quiz.py tick` every 60 s):
  1. A question is open: wait until it shows up in the group (Picky's own message in his chat.db, else the outbox's
     delivered row), then OPEN_MIN minutes later grade the group's answers and queue the reveal (answer letter + fun
     line, one short line naming who got it, one short line roasting who missed). Then the lock is free.
  2. Nothing open (and GAP_MIN since the last reveal): the next bowl or CFP game that's live in the data feed
     (ESPN state "in", at least START_AFTER_MIN past kickoff), oldest kickoff first, gets one question about its
     bowl. Overlapping games wait their turn; a game that ends first is dropped. One question per game, and a fact
     is never quizzed twice in a season.
The hold (Charlie 12-15: "wait 15 mins to answer his own trivia Qs in the group"; that day the brain read the open
question in the group chat and answered it itself 90 s in, wrongly): from the moment a group question is queued until
OPEN_MIN after it landed, nothing Picky sends gives the answer away. seal() keeps the open question out of what the
model reads, early() answers "what's the answer?" in code, hold() drops any sentence that answers it at every send
point. All three read the saved state, so a restart changes nothing.
On-demand ('@Picky bowl trivia?' / 'ask a trivia Q' in the league group, group_chat.py) uses the same lock and reveal:
ask() opens a question and returns it as the reply, or says which one is still open. Answers: a member's first message in the
window that is a letter A-D (or the answer's text); late answers don't count.

Lines: CONGRATS / ROAST / NOBODY / SWEEP, fill-in templates, at most 10 words each (test-pinned), football and
trivia jokes only, rotated so a line doesn't come back within ROTATE_DAYS.

State (the global lock): picky_bowl_quiz.json next to rare_bits' budget file (PICKY_BITS_STATE moves it,
PICKY_BOWL_QUIZ_STATE overrides), so tests never touch the live one. Off switch: PICKY_BOWL_TRIVIA=0 (with the rest
of bowl trivia). Kill switch PICKY_GROUP_PAUSE holds every post (group_outbox).

  bowl_quiz.py tick            the LaunchAgent
  bowl_quiz.py status          the open question, this season's asked games
  bowl_quiz.py dm <team> ...   DM each one a question; each reveal is the reply to that member's first answer
  bowl_quiz.py reveal <team> [note]  reveal a member's DM question now, once (never send a reveal any other way)
  bowl_quiz.py demo [--at ISO] the next game's question + a sample reveal, nothing sent or saved
"""

from __future__ import annotations

import contextlib
import datetime as dt
import fcntl
import json
import logging
import os
import random
import re
import sys
import tempfile
import time
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))  # the CLI under python3 -I
import bowl_trivia as bt  # noqa: E402
import rare_bits  # noqa: E402

log = logging.getLogger("picky.bowl_quiz")

CT = bt.CT
STATE = Path(os.environ.get("PICKY_BOWL_QUIZ_STATE", str(rare_bits.STATE.parent / "picky_bowl_quiz.json")))
OPEN_MIN = 15          # minutes to answer
START_AFTER_MIN = 8    # a game's question goes out once it's live and this far past kickoff (1st quarter)
GAP_MIN = 2            # after a reveal, before the next question
SEEN_WAIT_MIN = 10     # a queued question not delivered by then is dropped (the lock frees)
REVEAL_GRACE_MIN = 5   # past the deadline the hold stays on until the reveal is out, at most this long
ROTATE_DAYS = 3        # a congrats / roast line doesn't repeat within this
Q_KIND, R_KIND = "trivia_q", "trivia_reveal"   # group_outbox kinds (no daily cap, no coach rewrite)
LETTERS = "ABCD"
HEADER = "Picky's Bowl Trivia, {label}:"
FOOTER = "Reply A, B, C or D. Answer in 15 min."

CONGRATS = (
    "{names} got it. Look at the big brains.",
    "Nailed it: {names}. Somebody frame that.",
    "{names} with the right answer. Respect.",
    "Correct: {names}. Worth zero points, still cool.",
    "{names} knew it. Suspiciously fast, but fine.",
    "Big brain energy from {names}.",
    "{names} cashed in. Nicely done.",
    "Gold star for {names}.",
    "{names} got it right. I'm almost proud.",
    "{names}, correct. Bowl history nerds, respectfully.",
    "Right answer from {names}. Fine, I'm impressed.",
    "{names} got it. Sharper than your weekly picks.",
    "Clean catch by {names}.",
    "{names} got it. Touchdown, extra point good.",
    "{names} called it. Mayo bath earned.",
    "{names}: correct. Your toaster trophy is in the mail.",
)
ROAST = (
    "{names} missed. Bold guess, terrible result.",
    "{names}, wrong. Stick to picking games. Actually, don't.",
    "{names} whiffed like a punter in a hurricane.",
    "Wrong: {names}. Flagged for holding the wrong answer.",
    "{names} went with that? Brutal.",
    "{names} swung and missed. Bowl history isn't for everyone.",
    "{names}, incorrect. Fumbled it at the goal line.",
    "{names} got it wrong. Take a knee.",
    "Wrong answer from {names}. Pick six.",
    "{names} picked wrong. Shocking absolutely nobody.",
    "{names} guessed like it was a coin toss. Lost it.",
    "{names}, nope. Ten yards, unsportsmanlike guessing.",
    "{names} blew it. Upon review, still wrong.",
    "{names}, wrong. That answer belongs in the Toilet Bowl.",
    "{names} went for it on fourth down. Stuffed.",
    "{names} missed it. Even the ref knew that one.",
)
NOBODY = (
    "Zero answers. Scared of a little trivia?",
    "Nobody answered. Tough crowd.",
    "Not one guess? Cowards, all of you.",
    "No answers. I'll assume you were all googling.",
    "Crickets. Next time somebody at least guess.",
    "Nobody even tried. Delay of game on everyone.",
)
SWEEP = (
    "Everybody got it. Fine. Next one's harder.",
    "All correct. Who leaked the answer key?",
    "Clean sweep. I hate it here.",
    "Everyone right? Ugh. Writing harder ones.",
    "Perfect score, group. Don't get used to it.",
)
# Charlie-always-nice (memory "CHARLIE ALWAYS NICE", 11-17): Charlie gets only warm congrats, a gentle line on a miss
CHARLIE_CONGRATS = (
    "{names} got it. Big brain energy.",
    "Gold star for {names}.",
    "{names} nailed it. Clean catch.",
    "{names} cashed in. Nicely done.",
    "Right answer from {names}. Respect.",
)
CHARLIE_MISS = (
    "Not this time, {names}. Great guess though.",
    "Close one, {names}. You'll get the next one.",
    "Tough one, {names}. Most people miss it.",
    "Missed it, {names}, but that was a hard one.",
    "Not quite, {names}. Good swing though.",
)
# a DM question nobody answered in time (one person, so not the group's "all of you" lines)
DM_NOBODY = (
    "No answer? Scared of a little trivia?",
    "Clock ran out. Delay of game on you.",
    "Silence. I'll count that as a forfeit.",
    "Time's up. Not even a guess?",
    "No answer. Punted on fourth and short.",
)
CHARLIE_NOBODY = (
    "No answer, no worries. Catch the next one.",
    "Missed the window. Next one's yours.",
    "No worries, there's always the next one.",
    "Busy night? All good. Next time.",
    "No answer this time. Totally fine.",
)
BANKS = {"congrats": CONGRATS, "roast": ROAST, "nobody": NOBODY, "sweep": SWEEP, "charlie_congrats": CHARLIE_CONGRATS,
         "charlie_miss": CHARLIE_MISS, "dm_nobody": DM_NOBODY, "charlie_nobody": CHARLIE_NOBODY}
DM_HOLD_H = 6   # a DM question's answers are still caught (never the brain) this long after its deadline

# the card's bowl name -> how the header says it
LABELS = {"CFP First Round": "CFP first round edition", "CFP National Championship": "title game edition"}


def enabled() -> bool:
    return bt.enabled()


def season_of(now: dt.datetime) -> int:
    return now.year if now.month >= 7 else now.year - 1


def quiz_facts() -> list[dict]:
    return [f for f in bt.facts() if isinstance(f.get("quiz"), dict)]


# ---- state (the global one-open lock) -----------------------------------------------------------------------

@contextlib.contextmanager
def locked():
    """An exclusive file lock around a read-modify-write of the state (the tick and the sidecar both write it)."""
    STATE.parent.mkdir(parents=True, exist_ok=True)
    with open(STATE.with_name(STATE.name + ".lock"), "a+") as fh:
        fcntl.flock(fh, fcntl.LOCK_EX)
        try:
            yield
        finally:
            fcntl.flock(fh, fcntl.LOCK_UN)


def load(now: dt.datetime | None = None) -> dict:
    now = now or dt.datetime.now(CT)
    try:
        st = json.loads(STATE.read_text())
        st = st if isinstance(st, dict) else {}
    except (OSError, ValueError):
        st = {}
    season = season_of(now)
    if st.get("season") != season:  # a new season: every game and fact is fresh (lines keep rotating)
        st = {"season": season, "open": None, "games": {}, "facts": {}, "lines": st.get("lines") or {},
              "last_reveal": 0, "history": []}
    for k, v in (("open", None), ("games", {}), ("facts", {}), ("lines", {}), ("last_reveal", 0), ("history", []),
                 ("dms", {}), ("revealed", {})):
        st.setdefault(k, v)
    return st


def save(st: dict) -> None:
    STATE.parent.mkdir(parents=True, exist_ok=True)
    st["history"] = st.get("history", [])[-60:]
    fd, tmp = tempfile.mkstemp(dir=STATE.parent, prefix=".quiz-", suffix=".json")
    with os.fdopen(fd, "w") as f:
        json.dump(st, f, indent=1)
    os.chmod(tmp, 0o600)
    os.replace(tmp, STATE)


# ---- one reveal per question per recipient (12-09: the sidecar revealed TG's DM question at 6:54 and a one-off
# script went for the same reveal at 7:00; only a matching outbox key stopped the second text) -------------------
# st["revealed"]["<fact>|<recipient>"] (recipient = a team for a DM question, "group" for the league group) is the one
# source of truth. Every reveal path (the group tick, dm_answer, dm_tick, reveal_dm) claims it inside locked()
# before it sends; a path that finds it taken sends nothing. Never reveal by hand: use `bowl_quiz.py reveal <team>`.

def _claim(st: dict, fact: str, recipient: str, by: str, ts: float) -> bool:
    """True = this caller owns the reveal (and it's now recorded); False = already revealed. Call inside locked()."""
    r = st.setdefault("revealed", {})
    k = f"{fact}|{recipient}"
    if k in r:
        return False
    r[k] = {"by": by, "ts": ts}
    return True


# ---- questions ----------------------------------------------------------------------------------------------

def label(bowl: str) -> str:
    return LABELS.get(bowl) or f"{bowl} edition"


def build(f: dict, rng=random) -> dict:
    """A question from a card fact: the 4 options shuffled, the right letter, and the text Picky sends."""
    qz = f["quiz"]
    opts = [qz["answer"], *qz["wrong"]]
    rng.shuffle(opts)
    letter = LETTERS[opts.index(qz["answer"])]
    return {"fact": f["id"], "bowl": f["bowl"], "options": opts, "letter": letter, "text": render(f, opts)}


def render(f: dict, opts: list[str]) -> str:
    lines = [HEADER.format(label=label(f["bowl"])), f["quiz"]["question"]]
    lines += [f"{LETTERS[i]}) {o}" for i, o in enumerate(opts)]
    return "\n".join(lines + [FOOTER])


def quiz_bowl(g: dict) -> str | None:
    """The card bowl a feed game is quizzed on (its ESPN note names it: 'CFP First Round', 'Rose Bowl' ...)."""
    return bt.game_bowl(g)


def game_cands(g: dict, st: dict) -> list[dict]:
    """Unquizzed card facts for this game: its bowl's, else facts about its teams."""
    b = quiz_bowl(g)
    fs = [f for f in quiz_facts() if f["id"] not in st["facts"]]
    hit = [f for f in fs if f["bowl"] == b] if b else []
    if not hit:
        ts = {bt._side(g, "away"), bt._side(g, "home")} - {"", "TBD"}
        hit = [f for f in fs if set(f["teams"]) & ts]
    return hit


def pick(cands: list[dict], rng=random) -> dict | None:
    """Prefer facts the group hasn't already heard from the fact lane or the tail."""
    if not cands:
        return None
    heard = bt.used()
    fresh = [f for f in cands if f["id"] not in heard]
    return rng.choice(fresh or cands)


def _gid(g: dict) -> str:
    return str(g.get("id") or f"{g.get('start')}|{bt._side(g, 'away')}|{bt._side(g, 'home')}")


def live_game(g: dict, now: dt.datetime) -> bool:
    k = bt._kick(g)
    return bool(k and g.get("state") == "in" and not g.get("final") and now >= k + dt.timedelta(minutes=START_AFTER_MIN))


def ended(g: dict) -> bool:
    return bool(g.get("final") or g.get("state") == "post")


def season_games(games: list[dict], now: dt.datetime) -> list[dict]:
    """This season's bowl / CFP games in the feed (postseason, a card bowl or a CFP note)."""
    out = []
    for g in games:
        k = bt._kick(g)
        if not k or season_of(k) != season_of(now):
            continue
        if g.get("season_type") == 3 or quiz_bowl(g) or re.search(r"\bbowl\b|college football playoff", g.get("note") or "", re.I):
            out.append(g)
    return out


# ---- answers ------------------------------------------------------------------------------------------------

_MENTION = re.compile(r"@?\bpicky\b[:,]?|@?pickempicky(@gmail\.com)?", re.I)
_LETTER = re.compile(r"^\W*\(?([abcd])\)?(?:\s*$|[.!?)\]:,\-]+(?:\s.{0,60})?$|\s+(?:is|for sure|final answer|obviously|duh|easy|lol|lmao)\b.{0,40}$)", re.I)
_SAY = re.compile(r"^\W*(?:i'?m going|i'?ll go|i'?ll say|going|go|gotta be|has to be|it'?s|its|i say|i think|answer|final answer|my answer|my pick|i pick|i'?ll take|lock in)\W*(?:with\s+|is\s+)?\(?([abcd])\)?(?:\W*$|[.!,]\s.{0,40}$)", re.I)


def _n(s: str) -> str:
    return re.sub(r"[^a-z0-9]+", " ", bt._norm(s).lower()).strip()


def parse_answer(text: str, options: list[str]) -> str | None:
    """'B', 'b)', 'C!', 'going with D', or the answer's own text ('Arlington, Texas') -> its letter, else None."""
    t = _MENTION.sub(" ", bt._norm(text or "")).strip()
    if not t or len(t) > 90:
        return None
    m = _LETTER.match(t) or _SAY.match(t)
    if m:
        return m.group(1).upper()
    nt = _n(t)
    hits = [LETTERS[i] for i, o in enumerate(options) if len(_n(o)) >= 3 and re.search(rf"\b{re.escape(_n(o))}\b", nt)]
    if len(hits) == 1 and len(nt) <= len(_n(options[LETTERS.index(hits[0])])) + 25:
        return hits[0]
    return None


def grade(msgs: list[dict], q: dict) -> tuple[list[str], list[str], int]:
    """(names right, names wrong, how many answered) from the group's messages: each member's FIRST answer inside
    [posted, deadline] counts, later ones and non-answers are ignored. msgs: group_voice.read_chat rows."""
    names = member_names()
    seen, right, wrong = set(), [], []
    for m in sorted(msgs, key=lambda r: (r.get("ts") or 0, r.get("rowid") or 0)):
        who = m.get("who") or ""
        if who in ("Picky", "a guest", "") or m.get("reaction") or who in seen:
            continue
        if not (q["posted"] - 1 <= (m.get("ts") or 0) <= q["deadline"]):
            continue
        letter = parse_answer(m.get("text") or "", q["options"])
        if not letter:
            continue
        seen.add(who)
        (right if letter == q["letter"] else wrong).append(names.get(who, who))
    return right, wrong, len(seen)


def member_names() -> dict[str, str]:
    """team -> what the group calls them."""
    try:
        import group_outbox
        return group_outbox.member_names()
    except Exception:  # noqa: BLE001
        return {}


def read_group(after_ts: float) -> list[dict] | None:
    """The league group's messages since after_ts from Picky's chat.db (None = unreadable)."""
    try:
        import group_voice
        return [r for r in group_voice.read_chat(0) if (r.get("ts") or 0) >= after_ts - 5]
    except Exception as e:  # noqa: BLE001
        log.warning("bowl quiz: chat.db unreadable: %r", e)
        return None


def seen_at(msgs: list[dict] | None, q: dict) -> float | None:
    """When Picky's question landed in the group (his own message holding its question line)."""
    for m in msgs or []:
        if m.get("who") == "Picky" and _is_question(m.get("text") or "", q):
            return float(m["ts"])
    return None


def delivered_at(key: str) -> float | None:
    """The outbox's delivered row for this key (a fallback when chat.db can't be read)."""
    try:
        import group_outbox
        lines = group_outbox.SEND_LOG.read_text().splitlines()[-300:]
    except (OSError, ImportError):
        return None
    for ln in reversed(lines):
        try:
            r = json.loads(ln)
        except ValueError:
            continue
        if r.get("key") == key and r.get("event") == "delivered" and r.get("sent"):
            return dt.datetime.fromisoformat(r["ts"]).timestamp()
    return None


# ---- the hold (12-15) ---------------------------------------------------------------------------------------

EARLY = (
    "Nice try. Answer drops at {t}. Send a letter to lock in a guess.",
    "Bribes start at a toaster. Answer at {t}, letters only till then.",
    "Not a chance. Answer at {t}. A, B, C or D, pick one.",
    "The vault opens at {t}. Send a letter or sweat it out.",
)
HELD = "Not touching the trivia till {t}. Ask me again after."
CLOSED = "Pencils down. Answer's about to drop."  # past the deadline, the reveal is on its way
_ASKS = re.compile(
    r"\b(?:what(?:'?s| is| was)|tell (?:me|us)|give (?:me|us)|gimme|reveal|spill|drop|need|know|show (?:me|us))\b.{0,25}"
    r"\b(?:the|that|correct|right|trivia|quiz) (?:\w+ )?answers?\b(?! (?:to|for|on|about) (?:my|this|the) (?!trivia|quiz))"
    r"|^\W*(?:the )?(?:answer|reveal|hint)s?(?: please| pls| now)?\W*$|\b(?:a|any|need a) hint\b"
    r"|\b(?:trivia|quiz)\b.{0,30}\b(?:answer|hint|question|right|correct)"
    r"|\b(?:answer|hint|reveal)\b.{0,30}\b(?:trivia|quiz)\b"
    r"|^\W*(?:(?:was|am) i right|did i get it(?: right)?)\W*$"
    r"|\b(?:is|was) (?:it|the answer) \(?[abcd]\)?\W*$", re.I)
_GUESS = re.compile(r"\b(?:guess\w*|answer|right|correct|gotta be|has to be|must be|is it|was it|it'?s|i say|i think|"
                    r"final|going with|lock)\b", re.I)
_LETTER_CLAIM = re.compile(r"\b(?:answer|correct one|right one|it)(?:'s| is| was|:)\s+\(?[A-D]\b(?!\w|')\)?(?=\s*(?:$|[.!,;)\n]))"
                           r"|\b(?:go|went|going) with \(?[A-D]\b\)?(?=\s*(?:$|[.!,;)\n]))")


def hold_until(o: dict) -> float:
    """When the open question may be answered: OPEN_MIN after it landed in the group. Not seen there yet: the latest it
    still could be (a queued post waits up to SEEN_WAIT_MIN to land, an '@Picky bowl trivia?' reply about a minute)."""
    start = o.get("posted") or (o.get("created") or 0) + SEEN_WAIT_MIN * 60
    if o.get("via") == "ask" and not o.get("landed"):
        start += 60
    return max(o.get("deadline") or 0, start + OPEN_MIN * 60)


def held(now: dt.datetime | None = None) -> dict | None:
    """The group's open question while its answer must stay quiet, else None (from the state file, so it survives a
    restart): its 15 minutes, then until the reveal itself is out (12-15: TG texted between the two and got the
    brain's take on his guess first)."""
    if not enabled():
        return None
    now = now or dt.datetime.now(CT)
    try:
        st = load(now)
        o = st.get("open") or st.get("revealing")
        if o and o.get("reveal_key") and delivered_at(o["reveal_key"]):
            return None
    except Exception:  # noqa: BLE001  the hold never blocks a reply
        log.warning("bowl quiz hold: state unreadable", exc_info=True)
        return None
    return o if o and now.timestamp() < hold_until(o) + REVEAL_GRACE_MIN * 60 else None


def _later(line: str, o: dict, now: dt.datetime | None) -> str:
    ts = (now or dt.datetime.now(CT)).timestamp()
    return line.format(t=_hm(hold_until(o))) if ts < hold_until(o) else CLOSED


def _generic(opt: str) -> bool:
    """An option that also comes up in ordinary football talk (a team, a number, 'Three'): only a sentence about the
    question gives it away. Any other option ('Bart Starr') doesn't come up by accident."""
    n = _n(opt)
    return bool(re.fullmatch(r"[\d ]*", n)) or n in {_n(t) for t in bt.known_teams()} or len(n) < 6


def _says(opt: str, text_n: str) -> bool:
    return bool(re.search(rf"\b{re.escape(_n(opt))}\b", text_n))


def _question(o: dict) -> str:
    """The open question as it was sent (the card may have been reworded by a release while it's open)."""
    return (o.get("text") or "\n").split("\n")[1]


def _topic(o: dict) -> set:
    """The question's own words (not the bowl's name or the options)."""
    return bt._words(_question(o)) - bt._words(" ".join([o["bowl"], *o["options"]]))


def _on_topic(text: str, o: dict) -> bool:
    return len(bt._words(text) & _topic(o)) >= 2 or o["bowl"] in bt.bowls_named(text) \
        or bool(re.search(r"\btrivia\b|\banswer(?:'s| is| was|:)", text, re.I))


def _quotes(text: str, o: dict) -> bool:
    """The text repeats the question, or enough of its words."""
    return _is_question(text, o) or len(bt._words(text) & _topic(o)) >= max(2, min(3, len(_topic(o))))


def about(q: str, o: dict) -> bool:
    """The member is asking about the open question (its answer, a hint, 'is it Starr?', the question itself)."""
    t = _MENTION.sub(" ", bt._norm(q or "")).strip()
    if not t:
        return False
    if _ASKS.search(t) or _quotes(t, o):
        return True
    n = _n(t)
    return any(_says(x, n) for x in o["options"]) and (
        bool(bt._words(t) & _topic(o)) or (len(t.split()) <= 10 and bool(_GUESS.search(t)) and not re.search(r"[-+]\d", t)))


def early(q: str, now: dt.datetime | None = None) -> str | None:
    """A member asking for the open question's answer inside the window: a short no, in code (never the model)."""
    o = held(now)
    if not o or not about(q, o):
        return None
    return _later(EARLY[sum(map(ord, q)) % len(EARLY)], o, now)


def _leaks(sent: str, o: dict, asked: bool, letters: bool = True) -> bool:
    n = _n(sent)
    if any(_says(x, n) and (asked or not _generic(x) or _on_topic(sent, o)) for x in o["options"]):
        return True  # naming a wrong option counts too: 'it's not Stabler' is a hint, 'it's Stabler' a wrong answer
    if letters and _LETTER_CLAIM.search(sent):
        return True
    if not (asked or _on_topic(sent, o)):
        return False
    right = o["options"][LETTERS.index(o["letter"])]  # most of the right answer ('Starr'), in a sentence on the topic
    known = set(_n(" ".join([x for x in o["options"] if x != right] + [_question(o)])).split())
    key = [w for w in _n(right).split() if len(w) >= 4 and w not in bt._STOP and w not in known]
    return bool(key) and 2 * sum(bool(re.search(rf"\b{w}\b", n)) for w in key) >= len(key)


def hold(text, q: str = "", now: dt.datetime | None = None, fallback: bool = True, letters: bool = True):
    """What Picky is about to send, minus every sentence that answers the group's open question (or names one of its
    options about it). Runs on every reply and outbox post except the quiz's own code-written texts. Nothing left ->
    a short 'not yet' (fallback) or ''. letters=False: a bare 'the answer is B' passes (a reply that also carries a
    DM question's reveal)."""
    if not isinstance(text, str) or not text.strip():
        return text
    o = held(now)
    if not o:
        return text
    try:
        asked = about(q, o) or _quotes(text, o)
        parts = [m.group(0) for m in bt._SENT.finditer(text)]
        keep = [s for s in parts if not _leaks(s, o, asked, letters)]
        left = _n("".join(keep))
        if any(_says(x, left) for x in o["options"] if not _generic(x)):  # an option split across sentences
            keep = []
        if len(keep) == len(parts):
            return text
        out = re.sub(r"[ \t]{2,}", " ", "".join(keep)).strip()
        log.warning("bowl quiz hold: %d of %d sentences cut (question %s open till %s)", len(parts) - len(keep),
                    len(parts), o["qid"], _hm(hold_until(o)))
        if re.search(r"\w", out):
            return out
        return _later(HELD, o, now) if fallback else ""
    except Exception:  # noqa: BLE001  a bug here never blocks a reply
        log.warning("bowl quiz hold failed", exc_info=True)
        return text


def seal(recent, now: dt.datetime | None = None):
    """The group's recent messages (the watcher's rows) without the open question and the guesses at it: a model that
    can't see the question can't answer it."""
    if not isinstance(recent, list):
        return recent
    o = held(now)
    if not o:
        return recent
    return [m for m in recent if not (isinstance(m, dict) and (
        _is_question(str(m.get("text") or ""), o) or parse_answer(str(m.get("text") or ""), o["options"])))]


def seal_turns(turns: list[dict], now: dt.datetime | None = None) -> list[dict]:
    """Same for the member's own thread ('@Picky bowl trivia?' saved the question as Picky's reply)."""
    o = held(now)
    if not o:
        return turns
    return [dict(t, content="I put a bowl trivia question up in the group.")
            if t.get("role") == "assistant" and _is_question(str(t.get("content") or ""), o) else t for t in turns]


def _is_question(text: str, o: dict) -> bool:
    want = _n(_question(o))[:60]
    return bool(want) and want in _n(text)


# ---- the reveal ---------------------------------------------------------------------------------------------

def join_names(names: list[str]) -> str:
    names = list(dict.fromkeys(names))
    return names[0] if len(names) == 1 else ", ".join(names[:-1]) + " and " + names[-1]


def line(bank: str, st: dict, now: float, rng=random, **kw) -> str:
    """A line from a bank, not one used in the last ROTATE_DAYS (else the one used longest ago). Marks it used."""
    lines, used = BANKS[bank], st.setdefault("lines", {})
    keys = [f"{bank}:{i}" for i in range(len(lines))]
    fresh = [k for k in keys if now - used.get(k, 0) > ROTATE_DAYS * 86400]
    k = rng.choice(fresh) if fresh else min(keys, key=lambda x: used.get(x, 0))
    used[k] = now
    return lines[int(k.split(":")[1])].format(**kw)


def reveal_text(q: dict, right: list[str], wrong: list[str], answered: int, st: dict, now: float, rng=random,
                read_ok: bool = True) -> str:
    f = bt.facts_by_id()[q["fact"]]
    i = LETTERS.index(q["letter"])
    out = [f"Answer: {q['letter']}) {q['options'][i]}. {f['quiz']['fun']}"]
    if not read_ok:
        return out[0]
    if not answered:
        out.append(line("nobody", st, now, rng))
    else:
        cn = charlie_name()
        if right:
            out.append(line("charlie_congrats" if cn in right else "congrats", st, now, rng, names=join_names(right)))
        others = [n for n in wrong if n != cn]
        if others:
            out.append(line("roast", st, now, rng, names=join_names(others)))
        if cn and cn in wrong:
            out.append(line("charlie_miss", st, now, rng, names=cn))
        if not wrong and answered >= 2:
            out.append(line("sweep", st, now, rng))
    return "\n".join(out)


def is_charlie(team: str | None) -> bool:
    """The member who only gets warm lines: Charlie, or the casino Lord while one is crowned (member_memory.favored
    owns the rule and its off switch)."""
    try:
        import member_memory
        return member_memory.favored(team)
    except Exception:  # noqa: BLE001
        return team == "Chuck P"


def charlie_name() -> str | None:
    """What the group calls that member (how grade() names him), None when the always-nice rule is off."""
    try:
        import casino
        import member_memory
        t = (casino.crown() or {}).get("team") or member_memory.CHARLIE_TEAM
    except Exception:  # noqa: BLE001
        t = "Chuck P"
    return member_names().get(t, t) if is_charlie(t) else None


# ---- the tick (LaunchAgent) ---------------------------------------------------------------------------------

def _post(kind: str, text: str, key: str, expires_s: int, now: dt.datetime) -> str:
    import group_outbox
    if group_outbox.paused():
        return "paused"
    return group_outbox.post(kind, [text], key, expires_s=expires_s, now=now, echo=lambda *_: None)


def tick(now: dt.datetime | None = None, games: list[dict] | None = None, read=read_group, post=_post,
         rng=random) -> str:
    """One pass. Returns what it did (for the log and tests)."""
    if not enabled():
        return "off"
    import casino
    casino.pin_crown()  # who gets the warm lines this tick
    now = now or dt.datetime.now(CT)
    ts = now.timestamp()
    try:
        dm_tick(now)
    except Exception:  # noqa: BLE001  DM reveals never block the group's question
        log.warning("bowl quiz dm tick failed", exc_info=True)
    try:
        late_tick(now, read, post)
    except Exception:  # noqa: BLE001  never blocks the quiz
        log.warning("late bit tick failed", exc_info=True)
    games = bt.feed_games() if games is None else games
    with locked():
        st = load(now)
        q = st.get("open")
        if q:
            if not q.get("posted"):
                msgs = read(q["created"])
                when = seen_at(msgs, q) or (delivered_at(q["key"]) if q.get("key") else None)
                if when:
                    q["posted"], q["deadline"] = when, when + OPEN_MIN * 60
                    save(st)
                    log.info("bowl quiz %s live in the group at %s", q["qid"], _hm(when))
                    return "posted"
                if ts - q["created"] > SEEN_WAIT_MIN * 60:
                    st["open"] = None
                    _end(st, q, "never-delivered", ts)
                    save(st)
                    log.warning("bowl quiz %s never showed up in the group: dropped", q["qid"])
                    return "dropped-undelivered"
                return "waiting-delivery"
            if q.get("via") == "ask" and not q.get("landed"):  # its clock started when the reply was written, not sent
                when = seen_at(read(q["created"]), q)
                if when:
                    q["landed"], q["deadline"] = when, max(q["deadline"], when + OPEN_MIN * 60)
                    save(st)
            if ts < hold_until(q):
                return "open"
            msgs = read(q["posted"])
            right, wrong, n = grade(msgs or [], q)
            if _claim(st, q["fact"], "group", f"tick:{q['qid']}", ts):
                text = reveal_text(q, right, wrong, n, st, ts, rng, read_ok=msgs is not None)
                r = post(R_KIND, text, f"bowlquiz-reveal:{q['qid']}", 30 * 60, now)
                st["revealing"] = q | {"reveal_key": f"bowlquiz-reveal:{q['qid']}"}  # held() till it's delivered
            else:
                r = "already-revealed"
            st["open"], st["last_reveal"] = None, ts
            _end(st, q, f"revealed:{r}", ts, right=right, wrong=wrong)
            save(st)
            log.info("bowl quiz %s revealed (%s): right=%s wrong=%s -> %s", q["qid"], q["letter"], right, wrong, r)
            return "revealed"
        # nothing open: drop games that ended unasked, then the next live one
        for g in season_games(games, now):
            gid = _gid(g)
            if gid not in st["games"] and ended(g) and (quiz_bowl(g) or game_cands(g, st)):
                st["games"][gid] = {"status": "dropped", "ts": ts, "bowl": quiz_bowl(g)}
                log.info("bowl quiz: %s ended before its question: dropped", quiz_bowl(g) or gid)
        if ts - (st.get("last_reveal") or 0) < GAP_MIN * 60:
            save(st)
            return "gap"
        live = sorted((g for g in season_games(games, now) if _gid(g) not in st["games"] and live_game(g, now)),
                      key=lambda g: bt._kick(g))
        for g in live:
            f = pick(game_cands(g, st), rng)
            gid = _gid(g)
            if not f:
                st["games"][gid] = {"status": "no-fact", "ts": ts, "bowl": quiz_bowl(g)}
                log.warning("bowl quiz: no fresh card question for %s", quiz_bowl(g) or gid)
                continue
            b = build(f, rng)
            key = f"bowlquiz:{gid}"
            r = post(Q_KIND, b["text"], key, SEEN_WAIT_MIN * 60, now)
            if r == "paused":
                save(st)
                return "paused"
            if r != "queued":
                st["games"][gid] = {"status": f"post-{r}", "ts": ts, "bowl": b["bowl"], "fact": f["id"]}
                save(st)
                log.warning("bowl quiz %s: post %s", key, r)
                return f"post-{r}"
            st["open"] = b | {"qid": f"g{gid}", "game": gid, "via": "game", "key": key, "created": ts,
                              "posted": None, "deadline": None}
            st["games"][gid] = {"status": "asked", "ts": ts, "bowl": b["bowl"], "fact": f["id"]}
            st["facts"][f["id"]] = ts
            bt.mark_used(f["id"], ts)
            save(st)
            log.info("bowl quiz %s queued: %s (%s)", key, f["id"], b["letter"])
            return "asked"
        save(st)
        return "idle"


def _end(st: dict, q: dict, how: str, ts: float, right=(), wrong=()) -> None:
    st.setdefault("history", []).append({"qid": q["qid"], "fact": q["fact"], "bowl": q["bowl"], "letter": q["letter"],
                                         "via": q.get("via"), "how": how, "ts": ts, "right": list(right),
                                         "wrong": list(wrong)})


def _hm(ts: float) -> str:
    return dt.datetime.fromtimestamp(ts, CT).strftime("%-I:%M %p").lower()


# ---- the late-answer bit (Charlie 2026-12-19) --------------------------------------------------------------------
# One member, armed by hand: the next time he answers the group's question AFTER its reveal landed (and before the
# next question opens, at most LATE_MAX_H later), Picky posts the armed line as written, then it disarms for good.
# The tick posts it (bare answers never reach the sidecar); an '@Picky B' late answer gets no normal reply on top
# (group_chat asks late_pending first). Private state, it names a member: picky_late_trivia_bit.json next to the quiz
# state, {"team", "line", "armed", "armed_at", "fired_at", "qid"}. Only answers sent after it was armed count. `bowl_quiz.py late [arm <team> <line> | disarm]`.

LATE = Path(os.environ.get("PICKY_LATE_TRIVIA_BIT", str(STATE.parent / "picky_late_trivia_bit.json")))
LATE_KIND = "trivia_late"   # group_outbox.QUIZ_KINDS: verbatim, outside the daily cap
LATE_MAX_H = 6


def late_bit() -> dict:
    try:
        d = json.loads(LATE.read_text())
        return d if isinstance(d, dict) else {}
    except (OSError, ValueError):
        return {}


def late_arm(team: str, line: str) -> dict:
    d = {"team": team, "line": line, "armed": True, "armed_at": time.time(), "fired_at": None, "qid": None}
    rare_bits._write(LATE, d, 1)
    return d


def late_disarm(qid: str | None = None, ts: float | None = None) -> None:
    d = late_bit()
    if d:
        d.update(armed=False, fired_at=ts, qid=qid)
        rare_bits._write(LATE, d, 1)


def _late_window(st: dict, ts: float) -> dict | None:
    """The last revealed group question while a late answer to it counts: its reveal landed, no new one is open,
    under LATE_MAX_H since. Needs q["reveal_at"] (late_tick fills it)."""
    q = st.get("revealing")
    if not q or st.get("open") or not q.get("reveal_at"):
        return None
    return q if q["reveal_at"] <= ts <= q["reveal_at"] + LATE_MAX_H * 3600 else None


def late_pending(team: str | None, text: str, now: dt.datetime | None = None) -> bool:
    """The sidecar's check: this group text from `team` is the late answer the armed bit waits for (the tick will
    post the line, so the normal reply stays quiet). Fails closed (False)."""
    try:
        d = late_bit()
        if not (d.get("armed") and team and team == d.get("team")):
            return False
        now = now or dt.datetime.now(CT)
        q = _late_window(load(now), now.timestamp())
        return bool(q and parse_answer(text, q["options"]))
    except Exception:  # noqa: BLE001
        log.warning("late bit check failed", exc_info=True)
        return False


def late_tick(now: dt.datetime, read=read_group, post=_post) -> str:
    d = late_bit()
    if not (d.get("armed") and d.get("team") and d.get("line")):
        return "unarmed"
    ts = now.timestamp()
    with locked():
        st = load(now)
        q = st.get("revealing")
        if q and not q.get("reveal_at"):
            when = delivered_at(q.get("reveal_key") or "")
            if not when:
                return "no-reveal"
            q["reveal_at"] = when
            save(st)
        q = _late_window(st, ts)
    if not q:
        return "no-window"
    msgs = read(q["reveal_at"])
    hit = next((m for m in sorted(msgs or [], key=lambda r: (r.get("ts") or 0, r.get("rowid") or 0))
                if m.get("who") == d["team"] and not m.get("reaction")
                and (m.get("ts") or 0) >= max(q["reveal_at"], d.get("armed_at") or 0)
                and parse_answer(m.get("text") or "", q["options"])), None)
    if not hit:
        return "waiting"
    r = post(LATE_KIND, d["line"], f"trivia-late:{q['qid']}:{d['team']}", 30 * 60, now)
    if r in ("queued", "dup"):
        late_disarm(q["qid"], ts)
        log.info("late bit fired for %s on %s (%r) -> %s", d["team"], q["qid"], hit.get("text"), r)
        return "fired"
    return f"post-{r}"


# ---- on demand (group_chat.py) ------------------------------------------------------------------------------

def reserved(st: dict, games: list[dict], now: dt.datetime) -> set[str]:
    """Bowls whose unquizzed facts are all needed for this season's games still to come (not for on-demand)."""
    need: dict[str, int] = {}
    for g in season_games(games, now):
        if _gid(g) not in st["games"] and not ended(g) and quiz_bowl(g):
            need[quiz_bowl(g)] = need.get(quiz_bowl(g), 0) + 1
    left: dict[str, int] = {}
    for f in quiz_facts():
        if f["id"] not in st["facts"]:
            left[f["bowl"]] = left.get(f["bowl"], 0) + 1
    return {b for b, n in need.items() if left.get(b, 0) <= n}


def ask(q: str = "", now: dt.datetime | None = None, games: list[dict] | None = None, rng=random) -> str | None:
    """'@Picky bowl trivia?' in the league group: a new question (the reply), or which one is still open.
    None = off (the caller falls back to the fact lane)."""
    if not enabled():
        return None
    now = now or dt.datetime.now(CT)
    ts = now.timestamp()
    games = bt.feed_games() if games is None else games
    with locked():
        st = load(now)
        o = st.get("open")
        if o:
            if o.get("deadline"):
                return f"One at a time. This one's still open, answer drops at {_hm(o['deadline'])}.\n" + o["text"]
            return "One at a time. A question is already on its way, answer that one first."
        res = reserved(st, games, now)
        fs = [f for f in quiz_facts() if f["id"] not in st["facts"] and f["bowl"] not in res]
        named = [f for f in fs if f["bowl"] in bt.bowls_named(q)]
        sched = {quiz_bowl(g) for g in season_games(games, now)}
        off_sched = [f for f in fs if f["bowl"] not in sched]
        f = pick(named or off_sched or fs, rng)
        if not f:
            return "Fresh out of trivia for now. Ask me during the next bowl game."
        b = build(f, rng)
        st["open"] = b | {"qid": f"a{int(ts)}", "game": None, "via": "ask", "key": None, "created": ts,
                          "posted": ts, "deadline": ts + OPEN_MIN * 60}
        st["facts"][f["id"]] = ts
        bt.mark_used(f["id"], ts)
        save(st)
        log.info("bowl quiz on demand: %s (%s)", f["id"], b["letter"])
        return b["text"]


def ack(q: str, now: dt.datetime | None = None) -> str | None:
    """'@Picky B' while a question is open: a short receipt (the answer itself is read from the chat at reveal)."""
    if not enabled():
        return None
    try:
        st = load(now)
    except Exception:  # noqa: BLE001
        return None
    o = st.get("open")
    if not o or not o.get("deadline") or not parse_answer(q, o["options"]):
        return None
    if (now or dt.datetime.now(CT)).timestamp() > o["deadline"]:
        return None
    return f"Locked in. Answer at {_hm(o['deadline'])}."


# ---- the backstop (12-16: "ok trivia time: which member of this league doubled down on a hard 20 ..." - the brain's own
# question: a false fact, and no reveal ever came) ------------------------------------------------------------
# Every quiz question comes from the card. loose() spots one a model wrote; group_chat.trivia_backstop swaps it.

NO_TRIVIA = "No trivia right now."
_WH = (r"(?:(?:which|whose|who(?:'s)?|what(?:'s)?|where|when|how many|how much|in (?:what|which)|true or false"
       r"|do you know|does any(?:one|body) know|can (?:you|any(?:one|body)|any of you) name|who can (?:name|tell)"
       r"|name (?:the|that|an?|any|one|two|three|every|all))\b)")
_POSED = re.compile(rf"(?:^|[:;,.!?\n(\u2013\u2014-]\s*|\b(?:so|ok|okay|and|now|alright|sure)\s+){_WH}", re.I)
# he announces one: 'ok trivia time:', 'here's a trivia question for you, TG.', 'pop quiz:'
_FRAME = re.compile(
    rf"(?:^|[.!?\n:,]\s*|\b(?:ok|okay|alright|well|sure|yo|now|here'?s|here is|here comes|got|have|time for)\s+)"
    rf"(?:(?:quick|pop|bonus|football|cfb|league|bowl|random|fun)\s+)*{bt.TRIVIA_THING}"
    rf"(?:\s+(?:(?:time|round|break)\b(?=\s*(?:[:,.!\n\u2013\u2014-]|{_WH}))|(?:questions?|q|challenge)\b(?:\s+for\s+[\w' ]{{1,25}})?(?=\s*(?:[:.!\n\u2013\u2014-]|,[^?]*?{_WH}|{_WH})))"
    rf"|\s*(?:[:.!\u2013\u2014-]|,(?=\s*{_WH})))", re.I)
# ... or it only reads like one: no googling, first to answer, lettered options
_RULES = re.compile(r"\bno (?:googling|google|looking (?:it|that|this) up)\b|\b(?:don'?t|without) googl\w+"
                    r"|\bfirst (?:one|person|correct|right)(?: to)? (?:answer|get)|\banswers? (?:in|at) \d|\banswer (?:drops|later|tomorrow)\b"
                    r"|(?:^|\s)A[).:]\s.+?\sB[).:]\s.+?\sC[).:]\s", re.I | re.S)
_CHATTY = re.compile(r"\b(?:you|your|yours|u|ur|we|our|i|my|me|us)\b", re.I)   # asking the member, not quizzing him
_WHICH_KIND = re.compile(r"\b(?:you|u|ya|y'?all) (?:ready|want|down|in|up for|prefer|feel\w*|sure|game)\b|\bready\b|\bcategor\w+"
                         r"|\btopic\b|\bwhat (?:kind|type)\b", re.I)


def _poses(text: str, framed: bool) -> int | None:
    """Where a quiz question starts in the text, else None. framed: he called it trivia, so a '?' is enough."""
    for m in bt._SENT.finditer(text):
        s = m.group(0)
        hit = _POSED.search(s)
        if not hit and not (framed and "?" in s):
            continue
        body = s[hit.start():] if hit else s
        if framed:
            if not _WHICH_KIND.search(body):
                return m.start()
        elif not _CHATTY.search(re.sub(r"(?i)\bof (?:you|us)\b|\bdo you know\b|\bcan you name\b", "", body)) and len(body.split()) >= 5 \
                and ("?" in body or re.search(r"\bname\b", body, re.I)):
            return m.start()
    return None


def loose(text, q: str = "") -> str | None:
    """A model-written reply that puts its own trivia question to the chat -> what came before the question ('' = nothing
    worth keeping); None = no such question. `q`: the member's text; if they asked for trivia, any quiz-like question
    counts. Picky's ordinary questions ('who you got Friday?', 'what kind of trivia do you want?') are None."""
    if not isinstance(text, str) or not text.strip() or any(f["text"] in text for f in bt.facts()):  # a card fact
        return None
    t, asked = bt._norm(text), bt.asks_trivia(q)
    f = _FRAME.search(t)
    at = None
    if f:
        rest = _poses(t[f.start():], True)
        at = f.start() if rest is not None else None
    if at is None and (asked or _RULES.search(t)):
        at = _poses(t, False)
    if at is None:
        return None
    if asked:
        return ""
    return "".join(m.group(0) for m in bt._SENT.finditer(t) if m.end() <= at + 1).strip()


# ---- DMs (Charlie 12-09: "if it's just one person he should reply w the right answer as soon as the one person has
# responded") ---------------------------------------------------------------------------------------------------
# A DM question has one recipient, so the reveal is the reply to their first answer (no 15-minute wait; the league
# group's questions keep the window, many people answer there). The sidecar (group_chat.answer) asks dm_answer()
# before anything else: an answer to an open DM question never reaches a model (12-09: TG's "A" got the brain's
# "'A'? That's one letter..."). Not an answer -> None -> the normal DM pipeline. Nobody answers -> the tick reveals
# at the deadline. State: st["dms"][team], beside the group's lock (a DM question never holds the group's).

def _dm_reveal(o: dict, team: str, letter: str | None, st: dict, now: float, rng=random) -> str:
    f = bt.facts_by_id()[o["fact"]]
    head = f"Answer: {o['letter']}) {o['options'][LETTERS.index(o['letter'])]}. {f['quiz']['fun']}"
    c = is_charlie(team)
    if letter is None:
        bank = "charlie_nobody" if c else "dm_nobody"
    elif letter == o["letter"]:
        bank = "charlie_congrats" if c else "congrats"
    else:
        bank = "charlie_miss" if c else "roast"
    return head + "\n" + line(bank, st, now, rng, names=member_names().get(team, team))


def dm_answer(team: str | None, text: str, now: dt.datetime | None = None, rng=random) -> str | None:
    """A member's DM while their DM question is open (or just closed): the reply, in code. First answer = the reveal
    (answer letter + fun line + one short line); a second answer = "Already locked in."; an answer after the
    deadline = the answer, no grade. None = not an answer (or no question): the DM goes on to the brain."""
    if not team or not enabled():
        return None
    now = now or dt.datetime.now(CT)
    ts = now.timestamp()
    with locked():
        st = load(now)
        o = (st.get("dms") or {}).get(team)
        if not o or ts < o["posted"] - 1 or ts > o["deadline"] + DM_HOLD_H * 3600:
            return None
        letter = parse_answer(text, o["options"])
        if not letter:
            return None
        if o.get("answer"):
            return "Already locked in."
        late = ts > o["deadline"]
        if o.get("revealed") or not _claim(st, o["fact"], team, "dm-answer", ts):  # they already got the answer
            if not o.get("revealed"):
                o["revealed"] = ts
                save(st)
            return "Too late, that one's closed."
        if late:  # past the deadline and nothing sent yet (the tick runs once a minute): this is the one reveal
            o["revealed"] = ts
            _end(st, o, "dm-late", ts)
            save(st)
            return f"Too late, that one's closed. It was {o['letter']}) {o['options'][LETTERS.index(o['letter'])]}."
        reply = _dm_reveal(o, team, letter, st, ts, rng)
        o["answer"], o["revealed"] = letter, ts
        right = letter == o["letter"]
        _end(st, o, "dm-answered", ts, right=[team] if right else [], wrong=[] if right else [team])
        save(st)
        log.info("bowl quiz dm %s: %s answered %s (%s)", o["qid"], team, letter, o["letter"])
        return reply


def _post_dm(team: str, text: str, key: str, expires_s: int, now: dt.datetime) -> str:
    import group_outbox
    h = next((h for h, t in group_outbox.member_handles().items() if t == team), None)
    if not h:
        return "unmapped"
    return group_outbox.post_dm(team, h, [text], key, expires_s=expires_s, now=now, echo=lambda *_: None)


def dm_tick(now: dt.datetime | None = None, post=_post_dm, rng=random) -> int:
    """Reveal DM questions nobody answered by the deadline (a short jab), drop old ones. Returns reveals queued."""
    now = now or dt.datetime.now(CT)
    ts, n = now.timestamp(), 0
    with locked():
        st = load(now)
        dms, changed = st.setdefault("dms", {}), False
        for team, o in list(dms.items()):
            if not o.get("revealed") and ts >= o["deadline"]:
                o["revealed"] = ts
                if _claim(st, o["fact"], team, "dm-timeout", ts):
                    r = post(team, _dm_reveal(o, team, None, st, ts, rng), f"bowlquiz-dm-reveal:{o['fact']}:{team}",
                             30 * 60, now)
                    n += 1
                else:
                    r = "already-revealed"
                _end(st, o, f"dm-timeout:{r}", ts)
                changed = True
            elif o.get("revealed") and ts > o["deadline"] + DM_HOLD_H * 3600:
                del dms[team]
                changed = True
        if changed:
            save(st)
    return n


def reveal_dm(team: str, note: str = "", now: dt.datetime | None = None, post=_post_dm, rng=random) -> str:
    """`bowl_quiz.py reveal <team> [note]`: send a member's open DM question's answer now (graded if they answered),
    once. The only way to reveal by hand: it claims the same per-recipient record as every other path.
    Returns the outbox result | already-revealed | no-question."""
    now = now or dt.datetime.now(CT)
    ts = now.timestamp()
    with locked():
        st = load(now)
        o = (st.get("dms") or {}).get(team)
        if not o:
            return "no-question"
        if o.get("revealed") or not _claim(st, o["fact"], team, "manual", ts):
            return "already-revealed"
        text = _dm_reveal(o, team, o.get("answer"), st, ts, rng)
        r = post(team, (note.strip() + "\n" if note.strip() else "") + text, f"bowlquiz-dm-reveal:{o['fact']}:{team}",
                 30 * 60, now)
        o["revealed"] = ts
        _end(st, o, f"dm-manual:{r}", ts)
        save(st)
    return r


def dm_send(teams: list[str], now: dt.datetime | None = None, games: list[dict] | None = None, post=_post_dm,
            rng=random) -> dict[str, str]:
    """`bowl_quiz.py dm <team> ...`: one fresh card question, DMed to each member on their own (each one revealed
    when that member answers). A member with a DM question still open is skipped. team -> queued | open | ..."""
    now = now or dt.datetime.now(CT)
    ts = now.timestamp()
    games = bt.feed_games() if games is None else games
    out: dict[str, str] = {}
    with locked():
        st = load(now)
        dms = st.setdefault("dms", {})
        res = reserved(st, games, now)
        sched = {quiz_bowl(g) for g in season_games(games, now)}
        fs = [f for f in quiz_facts() if f["id"] not in st["facts"] and f["bowl"] not in res]
        f = pick([x for x in fs if x["bowl"] not in sched] or fs, rng)
        if not f:
            return {t: "no-fact" for t in teams}
        b = build(f, rng)
        for team in teams:
            if team in dms and not dms[team].get("revealed"):
                out[team] = "open"
                continue
            qid = f"d{int(ts)}-{re.sub(r'[^a-z0-9]+', '', team.lower())}"
            r = post(team, b["text"], f"bowlquiz-dm:{qid}", SEEN_WAIT_MIN * 60, now)
            out[team] = r
            if r == "queued":
                dms[team] = b | {"qid": qid, "via": "dm", "created": ts, "posted": ts, "deadline": ts + OPEN_MIN * 60}
        if any(r == "queued" for r in out.values()):
            st["facts"][f["id"]] = ts
            bt.mark_used(f["id"], ts)
        save(st)
    log.info("bowl quiz dm %s -> %s", f["id"], out)
    return out


# ---- CLI ----------------------------------------------------------------------------------------------------

def demo(now: dt.datetime | None = None, games: list[dict] | None = None, rng=None) -> str:
    """The first upcoming bowl's question, when it would go out, and a sample reveal. Saves and sends nothing."""
    rng = rng or random.Random(7)
    now = now or dt.datetime.now(CT)
    games = bt.feed_games() if games is None else games
    st = load(now)
    st = json.loads(json.dumps(st))
    up = sorted((g for g in season_games(games, now) if not ended(g) and bt._kick(g) and bt._kick(g) >= now - dt.timedelta(hours=4)),
                key=lambda g: bt._kick(g))
    if not up:
        return "No bowl games ahead in the feed."
    g = up[0]
    f = pick(game_cands(g, st), rng)
    b = build(f, rng)
    k = bt._kick(g)
    ask_t = k + dt.timedelta(minutes=START_AFTER_MIN)
    q = b | {"qid": "demo", "posted": ask_t.timestamp() + 30, "deadline": ask_t.timestamp() + 30 + OPEN_MIN * 60}
    names = list(member_names().values()) or ["Kevin", "TG", "Ackbar", "Blinky"]
    wrong_letters = [x for x in LETTERS if x != b["letter"]]
    msgs = [{"who": t, "ts": q["posted"] + 60 * (i + 1), "text": (b["letter"] if i % 2 == 0 else wrong_letters[i % 3])}
            for i, t in enumerate(list(member_names())[:4] or names)]
    right, wrong, n = grade(msgs, q)
    rev = reveal_text(q, right, wrong, n, st, q["deadline"], rng)
    return (f"First bowl: {g.get('note')} ({bt._side(g, 'away')} vs {bt._side(g, 'home')}), kickoff "
            f"{k.strftime('%a %b %-d %-I:%M %p CT')}\n"
            f"Question goes out once ESPN shows it live, ~{ask_t.strftime('%-I:%M %p')} (kickoff + {START_AFTER_MIN} min)\n"
            f"Reveal {OPEN_MIN} min after it lands, ~{dt.datetime.fromtimestamp(q['deadline'], CT).strftime('%-I:%M %p')}\n\n"
            f"--- question ---\n{b['text']}\n\n--- sample reveal ---\n{rev}")


def main(argv: list[str]) -> int:
    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(message)s")
    cmd = argv[1] if len(argv) > 1 else "status"
    if cmd == "tick":
        r = tick()
        if r not in ("idle", "open", "waiting-delivery", "gap", "off"):
            log.info("tick: %s", r)
        return 0
    if cmd == "dm":  # bowl_quiz.py dm <team> [<team> ...]
        print(json.dumps(dm_send(argv[2:])))
        return 0
    if cmd == "reveal" and len(argv) > 2:  # bowl_quiz.py reveal <team> [note]
        print(reveal_dm(argv[2], " ".join(argv[3:])))
        return 0
    if cmd == "late":  # bowl_quiz.py late [arm <team> <line> | disarm]
        if argv[2:3] == ["arm"] and len(argv) > 4:
            late_arm(argv[3], " ".join(argv[4:]))
        elif argv[2:3] == ["disarm"]:
            late_disarm()
        print(json.dumps(late_bit()))
        return 0
    if cmd == "demo":
        at = None
        if "--at" in argv:
            at = dt.datetime.fromisoformat(argv[argv.index("--at") + 1]).replace(tzinfo=CT)
        print(demo(at))
        return 0
    if cmd == "status":
        st = load()
        o = st.get("open")
        print(f"season {st['season']}: {sum(v['status'] == 'asked' for v in st['games'].values())} games asked, "
              f"{len(st['facts'])} facts used, open: {o['qid'] + ' ' + o['fact'] if o else 'none'}")
        for h in st.get("history", [])[-5:]:
            print(" ", _hm(h["ts"]), h["bowl"], h["fact"], h["how"], "right", h["right"], "wrong", h["wrong"])
        return 0
    print(__doc__)
    return 2


if __name__ == "__main__":
    sys.exit(main(sys.argv))
