"""Which league a Picky request belongs to (multi-league, docs/multi-league.md).

Picky started as one league's bot. This module is the one place that knows there can be more:

  * the registry: a PRIVATE file (cfb-pickem-private/leagues/leagues.json, never this public repo) listing each
    league Picky serves: its Supabase leagues.id, its group chat(s), its members file (handle -> team, the same
    shape as picky_group_members.json), which of the house bits it gets, and rule overrides;
  * CURRENT: the league of the request being answered (a contextvar, so concurrent asks don't mix). The group
    sidecar sets it from the chat a text came from (or the sender's handle in a DM), the site's chat box from the
    league the page is on. Default: league 1, today's league;
  * scope(): the league filter every Supabase read of a league-scoped table goes through.

Zero behavior change until the operator turns it on: with no registry file, or "enabled": false in it, every
request is league 1, no read gets a league filter (so this code runs fine before the migrations are applied),
and every house bit is on exactly as before. Turn it on only after supabase/migrations/*_leagues*.sql are live.

League 1 keeps everything that is his league's: the Dear Leader rider, the member bits (milk, nemesis, the
burn book ...), the casino, slots, blackjack, the playoff autopilot. A new league starts with none of them:
a neutral Picky with the same brain, the same rails and that league's own members and rules.
"""
from __future__ import annotations

import contextlib
import contextvars
import json
import os
import re
import time
from dataclasses import dataclass, field
from pathlib import Path

PRIVATE = Path(os.environ.get("PICKY_PRIVATE_DIR", "/Users/Agent/cfb-pickem-private"))
REGISTRY_FILE = Path(os.environ.get("PICKY_LEAGUES_FILE", str(PRIVATE / "leagues" / "leagues.json")))
LEGACY_MEMBERS_FILE = Path(os.environ.get("PICKY_GROUP_MEMBERS", str(PRIVATE / "picky_group_members.json")))

# Everything that is specific to league 1 today. A league gets a bit only if its registry entry lists it
# ("bits": [...]) or says "house_bits": true (league 1's default).
HOUSE_BITS = frozenset({
    "dear_leader",      # chat.LEADER_RIDER, the leader's reverence + charlie_nice
    "member_bits",      # named-member running bits (milk, nemesis, land-ack, armed one-shots)
    "burn_book",        # roast material from the league's own history
    "member_memory",    # what members said before, callbacks to old exchanges
    "opinions",         # Picky's house opinions and takes (Bo Nix, Notre Dame, independents, Kelly, hot takes)
    "dm_memes",         # GIFs after flagged members' DMs
    "beef",             # TEMP beef mode
    "casino",           # the Losers Casino (league-1 tables, wallets keyed by user)
    "slots",            # let the slots decide + the jackpot meter
    "blackjack",        # the Pit tiebreaker
    "playoffs",         # seeds, the playoff autopilot, playoff race lanes
    "picky_player",     # Picky's own picks as an exhibition team
    "group_posts",      # scheduled posts, nudges, bowl quiz, voice posts
})
# league-scoped tables (supabase/migrations/20261212130000_leagues.sql); shared ones (all_games, logos ...) aren't here
SCOPED_TABLES = ("teams", "picks", "playoffs", "playoff_autopilot", "playoff_autopilot_log", "reveal_overrides",
                 "slots_jackpot", "blackjack_hands", "blackjack_weeks", "picky_pick_blurbs")


@dataclass(frozen=True)
class League:
    id: int
    slug: str
    name: str
    group_guids: tuple[str, ...] = ()
    members_file: Path | None = None
    bits: frozenset = field(default_factory=frozenset)
    rules: dict = field(default_factory=dict, hash=False, compare=False)
    leader_user_id: str | None = None

    def has(self, bit: str) -> bool:
        return bit in self.bits


LEAGUE_ONE = League(id=1, slug="main", name="the league", members_file=LEGACY_MEMBERS_FILE, bits=HOUSE_BITS)

CURRENT: contextvars.ContextVar[League | None] = contextvars.ContextVar("picky_league", default=None)

_cache: dict = {"mtime": None, "data": {}}


def _gkey(guid: str) -> str:
    """'any;+;abc' and 'iMessage;+;abc' are the same chat (group_chat._gkey)."""
    return str(guid or "").split(";", 1)[-1]


def _read() -> dict:
    try:
        m = REGISTRY_FILE.stat().st_mtime
    except OSError:
        return {}
    if _cache["mtime"] != m:
        try:
            _cache["data"] = json.loads(REGISTRY_FILE.read_text())
        except (OSError, ValueError):
            _cache["data"] = {}
        _cache["mtime"] = m
    return _cache["data"] if isinstance(_cache["data"], dict) else {}


def enabled() -> bool:
    """Multi-league mode: the registry exists and says "enabled": true (set only after the migrations are live)."""
    return _read().get("enabled") is True


def _league(d: dict) -> League | None:
    try:
        lid = int(d["id"])
    except (KeyError, TypeError, ValueError):
        return None
    house = d.get("house_bits", lid == 1)
    bits = frozenset(HOUSE_BITS if house else ()) | frozenset(b for b in d.get("bits") or () if b in HOUSE_BITS)
    bits -= frozenset(d.get("bits_off") or ())
    mf = d.get("members_file")
    return League(id=lid, slug=str(d.get("slug") or f"league-{lid}"), name=str(d.get("name") or f"league {lid}"),
                  group_guids=tuple(_gkey(g) for g in d.get("group_guids") or () if g),
                  members_file=Path(mf) if mf else (LEGACY_MEMBERS_FILE if lid == 1 else None),
                  bits=bits, rules=d.get("rules") if isinstance(d.get("rules"), dict) else {},
                  leader_user_id=d.get("leader_user_id"))


