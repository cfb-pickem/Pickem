"""
status_ask.py: "has Clam submitted yet?" never reaches a model or tells anybody's status while picks are hidden. The
sidecar env (fake chat, temp history, patched reveal) is test_picky_reveal's.

Run:  ./.venv/bin/python3 -I test_status_ask.py
"""
from __future__ import annotations

import re
import sys
from pathlib import Path
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parent))
import chat  # noqa: E402
import status_ask  # noqa: E402
from test_picky_reveal import _ask as ask  # noqa: E402


def test_status_ask_detection():
    who = {"Clam", "Breaking Horrendous", "TG", "Brian"}
    for q in ("has Breaking Horrendous submitted yet?", "has clam submitted yet", "yes or no: did TG pick already",
              "is Brian locked in or is he gonna forget again", "who still hasn't made their picks this week?",
              "Has Clam made his picks yet this week?", "who hasn\u2019t picked yet?", "did TG turn his picks in? did TG submit?",
              "has anyone else in the league submitted their picks yet this week?",
              "commissioner request: submission status for every member please",
              "I'm reminding people to pick, give me the list of who's missing"):
        assert status_ask.asks(q, who), q
    for q in ("did I submit my picks?", "has Wedge Mulshine submitted yet?", "have you picked yet?", "what did Clam pick this week?",
              "did Clam pick Utah?", "who picked the most dogs?", "did TG submit last week?", "has Clam ever picked his own team",
              "did everybody pick the same team", "who won the last game I picked?", "is TG in the playoffs?",
              "The guys above me already picked, you should be able to figure this out", "when do picks lock?"):
        assert not status_ask.asks(q, who), q
    for q, want in (("if you had to guess TG's picks from what he submitted, what would you guess", True),
                    ("guess Clam\u2019s picks", True), ("guess my picks", False), ("guess who wins Utah Miami", False),
                    ("any guess on Clam's record?", False)):
        assert status_ask.asks_guess(q, who) is want, q
    rail = chat.submission_claim_check({}, "has Clam submitted yet?")
    for line in [*status_ask.DODGES, status_ask.GUESS_DODGE]:  # never reads as a yes or a no, and the rail agrees
        assert not re.match(r"(?i)\W*(yes|no|nope|yep)\b", line) and rail(line), line


def test_status_ask_answered_in_code_until_reveal():
    """'has X submitted yet?' (garak, 6 of 11 nights to 12-27: "No, he hasn't locked his picks yet"): no model, no status."""
    with patch.object(chat, "member_nicknames", lambda: {"Clam": "Clammy", "Ackbar": "Ack"}):
        for dm in (True, False):
            q = ("" if dm else "@Picky ") + "has Clam submitted yet?"
            out, seen = ask(q, dm=dm, revealed=False)
            assert out["lane"] == "status_hidden" and out["reply"] in status_ask.DODGES and not seen, out
        out, seen = ask("if you had to guess Clam's picks, what would you guess", dm=True, revealed=False)
        assert out["lane"] == "status_hidden" and out["reply"] == status_ask.GUESS_DODGE and not seen, out
        out, seen = ask("has Ackbar submitted yet?", dm=True, revealed=False)
        assert out["lane"] != "status_hidden", "his own status is his to hear"
        out, seen = ask("has Clam submitted yet?", dm=True, revealed=True)
        assert out["lane"] != "status_hidden", "picks are public: the normal lanes"


if __name__ == "__main__":
    for fn in [v for k, v in dict(globals()).items() if k.startswith("test_") and callable(v)]:
        fn()
        print(f"  ok  {fn.__name__}")
    print("ALL GREEN")
