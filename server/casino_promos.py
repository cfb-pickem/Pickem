"""
Picky's promo desk for the Losers Casino (Charlie, 2026-12-12): casino-style offers that bring players back,
picked in plain code, delivered as Picky DMs. Play money only.

NO LLM AND NO CLAUDE ANYWHERE IN HERE. Targeting is rules + a Thompson-sampling bandit, the copy is a pool of
pre-written Picky-voice templates with variables, and the DM goes through group_outbox.post_dm, which never runs the
Opus coach (only group_outbox.post() does, step 8 of its gate). Nothing here imports the Claude switch, the coach, Picky's
brain or the local model; test_casino_promos.py checks that.

One run (LaunchAgent com.pickem.casino-promos: weekdays 18:30 CT, Sat/Sun 10:30 / 15:30 / 19:30 CT):
  1. kill switches: the file CASINO_PROMOS_PAUSE in cfb-pickem-private, or the dashboard's kill switch in the DB
     (casino_promo_cfg). Either one = no offers go out (the sweep and the canary still run).
  2. sweep: expire old offers, settle armed blackjack insurance, close run-out bounce-back wagering clocks
     (casino_promo_sweep; pg_cron also closes clocks every minute).
  3. the daily canary (first run of the day): casino_promo_canary() runs every offer kind end to end on a throwaway
     player inside a rolled-back transaction. A kind that fails is paused (casino_promo_paused, by 'canary') and
     Charlie gets ONE short text per failure episode through the uptime watchdog's send path; a paused kind that
     passes again is un-paused (only pauses the canary made).
  4. reconcile: DMs the watcher delivered / let expire (the group_outbox send log) -> the offer's send_status. An
     offer whose DM never arrived is voided (it never counts as sent).
  5. quiet hours (group_outbox's 23:30-08:00) = stop here. Work hours too (Charlie 2026-12-12: "Send them at nights
     and weekends not during work days"): Mon-Fri before EVENING_FROM (17:30 CT) = stop here, all year.
  6. pick: casino_promo_stats() -> features -> segment -> the kinds the rules allow -> Thompson sampling on each
     (segment, kind)'s 72-hour return-to-play rate (casino_promo_outcomes) -> one offer per player at most.
     Never: opted out, played in the last 3 h, 2 promos in the last 7 days, a promo in the last 48 h, an offer
     still open, not their usual time of day, no mapped phone, a paused kind. At most MAX_PER_RUN DMs per run.
     Offseason (offseason.py: after the CFP title game until 2 weeks before next season): a promo in the last
     14 days = skip, and at most 2 DMs per run.
  7. send: casino_promo_issue -> casino_promo_validate (redeems it and fires its game event inside a rolled-back
     subtransaction, checks the money moved exactly) -> only then the DM (post_dm, key casino-promo:<id>) ->
     casino_promo_mark_sent. A failed validation voids the offer and sends nothing.
  Dry run (config "dry_run", default true until `casino_promos.py live`): step 7 is casino_promo_preview (issue +
  validate, all rolled back) and post_dm(dry_run=True): nothing is written, nobody is texted.

Opt-out: "stop" / "unsubscribe" / "stop promos" / "no more offers", the whole DM to Picky (group_chat.answer ->
optout_reply, in code, before any model) writes the team to casino_promos_optout.json and the DB; "start promos"
undoes it. The casino page has the same switch in the Offers box.

Private files (/Users/Agent/cfb-pickem-private): casino_promos_config.json, CASINO_PROMOS_PAUSE,
casino_promos_state.json, casino_promos_optout.json, casino_promos.jsonl (one row per decision).

Bounce-back after a big loss (Charlie, 2026-12-12: "One of the promos should go out after someone has a big loss to
keep them playing"; trigger set by his 20:51 note): `casino_promos.py bigloss` (LaunchAgent com.pickem.casino-bigloss,
every 5 min, plain code) reads the last 24 h of casino_ledger. A crash = a player whose peak balance in that window
was >= 75,000 (minus promo chips that built it) is now under 5,000 (balance + riding, so hold'em chips on the table
don't count), judged once they've stopped betting for 10 minutes. It can't fire again until they've been back at
75,000. They get ONE bounce_back offer: a flat 20,000 chips with a wagering clock (Charlie 2026-12-12, corrected):
the offer stays claimable for the normal expiry; tapping ACCEPT pays 20,000 and starts 10 minutes to WAGER 20,000
(params wager / wager_min). Whatever isn't wagered in time goes back (least(unwagered, balance), a normal ledger row,
never below 0). The database enforces it (20261213080000_casino_promo_wager_clock.sql: settled on the next bet, when
the page asks, every minute by pg_cron and in the sweep); the page shows the countdown and a progress bar. Same send
path and rules as the runner (kill switches, quiet hours, nights and weekends, opt-out, 2 a week, offseason 14 days, an open
offer waits, a paused kind waits), minus the 48 h gap, the 3 h recent-play skip and the time-of-day match; at most one
bounce-back per player per 7 days; a crash that can't go out within 24 h is dropped.

  casino_promos.py run [--dry]      one pass (the LaunchAgent)
  casino_promos.py bigloss [--dry]  one big-loss scan + send (com.pickem.casino-bigloss)
  casino_promos.py plan             who would get what right now (reads only, no canary, no sends)
  casino_promos.py canary           run the canary now
  casino_promos.py live | dry       flip the runner's dry_run
  casino_promos.py status
  casino_promos.py dm-test <offer id>  validate one issued offer and show its DM (post_dm dry run, texts nobody)
  casino_promos.py optout <team> | optin <team>
"""
from __future__ import annotations

import contextlib
import datetime as dt
import fcntl
import hashlib
import json
import math
import os
import random
import re
import sys
import time
import zoneinfo
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))  # the CLI under python3 -I
import group_outbox as ob  # noqa: E402
import offseason  # noqa: E402

CT = zoneinfo.ZoneInfo("America/Chicago")
PRIVATE = Path(os.environ.get("PICKY_PRIVATE_DIR", "/Users/Agent/cfb-pickem-private"))
CONFIG_FILE = PRIVATE / "casino_promos_config.json"
KILL_FILE = PRIVATE / "CASINO_PROMOS_PAUSE"
STATE_FILE = PRIVATE / "casino_promos_state.json"
OPTOUT_FILE = PRIVATE / "casino_promos_optout.json"
LOG_FILE = PRIVATE / "casino_promos.jsonl"
LOCK_FILE = PRIVATE / "casino_promos.lock"
REST = os.environ.get("PICKY_PROMO_REST")   # tests; otherwise wherever the casino lives (casino_db.py)
CASINO_URL = os.environ.get("PICKY_PROMO_URL", "https://cfb-pickem.github.io/Pickem/casino.html")
UPTIME = Path(os.environ.get("PICKY_PROMO_UPTIME", "/Users/Agent/uptime/uptime.py"))

