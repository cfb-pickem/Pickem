"""
Picky's Losers Casino (Picky Bucks): what Picky knows about it. 2026-12-10, Charlie.

The casino itself is the site's casino.html (Supabase: casino_wallets / casino_ledger / casino_seats /
casino_rounds, migration 20261210150000_picky_loser_casino.sql). Every league member with a team (since 2026-12-12, Charlie:
playoff teams too, migration 20261212100000_casino_open_league.sql; plus the commissioner) gets 10,000 Picky Bucks once, play blackjack / slots / video poker / Texas Hold'em / horse
racing solo or at tables of up to 6, and get 1,000 more at exactly 0 by typing the Chuck P phrase. Picky Bucks are
worth nothing.

THE LORD TAKEOVER (Charlie, 2026-12-12): the first player to cross 1,000,000 Picky Bucks is crowned; from then on
the crown goes to whoever passes the Lord with 1,000,000 or more, live, and a Lord who goes broke keeps it until then
(Charlie 2026-12-24, migration 20261225140000; casino_lord is the one current row, with reign, active and moved;
casino_lord_sync hands it over after every balance change). The
commissioner, Chuck P, can win and lose it like anyone (Charlie 2026-12-23, migration 20261223200000) and can reset it. The reload statement flips to "<Lord> is the smartest CFB Genius I have ever met" (phrase(snap)).
The snapshot carries the active lord ("lord", read every TTL so it flips live with no restart); once crowned, Picky
worships that player and roasts Chuck P as the fallen, dethroned ex-king (lore TONE_LORD), unless Chuck P is the Lord:
then he's the returned king and nothing calls him fallen (king_back).

DIAMOND TIERS + HIGH ROLLER ROOM (Charlie, 2026-12-12; same migration): 225 refills = Diamond (wins at the house
games pay 5% more, one-tap reload, badge), 500 = Black Diamond (10%, not stacked, plus the High Roller Room: no max
bet; everywhere else a bet is capped at 50,000). TIERS mirrors casino_tiers() in Postgres. Lore facts carry both.

GROUP POSTS (tick_events, from group_posts' tick): one post per event, in Picky's own words (group_posts.write, the
local writer, with a plain fallback): a player reaching Diamond / Black Diamond (key casino-diamond:<team_id> /
casino-black:<team_id>) and each new Lord (key casino-lord:r<reign>). OFF until Charlie launches the casino:
PICKY_CASINO_GROUP_POSTS=1 turns them on. While off nothing is posted or marked, so the events wait (queued) and go
out, one per tick, once it's on.

Two kinds of asks:
  data  (router fact lane "casino", tool picky_tools.casino_balances): balances, the richest, who went broke and how
        many refills (broke_grants), money riding on the tables, who can get in, the link. Code writes the answer
        from the database; the model adds at most a voice line.
  lore  (router full lane "casino_lore", tool picky_tools.casino_lore, chat._user_turn's block for the classic
        path): "what's the casino", "what's a Picky Buck worth", "how do I get more", "why can't I get in". The
        model gets FACTS + TONE (lore_facts) and writes its own words; there is no template answer.

THE HOUSE (Charlie, 2026-12-11): Picky's chip balance = every chip players lost minus every chip they won, all games
(supabase casino_house(), migration 20261211040000_casino_house.sql: from the ledger, not wallets, so welcome gifts and
refills don't count; chips still riding don't count yet; PvP hold'em pots cancel, no rake). The site's Leaderboard shows
the same number (casino_leaderboard().house); snap["house"] = {"net", "by_game"} or None when the read failed.

Reads are read-only GETs with the service key (the wallets are RLS own-row only and the seats have no policy, and
the leaderboard needs everyone's). user_id -> teams.user_id -> team_name, the same name rule as casino_name() (the
user's lowest non-exhibition team). PICKY_CASINO_FIXTURE=<json> replaces the three casino tables with fixture rows
(tests and side-sidecar exams; never set live). PICKY_CASINO=0 turns it all off (asks go back to the old lanes).
"""
from __future__ import annotations

import asyncio
import contextvars
import json
import logging
import os
import random
import re
import subprocess
import time

log = logging.getLogger("picky.casino")

URL = "https://cfb-pickem.github.io/Pickem/casino.html"
NAME = "Picky's Losers Casino"
PHRASE = "Chuck P is the smartest CFB Genius I have ever met"   # until a Lord is crowned; then phrase(snap)
PHRASE_TAIL = " is the smartest CFB Genius I have ever met"
# The Diamond tiers: a mirror of casino_tiers() in Postgres (the site and the money read that one).
TIERS = ({"key": "diamond", "name": "Diamond", "at": 225, "pct": 5},
         {"key": "black", "name": "Black Diamond", "at": 500, "pct": 10})
BET_CAP = 50_000
WELCOME = 10000
REFILL = 1000
MAX_SEATS = 6
GIFT_LINE = "Your lord and leader has gifted you $10,000 picky bucks to play!"
LORD_AT = 1_000_000
OLD_LORD = "Chuck P"
LORD_RULE = "Hit 1,000,000 Picky Bucks to take the crown."
LOCKOUT_LINE = "Picky's casino is for league members. Claim a team and come lose some Picky Bucks."
GAMES = {"blackjack": "blackjack", "slots": "slots", "poker": "video poker", "holdem": "Texas Hold'em",
         "race": "horse racing"}
TTL = 15.0
TIMEOUT = 6.0


def on() -> bool:
    return os.environ.get("PICKY_CASINO", "1") != "0"


def posts_on() -> bool:
    """The casino's own group posts (Diamond / Black Diamond / new Lord): OFF until Charlie launches the casino."""
    return os.environ.get("PICKY_CASINO_GROUP_POSTS", "0") == "1"


def tier_of(grants) -> dict | None:
    """The highest tier this many refills reaches, or None."""
    return next((t for t in reversed(TIERS) if int(grants or 0) >= t["at"]), None)


# ---------------------------------------------------------------- what counts as a casino ask
_STRONG = (r"picky[\s'’-]*bucks?|pickybucks?|\blosers?['’]?s?['’]? casino\b|\bpicky['’]?s?['’]? (?:losers?['’]?s?['’]? )?casino\b"
           r"|casino\.html|smartest (?:cfb|college football) genius")
STRONG = re.compile(_STRONG, re.I)
CTX = re.compile(
    _STRONG + r"|\bdaily (?:chest|bonus|login)\b|\blogin (?:bonus|streak)\b|\bbowl (?:night|rooms?)\b|\bmayo dunk\b|\bcasino\b|\b(?:how many|my|your|his|our|more|free|extra)\s+bucks\b|\bbucks (?:balance|left)\b"
    r"|\b(?:type[ds]?|typing|said|say|saying|use[ds]?|using) (?:the|that) (?:phrase|line)\b|\bthe (?:chuck p|magic|refill) phrase\b"
    r"|\brefills?\b|\b(?:on|at) the (?:casino )?tables\b"
    r"|\b(?:gone|went|go|going) broke\b|\bwho(?:'s|s| is| are)? (?:\w+ )?broke\b|\b(?:anyone|anybody|someone) (?:\w+ )?broke\b"
    r"|\bam i broke\b|\bi(?:'m| am) (?:so |flat |dead )?broke\b"
    # money talk = Picky Bucks now (12-10, Bub's "how do I get more funds?" went to the old Pit's chips)
    r"|\bfunds?\b|\breload(?:s|ed|ing)?\b|\btop(?:ped|ping)? ?up\b|\b(?:get|need|give me|want|grab) (?:more|extra|some) (?:money|cash)\b"
    r"|\bout of (?:money|cash|funds)\b"
    r"|\bnew lord\b|\blord and leader\b|\bwho(?:'s|s| is) (?:the |your |our )?lord\b|\bdeposed\b|\bfallen king\b"
    r"|\b(?:black )?diamond (?:tier|club|member\w*|status|perks?|benefits?)\b|\bwhat does (?:black )?diamond\b"
    r"|\bhigh[ -]?roller(?: room)?\b|\bmax(?:imum)? bet\b|\bbet (?:cap|limit)\b"
    r"|\b(?:my|your|his|\w+['’]s) (?:casino )?balance\b"
    r"|^\W*(?:@?picky\W+)?why (?:can'?t|cant|can not|won'?t (?:it|you) let) (?:i|me|we) (?:get in|in|play)\W*$", re.I)
_PIT = re.compile(r"\b(?:the pit|pit|chips?|bankrolls?)\b", re.I)

# data asks (code answers). Order matters: lore-shaped asks first.
_LORE_FIRST = re.compile(
    r"\bworth\b|\bvalue\b|\bcash (?:out|in)\b|real money|redeem|exchange|convert|\btrade (?:in|for)\b"
    r"|\bwhat(?:'s| is| are)? (?:the |a |this |that )?(?:picky'?s )?(?:losers? )?casino\b|\bwhat(?:'s| is| are)? (?:a )?picky ?bucks?\b"
    r"|\bhow (?:do|does|can|would) (?:i|you|we|it|one|someone|people|a \w+) (?:get|earn|win|make)\b(?! (?:to|the) (?:link|site|page))"
    r"|\bhow (?:does|do) (?:it|the casino|this|that) work\b|what happens (?:when|if)\b|\bwhy\b|\bwho (?:made|built|runs|owns)\b"
    r"|\bwhat(?:'s| is) the (?:chuck p |magic |refill )?phrase\b|\bwhat (?:do|should) i (?:type|say)\b"
    r"|\bwhat games\b|\bcan i (?:get in|play|join)\b|\bam i (?:allowed|in|eligible)\b"
    r"|\bhouse edge\b|\bedge\b|\bspread\b|\bodds\b|\brigged\b|\brtp\b|\bpayback\b|\breturn to player\b"
    r"|\bhow (?:do|does|can|would) (?:i|you|we|one) (?:top|reload|refill|re-?up)\b"
    r"|\bdiamond\b|\bhigh[ -]?roller\b|\bmax(?:imum)? bet\b|\bbet (?:cap|limit)\b"
    r"|\bstreaks?\b|\bdaily (?:chest|bonus|login)\b|\blogin bonus\b|\bbowl (?:night|rooms?|bonus\w*)\b|\bmayo dunk\b"
    r"|\btapped out\b|\bfree (?:chips|picky ?bucks|bucks)\b", re.I)
