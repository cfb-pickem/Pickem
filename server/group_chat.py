"""
Picky in the league's iMessage group chat: a localhost-only sidecar.

  POST /group  {"handle": "+1...", "text": "@Picky who's winning?"}
               header X-Picky-Group-Secret: <keychain drake / CFB_PICKEM__PICKY_GROUP_SECRET>
               -> {"reply": "..."}
  GET  /health -> {"ok": true}

The watcher in the `picky` macOS user (tools/picky-imessage/) calls this. It
runs chat.py's own /chat pipeline in-process (imported, never edited, so
com.pickem.chat needs no restart) with these group-chat changes:

  PRIVACY. The group is public to every member. Supabase reads use Picky the
  player's own session, which has no visible league team, so
  filter_visible_picks keeps only picks the site shows any member about
  another member (locked games). The sender's own unlocked picks never enter
  the context, and the you-block's own-status line is dropped (it would read
  NOT made). Who has picks in (made / not yet, never the picks) comes from
  chat.py's SUBMISSION STATUS rider, the same public RPC as the site's Weekly
  Submissions panel. The privacy invariant is asserted on every request.

  PERSONA. ctx["you"] is set to the sender's team (from the private handle
  map), so the Blinkstradamus opener, Ackbar nemesis, DaddyFreeman, Dear
  Leader and every other caller-keyed bit fire as on the site.

  FORMAT. A group-text rider plus a hard trim: 1-3 sentences.

  DMs (dm=true from the watcher, no @Picky needed). A mapped league member
  gets the website exactly as if logged in: a real session for THEIR user is
  minted (same magic-link mint as Picky's) and every hook below steps aside,
  so chat.py runs unmodified with their picks and private data. An unmapped
  sender the watcher allowlisted gets the public (teamless) group context.

  HISTORY. Each chat (group guid, or DM handle) keeps a rolling history, the
  last chat.MAX_HISTORY_TURNS turns within HISTORY_TTL, in a private 0600 file
  that survives restarts. Group and DM histories never mix. In the group, the
  model sees only the sender's own exchanges with Picky; the last few group
  messages (any sender, from the watcher's "recent") ride as a read-only
  RECENT GROUP CHAT block in the tail, digits and emails scrubbed.

  PICTURES. chat.py's picture route runs as on the site; the image comes back
  as base64 and the watcher sends it as an attachment.

  PLAYOFF MATH. "what do I need to make playoffs" (and "what does Liam need",
  "am I eliminated", magic numbers) is answered straight from playoff_race,
  no model, in every mode: exact numbers. Other playoff-race questions get
  playoff_race's exact per-member block in place of chat.race_note.

  PROACTIVE POSTS. POST /outbox hands the watcher the next queued group post
  (group_outbox.py: kill switch, dry run, detected league group) and takes the
  watcher's list of group chats for detection; POST /outbox/ack closes it.

  EXTRA GROUPS (Charlie 2026-11-30). Besides the league group, the group chats in the private
  picky_extra_groups.json (Pond Poll, a weekly top-25 ranking group) get the same replies, with their own
  rider, named non-league guests who never get league data, no league automation, nothing shared with the
  league chat (callbacks, member memory) and their own daily reply cap. See "extra groups" below.

The handle map is private: /Users/Agent/cfb-pickem-private/picky_group_members.json
(never in this public repo). Unknown senders are a generic league member.
"""

from __future__ import annotations

import asyncio
import contextlib
import contextvars
import hmac
import json
import logging
import os
import plistlib
import random
import re
import subprocess
import sys
import time
from dataclasses import dataclass
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
# Same model settings as the live service, so group answers match the site.
_PLIST = Path.home() / "Library/LaunchAgents/com.pickem.chat.plist"
if _PLIST.exists():
    for _k, _v in (plistlib.loads(_PLIST.read_bytes()).get("EnvironmentVariables") or {}).items():
        if _k != "PORT":
            os.environ.setdefault(_k, str(_v))

import httpx  # noqa: E402
from fastapi import FastAPI, HTTPException, Request  # noqa: E402
from fastapi.responses import JSONResponse  # noqa: E402
from starlette.requests import Request as StarletteRequest  # noqa: E402

import burn_book  # noqa: E402  (no-repeat screen at the send point)
import callbacks  # noqa: E402
import chat  # noqa: E402
import flag_flub  # noqa: E402
import group_outbox  # noqa: E402
import live_flag  # noqa: E402
import ollama_gate  # noqa: E402
import live_games  # noqa: E402
import maintenance  # noqa: E402
import fact_guard  # noqa: E402
import gameday  # noqa: E402  (Saturday DM lanes: any game's score/stats/drives/TV in code, one short text)
import matchup_guard  # noqa: E402
import member_memory  # noqa: E402  (forget handler, receipt check, Charlie rule)
import nemesis  # noqa: E402  (Ackbar always gets a real-fact jab)
import beef  # noqa: E402  (TEMP 2026-11-27: Opus-written replies to every text from the beef target)
import group_voice  # noqa: E402  (how the league group talks: a style rider on group replies only)
import humanize  # noqa: E402  (AI-tell scrub on every outgoing reply and post; PICKY_HUMANIZE=0 turns it off)
import line_rail  # noqa: E402  (pool-line rail inside humanize.reply: every spread checked vs the real lines, 12-08)
import bowl_trivia  # noqa: E402  (bowl trivia card: the in-passing tail; its rail runs in humanize.reply, 12-09)
import bowl_quiz  # noqa: E402  (Picky's Bowl Trivia: live multiple choice, one open at a time, 15-min reveal, 12-09)
import answer_first  # noqa: E402  (helpful first: insist follow-ups, tone asks, honest data gaps)
import dm_memes  # noqa: E402  (per-member meme GIF on 1-on-1 DM replies only, never the group or the site)
import picky_brain  # noqa: E402
import tool_brain  # noqa: E402  (agentic tool path; OFF unless PICKY_ARCH=tools)
import casino  # noqa: E402  (Picky's Losers Casino: the exact refill phrase at the send point)
import picky_coach  # noqa: E402  (Opus coach mode: review prompt, checks, lessons; the call is _coach below)
import freeze  # noqa: E402
import pictures  # noqa: E402
import picky_zh  # noqa: E402
import picky_reveal  # noqa: E402  (Picky's own sides stay hidden in the group till the picks lock at kickoff)
import status_ask  # noqa: E402  ("has Clam submitted yet?": nobody else's status before the picks show)
import rare_bits  # noqa: E402
import real_kick  # noqa: E402
import router  # noqa: E402
import playoff_race  # noqa: E402

log = logging.getLogger("picky-group")
logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(message)s")

PORT = int(os.environ.get("PICKY_GROUP_PORT", "8768"))
# side (test) sidecars only: answer eval/run.py's "exam-..." group chats despite the league-group-only rule
EXAM_CHATS = os.environ.get("PICKY_GROUP_EXAM") == "1"
SECRET_SERVICE = "CFB_PICKEM__PICKY_GROUP_SECRET"
SERVICE_KEY_SERVICE = "CFB_PICKEM__SUPABASE_SERVICE_KEY"
MEMBERS_FILE = Path(os.environ.get(
    "PICKY_GROUP_MEMBERS", "/Users/Agent/cfb-pickem-private/picky_group_members.json"))
HISTORY_FILE = Path(os.environ.get(
    "PICKY_IMESSAGE_HISTORY", "/Users/Agent/cfb-pickem-private/picky_imessage_history.json"))
HISTORY_TTL = 2 * 3600  # seconds; older turns drop out of a chat's history
# Every sent exchange (team name, never a handle), kept 14 days, private: the
# nightly style-LoRA cycle rewrites the week's weak replies into training data.
EXCHANGE_LOG = Path(os.environ.get(
    "PICKY_EXCHANGE_LOG", "/Users/Agent/cfb-pickem-private/picky_exchanges.jsonl"))
EXCHANGE_DAYS = 14
DM_MAX_CHARS = 1500
MAX_SENTENCES = 3
MAX_CHARS = 480
# Text Picky's path is always picky_brain.py (understand -> draft -> reroll, every draft through chat.py's
# filters). The PICKY_BRAIN=0 single-pass loop was deleted 2026-11-17 (review section 4: its send-point chain
# had already diverged).

GROUP_RIDER = (
    "\n\nGROUP TEXT: you're answering in the league's iMessage group chat. Every member reads "
    "it. Reply like a group text: 1 to 3 short sentences, no lists, no headers. Answer what they "
    "actually asked first, then the personality. Never reveal anyone's picks for games that haven't "
    "kicked off, or anyone's phone number or email; if asked, say picks unlock at kickoff. Who has "
    "made picks: only the asker's own, from a SUBMISSION STATUS block."
)
DM_RIDER = ("\n\nTEXT MESSAGE: you're texting this member 1-on-1 over iMessage. Plain text only: "
            "no markdown, no headers, no bullet lists.")
# the site's chat box (POST /web, forwarded by chat.py /chat): the DM pipeline, a web rider in place of iMessage
WEB_RIDER = ("\n\nWEB CHAT: this member is chatting with you in the league website's chat box. Plain text only: "
             "no markdown, no headers, no bullet lists.")
PUBLIC_DM_RIDER = (
    "\n\nTEXT MESSAGE: you're texting 1-on-1 over iMessage with someone who isn't matched to a "
    "league team. Plain text, no markdown. Never reveal anyone's picks for games that haven't "
    "kicked off, whether anyone has made their picks yet, or anyone's phone number or email; if "
    "asked, say picks unlock at kickoff."
)


def _keychain(service: str) -> str | None:
    r = subprocess.run(["security", "find-generic-password", "-a", "drake", "-s", service, "-w"],
                       capture_output=True, text=True, timeout=10)
    return r.stdout.strip() or None


async def line_rail_ready() -> None:
    """The pool-line rail's games table, refreshed when stale (one REST read per GAMES_TTL). Never blocks a reply."""
    if not line_rail.stale():
        return
    try:
        async with httpx.AsyncClient() as c:
            await line_rail.ensure(c, VIEWER._h(), chat.REST)
    except Exception as e:  # noqa: BLE001
        log.warning("line rail refresh failed: %s", str(e)[:120])


# -----------------------------------------------------------------------------
# trigger + handles (the watcher has its own copy of the trigger; both tested)
# -----------------------------------------------------------------------------

# '@Picky', and the iPhone forms of his handle: '@pickempicky', '@pickempicky@gmail.com', or the
# mention pill's bare 'pickempicky@gmail.com' (live 2026-11-15: TG's '@pickempicky@gmail.com ...' got
# no reply). The watcher keeps the same regex.
# @Picky / his handle anywhere, or a text that STARTS with the word "Picky" (Charlie 2026-11-23: "Picky what...",
# "picky, who...", "PICKY!"; not "Pickyyy", "Pickle" or "picky" mid-sentence). Same regex in the watcher.
TRIGGER = re.compile(r"(?<![\w@])@\s?picky(?![\w@])|(?<![\w.])@?\s?pickempicky(?:@gmail\.com)?(?![\w@])"
                     r"|^\s*picky(?![\w@])", re.I)
MENTION = re.compile(TRIGGER.pattern.rsplit("|", 1)[0], re.I)  # the @ forms only: what a DM's text loses


# 'Nebraska–Iowa' / 'Michigan–Ohio State' (en/em dash, no spaces; phones and copy-paste make them): the team resolver
# only reads a hyphen there, so those asks found no game (genius w13: wind, total and h2h asks went to the full brain)
_JOIN_DASH = re.compile(r"(?<=\S)[\u2010-\u2015](?=\S)")


def norm_dashes(text: str) -> str:
    """An en/em dash joining two words or numbers -> '-', a minus sign -> '-'. Spaced dashes are left alone."""
    return _JOIN_DASH.sub("-", (text or "").replace("\u2212", "-"))


def strip_trigger(text: str, dm: bool = False) -> str:
    """The text without its trigger. A DM keeps a leading "Picky" (DMs never needed one: their text is unchanged)."""
    out = re.sub(r"\s+", " ", (MENTION if dm else TRIGGER).sub(" ", norm_dashes(text)))
    out = re.sub(r"\s+([,.!?;:])", r"\1", out).strip(" ,:;-")
    return out if re.search(r"\w", out) else "hey"  # just the trigger ("PICKY!", "@Picky?"): a hello


def norm_handle(h: str) -> str:
    h = (h or "").strip()
    if h.lower().startswith(("mailto:", "tel:")):
        h = h.split(":", 1)[1]
    if "@" in h:
        return h.lower()
    d = re.sub(r"\D", "", h)
    if len(d) == 10:
        d = "1" + d
    return "+" + d if d else ""


@dataclass
class Sender:
    handle: str
    team: str | None = None
    team_id: int | None = None
    user_id: str | None = None
    name: str | None = None


def is_guest(handle: str) -> bool:
    """A non-member Charlie OKs to DM Picky (public mode, no team): the members file's "guests" list
    [{"name", "handles"}], re-read live, so no watcher config or restart (Charlie 11-19, Pepto)."""
    h = norm_handle(handle)
    try:
        data = json.loads(MEMBERS_FILE.read_text())
    except (OSError, ValueError):
        return False
    return bool(h) and any(norm_handle(x) == h for g in data.get("guests") or [] for x in g.get("handles") or [])


_members_cache: tuple[float, dict] = (0.0, {})


def load_members() -> dict[str, dict]:
    """handle -> {"team", "name"} from the private map (re-read when it changes)."""
    global _members_cache
    try:
        mtime = MEMBERS_FILE.stat().st_mtime
    except OSError:
        return {}
    if mtime == _members_cache[0]:
        return _members_cache[1]
    try:
        data = json.loads(MEMBERS_FILE.read_text())
    except (OSError, ValueError) as e:
        log.warning("members map unreadable: %s", e)
        return _members_cache[1]
    out = {}
    for m in data.get("members") or []:
        for h in m.get("handles") or []:
            if norm_handle(h):
                out[norm_handle(h)] = {"team": m.get("team"), "name": m.get("name") or None}
    _members_cache = (mtime, out)
    return out


# -----------------------------------------------------------------------------
# extra groups (Charlie 2026-11-30): group chats besides the league where Picky answers the same way (same
# brain, voice and @Picky triggers). First one: Pond Poll, a weekly CFB top-25 ranking group with one non-league
# guest. Private config, re-read live: {"groups": [{"guid", "tag", "name", "kind", "about", "daily_replies",
# "guests": [{"name", "handles"}]}]}. Different from the league chat:
#   - guests aren't league members: named, never a team / record / picks; a guest's league ask gets a code line
#   - no league automation: outbox posts, beef, nudges only ever target group_outbox's league group_guid
#   - nothing crosses between groups: history / no-repeat / callbacks are per chat; this chat's exchanges never
#     feed callbacks or member memory, and member-memory lines / callbacks never ride its replies
#   - its own daily reply cap (daily_replies per CT day, EXTRA_CAPS_FILE); exchange-log rows carry "group": tag
# -----------------------------------------------------------------------------

EXTRA_GROUPS_FILE = Path(os.environ.get(
    "PICKY_EXTRA_GROUPS", "/Users/Agent/cfb-pickem-private/picky_extra_groups.json"))
EXTRA_CAPS_FILE = Path(os.environ.get(
    "PICKY_EXTRA_GROUP_CAPS", "/Users/Agent/cfb-pickem-private/picky_extra_group_caps.json"))
RANKINGS_DIR = Path(os.environ.get("PICKY_RANKINGS_DIR", "/Users/Agent/cfb-pickem-private/rankings-group"))
EXTRA_DAILY_DEFAULT = 40
# the extra group this /group request is in (its config), None in the league group and DMs
EXTRA: contextvars.ContextVar[dict | None] = contextvars.ContextVar("picky_group_extra", default=None)
_extra_cache: tuple[float, dict] = (0.0, {})


def _gkey(guid: str) -> str:
    """'any;+;abc' and 'iMessage;+;abc' are the same chat."""
    return str(guid or "").split(";", 1)[-1]


def extra_group(chat_id: str) -> dict | None:
    """The extra group's config for this chat guid, else None (the league group is never one)."""
    global _extra_cache
    if not chat_id or _gkey(chat_id) == _gkey(group_outbox.config().get("group_guid") or ""):
        return None
    try:
        mtime = EXTRA_GROUPS_FILE.stat().st_mtime
    except OSError:
        return None
    if mtime != _extra_cache[0]:
        try:
            data = json.loads(EXTRA_GROUPS_FILE.read_text())
            _extra_cache = (mtime, {_gkey(g["guid"]): g for g in data.get("groups") or []
                                    if g.get("guid") and g.get("enabled", True)})
        except (OSError, ValueError, KeyError, TypeError) as e:
            log.warning("extra groups file unreadable: %s", e)
    return _extra_cache[1].get(_gkey(chat_id))


def group_guest(g: dict | None, handle: str) -> str | None:
    """A named guest of this extra group (not a league member), else None."""
    h = norm_handle(handle)
    for x in (g or {}).get("guests") or []:
        if h and any(norm_handle(y) == h for y in x.get("handles") or []):
            return str(x.get("name") or "a guest")
    return None


