"""
New Year's Day hangover (Charlie, 2026-12-13): Picky partied in Aruba on New Year's Eve (midnight there = 10 PM CT), so
on New Year's Day he's hungover all day: sunglasses on, groggy, dramatic about noise. Flavor ONLY. Plain code, no
model call, nothing in the prompt changes.

  - flavor(text, where) runs LAST on everything Picky sends (humanize.reply for member replies after line_rail and
    the bowl-trivia rail; humanize.texts for outbox posts). It adds one short groggy opener and/or closer from the
    banks below and calms "!" down to ".". It never touches the reply's words, numbers, names, lines, links or quotes,
    so every fact and pick stays exactly what the brain + rails produced. The banks hold no digits and no team or
    member names (test_hangover.py checks that).
  - Window: Jan 1 05:00 CT until Jan 2 00:00 CT, every year (before 05:00 he's still at the party). Auto-off.
  - Never in side processes (live_flag.is_side(): exams, replays, evals) or the test suite (alltests.sh sets
    PICKY_HANGOVER=off).
  - Skipped: Chinese replies, the raw-markup fallback line, empty text, and the "holiday" outbox kind (the hungover
    morning post is already written hungover).

Override (one file, cfb-pickem-private/PICKY_HANGOVER, or env PICKY_HANGOVER): "on" forces it, "off" kills it.
  hangover.py status | demo "some reply"
"""

from __future__ import annotations

import datetime as dt
import hashlib
import os
import re
import sys
import zoneinfo
from collections import deque
from pathlib import Path

CT = zoneinfo.ZoneInfo("America/Chicago")
PRIVATE = Path(os.environ.get("PICKY_PRIVATE_DIR", "/Users/Agent/cfb-pickem-private"))
FLAG_FILE = PRIVATE / "PICKY_HANGOVER"
START_HOUR = 5          # Jan 1, 05:00 CT: the party's over, the headache starts
SKIP_KINDS = ("holiday",)
RAW_FALLBACK = "My brain glitched on that one. Ask me again."  # humanize.RAW_FALLBACK (no import: humanize imports us)

OPENERS = (
    "Ugh. Sunglasses on.",
    "Not so loud.",
    "Morning. Barely.",
    "Whispering this, my head is killing me.",
    "Okay. Gently.",
    "Who turned the sun up?",
    "I'm up. Mostly.",
    "Please type quieter.",
    "Ice pack on. Here goes.",
    "Never again. Anyway.",
    "Hold on, the room is spinning. Okay.",
    "Inside voice, please.",
    "Every text feels like a marching band today.",
    "Brain at half power. Still enough for this.",
    "Shh. Shhh.",
    "Face down in the sand, but I'm here.",
    "Somebody close the blinds.",
    "Too bright. Way too bright.",
    "Aruba won last night. My head lost.",
    "Talking slow today.",
    "Water first. Okay.",
    "I can hear my own eyelids.",
    "Ow. Fine.",
    "Gimme a second. Okay.",
)
CLOSERS = (
    "Now let me die in peace.",
    "Wake me for kickoff.",
    "Going back under the ice pack.",
    "Don't text me in all caps today.",
    "Water. I need water.",
    "No more confetti. Ever.",
    "If anyone needs me, I'm horizontal.",
    "Lowercase only today, please.",
    "Never letting me be the ball drop again.",
    "Sunglasses stay on.",
    "That's all I've got. Nap time.",
    "Keep it down out there.",
    "Somebody turn the ocean down.",
    "I'm blaming the steel drums.",
    "Brb, lying on the cool part of the floor.",
    "No refs, no whistles, no noise.",
)

MORNING_ONLY = {"Morning. Barely.", "Who turned the sun up?", "Too bright. Way too bright.", "Somebody close the blinds."}