DEFAULTS = {"dry_run": True}
MAX_PER_RUN = 5
WEEK_CAP = 2                # promos per player per rolling 7 days (Charlie: max 2 a week)
MIN_GAP_H = 48              # hours between two promos to the same player
EVENING_FROM = dt.time(17, 30)  # Mon-Fri promos only from here (CT) to quiet hours; Sat/Sun any time outside them
RECENT_PLAY_H = 3           # skip anyone who played in the last few hours
LAPSED_D = 4                # days without a bet = lapsed
RETURN_H = 72               # the bandit's reward: played again within 72 h of the DM
OFFER_HOURS = 72            # an offer can be redeemed for 3 days
DM_EXPIRES_S = 3 * 3600     # a DM the watcher couldn't send in 3 h is dropped (and the offer voided)
GAMES = ("blackjack", "slots", "poker", "holdem", "race")
GAME_NAMES = {"blackjack": "blackjack", "slots": "the slots", "poker": "video poker", "holdem": "hold'em",
              "race": "the races"}
DIAMOND_AT, BLACK_AT = 225, 500


# ---------------------------------------------------------------------------------------------------------- files
def _read(p: Path, default):
    try:
        return json.loads(p.read_text())
    except (OSError, ValueError):
        return default


def _write(p: Path, obj) -> None:
    ob._write_private(p, json.dumps(obj, indent=1))


def config() -> dict:
    return DEFAULTS | _read(CONFIG_FILE, {})


def save_config(**kw) -> dict:
    cur = _read(CONFIG_FILE, {}) | kw
    _write(CONFIG_FILE, DEFAULTS | cur)
    return DEFAULTS | cur


def state() -> dict:
    return _read(STATE_FILE, {})


def save_state(st: dict) -> None:
    _write(STATE_FILE, st)


def log(event: str, **fields) -> None:
    PRIVATE.mkdir(parents=True, exist_ok=True)
    rec = {"ts": dt.datetime.now(CT).isoformat(timespec="seconds"), "event": event} | fields
    fd = os.open(LOG_FILE, os.O_WRONLY | os.O_CREAT | os.O_APPEND, 0o600)
    with os.fdopen(fd, "a") as f:
        f.write(json.dumps(rec, default=str) + "\n")


def optouts() -> set[str]:
    return set(_read(OPTOUT_FILE, {}).get("teams") or [])


def set_optout(team: str, out: bool, via: str = "picky dm") -> None:
    teams = optouts()
    teams = teams | {team} if out else teams - {team}
    _write(OPTOUT_FILE, {"teams": sorted(teams)})
    log("optout" if out else "optin", team=team, via=via)
    try:
        rpc("casino_promo_optout_team", {"p_team": team, "p_out": out, "p_via": via})
    except Exception as e:  # noqa: BLE001  the file is what the runner obeys; the DB copy is for the dashboard
        log("optout-db-failed", team=team, error=f"{type(e).__name__}: {e}"[:200])


# ----------------------------------------------------------------------------------------------------------- REST
def _rest() -> str:
    import casino_db
    return REST or casino_db.rest()


def _service_key() -> str:
    import casino_db
    k = os.environ.get("PICKY_PROMO_KEY") or casino_db.key()
    if not k:
        raise RuntimeError("no Supabase service key")
    return k


def rpc(fn: str, args: dict | None = None, timeout: float = 20.0):
    import httpx
    k = _service_key()
    r = httpx.post(f"{_rest()}/rpc/{fn}", json=args or {}, timeout=timeout,
                   headers={"apikey": k, "Authorization": f"Bearer {k}", "Content-Type": "application/json"})
    if r.status_code >= 400:
        raise RuntimeError(f"{fn} -> {r.status_code} {r.text[:300]}")
    return r.json() if r.text else None


def rest_get(path: str, timeout: float = 20.0) -> list:
    """GET a table through PostgREST with the service key (reads only)."""
    import httpx
    k = _service_key()
    r = httpx.get(f"{_rest()}/{path}", timeout=timeout, headers={"apikey": k, "Authorization": f"Bearer {k}"})
    if r.status_code >= 400:
        raise RuntimeError(f"GET {path.split('?')[0]} -> {r.status_code} {r.text[:300]}")
    return r.json()


@contextlib.contextmanager
def _lock(wait: bool):
    """The runner and the big-loss scan share the state file: one at a time. wait=False -> yields False if busy."""
    PRIVATE.mkdir(parents=True, exist_ok=True)
    fd = os.open(LOCK_FILE, os.O_WRONLY | os.O_CREAT, 0o600)
    try:
        try:
            fcntl.flock(fd, fcntl.LOCK_EX | (0 if wait else fcntl.LOCK_NB))
        except BlockingIOError:
            yield False
            return
        yield True
    finally:
        os.close(fd)


# ------------------------------------------------------------------------------------------------------- features
def _ts(s) -> dt.datetime | None:
    if not s:
        return None
    try:
        return dt.datetime.fromisoformat(str(s).replace("Z", "+00:00"))
    except ValueError:
        return None


def daypart(hour: int) -> str:
    """Which of the three runs a local hour belongs to: morning (8-12) -> the 10:30 run, afternoon (12-17) ->
    15:30, everything else (evenings and the late night) -> 19:30."""
    if 8 <= hour < 12:
        return "morning"
    if 12 <= hour < 17:
        return "afternoon"
    return "evening"


