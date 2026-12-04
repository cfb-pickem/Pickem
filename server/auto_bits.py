"""
Picky's own comedy bits (Charlie, 2026-12-04): a short cold open in front of a voice post, written by the local model
(gemma via ollama_gate, never Claude or a paid API), voiced by the live TTS and drawn by the HyperFrames template.

  "Charlie wants Picky to come up with comedy bits like the wig gag ON HIS OWN, fully locally, from now on."

A bit = a disguise + a fake voice + a reveal. BITS below is the library: each template names its HyperFrames prop
(voice_video_hf.PROPS: local SVG + GSAP only), the guest voice it's said in and a one-line brief for the model. The
model (offered OFFER random templates, never the last one used) picks one and writes two short lines tied to the
post: `intro` (in disguise) and `reveal` (Picky's own voice, after the prop comes off). Code then screens them
(screen()): length, a PG-13 filter, no member names, no real people's names, every team / number from the post itself
(the same rule as the video cards' grounded()), no win / cover / margin claim the post doesn't make, and no line that
just refills the template's example. A rejected draft gets one more try if there's time; then no bit.

Modes (one switch, PICKY_BITS env > the "mode" key in STATE > the default):
  off      never
  preview  (DEFAULT) Picky makes the bit AFTER the post's video is made (a detached process, so the post never waits)
           and DMs Charlie the bit + post video with the two lines (group_outbox.post_dm with a video; the watcher
           sends it in the DM chat; if the DM can't be queued, the delegate notifier texts the lines alone). The group
           gets the post WITHOUT the bit. Blocked by low memory or a member text, it tries again (PREVIEW_WAITS).
  on       the bit is spliced in front of the post's HyperFrames video before the post is queued, only when it fits
           the post's deadline and BIT_BUDGET_S; any failure = the normal post.
Switch: `auto_bits.py mode on|off|preview|status` (writes STATE; an env PICKY_BITS still wins).

Rationing (rare_bits-style budget, inside the voice-clip cadence): a bit is due on a voice post when at least
EVERY-1 voice posts went out since the last bit (default EVERY=4: about 1 in 4, never two in a row; EVERY < 2 is
read as 2). The hand-armed cold open (voice.cold_open_*) always wins and counts as the bit. A preview counts as the
bit once it's made, so preview mode shows Charlie exactly the cadence "on" would have. A failed bit doesn't count:
the next voice post tries again.

Every outcome goes to the outbox log (group_outbox.log_event "auto-bit": mode, bit, lines, why). Every failure
(model, filter, synth, render, memory, live text, timeout, splice) leaves the post exactly as it was.

State: STATE (next to rare_bits' budget file, so PICKY_BITS_STATE moves it; PICKY_AUTO_BITS overrides it alone):
  {"mode": "preview", "every": 4, "since": 2, "last": <unix>, "recent": ["wig", "breaking"]}

Adding a bit template: add an entry to BITS (id -> name, prop, voice, brief, example), draw its prop in
voice_video_hf.PROPS (an SVG <g id="prop"> on Picky's 120x80 viewBox + the GSAP lines that take it off at `off`),
make sure its voice is in voice.GUEST_VOICES, and add it to test_auto_bits.py's per-template checks.
"""

from __future__ import annotations

import json
import os
import re
import sys
import tempfile
import time
from functools import lru_cache
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))  # the detached preview job runs this file with python -I
import rare_bits  # noqa: E402

STATE = Path(os.environ.get("PICKY_AUTO_BITS", str(rare_bits.STATE.parent / "picky_auto_bits.json")))
MODES = ("off", "preview", "on")
DEFAULT_MODE = "preview"
DEFAULT_EVERY = 4
NOTIFIER = Path("/Users/Agent/.imessage-claude/delegate/watchdog.py")  # private: the delegate notifier (Charlie)
STAGE = Path(os.environ.get("PICKY_BITS_STAGE", "/Users/Agent/Pictures/.imessage-stage/picky-voice/bits"))
LLM_TIMEOUT_S = 75        # one model call, waits for the gate included (a live text cancels and retries it)
BIT_BUDGET_S = 240        # mode "on": the most a bit may add to a post (model + voice + render + splice)
PENDING_S = 3600          # a preview job older than this is presumed dead (it gives up by ~PREVIEW_WAITS + 2 runs)
PREVIEW_WAITS = (120, 240, 480, 600)  # a preview blocked by low memory / a member text tries again after these (s)
BIT_MIN_S = 120           # ... and it only starts with at least this much left before the post's deadline
INTRO_MAX_WORDS = 18
REVEAL_MAX_WORDS = 14
LINE_MAX_CHARS = 120