_CJK = re.compile(r"[　-〿㐀-鿿＀-￯]")
_PROTECT = re.compile(r"```[\s\S]*?```|`[^`\n]*`|https?://\S+|www\.\S+|\"[^\"\n]*\"|“[^”\n]*”")
_BANG = re.compile(r"!+(?=\s|$)")
_recent: deque = deque(maxlen=8)  # this process's last lines used (the sidecar is long-running): no quick repeats


def _override() -> str:
    v = os.environ.get("PICKY_HANGOVER", "").strip().lower()
    if not v:
        try:
            v = FLAG_FILE.read_text().strip().lower()
        except OSError:
            v = ""
    return v if v in ("on", "off") else ""


def active(now: dt.datetime | None = None) -> bool:
    """True on New Year's Day from 05:00 CT to midnight CT (or as the override says)."""
    o = _override()
    if o:
        return o == "on"
    try:  # exams, replays, evals and side sidecars score Picky's real words: never the costume
        import live_flag
        if live_flag.is_side():
            return False
    except Exception:  # noqa: BLE001
        pass
    t = (now or dt.datetime.now(CT)).astimezone(CT)
    return t.month == 1 and t.day == 1 and t.hour >= START_HOUR


def _calm(text: str) -> str:
    """'!' -> '.' outside links, code and quotes: too hungover to shout."""
    kept: list[str] = []

    def mask(m: re.Match) -> str:
        kept.append(m.group(0))
        return f"\x00{len(kept) - 1}\x00"

    out = _BANG.sub(".", re.sub(r"\?!+", "?", _PROTECT.sub(mask, text)))
    return re.sub(r"\x00(\d+)\x00", lambda m: kept[int(m.group(1))], out)


def _pick(bank: tuple, h: int, hour: int = 9) -> str:
    if hour >= 12:  # "Morning. Barely." at 8 PM reads wrong
        bank = tuple(x for x in bank if x not in MORNING_ONLY)
    for i in range(len(bank)):
        line = bank[(h + i) % len(bank)]
        if line not in _recent:
            _recent.append(line)
            return line
    return bank[h % len(bank)]


def flavor(text, where: str = "", now: dt.datetime | None = None):
    """The text with Picky's hangover on it (see the module doc), or the text unchanged."""
    if not isinstance(text, str) or not text.strip() or not active(now):
        return text
    if _CJK.search(text) or text.strip() == RAW_FALLBACK:
        return text
    if where.startswith("outbox:") and where.split(":", 1)[1] in SKIP_KINDS:
        return text
    h = int(hashlib.sha1(f"{where}|{text}".encode()).hexdigest(), 16)
    body = _calm(text.strip())
    mode = h % 10  # 0-5 opener, 6-8 closer, 9 both
    hour = (now or dt.datetime.now(CT)).astimezone(CT).hour
    opener = _pick(OPENERS, h // 10, hour) if mode <= 5 or mode == 9 else ""
    closer = _pick(CLOSERS, h // 7, hour) if mode >= 6 else ""
    out = body
    if opener:
        out = f"{opener} {out}" if "\n" not in body else f"{opener}\n{out}"
    if closer:
        out = f"{out} {closer}" if "\n" not in body else f"{out}\n{closer}"
    return out


def texts(items, where: str = "", now: dt.datetime | None = None):
    """flavor() on the FIRST text of an outbox post only (one groggy touch per post)."""
    if not isinstance(items, list) or not items:
        return items
    return [flavor(items[0], where, now)] + list(items[1:])


if __name__ == "__main__":
    if len(sys.argv) > 1 and sys.argv[1] == "demo":
        print(flavor(" ".join(sys.argv[2:]) or "Ohio State is -7.5 against Texas. Kickoff 3:30 CT!", "dm",
                     now=dt.datetime(2027, 1, 1, 10, tzinfo=CT)))
    else:
        print(f"active now: {active()} (override: {_override() or 'none'}; window Jan 1 {START_HOUR:02d}:00-24:00 CT)")
