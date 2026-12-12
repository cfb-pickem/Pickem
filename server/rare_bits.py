"""
Rare running bits: a bit Picky may use at most once per N days across ALL of
his output (group texts, DMs, posts). Charlie, 2026-11-15, on the Blinkstradamus
milk story: "you're overdoing the milk ... it's like a once a month joke."

  available(bit)        the budget is free (no use in the last N days)
  mentions(bit, text)   the text uses the bit (its word list)
  spend(bit)            record a use (call when a reply that mentions it is SENT)

State is a tiny private file (bit -> last-used unix time), atomic writes:
/Users/Agent/cfb-pickem-private/picky_bits_state.json (PICKY_BITS_STATE overrides,
so tests and exams never spend the live budget).

Add a bit to BITS to ration it (the Ackbar nemesis bit could get its own rate
later; it isn't rationed today).

ARMED ONE-SHOT BITS (Charlie 2026-12-03, TG's "hot raspy female voice" ask): a joke armed for ONE member that
rides the end of Picky's next league-GROUP answer to that member, then disarms for good. Never in DMs, the site,
extra groups, tests or code-refusal lanes (jailbreak / privacy / picks-hidden replies return before the hook,
so the bit just waits for the next real answer). The answer goes out unchanged with the line appended after it;
the line is one of the hand-written lines at random (never the model), and if a fact guard would touch it
the bit stays armed and the reply goes out without it.

State: /Users/Agent/cfb-pickem-private/picky_armed_bits.json (next to the budget file, so PICKY_BITS_STATE
overrides move it too; PICKY_ARMED_BITS overrides it alone). One entry per bit:
  {"tg_horny": {"team": "TG", "lines": ["...", "..."], "armed": true, "fired_at": null, "line": null}}

Arm one from the shell (team = the member's team name in picky_group_members.json; lines <= 120 chars):
  python3 -I server/rare_bits.py arm tg_horny --team TG --line "also tg, ..." --line "..."
  python3 -I server/rare_bits.py list
  python3 -I server/rare_bits.py disarm tg_horny
"""

from __future__ import annotations

import json
import os
import random
import re
import tempfile
import time
from pathlib import Path
try:
    import leagues  # multi-league: which house bits this league gets
except ImportError:  # run as a script under -I without the server dir on sys.path: league 1, every bit on
    leagues = None

STATE = Path(os.environ.get("PICKY_BITS_STATE", "/Users/Agent/cfb-pickem-private/picky_bits_state.json"))
ARMED = Path(os.environ.get("PICKY_ARMED_BITS", str(STATE.parent / "picky_armed_bits.json")))
ARMED_MAX = 120
DAY = 86400

BITS = {
    # Blinkstradamus: girls in a top-off Jeep yelled "NICE MILK FREAK" at him while he held a carton
    "milk": {"every_days": 30,
             "rx": re.compile(r"\b(milk\w*|cartons?|dairy|jeeps?|freak\w*|two percent|skim|lactose)\b", re.I)},
    # Charlie 2026-11-30: independents are the best conference, conference teams are suckers who should go
    # independent. Free on a conference / independents ask (chat.indy_note); otherwise at most once per 2 hours.
    "indy": {"every_days": 2 / 24,
             "rx": re.compile(r"\bsuckers?\b|\bgo(es|ing)? (indy|independent)\b|\bbest conference\b", re.I)},
    # Voice notes (voice.py, Charlie 2026-12-02): one spoken clip per 3 days at most. No words: voice.maybe_clip
    # checks and spends it, note_sent never does.
    "voice": {"every_days": 3, "rx": re.compile(r"(?!)")},
    # Bowl trivia (bowl_trivia.py, Charlie 2026-12-09): a card fact after a reply that names one of this season's
    # bowls, at most once per 6 h. No words: bowl_trivia spends it. (The live game quiz is bowl_quiz.py's own lock.)
    "bowl_tail": {"every_days": 6 / 24, "rx": re.compile(r"(?!)")},
}


def _read() -> dict:
    try:
        d = json.loads(STATE.read_text())
        return d if isinstance(d, dict) else {}
    except (OSError, ValueError):
        return {}