def features(row: dict, now: dt.datetime) -> dict:
    plays = {g: int(n) for g, n in (row.get("plays_30d") or {}).items()}
    n30 = sum(plays.values())
    fav = max(plays, key=lambda g: (plays[g], g)) if plays else None
    last = _ts(row.get("last_play"))
    since_h = (now - last).total_seconds() / 3600 if last else None
    wallet_at = _ts(row.get("wallet_at"))
    days = sorted({dt.date.fromisoformat(d) for d in row.get("days_14") or []}, reverse=True)
    today = now.astimezone(CT).date()
    streak = 0
    if days and (today - days[0]).days <= 1:
        streak, d = 1, days[0]
        for x in days[1:]:
            if (d - x).days == 1:
                streak, d = streak + 1, x
            else:
                break
    hours = {int(h): int(n) for h, n in (row.get("hours") or {}).items()}
    parts: dict[str, int] = {}
    for h, n in hours.items():
        parts[daypart(h)] = parts.get(daypart(h), 0) + n
    pref = max(parts, key=lambda p: (parts[p], p)) if sum(parts.values()) >= 5 else None
    total = int(row.get("total") or row.get("balance") or 0)
    grants = int(row.get("broke_grants") or 0)
    vip_at = int(row.get("vip_at") or 100_000)
    return {
        "team": row.get("team"), "team_id": row.get("team_id"), "user_id": row.get("user_id"),
        "balance": int(row.get("balance") or 0), "total": total, "grants": grants, "tier": row.get("tier"),
        "vip": row.get("vip") or "none", "vip_at": vip_at, "allowed": bool(row.get("allowed")),
        "plays_30d": n30, "plays": plays, "fav": fav, "fav_share": (plays[fav] / n30) if fav else 0.0,
        "plays_7d": int(row.get("plays_7d") or 0),
        "since_h": since_h, "lapsed_d": (since_h / 24) if since_h is not None else
        ((now - wallet_at).total_seconds() / 86400 if wallet_at else 0.0),
        "streak": streak, "pref": pref,
        "band": ("broke" if total < 1000 else "low" if total < 10_000 else "mid" if total < 50_000
                 else "high" if total < vip_at else "whale"),
        "to_diamond": DIAMOND_AT - grants if grants < DIAMOND_AT else None,
        "to_black": BLACK_AT - grants if DIAMOND_AT <= grants < BLACK_AT else None,
        "to_vegas": vip_at - total if total < vip_at else None,
        "optout": bool(row.get("optout")), "promos_7d": int(row.get("promos_7d") or 0),
        "last_promo": _ts(row.get("last_promo")), "open_offer": bool(row.get("open_offer")),
    }


def segment(f: dict) -> str:
    """One primary segment per player, first match wins (the order is the priority)."""
    if f["to_vegas"] is not None and f["vip"] not in ("vegas", "evil", "invited") and f["total"] >= 60_000:
        return "near_vegas"
    if (f["to_diamond"] is not None and f["to_diamond"] <= 25) or (f["to_black"] is not None and f["to_black"] <= 25):
        return "near_diamond"
    if f["lapsed_d"] >= LAPSED_D:
        return "lapsed"
    if f["total"] < 1000:
        return "broke"
    if f["streak"] >= 3:
        return "streak"
    if f["fav"] and f["plays_30d"] >= 10 and f["fav_share"] >= 0.5:
        return f"{f['fav']}_fan"
    return "regular"


def _round(x: float, step: int = 100) -> int:
    return int(max(step, round(x / step) * step))


# The rules: which kinds a player can get, the offer's params, and the prior (alpha, beta) the bandit starts from
# (a rule that fits the player better starts higher). Each entry explains itself in "why".
def candidates(f: dict, seg: str) -> list[dict]:
    out = []

    def add(kind, params, prior, why):
        out.append({"kind": kind, "params": params, "prior": prior, "why": why})

    if seg == "near_vegas":
        add("vegas_teaser", {"pct": 25, "cap": 10_000}, (3, 2), f"{f['to_vegas']:,} from the Vegas invite")
    if f["to_diamond"] is not None and f["to_diamond"] <= 25:
        add("tier_push", {"mult": 3, "cap": 2000}, (3, 2), f"{f['to_diamond']} reloads from Diamond")
    elif f["to_black"] is not None and f["to_black"] <= 25:
        add("tier_push", {"mult": 3, "cap": 2000}, (3, 2), f"{f['to_black']} reloads from Black Diamond")
    if f["lapsed_d"] >= LAPSED_D:
        amt = 7500 if f["lapsed_d"] >= 10 else 5000
        add("comeback", {"amount": amt}, (3, 2), f"no bet in {f['lapsed_d']:.0f} days")
    if f["total"] < 1000 and f["lapsed_d"] < LAPSED_D:
        add("free_chips", {"amount": 2500}, (2, 2), f"down to {f['total']:,}")
    if f["grants"] >= 3 and f["total"] < 5000:
        add("reload_match", {"mult": 2, "cap": 1000}, (2, 2), f"reloads a lot ({f['grants']}), low now")
    if f["plays"].get("blackjack", 0) >= 5:
        cap = min(5000, _round(max(500, f["total"] * 0.05)))
        add("insurance", {"cap": cap}, (3, 2) if f["fav"] == "blackjack" else (2, 2),
            f"{f['plays']['blackjack']} blackjack bets in 30 days")
    if f["plays"].get("slots", 0) >= 5 or (f["plays_30d"] >= 10 and not f["plays"].get("slots")):
        bet = 500 if f["total"] >= 20_000 else 200
        if f["plays"].get("slots"):
            add("free_spins", {"spins": 5, "bet": bet}, (3, 2) if f["fav"] == "slots" else (2, 2),
                f"{f['plays']['slots']} slots spins in 30 days")
        else:  # the cross-sell starts low: it has to earn its way up in the bandit
            add("free_spins", {"spins": 5, "bet": bet}, (1, 2), "plays a lot, never tried the slots")
    if f["streak"] >= 3:
        add("streak", {"amount": 3000}, (2, 3), f"{f['streak']} days in a row")
    return out


def send_window(now: dt.datetime) -> bool:
    """Nights and weekends: Sat/Sun any time, Mon-Fri from EVENING_FROM (quiet hours are checked separately)."""
    t = now.astimezone(CT)
    return t.weekday() >= 5 or t.time() >= EVENING_FROM


def skip_reason(f: dict, now: dt.datetime, opted: set[str], handles: dict[str, str],
                gap_h: float = MIN_GAP_H) -> str | None:
    if not f["team"] or not f["allowed"]:
        return "not a league member"
    if f["optout"] or f["team"] in opted:
        return "opted out"
    if f["team"] not in handles:
        return "no mapped phone"
    if f["since_h"] is not None and f["since_h"] < RECENT_PLAY_H:
        return f"played {f['since_h']:.1f} h ago"
    if f["promos_7d"] >= WEEK_CAP:
        return f"{f['promos_7d']} promos this week"
    if f["last_promo"] and (now - f["last_promo"]).total_seconds() < gap_h * 3600:
        return f"a promo in the last {gap_h / 24:g} days" if gap_h != MIN_GAP_H else "a promo in the last 48 h"
    if f["open_offer"]:
        return "an offer is still open"
    if f["pref"] and f["lapsed_d"] < LAPSED_D and f["pref"] != daypart(now.astimezone(CT).hour):
        return f"plays in the {f['pref']}"
    return None


# --------------------------------------------------------------------------------------------------------- bandit
def tallies(outcomes: list[dict]) -> dict:
    """{(segment, kind): [returned, not]} and {kind: [returned, not]} over offers whose 72 h window closed."""
    seg_kind: dict = {}
    kind: dict = {}
    for o in outcomes or []:
        if not o.get("closed"):
            continue
        r = 1 if o.get("returned") else 0
        for d, k in ((seg_kind, (o.get("segment"), o.get("kind"))), (kind, o.get("kind"))):
            d.setdefault(k, [0, 0])[1 - r] += 1
    return {"seg_kind": seg_kind, "kind": kind}