def all_leagues() -> list[League]:
    """Every league Picky serves, league 1 first. Just league 1 while multi-league is off."""
    if not enabled():
        return [LEAGUE_ONE]
    out = {1: LEAGUE_ONE}
    for d in _read().get("leagues") or []:
        lg = _league(d) if isinstance(d, dict) else None
        if lg:
            out[lg.id] = lg
    return [out[k] for k in sorted(out)]


def by_id(league_id) -> League | None:
    try:
        lid = int(league_id)
    except (TypeError, ValueError):
        return None
    return next((lg for lg in all_leagues() if lg.id == lid), None)


def current() -> League:
    lg = CURRENT.get()
    return lg if lg is not None and enabled() else LEAGUE_ONE


@contextlib.contextmanager
def use(league: League | None):
    """Answer inside `league` (None: league 1)."""
    tok = CURRENT.set(league)
    try:
        yield league or LEAGUE_ONE
    finally:
        CURRENT.reset(tok)


def bit(name: str) -> bool:
    """Is this house bit on for the league being answered? Always true for league 1."""
    return current().has(name)


def for_chat(chat_id: str, league_one_guid: str = "") -> League | None:
    """The league whose group chat this is; None if it's no league's (an extra group, or a DM)."""
    k = _gkey(chat_id)
    if not k:
        return None
    if league_one_guid and k == _gkey(league_one_guid):
        return LEAGUE_ONE if not enabled() else (by_id(1) or LEAGUE_ONE)
    if not enabled():
        return None
    return next((lg for lg in all_leagues() if k in lg.group_guids), None)


def _norm_handle(h: str) -> str:
    h = (h or "").strip()
    if h.lower().startswith(("mailto:", "tel:")):
        h = h.split(":", 1)[1]
    if "@" in h:
        return h.lower()
    d = re.sub(r"\D", "", h)
    if len(d) == 10:
        d = "1" + d
    return "+" + d if d else ""


def members(league: League | None = None) -> dict[str, dict]:
    """handle -> {"team", "name"} for one league (its own members file; {} without one)."""
    lg = league or current()
    if not lg.members_file:
        return {}
    try:
        data = json.loads(lg.members_file.read_text())
    except (OSError, ValueError):
        return {}
    out = {}
    for m in data.get("members") or []:
        for h in m.get("handles") or []:
            if _norm_handle(h):
                out[_norm_handle(h)] = {"team": m.get("team"), "name": m.get("name") or None}
    return out


def for_handle(handle: str) -> League | None:
    """A DM's league: the first league (by id) whose members file maps this handle. League 1 while off."""
    if not enabled():
        return LEAGUE_ONE
    h = _norm_handle(handle)
    return next((lg for lg in all_leagues() if h and h in members(lg)), None)


def members_file() -> Path:
    """The current league's handle map (league 1: picky_group_members.json, as before)."""
    return current().members_file or LEGACY_MEMBERS_FILE


_TABLE_RX = re.compile(r"^(\w+)\?")


def scope(path: str, league: League | None = None) -> str:
    """A PostgREST path, filtered to the current league if it reads a league-scoped table.

    Unchanged while multi-league is off (the column may not exist yet). RLS keeps a members-only league
    private; this keeps a member of two leagues, the service key and Picky's bot account to one league."""
    if not enabled():
        return path
    m = _TABLE_RX.match(path)
    if not m or m.group(1) not in SCOPED_TABLES or re.search(r"[?&]league_id=", path):
        return path
    return f"{path}&league_id=eq.{(league or current()).id}"


def headers(league: League | None = None) -> dict:
    """The x-league-id header for a Supabase request: the database answers for this league (the casino, playoffs,
    slots, progress and standings functions all run per league). Nothing while multi-league is off, so every
    request stays exactly as it was."""
    if not enabled():
        return {}
    return {"x-league-id": str((league or current()).id)}


# ---- a league's rules: the registry's copy, then whatever its commissioner set on the site --------------------------
# chat._build_context reads the league's row (leagues.name / .rules, RLS-bound) for any league but 1 and leaves it
# here; league_rules renders that league's digest from it. League 1 keeps league_rules.md.
DB_TTL = 300.0
_db: dict[int, tuple[float, dict]] = {}


def remember(row: dict) -> None:
    """A leagues row read from Supabase ({id, name, rules})."""
    try:
        _db[int(row["id"])] = (time.time(), row)
    except (KeyError, TypeError, ValueError):
        pass


def db_fresh(league_id: int) -> bool:
    hit = _db.get(league_id)
    return bool(hit) and time.time() - hit[0] < DB_TTL


def rules_for(league: League | None = None) -> dict:
    """The league's rules config (flat: buy_in, payouts, notes), registry first, the site's on top."""
    lg = league or current()
    out = dict(lg.rules)
    row = (_db.get(lg.id) or (0, {}))[1]
    if isinstance(row.get("rules"), dict):
        out.update(row["rules"])
    return out


def display_name(league: League | None = None) -> str:
    lg = league or current()
    return str((_db.get(lg.id) or (0, {}))[1].get("name") or lg.name)