# The library. `voice` = a key of voice.GUEST_VOICES (the live engine's speaker + style for the disguise); the reveal
# is always Picky's own voice. `example` shows the shape only (TEAM A/B are placeholders, never real teams).
BITS = {
    "wig": {"name": "the wig", "prop": "wig", "voice": "female",
            "brief": "Picky in a long blonde wig flirts in a breathy female voice (a wink, nothing more), then the wig "
                     "flies off and he admits it was him all along.",
            "example": {"intro": "Hey boys... miss me? I've been dreaming about TEAM A all week.",
                        "reveal": "Sike! It's Picky. Now get your TEAM A picks in."}},
    "announcer": {"name": "the fake announcer", "prop": "headset", "voice": "announcer",
                  "brief": "Picky in a broadcast headset does over-the-top play-by-play hype about the game, then rips "
                           "the headset off and says it like a normal guy.",
                  "example": {"intro": "Ladies and gentlemen, TEAM A and TEAM B, for all the marbles!",
                              "reveal": "Okay, I'm not on TV. But I'd watch it."}},
    "presser": {"name": "the coach presser", "prop": "visor", "voice": "coach",
                "brief": "Picky in a coach's visor gives a dull press-conference cliche about the matchup, then flips "
                         "the visor off and gives his real, cocky take.",
                "example": {"intro": "We just gotta execute, one play at a time, against a good TEAM B team.",
                            "reveal": "Translation: nobody knows. Pick TEAM A or TEAM B already."}},
    "asmr": {"name": "whisper ASMR", "prop": "asmr", "voice": "whisper",
             "brief": "Picky whispers into a fluffy ASMR mic about the game like it's a secret, then drops the mic and "
                      "says the punchline at full volume.",
             "example": {"intro": "Shhh... TEAM A... and the number... so relaxing...",
                         "reveal": "Okay that's enough, TEAM A, lock it in!"}},
    "breaking": {"name": "breaking news", "prop": "breaking", "voice": "anchor",
                 "brief": "A red BREAKING NEWS banner; Picky reads a deadly serious news bulletin about something "
                          "tiny from the post, then the banner drops and he admits it isn't news.",
                 "example": {"intro": "Breaking news. Sources confirm TEAM A plays on Saturday.",
                             "reveal": "Yeah, that's it. That's the news."}},
}

# --- the switch and the budget ---------------------------------------------------------------------------------------


def _state() -> dict:
    try:
        d = json.loads(STATE.read_text())
        return d if isinstance(d, dict) else {}
    except (OSError, ValueError):
        return {}


def _save(d: dict) -> None:
    rare_bits._write(STATE, d, 1)


def mode() -> str:
    env = os.environ.get("PICKY_BITS", "").strip().lower()
    if env in MODES:
        return env
    m = str(_state().get("mode", "")).lower()
    return m if m in MODES else DEFAULT_MODE


def set_mode(m: str) -> str:
    m = m.strip().lower()
    if m not in MODES:
        raise ValueError(f"mode must be one of {MODES}")
    d = _state()
    d["mode"] = m
    _save(d)
    return m


def every() -> int:
    try:
        n = int(os.environ.get("PICKY_BITS_EVERY") or _state().get("every") or DEFAULT_EVERY)
    except (TypeError, ValueError):
        n = DEFAULT_EVERY
    return max(2, n)


def due() -> bool:
    """A bit may ride this voice post: at least every()-1 voice posts since the last one (never two in a row)."""
    d = _state()
    pend = d.get("pending")
    if isinstance(pend, (int, float)) and time.time() - pend < PENDING_S:
        return False  # a preview job is still making the last one
    since = d.get("since")
    since = int(since) if isinstance(since, (int, float)) else every()  # nothing yet: the first one is due
    return since >= every() - 1


def _pending(on: bool) -> None:
    d = _state()
    if on:
        d["pending"] = time.time()
    else:
        d.pop("pending", None)
    _save(d)


def tick(fired: bool, bit: str | None = None, now: float | None = None) -> None:
    """Call once per voice post that went out: fired = it carried a bit (an auto bit, a preview or the hand-armed
    cold open)."""
    d = _state()
    if fired:
        d.update(since=0, last=time.time() if now is None else now)
        if bit:
            d["recent"] = ([*(d.get("recent") or []), bit])[-5:]
    else:
        since = d.get("since")
        d["since"] = (int(since) if isinstance(since, (int, float)) else every() - 1) + 1
    _save(d)


def recent() -> list[str]:
    return [b for b in _state().get("recent") or [] if b in BITS]


# --- the screen: filter + grounding ----------------------------------------------------------------------------------

_SLURS = re.compile(
    r"\b(n[i1]gg\w*|f[a@]gg?\w*|dykes?|tr[a@]nn(y|ies)|retard\w*|sp[i1]cs?|ch[i1]nks?|k[i1]kes?|wetbacks?|gooks?|"
    r"raghead\w*|towelhead\w*|beaners?|coons?|homos?|queers?|shemales?|cripples?|midgets?|gyps(y|ies))\b", re.I)