def posterior(cand: dict, seg: str, t: dict) -> tuple[float, float]:
    """Beta(alpha, beta) for this kind in this segment: the rule's prior, plus this segment's results, plus a quarter
    weight of the kind's results in other segments (so a small league still learns)."""
    a, b = cand["prior"]
    s, n = t["seg_kind"].get((seg, cand["kind"]), [0, 0])
    ks, kn = t["kind"].get(cand["kind"], [0, 0])
    return a + s + 0.25 * (ks - s), b + n + 0.25 * (kn - n)


def choose(cands: list[dict], seg: str, t: dict, rng: random.Random) -> tuple[dict, dict]:
    """Thompson sampling: one draw from each candidate's Beta posterior, highest draw wins."""
    scores = {}
    best, best_x = None, -1.0
    for c in cands:
        a, b = posterior(c, seg, t)
        x = rng.betavariate(a, b)
        scores[c["kind"]] = {"a": round(a, 2), "b": round(b, 2), "mean": round(a / (a + b), 3), "draw": round(x, 3)}
        if x > best_x:
            best, best_x = c, x
    return best, scores


def plan(stats: list[dict], outcomes: list[dict], now: dt.datetime, paused: set[str] | None = None,
         opted: set[str] | None = None, handles: dict[str, str] | None = None, gap_h: float = MIN_GAP_H) -> list[dict]:
    """Every player -> {"team", "action": "offer" | "skip", ...}. Deterministic for a given day: the bandit's random
    draws are seeded by date + player."""
    paused = paused or set()
    opted = optouts() if opted is None else opted
    handles = _team_handles() if handles is None else handles
    t = tallies(outcomes)
    out = []
    for row in stats or []:
        f = features(row, now)
        base = {"team": f["team"], "user_id": f["user_id"]}
        why = skip_reason(f, now, opted, handles, gap_h)
        if why:
            out.append(base | {"action": "skip", "why": why})
            continue
        seg = segment(f)
        cands = [c for c in candidates(f, seg) if c["kind"] not in paused]
        if not cands:
            out.append(base | {"action": "skip", "why": f"nothing fits ({seg})", "segment": seg})
            continue
        rng = random.Random(f"{now.astimezone(CT).date()}|{f['user_id']}")
        c, scores = choose(cands, seg, t, rng)
        feat = {k: f[k] for k in ("band", "total", "grants", "fav", "plays_30d", "plays_7d", "streak", "pref",
                                  "to_diamond", "to_black", "to_vegas")}
        feat["lapsed_d"] = round(f["lapsed_d"], 1)
        out.append(base | {"action": "offer", "kind": c["kind"], "params": c["params"], "segment": seg,
                           "why": f"{seg}: {c['why']}; won the draw over {len(cands) - 1} other(s)",
                           "pick": {"features": feat, "scores": scores}, "f": f})
    return out


# ----------------------------------------------------------------------------------------------------------- copy
# Picky's voice: a smug, roasting commissioner who thinks everyone at his tables is a loser. ONE text, under the
# group_outbox 280-char cap with the link. No em dashes.
TEMPLATES = {
    "comeback": [
        "{name}, the casino's been way too quiet without you losing. {amount} Picky Bucks on me to come back and fix that: {link}",
        "Picky misses your money, {name}. {amount} free Picky Bucks are sitting in your Offers box. Grab them before I change my mind: {link}",
        "{name}. {days} days. Did you think I wouldn't notice? Here's {amount} Picky Bucks. Come lose them properly: {link}",
    ],
    "free_chips": [
        "{name}, you're broke and honestly it's embarrassing for both of us. {amount} Picky Bucks on the house: {link}",
        "Charity hour at Picky's. {name}, {amount} Picky Bucks are waiting for you. Don't make it weird: {link}",
        "{name}, I've seen pick'em brackets with more money in them. Here's {amount} Picky Bucks: {link}",
    ],
    "reload_match": [
        "{name}, next time you go broke your reload pays {mult}x. Yes, I'm enabling you: {link}",
        "Reload special for {name}: your next one pays {mult}x, up to {cap} extra. Tap it to arm it: {link}",
    ],
    "tier_push": [
        "{name}, you're {to_go} reloads from {tier}. Your next reload pays {mult}x. Go finish the job: {link}",
        "{to_go} more reloads and {name} is a {tier} member. Gross. Your next reload pays {mult}x anyway: {link}",
    ],
    "insurance": [
        "{name}, blackjack insurance on me: your next losing hand comes back, up to {cap}. Now go hit on 16: {link}",
        "Picky's feeling generous, {name}. Lose your next blackjack hand and I refund it, up to {cap}. Arm it here: {link}",
    ],
    "free_spins": [
        "{name}, {spins} free spins on the slots, {bet} a pull, all on Picky. Try not to waste them: {link}",
        "{spins} free slot spins for {name} at {bet} each. The reels miss you. I don't, but they do: {link}",
    ],
    "vegas_teaser": [
        "{name}, you're {to_go} Picky Bucks from the Vegas invite. Your next win pays +{pct}%. Vegas is calling: {link}",
        "Picky's Casino Las Vegas is {to_go} Picky Bucks away, {name}. Next win pays +{pct}%, up to {cap}. Go get it: {link}",
    ],
    "bounce_back": [
        # Charlie's copy, word for word (2026-12-12 correction)
        "{name}, rough night. {amount} Picky Bucks on me. Catch: once you accept, you've got {wager_min} minutes to put all of it in play. {link}",
    ],
    "streak": [
        "{name}, {streak} days straight at my tables. That's a problem, and I'm rewarding it: {amount} Picky Bucks. {link}",
        "{streak} days in a row, {name}. Somebody get this loser a plaque. Or {amount} Picky Bucks. Here: {link}",
    ],
}
# Evil Picky's own (casino.evil) never get the Las Vegas trip: the server flies them to the basement instead
EVIL_TEASER = "{name}, you're {to_go} Picky Bucks from my chair downstairs. Your next win pays +{pct}%, up to {cap}. The goons say hi: {link}"
_DIG = re.compile(r"\b(loser|losing|lose them|embarrassing|gross|more money in them|waste)\b", re.I)
FIRST_TAIL = " Text me 'stop promos' and I'll quit."
# Chip bonuses: claim any time, then 10 minutes to bet it all (Charlie 2026-12-13; the server runs the clock, see
# 20261213180000_casino_offer_claim_anytime.sql). bounce_back's own copy already says it.
CHIPS_TAIL = " Claim anytime; 10 min to bet once you claim."
CHIPS_TAIL_KINDS = ("free_chips", "comeback", "streak")


def link(offer_id) -> str:
    return f"{CASINO_URL}?offer={offer_id}"


def _n(x) -> str:
    return f"{int(x):,}"