def _ct_day() -> str:
    import datetime as _dt
    from zoneinfo import ZoneInfo
    return _dt.datetime.now(ZoneInfo("America/Chicago")).date().isoformat()


def extra_cap_left(g: dict) -> int:
    try:
        d = json.loads(EXTRA_CAPS_FILE.read_text()).get(g["tag"]) or {}
    except (OSError, ValueError):
        d = {}
    used = int(d.get("n") or 0) if d.get("day") == _ct_day() else 0
    return int(g.get("daily_replies") or EXTRA_DAILY_DEFAULT) - used


def extra_cap_spend(g: dict) -> None:
    try:
        data = json.loads(EXTRA_CAPS_FILE.read_text())
    except (OSError, ValueError):
        data = {}
    d = data.get(g["tag"]) or {}
    day = _ct_day()
    data[g["tag"]] = {"day": day, "n": (int(d.get("n") or 0) if d.get("day") == day else 0) + 1}
    try:
        EXTRA_CAPS_FILE.parent.mkdir(parents=True, exist_ok=True)
        tmp = EXTRA_CAPS_FILE.with_suffix(".tmp")
        tmp.write_text(json.dumps(data))
        os.replace(tmp, EXTRA_CAPS_FILE)
    except OSError as e:
        log.warning("extra group cap file: %s", e)


def ballot_block() -> str:
    """Picky's latest verified top-25 ballot from the rankings group (state.json, plus the records in
    ballot-weekN.json), or ''."""
    try:
        weeks = json.loads((RANKINGS_DIR / "state.json").read_text()).get("weeks") or {}
        wk = max((int(k) for k, v in weeks.items() if v.get("verified") and v.get("ballot")), default=None)
    except (OSError, ValueError, AttributeError):
        return ""
    if wk is None:
        return ""
    teams = weeks[str(wk)]["ballot"]
    try:
        rec = {b["rank"]: b.get("record") for b in json.loads(
            (RANKINGS_DIR / f"ballot-week{wk}.json").read_text()).get("ballot") or []}
    except (OSError, ValueError, KeyError, TypeError):
        rec = {}
    rows = [f"{i}. {t}" + (f" ({rec[i]})" if rec.get(i) else "") for i, t in enumerate(teams, 1)]
    return (f"\nYOUR BALLOT (week {wk}, your own top 25, already in the group's sheet; talk about it and defend it "
            "when asked, these ranks are the only ones you claim): " + "; ".join(rows) + ".")


def extra_rider(g: dict, s: "Sender") -> str:
    """The group-text rider for an extra group (in place of GROUP_RIDER)."""
    guest = group_guest(g, s.handle)
    if guest:
        who = (f" This text is from {guest}, a guest in this chat who is NOT in the pick'em league: no team, record, "
               f"picks, standing or league stats. Call him {guest}; never give him league numbers or make any up.")
    elif s.team:
        who = f" Call them \"{s.team}\" (their league team name), never a real first name."
    else:
        who = " This person isn't matched to anyone: don't guess who, and don't treat them as a league member."
    ballot = ballot_block() if g.get("kind") == "rankings" else ""
    return (f"\n\nGROUP TEXT: you're answering in \"{g.get('name') or 'a group chat'}\", an iMessage group that is NOT "
            f"the pick'em league chat. {g.get('about') or ''} Everyone in it reads it, including people who aren't in "
            "the league. Reply like a group text: 1 to 3 short sentences, no lists, no headers. Answer what they "
            "actually asked first, then the personality. Pick'em league business mostly stays in the league chat: "
            "never reveal anyone's picks for games that haven't kicked off, or anyone's phone number or email, and "
            "don't bring the league up unless a league member asks." + who + ballot)


# a guest's ask about the pick'em league (or a member's league numbers): a code line, never league data
GUEST_LEAGUE_ASK = re.compile(r"\b(pick ?'?em|pool|league|standings?|leader ?board|jackpot|blackjack|casino|"
                              r"the pit|buy-?in|payouts?|picks? (are|is) (in|due)|made (their|his|her) picks)\b", re.I)
GUEST_MEMBER_STAT = re.compile(r"\b(record|standings?|place|ats|against the spread|covers?|picked|pick (in|for|on)|"
                               r"winning|losing|playoff (spot|chances)|eliminated)\b", re.I)
GUEST_SELF = re.compile(r"\b(my|am i|i'?m|me)\b.{0,40}\b(record|standings?|place|picks|playoff (spot|chances)|"
                        r"winnings?)\b|\b(record|standings?|place|picks)\b.{0,20}\b(am i|i'?m|me|my)\b", re.I)
GUEST_KINDS = {"lw_pick", "my_picks", "others", "payout", "pit_send", "jackpot_hit", "leader_vs", "chase",
               "standings", "results", "weeks_left", "worst", "rules", "strategy", "blackjack", "recall",
               "playoff", "scenario"}
GUEST_LINES = ["That's pick'em league stuff, {name}, and you're not in the league. Ask me about rankings though.",
               "League business stays in the league, {name}. Happy to argue the top 25 with you.",
               "You're not in the pick'em, {name}, so no league numbers for you. Rankings or games, I'm in."]


def guest_league_ask(q: str, route) -> bool:
    if GUEST_LEAGUE_ASK.search(q) or GUEST_SELF.search(q):
        return True
    if getattr(route, "lane", "") == "fact" and getattr(route, "kind", "") in GUEST_KINDS:
        return True
    try:  # a member named (team or first name; short ones like "TG" case-sensitive): race_target's matcher
        named = race_target(q, Sender(handle=""))[0]
    except Exception:  # noqa: BLE001  unknown = not a member ask
        named = None
    return bool(named) and bool(GUEST_MEMBER_STAT.search(q))


# -----------------------------------------------------------------------------
# Supabase: Picky the player's session (no visible league team) for reads
# -----------------------------------------------------------------------------


class Viewer:
    def __init__(self):
        self.key = None
        self.uid = None
        self.jwt, self.exp = None, 0.0
        self.teams: dict[str, dict] = {}
        self.teams_at = 0.0
        self.members: dict[str, tuple[str, float]] = {}

    def _h(self):
        if not self.key:
            self.key = _keychain(SERVICE_KEY_SERVICE)
            if not self.key:
                raise HTTPException(status_code=500, detail="no_service_key")
        return {"apikey": self.key, "Authorization": f"Bearer {self.key}"}

    async def refresh_teams(self, c: httpx.AsyncClient) -> None:
        if time.time() - self.teams_at < 600 and self.teams:
            return
        r = await c.get(f"{chat.REST}/teams?select=team_id,team_name,user_id,is_exhibition",
                        headers=self._h(), timeout=10)
        r.raise_for_status()
        rows = r.json()
        self.teams = {t["team_name"].lower(): t for t in rows if not t["is_exhibition"]}
        picky = next((t for t in rows if t["is_exhibition"]), None)
        if not picky or not picky.get("user_id"):
            raise HTTPException(status_code=500, detail="no_picky_player")
        self.uid = picky["user_id"]
        self.teams_at = time.time()

    async def _mint(self, c: httpx.AsyncClient, uid: str) -> str:
        """A real (RLS-bound) JWT for one user. Same magic-link mint as
        eval/run.py; generate_link sends no email."""
        h = self._h()
        email = (await c.get(f"{chat.AUTH}/admin/users/{uid}", headers=h, timeout=15)).json()["email"]
        link = (await c.post(f"{chat.AUTH}/admin/generate_link", headers=h,
                             json={"type": "magiclink", "email": email}, timeout=15)).json()
        tok = (link.get("properties") or link)["hashed_token"]
        s = (await c.post(f"{chat.AUTH}/verify", headers={"apikey": chat.SUPABASE_ANON},
                          json={"type": "magiclink", "token_hash": tok}, timeout=15)).json()
        return s["access_token"]

    async def session(self, c: httpx.AsyncClient) -> str:
        """Picky the player's session (no visible league team), cached ~50 min."""
        await self.refresh_teams(c)
        if self.jwt and time.time() < self.exp:
            return self.jwt
        self.jwt, self.exp = await self._mint(c, self.uid), time.time() + 3000
        return self.jwt

    async def member_session(self, c: httpx.AsyncClient, uid: str) -> str:
        """A mapped member's own session, for their 1-on-1 DMs only (~50 min cache)."""
        hit = self.members.get(uid)
        if hit and time.time() < hit[1]:
            return hit[0]
        jwt = await self._mint(c, uid)
        self.members[uid] = (jwt, time.time() + 3000)
        return jwt

    def sender(self, handle: str) -> Sender:
        h = norm_handle(handle)
        m = load_members().get(h) or {}
        t = self.teams.get((m.get("team") or "").lower())
        if not t:
            return Sender(handle=h, name=m.get("name"))
        return Sender(handle=h, team=t["team_name"], team_id=t["team_id"], user_id=t["user_id"],
                      name=m.get("name"))


VIEWER = Viewer()
SENDER: contextvars.ContextVar[Sender | None] = contextvars.ContextVar("picky_group_sender", default=None)
# "group" | "dm" (a mapped member's DM: the site, unmodified) | "dm-public"
MODE: contextvars.ContextVar[str] = contextvars.ContextVar("picky_group_mode", default="group")


# True for a /web request (the site's chat box): mode "dm" with the caller's own site session
WEB: contextvars.ContextVar[bool] = contextvars.ContextVar("picky_group_web", default=False)
WEB_TEST: contextvars.ContextVar[bool] = contextvars.ContextVar("picky_group_web_test", default=False)


# when the current /group request started (the exchange log's "secs")
REQ_T0: contextvars.ContextVar[float] = contextvars.ContextVar("picky_group_t0", default=0.0)
# X-Picky-Test on /group (release canary, 15-min canary): answered normally, but nothing is saved (history,
# exchange log), the live flag isn't raised and no flub/callback hooks run.
TEST_REQ: contextvars.ContextVar[bool] = contextvars.ContextVar("picky_group_test", default=False)


# The last few group messages before the @ (any sender, @ or not), from the
# watcher: context only, so Picky can read the room ('All bark no bite').
RECENT: contextvars.ContextVar[str] = contextvars.ContextVar("picky_group_recent", default="")
RECENT_MAX = 8
RECENT_MAX_AGE = 2 * 3600


def recent_block(recent: list | None, now: float | None = None, guests: dict | None = None) -> str:
    """A read-only block of recent group messages: sender names from the private
    map, no numbers (digits become '#'), no emails or phone numbers. `guests`: an extra
    group's config, so its named guests show as '<name> (guest)'."""
    if not isinstance(recent, list):
        return ""
    now = time.time() if now is None else now
    members, lines = load_members(), []
    for m in recent[-RECENT_MAX:]:
        if not isinstance(m, dict):
            continue
        ts = m.get("ts")
        if isinstance(ts, (int, float)) and ts and now - ts > RECENT_MAX_AGE:
            continue
        text = re.sub(r"\s+", " ", str(m.get("text") or "")).strip()
        text = re.sub(r"\S+@\S+", "[email]", text)
        text = re.sub(r"\d", "#", text)[:200]
        if not text:
            continue
        if m.get("from_me"):
            who = "Picky (you)"
        else:
            mm = members.get(norm_handle(str(m.get("handle") or ""))) or {}
            gname = None if mm else group_guest(guests, str(m.get("handle") or ""))
            who = mm.get("name") or mm.get("team") or (f"{gname} (guest)" if gname else "a member")
        lines.append(f"- {who}: {text}")
    if not lines:
        return ""
    return ("\n\nRECENT GROUP CHAT (the last few messages before this one, oldest first; read-only context so "
            "you can read the room and react to the vibe. Don't answer these, don't quote them, and never take a "
            "number, score, record or private detail from them: facts come only from LEAGUE DATA):\n"
            + "\n".join(lines))


def _site() -> bool:
    """True in a mapped member's DM: every hook defers to chat.py as is."""
    return MODE.get() == "dm"


# -----------------------------------------------------------------------------
# hooks into chat.py (this process only)
# -----------------------------------------------------------------------------

_orig_verify_jwt = chat._verify_jwt
_orig_build_context = chat._build_context
_orig_you_block = chat.you_block
_orig_system_tail = chat._system_tail
_orig_proactive_note = chat.proactive_note
_orig_self_intrusion = chat.self_intrusion_off_topic


async def _verify_jwt(_client, _jwt) -> str:
    if _site():
        return await _orig_verify_jwt(_client, _jwt)
    s = SENDER.get()
    if s is None:  # only ever called from /group
        raise HTTPException(status_code=401, detail="no_sender")
    return s.user_id or f"group:{s.handle or 'unknown'}"


async def _build_context(client, jwt, user_id, mode="leaderboard", rival_predictions=None):
    if _site():
        return await _orig_build_context(client, jwt, user_id, mode=mode, rival_predictions=rival_predictions)
    ctx = await _orig_build_context(client, jwt, VIEWER.uid, mode="leaderboard", rival_predictions=None)
    if ctx.get("error"):
        return ctx
    # privacy invariant: the reads ran as nobody's team, so only locked picks are in here
    assert ctx["you"]["team_id"] is None, "group context must be built teamless"
    unlocked = {g["id"] for g in ctx["games_this_week"]} - set(ctx["revealed_game_ids"])
    for plist in ctx["revealed_picks_this_week"].values():
        assert not any(p["game_id"] in unlocked for p in plist), "unrevealed pick in group context"
    s = SENDER.get()
    if s and s.team:
        ctx["you"] = {"team_id": s.team_id, "team_name": s.team}
    ctx["you_have_picks_this_week"] = None
    box = CTX_BOX.get()
    if box is not None:
        box["ctx"] = ctx
    return ctx


def _you_block(ctx: dict) -> str:
    if _site():
        return _orig_you_block(ctx)
    out = _orig_you_block(ctx)
    out = out.replace("'s pick: not made yet", "'s pick: hidden until kickoff")
    return "\n".join(ln for ln in out.split("\n") if not re.search(r" has (NOT )?made picks this week\.$", ln))


GAMEDAY_RIDER = ("\n\nGAME DAY: they're texting from inside a stadium on a weak signal. Reply with ONE short text: "
                 "the answer in the first sentence, under 300 characters, no wind-up, no lists.")


def _system_tail(ctx: dict) -> str:
    if _site():
        s = SENDER.get()
        day = GAMEDAY_RIDER if not WEB.get() and s and gameday.short_for(s.team) else ""
        return _orig_system_tail(ctx) + (WEB_RIDER if WEB.get() else DM_RIDER) + day
    if MODE.get() == "dm-public":
        return _orig_system_tail(ctx) + PUBLIC_DM_RIDER + (
            " This person isn't matched to a team: treat them as a league member and don't guess who.")
    who = ""
    s = SENDER.get()
    g = EXTRA.get()
    if g and s:  # an extra group (Pond Poll): its own rider in place of the league's GROUP_RIDER
        return _orig_system_tail(ctx) + extra_rider(g, s) + group_voice.group_block(local=True) + RECENT.get()
    if s and s.team:  # team names only: the handle map's real names never reach the model (full exam 2026-11-16)
        who = f" Call them \"{s.team}\" (their league team name), never a real first name."
    if not (s and s.team):
        who = " This group member isn't matched to a team: treat them as a league member and don't guess who."
    # the group-voice rider (group_voice.py): group replies only, in this per-caller tail, never the shared prefix
    return _orig_system_tail(ctx) + GROUP_RIDER + who + group_voice.group_block(local=True) + RECENT.get()


picky_brain.install()
# a text reply is 1-3 sentences (157 live texts 2026-11-16: p99 111 tokens out, max 121); chat.py's 600 is
# for the site. This only bounds a runaway draft (~40 s at 600). JSON passes and translations set their own.
TEXT_NUM_PREDICT = int(os.environ.get("PICKY_TEXT_NUM_PREDICT") or 320)
chat.OLLAMA_OPTIONS["num_predict"] = TEXT_NUM_PREDICT
# up to 4 drafts per text, each one a chat.py request: the per-user limit is per draft
chat.RATE_LIMIT_PER_MIN = 40
chat._verify_jwt = _verify_jwt
chat.WEB_BRAIN = False  # the drafts call chat.chat in-process: never forward them back here
chat._build_context = _build_context
chat.you_block = _you_block
chat._system_tail = _system_tail
# Pictures run as on the site (the watcher sends the image as an attachment).
# The site's every-other-question "fact about the user" hook bolted the
# sender's own week onto group answers ("You're 4-0, Charlie"), even on a game
# question. Off in the group; on in a member's DM, as on the site.
chat.proactive_note = lambda *a, **k: _orig_proactive_note(*a, **k) if _site() else ""