_SEXUAL = re.compile(
    r"\b(sex\w*|horny|naked|nude\w*|boob\w*|tits?|titties|breasts?|dick\w*|cocks?|penis\w*|vagina\w*|puss(y|ies)|"
    r"porn\w*|orgasm\w*|moan\w*|cum\w*|thrust\w*|strip\w*|lingerie|kink\w*|fetish\w*|daddy|mommy|bedroom|"
    r"in bed|panties|thong\w*|booty|butt ?naked|hook ?up|make out|spank\w*|lick\w*|wet|hard ?on|69|onlyfans|"
    r"seduc\w*|aroused|climax\w*|erotic\w*|kiss\w*|undress\w*)\b", re.I)
_CURSE = re.compile(r"\b(f+[u*@#]+c?k\w*|fck\w*|motherf\w*|sh[i1]t\w*|bullshit|cunt\w*|bitch\w*|whores?|sluts?|"
                    r"bastards?|asshole\w*|goddamn\w*|piss\w*|wtf|stfu)\b", re.I)
_DARK = re.compile(r"\b(kill (yo)?ur ?self|kys|suicid\w*|rape\w*|nazis?|hitler|terroris\w*|murder\w*|"
                   r"cocaine|heroin|meth|overdos\w*)\b", re.I)
_JUNK = re.compile(r"https?://|www\.|[#@*]|[\U0001F000-\U0001FFFF☀-➿]")

NUM = re.compile(r"\d+(?:[.:]\d+)?")
_NUMWORDS = {"zero": 0, "two": 2, "three": 3, "four": 4, "five": 5, "six": 6, "seven": 7, "eight": 8, "nine": 9,
             "ten": 10, "eleven": 11, "twelve": 12, "thirteen": 13, "fourteen": 14, "fifteen": 15, "sixteen": 16,
             "seventeen": 17, "eighteen": 18, "nineteen": 19, "twenty": 20, "thirty": 30, "forty": 40, "fifty": 50,
             "sixty": 60, "seventy": 70, "eighty": 80, "ninety": 90, "hundred": 100, "dozen": 12}
_ALLOW_CAPS = {"i", "i'm", "i'll", "i've", "i'd", "picky", "sike", "psych", "ok", "okay", "tv", "hey", "oh", "ha",
               "haha", "hahaha", "yo", "shh", "shhh", "folks", "boys", "ladies", "gentlemen", "breaking", "news",
               "coach", "sources", "translation", "saturday", "friday", "sunday", "monday", "tuesday", "wednesday",
               "thursday", "week", "picks", "lock", "over", "under", "touchdown", "kickoff", "cfp", "fbs"}


@lru_cache(maxsize=1)
def _dict_words() -> frozenset:
    try:
        return frozenset(w.strip() for w in Path("/usr/share/dict/words").read_text(errors="ignore").split()
                         if w[:1].islower())
    except OSError:
        return frozenset()


def _common(w: str) -> bool:
    """An everyday English word (the system word list has no plurals or -ed/-ing forms)."""
    d = _dict_words()
    return any(x in d for x in (w, w[:-1] if w.endswith("s") else "", w[:-2] if w.endswith(("es", "ed")) else "",
                                w[:-3] if w.endswith("ing") else "", w[:-1] if w.endswith("d") else "") if x)


@lru_cache(maxsize=1)
def _teams() -> dict[str, set[str]]:
    """school short name -> every way a line may name it (short name, mascot, full display name)."""
    import voice_video_hf
    out = {}
    for name, t in voice_video_hf.teams().items():
        out[name] = {name, *(x for x in (t.get("mascot"), t.get("display")) if x)}
    return out


def _has(text: str, phrase: str) -> bool:
    return bool(re.search(rf"(?<![\w']){re.escape(phrase)}(?![\w'])", text, re.I))


def post_teams(post: str) -> set[str]:
    """The schools the post names (by short name, mascot or display name)."""
    return {s for s, names in _teams().items() if any(_has(post, n) for n in names)}


def _member_names() -> set[str]:
    try:
        import group_outbox
        names = set()
        for team, name in group_outbox.member_names().items():
            names |= {team, name, *name.split()[:1]}
        names |= {(g.get("name") or "").split()[0] for g in
                  (group_outbox._read_json(group_outbox.MEMBERS_FILE, {}).get("guests") or []) if g.get("name")}
    except Exception:  # noqa: BLE001 - no member file (tests, a fresh box): nothing extra to block
        return set()
    every_team_word = {n.lower() for names in _teams().values() for n in names}
    return {n for n in names if n and len(n) >= 2 and n.lower() not in every_team_word}


def content_why(text: str) -> str:
    """"" if the text passes the PG-13 filter, else why not."""
    for name, rx in (("slur", _SLURS), ("sexual", _SEXUAL), ("curse", _CURSE), ("dark", _DARK), ("junk", _JUNK)):
        m = rx.search(text)
        if m:
            return f"{name}:{m.group(0).lower()}"
    return ""