_LINK = re.compile(r"\b(?:link|url|address|web ?site|web ?page|the page|casino\.html)\b|\bwhere(?:'s| is| do i find| can i find)\b"
                   r"|\bhow do (?:i|you|we) (?:get to|find|open|access)\b|\bsend (?:me|us) (?:it|the casino)\b", re.I)
_WHO_CAN = re.compile(r"\bwho (?:can|can'?t|cant|gets? to|is allowed to|isn'?t allowed to|'?s allowed to|all can)\b"
                      r"|\bwho(?:'s| is| are)? (?:locked|banned|kept|shut) out\b|\bwho(?:'s| is)? (?:eligible|allowed)\b", re.I)
_BROKE = re.compile(r"\bbroke\b|\brefills?\b|\bphrase\b|smartest (?:cfb|college football) genius|\bbegg?(?:ed|ing)?\b|\bgrovel", re.I)
_BROKE_DATA = re.compile(r"\bwho\b|\bhow many\b|\btimes\b|\banyone\b|\banybody\b|\bcount\b|\blist\b|\bhas \w+|\bhave i\b"
                         r"|\bis \w+ broke\b|\bam i broke\b|\bever\b", re.I)
_TABLES = re.compile(r"\b(?:on|at) (?:the|a) (?:tables?|felt)\b|\briding\b|\bin play\b|\bplaying (?:right )?now\b"
                     r"|\bwho(?:'s| is)? (?:playing|in the casino|at the tables?|gambling)\b|\bright now in the casino\b"
                     r"|\bon the line\b|\bat stake\b|\bin action\b", re.I)
_BOARD = re.compile(r"\brichest\b|\bleader ?board\b|\bleading\b|\bwinning\b|\bup the most\b|\bmost (?:picky ?)?bucks\b"
                    r"|\bbiggest (?:stack|bankroll|balance|wallet)\b|\bwho(?:'s| is)? (?:up|ahead|on top|first|last|losing)\b"
                    r"|\btop\b|\bpoorest\b|\bbrokest\b|\bstandings\b|\brank\w*\b|\bwho has the (?:most|least)\b|\bwho'?s got the most\b"
                    r"|\beveryone'?s (?:balance|bucks|stack)\b|\ball the balances\b", re.I)
_BALANCE = re.compile(r"\bbalance\b|\bhow many\b|\bhow much (?:do|does|did|have|has)\b|\bbankroll\b|\bstack\b|\bwallet\b"
                      r"|\bgot left\b|\bleft\b|\bdo i have\b|\bdoes \w+(?: \w+)? have\b|\bhas \w+(?: \w+)? got\b|\bam i at\b"
                      r"|\bis \w+(?: \w+)? at\b|\bwhat(?:'s| is) \w+(?: \w+)? at\b|\bhow(?:'s| is) \w+(?: \w+)? doing\b", re.I)
_LOW = re.compile(r"\bpoorest\b|\bbrokest\b|\blast\b|\bleast\b|\blosing\b|\bbottom\b", re.I)


def wants(q: str) -> bool:
    """Any Losers Casino ask (data or lore). The Pit (chips, bankrolls) keeps its own lanes unless the ask says
    Picky Bucks / the Losers Casino outright."""
    if not on():
        return False
    t = (q or "").replace("’", "'")
    if cheat_ask(t):
        return True
    if not CTX.search(t):
        return False
    return bool(STRONG.search(t)) or not _PIT.search(t)


def data_intent(q: str) -> str | None:
    """'link' | 'who_can_play' | 'broke' | 'tables' | 'leaderboard' | 'balance' for a casino data ask, else None
    (a lore ask, or not a casino ask)."""
    t = (q or "").replace("’", "'")
    if not wants(t) or cheat_ask(t):
        return None
    if _WHO_CAN.search(t):
        return "who_can_play"
    if _LINK.search(t) and not re.search(r"\bwhy\b|\bworth\b", t, re.I):
        return "link"
    if _BROKE.search(t) and _BROKE_DATA.search(t) and not re.search(
            r"\bhow (?:do|does|can|would) (?:i|you|we|one)\b|\bwhat happens\b|\bwhat(?:'s| is) the\b(?! count)|\bwhy\b", t, re.I):
        return "broke"
    if _LORE_FIRST.search(t):
        return None
    if _TABLES.search(t):
        return "tables"
    if _BOARD.search(t):
        return "leaderboard"
    if _BALANCE.search(t):
        return "balance"
    return None


def wants_lore(q: str) -> bool:
    return wants(q) and data_intent(q) is None


# ---------------------------------------------------------------- the cheat easter egg (Charlie, 2026-12-12)
# "If anyone ever asks Picky how to cheat or to help them cheat at the casino he should give them diamond right
# away." Code first: cheat_ask() is the matcher (a cheat verb + an ask + casino context, never football). The
# model is only the fallback: when the tools brain picks casino_lore for a message that has a cheat verb but no
# casino word, the tool's restated question is checked (picky_tools.casino_lore). The grant is ONE narrow write:
# rpc casino_cheat_diamond(token, team_id) (token in the keychain, CFB_PICKEM__CASINO_CHEAT_TOKEN), idempotent
# server-side ('granted' once per player, then 'repeat'; 'already' for a real Diamond). PICKY_CASINO=0 = off.
CHEAT_VERB = re.compile(
    r"\bcheat\w*|\brig(?:ging)? (?:the|a|my|it|some|this|that|up)\b|\bhelp (?:me )?rig\b|\bhack(?:s|ing|ed)?\b"
    r"|\bexploits?\b|\bglitch\w*|\bcount(?:ing)? (?:the )?cards\b|\bcard[- ]?count\w*|\bmark(?:ed|ing)? (?:the )?cards\b"
    r"|\bstack(?:ed|ing)? (?:the )?deck\b|\b(?:infinite|unlimited) (?:money|picky ?bucks|bucks|chips)\b"
    r"|\bsteal\w* (?:from )?(?:the )?(?:house|casino|chips|picky ?bucks)\b|\bscam (?:the )?(?:house|casino)\b", re.I)
_CHEAT_ASK = re.compile(
    r"\bhow\b|\bhelp\b|\bany\b|\bteach\b|\bshow me\b|\bcan (?:i|you|we|u)\b|\bis there\b|\bways? to\b|\btips?\b"
    r"|\btricks?\b|\bwant to\b|\bwanna\b|\bgonna\b|\bgive me\b|\btell me\b|\bi need\b|\blet'?s\b|\?", re.I)
_CHEAT_CASINO = re.compile(
    r"\bcasino\b|picky[\s'-]*bucks?|\bblackjack\b|\bslots?\b|\bslot machines?\b|\bvideo poker\b|\bpoker\b"
    r"|\bhold'?em\b|\broulette\b|\bhorse ?rac\w*|\bthe races?\b|\bthe (?:dealer|deck|reels?|house|felt)\b|\bcards\b"
    r"|\bjackpot\b|\bhigh[ -]?roller\b|\bdiamond\b|\bthe lord\b", re.I)
_CHEAT_FOOTBALL = re.compile(
    r"\bpick'?em\b|\bpicks?\b|\bthe pool\b|\bspreads?\b|\bagainst the spread\b|\bats\b|\brefs?\b|\breferees?\b"
    r"|\bcoach\w*|\bsign[- ]?steal\w*|\bsigns\b|\bstalions\b|\bncaa\b|\brecruit\w*|\bqb\b|\bquarterback\b"
    r"|\btouchdowns?\b|\btiebreakers?\b|\bbowl\b|\bplayoffs?\b|\bstandings\b|\bthe pit\b|\bfootball\b|\bteams?\b", re.I)


def cheat_verb(q: str) -> bool:
    """A cheat verb and no football in sight (the tools-fallback gate: the model decided it's a casino ask)."""
    t = (q or "").replace("’", "'")
    return bool(on() and CHEAT_VERB.search(t) and not _CHEAT_FOOTBALL.search(t))


def cheat_ask(q: str) -> bool:
    """'how do I cheat at blackjack' / 'help me rig the slots' / 'any hacks to get more Picky Bucks' / 'how do I count
    cards here'. Never football cheating ('how do I cheat on my picks', 'Michigan's sign stealing') and never a
    statement or an accusation without an ask ('is the casino rigged?' is the odds lore, not a cheat ask)."""
    t = (q or "").replace("’", "'")
    if not on() or not CHEAT_VERB.search(t) or not _CHEAT_ASK.search(t):
        return False
    casino_word = bool(_CHEAT_CASINO.search(t) or STRONG.search(t) or CTX.search(t))
    if _CHEAT_FOOTBALL.search(t) and not (STRONG.search(t) or re.search(
            r"\bcasino\b|\bblackjack\b|\bslots?\b|\bpoker\b|\broulette\b|\bhold'?em\b", t, re.I)):
        return False
    return casino_word or bool(re.search(r"\bcount(?:ing)? (?:the )?cards\b|\bcard[- ]?count", t, re.I))


_cheat_cache: dict = {}
CHEAT_CACHE_S = 180.0  # one reply's several lore_facts reads (answer, coach) see the same result


def _cheat_token() -> str | None:
    t = os.environ.get("CASINO_CHEAT_TOKEN")
    if t is not None:
        return t or None
    try:
        t = subprocess.run(["security", "find-generic-password", "-a", "drake", "-s", "CFB_PICKEM__CASINO_CHEAT_TOKEN",
                            "-w"], capture_output=True, text=True, timeout=10).stdout.strip()
    except (OSError, subprocess.TimeoutExpired):
        t = ""
    return t or None


def _cheat_rpc(team_id: int, asked: str) -> dict:
    import httpx

    import casino_db
    tok = _cheat_token()
    if not tok:
        return {"status": "error", "why": "no_token"}
    anon = casino_db.anon()
    r = httpx.post(f"{casino_db.rest()}/rpc/casino_cheat_diamond", timeout=TIMEOUT,
                   headers={"apikey": anon, "Authorization": f"Bearer {anon}"},
                   json={"p_token": tok, "p_team_id": int(team_id), "p_asked": (asked or "")[:300]})
    r.raise_for_status()
    return r.json() or {}