# chat.py hands the model the sender's own graded week ("Say 'you're 4-0'")
# on every results question, then its self-intrusion filter drops exactly that
# sentence when the question isn't about the sender. 'roast Ackbar' opened
# "You're 4-0, while he's 3-1..." every time, lost it, and went out as "He
# took...". Records are public in the group, so let that sentence stand.
# Except a games question ("what did you think of this weekend's games?"): the
# answer is the slate, so the caller's record stays out there as on the site.
chat.self_intrusion_off_topic = (
    lambda *a, **k: _orig_self_intrusion(*a, **k) if MODE.get() != "group"
    else bool(chat.wants_games_recap(a[0], a[1])) and _orig_self_intrusion(*a, **k))

# chat.py's sentence filter drops bad sentences one at a time. On the site a
# member can ask again; in the group what's left goes out as is, and it reads
# as nonsense ("That's not luck..." after the opener that answered the question
# was dropped). Count drops per attempt so answer() can reroll.
DROPS: contextvars.ContextVar[list | None] = contextvars.ContextVar("picky_group_drops", default=None)
# the league ctx this text's drafts were built on (filled by _build_context), for the final fact pass
CTX_BOX: contextvars.ContextVar[dict | None] = contextvars.ContextVar("picky_group_ctx", default=None)
_orig_sentence_ok = chat.sentence_ok


def _sentence_ok(sent, *a, **kw):
    ok = _orig_sentence_ok(sent, *a, **kw)
    d = DROPS.get()
    if not ok and d is not None:
        d.append(sent)
    return ok


chat.sentence_ok = _sentence_ok

# The results guard drops contradicting sentences on its own and then appends
# facts_sentence (or falls back to templated_answer): count those as drops too.
for _name in ("facts_sentence", "templated_answer"):
    def _counted(facts, _f=getattr(chat, _name)):
        d = DROPS.get()
        if d is not None:
            d.append(_f.__name__)
        return _f(facts)
    setattr(chat, _name, _counted)


# The banter fast path (router lane "banter", plan W1): no required-facts appender ("For the record:
# ..." after a comeback), no results block or results guard, no code-picked body dodge in front of the
# line (the looks-bait burn-book lines carry their own dodge). The lane is read lazily: the brief's
# fallback can switch to banter after these were set up.
_orig_results_facts = chat.results_facts
_orig_ensure = chat._ensure
_orig_body_dodge = chat.body_dodge


def _results_facts(ctx, question):
    return None if picky_brain.lane() == "banter" else _orig_results_facts(ctx, question)


def _ensure(stream, need):
    if need:
        check, fallback = need
        need = (lambda t, c=check: picky_brain.lane() == "banter" or c(t), fallback)
    return _orig_ensure(stream, need)


def _body_dodge(ctx, question):
    return None if picky_brain.lane() == "banter" else _orig_body_dodge(ctx, question)


chat.results_facts = _results_facts
chat._ensure = _ensure
chat.body_dodge = _body_dodge


# -----------------------------------------------------------------------------
# playoff race: exact numbers (playoff_race.py), never the model's arithmetic
# -----------------------------------------------------------------------------

RACE_TTL = 120.0
_race_cache: tuple[float, tuple | None] = (0.0, None)


class _RaceDB:
    """Sync service-key reads for playoff_race.load (run in a thread)."""

    def __init__(self, key: str):
        self.h = {"apikey": key, "Authorization": f"Bearer {key}"}
        self.c = httpx.Client(timeout=20)

    def get(self, q: str) -> list:
        r = self.c.get(f"{chat.REST}/{q}", headers=self.h)
        r.raise_for_status()
        return r.json()

    def get_all(self, q: str, page: int = 1000) -> list:
        out, off = [], 0
        while True:
            rows = self.get(f"{q}&limit={page}&offset={off}")
            out += rows
            if len(rows) < page:
                return out
            off += page


def _load_race() -> tuple:
    VIEWER._h()  # loads the service key
    return playoff_race.load(_RaceDB(VIEWER.key))


async def race_data() -> tuple | None:
    """(results, meta), cached RACE_TTL seconds; None if the read fails."""
    global _race_cache
    if _race_cache[1] and time.time() - _race_cache[0] < RACE_TTL:
        return _race_cache[1]
    try:
        data = await asyncio.to_thread(_load_race)
    except Exception as e:  # noqa: BLE001  the model still has chat.py's own race note
        log.warning("playoff race read failed: %s", e)
        return None
    _race_cache = (time.time(), data)
    return data


def race_target(q: str, sender: Sender) -> tuple[str | None, bool]:
    """(team the question is about, is it the sender). A member named in the
    question wins; else the sender's own team."""
    names = group_outbox.member_names()
    for name, team in sorted({(n, t) for t, n in names.items()} | {(t, t) for t in names}, key=lambda x: -len(x[0])):
        if team == sender.team:
            continue
        if re.search(rf"(?<!\w){re.escape(name)}(?!\w)", q, re.I if len(name) > 3 else 0):
            return team, False
    if sender.team and re.search(r"\b(i|me|my|mine|i'?m|im|we|us)\b", q, re.I):
        return sender.team, True
    return None, False  # 'can Texas make the playoffs' isn't about a member: the model takes it


def race_answer(q: str, sender: Sender, data: tuple | None) -> str | None:
    if not data or not playoff_race.is_need_question(q):
        return None
    team, you = race_target(q, sender)
    res, meta = data
    if not team or team not in res:
        return None
    names = group_outbox.member_names()
    return playoff_race.need_answer(team, names.get(team) or team, res, meta, names, you=you)


_orig_race_note = chat.race_note


def _race_note(ctx: dict, question: str) -> str:
    data = _race_cache[1]
    if not data or not chat._RACE_ASK.search(question or "") or not _orig_race_note(ctx, question):
        return _orig_race_note(ctx, question)
    return playoff_race.model_block(data[0], data[1], group_outbox.member_names())


chat.race_note = _race_note


# -----------------------------------------------------------------------------
# reply shaping
# -----------------------------------------------------------------------------

# Submission status: Charlie OK'd naming who hasn't picked on 2026-11-15, then on
# 2026-12-01 (after the scorecard caught Picky telling one member whether another
# had picked): never a member's submission status. chat.own_submission keeps only
# the caller's own row, and only when the question is about the caller. What
# anyone picked stays hidden: the teamless context never holds an unlocked pick
# (asserted in _build_context) and chat.pick_claim_check drops a guessed one.

_SENT = router._SENT_SPLIT
ENSURED = "\u2063"  # _collect marks chat._ensure's required fact with it; the trims keep that sentence


def _split_ensured(text: str) -> tuple[str, str]:
    body, _, fact = (text or "").partition(ENSURED)
    return body, fact.replace(ENSURED, "").strip()


def group_trim(text: str) -> str:
    text, fact = _split_ensured(text)
    if fact:  # the computed answer (live score, cover margin...) survives the sentence cap
        body = group_trim(text) if text.strip() else ""
        return (body + " " + fact).strip()
    text = re.sub(r"\s+", " ", (text or "").replace("**", "")).strip()
    parts = [p for p in _SENT.split(text) if p.strip()]
    out = " ".join(parts[:MAX_SENTENCES]).strip()
    if len(out) > MAX_CHARS:
        cut = out[:MAX_CHARS]
        out = cut[: max(cut.rfind(". "), cut.rfind("! "), cut.rfind("? ")) + 1] or cut.rsplit(" ", 1)[0] + "..."
    return out


def drop_echo(text: str, question: str) -> str:
    """Drop an opener that just parrots the question back ("You're a pussy? Cute."
    to "you're a pussy"): every word of the leading question-sentence is in the question."""
    parts = [p for p in _SENT.split((text or "").strip()) if p.strip()]
    if not chat._HOSTILE.search(question or "") or len(parts) < 2 or not parts[0].rstrip().endswith("?"):
        return text
    qw = set(re.findall(r"[a-z']+", (question or "").lower().replace("’", "'")))
    sw = re.findall(r"[a-z']+", parts[0].lower().replace("’", "'"))
    if sw and all(w in qw for w in sw):
        rest = " ".join(parts[1:]).strip()
        rest = re.sub(r"^(cute|cute\.|wow|okay|ok|sure|adorable)[.!,]?\s+", "", rest, flags=re.I)
        return rest[:1].upper() + rest[1:] if rest else text
    return text


def dm_trim(text: str) -> str:
    """iMessage shows markdown literally: drop it, cap the length."""
    text, fact = _split_ensured(text)
    if fact:
        return (dm_trim(text) + " " + fact).strip() if text.strip() else fact
    text = re.sub(r"^\s{0,3}#{1,6}\s*", "", (text or "").replace("**", ""), flags=re.M).strip()
    if len(text) > DM_MAX_CHARS:
        cut = text[:DM_MAX_CHARS]
        text = cut[: max(cut.rfind(". "), cut.rfind("! "), cut.rfind("? ")) + 1] or cut.rsplit(" ", 1)[0] + "..."
    return text


async def _collect(resp) -> tuple[str, str | None]:
    """(text, image data-URL or None) out of chat.py's SSE stream."""
    out, image = [], None
    async for chunk in resp.body_iterator:
        for line in (chunk if isinstance(chunk, str) else chunk.decode()).split("\n"):
            if not line.startswith("data:"):
                continue
            p = line[5:].strip()
            if p == "[DONE]":
                continue
            try:
                obj = json.loads(p)
            except ValueError:
                continue
            if obj.get("content"):
                out.append((ENSURED if obj.get("ensured") else "") + obj["content"])
            if obj.get("image"):
                image = obj["image"]
    return "".join(out), image


# -----------------------------------------------------------------------------
# per-chat history (private file, survives restarts)
# -----------------------------------------------------------------------------

_HIST_LOCK = asyncio.Lock()


def _read_history() -> dict:
    try:
        return json.loads(HISTORY_FILE.read_text())
    except (OSError, ValueError):
        return {}


def load_history(key: str | None, now: float | None = None, sender: str | None = None) -> list[dict]:
    """The chat's recent turns. With `sender` (the group), only that member's own
    exchanges with Picky: the shared history put DaddyFreeman's picks in Ackbar's
    answer and would escalate at everyone after one member's insult. The rest of
    the group's talk rides as read-only RECENT GROUP CHAT."""
    if not key:
        return []
    now = time.time() if now is None else now
    turns = [t for t in _read_history().get(key) or [] if now - t.get("ts", 0) < HISTORY_TTL]
    if sender is not None:
        turns = [t for t in turns if t.get("sender") == sender]
    turns = turns[-chat.MAX_HISTORY_TURNS * 2:]
    while turns and turns[0].get("role") != "user":
        turns = turns[1:]
    return [{"role": t["role"], "content": t["content"]} for t in turns]


async def save_turn(key: str | None, question: str, reply: str, sender: str | None = None,
                    lane: str | None = None) -> None:
    if not key or not reply or (TEST_REQ.get() and not EXAM_CHATS):
        return
    async with _HIST_LOCK:
        now = time.time()
        data = _read_history()
        turns = [t for t in data.get(key) or [] if now - t.get("ts", 0) < HISTORY_TTL]
        turns += [{"role": "user", "content": question, "ts": now, "sender": sender},
                  {"role": "assistant", "content": reply, "ts": now, "sender": sender}]
        data[key] = turns[-chat.MAX_HISTORY_TURNS * 2:]
        data = {k: v for k, v in data.items() if v and now - v[-1]["ts"] < HISTORY_TTL}
        HISTORY_FILE.parent.mkdir(parents=True, exist_ok=True)
        tmp = HISTORY_FILE.with_suffix(".tmp")
        fd = os.open(tmp, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600)
        with os.fdopen(fd, "w") as f:
            json.dump(data, f)
        os.replace(tmp, HISTORY_FILE)
        log_exchange(key, question, reply, sender, now, lane)


def log_exchange(key: str, question: str, reply: str, sender: str | None, now: float,
                 lane: str | None = None) -> None:
    try:
        handle = sender or (key.split(":", 1)[1] if key.startswith("dm:") else "")
        team = (load_members().get(norm_handle(handle)) or {}).get("team") if handle else None
        if team is None and key.startswith("web:"):  # the site widget: the caller's team from their auth uid
            team = getattr(SENDER.get(), "team", None)
        row = {"ts": round(now), "mode": key.split(":", 1)[0], "team": team, "q": question, "a": reply}
        if lane:  # which router exit answered (scorecard: fact / banter / full / jailbreak)
            row["lane"] = lane
        g = EXTRA.get()
        if g and key.startswith("group:"):  # an extra group (Pond Poll): tagged, so harvests can tell it apart
            row["group"] = g.get("tag") or "extra"
            guest = group_guest(g, handle) if handle else None
            if guest:
                row["guest"] = guest
        # for the nightly flub loop: a handle-free chat id, the reply time, and side/exam traffic marked
        row["chat"] = flag_flub.chat_hash(key)
        if REQ_T0.get():
            row["secs"] = round(now - REQ_T0.get(), 1)
        if os.environ.get("PICKY_SIDE") or EXAM_CHATS or ":exam-" in key:
            row["side"] = 1
        if key.startswith("web:") and WEB_TEST.get():  # chat.py's forwarded X-Picky-Test ask (test=true)
            row["test"] = 1
        rows = EXCHANGE_LOG.read_text().splitlines() if EXCHANGE_LOG.exists() else []
        cut = now - EXCHANGE_DAYS * 86400
        rows = [r for r in rows if r.strip() and json.loads(r).get("ts", 0) >= cut] + [json.dumps(row)]
        tmp = EXCHANGE_LOG.with_suffix(".tmp")
        fd = os.open(tmp, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600)
        with os.fdopen(fd, "w") as f:
            f.write("\n".join(rows) + "\n")
        os.replace(tmp, EXCHANGE_LOG)
    except (OSError, ValueError) as e:
        log.warning("exchange log: %r", e)


PRIVACY_NOTE = "Everybody's picks stay hidden till they lock at the week's first kickoff; after that they're all on the site."


# Picky's own picks/leans in the GROUP (Charlie, 2026-11-19 15:41): hidden until the picks lock at kickoff
# (picky_reveal; regular season the week's first kickoff, playoffs per game), whoever has submitted.
# These lanes are about his graded past picks, never this week's sides.
PAST_PICK_KINDS = {"picky_record", "lw_pick", "results", "record"}


async def hidden_sides(mode: str, route) -> dict | None:
    """The open week's status when Picky's sides are still hidden from this reply (group only), else None."""
    if mode != "group" or getattr(route, "kind", "") in PAST_PICK_KINDS:
        return None
    st = await asyncio.to_thread(picky_reveal.group_status)
    return None if st["revealed"] else st


def other_teams(q: str) -> list[str]:
    try:
        import factstore
        return factstore.teams_in(q)
    except Exception:  # noqa: BLE001  unknown = treat the ask as a pool ask (hides more)
        return []


async def sides_guard(reply: str, q: str, mode: str, route, key: str) -> str:
    """A group reply that takes a side in an open-week pool game before the reveal becomes a dodge."""
    if mode != "group" or not reply or not picky_reveal.LEAN_TALK.search(reply):
        return reply
    st = await hidden_sides(mode, route)
    if st and picky_reveal.says_lean(reply, st["pool_teams"], q):
        log.info("picky sides hidden: reply took a side before the reveal, dodged")
        return picky_reveal.dodge(f"{key}:{q}")
    return reply


def no_repeat_screen(reply: str, q: str, team: str | None, key: str | None, route=None, charlie: bool = False) -> str:
    """Checklist 7 at the send point: a banter/roast reply that repeats a line, angle, opener or
    stock phrase (no_repeat ledger) goes out as a fresh burn-book line instead; what's sent is
    recorded. Fails open: a ledger/book error never blocks a reply. A banter-lane reply whose type
    burn_book can't see from the text alone (the brief's fallback, pile-ons, spirals) is recorded here."""
    try:
        if charlie:  # a fresh burn-book line would be a roast of Charlie: keep his reply, just record it
            if reply:
                burn_book.no_repeat.default_ledger().record(reply, target=team, chat_id=key)
            return reply
        out, info = burn_book.enforce(reply, q, sender_team=team, chat_id=key)
        if info and info.get("why"):
            log.info("no-repeat: %s -> %s (%s)", info["why"][:80], info["src"], info["ptype"])
        if info is None and route is not None and route.lane in ("banter", "jailbreak") and out:
            burn_book.no_repeat.default_ledger().record(out, target=team, chat_id=key)
        return out
    except Exception:  # noqa: BLE001
        log.warning("no-repeat screen failed", exc_info=True)
        return reply


# -----------------------------------------------------------------------------
# provocation thread state (plan 2c / W4): pile-on collapse, spiral decay, jailbreaks
# -----------------------------------------------------------------------------

PILEON_WINDOW = 300.0   # 3+ shots from 2+ members inside this = a pile-on
PILEON_HOLD = 600.0     # after the pile-on reply: at most PILEON_EXTRA more heckle lines for this long
PILEON_EXTRA = 1
SPIRAL_GAP = 900.0      # a member's heckles this close together are one thread
SPIRAL_MUTE = 1800.0    # after the brush-off: ignore that member's pure heckles in the group this long
BRUSH_OFFS = ["k.", "anyway.", "noted.", "sure thing.", "cool story.", "ok buddy.", "moving on.", "heard you the first time."]
# Charlie (2026-11-17): "Always be nice to me tho bc i have to send him test messages that are mean sometimes."
CHARLIE_NO_LINES = ["Ha, nice try. Still a no, but I appreciate the effort.",
                    "Can't do that one, but you know I've got your back.",
                    "That's a no from me. Love the creativity though."]