_CLAIMS = {"cover": r"cover(s|ed|ing)?", "win": r"win(s|ning)?|won", "beat": r"beat(s|ing|en)?",
           "lose": r"los(e|es|ing|t)", "roll": r"roll(s|ed|ing)?", "crush": r"crush(es|ed|ing)?|smash(es|ed|ing)?",
           "blowout": r"blow(s|n)? (it )?out|blowout|by a lot|easy|easily|cruise(s|d)?", "lock": r"lock of the \w+",
           "lead": r"lead(s|ing)?|ahead|in front", "trail": r"trail(s|ing)?|behind|down (by|big)",
           "margin": r"by (\d+(\.\d+)?|a (field goal|touchdown|td|mile|hair)|one|two|three|four|five|six|seven|"
                     r"eight|nine|ten|double digits)(?!\s*(?:[ap]\.?m\b|o'?clock|:\d))"}


def final_score(post: str) -> tuple[str, str] | None:
    """(winner, loser) when the post gives a final score as "Ohio State 27, Michigan 24" (the recap style; a live
    "up 31-24" isn't final)."""
    names = sorted({n: s_ for s_ in post_teams(post) for n in _teams()[s_]}.items(), key=lambda x: -len(x[0]))
    alt = "|".join(re.escape(n) for n, _ in names)
    if not alt:
        return None
    m = re.search(rf"(?<![\w'])({alt}) (\d{{1,3}}), ({alt}) (\d{{1,3}})\b", post, re.I)
    if not m or m.group(2) == m.group(4):
        return None
    school = {n.lower(): s_ for n, s_ in names}
    a, b = school[m.group(1).lower()], school[m.group(3).lower()]
    return (a, b) if int(m.group(2)) > int(m.group(4)) else (b, a)


def live_lead(post: str) -> tuple[str, str] | None:
    """(leader, trailer) from a live score line: "Oregon -10 up 31-24 on Washington" (the cover-watch style)."""
    names = sorted({n: s_ for s_ in post_teams(post) for n in _teams()[s_]}.items(), key=lambda x: -len(x[0]))
    alt = "|".join(re.escape(n) for n, _ in names)
    if not alt:
        return None
    m = re.search(rf"(?<![\w'])({alt})(?:\s+[+-]\d{{1,2}}(?:\.5)?)?\s+up\s+\d{{1,3}}-\d{{1,3}}\s+(?:on|over)\s+({alt})"
                  rf"(?![\w'])", post, re.I)
    if not m:
        return None
    school = {n.lower(): s_ for n, s_ in names}
    return school[m.group(1).lower()], school[m.group(2).lower()]


def claim_why(lines: list[str], post: str) -> str:
    """A result or pick claim (covers / wins / beats / by a lot ...) only when the post makes the same claim. A win /
    beat / loss is also fine when it matches the post's final score (the first team named in that sentence)."""
    fs, ll = final_score(post), live_lead(post)
    for name, rx in _CLAIMS.items():
        for sent in (x for line in lines for x in re.split(r"(?<=[.!?])\s+", line)):
            if not re.search(rf"\b({rx})\b", sent, re.I) or re.search(rf"\b({rx})\b", post, re.I):
                continue
            pair = fs if name in ("win", "beat", "lose") else ll if name in ("lead", "trail") else None
            if pair:
                hits = sorted((m.start(), s_) for s_ in pair for n in _teams()[s_]
                              for m in re.finditer(rf"(?<![\w']){re.escape(n)}(?![\w'])", sent, re.I))
                if hits and hits[0][1] == (pair[1] if name in ("lose", "trail") else pair[0]):
                    continue
            return f"claim:{name}"
    return ""


def grounding_why(lines: list[str], post: str) -> str:
    """"" if every team, number and name in the lines comes from the post, else why not."""
    text = " ".join(lines)
    have = set(NUM.findall(post))
    for n in NUM.findall(text):
        if n not in have:
            return f"number:{n}"
    for w in re.findall(r"[A-Za-z]+", text):
        v = _NUMWORDS.get(w.lower())
        if v is not None and str(v) not in have:
            return f"number:{w.lower()}"
    named = post_teams(post)
    for school, names in _teams().items():
        if school not in named and any(_has(text, n) for n in names):
            return f"team:{school}"
    for m in _member_names():
        if _has(text, m) and not any(_has(n, m) for s in named for n in _teams()[s]):
            return "member"
    post_words = {w.lower().rstrip(".'&-") for w in re.findall(r"[A-Za-z][\w'.&-]*", post)}
    team_words = {w.lower() for s in named for n in _teams()[s] for w in n.split()}
    for line in lines:
        for i, sent in enumerate(re.split(r"(?<=[.!?])\s+", line)):
            toks = re.findall(r"[A-Za-z][\w']*", sent)
            for j, w in enumerate(toks):
                lw = w.lower()[:-2] if w.lower().endswith("'s") else w.lower()
                if not (w[:1].isupper()) or lw in _ALLOW_CAPS or lw in post_words or lw in team_words:
                    continue
                first = j == 0 or (j == 1 and toks[0].lower() in ("oh", "hey", "yo", "and", "but", "so"))
                if (first or w.isupper()) and _common(lw):
                    continue
                return f"name:{w}"
    return ""


