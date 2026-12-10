#!/usr/bin/env python3
"""Picky's invite to the league group for Picky's Losers Casino.

NOT SENT until Charlie says so (2026-12-10: "once Charlie has verified it, Picky
will post an invite"). Goes through Picky's normal group path
(server/group_outbox.post: kill switch, group detection, daily cap, coach,
outbox -> watcher -> Picky's own Messages).

    python3 tools/casino/send-invite.py           # show the text, queue nothing
    python3 tools/casino/send-invite.py --send    # queue it for the group (once; the key dedupes)

A preview never calls post(): a dry-run post would burn the once-only key.
"""
import sys
from pathlib import Path

INVITE = ("Since you guys like gambling with Picky so much, I'd like to invite you to "
          "Picky's Loser Casino. Playoff teams need not apply. "
          "https://cfb-pickem.github.io/Pickem/casino.html")
ONCE = "casino-invite-2026"  # group_outbox once-only id


def main() -> int:
    print(f"{len(INVITE)} chars:\n  {INVITE}")
    if "--send" not in sys.argv[1:]:
        print("preview only, nothing queued (add --send to post it)")
        return 0
    sys.path.insert(0, "/Users/Agent/cfb-pickem/server")
    import group_outbox
    res = group_outbox.post("announce", [INVITE], key=ONCE)
    print("group_outbox.post ->", res)
    return 0 if res in ("queued", "dup") else 1


if __name__ == "__main__":
    sys.exit(main())
