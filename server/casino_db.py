"""Which database the casino lives in, for the programs on this Mac (docs/casino.md, "Its own database").

cfb-pickem-private/casino_home.json = {"url", "ref", "key", "anon"}: the address, the project, the keychain name of its
service key and its public key. No file = the casino is in football's database. tools/casino/home.sh writes and removes
it when the casino moves, and it's read on every call, so nothing needs a restart. The casino's database also has
football's teams, games and seeds (a minute old at most), so one casino read never touches football's.
"""
from __future__ import annotations

import json
import os
import subprocess
from pathlib import Path

FILE = Path(os.environ.get("PICKY_CASINO_HOME", Path.home() / "cfb-pickem-private" / "casino_home.json"))
_keys: dict[str, str] = {}


def home() -> dict | None:
    try:
        d = json.loads(FILE.read_text())
        return d if d.get("url") and d.get("key") else None
    except (OSError, ValueError):
        return None


def rest() -> str:
    h = home()
    return (h["url"] if h else "https://vopdioszofwdkwnujtiq.supabase.co") + "/rest/v1"   # no import chat: the promo texts run without Picky's brain


def anon() -> str:
    h = home()
    if h:
        return h["anon"]
    import chat
    return chat.SUPABASE_ANON


def key() -> str | None:
    """The service key of the database the casino is in, or None."""
    h = home()
    k = None if h else os.environ.get("SUPABASE_SERVICE_KEY")
    if k:
        return k
    name = h["key"] if h else "CFB_PICKEM__SUPABASE_SERVICE_KEY"
    if not _keys.get(name):
        try:
            _keys[name] = subprocess.run(["security", "find-generic-password", "-a", "drake", "-s", name, "-w"],
                                         capture_output=True, text=True, timeout=10).stdout.strip()
        except (OSError, subprocess.TimeoutExpired):
            return None
    return _keys[name] or None