COPY_MAX = 0.75  # a line this close to its template's example (teams masked) is a copy, not a new bit


def copied_why(bit: str, intro: str, reveal: str, post: str) -> str:
    """"copied-example" when a line just refills the template's example with the post's teams."""
    import difflib

    def mask(t: str) -> list[str]:
        for n in sorted({n for s_ in post_teams(post) for n in _teams()[s_]}, key=len, reverse=True):
            t = re.sub(rf"(?<![\w']){re.escape(n)}(?![\w'])", "TEAM", t, flags=re.I)
        return re.findall(r"[a-z']+", re.sub(r"TEAM [AB]", "TEAM", t).lower())
    ex = BITS[bit]["example"]
    for line, key in ((intro, "intro"), (reveal, "reveal")):
        if difflib.SequenceMatcher(None, mask(line), mask(ex[key])).ratio() >= COPY_MAX:
            return "copied-example"
    return ""


def screen(bit: str, intro: str, reveal: str, post: str, avoid: list[str] | None = None) -> str:
    """"" when the draft can go, else why not (logged)."""
    if bit not in BITS:
        return "unknown-bit"
    if avoid and bit in avoid[-1:] and len(BITS) > 1:
        return "same-bit-again"
    intro, reveal = (intro or "").strip(), (reveal or "").strip()
    if not intro or not reveal:
        return "empty"
    if len(intro.split()) > INTRO_MAX_WORDS or len(reveal.split()) > REVEAL_MAX_WORDS \
            or max(len(intro), len(reveal)) > LINE_MAX_CHARS:
        return "too-long"
    if not intro.isascii() or not reveal.isascii():
        return "junk:non-ascii"
    why = (content_why(intro) or content_why(reveal) or grounding_why([intro, reveal], post)
           or claim_why([intro, reveal], post) or copied_why(bit, intro, reveal, post))
    if why:
        return why
    named = post_teams(post)
    text = f"{intro} {reveal}"
    if named:
        if not any(_has(text, n) for s in named for n in _teams()[s]):
            return "not-tied-to-post"
    else:
        words = {w.lower() for w in re.findall(r"[A-Za-z]{5,}", post)}
        if not words & {w.lower() for w in re.findall(r"[A-Za-z]{5,}", text)}:
            return "not-tied-to-post"
    return ""


# --- the writer: the local model -------------------------------------------------------------------------------------

SYSTEM = """You write a two-line comedy cold open for Picky, a cocky cartoon-football bot in a college-football \
pick'em group text of buddies. The cold open plays right before Picky's real post.

Pick ONE bit from the list and write:
- "intro": what Picky says IN DISGUISE, in the bit's fake voice. At most 16 words.
- "reveal": what Picky says after the disguise comes off, in his own voice. At most 12 words. It lands the joke.

Hard rules:
- Tie it to the post: name a team or the game from the post, and land the reveal on the post's real point (its pick,
  line, result or lock time).
- Write fresh lines for THIS post, with a real joke in them, not a template.
- Use ONLY teams, numbers and facts that are in the post. Don't say who wins, by how much, or who covers unless the
  post says exactly that. Never invent stats, scores, records, injuries, quotes,
  rankings or names. Write numbers as digits, exactly as the post has them, or leave them out.
- No real people's names (no coaches, players, announcers, celebrities). Never mention anyone in the group.
- PG-13: no swearing, nothing sexual (one flirty wink at most), no slurs, nothing about looks, race, religion,
  gender or sexuality, nothing about death, drugs or violence.
- Short, punchy, spoken out loud. No emojis, hashtags or stage directions."""


OFFER = 3                 # templates offered to the model per bit (random, never the last one used): variety


def offer(avoid: list[str], rng=None) -> list[str]:
    import random
    ids = [k for k in BITS if k not in avoid[-1:]] or list(BITS)
    return sorted((rng or random).sample(ids, min(OFFER, len(ids))))


def _prompt(kind: str, post: str, ids: list[str]) -> str:
    teams = sorted(post_teams(post))
    nums = sorted(set(NUM.findall(post)))
    # no example lines here: the 12B model refilled them almost word for word (12-04 samples); BITS' examples are for
    # the docs, the tests and copied_why()
    bits = "\n".join(f'- "{k}" ({BITS[k]["name"]}): {BITS[k]["brief"]}' for k in ids)
    return (f"Bits:\n{bits}\n\nThe post ({kind}):\n{post}\n\nTeams in the post: {', '.join(teams) or 'none'}\n"
            f"Numbers in the post: {', '.join(nums) or 'none'}\n\nReturn JSON: bit, intro, reveal.")