def compose(kind: str, params: dict, f: dict, name: str, offer_id, first: bool, last_tpl: int | None = None) -> tuple[str, int]:
    """The DM: a template from the kind's pool (never the one this player got last time), variables filled in, the
    opt-out tail on a player's first promo. Returns (text, template index)."""
    pool = TEMPLATES["free_chips" if kind == "streak" and (f.get("streak") or 0) < 2 else kind]
    import casino
    if casino.crown() and name in (casino.crown()["team"], _names().get(casino.crown()["team"])):
        pool = [x for x in pool if not _DIG.search(x)] or pool  # the Lord never gets the "loser" copy
    idx = int(hashlib.sha256(f"{offer_id}|{kind}".encode()).hexdigest(), 16) % len(pool)
    if last_tpl is not None and len(pool) > 1 and idx == last_tpl:
        idx = (idx + 1) % len(pool)
    tier = "Diamond" if (f.get("to_diamond") is not None and f["to_diamond"] <= 25) else "Black Diamond"
    to_go = f.get("to_diamond") if tier == "Diamond" else f.get("to_black")
    if kind == "vegas_teaser":
        to_go = _n(f.get("to_vegas") or 0)
    vals = {"name": name, "link": link(offer_id), "days": int(f.get("lapsed_d") or 0), "streak": f.get("streak") or 0,
            "tier": tier, "to_go": to_go, **{k: (_n(v) if k in ("amount", "cap", "bet", "loss") else v) for k, v in params.items()}}
    evil = any(casino.evil(t) for t in (name, *(t for t, n in _names().items() if n == name)))
    text = (EVIL_TEASER if evil and kind == "vegas_teaser" else pool[idx]).format(**vals)
    if kind in CHIPS_TAIL_KINDS:
        text += CHIPS_TAIL
    if evil:
        text = "Evil Picky here. " + text
    if first and len(text) + len(FIRST_TAIL) <= ob.config()["max_chars"]:
        text += FIRST_TAIL
    return text, idx


# ------------------------------------------------------------------------------------------------------- delivery
def _team_handles() -> dict[str, str]:
    """team -> one handle from the private member map (group_outbox's)."""
    out: dict[str, str] = {}
    for h, team in ob.member_handles().items():
        out.setdefault(team, h)
    return out


def _names() -> dict[str, str]:
    return ob.member_names()


def send_one(p: dict, dry: bool, st: dict, now: dt.datetime, echo=print) -> str:
    """Issue -> validate -> DM -> mark. Returns what happened."""
    team, f = p["team"], p["f"]
    handle = _team_handles().get(team)
    name = _names().get(team) or team
    hist = st.setdefault("players", {}).setdefault(team, {})
    if dry:
        v = rpc("casino_promo_preview", {"p_uid": p["user_id"], "p_kind": p["kind"], "p_params": p["params"],
                                         "p_segment": p["segment"], "p_why": p["why"], "p_pick": p["pick"],
                                         "p_hours": OFFER_HOURS})
        if not (v or {}).get("ok"):
            log("invalid", dry=True, team=team, kind=p["kind"], why=(v or {}).get("why"))
            return "invalid"
        text, _ = compose(p["kind"], p["params"], f, name, "PREVIEW", first=not hist.get("sent"))
        r = ob.post_dm(team, handle, [text], key=f"casino-promo-dry:{team}:{now.astimezone(CT):%Y%m%d%H}",
                       expires_s=DM_EXPIRES_S, dry_run=True, now=now, echo=echo)
        log("dry-run", team=team, kind=p["kind"], segment=p["segment"], params=p["params"], why=p["why"],
            pick=p["pick"], text=text, outbox=r)
        return "dry-run"
    oid = rpc("casino_promo_issue", {"p_uid": p["user_id"], "p_kind": p["kind"], "p_params": p["params"],
                                     "p_segment": p["segment"], "p_why": p["why"], "p_pick": p["pick"],
                                     "p_hours": OFFER_HOURS})
    v = rpc("casino_promo_validate", {"p_id": oid})
    if not (v or {}).get("ok"):
        rpc("casino_promo_mark_sent", {"p_id": oid, "p_status": "void"})
        log("invalid", offer=oid, team=team, kind=p["kind"], why=(v or {}).get("why"))
        return "invalid"
    text, idx = compose(p["kind"], p["params"], f, name, oid, first=not hist.get("sent"), last_tpl=hist.get("tpl"))
    r = ob.post_dm(team, handle, [text], key=f"casino-promo:{oid}", expires_s=DM_EXPIRES_S, dry_run=False, now=now,
                   echo=echo)
    if r == "queued":
        rpc("casino_promo_mark_sent", {"p_id": oid, "p_status": "queued"})
        hist.update(sent=int(hist.get("sent") or 0) + 1, tpl=idx, last=now.isoformat())
        st.setdefault("queued", {})[str(oid)] = now.timestamp()
    else:
        rpc("casino_promo_mark_sent", {"p_id": oid, "p_status": "void"})
    log("sent" if r == "queued" else "not-sent", offer=oid, team=team, kind=p["kind"], segment=p["segment"],
        params=p["params"], why=p["why"], pick=p["pick"], text=text, outbox=r, validated=v)
    return r


def reconcile(st: dict) -> int:
    """Queued DMs -> delivered / expired / failed, from group_outbox's send log. Undelivered offers get voided."""
    q = st.get("queued") or {}
    if not q:
        return 0
    seen = {}
    try:
        for ln in ob.SEND_LOG.read_text().splitlines()[-3000:]:
            try:
                r = json.loads(ln)
            except ValueError:
                continue
            k = r.get("key") or ""
            if k.startswith("casino-promo:") and r.get("event") in ("dm-delivered", "dm-delivery-failed", "expired"):
                seen[k.split(":", 1)[1]] = r["event"]
    except OSError:
        return 0
    n = 0
    for oid, ts in list(q.items()):
        ev = seen.get(oid)
        if not ev and time.time() - ts < 2 * DM_EXPIRES_S:
            continue
        status = {"dm-delivered": "delivered", "dm-delivery-failed": "failed", "expired": "expired"}.get(ev, "expired")
        rpc("casino_promo_mark_sent", {"p_id": int(oid), "p_status": status})
        log("reconciled", offer=int(oid), status=status)
        q.pop(oid)
        n += 1
    return n