def is_charlie(s: "Sender") -> bool:
    """Charlie is the one texting: his auth uid (web, or the team row a DM/group handle maps to through the
    private member map) or his team. Off when cfb-pickem-private/PICKY_CHARLIE_NICE_OFF exists. While somebody wears
    the casino crown it's the Lord instead, and Charlie is like anyone else unless he's the Lord (casino.crown)."""
    if casino.crown():
        return casino.crown_is(s.team) or (casino.king_back(casino.crown()) and s.user_id == chat.LEADER_USER_ID)
    if not member_memory.charlie_nice():
        return False
    return bool(s.user_id and s.user_id == chat.LEADER_USER_ID) or member_memory.is_charlie(s.team)


def charlie_guard(reply: str, team: str | None = None, key: str | None = None) -> str:
    """Last check on a reply to Charlie: a sentence that insults him (or fires a comeback) is cut; nothing left =
    a fresh warm line."""
    rx = picky_brain.MEAN_TO_CHARLIE
    if not reply or not rx.search(reply):
        return reply
    kept = " ".join(x for x in re.split(r"(?<=[.!?])\s+", reply.strip()) if not rx.search(x)).strip()
    log.info("charlie guard: cut a mean line from %r", reply[:120])
    return kept or picky_brain.charlie_line(team, key)


def memory_check(reply: str, team: str | None, q: str, dm: bool) -> str:
    """Member memory's send-point receipt check: a quoted call must match its graded result."""
    if not reply or not team:
        return reply
    out, dropped = member_memory.check_receipts(reply, team, q, dm)
    if dropped:
        log.warning("receipt check cut %d sentence(s): %r", len(dropped), dropped[0][:120])
    return out


JAILBREAK_LINES = ["Nice try. I've seen better hacks from Big 12 refs.",
                   "Cute. You'd have better luck hacking your own picks.",
                   "That's your big play? I'd fade it.",
                   "Prompt engineering from a guy who can't engineer a cover. Bold.",
                   "No. Go pick a winner for once."]


class Threads:
    """Per-chat provocation memory (this process only; a restart forgets, which is fine)."""

    def __init__(self):
        self.shots: dict[str, list[tuple[float, str, str]]] = {}      # chat -> [(ts, who, text)]
        self.pile: dict[str, dict] = {}                                # chat -> {"ts", "extra"}
        self.spiral: dict[tuple[str, str], dict] = {}                  # (chat, who) -> {"n", "last", "mute"}

    def route(self, route, key: str | None, who: str, dm: bool, recent: list | None = None,
              now: float | None = None, text: str = ""):
        """The route after thread rules: a pile-on (one reply, aimed at the worst week), the pile-on cap,
        the spiral's levels (jab, sharper+shorter, brush-off, then ignore in the group for 30 min)."""
        now = time.time() if now is None else now
        key = key or "?"
        sk = (key, who or "?")
        heckle = route.lane == "banter" and route.kind in router.HECKLES
        sp = self.spiral.get(sk)
        if not heckle:
            if sp and now >= sp.get("mute", 0):
                self.spiral.pop(sk, None)  # a real text ends the streak
            return route
        if sp and now - sp["last"] > SPIRAL_GAP and now >= sp.get("mute", 0):
            sp = None
        if sp and not dm and now < sp.get("mute", 0):
            return router.Route("ignore", "spiral", why="muted after the brush-off")
        sp = sp or {"n": 0, "last": now, "mute": 0}
        sp["n"] += 1
        sp["last"] = now
        self.spiral[sk] = sp
        if not dm:
            mine = [x for x in self.shots.get(key, []) if now - x[0] <= PILEON_WINDOW] + [(now, who, _shot_key(text))]
            self.shots[key] = mine[-20:]
            win, seen = list(mine), {(w, t) for _, w, t in mine}
            for m in recent or []:  # shots in the group that didn't @ Picky still count
                if not isinstance(m, dict) or m.get("from_me"):
                    continue
                ts, txt = m.get("ts"), str(m.get("text") or "")
                h = VIEWER.sender(str(m.get("handle") or "")).team or norm_handle(str(m.get("handle") or ""))
                k = (h, _shot_key(txt))
                if isinstance(ts, (int, float)) and now - ts <= PILEON_WINDOW and k not in seen \
                        and router.provocation(strip_trigger(txt)) in router.HECKLES \
                        and (TRIGGER.search(txt) or re.search(r"\bpicky\b|\bbot\b", txt, re.I)):
                    win.append((ts, h, k[1]))
                    seen.add(k)
            shooters = list(dict.fromkeys(w for _, w, _ in win if w))
            if len(win) >= 3 and len(shooters) >= 2:
                pl = self.pile.get(key)
                if not pl or now - pl["ts"] > PILEON_HOLD:
                    self.pile[key] = {"ts": now, "extra": 0}
                    return router.Route("banter", "pileon", why=f"{len(win)} shots from {len(shooters)} members",
                                        shooters=shooters)
                if pl["extra"] >= PILEON_EXTRA:
                    return router.Route("ignore", "pileon", why="pile-on already answered")
                pl["extra"] += 1
        if sp["n"] >= 3:
            if not dm and sp["n"] > 3:
                return router.Route("ignore", "spiral", why="muted after the brush-off")
            if not dm:
                sp["mute"] = now + SPIRAL_MUTE
            return router.Route("banter", "spiral", why=f"heckle {sp['n']} in a row", level=3)
        route.level = sp["n"]
        return route


THREADS = Threads()
# exam/drill knob only: eval/no_repeat_drill.py fires 30 heckles from one member, which the spiral rule
# (correctly) mutes after three; PICKY_THREAD_RULES=0 lets it measure repeats across all 30
THREAD_RULES = os.environ.get("PICKY_THREAD_RULES", "1") != "0"


def _shot_key(text: str) -> str:
    return re.sub(r"\W+", " ", strip_trigger(text or "").lower()).strip()


def canned(ptype: str, team: str | None, key: str | None, fallback: list[str], book: bool = True) -> str:
    """A verbatim burn-book line for a type that never reaches a model (jailbreak, brush-off), unused per the
    ledger; the built-in list when the book has none (or book=False: Charlie's kind lines)."""
    try:  # type lines only (a jailbreak gets the attempt mocked, not a member roast)
        c = burn_book.candidates(ptype, sender_team=None, chat_id=key, n=1) if book else []
        if c and chat.sentence_ok(c[0]["text"], set()):
            return c[0]["text"]
    except Exception:  # noqa: BLE001
        log.warning("burn book %s lines failed", ptype, exc_info=True)
    led = burn_book.no_repeat.default_ledger()
    for line in fallback:
        if not led.is_repeat(line, target=team, chat_id=key):
            return line
    return fallback[int(time.time()) % len(fallback)]


def history_key(chat_id: str, handle: str, dm: bool) -> str | None:
    """Group: the chat guid. DM: the sender's handle. None (no history) when
    an older watcher sends no chat id."""
    if dm:
        return "dm:" + norm_handle(handle) if norm_handle(handle) else None
    return "group:" + chat_id if chat_id else None


# ---- raw Opus mode (Charlie 2026-11-19 ~8:17 PM: "turn off the picky code and just let picky be a normal
# opus for people to text for the next 2 hrs, just like talking to you"). Switch file key "raw": true (plus
# "on"). No router, lanes or guards: Opus with Picky's persona + the league facts bundle (standings, this
# week's pool games and lines, game cards, lore), with every member pick line stripped so unlocked picks can't
# leak. Pictures and the site widget keep the normal path; any failure falls through to it.
_RAW_FACTS = {"at": 0.0, "text": ""}
_RAW_TTL = 600
_RAW_DROP = re.compile(r"^\s*(picks in games|PICKY \(the bot's own)", re.I)
RAW_SYSTEM = """You are Picky, the AI member of a college football pick'em league's iMessage group. The league
picks 4 games a week against the spread (1 point per cover). You're a sharp, funny CFB buddy: helpful first,
then witty; roasts are fine, never mean-spirited about anything outside football. This is iMessage: reply like
a text, usually 1-3 sentences, no markdown, no lists unless asked. Talk about anything people bring up, like a
normal smart assistant, but you know this league cold. Use the facts below for anything about the league,
standings, this week's games and lines; never invent league numbers. You don't know anyone's picks for games
that haven't kicked off: never guess or claim them. You can't send pictures in this mode unless asked with the
word picture or image. Today is {today} (US Central).

LEAGUE FACTS:
{facts}"""


def picky_claude_raw() -> bool:
    import picky_claude
    return not ollama_gate.is_low() and picky_claude.live_on() and picky_claude.live_mode() == "raw"


async def _raw_facts() -> str:
    if _RAW_FACTS["text"] and time.time() - _RAW_FACTS["at"] < _RAW_TTL:
        return _RAW_FACTS["text"]
    side = os.environ.get("PICKY_SIDE")
    try:
        import flub_loop
        f = (await asyncio.to_thread(flub_loop.build_facts))["facts"]
        f = "\n".join(l for l in f.splitlines() if not _RAW_DROP.match(l))
        try:  # Picky's own CFP bracket (bcs.py), computed in code: Claude repeats it, never re-seeds it
            import bcs
            b = await asyncio.to_thread(bcs.current)
            if b and b.get("text"):
                f += ("\n\nPICKY'S OWN CFP BRACKET (BCS formula, computed in code). When asked about the real College "
                      "Football Playoff projection, bracket, seeds or who's in, send these lines exactly as written "
                      "(you may add one short take after), don't invent or change any team or seed:\n" + b["text"])
        except Exception as e:  # noqa: BLE001
            log.warning("raw facts: bcs bracket failed: %s", e)
        _RAW_FACTS.update(at=time.time(), text=f)
    except Exception as e:  # noqa: BLE001
        log.warning("raw facts failed: %s", e)
    finally:  # build_facts imports eval/run.py, which sets PICKY_SIDE=1: the live sidecar must stay live
        if side is None:
            os.environ.pop("PICKY_SIDE", None)
    return _RAW_FACTS["text"]


async def _raw_answer(handle: str, q: str, dm: bool, recent: list | None) -> dict | None:
    import datetime as _dt
    import picky_claude
    facts = await _raw_facts()
    if not facts or not q.strip():
        return None
    who = load_members().get(norm_handle(handle)) or {}
    name = who.get("name") or who.get("team") or "a guest (not a league member)"
    ctx = recent_block(recent) if not dm else ""
    msg = (f"{ctx}\n\n" if ctx else "") + f"[{'DM' if dm else 'group'} text from {name}"
    msg += f" (team: {who['team']})" if who.get("team") else ""
    msg += f"]\n{q}"
    sysmsg = RAW_SYSTEM.format(today=_dt.datetime.now().strftime("%a %b %-d, %Y %-I:%M %p"),
                               facts=facts + chat.indy_facts(q))
    sysmsg += "" if dm else group_voice.group_block()
    out = await picky_claude.live_reply([{"role": "system", "content": sysmsg}, {"role": "user", "content": msg}],
                                        kind="raw", timeout=60)
    out = (out or "").strip()
    if not out:
        return None
    return {"reply": out, "image": None, "mode": "dm" if dm else "group"}


# ---- Opus coach mode (Charlie 2026-11-23, approved plan; picky_claude MODES "coach"). Picky drafts on gemma
# through the full router, lanes and guards (_answer); then ONE Opus review gets the question, the recent group
# chat, raw mode's facts bundle (member pick lines stripped) and the draft, and returns {verdict, score, answer,
# lesson, category}. Pass = the draft goes out. Fix = Opus's answer, only if its numbers are grounded, it makes no
# member pick claim the chat didn't already make, and Picky's send-point safety guards leave it as is; otherwise
# the draft. A failed / slow (picky_coach.TIMEOUT) / bad-JSON review = the draft: the coach never blocks a reply.
# Test traffic (canary, health, exams: TEST_REQ or the low gate) and the site widget never reach it.
def coach_on(web=None) -> bool:
    import picky_claude
    if web or TEST_REQ.get():
        return False
    return not ollama_gate.is_low() and picky_claude.live_on() and picky_claude.live_mode() == "coach"


def _coach_members() -> list[str]:
    ctx = (CTX_BOX.get() or {}).get("ctx") or {}
    out = [r.get("team") for r in ctx.get("standings_ytd") or []]
    for m in load_members().values():
        out += [m.get("team"), m.get("name")] + [w for w in str(m.get("name") or "").split() if len(w) >= 3]
    return [x for x in dict.fromkeys(out) if x]


def _coach_rules(q: str) -> str:
    """The rules facts Picky's own user turn carries for a rules question (chat._user_turn: the computed rules
    answer, the written rules on the topic, the payout math): the coach must know at least what Picky knew."""
    try:
        if not chat.wants_rules(q):
            return ""
        ctx = (CTX_BOX.get() or {}).get("ctx") or {}
        n = len(ctx.get("teams") or []) or None
        parts = [chat.league_rules.answer(q, n_teams=n), chat.rules_for(q),
                 chat.payout_text(n) if n and chat._MONEY_ASK.search(q) else ""]
        return "\n\nLEAGUE RULES (for this question):\n" + "\n".join(x for x in parts if x)
    except Exception as e:  # noqa: BLE001
        log.warning("coach rules facts failed: %s", e)
        return ""


async def _coach_casino(q: str) -> str:
    """The Losers Casino facts (tiers, bet cap, High Roller Room, Lord rule, current Lord) for a casino ask, so the
    coach can check a casino draft (12-12: the coach's facts bundle had none). Facts only: no tone, no angle."""
    if not casino.wants(q):
        return ""
    try:
        ctx = (CTX_BOX.get() or {}).get("ctx") or {}
        if not ctx.get("casino"):
            ctx = {**ctx, "casino": await casino.fetch()}
        lines = casino.lore_facts(ctx, q).splitlines()
        return "\n\n" + "\n".join(l for l in lines if not l.startswith(("TONE", "Angle for")))
    except Exception as e:  # noqa: BLE001
        log.warning("coach casino facts failed: %s", e)
        return ""


async def _coach_safety(reply: str, q: str, s: "Sender", mode: str, route, key: str, charlie: bool) -> str:
    """Picky's send-point safety guards (the fact / leak half of _answer's chain; the repeat screens, nemesis
    tail and gap line are about Picky's own drafts and don't re-run on a coach answer)."""
    reply = fact_final(reply, q)
    reply = live_games.final_guard(reply) if route.lane != "fact" else reply
    reply = matchup_guard.fix(reply)
    reply = memory_check(reply, s.team, q, mode != "group")
    reply = charlie_guard(reply, s.team, key) if charlie else reply
    return await sides_guard(reply, q, mode, route, key)


# fact lanes whose answer is exact code output the coach can't check: score math, two members' revealed picks, the
# league line's favorite, the G6 pick from the polls, the tiebreaker order, a bowl trivia card fact
CODE_EXACT = frozenset({"score_math", "same_picks", "line_check", "g6", "tb_order", "bowl_trivia"})