def _schema(ids: list[str]) -> dict:
    return {"type": "object", "properties": {"bit": {"type": "string", "enum": ids}, "intro": {"type": "string"},
                                             "reveal": {"type": "string"}}, "required": ["bit", "intro", "reveal"]}


def _llm(system: str, user: str, schema: dict, timeout: float) -> dict:
    """One gemma call through the live-priority gate (low: waits for quiet, a live text cancels and retries it),
    hard-capped at `timeout` s. Same model/ctx/keep_alive as live Picky, so nothing reloads."""
    import asyncio

    import httpx

    import local_llm
    import ollama_gate
    body = {"model": local_llm.MODEL, "stream": False, "think": False, "format": schema,
            "keep_alive": os.environ.get("PICKY_OLLAMA_KEEP_ALIVE", "24h"),
            "options": {"temperature": 0.9, "top_p": 0.95, "num_ctx": local_llm.NUM_CTX, "num_predict": 200},
            "messages": [{"role": "system", "content": system}, {"role": "user", "content": user}]}

    async def make():
        async with httpx.AsyncClient(timeout=timeout) as c:
            r = await c.post(f"{local_llm.OLLAMA}/api/chat", json=body)
            r.raise_for_status()
            return r.json()["message"]["content"]

    async def go():
        with ollama_gate.priority("low"):
            return await asyncio.wait_for(ollama_gate.call(make), timeout)
    out = json.loads(asyncio.run(go()))
    if not isinstance(out, dict):
        raise ValueError("not an object")
    return out


def write(kind: str, post: str, timeout: float = LLM_TIMEOUT_S * 2, llm=None, rng=None,
          only: str | None = None, call_timeout: float = LLM_TIMEOUT_S) -> tuple[dict | None, list[dict]]:
    """({"bit", "intro", "reveal"} or None, every attempt with its verdict). At most 2 model calls, within `timeout`."""
    llm = llm or _llm
    avoid = recent()
    tries: list[dict] = []
    t_end = time.monotonic() + timeout
    for _ in range(2):
        left = t_end - time.monotonic()
        if left < 10:
            tries.append({"why": "no-time"})
            break
        try:
            ids = [only] if only in BITS else offer(avoid, rng)
            d = llm(SYSTEM, _prompt(kind, post, ids), _schema(ids), min(call_timeout, left))
        except Exception as e:  # noqa: BLE001 - timeout, gate, HTTP, bad JSON: no bit
            tries.append({"why": f"model:{type(e).__name__}"})
            continue
        draft = {k: str(d.get(k) or "").strip() for k in ("bit", "intro", "reveal")}
        why = screen(draft["bit"], draft["intro"], draft["reveal"], post, [] if only else avoid)
        if not why and draft["bit"] not in ids:
            why = "not-offered"
        tries.append({**draft, "why": why or "ok"})
        if not why:
            return draft, tries
    return None, tries


# --- making it: voice + video ----------------------------------------------------------------------------------------

def render(bit: str, intro: str, reveal: str, timeout: float, patient: bool = False) -> tuple[bytes | None, str]:
    """(the bit's own HyperFrames clip or None, why). The guest voice says `intro`, Picky says `reveal`; the prop
    comes off just before the reveal. Same live / memory guards as every clip (voice.*)."""
    import voice
    t_end = time.monotonic() + timeout
    with tempfile.TemporaryDirectory(prefix="picky-bit-") as d:
        k = Path(d)
        if patient:  # a preview: wait for Higgs' room like a post does (voice._room_for), outside the voice's own cap
            t_end += voice.HIGGS_WAIT_S
        why, off = voice.bit_audio(BITS[bit]["voice"], intro, reveal, k, timeout=min(timeout * 0.5, voice.GAG_ARM_TIMEOUT),
                                   wait=patient)
        if why != "ok":
            return None, f"voice:{why}"
        left = t_end - time.monotonic()
        if left < 20:
            return None, "no-time"
        try:
            text = " ".join(t for _, _, t in json.loads((k / "times.json").read_text()))
        except (OSError, ValueError, TypeError):
            text = f"{intro} {reveal}"
        mp4, why = voice.hf_video(k, text, text, "", timeout=left, wall=left,
                                  gag={"prop": BITS[bit]["prop"], "off": off})
        return (mp4, "ok") if mp4 else (None, f"video:{why}")


def _log(**fields) -> None:
    try:
        import group_outbox
        group_outbox.log_event("auto-bit", **fields)
    except Exception:  # noqa: BLE001 - logging never breaks a post
        pass