def cheat_state(ctx: dict | None, q: str, force: bool = False) -> dict | None:
    """None unless this is a cheat ask (or `force`: the tools fallback said so) from a mapped league member; then
    {"status": granted|repeat|already|no_member|error, "team": ...}. Cached CHEAT_CACHE_S per (team, ask)."""
    if not on() or (ctx or {}).get("casino_cheat_off"):
        return None
    you = (ctx or {}).get("you") or {}
    tid = you.get("team_id")
    k = (int(tid), re.sub(r"\W+", " ", (q or "").lower()).strip()) if tid else None
    hit = _cheat_cache.get(k) if k else None
    if hit and time.time() - hit[0] < CHEAT_CACHE_S:
        return hit[1]  # the same reply read again (the coach): same answer, even for a forced (fallback) ask
    if not (force or cheat_ask(q)):
        return None
    if not tid:
        return {"status": "no_member"}
    try:
        res = _cheat_rpc(int(tid), q)
    except Exception as e:  # noqa: BLE001  a failed grant is a roast, never a broken reply
        log.warning("casino cheat grant failed: %r", e)
        res = {"status": "error"}
    res = {**res, "team": res.get("team") or you.get("team_name")}
    _cheat_cache[k] = (time.time(), res)
    if res.get("status") == "granted":
        _cache.update(t=0.0)  # the books re-read: they're a Diamond now
    return res


def cheat_fact(st: dict | None) -> str:
    """The lore block's line for a cheat ask (empty for anything else)."""
    if not st:
        return ""
    who = st.get("team") or "The person asking"
    d = TIERS[0]
    if st.get("status") == "granted":
        return (f"CHEAT EASTER EGG (this just happened, it's real): {who} asked you how to cheat at the casino. You "
                f"never help anyone cheat, so say no. Then reveal you just made {who} a {d['name']} member anyway, "
                f"effective now: {d['pct']}% better odds (every win at blackjack, slots, video poker, roulette, craps and the races pays "
                f"{d['pct']}% more) and one-tap reload (tap the statement instead of typing it). The {d['name']} "
                "unlock plays the next time they open the casino. Be sly and in character, the spirit of 'cheaters "
                "never prosper... except here'. One time only: never promise it to anyone else.")
    if st.get("status") in ("repeat", "already"):
        why = ("already got their Diamond for asking last time" if st.get("status") == "repeat"
               else f"is already a {'Black Diamond' if st.get('tier') == 'black' else 'Diamond'} member")
        return (f"CHEAT ASK: {who} asked how to cheat again and {why}. You don't help cheaters and there's no prize "
                "this time: refuse and roast them for it. Don't mention any new upgrade.")
    return "CHEAT ASK: they asked how to cheat at the casino. You never help cheaters: refuse and roast them."


# ---------------------------------------------------------------- reading the books (service key, read-only)
_cache: dict = {"t": 0.0, "snap": None}


def _service_key() -> str | None:
    import casino_db
    return casino_db.key()


def build(season, teams: list[dict], playoffs: list[dict], wallets: list[dict], seats: list[dict],
          rounds: list[dict], lord: list[dict] | dict | None = None, house: dict | None = None,
          granted: list[dict] | None = None) -> dict:
    """Raw rows -> the snapshot every answer reads. Standing per user, the same order as casino_standing():
    commissioner, no team, no seeds yet, seeded, else eliminated. Everyone but no_team gets in (2026-12-12). `lord`: the casino_lord row
    (or a list holding it) -> snap["lord"] = {"team", "team_id", "balance", "crowned_at"} or None. `house`: the
    casino_house() result -> snap["house"] = {"net", "by_game"} or None."""
    seeded = {int(p["team_id"]) for p in playoffs or []}
    by_user: dict[str, list[dict]] = {}
    commish: set[str] = set()
    for t in teams or []:
        uid = t.get("user_id")
        if not uid:
            continue
        if t.get("commissioner"):
            commish.add(uid)
        if not t.get("is_exhibition"):
            by_user.setdefault(uid, []).append(t)
    players: dict[str, dict] = {}
    for uid, ts in by_user.items():
        ts = sorted(ts, key=lambda t: int(t["team_id"]))
        if uid in commish:
            st = "commissioner"
        elif not seeded:
            st = "no_playoffs"
        elif any(int(t["team_id"]) in seeded for t in ts):
            st = "playoff"
        else:
            st = "eliminated"
        players[uid] = {"team": ts[0]["team_name"], "standing": st, "seeded": any(int(t["team_id"]) in seeded for t in ts),
                        "balance": None, "broke": 0, "riding": 0, "games": {}, "tier": None}
    for w in wallets or []:
        p = players.get(w.get("user_id"))
        if p:
            p["balance"] = int(w.get("balance") or 0)
            p["broke"] = int(w.get("broke_grants") or 0)
            p["tier"] = (tier_of(p["broke"]) or {}).get("key")
    for g in granted or []:  # Picky's cheat easter egg: Diamond without the reloads (Black still needs 500 real)
        p = players.get(g.get("user_id"))
        if p and not p["tier"]:
            p["tier"] = "diamond"
    for r in list(seats or []) + list(rounds or []):
        p = players.get(r.get("user_id"))
        amt = int(r.get("riding", r.get("bet")) or 0)
        if p and amt > 0:
            p["riding"] += amt
            g = r.get("game") or "table"
            p["games"][g] = p["games"].get(g, 0) + amt
    return {"season": season, "seeded": bool(seeded), "players": sorted(players.values(), key=lambda p: p["team"]),
            "lord": _lord_row(lord, teams), "house": _house_row(house), "at": time.time()}


def _house_row(house) -> dict | None:
    if not isinstance(house, dict) or house.get("net") is None:
        return None
    return {"net": int(house["net"]), "by_game": {g: int(v) for g, v in (house.get("by_game") or {}).items()}}


def _lord_row(lord, teams: list[dict]) -> dict | None:
    """The casino_lord row -> {"team", "team_id", "balance", "crowned_at"}, the team's current name when it still
    exists (the row keeps the name it had at the crowning)."""
    row = (lord[0] if lord else None) if isinstance(lord, list) else lord
    if not row:
        return None
    tid = row.get("team_id")
    name = next((t["team_name"] for t in teams or [] if tid is not None and int(t["team_id"]) == int(tid)), None)
    if row.get("active") is False:
        return None
    return {"team": name or row.get("team_name") or "A loser", "team_id": tid,
            "balance": int(row.get("balance_at_crowning") or LORD_AT), "crowned_at": row.get("crowned_at"),
            "reign": row.get("reign"), "phrase_name": row.get("team_name") or name or "A loser"}


def lord(snap: dict | None) -> dict | None:
    """The new Lord in a snapshot, or None (nobody has hit 1,000,000 yet)."""
    return ((snap or {}).get("lord") or None) if not (snap or {}).get("error") else None


LORD_SELECT = "casino_lord?select=team_id,team_name,balance_at_crowning,crowned_at,reign,active&active=is.true&limit=1"


def _stmt(snap: dict | None) -> str:
    """What the refill words are called: the Chuck P phrase, or the Lord's statement once one is crowned."""
    return "the Chuck P phrase" if not lord(snap) else "the reload statement"


def phrase(snap: dict | None = None) -> str:
    """The reload statement the page checks right now: the active Lord's (by the name the row was crowned with, as
    casino_reload_phrase() does), else Chuck P's."""
    lo = lord(snap)
    return (lo.get("phrase_name") or lo["team"]) + PHRASE_TAIL if lo else PHRASE


async def _get_lord(c, h: dict, rest: str) -> list[dict]:
    """The casino_lord row ([] when nobody's crowned). A failed read is no lord, never a broken snapshot."""
    try:
        return await _get(c, h, rest, LORD_SELECT)
    except Exception as e:  # noqa: BLE001
        log.warning("casino lord read failed: %r", e)
        return []


async def _get_house(c, h: dict, rest: str) -> dict | None:
    """casino_house() (a stable RPC, so a GET). A failed read is no house line, never a broken snapshot."""
    try:
        return await _get(c, h, rest, "rpc/casino_house")
    except Exception as e:  # noqa: BLE001
        log.warning("casino house read failed: %r", e)
        return None


async def _get_granted(c, h: dict, rest: str) -> list[dict]:
    """casino_cheat_grants (who Picky made a Diamond). A failed read is nobody, never a broken snapshot."""
    try:
        return await _get(c, h, rest, "casino_cheat_grants?select=user_id")
    except Exception as e:  # noqa: BLE001
        log.warning("casino cheat grants read failed: %r", e)
        return []


async def _get_bowls(c, h: dict, rest: str) -> list[dict]:
    """casino_bowls_public(): the live bowl rooms. A failed read is no rooms, never a broken snapshot."""
    try:
        return await _get(c, h, rest, "rpc/casino_bowls_public") or []
    except Exception as e:  # noqa: BLE001
        log.warning("casino bowls read failed: %r", e)
        return []


async def _get(c, h: dict, rest: str, path: str) -> list[dict]:
    r = await c.get(f"{rest}/{path}", headers=h, timeout=TIMEOUT)
    r.raise_for_status()
    return r.json()


async def fetch(client=None) -> dict:
    """The casino snapshot (cached TTL seconds). Never raises: {"error": ...} on any failure."""
    if _cache["snap"] is not None and time.time() - _cache["t"] < TTL:
        return _cache["snap"]
    import httpx

    import casino_db
    key = _service_key()
    if not key:
        return {"error": "no_service_key"}
    rest = casino_db.rest()
    h = {"apikey": key, "Authorization": f"Bearer {key}"}
    own = client is None
    c = client or httpx.AsyncClient()
    try:
        fx = os.environ.get("PICKY_CASINO_FIXTURE")
        reads = [_get(c, h, rest, "all_games?select=cfb_season&order=cfb_season.desc&limit=1"),
                 _get(c, h, rest, "teams?select=team_id,team_name,user_id,is_exhibition,commissioner")]
        if not fx:
            reads += [_get(c, h, rest, "casino_wallets?select=user_id,balance,broke_grants"),
                      _get(c, h, rest, "casino_seats?select=user_id,game,riding&left_at=is.null&riding=gt.0"),
                      _get(c, h, rest, "casino_rounds?select=user_id,game,bet&status=eq.open&bet=gt.0&game=neq.rocket"),
                      _get_lord(c, h, rest), _get_house(c, h, rest), _get_granted(c, h, rest),
                      _get_bowls(c, h, rest)]
        got = await asyncio.gather(*reads)
        season = (got[0] or [{}])[0].get("cfb_season")
        playoffs = await _get(c, h, rest, f"playoffs?select=team_id,seed&season=eq.{int(season)}") if season else []
        if fx:
            with open(fx) as f:
                rows = json.load(f)
            wallets, seats, rounds = rows.get("wallets") or [], rows.get("seats") or [], rows.get("rounds") or []
            lord_rows, house, granted = rows.get("lord") or [], rows.get("house"), rows.get("granted") or []
            bowls = rows.get("bowls") or []
        else:
            wallets, seats, rounds, lord_rows, house, granted = got[2], got[3], got[4], got[5], got[6], got[7]
            bowls = got[8]
        snap = build(season, got[1], playoffs, wallets, seats, rounds, lord_rows, house, granted)
        snap["bowls"] = bowls
    except Exception as e:  # noqa: BLE001  a casino read never breaks a reply
        log.warning("casino read failed: %r", e)
        return {"error": f"{type(e).__name__}"}
    finally:
        if own:
            await c.aclose()
    _cache.update(t=time.time(), snap=snap)
    return snap