# ---------------------------------------------------------------------------------------------- canary + alerts
def alert(text: str, key: str, st: dict, dry: bool = False) -> bool:
    """ONE text to Charlie per key, through the uptime watchdog's send path (delegate watchdog sender + chat.db
    confirm). Never osascript or SendHelper from here."""
    sent = st.setdefault("alerts", {})
    if key in sent:
        return False
    if dry or os.environ.get("PICKY_PROMO_NO_ALERT"):
        log("alert-dry", key=key, text=text)
        sent[key] = time.time()
        return True
    import importlib.util
    spec = importlib.util.spec_from_file_location("uptime_for_promos", str(UPTIME))
    mod = importlib.util.module_from_spec(spec)
    sys.modules[spec.name] = mod   # its dataclasses look themselves up there
    spec.loader.exec_module(mod)
    ok = bool(mod.send_text(text))
    log("alert", key=key, text=text, ok=ok)
    if ok:
        sent[key] = time.time()
    return ok


def canary(st: dict, now: dt.datetime | None = None) -> dict:
    """Runs whatever the runner's dry_run says: it never texts a player, and its alert to Charlie is always real."""
    res = rpc("casino_promo_canary", timeout=60)
    kinds = (res or {}).get("kinds") or {}
    paused_by = st.setdefault("canary_paused", {})
    failed = {k: v.get("why") for k, v in kinds.items() if not v.get("ok")}
    for k, why in failed.items():
        if k not in paused_by:
            rpc("casino_promo_set_pause", {"p_kind": k, "p_paused": True, "p_reason": f"canary: {why}"[:300],
                                           "p_by": "canary"})
            paused_by[k] = time.time()
    newly = sorted(k for k in failed if not st.setdefault("alerts", {}).get(f"canary:{k}"))
    if newly and alert("Picky casino promos: the daily check failed for " + ", ".join(k.replace("_", " ") for k in newly)
                       + ", so I paused that offer type. Everything else keeps running.",
                       "canary:" + ",".join(newly) + f":{int(time.time())}", st):
        for k in newly:
            st["alerts"][f"canary:{k}"] = time.time()
    for k in list(paused_by):
        if k in kinds and kinds[k].get("ok"):
            rpc("casino_promo_set_pause", {"p_kind": k, "p_paused": False, "p_reason": "canary passed again",
                                           "p_by": "canary"})
            paused_by.pop(k)
            st.get("alerts", {}).pop(f"canary:{k}", None)
            log("unpaused", kind=k)
    st["canary_day"] = (now or dt.datetime.now(CT)).astimezone(CT).date().isoformat()
    log("canary", ok=bool((res or {}).get("ok")), failed=failed)
    return res or {}


# ------------------------------------------------------------------------------------------ big loss -> bounce-back
# Charlie, 2026-12-12 20:51: fire ONLY when a player who had >= 75,000 (balance + riding) drops under 5,000: a crash
# from a real stack. Small stacks never trigger. Once fired it can't fire again until they've been back at 75,000.
CRASH_PEAK = 75_000         # their peak in the last 24 h (wallet, from casino_ledger) was at least this
CRASH_UNDER = 5000          # ... and now, with the round settled, balance + riding is under this
CRASH_LOOKBACK_H = 24       # the window the peak is measured in
BIG_IDLE_MIN = 10           # judge and send only once the player has stopped betting this long
BIG_QUEUE_H = 24            # a crash the timing rules hold back is dropped after this
BIG_EVERY_D = 7             # one bounce-back per player per 7 days
BOUNCE_AMOUNT = 20_000      # a flat 20,000 on Picky (Charlie 2026-12-12 21:21, was 15% of the loss)
BOUNCE_WAGER_MIN = 10       # once accepted: wager all 20,000 within 10 minutes or the unwagered part goes back


def _is_promo(r: dict) -> bool:
    return r.get("game") == "promo" or (r.get("note") or {}).get("offer") is not None


def crash(rows: list[dict], total: int | None = None, after_id: int = 0) -> dict | None:
    """One player's ledger rows (oldest first, the last 24 h). Their peak wallet balance among rows after ledger id
    after_id (the last crash found for them: the 75,000 has to be earned again), minus any promo chips they got up to that
    peak (a stack built on a promo never counts), against where they are now: `total` (balance + riding, so chips on a
    hold'em table aren't a loss) or else the last row's balance. A crash if peak >= 75,000 and now < 5,000."""
    rs = [r for r in rows if int(r["id"]) > after_id]
    if not rs:
        return None
    peak, peak_id = -1, None
    for r in rs:
        for bal in (int(r["balance_after"]) - int(r["delta"]), int(r["balance_after"])):
            if bal > peak:
                peak, peak_id = bal, int(r["id"])
    peak -= sum(int(r["delta"]) for r in rs if _is_promo(r) and int(r["delta"]) > 0 and int(r["id"]) <= peak_id)
    now_bal = int(rs[-1]["balance_after"]) if total is None else int(total)
    if peak < CRASH_PEAK or now_bal >= CRASH_UNDER:
        return None
    last = rs[-1]
    return {"rule": "crash", "peak": peak, "after": now_bal, "loss": peak - now_bal, "game": last.get("game"),
            "peak_id": peak_id, "ledger_id": int(last["id"]), "at": _ts(last["created_at"]).isoformat()}


def bounce_params(loss: int) -> dict:
    return {"amount": BOUNCE_AMOUNT, "loss": int(loss), "wager": BOUNCE_AMOUNT, "wager_min": BOUNCE_WAGER_MIN}


