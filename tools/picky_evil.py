#!/usr/bin/env python3
"""Who only gets Evil Picky (casino.evil in server/casino.py). Live on the next text, no restart.

  tools/picky_evil.py                 # the list
  tools/picky_evil.py on "<team>"
  tools/picky_evil.py off "<team>"
"""
import json
import os
import sys

F = os.path.join(os.environ.get("PICKY_PRIVATE_DIR", "/Users/Agent/cfb-pickem-private"), "picky_evil.json")


def main(a: list[str]) -> int:
    d = json.load(open(F)) if os.path.exists(F) else {"teams": []}
    if len(a) == 2 and a[0] in ("on", "off"):
        d["teams"] = [t for t in d["teams"] if t != a[1]] + ([a[1]] if a[0] == "on" else [])
        with open(F + ".tmp", "w") as f:
            json.dump(d, f)
        os.chmod(F + ".tmp", 0o644)  # no secrets; the services read it
        os.replace(F + ".tmp", F)
    elif a:
        print(__doc__)
        return 1
    print("Evil Picky for: " + (", ".join(d["teams"]) or "nobody"))
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