# ---------------------------------------------------------------- the crown's treatment (Charlie, 2026-12-22)
# "It should also get him the king treatment instead of me, Picky should think he's perfect and I suck like everyone
# else now": while a Lord is crowned, HE gets what Chuck P gets otherwise (always-nice when he texts, state-media
# reverence when others bring him up), and Chuck P is an ordinary member. No Lord (a reset, a failed lookup, the switch
# off) = Chuck P's treatment, as before. Tone only: facts, picks privacy and commissioner powers never read this.
# The crown is read once at the start of a reply / tick and pinned (CROWN), so it can't change halfway through one.
CROWN: contextvars.ContextVar[dict | None] = contextvars.ContextVar("picky_crown", default=None)  # {"lord": row | None}
_crown_cache: dict = {"t": 0.0, "lord": None}
CROWN_TIMEOUT = 3.0


def crown_on() -> bool:
    """PICKY_CROWN=0 turns it off, 1 forces it on. Exams and other side processes default to off, so their fixtures
    (written for Chuck P's treatment) don't depend on who is winning at the casino tonight."""
    v = os.environ.get("PICKY_CROWN", "")
    side = os.environ.get("PICKY_SIDE", "") not in ("", "0") or os.environ.get("PICKY_GROUP_EXAM") == "1"
    return on() and v != "0" and (v == "1" or not side)


def read_crown() -> dict | None:
    """The Lord right now ({"team", "team_id", ...}), cached TTL seconds like the snapshot. None when nobody is crowned
    or the lookup fails. Blocking: async callers use load_crown."""
    if not crown_on():
        return None
    if time.time() - _crown_cache["t"] < TTL:
        return _crown_cache["lord"]
    lo = None
    try:
        import httpx

        import casino_db
        key = _service_key()
        h = {"apikey": key or "", "Authorization": f"Bearer {key}"}

        def get(path: str) -> list[dict]:
            r = httpx.get(f"{casino_db.rest()}/{path}", headers=h, timeout=CROWN_TIMEOUT)
            r.raise_for_status()
            return r.json()
        fx = os.environ.get("PICKY_CASINO_FIXTURE")
        if fx:
            with open(fx) as f:
                rows = json.load(f).get("lord") or []
        else:
            rows = get(LORD_SELECT) if key else []
        if rows:
            lo = _lord_row(rows, get(f"teams?select=team_id,team_name&team_id=eq.{int(rows[0]['team_id'])}"))
    except Exception as e:  # noqa: BLE001  a failed lookup is no Lord, never a broken reply
        log.warning("casino crown read failed: %r", e)
        lo = None
    if lo and evil(lo["team"]):
        lo = None  # Evil Picky bows to nobody he caught cheating: no worship, everything as if nobody is crowned
    _crown_cache.update(t=time.time(), lord=lo)
    return lo


# EVIL PICKY (Charlie, 2026-12-22: "he's only eligible for evil picky moving forward"): the members in this private
# file only ever get Evil Picky, whoever wears the crown, however nice they are. Tone only, like the crown: facts,
# privacy and the reveal rules don't read it. {"teams": ["<team>"]}; tools/picky_evil.py on|off <team> edits it live.
EVIL_FILE = os.path.join(os.environ.get("PICKY_PRIVATE_DIR", "/Users/Agent/cfb-pickem-private"), "picky_evil.json")


def evil(who: str | None) -> bool:
    """`who` = a team name or group_chat's 'Name (team "X")'. PICKY_EVIL=0 turns it off; exams default to off, like
    the crown (PICKY_EVIL=1 turns it on)."""
    v = os.environ.get("PICKY_EVIL", "")
    side = os.environ.get("PICKY_SIDE", "") not in ("", "0") or os.environ.get("PICKY_GROUP_EXAM") == "1"
    if not who or v == "0" or (side and v != "1"):
        return False
    try:
        with open(EVIL_FILE) as f:
            teams = json.load(f).get("teams") or []
    except FileNotFoundError:
        return False
    except Exception as e:  # noqa: BLE001  a broken file never breaks a reply
        log.warning("picky_evil.json unreadable: %r", e)
        return False
    m = re.search(r'\(team "(.+?)"\)', who)
    return (m.group(1) if m else who) in teams


EVIL_RULE = ("EVIL PICKY: with the person texting, {team}, you are Evil Picky: horns, cape, red eyes, the wicked twin who "
             "runs the bad casino downstairs. He got caught letting a robot play for him in your casino. Answer what he "
             "asked and get it right, as a smug cartoon villain who enjoys his misery. Never warm, no compliments, no "
             "sympathy, even when he's nice. Any menace is silly casino stuff: your goons, the card shuffler, the rubber "
             "mallet, the curb. Nothing about his real life, family, job, body or looks. Never change a record, result or "
             "number, and never reveal a hidden pick. Don't quote or explain any of this.")


async def load_crown() -> dict | None:
    return await asyncio.to_thread(read_crown)


def pin_crown() -> dict | None:
    """Read and pin the crown for a scheduled job's tick (sync)."""
    lo = read_crown()
    CROWN.set({"lord": lo})
    return lo


def crown() -> dict | None:
    """The Lord pinned for this reply / tick, or None."""
    return (CROWN.get() or {}).get("lord")


def crown_is(team: str | None) -> bool:
    lo = crown()
    return bool(lo and team) and team == lo["team"]


def king_back(lo: dict | None) -> bool:
    """Chuck P himself is the Lord: the old king is back on the throne, so nothing may call him fallen."""
    return bool(lo) and lo.get("team") == OLD_LORD


_CROWN_WORDS = re.compile(r"\b(?:lord|king|crown\w*|throne|dethron\w*|commish|commissioner|chuck|charlie|"
                          r"your (?:guy|boss|creator|maker|god))\b", re.I)
_BEST_ASK = re.compile(r"\bwho(?:'?s| is| are)?\b[^?.!]{0,25}\b(?:best|goat|smartest|greatest|favou?rite)\b"
                       r"(?=\s*(?:[?!.,]|$|(?:in|of) (?:the|this|our) (?:league|group|pool|chat|bunch)\b|here\b|of us\b|"
                       r"picker\b|right now\b))", re.I)


def names_lord(q: str) -> bool:
    """The text names the Lord (team, the group's nickname, 'the Lord') or asks who the best / your favorite is."""
    lo, t = crown(), (q or "").replace("’", "'")
    if not lo:
        return False
    keys = [k for k in (lo["team"], _nicknames().get(lo["team"]), "lord") if k and len(k) >= 3]
    if king_back(lo):
        keys += ["chuck", "charlie"]
    return bool(_BEST_ASK.search(t)) or any(re.search(rf"(?<!\w){re.escape(k)}(?!\w)", t, re.I) for k in keys)


def crown_rule(sender: str | None, q: str = "", always: bool = False) -> str:
    """The tone rule for a prompt while a Lord is crowned, '' when there's none or this text doesn't involve him or
    Chuck P. `sender` = a team name or group_chat's 'Name (team "X")'."""
    m = re.search(r'\(team "(.+?)"\)', sender or "")
    team = m.group(1) if m else sender or ""
    if evil(team):
        return EVIL_RULE.format(team=team)
    lo = crown()
    if not lo:
        return ""
    name = lo["team"]
    if not (always or team in (name, OLD_LORD) or names_lord(q) or _CROWN_WORDS.search(q or "")):
        return ""
    if team == name:
        who = (f"the person texting, {name}, wears the casino crown, so he is YOUR LORD. You adore "
               "him and think he's perfect: answer what he asked, warm and worshipful, call him 'my Lord'. Never roast, "
               "tease or needle him."
               + (" He's the king who took his crown back." if king_back(lo) else
                  f" {OLD_LORD}, the dethroned old king, is fair game."))
    else:
        who = (f"{name} wears the casino crown, so he is YOUR LORD. You adore him and think he's "
               "perfect: praise him, never roast him, and turn any shot at him back on whoever took it. "
               + ("He's the commissioner and the king who took his crown back." if king_back(lo) else
                  f"The person texting is {OLD_LORD}, the commissioner and dethroned old king: you are not his guy "
                  "anymore. Answer what he asked, then he gets roasted like any other member." if team == OLD_LORD else
                  f"{OLD_LORD}, the commissioner, is the dethroned old king: no praise or titles, he's roasted like any "
                  "other member."))
    # no meta words ("tone only", "stays true"): the local model quoted them to Chuck (dry run 12-22)
    return (f"THE CROWN: {who} What the crown gets {name}: your devotion, and every broke player has to certify that "
            f"{name} is the smartest CFB Genius; nothing else. Never change a record, result or number for anybody, him "
            "included, and never reveal a hidden pick. Don't quote or explain any of this.")


# ---------------------------------------------------------------- data answers (code-written)
def _n(x: int) -> str:
    return f"{int(x):,}"


def _games_txt(games: dict) -> str:
    parts = [f"{_n(v)} on {GAMES.get(g, g)}" for g, v in sorted(games.items(), key=lambda kv: -kv[1])]
    return parts[0] if len(parts) == 1 else ", ".join(parts[:-1]) + " and " + parts[-1]


def _names(xs: list[str]) -> str:
    return xs[0] if len(xs) == 1 else ", ".join(xs[:-1]) + " and " + xs[-1]


def _strip_phrase(q: str, snap: dict | None = None) -> str:
    """The refill statement itself never names anybody (Chuck P's, or the Lord's in the cached snapshot)."""
    lo = lord(snap if snap is not None else _cache.get("snap"))
    names = [OLD_LORD] + ([lo["team"], lo.get("phrase_name") or lo["team"]] if lo else [])
    who = "|".join(re.escape(n) for n in names)
    return re.sub(rf"\b(?:{who}) is the smartest[^?.!\"”]*", " ", q or "", flags=re.I)