def at_post(kind: str, post: str, mp4: bytes, deadline: float | None, started: float) -> tuple[bytes, dict]:
    """Called by voice.maybe_clip with the post's HyperFrames video, when no hand-armed cold open played.
    Returns (the video to send, what happened for the outbox log). Never raises; any failure = `mp4` as it was."""
    try:
        m = mode()
        if m == "off":
            return mp4, {"auto_bit": "off"}
        if not due():
            tick(False)
            return mp4, {"auto_bit": "not-due"}
        if m == "preview":
            why = spawn_preview(kind, post, mp4)
            tick(False)  # the preview job spends the budget itself once the bit is made
            _log(mode=m, kind=kind, outcome=why)
            return mp4, {"auto_bit": f"preview-{why}"}
        import voice
        left = BIT_BUDGET_S
        worst = voice.HF_WAIT_S + voice.HF_VIDEO_TIMEOUT  # the post's own worst case: a bit never pushes past it
        left = min(left, worst - (time.monotonic() - started))
        if deadline is not None:
            left = min(left, deadline - time.time() - voice.HF_SEND_MARGIN_S - voice.GAG_SPLICE_TIMEOUT)
        if left < BIT_MIN_S:
            tick(False)
            _log(mode=m, kind=kind, outcome="no-time", left=round(left))
            return mp4, {"auto_bit": "no-time"}
        out, info = make(kind, post, mp4, left)
        tick(info.get("outcome") == "played", info.get("bit"))
        _log(mode=m, kind=kind, **info)
        return out, {"auto_bit": info["outcome"]}
    except Exception as e:  # noqa: BLE001 - the bit never blocks a post
        _log(mode="?", kind=kind, outcome=f"error:{type(e).__name__}")
        return mp4, {"auto_bit": "error"}


def make(kind: str, post: str, mp4: bytes, budget: float, llm=None, only: str | None = None,
         patient: bool = False, draft: dict | None = None) -> tuple[bytes, dict]:
    """Write, screen, voice, render and splice one bit in front of `mp4` within `budget` s.
    (the spliced video, {"outcome": "played", ...}) or (`mp4` untouched, {"outcome": <why not>, ...}). `patient` (a
    preview, nobody waiting): the model may wait longer for the shared low slot, the voice for room. `draft`: reuse
    lines already written and screened (a retry)."""
    import voice
    t_end = time.monotonic() + budget
    tries: list = []
    if not draft:  # a retry reuses the lines it already wrote and screened
        draft, tries = write(kind, post, timeout=min(LLM_TIMEOUT_S * (6 if patient else 2), budget / 2), llm=llm,
                             only=only, call_timeout=LLM_TIMEOUT_S * (3 if patient else 1))
    info: dict = {"tries": tries}
    if not draft:
        return mp4, info | {"outcome": "rejected" if any(t.get("bit") for t in tries) else "model-failed"}
    info |= draft
    left = t_end - time.monotonic() - voice.GAG_SPLICE_TIMEOUT
    if left < 40:
        return mp4, info | {"outcome": "no-time"}
    gag, why = render(draft["bit"], draft["intro"], draft["reveal"], left, patient=patient)
    if not gag:
        return mp4, info | {"outcome": why}
    out, why = voice.splice_front(gag, mp4)
    return (out, info | {"outcome": "played"}) if why == "ok" else (mp4, info | {"outcome": f"splice:{why}"})


# --- preview mode: Charlie gets it first ------------------------------------------------------------------------------

def spawn_preview(kind: str, post: str, mp4: bytes) -> str:
    """Start the preview job detached (its own session) so the post never waits. "started" | "failed"."""
    import subprocess
    try:
        d = Path(tempfile.mkdtemp(prefix="picky-bitprev-"))
        (d / "post.mp4").write_bytes(mp4)
        (d / "job.json").write_text(json.dumps({"kind": kind, "post": post}))
        log = open(d / "preview.log", "wb")
        subprocess.Popen([sys.executable, "-I", str(Path(__file__).resolve()), "preview", str(d)],
                         stdin=subprocess.DEVNULL, stdout=log, stderr=log, start_new_session=True,
                         cwd=str(Path(__file__).resolve().parent))
        _pending(True)
        return "started"
    except Exception:  # noqa: BLE001
        return "failed"


def preview_job(d: Path, send: bool = True) -> dict:
    """The detached half of preview mode: make the bit + post video, stage it and DM it to Charlie. Spends the
    budget only once a bit is made. Cleans up its temp dir."""
    import shutil
    try:
        job = json.loads((d / "job.json").read_text())
        mp4 = (d / "post.mp4").read_bytes()
        out, info = make(job["kind"], job["post"], mp4, BIT_BUDGET_S * 2, patient=True)
        for wait in PREVIEW_WAITS:  # nobody is waiting on a preview: blocked by memory or a member text = try later
            if not BLOCKED.search(info["outcome"]):
                break
            _log(mode="preview", kind=job["kind"], outcome=info["outcome"], retry_in=wait)
            _sleep(wait)
            _pending(True)
            out, info = make(job["kind"], job["post"], mp4, BIT_BUDGET_S * 2, patient=True,
                             draft={k: info[k] for k in ("bit", "intro", "reveal")} if info.get("bit") else None)
        if info["outcome"] == "played":
            tick(True, info["bit"])
            path = stage(out, info["bit"])
            info["sent"] = send_preview(job["kind"], info, out) if send else "skipped"
            info["staged"] = str(path)
        _log(mode="preview", kind=job["kind"], **info)
        return info
    finally:
        _pending(False)
        shutil.rmtree(d, ignore_errors=True)