def last_used(bit: str) -> float | None:
    v = _read().get(bit)
    return float(v) if isinstance(v, (int, float)) else None


def available(bit: str, now: float | None = None) -> bool:
    if leagues and not leagues.bit("member_bits"):  # league 1's house bit (leagues.py)
        return False
    now = time.time() if now is None else now
    t = last_used(bit)
    return t is None or now - t >= BITS[bit]["every_days"] * DAY


def mentions(bit: str, text: str) -> bool:
    return bool(BITS[bit]["rx"].search(text or ""))


def _write(path: Path, d: dict, indent: int | None = None) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    fd, tmp = tempfile.mkstemp(dir=path.parent, prefix=".bits-", suffix=".json")
    with os.fdopen(fd, "w") as f:
        json.dump(d, f, indent=indent)
    os.chmod(tmp, 0o600)
    os.replace(tmp, path)


def spend(bit: str, now: float | None = None) -> None:
    d = _read()
    d[bit] = time.time() if now is None else now
    _write(STATE, d)


def note_sent(text: str) -> list[str]:
    """Call with every reply/post actually sent: spends each bit it uses."""
    used = [b for b in BITS if mentions(b, text)]
    for b in used:
        spend(b)
    return used


# ---- armed one-shot bits (see the module docstring) ----

def _armed() -> dict:
    try:
        d = json.loads(ARMED.read_text())
        return d if isinstance(d, dict) else {}
    except (OSError, ValueError):
        return {}


def arm(name: str, team: str, lines: list[str]) -> dict:
    lines = [ln.strip() for ln in lines if ln and ln.strip()]
    if not team or not lines or any(len(ln) > ARMED_MAX for ln in lines):
        raise ValueError(f"need a team and 1+ lines of at most {ARMED_MAX} chars")
    d = _armed()
    d[name] = {"team": team, "lines": lines, "armed": True, "fired_at": None, "line": None}
    _write(ARMED, d, 1)
    return d[name]


def disarm(name: str, line: str | None = None, now: float | None = None) -> None:
    d = _armed()
    if name in d:
        d[name].update(armed=False, fired_at=time.time() if now is None else now, line=line)
        _write(ARMED, d, 1)


def armed_for(team: str | None) -> tuple[str, list[str]] | None:
    """(bit name, its lines) for the first bit armed for this team, else None."""
    if not team:
        return None
    for name, b in _armed().items():
        if isinstance(b, dict) and b.get("armed") and b.get("team") == team and b.get("lines"):
            return name, [str(x) for x in b["lines"]]
    return None


def armed_tail(reply: str, team: str | None, check=None, rng=random) -> str:
    """`reply` with the team's armed one-shot line appended (then disarmed), else `reply` unchanged.
    `check(line) -> line`: the caller's guards; if they change the line the bit stays armed. Fails open."""
    if leagues and not leagues.bit("member_bits"):  # league 1's house bit (leagues.py)
        return reply
    try:
        got = armed_for(team) if reply and reply.strip() else None
        if not got:
            return reply
        name, lines = got
        line = rng.choice(lines)
        if len(line) > ARMED_MAX or (check is not None and check(line) != line):
            return reply
        disarm(name, line)
        sep = "" if reply.rstrip().endswith((".", "!", "?")) else "."
        return f"{reply.rstrip()}{sep} {line}"
    except Exception:  # noqa: BLE001 - the bit never blocks a reply
        import logging
        logging.getLogger("picky.rare_bits").warning("armed_tail failed", exc_info=True)
        return reply


if __name__ == "__main__":
    import argparse
    ap = argparse.ArgumentParser(description="arm / list / disarm one-shot member bits")
    sub = ap.add_subparsers(dest="cmd", required=True)
    a = sub.add_parser("arm")
    a.add_argument("name")
    a.add_argument("--team", required=True)
    a.add_argument("--line", action="append", required=True)
    sub.add_parser("list")
    x = sub.add_parser("disarm")
    x.add_argument("name")
    args = ap.parse_args()
    if args.cmd == "arm":
        print(json.dumps(arm(args.name, args.team, args.line), indent=1))
    elif args.cmd == "disarm":
        disarm(args.name)
        print(f"disarmed {args.name}")
    else:
        print(json.dumps(_armed(), indent=1))