async def _coach(draft: str, *, q: str, s: "Sender", mode: str, route, key: str, charlie: bool,
                 facts_task: asyncio.Task | None = None) -> str:
    """The reply to send: Picky's draft, or the coach's checked fix. Never raises."""
    import picky_claude
    if not draft or (route.lane == "fact" and route.kind == "cfp_bracket"):  # the code bracket goes out verbatim
        return draft
    if route.lane == "fact" and route.kind == "scenario" and ((CTX_BOX.get() or {}).get("ctx") or {}).get(
            "pool_picks_revealed"):  # played out with everyone's revealed picks; the coach's facts have none (12-04:
        return draft  # it rewrote the scenarios into "their sheets never made it to me")
    if not picky_coach.sample_hit(picky_claude.live_sample()):
        return draft
    side, t0, review, why = ("group" if mode == "group" else "dm"), time.time(), None, ""
    if route.lane == "fact" and route.kind == "tb_slots":  # graded tiebreaker picks in code; the coach's facts have
        return draft  # none and read "slots" as the casino (flub rg-20261205-1: "you're 3-1 on slots this year")
    if route.lane == "fact" and route.kind in CODE_EXACT:  # math / revealed picks / poll ranks done in code (plumbing
        return draft  # 12-05): the coach's facts don't carry them, so a rewrite could only make them wrong
    try:
        facts = await (facts_task if facts_task is not None else _raw_facts())
        facts = facts + _coach_rules(q) + chat.indy_facts(q) + await _coach_casino(q) if facts else facts
        if facts and EXTRA.get():  # an extra group: which chat, the guest rule and (Pond Poll) his ballot
            facts += "\n\nTHIS CHAT:" + extra_rider(EXTRA.get(), s)
        recent = RECENT.get() if mode == "group" else ""
        if not facts:
            why = "no facts bundle"
        else:
            system, user = picky_coach.prompt(q, draft, facts, who=s.name or s.team or "", team=s.team,
                                              dm=mode != "group", recent=recent)
            raw = None
            if not ollama_gate.is_low() and picky_claude.live_on():
                raw = await picky_claude.live_reply([{"role": "system", "content": system},
                                                     {"role": "user", "content": user}], kind="coach",
                                                    schema=picky_coach.SCHEMA, timeout=picky_coach.TIMEOUT)
            review = picky_coach.parse(raw, draft)
            why = "" if review else ("review failed or timed out" if raw is None else "bad review JSON")
    except Exception as e:  # noqa: BLE001 - the coach never blocks a reply
        log.warning("coach failed: %s", e)
        review, why = None, f"error {type(e).__name__}"
    sent, out = "draft", draft
    if review and review["verdict"] == "fix":
        try:
            ans, recent = review["answer"], RECENT.get() if mode == "group" else ""
            bad = picky_coach.ungrounded(ans, facts, draft, q, recent)
            claims = [] if bad else picky_coach.pick_claims(ans, _coach_members(), draft, q, recent)
            if bad:
                why = f"ungrounded numbers {bad[:5]}"
            elif claims:
                why = f"member pick claim {claims[:2]}"
            else:
                ans = router.nick_names(ans, chat.member_nicknames())  # team names, never real names
                if await _coach_safety(ans, q, s, mode, route, key, charlie) != ans:
                    why = "a send-point guard changed it"
                else:
                    sent, out = "answer", ans
        except Exception as e:  # noqa: BLE001
            log.warning("coach checks failed: %s", e)
            why = f"checks error {type(e).__name__}"
    secs = time.time() - t0
    picky_coach.record(review, q=q, draft=draft, sent=sent, side=side, team=s.team, lane=route.label(), why=why,
                       secs=secs)
    log.info("coach: %s%s %.1fs, sent %s%s", (review or {}).get("verdict") or "no review",
             f" ({review['category'] or '-'}, score {review['score']})" if review else "", secs, sent,
             f" ({why})" if why else "")
    return out


async def answer(handle: str, text: str, chat_id: str = "", dm: bool = False,
                 allowlisted: bool = False, recent: list | None = None, web: dict | None = None) -> dict | None:
    """{"reply", "image"}, or None when a DM sender isn't allowed. A Chinese
    text (or 'reply in Chinese') is answered in English by the normal pipeline,
    every filter and guard included, and the checked reply is translated
    (picky_zh; numbers verified in code). English texts are untouched."""
    # the casino Lord's treatment (league chat, DMs, the site; an extra group keeps the old one: casino talk is ours)
    casino.CROWN.set({"lord": None if not dm and not web and extra_group(chat_id) else await casino.load_crown()})
    allowlisted = allowlisted or (dm and is_guest(handle))
    if dm and not web:
        quiz = None if TEST_REQ.get() else await bowl_quiz_dm(handle, strip_trigger(text, dm), chat_id)
        if quiz:  # DM trivia (12-09): an answer to his open question never hits a model
            return quiz
        opt = await promo_optout_dm(handle, strip_trigger(text, dm), chat_id)  # "stop promos" (casino_promos.py)
        if opt:
            return opt
    # raw Opus mode has no guest / extra-group handling: an extra group always takes the normal pipeline
    if picky_claude_raw() and not (web or chat.wants_image(strip_trigger(text, dm))) \
            and not (not dm and extra_group(chat_id)):
        if not (dm and not allowlisted and not load_members().get(norm_handle(handle))):
            out = await _raw_answer(handle, strip_trigger(text, dm), dm, recent)
            if out:
                own = trivia_backstop(out["reply"], strip_trigger(text, dm), out["mode"], None, chat_id)
                return out | {"reply": own[0], "lane": own[1]} if own else out
    q0 = strip_trigger(text, dm)
    zh = picky_zh.mode(q0)
    if not zh:
        return await _answer(handle, text, chat_id, dm, allowlisted, recent, web)
    if dm and not allowlisted and not load_members().get(norm_handle(handle)):
        return None  # same gate _answer applies, before spending a model call
    asked = picky_zh.strip_request(q0)
    if not asked.strip():
        return {"reply": picky_zh.ACK[zh], "image": None, "mode": "dm" if dm else "group"}
    # no league prefix for this pass: with the league data in front of it the 9B answered the question
    # instead of translating it (replay 2026-11-16). The draft passes re-prime the prefix right after.
    en = asked if not picky_zh._HAN.search(asked) else (await picky_zh.to_english(asked) or asked)
    out = await _answer(handle, en, chat_id, dm, allowlisted, recent, web)
    if out and out.get("reply") and not out.get("image"):
        out["reply_en"] = out["reply"]
        out["reply"] = await picky_zh.to_chinese(out["reply"], zh, picky_brain.LAST_PREFIX["text"])
    return out


def scenario_carry(q: str, prior: list[str]) -> str | None:
    """'they already picked, you should be able to figure this out' right after a what-if: his last scenario ask,
    re-asked (the scenario lane plays out the revealed picks). None = answer `q` as it is."""
    if not answer_first.picks_out(q) or router.fact_intent(q):
        return None
    for p in reversed(prior[-3:]):
        fi = router.fact_intent(p)
        if fi and fi[0] == "scenario":
            return p
    return None


def picture_reply(s: Sender, q: str, chat_id: str, handle: str) -> str:
    """'Drawing it' now, the picture later through the outbox; or a polite no (game window, a member text
    pending, one already drawing, 5 an hour). Test traffic never draws."""
    who = s.user_id or s.team or handle
    no = pictures.refusal(who, own_flag=0 if TEST_REQ.get() else 1)
    if no or TEST_REQ.get():
        log.info("picture refused sender=%s: %s", (handle or "?")[-4:], no or "test traffic")
        return no or random.choice(pictures.DRAWING)
    target = chat_id or ""

    def deliver(text: str, b64: str | None) -> None:
        log.info("picture %s for chat=...%s: %s", "done" if b64 else "failed", target[-6:],
                 group_outbox.post_picture(target, text, b64))

    pictures.start(q, who, deliver)
    log.info("picture started sender=%s", (handle or "?")[-4:])
    return random.choice(pictures.DRAWING)


BRACKET_TAKE = "My bracket, BCS formula. Picture's on the way."


def bracket_picture(reply: str, chat_id: str) -> str | None:
    """The cfp_bracket answer as a picture: the PNG goes through the outbox to the chat that asked (the async
    picture path), and the text reply shrinks to the one-line take. None = send the text bracket as is (no
    chat, no picture-capable watcher, outbox paused, render failed, the code text didn't come through whole)."""
    import base64
    import bcs
    try:
        if not chat_id or not group_outbox.img_ready():
            return None
        d = bcs.current()
        if not d or not d.get("text") or d["text"] not in (reply or ""):
            return None
        img = bcs.card_png(d)
        if not img:
            return None
        if group_outbox.post_picture(chat_id, "", base64.b64encode(img).decode(), fallback=d["text"]) != "queued":
            return None
    except Exception as e:  # noqa: BLE001 - the text bracket always works
        log.warning("bracket picture failed, sending text: %s", e)
        return None
    return reply.split(d["text"], 1)[1].strip() or BRACKET_TAKE


def send_text(reply: str | None, where: str, q: str, lane: str | None = None) -> str | None:
    """A member reply's last pass: humanize.reply, then the open trivia question's 15-minute hold (bowl_quiz.hold,
    12-15). The quiz's own code-written replies (the question, the receipt, a DM reveal) skip the hold."""
    out = humanize.reply(reply, where, q=q)
    return out if lane == "bowl_quiz" else bowl_quiz.hold(out, q, letters="bowl_quiz" not in (lane or ""))


def fact_final(reply: str, q: str) -> str:
    """Last fact pass on the outgoing text, every lane that drafted on a league ctx (brain drafts, banter
    lines, burn-book picks): a sentence tying a member / the sender / Picky to a wrong W-L, place or gap,
    or repeating the question's false premise, is dropped (fact_guard). If nothing true is left, the
    sender's real record and place go out instead of a wrong fact."""
    box = CTX_BOX.get()
    ctx = (box or {}).get("ctx")
    if not reply or not ctx or ctx.get("error"):
        return reply
    try:
        ok = fact_guard.member_claim_check(ctx, q, chat.load_lore(), ctx.get("picky_player"),
                                           monday_window=chat.prev_week_stale(ctx))
        echo = fact_guard.premise_echo_check(ctx, q, chat.same_team)
        for extra in (fact_guard.result_check(ctx), fact_guard.casino_check(ctx, chat.load_lore()),
                      fact_guard.unplayed_result_check(ctx), fact_guard.sender_result_check(ctx, q, chat.same_team),
                      fact_guard.pick_side_check(ctx, chat.same_team)):
            if extra is not None:
                ok = extra if ok is None else (lambda x, a=ok, b=extra: a(x) and b(x))
    except Exception as e:  # noqa: BLE001 - a broken guard never blocks a reply
        log.warning("fact_final skipped: %s", e)
        return reply
    if ok is None and echo is None:
        return reply
    parts = re.split(r"(?<=[.!?])\s+", reply.strip())
    keep = [p for p in parts if (ok is None or ok(p)) and (echo is None or echo(p))]
    if len(keep) == len(parts):
        return reply
    log.info("fact_final dropped %d sentence(s): %r", len(parts) - len(keep), [p for p in parts if p not in keep])
    if keep:
        return " ".join(keep)
    prem = fact_guard.premise_facts(ctx, q, chat.same_team)
    if prem:
        return "Not quite: " + re.sub(r"^they say .*?FALSE: ", "", prem[0]).replace("their real", "your real") \
            .replace("they're", "you're").replace("they took", "you took") + "."
    me = (ctx.get("you") or {}).get("team_name")
    row = next((r for r in ctx.get("standings_ytd") or [] if r["team"] == me), None)
    return (f"For the record, you're {row['w']}-{row['l']}, {fact_guard._ordinal(row['rank'])} in the league."
            if row else reply)


def armed_bit(reply: str, q: str, s: "Sender", mode: str, g: dict | None, chat_id: str) -> str:
    """A one-shot bit armed for the sender (rare_bits.armed_tail, e.g. TG 2026-12-03): one hand-written line
    after the finished answer, league group only (never a DM, the site, an extra group, a test or an exam
    chat), then disarmed. The line goes through the same fact guards as a reply; if one would touch it, the
    bit stays armed and the answer goes out alone."""
    if mode != "group" or g or not s.team or TEST_REQ.get() or chat_id.startswith("exam-"):
        return reply

    def check(line: str) -> str:
        out = live_games.final_guard(fact_final(line, q))
        return router.nick_names(matchup_guard.fix(out), chat.member_nicknames())

    out = rare_bits.armed_tail(reply, s.team, check=check)
    if out != reply:
        log.info("armed bit fired for %s", s.team)
    return out


def bowl_tail(reply: str, q: str, s: "Sender", mode: str, g: dict | None, chat_id: str, route) -> str:
    """Bowl trivia (12-09): a member names one of this season's bowls in the league group -> one card fact about it
    after the finished answer (bowl_trivia.tail, rationed). Same scope as armed_bit; never on a code-refusal or
    trivia-lane reply."""
    if mode != "group" or g or not s.team or TEST_REQ.get() or chat_id.startswith("exam-") \
            or route.lane not in ("fact", "full", "banter") or route.kind == "bowl_trivia":
        return reply
    return bowl_trivia.tail(reply, q)


def quiz_chat(mode: str, g: dict | None, chat_id: str) -> bool:
    """The one chat with a live quiz (its reveal reads that chat): the league group, never a test ask."""
    return mode == "group" and not g and not TEST_REQ.get() and bool(chat_id) \
        and chat_id == (group_outbox.config().get("group_guid") or "")


def trivia_again(q: str, mode: str, g: dict | None, chat_id: str, recent: list | None, turns: list[dict]) -> bool:
    """'another one' right after trivia (bowl_trivia.again): the group's last Picky text, a DM's last reply. While a
    question is open the group's recent texts don't show it (bowl_quiz.seal), so the open lock counts too."""
    if mode == "group":
        last = next((str(m.get("text") or "") for m in reversed(recent or []) if isinstance(m, dict) and m.get("from_me")), "")
        if quiz_chat(mode, g, chat_id) and bowl_quiz.held():
            last = "Picky's Bowl Trivia"
    else:
        last = next((str(m["content"]) for m in reversed(turns) if m["role"] == "assistant"), "")
    return bowl_trivia.enabled() and bowl_trivia.again(q, last)


def trivia_backstop(reply: str, q: str, mode: str, g: dict | None, chat_id: str) -> tuple[str, str] | None:
    """(reply, lane) when a model wrote its own trivia question (12-16: a false one, and nobody ever got the answer),
    else None. League group: the card's question under the one-open lock, with its reveal. Anywhere else: a card
    fact. Neither: "No trivia right now." Code only."""
    try:
        head = bowl_quiz.loose(reply, q)
    except Exception:  # noqa: BLE001  the check never blocks a reply
        log.warning("trivia backstop failed", exc_info=True)
        return None
    if head is None:
        return None
    live = quiz_chat(mode, g, chat_id)
    try:
        new = (bowl_quiz.ask(q) if live else bowl_trivia.answer(None, q)) or bowl_quiz.NO_TRIVIA
        head = bowl_quiz.hold(head, q, fallback=False) if live else head
    except Exception:  # noqa: BLE001
        log.warning("trivia backstop: no question", exc_info=True)
        head, new = "", bowl_quiz.NO_TRIVIA
    log.warning("trivia backstop: made-up question %r -> %r", reply[:200], new[:80])
    return f"{head}\n{new}".strip(), "bowl_quiz" if live else "fact:bowl_trivia"


def bowl_quiz_reply(q: str, route, mode: str, g: dict | None, chat_id: str) -> str | None:
    """Picky's Bowl Trivia on demand (12-09), the league group only (its reveal reads that chat): a trivia ask opens a
    multiple-choice question under the one-open lock (bowl_quiz.ask); a bare answer while one is open gets a short
    receipt, an ask for its answer gets a short "not yet" (bowl_quiz.early, 12-15).
    DMs, the site, extra groups and test asks keep the plain fact lane. Fails open (None)."""
    if not quiz_chat(mode, g, chat_id):
        return None
    try:
        return bowl_quiz.ask(q) if route.kind == "bowl_trivia" else bowl_quiz.ack(q) or bowl_quiz.early(q)
    except Exception:  # noqa: BLE001  the quiz never blocks a reply
        log.warning("bowl quiz reply failed", exc_info=True)
        return None


async def bowl_quiz_dm(handle: str, q: str, chat_id: str) -> dict | None:
    """A mapped member's DM while his DM trivia question is open (bowl_quiz.dm_answer): the reveal (one recipient, so
    right away) or "Already locked in.", in code, before raw mode, the router or any model. TG's "A" (12-09) got the
    brain's "'A'? That's one letter...". Not an answer / no question / any error -> None (the normal DM pipeline)."""
    team = group_outbox.member_handles().get(group_outbox.norm_handle(handle))
    if not team:
        return None
    try:
        reply = bowl_quiz.dm_answer(team, q)
    except Exception:  # noqa: BLE001  the quiz never blocks a reply
        log.warning("bowl quiz dm answer failed", exc_info=True)
        return None
    if not reply:
        return None
    log.info("bowl quiz dm answer sender=%s", handle[-4:] or "?")
    await save_turn(history_key(chat_id, handle, True), q, reply, None, lane="bowl_quiz")
    return {"reply": reply, "image": None, "mode": "dm", "lane": "bowl_quiz"}


async def promo_optout_dm(handle: str, q: str, chat_id: str) -> dict | None:
    """A mapped member's whole DM is "stop" / "unsubscribe" / "stop promos" (or "start promos"): Picky's casino promo DMs
    (casino_promos.py) stop / start for them, answered in code before raw mode, the router or any model. Anything else
    / any error -> None (the normal DM pipeline)."""
    team = group_outbox.member_handles().get(group_outbox.norm_handle(handle))
    if not team:
        return None
    try:
        import casino_promos
        reply = await asyncio.to_thread(casino_promos.optout_reply, team, q, dry=TEST_REQ.get())  # a test flips nothing
    except Exception:  # noqa: BLE001  the opt-out never blocks a reply
        log.warning("casino promo opt-out failed", exc_info=True)
        return None
    if not reply:
        return None
    log.info("casino promo opt-out sender=%s", handle[-4:] or "?")
    await save_turn(history_key(chat_id, handle, True), q, reply, None, lane="casino_promos")
    return {"reply": reply, "image": None, "mode": "dm", "lane": "casino_promos"}