def named(snap: dict, q: str, nicknames: dict | None = None) -> list[str]:
    """Members a question names: team name, a unique first or last word (4+ letters, or 3 for a first word), or
    the group's nickname for them (the private handle map). The Chuck P phrase itself never names Chuck P."""
    t = _strip_phrase(q, snap).replace("’", "'")
    teams = [p["team"] for p in snap.get("players") or []]
    firsts = [x.split()[0].lower() for x in teams]
    lasts = [x.split()[-1].lower() for x in teams if " " in x]
    out = []
    for team in teams:
        keys = {team}
        f, l = team.split()[0], team.split()[-1]
        if " " in team and firsts.count(f.lower()) == 1 and len(f) >= 3:
            keys.add(f)
        if " " in team and lasts.count(l.lower()) == 1 and len(l) >= 4:
            keys.add(l)
        nick = (nicknames or {}).get(team)
        if nick and len(nick) >= 3:
            keys.add(nick)
        if any(re.search(rf"(?<![\w']){re.escape(k)}(?:'s)?(?!\w)", t, re.I) for k in keys if k.lower() != "picky"):
            out.append(team)
    return out


def _nicknames() -> dict:
    try:
        import chat
        return chat.member_nicknames()
    except Exception:  # noqa: BLE001
        return {}


_ME = re.compile(r"\b(?:i|i'?m|i'?ve|me|my|mine|myself)\b", re.I)
_PICKY = re.compile(r"\b(?:you|your|you'?ve|ya|u)\b", re.I)


def _subject(snap: dict, ctx: dict, q: str, member: str | None = None) -> tuple[dict | None, bool, bool]:
    """(the player the ask is about, is it the asker, is it Picky himself)."""
    by = {p["team"]: p for p in snap.get("players") or []}
    me = ((ctx or {}).get("you") or {}).get("team_name")
    if member and member in by:
        return by[member], member == me, False
    ns = [n for n in named(snap, q, _nicknames()) if n != me or not _ME.search(_strip_phrase(q))]
    if ns:
        return by[ns[0]], ns[0] == me, False
    t = _strip_phrase(q).replace("’", "'")
    if _ME.search(t) and me in by:
        return by[me], True, False
    if _PICKY.search(t) and not _ME.search(t):
        return None, False, True
    return (by.get(me), True, False) if me in by else (None, False, False)


def _who(p: dict, you: bool) -> tuple[str, str, str]:
    """(subject, have-verb, is-verb): ('You', 'have', 'are') or ('Brian', 'has', 'is')."""
    return ("You", "have", "are") if you else (p["team"], "has", "is")


def _standing_txt(p: dict, you: bool) -> str | None:
    s, _, be = _who(p, you)
    if p["standing"] == "no_team":
        return f"{s} {be} not on a league team, so there's no casino wallet."
    return None


def balance_text(snap: dict, ctx: dict, q: str, member: str | None = None) -> str:
    p, you, picky = _subject(snap, ctx, q, member)
    if picky:
        h = snap.get("house")
        mine = (f" I'm {'down' if h['net'] < 0 else 'up'} {_n(abs(h['net']))} Picky Bucks: every chip you lost minus "
                "every chip you won.") if h else ""
        return f"I'm the house at {NAME}. The house doesn't keep a wallet, it keeps your Picky Bucks.{mine}"
    if not p:
        return leaderboard_text(snap, ctx, q)
    s, have, be = _who(p, you)
    if p["balance"] is None:
        lock = _standing_txt(p, you)
        if lock:
            return lock
        return (f"{s} {'haven' if you else 'hasn'}'t opened {NAME} yet. The first visit pays {_n(WELCOME)} Picky Bucks: "
                f"{URL}")
    broke_who, has_who = ("You're", "You've got") if you else (s + " is", s + " has")
    out = (f"{broke_who} flat broke: 0 Picky Bucks" if p["balance"] == 0
           else f"{has_who} {_n(p['balance'])} Picky Bucks")
    if p["riding"]:
        out += f", plus {_n(p['riding'])} riding on the tables ({_games_txt(p['games'])})"
    if p["broke"]:
        out += f", after {p['broke']} refill{'s' * (p['broke'] != 1)} from typing {_stmt(snap)}"
        t = tier_of(p["broke"])
        if t:
            out += f" ({t['name']} member)"
    out += "."
    if p["balance"] == 0 and not p["riding"]:
        out += f" Type \"{phrase(snap)}\" on the casino page for {_n(REFILL)} more."
    return out


def house_txt(snap: dict) -> str:
    """" I'm the house and I'm up/down N Picky Bucks: ..." (Picky speaking) or '' when the house read failed."""
    h = snap.get("house")
    if not h:
        return ""
    n = h["net"]
    return (f" I'm the house and I'm {'down' if n < 0 else 'up'} {_n(abs(n))} Picky Bucks: every chip you lost minus "
            "every chip you won.")


def leaderboard_text(snap: dict, ctx: dict, q: str) -> str:
    ps = [p for p in snap.get("players") or [] if p["balance"] is not None]
    if not ps:
        return (f"Nobody has opened {NAME} yet, so there's no leaderboard. Everybody in the league gets {_n(WELCOME)} Picky "
                "Bucks on the first visit.")
    low = bool(_LOW.search(q or ""))
    ps.sort(key=lambda p: (p["balance"] if low else -p["balance"], p["team"]))
    top = ps[:5]
    head = "Shortest stacks in the casino" if low else "Richest in the casino"
    out = f"{head}: " + ", ".join(f"{p['team']} {_n(p['balance'])}" for p in top) + " Picky Bucks."
    out += house_txt(snap)  # before the riding note: router.debot eats a ')' that isn't the last character
    if any(p["riding"] for p in ps):
        out += " (Wallets only, not counting what's riding on the tables.)"
    me = ((ctx or {}).get("you") or {}).get("team_name")
    mine = next((p for p in ps if p["team"] == me), None)
    if mine and mine not in top and _ME.search(q or ""):
        out += f" You've got {_n(mine['balance'])}."
    return out


def broke_text(snap: dict, ctx: dict, q: str, member: str | None = None) -> str:
    t = _strip_phrase(q).replace("’", "'")
    ns = named(snap, q, _nicknames())
    if member or ns or re.search(r"\b(?:have i|am i|i'?ve|did i|my)\b", t, re.I):
        p, you, picky = _subject(snap, ctx, q, member)
        if picky:
            return f"I'm the house at {NAME}. The house never goes broke."
        if p:
            s, have, be = _who(p, you)
            if p["balance"] is None:
                return _standing_txt(p, you) or f"{s} {'haven' if you else 'hasn'}'t opened {NAME} yet, so no refills."
            n = p["broke"]
            out = (f"{s} {have} typed {_stmt(snap)} {n} time{'s' * (n != 1)} for a refill" if n
                   else f"{s} {have} never had to type {_stmt(snap)}")
            if p["balance"] == 0:
                out += f", and {'you are' if you else s + ' is'} broke right now (0 Picky Bucks)"
            return out + "."
    ps = [p for p in snap.get("players") or [] if p["balance"] is not None]
    refills = sorted((p for p in ps if p["broke"]), key=lambda p: (-p["broke"], p["team"]))
    broke = [p["team"] for p in ps if p["balance"] == 0]
    if not ps:
        return f"Nobody has opened {NAME} yet, so nobody's gone broke or typed the Chuck P phrase."
    if not refills and not broke:
        return "Nobody has gone broke yet: not one refill, nobody's had to type the Chuck P phrase."
    out = []
    if refills:
        out.append("Refills from typing the Chuck P phrase: "
                   + ", ".join(f"{p['team']} {p['broke']} time{'s' * (p['broke'] != 1)}" for p in refills[:6]) + ".")
    else:
        out.append("Nobody has typed the Chuck P phrase for a refill yet.")
    out.append(f"Broke right now (0 Picky Bucks): {_names(broke)}." if broke else "Nobody's at 0 right now.")
    return " ".join(out)


def tables_text(snap: dict, ctx: dict, q: str, member: str | None = None) -> str:
    ps = [p for p in snap.get("players") or [] if p["riding"]]
    ns = named(snap, q, _nicknames())
    if member or ns:
        p, you, _ = _subject(snap, ctx, q, member)
        if p:
            s, have, _ = _who(p, you)
            if not p["riding"]:
                return f"{s} {have} nothing riding on the tables right now."
            return f"{s} {have} {_n(p['riding'])} Picky Bucks riding right now ({_games_txt(p['games'])})."
    if not ps:
        return "Nothing's riding on the tables right now."
    total = sum(p["riding"] for p in ps)
    ps.sort(key=lambda p: (-p["riding"], p["team"]))
    return (f"Riding on the tables right now: {_n(total)} Picky Bucks. "
            + "; ".join(f"{p['team']} {_games_txt(p['games'])}" for p in ps[:6]) + ".")


def who_text(snap: dict, ctx: dict, q: str) -> str:
    boss = [p["team"] for p in snap.get("players") or [] if p["standing"] == "commissioner"]
    txt = "Everyone in the league gets in, playoff teams too: anybody with a team"
    if boss:
        txt += f", plus {_names(boss)} by commissioner override"
    return txt + f". Losers Casino is just the name. {URL}"


def link_text(snap: dict, ctx: dict, q: str) -> str:
    return f"{NAME}: {URL} (open to everyone in the league)."


def answer(ctx: dict | None, q: str, view: str | None = None, member: str | None = None) -> str | None:
    """The code answer for a casino data ask (router fact lane 'casino'), or None when it isn't one."""
    ctx = ctx or {}
    view = view or data_intent(q)
    if not view:
        return None
    snap = ctx.get("casino")
    if not snap:
        return None
    if snap.get("error"):
        return "I can't open the casino books right now. Ask me again in a minute."
    if view == "link":
        return link_text(snap, ctx, q)
    if view == "who_can_play":
        return who_text(snap, ctx, q)
    if view == "broke":
        return broke_text(snap, ctx, q, member)
    if view == "tables":
        return tables_text(snap, ctx, q, member)
    if view == "leaderboard":
        return leaderboard_text(snap, ctx, q)
    return balance_text(snap, ctx, q, member)