BLOCKED = re.compile(r"^(voice|video):(low-memory|live)$|^model-failed$")  # model-failed: the low slot was busy


def _sleep(s: float) -> None:  # tests swap it out
    time.sleep(s)


def stage(mp4: bytes, bit: str) -> Path:
    STAGE.mkdir(parents=True, exist_ok=True)
    p = STAGE / f"bit-{time.strftime('%Y%m%d-%H%M%S')}-{bit}.mp4"
    p.write_bytes(mp4)
    return p


def preview_text(kind: str, info: dict) -> str:
    return (f"Bit preview (the group got the {kind} post without it): {BITS[info['bit']]['name']}.\n"
            f"\"{info['intro']}\" / \"{info['reveal']}\"\n"
            "Tell Claude \"picky bits on\" to let these go out, or \"picky bits off\" to stop them.")


def _notifier():
    import importlib.util
    spec = importlib.util.spec_from_file_location("delegate_watchdog", NOTIFIER)
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    return mod


def preview_to() -> str:
    """Charlie's handle: PICKY_BITS_PREVIEW_TO, else STATE's "preview_to", else the delegate notifier's recipient (the
    same one picky-night texts). Never in this public repo."""
    h = os.environ.get("PICKY_BITS_PREVIEW_TO") or _state().get("preview_to")
    if not h:
        try:
            h = _notifier().RECIPIENT
        except Exception:  # noqa: BLE001
            h = ""
    return str(h or "")


def send_preview(kind: str, info: dict, mp4: bytes) -> str:
    """Picky DMs Charlie the text + video through his own outbox (the watcher's normal DM send). Falls back to the
    delegate notifier (text only) when the DM can't be queued."""
    import base64

    import group_outbox
    to = preview_to()
    team = group_outbox.member_handles().get(group_outbox.norm_handle(to)) if to else None
    text = preview_text(kind, info)
    r = "unmapped"
    if team:
        r = group_outbox.post_dm(team, to, [text], key=f"bitpreview:{int(time.time())}:{info['bit']}",
                                 video=base64.b64encode(mp4).decode())
    if r == "queued":
        return "dm"
    return "notify" if _notify(text) else f"failed:{r}"


def _notify(text: str) -> bool:
    """The delegate watchdog's sender (what picky-night's texts use), text only."""
    try:
        return bool(_notifier()._send_imessage(text))
    except Exception:  # noqa: BLE001
        return False


# --- CLI --------------------------------------------------------------------------------------------------------------

def main(argv: list[str]) -> int:
    import argparse
    ap = argparse.ArgumentParser(description="Picky's own bits: mode / status / sample / preview")
    sub = ap.add_subparsers(dest="cmd", required=True)
    m = sub.add_parser("mode")
    m.add_argument("mode", choices=[*MODES, "status"])
    sub.add_parser("status")
    s = sub.add_parser("sample", help="write + render one bit in front of a post video (no budget, no DM)")
    s.add_argument("--kind", required=True)
    s.add_argument("--post", required=True)
    s.add_argument("--video", required=True, help="the post's HyperFrames mp4")
    s.add_argument("--out", required=True)
    s.add_argument("--bit", choices=list(BITS))
    p = sub.add_parser("preview")
    p.add_argument("dir")
    a = ap.parse_args(argv)
    if a.cmd == "preview":
        print(json.dumps(preview_job(Path(a.dir)), default=str))
        return 0
    if a.cmd == "sample":
        out, info = make(a.kind, a.post, Path(a.video).read_bytes(), BIT_BUDGET_S * 3, only=a.bit, patient=True)
        if info["outcome"] == "played":
            Path(a.out).write_bytes(out)
        print(json.dumps(info, default=str))
        return 0 if info["outcome"] == "played" else 1
    if a.cmd == "mode" and a.mode != "status":
        set_mode(a.mode)
    d = _state()
    env = os.environ.get("PICKY_BITS", "")
    since = d.get("since")
    left = 0 if not isinstance(since, (int, float)) else max(0, every() - 1 - int(since))
    nxt = "the next voice post can carry one" if left == 0 else f"{left} more voice post{'s' * (left > 1)} until the next"
    print(f"Picky bits: {mode()}" + (f" (PICKY_BITS={env} overrides the file)" if env.strip().lower() in MODES else "")
          + f", about 1 in {every()} voice posts; {nxt}.")
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