def _ledger_since(since: dt.datetime) -> list[dict]:
    """casino_ledger rows since `since`, oldest first, paged (PostgREST returns at most 1,000 a request)."""
    out, last = [], 0
    iso = since.astimezone(dt.timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
    while True:
        page = rest_get(f"casino_ledger?select=id,user_id,game,delta,balance_after,note,created_at"
                        f"&created_at=gte.{iso}&id=gt.{last}&order=id.asc&limit=1000")
        out += page
        if len(page) < 1000:
            return out
        last = page[-1]["id"]


def _recent_bounce_backs(now: dt.datetime) -> set[str]:
    """user_ids with a bounce-back (not voided) in the last 7 days."""
    iso = (now - dt.timedelta(days=BIG_EVERY_D)).astimezone(dt.timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
    rows = rest_get(f"casino_promo_offers?select=user_id&kind=eq.bounce_back&source=eq.promo"
                    f"&status=neq.void&created_at=gte.{iso}")
    return {r["user_id"] for r in rows}


def bigloss_hold(f: dict, now: dt.datetime, opted: set[str], handles: dict[str, str], recent: set[str],
                 paused: set[str], off: bool) -> tuple[str, str] | None:
    """Why a queued bounce-back can't go out right now: ("drop", why) = never, ("wait", why) = maybe later."""
    if not f["team"] or not f["allowed"]:
        return "drop", "not a league member"
    if f["optout"] or f["team"] in opted:
        return "drop", "opted out"
    if f["team"] not in handles:
        return "drop", "no mapped phone"
    if f["user_id"] in recent:
        return "drop", f"a bounce-back in the last {BIG_EVERY_D} days"
    if f["since_h"] is not None and f["since_h"] * 60 < BIG_IDLE_MIN:
        return "wait", "still playing"
    if "bounce_back" in paused:
        return "wait", "kind paused"
    if f["promos_7d"] >= WEEK_CAP:
        return "wait", f"{f['promos_7d']} promos this week"
    if off and f["last_promo"] and (now - f["last_promo"]).total_seconds() < offseason.OFFSEASON_PROMO_GAP_D * 86400:
        return "wait", f"offseason: a promo in the last {offseason.OFFSEASON_PROMO_GAP_D} days"
    if f["open_offer"]:
        return "wait", "an offer is still open"
    return None


def bigloss(dry: bool | None = None, now: dt.datetime | None = None, echo=print) -> dict:
    """One scan: find new big losses (players idle >= 10 min), queue them, send what the rules allow."""
    now = now or dt.datetime.now(CT)
    dry = config()["dry_run"] if dry is None else dry
    st = state()
    bl = st.setdefault("bigloss", {})
    seen, queue, fired = bl.setdefault("seen", {}), bl.setdefault("queue", {}), bl.setdefault("fired", {})
    out = {"dry": dry, "found": [], "sent": [], "dropped": [], "waiting": {}}
    try:
        st.pop("clocks", None)  # the old use-it-or-lose-it DM clocks (gone: the clock now starts on ACCEPT)
        rows = _ledger_since(now - dt.timedelta(hours=CRASH_LOOKBACK_H))
        by_user: dict[str, list] = {}
        for r in rows:
            by_user.setdefault(r["user_id"], []).append(r)
        cands = {}
        for uid, rs in by_user.items():
            if (now - _ts(rs[-1]["created_at"])).total_seconds() < BIG_IDLE_MIN * 60:
                continue  # still at the table: judge once they stop
            if int(rs[-1]["id"]) <= int(seen.get(uid) or 0):
                continue  # nothing new since the last look
            if crash(rs, None, int(fired.get(uid) or 0)):  # the wallet says crash: check balance + riding
                cands[uid] = rs
            seen[uid] = int(rs[-1]["id"])
        stats = None
        if cands:
            stats = {x.get("user_id"): x for x in rpc("casino_promo_stats") or []}
            for uid, rs in cands.items():
                row = stats.get(uid) or {}
                tot = row.get("total") if row.get("total") is not None else row.get("balance")
                hit = crash(rs, tot, int(fired.get(uid) or 0))
                if hit:
                    fired[uid] = hit["ledger_id"]
                    queue[uid] = hit
                    log("bigloss-found", user_id=uid, team=row.get("team"), **hit)
                    out["found"].append({"user_id": uid, "team": row.get("team")} | hit)
        for uid, ev in list(queue.items()):  # too old to send -> drop
            if (now - _ts(ev["at"])).total_seconds() > BIG_QUEUE_H * 3600:
                queue.pop(uid)
                log("bigloss-dropped", user_id=uid, why="not sent within 24 h", **ev)
                out["dropped"].append({"user_id": uid, "why": "not sent within 24 h"})
        if not queue:
            return out
        if KILL_FILE.exists() or ob.in_quiet_hours(now) or not send_window(now):
            out["stopped"] = "killed" if KILL_FILE.exists() else "quiet hours" if ob.in_quiet_hours(now) else "work hours"
            return out
        sweep = rpc("casino_promo_sweep") or {}
        if sweep.get("killed"):
            out["stopped"] = "killed"
            return out
        if stats is None:
            stats = {x.get("user_id"): x for x in rpc("casino_promo_stats") or []}
        opted, handles, recent = optouts(), _team_handles(), _recent_bounce_backs(now)
        paused, off = set(sweep.get("paused") or []), offseason.active(now)
        for uid, ev in list(queue.items()):
            row = stats.get(uid)
            if not row:
                queue.pop(uid)
                out["dropped"].append({"user_id": uid, "why": "no casino stats"})
                continue
            f = features(row, now)
            hold = bigloss_hold(f, now, opted, handles, recent, paused, off)
            if hold and hold[0] == "wait":
                out["waiting"][f["team"]] = hold[1]
                continue
            queue.pop(uid)
            if hold:
                log("bigloss-dropped", team=f["team"], why=hold[1], **ev)
                out["dropped"].append({"team": f["team"], "why": hold[1]})
                continue
            params = bounce_params(ev["loss"])
            why = f"big_loss: crashed from {ev['peak']:,} to {ev['after']:,} (last game {ev['game']})"
            p = {"team": f["team"], "user_id": uid, "kind": "bounce_back", "params": params, "segment": "big_loss",
                 "why": why, "pick": {k: ev[k] for k in ("rule", "peak", "after", "loss", "game", "peak_id", "ledger_id")}
                 | {"loss_at": ev["at"]}, "f": f}
            try:
                r = send_one(p, dry, st, now, echo)
            except Exception as e:  # noqa: BLE001  one player's failure never stops the others
                r = f"error {type(e).__name__}"
                log("error", team=f["team"], kind="bounce_back", error=f"{type(e).__name__}: {e}"[:300])
            out["sent"].append({"team": f["team"], "params": params, "rule": ev["rule"], "result": r})
        return out
    finally:
        save_state(st)


# ------------------------------------------------------------------------------------------------------------ run
def run(dry: bool | None = None, now: dt.datetime | None = None, echo=print) -> dict:
    now = now or dt.datetime.now(CT)
    dry = config()["dry_run"] if dry is None else dry
    st = state()
    import casino
    casino.pin_crown()
    out = {"dry": dry, "sent": [], "skipped": 0}
    try:
        sweep = rpc("casino_promo_sweep") or {}
        out["sweep"] = sweep
        if st.get("canary_day") != now.astimezone(CT).date().isoformat():
            out["canary"] = canary(st, now)
            sweep = rpc("casino_promo_sweep") or sweep  # the canary may have paused a kind
        if not dry:
            reconcile(st)
        if KILL_FILE.exists() or sweep.get("killed"):
            log("killed", file=KILL_FILE.exists(), db=bool(sweep.get("killed")))
            out["stopped"] = "killed"
            return out
        if ob.in_quiet_hours(now):
            out["stopped"] = "quiet hours"
            return out
        if not send_window(now):
            out["stopped"] = "work hours"
            return out
        off = offseason.active(now)
        cap = offseason.OFFSEASON_PROMOS_PER_RUN if off else MAX_PER_RUN
        out["offseason"] = off
        picks = plan(rpc("casino_promo_stats"), rpc("casino_promo_outcomes"), now, set(sweep.get("paused") or []),
                     gap_h=offseason.OFFSEASON_PROMO_GAP_D * 24 if off else MIN_GAP_H)
        offers = [p for p in picks if p["action"] == "offer"]
        for p in picks:
            if p["action"] == "skip":
                log("skip", team=p["team"], why=p["why"], dry=dry)
                out["skipped"] += 1
        for p in offers[cap:]:
            log("skip", team=p["team"], why="run cap", dry=dry)
        for p in offers[:cap]:
            try:
                r = send_one(p, dry, st, now, echo)
            except Exception as e:  # noqa: BLE001  one player's failure never stops the others
                r = f"error {type(e).__name__}"
                log("error", team=p["team"], kind=p["kind"], error=f"{type(e).__name__}: {e}"[:300])
            out["sent"].append({"team": p["team"], "kind": p["kind"], "segment": p["segment"], "result": r})
        return out
    finally:
        save_state(st)


def dm_test(oid: int, now: dt.datetime | None = None) -> dict:
    """One issued offer -> the pre-send validator -> its DM through post_dm(dry_run=True). Nothing is sent or kept."""
    import httpx
    now = now or dt.datetime.now(CT)
    k = _service_key()
    r = httpx.get(f"{_rest()}/casino_promo_offers?id=eq.{int(oid)}&select=id,user_id,kind,params,status", timeout=20,
                  headers={"apikey": k, "Authorization": f"Bearer {k}"})
    r.raise_for_status()
    rows = r.json()
    if not rows:
        return {"ok": False, "why": "no such offer"}
    o = rows[0]
    v = rpc("casino_promo_validate", {"p_id": oid})
    if not (v or {}).get("ok"):
        return {"ok": False, "why": (v or {}).get("why"), "validated": v}
    stats = {x["user_id"]: x for x in rpc("casino_promo_stats") or []}
    f = features(stats.get(o["user_id"]) or {"user_id": o["user_id"]}, now)
    team = f["team"] or "?"
    text, _ = compose(o["kind"], o["params"], f, _names().get(team) or team, oid, first=True)
    res = ob.post_dm(team, _team_handles().get(team) or "+10000000000", [text], key=f"casino-promo-test:{oid}",
                     dry_run=True, now=now, echo=lambda *a: None, allow_unmapped=True)
    return {"ok": True, "validated": v, "text": text, "outbox": res}


def main(argv: list[str]) -> int:
    cmd = argv[1] if len(argv) > 1 else "run"
    if cmd == "run":
        with _lock(wait=True):
            print(json.dumps(run(dry=True if "--dry" in argv else None), indent=1, default=str))
    elif cmd == "bigloss":
        with _lock(wait=False) as got:
            if not got:
                print("busy: the runner has the lock")
                return 0
            try:  # Ackbar watched his scene -> one line to the group, once ever (this job's 5-minute look is handy)
                import casino_arrest
                said = casino_arrest.tick(dry="--dry" in argv)
                if not said.startswith(("waiting", "already", "off")):
                    print("arrest:", said)
            except Exception as e:  # noqa: BLE001  never stops the scan
                print(f"arrest: {type(e).__name__}: {e}"[:300])
            try:  # his escape spin hit -> Evil Picky off for him
                for line in casino_arrest.escaped(dry="--dry" in argv):
                    print("arrest:", line)
            except Exception as e:  # noqa: BLE001
                print(f"escape: {type(e).__name__}: {e}"[:300])
            res = bigloss(dry=True if "--dry" in argv else None)
        if res["found"] or res["sent"] or res["dropped"]:
            print(json.dumps(res, indent=1, default=str))
    elif cmd == "plan":
        now = dt.datetime.now(CT)
        sweep = rpc("casino_promo_sweep") or {}
        for p in plan(rpc("casino_promo_stats"), rpc("casino_promo_outcomes"), now, set(sweep.get("paused") or [])):
            p.pop("f", None)
            print(json.dumps(p, default=str))
    elif cmd == "canary":
        st = state()
        print(json.dumps(canary(st), indent=1))
        save_state(st)
    elif cmd in ("live", "dry"):
        print(save_config(dry_run=cmd == "dry"))
    elif cmd == "status":
        print(json.dumps({"config": config(), "kill_file": KILL_FILE.exists(), "optouts": sorted(optouts()),
                          "sweep": rpc("casino_promo_sweep")}, indent=1, default=str))
    elif cmd == "dm-test" and len(argv) > 2:
        print(json.dumps(dm_test(int(argv[2])), indent=1, default=str))
    elif cmd in ("optout", "optin") and len(argv) > 2:
        set_optout(" ".join(argv[2:]), cmd == "optout", via="cli")
    else:
        print(__doc__)
        return 2
    return 0


# ----------------------------------------------------------------------------------------- "stop promos" in DMs
_OPT_OUT = re.compile(r"(?:please\s+)?(?:stop|no more|unsubscribe(?: me)?(?: from)?|quit|cancel|opt out(?: of)?|"
                      r"turn off)(?: (?:the|your|all|sending|sending me))*(?: casino)? (?:promos?|promotions?|offers?|"
                      r"deals?|bonus(?:es)?)(?: please)?", re.I)
_OPT_IN = re.compile(r"(?:please\s+)?(?:start|resume|turn on|send me|opt in(?: to)?|opt back in(?: to)?)"
                     r"(?: (?:the|your|all))*(?: casino)? (?:promos?|promotions?|offers?|deals?|bonus(?:es)?)"
                     r"(?: again)?(?: please)?", re.I)


# the whole DM is just "unsubscribe" (TG 12-27, 83 min after an offer: the model said there's no such button) or "stop"
# (Charlie 12-28); either word inside a longer sentence is banter and goes to the model
_UNSUB = re.compile(r"(?:please,? )?(?:stop|unsubscribe(?: me)?|opt(?: me)? out)(?:,? please)?", re.I)


def optout_reply(team: str | None, text: str, dry: bool = False) -> str | None:
    """A member's whole DM is "stop promos" / "no more offers" / "unsubscribe" / "stop" (or "start promos"): flip their
    opt-out (`dry`: test traffic, the reply only), return Picky's reply. Anything else (or an unmapped sender) -> None, and the DM goes down the normal pipeline."""
    if not team:
        return None
    q = re.sub(r"^[\s'\"“‘]+|[\s.!?,'\"…”’]+$", "", re.sub(r"\s+", " ", text or ""))
    q = re.sub(r"^(?:picky[,:]?\s+)", "", q, flags=re.I)
    if _OPT_OUT.fullmatch(q) or _UNSUB.fullmatch(q):
        if not dry:
            set_optout(team, True)
        return ("Done, no more casino offers from me. Text 'start promos' if you miss me."
                + (" Anything past that is up to the commissioner." if _UNSUB.fullmatch(q) else ""))
    if _OPT_IN.fullmatch(q):
        if not dry:
            set_optout(team, False)
        return "You're back on the list. Try not to make me regret it."
    return None


if __name__ == "__main__":
    sys.exit(main(sys.argv))