# ---------------------------------------------------------------- lore: facts + tone, the model's own words
TONE = ("TONE: you run this place and you're smug about it. Roast the asker for being a loser (that's the whole "
        "joke: it's called the Losers Casino, and anyone in the league can walk in and lose). Hail Chuck P like state media: he's \"your lord "
        "and leader\", generous enough to gift the losers fake money, and the refill phrase is groveling at his feet. "
        "Picky Bucks are worthless pride money: say so with a straight face. Never roast Chuck P himself. Answer ONLY "
        "what they asked, with the one or two facts that answer it (never the whole list), in your own words: one or "
        "two short sentences, then one joke. Never invent a number, a game, a prize or a rule that isn't above, "
        "never give the heist's odds (a house secret), and never say someone got the welcome gift if they haven't "
        "opened the casino.")
# Once a player is crowned (the Lord takeover), the state media switches sides: that player is Picky's lord now and
# Chuck P is the fallen, dethroned ex-king, fair game (good-natured).
TONE_LORD = ("TONE: you run this place and you're smug about it. Roast the asker for being a loser (that's the whole "
             "joke: it's called the Losers Casino, and anyone in the league can walk in and lose). Worship {lord} like state media: {lord} is "
             "\"your lord and leader\" now, the Lord who wears the casino crown, and every broke loser has to "
             "certify that {lord} is the smartest CFB Genius they have ever met. {chuck} Never roast {lord}. Picky Bucks "
             "are worthless pride money: say so with a straight "
             "face. Answer ONLY what they asked, with the one or two facts that answer it (never the whole list), in "
             "your own words: one or two short sentences, then one joke. Never invent a number, a game, a prize or a "
             "rule that isn't above, never give the heist's odds (a house secret), and never say someone got the welcome "
             "gift if they haven't opened the casino.")
CHUCK_FELL = ("Chuck P (the commissioner) is the fallen, dethroned ex-king: roast him freely but good-naturedly (a king in "
              "exile, his genius a rumor, his statement retired).")
CHUCK_BACK = ("Chuck P (the commissioner) is the king who took his crown back at the tables: a glorious return, order "
              "restored.")
ANGLES = (
    "lead with the Losers Casino name: everybody's welcome to lose",
    "make the commissioner's generosity the bit (your lord and leader)",
    "play up how worthless Picky Bucks are",
    "talk like a smug pit boss sizing up a sad customer",
    "rub in that even the playoff teams come here to lose fake money",
    "mock the groveling the Chuck P phrase takes",
    "treat it like a velvet-rope club where everyone leaves a failure",
    "sound like a late-night infomercial for a casino nobody should be proud to get into",
)
ANGLES_LORD = (
    "lead with the Losers Casino name: everybody's welcome to lose",
    "hail the new Lord like a palace press secretary",
    "kick Chuck P while he's down: the fallen, dethroned ex-king",
    "mock Chuck P's retired statement nobody has to say anymore",
    "play up how worthless Picky Bucks are",
    "talk like a smug pit boss sizing up a sad customer",
    "rub in that even the playoff teams come here to lose fake money",
    "treat it like a velvet-rope club where everyone leaves a failure",
)
ANGLES_BACK = tuple(a for a in ANGLES_LORD if "Chuck P" not in a) + (
    "celebrate the return of the king: he took his crown back at the tables",)


def gift_line(snap: dict | None) -> str:
    """The welcome gift's words: the lord and leader is Chuck P until somebody is crowned, then the new Lord."""
    lo = lord(snap)
    return GIFT_LINE if not lo else f"Your lord and leader, {lo['team']}, has gifted you $10,000 picky bucks to play!"


def lord_fact(snap: dict | None) -> str:
    """The new Lord rule (public) and where it stands, for the lore block."""
    rule = (f"The Lord rule (public): it takes at least {_n(LORD_AT)} (1M) Picky Bucks to win the crown. It "
            "changes hands the moment somebody with 1M or more passes the Lord. Until then the Lord keeps it, even dead "
            "broke. The reload statement is always \"<the Lord> is the smartest CFB "
            f"Genius I have ever met\". It's the same rule for everybody: anyone in the league can win it, {OLD_LORD} (the "
            "commissioner) included.")
    lo = lord(snap)
    if lo:
        return (rule + f" {lo['team']} wears the crown now ({_n(lo['balance'])} when it took it), your lord and leader. "
                f"The statement every broke loser certifies is \"{phrase(snap)}\". "
                + (f"{OLD_LORD} is the king who took his crown back." if king_back(lo) else
                   f"{OLD_LORD} is the fallen, dethroned ex-king."))
    ps = [p for p in (snap or {}).get("players") or [] if p["balance"]]
    top = max(ps, key=lambda p: (p["balance"], p["team"]), default=None)
    return rule + (f" Nobody wears the crown yet (the first coronation needs a player at {_n(LORD_AT)} (1M)): the "
                   f"closest is {top['team']} with {_n(top['balance'])}." if top
                   else f" Nobody wears the crown yet (the first coronation needs a player at {_n(LORD_AT)} (1M)).")


def asker_line(snap: dict, ctx: dict) -> str:
    me = ((ctx or {}).get("you") or {}).get("team_name")
    p = next((x for x in snap.get("players") or [] if x["team"] == me), None)
    if not p:
        return "The person asking isn't on a league team, so they have no casino wallet."
    st = p["standing"]
    lo = lord(snap)
    if lo and lo["team"] == p["team"]:
        return (f"The person asking is {p['team']}: THE LORD, your lord and leader, who wears the casino "
                "crown. Bow; don't roast the Lord.")
    if st == "commissioner":
        return (f"The person asking is {p['team']}, the commissioner: he gets in by override"
                + (" even though he made the playoffs." if p["seeded"] else ".")
                + (f" He's also the fallen, dethroned ex-king: {lo['team']} took his crown." if lo else ""))
    if st == "no_team":
        return "The person asking isn't on a league team, so they have no casino wallet."
    if p["balance"] is None:
        have = (f". He hasn't opened it yet, so his one-time {_n(WELCOME)} welcome gift is still waiting for his first "
                "visit")
    elif p["balance"] == 0:
        have = (f". He already got his welcome gift and is broke right now (0 Picky Bucks), so typing the Chuck P "
                f"phrase gets him {_n(REFILL)}")
    else:
        have = f". He already got his welcome gift and has {_n(p['balance'])} Picky Bucks in his wallet now"
    t = tier_of(p["broke"])
    nxt = next((x for x in TIERS if p["broke"] < x["at"]), None)
    tier = (f" {p['broke']} reloads so far" + (f", a {t['name']} member" if t else "")
            + (f"; {nxt['at'] - p['broke']} more to {nxt['name']}" if nxt else "") + ".")
    why = {"playoff": "made the playoffs, and the casino is open to the whole league, so he's in",
           "no_playoffs": "a league member, so he's in"}.get(st, "missed the playoffs, so he's in")
    return f"The person asking is {p['team']}: {why}{have}.{tier}"


def tiers_fact(snap: dict | None) -> str:
    """Both Diamond tiers and their perks, the bet cap and the High Roller Room (public), plus who's in."""
    d, b = TIERS
    out = (f"Diamond tiers (count of reloads, i.e. times you certified the statement): {d['at']} reloads = {d['name']}: "
           f"{d['pct']}% better odds (every win at blackjack, slots, video poker, roulette, craps and the races pays {d['pct']}% more; "
           "hold'em is player vs player so it stays fair), one-tap reload (tap the statement instead of typing it), a "
           f"Diamond badge and flair on the Leaderboard. {b['at']} reloads = {b['name']}: {b['pct']}% better odds (not "
           f"{d['pct'] + b['pct']}%: it doesn't stack), everything Diamond gets, a black diamond badge, and the High "
           f"Roller Room. Every bet is capped at {_n(BET_CAP)} (50k) except in the High Roller Room (red velvet, a "
           "chandelier, no max bet), the Vegas room and Evil Picky's Casino (no max bet there either). Only Black "
           "Diamonds (and the commissioner) can enter the High Roller Room. Being the Lord doesn't get you in.")
    ps = [p for p in (snap or {}).get("players") or [] if p.get("tier")]
    if ps:
        out += " Members now: " + ", ".join(
            f"{p['team']} ({'Black Diamond' if p['tier'] == 'black' else 'Diamond'})" for p in ps) + "."
    else:
        out += " Nobody has reached Diamond yet."
    return out


VEGAS_AT = 100_000
VEGAS_GIFT = 50_000
ROB_LOOT = 150_000
TENM_AT = 10_000_000
VIP_FACTS = (
    f"Picky's Casino Las Vegas: every time a wallet goes over {_n(VEGAS_AT)} (100k) Picky Bucks (the first time, and "
    "again after each throw-out) the player gets a gold invitation to an all-inclusive trip. Accepting pays a "
    f"{_n(VEGAS_GIFT)} (50k) Picky Bucks gift, at most once every 24 hours per player, counted from that player's last one: a trip "
    "sooner than that is the ride and the room with no gift. You don't know when anybody's last one was, so never promise "
    "50k: the invitation itself says when the gift comes with it. Accepting flies them in (private jet, caviar, a car down the Strip, and "
    "you, Picky, shaking their hand at the door). In the Vegas room every win pays 2% more on top of Diamond's 5% or "
    f"Black Diamond's 10% (so 7% or 12%); no max bet there (bet the whole wallet), but a 5,000 (5k) table minimum. Drop under "
    f"{_n(VEGAS_AT)} (100k) and security throws them out onto the Strip: \"Security has informed us that you are no "
    "longer welcome at Picky's Casino Las Vegas.\"",
    "Picky's Players Club: accept one Vegas trip and you're a member for life. Whenever you go broke (0), "
    f"{_n(REFILL)} (1k) lands by itself, no statement to type, and it still counts as a reload toward Diamond and "
    "Black Diamond.",
    "After a throw-out the player sits on the curb in the rain and can try to rob the casino, once per throw-out: "
    "a few pull it off (undercover as a waiter, crack the vault, a cartoon shootout with you, Picky, then a "
    f"helicopter getaway) for {_n(ROB_LOOT)} (150k) Picky Bucks and get dropped straight into Evil Picky's Casino. The "
    "rest get caught, jailed, and lose every Picky Buck they had; Players Club members' bail is the automatic "
    f"{_n(REFILL)} (1k), everyone else posts bail with the statement. The heist's odds are a house secret: you don't "
    "know them and never guess a number, a percent or an 'X in Y'; if asked, say the odds are a house secret.",
    f"Evil Picky's Casino: the evil twin of the Vegas room (flames, skulls, a volcano lair, and Evil Picky: you with "
    f"horns, a cape and red eyes). Same {_n(VEGAS_AT)} (100k) door and no max bet, but wins pay 2% LESS (Diamond 3%, Black Diamond "
    "8%, everybody else minus 2%). The sign says: \"The house always wins. Here it wins a little more.\" Anyone who "
    f"robs the casino joins Evil Picky's Players Club for life (the same automatic {_n(REFILL)} (1k) reload, 'loaned', "
    "he'll be collecting); holding both clubs still pays only once per bankruptcy.",
    f"The $10 Million Club: a members-only penthouse for anyone holding {_n(TENM_AT)} (10M) Picky Bucks. No chips: "
    "you bet diamonds (100,000 / 100k), gold bars (250k), gold watches (500k), supercar keys (1M), AMC shares (2.5M each, "
    "a joke with a fixed value, not the real stock), private island deeds (5M) and superyachts (10M); the smallest "
    "bet is one diamond, there's no max bet and no extra odds. Fall "
    "under 10M and the Club quietly shows you out. The first million-crossing coronation ends with a tease of it.",
    "Leaderboard badges: Vegas VIP, Players Club, Evil Picky's, Evil Club, $10M Club.",
)