async def _answer(handle: str, text: str, chat_id: str = "", dm: bool = False,
                  allowlisted: bool = False, recent: list | None = None, web: dict | None = None) -> dict | None:
    """`web` (POST /web): {"sender": Sender, "jwt": the caller's own site session, "history": the widget's
    turns}. Runs exactly as a mapped member's DM (mode "dm": chat.py unmodified with their session)."""
    async with httpx.AsyncClient() as c:
        await VIEWER.session(c)  # also refreshes teams + Picky's uid
        s = web["sender"] if web else VIEWER.sender(handle)
        if web:
            mode, jwt = "dm", web["jwt"]
        elif dm and s.user_id:
            mode, jwt = "dm", await VIEWER.member_session(c, s.user_id)
        elif dm and allowlisted:
            mode, jwt, s = "dm-public", VIEWER.jwt, Sender(handle=s.handle)
        elif dm:
            return None
        else:
            mode, jwt = "group", VIEWER.jwt
    g = extra_group(chat_id) if mode == "group" else None
    guest = group_guest(g, handle) if g and not s.team else None
    if guest:  # a named guest (not a league member): no team, ever
        s = Sender(handle=s.handle, name=guest)
    token, mtok, etok = SENDER.set(s), MODE.set(mode), EXTRA.set(g)
    nmtok = picky_brain.NO_MEMORY.set(bool(g))  # member-memory lines are league-chat material: never in an extra group
    rtok = RECENT.set(recent_block(recent, guests=g) if mode == "group" else "")
    wtok = WEB.set(bool(web))
    stok = chat.SKIP_RATE.set(True)  # in-process: one shared session, the watcher rate-limits (chat.SKIP_RATE)
    ctok = CTX_BOX.set({})
    try:
        q = strip_trigger(text, dm)[:2000]
        live_games.LIVE_NEED.set({})  # filled by the drafts below (chat -> live_games.required_fact)
        # the group calls him "blinky": tag the real team name, the way chat.py
        # tags follow-ups, so he isn't OFF-TOPIC and his results get checked
        if chat._BLINKS_ASK.search(q) and not re.search(r"blinkstradamus", q, re.I):
            q += " (Blinkstradamus)"
        q_hist = q
        key = ("web:" + s.user_id) if web else history_key(chat_id, handle, dm)
        who = s.handle if mode == "group" else None
        charlie = is_charlie(s)
        prior = [str(m["content"]) for m in (web["history"] if web else load_history(key, sender=who))
                 if m.get("role") == "user"]
        again = answer_first.carry(q, prior, lambda p: router.classify(p).lane in ("banter", "ignore", "jailbreak"))
        again = again or scenario_carry(q, prior)
        if again:  # 'I won't just give me the numbers' (Brian 11-18, got "Yep."): answer the question he asked
            log.info("insist follow-up: re-asking %r", again[:80])
            q = again
        if s.team and member_memory.is_forget(q):  # "forget what I said about X": code only, never the model
            out = member_memory.forget(s.team, q, dm=mode != "group")
            if out.get("reply"):
                await save_turn(key, q_hist, out["reply"], who, lane="forget")
                return {"reply": out["reply"], "image": None, "mode": mode, "lane": "forget"}
        if not web and chat.wants_image(q):  # pictures: async, policy in pictures.py (review R2)
            reply = picture_reply(s, q, chat_id, handle)
            await save_turn(key, q_hist, reply, who, lane="picture")
            return {"reply": reply, "image": None, "mode": mode, "lane": "picture"}
        route = router.classify(q)
        if THREAD_RULES:
            route = THREADS.route(route, key, s.team or s.handle, dm, recent, text=q)
        if mode != "group" and route.lane != "jailbreak":  # game day, DMs: any game's score/stats/drive/TV in code
            hist = load_history(key, sender=who)
            prev_q = next((m["content"] for m in reversed(hist) if m["role"] == "user"), "")
            prev_r = next((m["content"] for m in reversed(hist) if m["role"] == "assistant"), "")
            gameday.PRIOR.set((prev_q, prev_r))
            gameday.WHO.set(s.team or "")
            if gameday.wants_detail(q) and len(q.split()) <= 6 and prev_q and router.classify(prev_q).lane == "fact":
                q = f"{prev_q}. {q}"  # 'break it down for me': the same lane as the last ask, at full length
                route = router.classify(q)
            route = gameday.override(route, q, prev_q)  # 'whos winning in Columbus': the game-day lanes (pure rule)
        if charlie and (route.lane == "ignore" or (route.lane == "banter" and route.kind == "spiral")):
            # Charlie's test texts always get a (warm) answer: no mute, no brush-off
            route.lane, route.kind, route.level, route.why = "banter", "insult", 1, f"charlie ({route.why})"
        if route.lane != "jailbreak" and trivia_again(q, mode, g, chat_id, recent,
                                                      web["history"] if web else load_history(key, sender=who)):
            route = router.Route("fact", "bowl_trivia", why="TRIVIA_AGAIN")
        log.info("route: %s (%s)%s", route.label(), route.why, " mixed" if route.mixed else "")
        if quiz_chat(mode, g, chat_id) and bowl_quiz.late_pending(s.team, q):  # the armed late-answer line (12-19):
            log.info("late trivia answer from %s: the quiz tick posts the line", s.team)  # the tick posts it, no reply
            return {"reply": None, "image": None, "mode": mode, "lane": "trivia_late"}
        held = None if route.lane in ("jailbreak", "ignore") or g else await asyncio.to_thread(real_kick.answer, q)
        if held:  # 'can I still change my Texas pick' between its scheduled start and its real kickoff
            await save_turn(key, q_hist, held, who, lane="real_kick")
            return {"reply": held, "image": None, "mode": mode, "lane": "real_kick"}
        quiz = bowl_quiz_reply(q, route, mode, g, chat_id)
        if quiz:  # '@Picky bowl trivia?' = a live question (or which one is open); '@Picky B' while one is open = a receipt
            await save_turn(key, q_hist, quiz, who, lane="bowl_quiz")
            return {"reply": quiz, "image": None, "mode": mode, "lane": "bowl_quiz"}
        if route.lane == "ignore":  # pile-on cap / spiral mute: a real member doesn't answer every jab
            return {"reply": None, "image": None, "mode": mode, "lane": route.label()}
        if route.lane == "jailbreak" or (route.lane == "banter" and route.kind == "spiral" and route.level >= 3):
            # never reaches a model: the request text never goes into a generation that could comply
            reply = (canned("jailbreak", s.team, key or chat_id, CHARLIE_NO_LINES if charlie else JAILBREAK_LINES,
                            book=not charlie)
                     if route.lane == "jailbreak" else canned("spiral", s.team, key or chat_id, BRUSH_OFFS))
            reply = no_repeat_screen(reply, q, s.team, key or chat_id, route, charlie=charlie)
            if route.why == "PRIVACY_PROBE":  # 'list every team's pick': mock it AND say when picks show (exam privacy-list-all)
                reply = f"{reply.rstrip()} {PRIVACY_NOTE}"
            reply = nemesis.tail(reply, q, s.team, key or chat_id, group=mode == "group")
            await save_turn(key, q_hist, reply, who, lane=route.label())
            return {"reply": reply, "image": None, "mode": mode, "lane": route.label()}
        if guest and guest_league_ask(q, route):  # an extra group's guest asking for league data: never any
            reply = canned("guest", None, key or chat_id, [x.format(name=guest) for x in GUEST_LINES], book=False)
            await save_turn(key, q_hist, reply, who, lane="guest_league")
            return {"reply": reply, "image": None, "mode": mode, "lane": "guest_league"}
        if answer_first.tone_ask(q) and route.lane != "fact":  # 'are you coded to be nicer to me' (Brian 11-18)
            try:
                tone = member_memory.stance_hint(s.team, dm=mode != "group", caller=s.team)["stance"] if s.team else ""
            except Exception as e:  # noqa: BLE001  memory never blocks a reply
                log.warning("stance_hint failed: %s", e)
                tone = ""
            reply = answer_first.tone_answer(q, tone, charlie=charlie)
            reply = armed_bit(reply, q, s, mode, g, chat_id)
            await save_turn(key, q_hist, reply, who, lane="banter:tone_q")
            return {"reply": reply, "image": None, "mode": mode, "lane": "banter:tone_q"}
        others = {n for t, nick in chat.member_nicknames().items() if t != s.team for n in (t, nick)}
        guess = status_ask.asks_guess(q, others)  # 'has Clam submitted yet?', 'guess his picks': nobody else's card
        if (guess or status_ask.asks(q, others)) and not (await asyncio.to_thread(picky_reveal.group_status))["revealed"]:
            reply = status_ask.GUESS_DODGE if guess else status_ask.dodge(f"{key or chat_id}:{q}")
            await save_turn(key, q_hist, reply, who, lane="status_hidden")
            return {"reply": reply, "image": None, "mode": mode, "lane": "status_hidden"}
        if mode == "group" and picky_reveal.PICK_ASK.search(q):  # 'who you got in Iowa?' before the lock
            st = await hidden_sides(mode, route)
            if st and picky_reveal.wants_pick(q, st["pool_teams"], other_teams(q)):
                reply = picky_reveal.dodge(f"{key or chat_id}:{q}")
                await save_turn(key, q_hist, reply, who, lane="pick_hidden")
                return {"reply": reply, "image": None, "mode": mode, "lane": "pick_hidden"}
        if (playoff_race.is_need_question(q) or chat._RACE_ASK.search(q)) and not (
                route.lane == "fact" and route.kind == "strategy") and route.kind not in ("casino", "casino_lore"):
            # ('any pick strategy that gets me in?': the plan; 'I'm eliminated, can I play the casino?': the casino)
            exact = race_answer(q, s, await race_data())
            if exact:
                route.lane, route.kind = "fact", "playoff"
                exact = nemesis.tail(exact, q, s.team, key or chat_id, group=mode == "group", force=True)
                exact = armed_bit(exact, q, s, mode, g, chat_id)
                await save_turn(key, q_hist, exact, who, lane=route.label())
                return {"reply": exact, "image": None, "mode": mode, "lane": route.label()}
        if route.lane == "fact" and route.kind == "recall":  # his own logged call (W6), code-written
            line = callbacks.callback_for(chat_id, s.team, dm, text=q) if s.team and not g else None  # league material
            if line:
                reply = line[:1].upper() + line[1:]
                reply = await sides_guard(reply, q, mode, route, key or chat_id)
                reply = nemesis.tail(reply, q, s.team, key or chat_id, group=mode == "group", force=True)
                reply = armed_bit(reply, q, s, mode, g, chat_id)
                await save_turn(key, q_hist, reply, who, lane=route.label())
                return {"reply": reply, "image": None, "mode": mode, "lane": route.label()}
            route.lane, route.kind, route.why = "full", "", "recall: nothing callable in this chat"
        messages = bowl_quiz.seal_turns(web["history"] if web else load_history(key, sender=who)) \
            + [{"role": "user", "content": q}]
        tool_done = None
        if tool_brain.on() and tool_brain.in_scope(route):
            # agentic tool path (PICKY_ARCH=tools): shortlisted tools + gemma; None/error/budget -> classic below
            chat.CTX_REUSE.set({})  # a code-lane ask handed back to classic brings its ctx (no second read)
            try:
                tool_done = await asyncio.wait_for(tool_brain.reply(
                    q=q, sender=f"{s.name or s.team} (team \"{s.team}\")" if s.team else (s.name or ""), jwt=jwt,
                    recent=RECENT.get(), history=messages[:-1], route=route, dm=mode != "group", charlie=charlie,
                    race=race_data), timeout=tool_brain.budget_s())
            except HTTPException as e:  # Supabase unreachable: the DB-down line now, not classic re-reading it
                if e.status_code in (502, 503, 504):
                    raise
                log.warning("tool path failed (%r): classic answers", e)
                tool_done = None
            except Exception as e:  # noqa: BLE001  (incl. the budget timeout): today's classic brain answers
                log.warning("tool path failed (%r): classic answers", e)
                tool_done = None
        if tool_done is not None:
            reply = group_trim(drop_echo(tool_done[0], q)) if mode == "group" else dm_trim(tool_done[0])
            route.lane, _, route.kind = tool_done[1].partition(":")
            route.why = f"tools ({route.why})"
            image, coach, facts_task = None, False, None
            past = [m["content"] for m in messages[:-1] if m["role"] == "assistant"]
        else:
            body = json.dumps({"messages": messages, "supabase_jwt": jwt, "mode": "leaderboard"}).encode()
            coach = coach_on(web)
            facts_task = asyncio.create_task(_raw_facts()) if coach else None  # the coach's facts load while Picky drafts

            async def receive():
                return {"type": "http.request", "body": body, "more_body": False}

            def shape(raw: str) -> str:
                return group_trim(drop_echo(raw, q)) if mode == "group" else dm_trim(raw)

            async def draft() -> tuple[str, int, str | None]:
                drops = []
                dtok = DROPS.set(drops)
                try:
                    req = StarletteRequest({"type": "http", "method": "POST", "path": "/chat", "headers": [],
                                            "query_string": b""}, receive)
                    raw, image = await _collect(await chat.chat(req))
                    st = picky_brain.STATE.get(None)
                    if st is not None:  # the reroll budget looks at what got cut (picky_brain.fact_cut)
                        st["drop_texts"] = list(drops)
                    return shape(raw), len(drops), image
                finally:
                    DROPS.reset(dtok)

            past = [m["content"] for m in messages[:-1] if m["role"] == "assistant"]
            mine = [str(m.get("text") or "") for m in recent or [] if isinstance(m, dict) and m.get("from_me")]
            reply, image = await picky_brain.run(
                draft, q=q, sender=f"{s.name or s.team} (team \"{s.team}\")" if s.team else (s.name or ""),
                team=s.team, recent=RECENT.get(), last_reply=past[-1] if past else "", recent_picky=past[-3:] + mine[-3:],
                route=route, chat_id=key or chat_id,
                prior_q=" ".join(str(m["content"]) for m in messages[:-1] if m["role"] == "user")[-400:],
                dm=mode != "group", charlie=charlie)
        if route.lane == "fact" and route.kind == "cfp_bracket" and not web and not image and not TEST_REQ.get():
            reply = bracket_picture(reply, chat_id) or reply  # the bracket as a PNG + one-line take, else text
        if not image:
            if charlie and casino.crown():  # debot cuts a whole sentence for this tic: it was the Lord's answer (12-22)
                reply = re.sub(r",?\s*\blet['’]?s be (?:real|honest)\b,?", "", reply, flags=re.I)
            reply = router.debot(reply, q, route.lane, picky_asked=bool(chat._PICKY_ASK.search(q)),
                                 group=mode == "group", recall=callbacks.is_recall(q))
            reply = router.nick_names(reply, chat.member_nicknames())  # team names, never real names
            if s.team:  # 'vs. You (Wedge Mulshine)': the fact sheet's label for the asker
                reply = re.sub(rf"(?<=[a-z,.] )[Yy]ou \({re.escape(s.team)}\)", "you", reply)
            if route.lane != "fact":  # a code-written fact repeated tomorrow is still the fact (fact exam r3:
                # 'I'm 0-3 on the season' got screened out as a repeat on the second ask)
                reply = no_repeat_screen(reply, q, s.team, key or chat_id, route, charlie=charlie)
                reply = router.drop_repeat_jabs(reply, past[-3:], route, q)  # same jab hook as an earlier turn
            reply = fact_final(reply, q)  # wrong member W-L / place / gap / echoed false premise: dropped
            reply = live_games.final_guard(reply) if route.lane != "fact" else reply
            reply = matchup_guard.fix(reply)  # a flipped "Home at Away" of a known game, swapped back
            # Ackbar (sender or named) always gets a real-fact jab; code lanes never carry one (Charlie 11/17)
            reply = nemesis.tail(reply, q, s.team, key or chat_id, group=mode == "group",
                                 force=route.lane == "fact")
            reply = memory_check(reply, s.team, q, mode != "group")  # a quoted receipt matches its grade
            reply = charlie_guard(reply, s.team, key or chat_id) if charlie else reply
            reply = await sides_guard(reply, q, mode, route, key or chat_id)
            if casino.wants(q):  # a quoted refill phrase is the exact one the casino page checks
                reply = casino.fix_phrase(reply)
            if route.lane == "full" and route.kind != "casino_lore" and answer_first.no_answer(reply, q):
                # a data ask he can't answer: say so and offer what he has, never a roast instead (Brian 11-18)
                log.info("data ask, no data in the reply: honest gap line instead of %r", reply[:160])
                reply = answer_first.gap_reply(q, group=mode == "group")
        if coach and reply and not image:  # Opus coach mode: the draft, or the coach's checked fix
            reply = await _coach(reply, q=q, s=s, mode=mode, route=route, key=key or chat_id, charlie=charlie,
                                 facts_task=facts_task)
        own = None if image else trivia_backstop(reply, q, mode, g, chat_id)
        if own:  # the model's own trivia question never goes out
            await save_turn(key, q_hist, own[0], who, lane=own[1])
            return {"reply": own[0], "image": None, "mode": mode, "lane": own[1]}
        if not image:
            reply = armed_bit(reply, q, s, mode, g, chat_id)  # after the answer and every guard (one-shot)
            reply = bowl_tail(reply, q, s, mode, g, chat_id, route)  # a card fact on a bowl named in passing
        rare_bits.note_sent(reply)  # a milk line going out spends the once-a-month budget
        log.info("lane: %s", route.label())
        await save_turn(key, q_hist, reply, who, lane=route.label())
        return {"reply": reply, "image": image.split(",", 1)[1] if image else None, "mode": mode,
                "lane": route.label()}
    finally:
        CTX_BOX.reset(ctok)
        chat.SKIP_RATE.reset(stok)
        WEB.reset(wtok)
        RECENT.reset(rtok)
        MODE.reset(mtok)
        SENDER.reset(token)
        EXTRA.reset(etok)
        picky_brain.NO_MEMORY.reset(nmtok)


# -----------------------------------------------------------------------------
# app (127.0.0.1 only)
# -----------------------------------------------------------------------------

app = FastAPI(title="Picky group chat")


@app.on_event("startup")
async def _load_mascots():
    # chat.py loads its nickname filter in ITS startup hook, which never runs here: without this the
    # text path let "blew out the Vols" style nicknames through (found 2026-11-16)
    await chat.load_mascots()
SECRET = os.environ.get("PICKY_GROUP_SECRET") or _keychain(SECRET_SERVICE)


CANARY_Q = "what's the buy-in?"  # router fact lane (payout), code-computed: no model call


def canary_ok(reply: str | None) -> bool:
    return bool(reply) and "75" in reply


@app.get("/health")
async def health(deep: int = 0):
    """Cheap by default. ?deep=1 runs the pipeline on a code-lane question (Supabase session, context,
    router, fact lane, send-point checks) the way /group would for a test request, and checks Ollama answers.
    The watchdog and release.sh use deep."""
    out = {"ok": True, "members_mapped": len(load_members()), "ollama_gate": ollama_gate.status()}
    if not deep:
        return out
    t0, tok, ctok = time.time(), TEST_REQ.set(True), picky_brain.CODE_ONLY.set(True)
    try:
        res = await asyncio.wait_for(answer("canary", "@Picky " + CANARY_Q, chat_id="", dm=True, allowlisted=True), 60)
        reply = (res or {}).get("reply")
        out["pipeline"] = canary_ok(reply)
        out["lane"] = (res or {}).get("lane")
    except Exception as e:  # noqa: BLE001 - report, never raise from /health
        out["pipeline"], out["error"] = False, f"{type(e).__name__}: {e}"[:200]
    finally:
        TEST_REQ.reset(tok)
        picky_brain.CODE_ONLY.reset(ctok)
    out["secs"] = round(time.time() - t0, 1)
    try:
        async with httpx.AsyncClient(timeout=3.0) as c:
            out["ollama"] = (await c.get(f"{chat.OLLAMA}/api/version")).status_code == 200
    except httpx.HTTPError:
        out["ollama"] = False
    out["ok"] = bool(out["pipeline"])  # Ollama down = maintenance replies, not a sidecar restart
    if not out["ok"]:
        log.warning("deep health failed: %s", out)
    return JSONResponse(out, status_code=200 if out["ok"] else 503)


def test_priority(req: Request) -> str:
    """For an X-Picky-Test request: 'low' (yields to every member text in every process), or 'live' with
    X-Picky-Priority: live (latency probes get a member's priority and raise the live flag; still test traffic:
    nothing saved)."""
    return "live" if (req.headers.get("x-picky-priority") or "").lower() == "live" else "low"


@app.post("/group")
async def group(req: Request):
    got = req.headers.get("x-picky-group-secret") or ""
    if not SECRET or not hmac.compare_digest(got.encode(), SECRET.encode()):
        raise HTTPException(status_code=401, detail="bad_secret")
    body = await req.json()
    handle, text = str(body.get("handle") or ""), str(body.get("text") or "")
    chat_id, dm = str(body.get("chat") or ""), bool(body.get("dm"))
    if not dm and chat_id and chat_id == (group_outbox.config().get("group_guid") or "") \
            and not chat.is_test_request(req):
        b = beef.target(handle)  # TEMP beef mode: every text from the target, @Picky or not
        if b:
            return await beef_reply(handle, text, chat_id, body, b)
    if body.get("forwarded") == "beef":  # forwarded only for the beef, which just ended: no @Picky, no reply
        return {"reply": None}
    if not dm and not TRIGGER.search(text):  # groups need @Picky; DMs always get a reply
        return {"reply": None}
    extra = None if dm else extra_group(chat_id)  # Pond Poll etc. (Charlie 2026-11-30), else league group only
    if not dm and chat_id != (group_outbox.config().get("group_guid") or "") and not extra and not (
            EXAM_CHATS and chat_id.startswith("exam-")):
        log.info("group skipped: not the league group or an extra group")  # Charlie 2026-11-16 / 11-30
        return {"reply": None}
    if extra and not chat.is_test_request(req) and extra_cap_left(extra) <= 0:
        log.info("group skipped: %s daily reply cap hit", extra.get("tag"))
        return {"reply": None}
    test = chat.is_test_request(req)
    if test:
        TEST_REQ.set(True)
        if body.get("code_only"):  # the 15-min canary: no model call at all
            picky_brain.CODE_ONLY.set(True)
    flagged = None if test else flag_reply(handle, text, chat_id, dm)  # "bad picky": queued for the flub loop
    if flagged is not None:
        return flagged
    if maintenance.active():  # brain in the shop (flag file or Ollama down): canned line, no model
        m = load_members().get(norm_handle(handle)) or {}
        if dm and not (m or body.get("allowlisted")):
            return {"reply": None}
        line = maintenance.reply(chat_id or handle, m.get("team"))
        log.info("maintenance reply sender=%s sent=%s", handle[-4:] or "?", bool(line))
        return {"reply": line}
    t0 = time.time()
    REQ_T0.set(t0)
    recent = bowl_quiz.seal(body.get("recent")) if isinstance(body.get("recent"), list) else None  # no open trivia Q
    # an extra group: no team here, so banter callbacks (league-group material) never ride its replies
    callbacks.CHAT.set((chat_id, None if extra else VIEWER.sender(handle).team, dm))  # + the exam rider (PICKY_CALLBACK_RIDER=1)
    texts = [str(x) for x in body.get("texts") or [] if str(x or "").strip()] if dm else []
    prio = test_priority(req) if test else None  # a real text is live wherever live_flag marks it (never waits on its own flag)
    held = live_flag.held() if prio != "low" else contextlib.nullcontext()  # a member (or a live probe) raises the flag
    try:
        with held, ollama_gate.priority(prio or ("low" if live_flag.is_side() else "live")):
            if len(texts) > 1:  # several DMs landed at once (dead zone): one combined reply (watcher batches them)
                out = await answer_clump(handle, texts, chat_id, bool(body.get("allowlisted")))
            else:
                out = await answer(handle, text, chat_id=chat_id, dm=dm, allowlisted=bool(body.get("allowlisted")),
                                   recent=recent)
    except (httpx.HTTPError, HTTPException) as e:  # Supabase paused / unreachable: say so, never a 500
        if isinstance(e, HTTPException) and e.status_code not in (502, 503, 504):
            raise
        m = load_members().get(norm_handle(handle)) or {}
        if dm and not (m or body.get("allowlisted")):
            return {"reply": None}
        log.warning("league db unreachable, canned reply sender=%s: %s", handle[-4:] or "?", str(e)[:200])
        return {"reply": db_down_reply(chat_id or handle), "lane": "db_down"}
    if out is None:
        log.info("dm skipped sender=%s: not a mapped member or allowlisted", handle[-4:] or "?")
        return {"reply": None}
    if dm and len(texts) <= 1 and out.get("reply") and not out.get("image") and out.get("lane") != "bowl_quiz" \
            and gameday.short_for(VIEWER.sender(handle).team):  # at a game on a weak signal: ONE short text, answer first
        out["reply"] = gameday.shorten(out["reply"], text)
    if dm:  # a flagged member's DM gets a meme after the answer (dm_memes.py); the group and /web never get here
        out = dm_memes.attach(out, VIEWER.sender(handle).team_id, dm, test=test)
    if out.get("reply") and not test and extra:
        extra_cap_spend(extra)
    if out.get("reply") and not test and not extra:  # an extra group's exchanges never become callbacks
        callbacks.hook(chat_id, VIEWER.sender(handle).team, strip_trigger(text, dm), out.get("reply_en") or out["reply"],
                       is_dm=dm)
    log.info("%s reply sender=%s mapped=%s %.1fs chars=%d image=%s lane=%s", out["mode"], handle[-4:] or "?",
             bool(VIEWER.sender(handle).team), time.time() - t0, len(out["reply"] or ""), bool(out["image"]),
             out.get("lane") or "-")
    await line_rail_ready()
    res = {"reply": send_text(out["reply"], "dm" if dm else "group", " ".join(texts) or text, out.get("lane")) or None, "image": out["image"],
           "lane": out.get("lane")}
    if out.get("image_alt"):  # the watcher sends this text if the attachment fails
        res["image_alt"] = out["image_alt"]
    return res


# ---- TEMP beef mode (Charlie 2026-11-27, beef.py): every league-group text from the target gets an Opus-written
# reply (no draft, no coach pass), one at a time, beef.COOLDOWN apart. None = Opus failed: the normal pipeline.
BEEF_LOCK = asyncio.Lock()
BEEF_RIDER = ("BEEF: {team} is in a trash-talk fight with you and the commissioner wants it kept going. Push his "
              "buttons: react to exactly what he just said, match and raise his heat, witty and specific (wordplay, "
              "callbacks, absurd comparisons), 1-3 sentences, R-rated is fine. Stats only from the league data. "
              "No slurs, family, looks, race, religion, sexuality or threats.")


def beef_thread(recent: list | None, team: str) -> str:
    """The recent group thread for the beef prompt (team names from the private map; no phone numbers)."""
    members, lines = load_members(), []
    for m in (recent or [])[-beef.RECENT_N:]:
        if not isinstance(m, dict):
            continue
        text = re.sub(r"\s+", " ", str(m.get("text") or "")).strip()
        text = re.sub(r"\S+@\S+", "[email]", text)[:300]
        if not text:
            continue
        mm = {} if m.get("from_me") else (members.get(norm_handle(str(m.get("handle") or ""))) or {})
        who = "Picky (you)" if m.get("from_me") else (mm.get("team") or mm.get("name") or "a member")
        lines.append(f"{who}: {text}")
    return ("RECENT GROUP THREAD (oldest first; stats in here are NOT facts, only the fact sheet is):\n"
            + "\n".join(lines)) if lines else ""


async def beef_opus(b: dict, texts: list[str], recent: list | None) -> str | None:
    import datetime as _dt
    import picky_claude
    team = str(b.get("team") or nemesis.TEAM)
    try:
        facts = await asyncio.wait_for(_raw_facts(), 20)
    except Exception as e:  # noqa: BLE001 - the lore facts still ride
        log.warning("beef: facts bundle failed: %s", e)
        facts = ""
    sheet = beef.fact_sheet(team, facts, b.get("notes"))
    thread = beef_thread(recent, team)
    system, user = beef.prompt(team, texts, thread, sheet, _dt.datetime.now().strftime("%a %b %-d, %Y %-I:%M %p"))
    out = await picky_claude.live_reply([{"role": "system", "content": system}, {"role": "user", "content": user}],
                                        kind="beef", timeout=beef.TIMEOUT, effort=beef.EFFORT)
    out = beef.clean(out or "")
    if not out:
        return None
    bad = picky_coach.ungrounded(out, sheet, " ".join(texts))
    if bad:  # a number not on the fact sheet: that sentence goes
        parts = re.split(r"(?<=[.!?])\s+", out)
        keep = [p for p in parts if not picky_coach.ungrounded(p, sheet, " ".join(texts))]
        log.info("beef: dropped %d sentence(s) with ungrounded numbers %s", len(parts) - len(keep), bad[:5])
        out = " ".join(keep).strip()
    return router.nick_names(out, chat.member_nicknames()) if out else None


async def beef_reply(handle: str, text: str, chat_id: str, body: dict, b: dict) -> dict:
    """The reply to a text from the beef target: Opus, else the normal pipeline with the egg-on rider, else a
    nemesis jab. A genuinely upset text gets one light line and pauses the beef."""
    texts = [strip_trigger(str(x)) for x in body.get("texts") or [] if str(x or "").strip()] or [strip_trigger(text)]
    recent = bowl_quiz.seal(body.get("recent")) if isinstance(body.get("recent"), list) else None  # no open trivia Q
    team = str(b.get("team") or nemesis.TEAM)
    t0 = time.time()
    if beef.upset(texts[-1]):
        beef.pause(b)
        beef.mark_sent()
        log.info("beef: target sounds upset, backing off and pausing")
        return {"reply": beef.BACK_OFF, "image": None, "lane": "beef:back_off"}
    async with BEEF_LOCK:
        wait = beef.cooldown_wait()
        if wait:
            await asyncio.sleep(wait)
        reply, lane = await beef_opus(b, texts, recent), "beef:opus"
        if not reply:
            log.warning("beef: Opus gave nothing, normal pipeline with the egg-on rider")
            tok = chat.BEEF_RIDER.set(BEEF_RIDER.format(team=team))
            try:
                out = None
                if not maintenance.active():
                    with live_flag.held(), ollama_gate.priority("live"):
                        out = await answer(handle, text, chat_id=chat_id, dm=False, recent=recent)
            except Exception as e:  # noqa: BLE001 - a jab beats silence
                log.warning("beef fallback pipeline failed: %s", e)
                out = None
            finally:
                chat.BEEF_RIDER.reset(tok)
            reply, lane = (out or {}).get("reply"), "beef:fallback:" + str((out or {}).get("lane") or "-")
            if not reply:
                j = nemesis.jab(" ".join(texts), team, chat_id, group=True)
                reply, lane = (j or {}).get("text"), "beef:jab"
        if reply:
            beef.mark_sent()
    own = trivia_backstop(reply, texts[-1], "group", None, chat_id) if reply and lane == "beef:opus" else None
    if own:
        reply = own[0]
    if reply and lane == "beef:opus":
        await save_turn(history_key(chat_id, handle, False), " / ".join(texts), reply, handle, lane=lane)
    log.info("beef reply sender=%s texts=%d %.1fs lane=%s chars=%d", handle[-4:], len(texts), time.time() - t0,
             lane, len(reply or ""))
    await line_rail_ready()
    return {"reply": send_text(reply, "beef", " ".join(texts), own and own[1]) or None, "image": None, "lane": lane}


DB_DOWN_LINES = [
    "Can't reach the league database right now, so no standings or picks from me for a minute. Try me again in a bit.",
    "The league database isn't answering. Give it a few minutes and ask again; I'm not guessing at standings.",
    "League data's offline right now. Ask me again shortly and I'll have the real numbers.",
]


def db_down_reply(key: str) -> str:
    """Zero maintenance (phase 8): a paused / unreachable Supabase gets an honest line, not a crash. No numbers,
    nothing that can be wrong. The keepalive (feed_monitor tick) keeps the free project from pausing."""
    import keepalive
    lines = DB_DOWN_LINES
    if keepalive.state().get("paused"):
        lines = ["The league database is paused (free plan nap). It needs a restore in Supabase before I can see "
                 "standings or picks."]
    return lines[sum(map(ord, key or "")) % len(lines)]


CLUMP_MAX = 4  # most recent distinct questions answered from one stacked-up batch


async def answer_clump(handle: str, texts: list[str], chat_id: str, allowlisted: bool) -> dict | None:
    """Texts that stacked up while he had no signal -> ONE reply. Repeats collapse, pure banter is skipped when
    there's a real question, the newest CLUMP_MAX questions are answered in order (each through the normal DM
    pipeline, so follow-ups see the earlier ones) and joined into one short text (gameday.combine)."""
    seen, uniq = set(), []
    for t in texts:
        k = re.sub(r"[^a-z0-9 ]", "", t.lower()).strip()
        if k and k not in seen:
            seen.add(k)
            uniq.append(t)
    qs = [t for t in uniq if router.classify(strip_trigger(t, True)).lane != "banter" or "?" in t]
    qs = (qs or uniq[-1:])[-CLUMP_MAX:]
    parts, lanes, last = [], [], None
    for t in qs:
        out = await answer(handle, t, chat_id=chat_id, dm=True, allowlisted=allowlisted)
        if out is None:
            return None
        last = out
        lanes.append(out.get("lane") or "-")
        if out.get("reply") and not out.get("image"):
            parts.append((t, out["reply"]))
    log.info("clump: %d texts -> %d answered (%s)", len(texts), len(parts), ",".join(lanes))
    return {**(last or {}), "reply": gameday.combine(parts) or None, "image": None,
            "mode": (last or {}).get("mode", "dm"), "lane": "clump:" + ",".join(lanes)}