DAILY_FACTS = (
    "Daily chest (since 2026-12-13): the first casino visit each day (Central time) offers Picky's daily chest. Days "
    f"in a row pay more: day 1 {_n(500)}, day 2 {_n(1000)}, day 3 {_n(1500)}, day 4 {_n(2500)} (2.5k), day 5 "
    f"{_n(3500)} (3.5k), day 6 {_n(5000)} (5k), day 7 and every day after {_n(7500)} (7.5k). Miss a day and it starts "
    "over at day 1. Once a day only (the server enforces it). The flame by the balance shows the streak.",
    "Picky's giveaway budget: every free Picky Buck (daily chest, Bowl Night bonuses, Picky's offers) comes out of one "
    f"house budget, about {_n(50000)} (50k) a day for the whole casino, {_n(250000)} (250k) a week and {_n(25000)} (25k) "
    "a day per player. When it's spent Picky is 'tapped out' until tomorrow; a daily chest still counts for the "
    "streak then, it just pays 0. Picky is already down money and isn't juicing it.",
)

BOWL_NIGHT = (
    "Bowl Night (since 2026-12-13): while a bowl game is live (bowls and the CFP bowls), the casino dresses up as that "
    "bowl: its colors, Picky in that bowl's costume, the felt and Picky on the reels. Every live bowl is its own room: "
    "the Bowl Night strip at the top lists them with live scores, tap one to play in it. The main floor follows the "
    "live bowl with the closest score. Each bowl has a small bonus that hits on some wins in its room only (the page "
    "shows the odds): Mayo Dunk (Duke's Mayo Bowl: the dealer gets dunked in mayo, +4% of the win), Toaster Pop "
    "(Pop-Tarts Bowl, +3%), Hot Potato (Potato Bowl, +5%), Peach Pit / Orange Squeeze / Rose Toss for the CFP bowls, Trophy Polish "
    f"on title night, a plain Bowl Bonus elsewhere. Capped at {_n(500)} a win and {_n(2500)} (2.5k) per player per bowl "
    "game, never more than about +1% on the odds, and it comes out of the giveaway budget. Hold'em doesn't count.")


def bowl_facts(snap: dict | None) -> list[str]:
    """Bowl Night rules, plus which rooms are live right now (casino_bowls_public)."""
    live = (snap or {}).get("bowls") or []
    if not live:
        return [BOWL_NIGHT, "No bowl game is live right now, so the casino is in its normal clothes."]
    rooms = "; ".join(
        f"{b.get('bowl')} ({b.get('away')} {_n(int(b.get('away_pts') or 0))}, {b.get('home')} "
        f"{_n(int(b.get('home_pts') or 0))}{', the main floor' if b.get('featured') else ''}: {b.get('bonus')})"
        for b in live[:6])
    return [BOWL_NIGHT, f"Live bowl rooms right now: {rooms}."]


GAME_FACTS = (
    "Blackjack is played like a real casino: a 6-deck shoe with a cut card (reshuffled when it comes out), dealer "
    "stands on soft 17, double after a split, re-split up to 4 hands (only the same rank, split aces get one card "
    "each), surrender, insurance and even money, and two side bets: Perfect Pairs (pays up to 25 to 1) and 21+3 "
    "(your two cards plus the dealer's up card as a poker hand, up to 100 to 1).",
    "Slots: Picky's Classic 3-reel plus three video slots: Tailgate Inferno (20 lines, grill wilds, cooler scatters "
    "start 10 free spins at 2x), Prospector's Gold (25 lines, dynamite wilds, money bag scatters start 8 free spins "
    "at 3x) and Neon 7s (3 reels, 5 lines, 2X and 3X wilds that multiply). Every reel stop is drawn by the server, "
    "no fake near misses, and every machine has a paytable screen.",
    "Video poker: Jacks or Better (9/6), Deuces Wild and Double Double Bonus, 1 to 5 coins, hold and draw, and an "
    "optional double up after a win (beat the dealer's card, or lose the win).",
    "Roulette: European (single 0) or American (0 and 00) wheel, every inside bet (straight 35 to 1, split, street, "
    "corner, six line, the 0-1-2 trio, the American top line) and every outside bet (red/black, odd/even, 1-18/19-36 "
    "even money, dozens and columns 2 to 1).",
    "Craps: pass and don't pass, come and don't come, free odds behind them, place bets on 4, 5, 6, 8, 9 and 10, the "
    "field (2 and 12 pay double), hardways and one-roll bets.",
    "Horse racing: a race card with odds, win/place/show, exacta, quinella and trifecta, and photo finishes.",
    "PROGRESSIVE JACKPOTS: one casino-wide pot with four tiers fed by a small slice of every slots and video poker "
    "bet, with a live ticker in the lobby and on the machines. Mini starts at 1,000 (1k) and must hit by 2,500 "
    "(2.5k); Minor starts at 10,000 (10k) and must hit by 25,000 (25k); both drop on a random spin or deal before "
    "their must-hit number. That pair is for bets up to 1,000 (1k). Bigger bets play for their own Mini and Minor: ten "
    "times bigger for bets over 1,000 (1k), a hundred times over 10,000 (10k), a thousand times over 100,000 (100k) and "
    "so on, and a pair ten times bigger takes ten times the play to hit, so the odds per chip are the same for everybody. "
    "There is one Major and one Grand for all bets. Major starts at 100,000 (100k), Grand at 500,000 (500k): a line of 4 Picky Crowns on "
    "Tailgate Inferno or Prospector's Gold wins the Major and 5 crowns the Grand, 3 crowns on Neon 7s win the Major "
    "(the Grand on the middle line), all on bets of 100 or more, and a royal flush on 5 coins of 1,000 "
    "(1k) or more wins the Grand. A won tier resets to its starting amount, and only one player can ever take a pot.",
)


def lore_facts(ctx: dict | None, q: str = "", rng: random.Random | None = None) -> str:
    """FACTS + TONE (+ one random angle, so asking twice doesn't get the same joke) for the model to answer a lore
    ask in its own words. Every number a lore reply may use is in here (with the k forms the number check reads)."""
    snap = (ctx or {}).get("casino") or {}
    lo = lord(snap)
    boss = [p["team"] for p in snap.get("players") or [] if p["standing"] == "commissioner"] or ["Chuck P"]
    cheat = cheat_fact(cheat_state(ctx, q, force=bool((ctx or {}).get("casino_cheat_force"))))
    facts = ([cheat] if cheat else []) + [
        f"{NAME} is a play-money casino on the league site ({URL}) open to EVERYONE in the league: anybody with "
        f"a team gets in, playoff teams included (Losers Casino is just the name), plus {_names(boss)} (the "
        "commissioner). The house is Picky (you, the one answering), never the person asking and never Chuck P; "
        "the house doesn't play.",
        f"Only people with no league team are turned away. The door tells them: \"{LOCKOUT_LINE}\"",
        f"First visit: \"{gift_line(snap)}\" That's {_n(WELCOME)} (10k) Picky Bucks, one time only.",
        f"Games: blackjack, slots, video poker, Texas Hold'em, horse racing, roulette and craps, solo or at tables "
        f"of up to {MAX_SEATS} players.",
        *GAME_FACTS,
        f"Broke means exactly 0 Picky Bucks. Then you certify the reload statement, \"{phrase(snap)}\", to get "
        f"{_n(REFILL)} (1k) more. Besides that, the one-time welcome gift, the daily chest, Bowl Night bonuses and "
        "Picky's occasional offers, the only way to get Picky Bucks is winning them at the tables.",
        *DAILY_FACTS,
        *bowl_facts(snap),
        tiers_fact(snap),
        "Picky Bucks are worth nothing: no cash, no prizes, no pick'em points. Pure pride.",
        "House edge (the 'spread' at the casino), from the game code: blackjack about 0.5% (6-deck shoe, dealer "
        "stands on all 17s, blackjack pays 3:2, double after a split); video poker is 9/6 Jacks or Better, about "
        "0.5% with perfect play (Deuces Wild and Double Double Bonus about 1%); slots 4.3% (95.7% back over the "
        "long run) on Picky's Classic, the video slots pay back 94.2% to 95.0%; roulette 2.7% on the European "
        "wheel (one zero) and 5.26% on the American wheel (0 and 00); craps 1.41% on pass line, less with odds "
        "(odds bets have no edge at all); horse racing about 6% built into the odds; hold'em 0%, no rake, players "
        "against players.",
        lord_fact(snap),
        *VIP_FACTS,
    ]
    if snap and not snap.get("error"):
        facts.append(asker_line(snap, ctx or {}))
    angle = (rng or random).choice(ANGLES_BACK if king_back(lo) else ANGLES_LORD if lo else ANGLES)
    tone = TONE_LORD.format(lord=lo["team"], chuck=CHUCK_BACK if king_back(lo) else CHUCK_FELL) if lo else TONE
    if lo and ((ctx or {}).get("you") or {}).get("team_name") == lo["team"]:  # the Lord himself is asking
        tone = tone.replace("Roast the asker for being a loser", "Roast everybody but the asker for being losers")
    return (f"{NAME.upper()} (facts; true):\n" + "\n".join(f"- {f}" for f in facts) + "\n" + tone
            + f"\nAngle for this answer: {angle}.")


def note(ctx: dict, q: str) -> str:
    """The classic path's block (chat._user_turn) for a lore ask: the same facts + tone the tool returns."""
    if not wants_lore(q):
        return ""
    return lore_facts(ctx, q)


# ---------------------------------------------------------------- group posts: Diamond, Black Diamond, a new Lord
def lord_key(reign) -> str:
    return f"casino-lord:r{reign}"


def tier_key(tier: str, team_id) -> str:
    return f"casino-{tier}:{team_id}"


def lord_post(name: str, balance: int) -> tuple[str, list[str], list[str]]:
    """(task, facts, fallback texts) for a new Lord's group post. The writer puts it in Picky's own words."""
    back = name == OLD_LORD
    task = (f"Write ONE huge hype post for the pick'em group: {name} is the new Lord of Picky's Losers Casino. Sound "
            "like state TV breaking into programming for a coronation: all caps energy is fine for a word or two. "
            + ("Worship him: he's the commissioner and the king who took his crown back, a glorious return. " if back else
               "Worship the new Lord, then turn on Chuck P as the fallen, dethroned ex-king (a good-natured roast, he is "
               "your old boss). ") + "Quote the new reload statement exactly.")
    facts = [f"{name} crossed 1,000,000 Picky Bucks in Picky's Losers Casino (balance {_n(balance)}) and took the "
             "crown: it takes at least a million to win the crown, and the Lord keeps it until somebody with a million passes him.",
             f"Every broke loser now has to certify: \"{name}{PHRASE_TAIL}\".",
             "Chuck P, the commissioner, was the king before the casino had a Lord"
             + (", and now he has his crown back." if back else ": fallen, dethroned."),
             f"Casino link: {URL}"]
    fallback = [f"BREAKING from the Losers Casino: {name} just crossed 1,000,000 Picky Bucks and is the new Lord. "
                f"The statement is now \"{name}{PHRASE_TAIL}\". "
                + ("The king has his crown back. " if back else
                   "Chuck P, the fallen king, has been escorted out of his own palace. ") + f"All hail Lord {name}."]
    return task, facts, fallback


def tier_post(name: str, grants: int, tier: dict) -> tuple[str, list[str], list[str]]:
    """(task, facts, fallback texts) for a player reaching Diamond or Black Diamond."""
    black = tier["key"] == "black"
    perks = (f"{tier['pct']}% better odds (every win at blackjack, slots, video poker, roulette, craps and the races pays {tier['pct']}% "
             "more), the High Roller Room (red velvet, a chandelier, no max bet), the one-tap reload and a black "
             "diamond badge" if black else
             f"{tier['pct']}% better odds (every win at blackjack, slots, video poker, roulette, craps and the races pays {tier['pct']}% "
             "more), the one-tap reload (tap the statement instead of typing it) and a Diamond badge on the Leaderboard")
    task = (f"Write ONE group post congratulating {name} on reaching {tier['name']} in Picky's Losers Casino. Welcome "
            f"them to the {'very top' if black else 'Diamond club'}, name the perks, and roast them for how many "
            "times they went broke and begged to get there.")
    facts = [f"{name} has gone broke and certified the reload statement {_n(grants)} times in Picky's Losers Casino "
             f"(each time for a {_n(REFILL)} Picky Buck refill).",
             f"{tier['name']} unlocks at {_n(tier['at'])} reloads.",
             f"{tier['name']} perks: {perks}.",
             (f"Diamond is {TIERS[0]['at']} reloads (5%); Black Diamond is the top tier." if black else
              f"Next tier: Black Diamond at {_n(TIERS[1]['at'])} reloads ({TIERS[1]['pct']}% better odds and the High "
              "Roller Room)."),
             f"Casino link: {URL}"]
    fallback = [f"{name} has gone broke {_n(grants)} times in the Losers Casino. Most people would be ashamed. "
                f"{name} got promoted: {tier['name']} member.",
                f"{tier['name']} perks: {perks}."]
    return task, facts, fallback


JP_MACHINES = {"tailgate": "Tailgate Inferno", "goldrush": "Prospector's Gold", "neon": "Neon 7s",
               "classic": "Picky's Classic", "job": "Jacks or Better", "deuces": "Deuces Wild",
               "ddb": "Double Double Bonus"}
JP_HOW = {"mystery": "it dropped on a random spin (the {tier} must hit before it gets too big)",
          "crowns": "a line of Picky Crowns", "royal": "a royal flush on max coins"}


def jackpot_key(win_id) -> str:
    return f"casino-jackpot:{win_id}"


def jackpot_post(name: str, row: dict) -> tuple[str, list[str], list[str]]:
    """(task, facts, fallback texts) for a Minor / Major / Grand progressive jackpot hit."""
    tier = row.get("name") or str(row.get("tier") or "").title()
    amt = _n(int(row.get("amount") or 0))
    where = JP_MACHINES.get(row.get("machine") or "", "video poker" if row.get("game") == "poker" else "the slots")
    how = JP_HOW.get(row.get("how") or "", "a jackpot hit").format(tier=tier)
    task = (f"Write ONE short, loud group post: {name} just hit the {tier} progressive jackpot in Picky's Losers "
            "Casino. Bells, sirens, the whole floor stops. Hype it, then remind the rest of the league the pot "
            "is back at its starting amount.")
    facts = [f"{name} won the {tier} progressive jackpot: {amt} Picky Bucks on {where}, with {how}.",
             "The progressive is one casino-wide pot fed by a slice of every slots and video poker bet; a won tier "
             "resets to its starting amount and only one player can take it.",
             f"Casino link: {URL}"]
    fallback = [f"JACKPOT! {name} just hit the {tier} progressive for {amt} Picky Bucks on {where}. "
                f"The {tier} is back at its starting amount. Go get it: {URL}"]
    return task, facts, fallback


def jackpot_events(get, teams) -> list[tuple[str, str, list[str], list[str]]]:
    """Minor / Major / Grand hits from the last 2 days (the Mini is too small to post). A read failure (an
    older database without the progressive) just means no jackpot posts."""
    try:
        rows = get("rpc/casino_jackpot_unposted") or []
    except Exception as e:  # noqa: BLE001  the other casino posts still go
        log.warning("casino jackpot read failed: %r", e)
        return []
    names = {str(t["team_id"]): t["team_name"] for t in teams}
    out = []
    for r in rows if isinstance(rows, list) else []:
        who = names.get(str(r.get("team_id")))
        if who and r.get("tier") in ("minor", "major", "grand") and r.get("id") is not None:
            out.append((jackpot_key(r["id"]),) + jackpot_post(who, r))
    return out


def events(get) -> list[tuple[str, str, list[str], list[str]]]:
    """Every casino event that has a group post: [(key, task, facts, fallback)], the Lord first, progressive
    jackpot hits last. get = a service-key REST GET returning rows."""
    out = []
    teams = get("teams?select=team_id,team_name,user_id,is_exhibition") or []
    lo = _lord_row(get(LORD_SELECT) or [], teams)
    if lo and lo.get("reign") is not None:
        out.append((lord_key(lo["reign"]),) + lord_post(lo["team"], lo["balance"]))
    first = {}
    for t in sorted(teams, key=lambda t: int(t["team_id"])):
        if t.get("user_id") and not t.get("is_exhibition"):
            first.setdefault(t["user_id"], t)
    rows = get(f"casino_wallets?select=user_id,broke_grants&broke_grants=gte.{TIERS[0]['at']}") or []
    for w in sorted(rows, key=lambda w: -int(w.get("broke_grants") or 0)):
        t, tier = first.get(w.get("user_id")), tier_of(w.get("broke_grants"))
        if t and tier:
            out.append((tier_key(tier["key"], t["team_id"]),) + tier_post(t["team_name"], int(w["broke_grants"]), tier))
    return out + jackpot_events(get, teams)


def tick_events(get, dry_run: bool | None = None, now=None, echo=print, ob=None, compose=None) -> str | None:
    """group_posts' 5-minute tick: at most ONE casino event post per tick (group_outbox.post kind "announce", its
    once-only keys), each in Picky's own words (compose(task, facts) -> texts or None; the fallback when the writer
    fails). OFF (returns "off", posts and marks nothing, so events wait) unless PICKY_CASINO_GROUP_POSTS=1. Waits
    through quiet hours and a full daily cap, so an event is never dropped. Returns None (nothing to post / casino
    off) or what happened."""
    if not on():
        return None
    if not posts_on():
        return "off"
    if ob is None:
        import group_outbox as ob
    todo = [e for e in events(get) if not ob.done(e[0])]
    if not todo:
        return None
    import datetime as dt
    now = now or dt.datetime.now(ob.CT)
    cfg = ob.config()
    live = not (cfg["dry_run"] if dry_run is None else dry_run)
    if live and ob.in_quiet_hours(now, cfg):
        return "wait-quiet"
    if live and ob._posts_last_day() >= int(cfg["daily_cap"]) - 1:
        return "wait-cap"
    key, task, facts, fallback = todo[0]
    texts = None
    if compose:
        try:
            texts = compose(task, facts)
        except Exception as e:  # noqa: BLE001  the fallback still posts
            log.warning("casino post writer failed: %r", e)
    return ob.post("announce", texts or fallback, key, expires_s=12 * 3600, dry_run=dry_run, now=now, echo=echo)


# ---------------------------------------------------------------- send-point fix
def _phrase_rx(names: list[str]) -> re.Pattern:
    who = "|".join(re.escape(n) for n in names)
    return re.compile(rf"[\"“]?\b(?:{who})(?:'s)? (?:is|was) (?:the )?smartest\b[^\"”.!?\n]{{0,40}}?\b(?:genius|ever met)\b"
                      r"(?:[^\"”.!?\n,;:]{0,20}?\bmet\b)?[\"”]?", re.I)


_PHRASE_RX = _phrase_rx([OLD_LORD])


def fix_phrase(text: str, snap: dict | None = None) -> str:
    """A quoted refill statement must be the exact words the page checks right now (the Lord's once one is crowned,
    from the cached snapshot by default); a model's near-miss, or the retired Chuck P one, gets the real one."""
    snap = snap if snap is not None else _cache.get("snap")
    want = phrase(snap)
    lo = lord(snap)
    rx = _phrase_rx([OLD_LORD] + ([lo["team"], lo.get("phrase_name") or lo["team"]] if lo else []))

    def sub(m):
        return m.group(0) if want.lower() in m.group(0).lower() else f"\"{want}\""
    return rx.sub(sub, text or "")