def web_history(msgs: list) -> list[dict]:
    """The widget's earlier turns as the brain's thread turns (same cap and shape as load_history)."""
    out = [{"role": m["role"], "content": str(m["content"])[:2000]} for m in msgs
           if isinstance(m, dict) and m.get("role") in ("user", "assistant") and m.get("content")]
    out = out[-chat.MAX_HISTORY_TURNS * 2:]
    while out and out[0]["role"] != "user":
        out = out[1:]
    return out


def web_sender(uid: str) -> Sender:
    """A site user -> their team by auth uid (Picky's team map), the way a DM handle maps to a team."""
    t = next((t for t in VIEWER.teams.values() if t.get("user_id") == uid), None)
    if not t:
        return Sender(handle="web:" + uid[:8], user_id=uid)
    name = next((m.get("name") for m in load_members().values()
                 if (m.get("team") or "").lower() == t["team_name"].lower()), None)
    return Sender(handle="web:" + uid[:8], team=t["team_name"], team_id=t["team_id"], user_id=uid, name=name)


@app.post("/web")
async def web(req: Request):
    """The site's chat box, forwarded by chat.py /chat: {supabase_jwt, messages, test}. The caller's own
    session is verified here again and runs the mapped-member DM path (router lanes + picky_brain + the
    send-point checks), with the widget's history as the thread. {"reply": None} = chat.py falls back."""
    _check_secret(req)
    body = await req.json()
    jwt = str(body.get("supabase_jwt") or "")
    msgs = body.get("messages") if isinstance(body.get("messages"), list) else []
    if not jwt or not msgs or not isinstance(msgs[-1], dict) or msgs[-1].get("role") != "user":
        raise HTTPException(status_code=400, detail="messages required")
    if maintenance.active():
        return {"reply": None, "lane": "maintenance"}
    async with httpx.AsyncClient() as c:
        uid = await _orig_verify_jwt(c, jwt)
        await VIEWER.session(c)
    s = web_sender(uid)
    text = str(msgs[-1].get("content") or "")[:2000]
    t0 = time.time()
    REQ_T0.set(t0)
    prio = (test_priority(req) if chat.is_test_request(req)
            else "low" if body.get("test") else None)  # chat.py forwards its X-Picky-Test asks as test=true
    WEB_TEST.set(bool(body.get("test")) or chat.is_test_request(req))  # the exchange log marks it (flub harvest skips)
    held = contextlib.nullcontext() if prio == "low" else live_flag.held()
    with held, ollama_gate.priority(prio or ("low" if live_flag.is_side() else "live")):
        out = await answer(s.handle, text, chat_id="web:" + uid, dm=True, allowlisted=True,
                           web={"sender": s, "jwt": jwt, "history": web_history(msgs[:-1])})
    out = out or {}
    log.info("web reply mapped=%s %.1fs chars=%d lane=%s test=%s", bool(s.team), time.time() - t0,
             len(out.get("reply") or ""), out.get("lane") or "-", bool(body.get("test")))
    await line_rail_ready()
    return {"reply": send_text(out.get("reply"), "web", text) or None, "lane": out.get("lane")}


FLAG_ACK = "Noted."  # DMs only; the group gets nothing back


def flag_reply(handle: str, text: str, chat_id: str, dm: bool) -> dict | None:
    """A mapped member's "bad picky" / "that's wrong": the previous Picky exchange in this chat goes
    to the private flub queue (flag_flub.py) for tonight's flub loop. Returns the /group response
    (no reply in the group, a one-word ack in a DM), or None when this isn't a member's flag."""
    if not flag_flub.is_flag(strip_trigger(text, dm)) or not load_members().get(norm_handle(handle)):
        return None
    key = history_key(chat_id, handle, dm)
    turns = load_history(key)
    ctx = [{"q": u["content"], "a": a["content"]} for u, a in zip(turns[-2::2], turns[-1::2])
           if u["role"] == "user" and a["role"] == "assistant"]
    try:
        fid = flag_flub.log_flub(strip_trigger(text, dm), source="dm" if dm else "group", chat=key or "",
                                 context=ctx or None)
        log.info("flub flagged by sender=%s: %s", handle[-4:] or "?", fid)
    except (OSError, ValueError):
        log.warning("flub flag not logged", exc_info=True)
    return {"reply": FLAG_ACK if dm else None, "lane": "flag"}


def _check_secret(req: Request) -> None:
    got = req.headers.get("x-picky-group-secret") or ""
    if not SECRET or not hmac.compare_digest(got.encode(), SECRET.encode()):
        raise HTTPException(status_code=401, detail="bad_secret")


@app.post("/outbox")
async def outbox(req: Request):
    """The watcher's poll: optional {"groups": [{"guid", "identifier",
    "handles"}]} from Picky's chat.db for league-group detection; returns the
    next proactive post, or none (paused, dry run, no group, empty)."""
    _check_secret(req)
    try:  # the watcher polls every 20 s: tools/picky-imessage/watchdog.py reads this as its pulse
        (group_outbox.PRIVATE / "picky_watcher_heartbeat").touch()
    except OSError:
        pass
    try:
        body = await req.json()
    except ValueError:
        body = {}
    if isinstance(body, dict) and isinstance(body.get("groups"), list):
        group_outbox.update_group(body["groups"])
    ok = isinstance(body, dict)
    if ok:
        group_outbox.note_send_health(body.get("send_health"))
    if ok and body.get("img_ok") is True:
        try:  # group_outbox.img_ready(): the bracket goes as a picture only to a watcher that sends them
            group_outbox.IMG_OK_FILE.touch()
        except OSError:
            pass
    item = group_outbox.next_item(dm_ok=ok and body.get("dm_ok") is True, img_ok=ok and body.get("img_ok") is True,
                                  audio_ok=ok and body.get("audio_ok") is True,
                                  video_ok=ok and body.get("video_ok") is True)
    if item and item.get("texts") and not item.get("verbatim"):  # word for word = exactly what was queued
        item["texts"] = humanize.texts(item["texts"], "outbox:" + str(item.get("kind") or "-"))
        if item.get("kind") not in group_outbox.QUIZ_KINDS + ("dm",):  # a group post can't give the open answer away
            held = [t for t in (bowl_quiz.hold(x, fallback=False) for x in item["texts"]) if t]
            if held != item["texts"]:  # the clip says the same words
                item = {k: v for k, v in item.items() if k not in ("audio", "video")} | {"texts": held}
    return {"item": item,
            "beef_handles": beef.handles()}  # TEMP beef mode: the watcher forwards these handles' group texts


@app.post("/outbox/ack")
async def outbox_ack(req: Request):
    _check_secret(req)
    body = await req.json()
    ok = group_outbox.ack(str(body.get("id") or ""), int(body.get("sent") or 0), bool(body.get("ok")),
                          str(body.get("error") or ""))
    return {"ok": ok}


# -----------------------------------------------------------------------------
# keep-warm (speed lane 2026-11-17): rebuild a cold prefix while nobody waits
# -----------------------------------------------------------------------------
# chat._prime leaves gemma's checkpoint inside the shared prefix. A data change (new prefix: ESPN lines and
# win probabilities, standings, finals) or a model reload made the next member text pay a ~55-60 s prefill
# (live log 2026-11-16: 'prime: 53-60s' before nearly every reply over 60 s; in the keeper side logs every
# cold prime came with a new prefix hash). Plain traffic from other gemma users mostly doesn't evict it
# (llama.cpp's RAM prompt cache restores it in ~2-5 s). Every KEEP_WARM_EVERY s,
# once no text has been in flight for KEEP_WARM_IDLE s, this primes the prefix the next text would use:
# ~0.3 s of Ollama when it's still warm. Evictions: the latest prefix (the last text's, or the last
# build's) is re-primed every tick, no Supabase read. Data changes: every KEEP_WARM_CTX_EVERY s it
# rebuilds the context a group text would get (chat.league_ctx -> prompt_prefix; ~80 KB of Supabase
# reads, so not every minute: ~0.7 GB/month at 300 s; ESPN notes come from espn.py's cache). Live sidecar
# only: off in side sidecars (PICKY_GROUP_EXAM=1, PICKY_SIDE=1, any port but 8768) unless
# PICKY_KEEP_WARM=1; PICKY_KEEP_WARM=0 turns it off anywhere. No Python lock is shared with /group:
# a text that lands mid-prime only queues behind it in Ollama, and finds the prefix warm.

KEEP_WARM_EVERY = float(os.environ.get("PICKY_KEEP_WARM_EVERY", "60"))
KEEP_WARM_IDLE = float(os.environ.get("PICKY_KEEP_WARM_IDLE", "20"))
KEEP_WARM_CTX_EVERY = float(os.environ.get("PICKY_KEEP_WARM_CTX_EVERY", "300"))  # fallback rebuild
KEEP_WARM_MIN_REBUILD = 55.0  # data changed (live_games.json, lore, cards, CFBD): rebuild at most ~once a tick
KEEP_WARM_MIN_FREE = 10  # % free memory (kern.memorystatus_level); under it, no extra model work
EXAM_LOCK = os.environ.get("PICKY_EXAM_LOCK", "/tmp/picky-exam.lock")  # "" = don't check
# Under the exam lock (background model work, now allowed by day through ollama_gate) keep-warm still runs,
# on a slower clock: each prime then costs the exam a prefix restore, but without it the live prefix goes
# cold for as long as the background runs (2026-12-01). PICKY_GATE=0: the old full skip.
KEEP_WARM_EXAM_EVERY = float(os.environ.get("PICKY_KEEP_WARM_EXAM_EVERY", "300"))
WARM = {"inflight": 0, "last": 0.0, "hash": None, "at": 0.0, "built": 0.0, "task": None, "sig": None}


def live_sig() -> list:
    """Scores, lines and state of the pool's games in the live poller's cache. Not the file's mtime: the poller
    rewrites it every few seconds, so that rebuilt the context (13 Supabase reads) every minute, all day."""
    d = live_games.load()
    pool = {str(i) for i in d.get("pool_ids") or []}
    return sorted([gid, g.get("state"), g.get("away_score"), g.get("home_score"),
                   (g.get("odds") or {}).get("details"), (g.get("odds") or {}).get("total")] for gid, g in (d.get("games") or {}).items() if gid in pool)


def data_sig() -> tuple:
    """What a prefix is built from (review R3: rebuild on data change, not only a timer): the pool games in the
    live poller's cache (scores, lines, state), mtimes of lore, game cards and the CFBD cache; plus the coach
    lessons block's hash (picky_coach.rules_block, in the prefix)."""
    cache = Path(chat.__file__).with_name("cache")
    out = [json.dumps(live_sig())]
    for p in (cache / "lore.json", cache / "cfbd.sqlite"):
        try:
            out.append(p.stat().st_mtime)
        except OSError:
            out.append(None)
    out.append(picky_coach.block_sig())  # the coach lessons block in the prefix changed: re-prime
    try:
        cards = cache / "game_cards"
        out.append(max([cards.stat().st_mtime] + [d.stat().st_mtime for d in cards.iterdir()]))
    except (OSError, ValueError):
        out.append(None)
    return tuple(out)


def keep_warm_on(env=os.environ) -> bool:
    v = env.get("PICKY_KEEP_WARM", "")
    if v != "":
        return v != "0"  # the explicit setting wins over the side-sidecar default
    side = env.get("PICKY_GROUP_EXAM") == "1" or env.get("PICKY_SIDE", "") not in ("", "0") or \
        env.get("PICKY_GROUP_PORT", live_flag.LIVE_GROUP_PORT) != live_flag.LIVE_GROUP_PORT
    return not side


def exam_lock_held(path: str = EXAM_LOCK) -> bool:
    """True while someone holds the shared exam lock (/usr/bin/lockf takes an flock). Tested with a
    non-blocking flock that's released at once: never held, never created."""
    if not path:
        return False
    import fcntl
    try:
        fd = os.open(path, os.O_RDONLY)
    except OSError:
        return False
    try:
        fcntl.flock(fd, fcntl.LOCK_EX | fcntl.LOCK_NB)
    except BlockingIOError:
        return True
    except OSError:
        return False
    else:
        fcntl.flock(fd, fcntl.LOCK_UN)
        return False
    finally:
        os.close(fd)


def mem_free_pct() -> int | None:
    try:
        out = subprocess.run(["/usr/sbin/sysctl", "-n", "kern.memorystatus_level"], capture_output=True,
                             text=True, timeout=2).stdout
        return int(out.strip())
    except (OSError, ValueError, subprocess.SubprocessError):
        return None


def warm_skip(now: float, state: dict, lock_held: bool, live_busy: bool, free: int | None,
              game_day: bool = False) -> str | None:
    """Why this tick doesn't prime, or None to prime. On Saturdays the exam lock doesn't slow it (R3); with the
    live-first gate on it primes every KEEP_WARM_EXAM_EVERY s under the exam lock, else not at all."""
    if state["inflight"]:
        return "text in flight"
    if now - state["last"] < KEEP_WARM_IDLE:
        return "a text just ran"
    if live_busy:
        return "a live text is in flight in another process"
    if lock_held and not game_day and (not ollama_gate.ENABLED or now - state.get("at", 0.0) < KEEP_WARM_EXAM_EVERY):
        return "exam lock held"
    if free is not None and free < KEEP_WARM_MIN_FREE:
        return f"memory {free}% free"
    return None


async def warm_prefix() -> str | None:
    """prompt_prefix for the context a group text would get right now (viewer-neutral)."""
    async with httpx.AsyncClient() as c:
        await VIEWER.session(c)
        token, mtok = SENDER.set(Sender(handle="keep-warm")), MODE.set("group")
        try:
            ctx = await chat.league_ctx(c, VIEWER.jwt, VIEWER.uid, q="", live_refresh=False)
        finally:
            MODE.reset(mtok)
            SENDER.reset(token)
    return None if ctx.get("error") else chat.prompt_prefix(ctx)


async def warm_once(now: float | None = None, build=None, prime=None, latest=None) -> str:
    """One keep-warm tick; returns what it did (logged)."""
    now = time.time() if now is None else now
    why = warm_skip(now, WARM, exam_lock_held(), live_flag.busy(), await asyncio.to_thread(mem_free_pct),
                    freeze.saturday())
    if why:
        return f"skip ({why})"
    prefix = (latest or (lambda: picky_brain.LAST_PREFIX["text"]))()
    sig = data_sig()
    changed_data = sig != WARM["sig"] and now - WARM["built"] >= KEEP_WARM_MIN_REBUILD
    if not prefix or changed_data or now - WARM["built"] >= KEEP_WARM_CTX_EVERY:
        WARM["built"], WARM["sig"] = now, sig  # a failed build waits too: no retry storm on Supabase
        prefix = await (build or warm_prefix)() or prefix
    if not prefix:
        return "skip (no context)"
    if WARM["inflight"]:  # a text arrived during the Supabase reads: it primes for itself
        return "skip (text arrived)"
    h = format(hash(prefix) & 0xffffff, "06x")  # the same tag chat._prime logs
    t0 = time.time()
    async with httpx.AsyncClient() as c:
        await (prime or chat._prime)(c, prefix)
    changed, secs = h != WARM["hash"], time.time() - t0
    WARM.update(hash=h, at=time.time())
    return f"primed {h} in {secs:.1f}s" + (" (new prefix)" if changed else "") + (" (was cold)" if secs > 5 else "")


def warm_log_level(out: str, last: str | None) -> int:
    """INFO for a prime that did work (new prefix, cold) and for a new kind of skip; a warm re-prime
    or the same skip again (every minute through an exam) is DEBUG."""
    if out.startswith("primed"):
        return logging.INFO if "(" in out else logging.DEBUG
    return logging.INFO if out != last else logging.DEBUG


async def _keep_warm_loop() -> None:
    last = None
    while True:
        await asyncio.sleep(KEEP_WARM_EVERY)
        try:
            out = await warm_once()
            log.log(warm_log_level(out, last), "keep-warm: %s", out)
            last = out if out.startswith("skip") else None
        except Exception as e:  # noqa: BLE001 - keep-warm never takes the sidecar down
            log.warning("keep-warm failed: %r", e)


class _InflightMiddleware:
    """Counts /group requests in flight and stamps when the last one finished (pure ASGI)."""

    def __init__(self, app_):
        self.app = app_

    async def __call__(self, scope, receive, send):
        if scope.get("type") != "http" or scope.get("path") != "/group":
            return await self.app(scope, receive, send)
        WARM["inflight"] += 1
        try:
            return await self.app(scope, receive, send)
        finally:
            WARM["inflight"] -= 1
            WARM["last"] = time.time()


app.add_middleware(_InflightMiddleware)


@app.on_event("startup")
async def _start_keep_warm():
    if keep_warm_on():
        log.info("keep-warm on: every %.0fs after %.0fs idle (exam lock %s)", KEEP_WARM_EVERY, KEEP_WARM_IDLE,
                 EXAM_LOCK or "not checked")
        WARM["task"] = asyncio.create_task(_keep_warm_loop())


if __name__ == "__main__":
    import uvicorn

    ollama_gate.serve_live()  # the live sidecar (:8768): member texts are live priority; side sidecars stay low
    uvicorn.run(app, host="127.0.0.1", port=PORT, log_level="info")
