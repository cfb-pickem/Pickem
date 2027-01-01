"""
Picky's proactive posts to the league iMessage group: config, kill switch,
dry run, send log, group detection and the outbox the watcher drains.

Nothing here sends anything. post() drops a JSON file in a private outbox;
the watcher (tools/picky-imessage/watcher.py, macOS user `picky`) asks the
sidecar (group_chat.py POST /outbox) for the next item, sends it with
AppleScript in Picky's own Messages session under the same rate limiter as
its replies, and acks it. Never from Agent's Messages.

Every proactive post has to get past, in order:
  1. the kill switch PICKY_GROUP_PAUSE (checked again by the sidecar at drain
     time, so pausing also stops anything already queued);
  2. a detected league group (the group chat in Picky's chat.db holding the
     most mapped member handles, at least `min_member_handles`). Until Picky
     is added to the group nothing posts; once he is, posting arms itself;
  3. dry run (config "dry_run", default true): print + log, never queue;
  4. once-only keys (a recap per week, a reminder per slot, a ping per game);
  5. quiet hours (23:30-08:00 CT) for posts that ask for them (score pings);
  6. a daily cap (default 4 per rolling 24 h). The recap, pick reminders and the
     Saturday post (PRIORITY_KINDS) may use every slot; everything else stops one
     short so there's always room for them. Over the cap = skipped, logged and
     marked done (no late backlog).
  6b. the offseason (offseason.py, Charlie 2026-12-12: "over the offseason don't spam too much"): from the CFP
     title game until 2 weeks before next season, at most one proactive post (any kind) per rolling 7 days.
     A post Charlie asked for by hand goes out anyway: post(..., manual=True).
  7. a hard length cap (Charlie, 2026-11-19: "make sure the posts aren't too
     long, I imagine no one is reading them"): one text of at most max_chars
     (280); the recap and the picks-up breakdown (LONG_KINDS) at most
     max_chars_long (450) over at most 2 texts. Writers aim under it and get one
     rewrite, callers fall back to short code versions; anything still over is
     cut here at line/sentence boundaries (logged "clipped"). Never the long one.
  8. the Opus coach (Charlie 2026-11-26), only while picky_claude's live switch is on in coach mode: one review
     right before a post is queued (picky_coach.post_prompt, sees the pre-cut text too). Pass = as is; fix = the
     coach's one-text rewrite if it fits the cap, its numbers are grounded, it claims no member pick and takes no
     hidden side; anything else (Claude down, timeout, bad JSON) = the post as is. coach/checks.jsonl, side "post".
Every attempt, skip, dry run, queue and delivery goes to the send log.

Word for word (Charlie's own words, 2027-01-01): post(..., verbatim=True) and post_picture(..., verbatim=True) go out
exactly as given: no trim, length cut, coach, voice note, humanize scrub, New Year's hangover or trivia hold. The
switches, keys, caps and expiry still count.

Private files (never in the public repo), /Users/Agent/cfb-pickem-private/:
  picky_group_config.json   group guid, dry_run, name_stragglers, caps
  PICKY_GROUP_PAUSE         exists = paused
  picky_outbox/             queued posts (0600)
  picky_group_sends.jsonl   the send log
  picky_group_posts_state.json  once-only keys
"""

from __future__ import annotations

import datetime as dt
import json
import os
import re
import sqlite3
import time
import uuid
import zoneinfo
from pathlib import Path

import offseason
import voice

CT = zoneinfo.ZoneInfo("America/Chicago")
PRIVATE = Path(os.environ.get("PICKY_PRIVATE_DIR", "/Users/Agent/cfb-pickem-private"))
CONFIG_FILE = PRIVATE / "picky_group_config.json"
PAUSE_FILE = PRIVATE / "PICKY_GROUP_PAUSE"
OUTBOX = PRIVATE / "picky_outbox"
SEND_LOG = PRIVATE / "picky_group_sends.jsonl"
SEND_HEALTH = PRIVATE / "picky_send_health.json"  # the watcher's tally of hung sends; /Users/Agent/uptime reads it
STATE_FILE = PRIVATE / "picky_group_posts_state.json"
MEMBERS_FILE = PRIVATE / "picky_group_members.json"
PICKY_CHAT_DB = Path(os.environ.get("PICKY_CHAT_DB", "/Users/picky/Library/Messages/chat.db"))
GROUP_STYLE = 43

DEFAULTS = {
    "group_guid": None,             # chat.guid in Picky's chat.db, e.g. "any;+;chat123..."
    "group_chat_identifier": None,
    "dry_run": True,                # print + log instead of queueing
    "name_stragglers": True,        # Charlie 2026-11-15: "call out by name" (never their picks)
    "min_member_handles": 6,        # a group needs this many mapped members to count as the league
    "daily_cap": 4,                 # proactive posts per rolling 24 h (Charlie 2026-11-19: not too chatty)
    "max_chars": 280,               # every scheduled post: ONE text, at most this many characters
    "max_chars_long": 450,          # the weekly recap and the picks-up breakdown (LONG_KINDS)
    "second_reminder": False,       # the 2nd group reminder 2 h before a non-Saturday lock (straggler DMs cover it)
    "ping_hold_min": 120,           # hold a final-score ping while another pool game is still on, up to this long
    "quiet_start": "23:30",
    "quiet_end": "08:00",
}
LONG_KINDS = ("recap", "announce", "breakdown")    # max_chars_long, up to LONG_MAX_TEXTS texts
LONG_MAX_TEXTS = 2
PRIORITY_KINDS = ("recap", "remind", "saturday")   # may use the last slot under the daily cap
# Picky's Bowl Trivia (bowl_quiz.py, Charlie 2026-12-09): the live question and its reveal go out as written (card
# text + the pre-written congrats/roast bank: no coach rewrite), as one text up to max_chars_long, and outside the
# daily cap (one question + one reveal per bowl game is the schedule Charlie asked for; they don't use up its slots).
# trivia_late: the one-shot late-answer line (bowl_quiz.late_tick, 12-19), hand-written, same rules.
QUIZ_KINDS = ("trivia_q", "trivia_reveal", "trivia_late")
# Holiday videos (holiday_posts.py, 2026-12-13: the NYE Aruba party at 10 PM CT, the New Year's Day hangover): a
# pre-rendered video with a hand-written line at a set time. Written + checked ahead, so no coach rewrite, and
# outside the daily cap (one post per holiday; a busy bowl day must not eat it).
HOLIDAY_KINDS = ("holiday",)
# The casino arrest line (casino_arrest.py, Charlie 2026-12-23): one fixed line, once ever, whenever he watches it.
ARREST_KINDS = ("arrest",)
VERBATIM_KINDS = QUIZ_KINDS + HOLIDAY_KINDS + ARREST_KINDS


# -----------------------------------------------------------------------------
# files
# -----------------------------------------------------------------------------


def _write_private(p: Path, text: str) -> None:
    p.parent.mkdir(parents=True, exist_ok=True)
    tmp = p.with_name(p.name + f".{os.getpid()}.tmp")
    fd = os.open(tmp, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600)
    with os.fdopen(fd, "w") as f:
        f.write(text)
    os.replace(tmp, p)


def _read_json(p: Path, default):
    try:
        return json.loads(p.read_text())
    except (OSError, ValueError):
        return default


def config() -> dict:
    return DEFAULTS | _read_json(CONFIG_FILE, {})


def save_config(**updates) -> dict:
    cur = _read_json(CONFIG_FILE, {})
    cur.update(updates)
    _write_private(CONFIG_FILE, json.dumps(DEFAULTS | cur, indent=2) + "\n")
    return DEFAULTS | cur


def paused() -> bool:
    return PAUSE_FILE.exists()


IMG_OK_FILE = PRIVATE / "picky_watcher_img_ok"  # touched on each watcher poll that says img_ok
IMG_OK_MAX_AGE = 600


def img_ready(now: float | None = None) -> bool:
    """A watcher that sends picture replies polled lately and the outbox isn't paused (else send text)."""
    try:
        return not paused() and (now or time.time()) - IMG_OK_FILE.stat().st_mtime < IMG_OK_MAX_AGE
    except OSError:
        return False


def log_event(event: str, **fields) -> None:
    rec = {"ts": dt.datetime.now(CT).isoformat(timespec="seconds"), "event": event} | fields
    PRIVATE.mkdir(parents=True, exist_ok=True)
    fd = os.open(SEND_LOG, os.O_WRONLY | os.O_CREAT | os.O_APPEND, 0o600)
    with os.fdopen(fd, "a") as f:
        f.write(json.dumps(rec) + "\n")


def note_send_health(h) -> None:
    """The watcher's {"timeouts" (in a row), "last_timeout", "last_ok"}, sent with each poll."""
    keys = ("timeouts", "last_timeout", "last_ok")
    if isinstance(h, dict) and all(isinstance(h.get(k), (int, float)) for k in keys):
        new = {k: h[k] for k in keys}
        if new != _read_json(SEND_HEALTH, None):
            _write_private(SEND_HEALTH, json.dumps(new))


def recent_posts(n: int = 12) -> list[str]:
    """Texts of the last n posts that went out (or were dry-run), newest last:
    the writer sees them so openers and jokes don't repeat."""
    out = []
    try:
        lines = SEND_LOG.read_text().splitlines()[-400:]
    except OSError:
        return []
    for ln in lines:
        try:
            r = json.loads(ln)
        except ValueError:
            continue
        if r.get("event") in ("queued", "dry-run") and r.get("texts"):
            out.append(" / ".join(r["texts"]))
    return out[-n:]


# -----------------------------------------------------------------------------
# once-only keys
# -----------------------------------------------------------------------------


def state() -> dict:
    return _read_json(STATE_FILE, {})


def save_state(st: dict) -> None:
    _write_private(STATE_FILE, json.dumps(st, indent=1))


def done(key: str) -> bool:
    return key in state().get("keys", {})


def mark(key: str, how: str) -> None:
    st = state()
    st.setdefault("keys", {})[key] = {"how": how, "ts": time.time()}
    cutoff = time.time() - 120 * 86400
    st["keys"] = {k: v for k, v in st["keys"].items() if v.get("ts", 0) > cutoff}
    save_state(st)


def clear_dry_run_keys() -> int:
    """Going live: posts that were only dry-run this week may go out for real."""
    st = state()
    keys = st.get("keys", {})
    drop = [k for k, v in keys.items() if v.get("how") == "dry-run"]
    for k in drop:
        keys.pop(k)
    save_state(st)
    return len(drop)


# -----------------------------------------------------------------------------
# group detection
# -----------------------------------------------------------------------------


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


def member_handles() -> dict[str, str]:
    """normalized handle -> team"""
    out = {}
    for m in _read_json(MEMBERS_FILE, {}).get("members") or []:
        for h in m.get("handles") or []:
            if norm_handle(h):
                out[norm_handle(h)] = m.get("team")
    return out


def member_names() -> dict[str, str]:
    """team -> what the group calls them"""
    return {m["team"]: (m.get("name") or m["team"]) for m in _read_json(MEMBERS_FILE, {}).get("members") or []
            if m.get("team")}


def pick_group(groups: list[dict], members: dict[str, str], min_n: int) -> dict | None:
    """The group holding the most mapped members (at least min_n)."""
    best, best_n = None, 0
    for g in groups:
        n = len({norm_handle(h) for h in g.get("handles") or []} & set(members))
        if n > best_n:
            best, best_n = g, n
    if best is None or best_n < min_n:
        return None
    return best | {"member_count": best_n}


def groups_from_chat_db(path: Path = PICKY_CHAT_DB) -> list[dict]:
    db = sqlite3.connect(f"file:{path}?mode=ro", uri=True, timeout=5)
    try:
        rows = db.execute(
            "SELECT c.ROWID, c.guid, c.chat_identifier, h.id FROM chat c "
            "LEFT JOIN chat_handle_join j ON j.chat_id = c.ROWID LEFT JOIN handle h ON h.ROWID = j.handle_id "
            f"WHERE c.style = {GROUP_STYLE}").fetchall()
    finally:
        db.close()
    by = {}
    for rid, guid, ident, h in rows:
        g = by.setdefault(rid, {"guid": guid, "identifier": ident, "handles": []})
        if h:
            g["handles"].append(h)
    return list(by.values())


def update_group(groups: list[dict]) -> dict | None:
    """Store the league group if found (or changed). Returns it."""
    cfg = config()
    g = pick_group(groups, member_handles(), int(cfg["min_member_handles"]))
    if g and g["guid"] != cfg.get("group_guid"):
        save_config(group_guid=g["guid"], group_chat_identifier=g.get("identifier"))
        log_event("group-detected", guid=g["guid"], identifier=g.get("identifier"), members=g["member_count"])
    return g


def detect() -> dict | None:
    try:
        return update_group(groups_from_chat_db())
    except sqlite3.Error as e:  # Agent may lack read access under launchd: the watcher reports groups too
        import logging
        logging.getLogger("picky.outbox").info("chat.db detect skipped: %s", e)
        return None


# -----------------------------------------------------------------------------
# post + outbox
# -----------------------------------------------------------------------------


def _hm(s: str) -> dt.time:
    h, m = s.split(":")
    return dt.time(int(h), int(m))


def in_quiet_hours(now: dt.datetime, cfg: dict | None = None) -> bool:
    cfg = cfg or config()
    t, a, b = now.astimezone(CT).time(), _hm(cfg["quiet_start"]), _hm(cfg["quiet_end"])
    return (t >= a or t < b) if a > b else (a <= t < b)


def _posts_last_day() -> int:
    n, cutoff = 0, time.time() - 86400
    try:
        lines = SEND_LOG.read_text().splitlines()[-500:]
    except OSError:
        return 0
    for ln in lines:
        try:
            r = json.loads(ln)
        except ValueError:
            continue
        if r.get("event") == "queued" and r.get("kind") not in QUIZ_KINDS \
                and dt.datetime.fromisoformat(r["ts"]).timestamp() > cutoff:
            n += 1
    return n


def _posts_last_week() -> int:
    """Proactive posts queued in the rolling 7 days (any kind): the offseason cap."""
    n, cutoff = 0, time.time() - 7 * 86400
    try:
        lines = SEND_LOG.read_text().splitlines()[-5000:]
    except OSError:
        return 0
    for ln in lines:
        try:
            r = json.loads(ln)
        except ValueError:
            continue
        if r.get("event") == "queued" and dt.datetime.fromisoformat(r["ts"]).timestamp() > cutoff:
            n += 1
    return n


def limits(kind: str, cfg: dict | None = None) -> tuple[int, int]:
    """(max characters over the whole post, max texts) for a post kind."""
    cfg = cfg or config()
    if kind in LONG_KINDS:
        return int(cfg["max_chars_long"]), LONG_MAX_TEXTS
    if kind in QUIZ_KINDS:
        return int(cfg["max_chars_long"]), 1
    return int(cfg["max_chars"]), 1


def fits(texts: list[str], max_chars: int, max_texts: int = 1) -> bool:
    return 0 < len(texts) <= max_texts and sum(len(t) for t in texts) <= max_chars


_ITEM = re.compile(r"(?<=[.!?;])(?<!\bvs\.)(?<!\bSt\.)\s+")  # "Nebraska vs. Iowa" / "Ohio St." are one item


def clip(texts: list[str], max_chars: int, max_texts: int = 1) -> list[str]:
    """The post as-is if it fits, else ONE text: the texts joined by line breaks, then whole lines /
    sentences / ';'-items kept in order while they fit (so put what matters first). A lead piece that's
    too long on its own is cut at a word with an ellipsis. Never longer than max_chars."""
    texts = [t.strip() for t in texts if t and t.strip()]
    if not texts or fits(texts, max_chars, max_texts):
        return texts
    pieces = []  # (separator before it, piece)
    for line in "\n".join(texts).splitlines():
        for i, it in enumerate(x.strip() for x in _ITEM.split(line.strip()) if x.strip()):
            pieces.append(("\n" if i == 0 else " ", it))
    out = ""
    for sep, it in pieces:
        cand = out + sep + it if out else it
        if len(cand) <= max_chars:
            out = cand
        elif not out:  # the lead piece alone is too long: cut it at a word
            out = it[:max_chars - 1].rsplit(" ", 1)[0].rstrip(",;:- ") + "\u2026"
            break
        else:
            break
    return [re.sub(r"[;,:]$", ".", out)]


_clip_texts = clip  # post() takes a `clip` keyword (holiday videos) that shadows clip() inside it


def post(kind: str, texts: list[str], key: str, expires_s: int = 6 * 3600, quiet: bool = False,
         dry_run: bool | None = None, now: dt.datetime | None = None, echo=print, manual: bool = False,
         clip: dict | None = None, verbatim: bool = False) -> str:
    """Queue one proactive post (one short text; LONG_KINDS up to 2) for the group, cut to its
    length limit if it's over. Returns what happened: paused | no-group | dup | quiet | capped | dry-run |
    queued. `clip`: a pre-rendered {"audio", "video" (base64), "voice_engine", "video_engine", "video_why"}
    used as is instead of voice.maybe_clip (holiday videos). `verbatim`: word for word (module doc)."""
    now = now or dt.datetime.now(CT)
    cfg = config()
    texts = [t if verbatim else t.strip() for t in texts if t and t.strip()]
    if not texts:
        log_event("skipped", kind=kind, key=key, why="empty")
        return "empty"
    lim, n_texts = limits(kind, cfg)
    full = texts
    if not verbatim and not fits(texts, lim, n_texts):  # the last line of defense: never the long one
        short = _clip_texts(texts, lim, n_texts)
        log_event("clipped", kind=kind, key=key, before=sum(len(t) for t in texts), texts_before=len(texts),
                  after=sum(len(t) for t in short))
        texts = short
    dry = cfg["dry_run"] if dry_run is None else dry_run
    base = {"kind": kind, "key": key, "texts": texts}
    if paused() and not dry:
        log_event("paused", **base)
        echo(f"[paused] {kind} {key}: " + " / ".join(texts))
        return "paused"
    if done(key):
        return "dup"
    if quiet and in_quiet_hours(now, cfg):
        log_event("skipped", why="quiet-hours", **base)
        mark(key, "quiet")
        return "quiet"
    if dry:
        log_event("dry-run", group=bool(cfg.get("group_guid")), **base)
        echo(f"[dry-run] {kind} {key}:\n" + "\n".join(f"  > {t}" for t in texts))
        mark(key, "dry-run")
        return "dry-run"
    if not cfg.get("group_guid"):
        log_event("skipped", why="no-group", **base)
        return "no-group"
    if not manual and offseason.active(now) and _posts_last_week() >= offseason.OFFSEASON_GROUP_PER_WEEK:
        log_event("skipped", why="offseason-weekly-cap", **base)
        mark(key, "capped")  # same as the daily cap: no backlog
        return "capped"
    room = int(cfg["daily_cap"]) - (0 if kind in PRIORITY_KINDS else 1)
    if kind not in VERBATIM_KINDS and _posts_last_day() >= room:
        log_event("skipped", why="daily-cap", **base)
        mark(key, "capped")  # skipped for good: no backlog posting it hours late
        return "capped"
    if not verbatim:
        texts = _coach_post(kind, key, texts, full, lim)
    base["texts"] = texts
    item = {"id": uuid.uuid4().hex[:12], "kind": kind, "key": key, "texts": texts,
            "created": now.timestamp(), "expires": now.timestamp() + expires_s, **({"verbatim": True} if verbatim else {})}
    vclip = dict(clip) if clip else None if verbatim else voice.maybe_clip(kind, texts, deadline=item["expires"])  # None unless
    # PICKY_VOICE=1 (rationed, voice.py); a pre-rendered clip (holiday video) skips it
    if vclip:
        engine, why = vclip.pop("video_engine", None), vclip.pop("video_why", "")
        tts, tts_why = vclip.pop("voice_engine", None), vclip.pop("voice_why", "")
        gag = vclip.pop("voice_gag", "")  # the one-shot cold open (voice.cold_open_splice), when one is armed
        bit = vclip.pop("auto_bit", "")  # Picky's own bit (auto_bits.py; details in its own "auto-bit" rows)
        item.update(vclip)  # "audio" (.m4a) always, "video" (talking-Picky .mp4) when it rendered in time
        log_event("voice-clip", id=item["id"], kind=kind, key=key, video=bool(vclip.get("video")), engine=engine,
                  why=why, tts=tts, tts_why=tts_why, **({"gag": gag} if gag else {}), **({"bit": bit} if bit else {}))
    _write_private(OUTBOX / f"{int(now.timestamp())}-{item['id']}.json", json.dumps(item))
    mark(key, "queued")
    log_event("queued", id=item["id"], **base)
    return "queued"


def _coach_post(kind: str, key: str, texts: list[str], full: list[str], lim: int) -> list[str]:
    """The texts to queue: the post, or the Opus coach's checked one-text fix (step 8 above). Fails open: the
    switch off / not coach mode = no review; any failure = the post as is. Never raises. VERBATIM_KINDS skip it."""
    if kind in VERBATIM_KINDS:
        return texts
    try:
        import picky_claude
        if not (picky_claude.live_on() and picky_claude.live_mode() == "coach"):
            return texts
        import asyncio
        import casino
        import picky_coach
        casino.pin_crown()  # the coach knows whose crown it is
    except Exception:  # noqa: BLE001
        return texts
    draft, src = "\n".join(texts), "\n".join(full)
    t0, review, why, sent, out = time.time(), None, "", "draft", texts
    try:
        facts, names = picky_coach.post_facts()
        if not facts:
            why = "no facts bundle"
        else:
            system, user = picky_coach.post_prompt(kind, draft, facts, max_chars=lim, full=src)
            raw = asyncio.run(picky_claude.live_reply([{"role": "system", "content": system},
                                                       {"role": "user", "content": user}], kind="coach-post",
                                                      schema=picky_coach.SCHEMA, timeout=picky_coach.TIMEOUT))
            review = picky_coach.parse(raw, draft)
            why = "" if review else ("review failed or timed out" if raw is None else "bad review JSON")
        if review and review["verdict"] == "fix":
            ans = review["answer"]
            bad = picky_coach.ungrounded(ans, facts, src)
            claims = [] if bad else picky_coach.pick_claims(ans, names, src)
            if bad:
                why = f"ungrounded numbers {bad[:5]}"
            elif claims:
                why = f"member pick claim {claims[:2]}"
            elif not fits([ans], lim, 1):
                why = f"over the {lim}-char cap"
            elif _new_side(ans, src):
                why = "takes a side before the picks lock"
            elif _off_topic(ans, src):
                why = "off topic: the fix isn't about the draft"
            elif _protected(draft, names) and not _wording_edit(ans, draft):
                why = "names a member or is short: wording edits only, the fix changed the message"
            else:
                sent, out = "answer", [ans]
    except Exception as e:  # noqa: BLE001 - the coach never blocks a post
        why = f"error {type(e).__name__}"
    secs = time.time() - t0
    picky_coach.record(review, q=f"[scheduled {kind} post {key}]", draft=draft, sent=sent, side="post", lane=kind,
                       why=why, secs=secs)
    log_event("coach", kind=kind, key=key, verdict=(review or {}).get("verdict") or "error",
              score=(review or {}).get("score"), sent=sent, why=why[:200], secs=round(secs, 1))
    return out


_TOPIC_STOP = set("this that with your have from they what just will been were then than them into over only still here "
                  "there about picky week first last more most when where which while their them every some".split())


def _topic_words(s: str) -> set[str]:
    ws = re.findall(r"[a-z][a-z'-]{3,}", (s or "").lower().replace("’", "'"))
    return {w[:-1] if len(w) > 4 and w.endswith("s") else w for w in ws if w not in _TOPIC_STOP}


def _off_topic(answer: str, src: str) -> bool:
    """A coach fix that isn't about the draft (12-10: Charlie's casino Lord announcement came back as an unrelated
    Pit chip count). On topic = at least 2 shared topic words, and the fix covers a quarter of the draft's
    or the draft a quarter of the fix's. A draft under 4 topic words isn't judged here
    (it's short, so _protected/_wording_edit decide)."""
    a, d = _topic_words(answer), _topic_words(src)
    if len(d) < 4 or not a:
        return False
    shared = len(a & d)
    return shared < 2 or (shared / len(d) < 0.25 and shared / len(a) < 0.25)


SHORT_DRAFT = 100  # chars: a one-liner (often a direct reply) the coach may reword, never replace


def _protected(draft: str, names) -> bool:
    """A post the coach may only reword (12-10: "Ackbar, no, that was just a regular season tiebreaker." went out as
    an unrelated group correction): it's short, or it names a member (a direct reply / a claim about someone)."""
    if len((draft or "").strip()) < SHORT_DRAFT:
        return True
    low = (draft or "").lower()
    return any(re.search(r"(?<![a-z])" + re.escape(n.lower()) + r"(?![a-z])", low) for n in (names or []) if n)


def _wording_edit(answer: str, draft: str) -> bool:
    """Same message, new words: keeps at least 70% of the draft's topic words and adds few of its own."""
    a, d = _topic_words(answer), _topic_words(draft)
    if not d:
        return len(answer or "") <= 1.5 * len(draft or "") + 40
    return len(a & d) / len(d) >= 0.7 and len(a - d) <= max(3, len(d) // 2)


def _new_side(answer: str, src: str) -> bool:
    """Does the coach's rewrite take a side in an open pool game the post didn't, before the picks lock
    (HIDDEN SIDES)? Unknown = yes (fail closed: the post goes out as is)."""
    import picky_reveal
    if not picky_reveal.LEAN_TALK.search(answer) or picky_reveal.LEAN_TALK.search(src):
        return False
    st = picky_reveal.group_status()
    return not st["revealed"] and picky_reveal.says_lean(answer, st["pool_teams"])


def post_dm(team: str, handle: str, texts: list[str], key: str, expires_s: int = 3600,
            dry_run: bool | None = None, now: dt.datetime | None = None, echo=print,
            allow_unmapped: bool = False, video: str | None = None) -> str:
    """Queue a 1-on-1 text (straggler nudges) to one mapped league member. Same switches as
    post() (pause, once-only key, dry run) minus the group cap; logged as dm-* events so
    DMs never count toward the group's daily cap or its recent-posts list. Only handles in
    the private member map (allow_unmapped is for straggler_nudges' self-test to Picky's
    own Apple ID). `video`: a base64 .mp4 sent after the texts (Picky's bit previews to Charlie, auto_bits.py; a
    watcher that can't attach it still sends the texts). Returns paused | dup | dry-run | queued | unmapped | empty.
    NO OPUS COACH HERE, ON PURPOSE: only post() runs _coach_post (step 8 of the gate). Picky's casino promo DMs
    (casino_promos.py, Charlie 2026-12-12: "I don't want to burn credits") go through this function so they never cost
    a Claude call; test_casino_promos.py fails if this ever starts calling the coach."""
    now = now or dt.datetime.now(CT)
    cfg = config()
    texts = [t.strip() for t in texts if t and t.strip()]
    h = norm_handle(handle)
    base = {"kind": "dm", "key": key, "team": team, "to": "..." + h[-4:], "texts": texts}
    if not texts or not h:
        return "empty"
    if not allow_unmapped and member_handles().get(h) != team:
        log_event("dm-skipped", why="unmapped", **base)
        return "unmapped"
    dry = cfg["dry_run"] if dry_run is None else dry_run
    if paused() and not dry:
        log_event("dm-paused", **base)
        return "paused"
    if done(key):
        return "dup"
    if dry:
        log_event("dm-dry-run", **base)
        echo(f"[dry-run] dm {team} {key}:\n" + "\n".join(f"  > {t}" for t in texts))
        mark(key, "dry-run")
        return "dry-run"
    item = {"id": uuid.uuid4().hex[:12], "kind": "dm", "key": key, "texts": texts, "to": h, "team": team,
            "created": now.timestamp(), "expires": now.timestamp() + expires_s, **({"video": video} if video else {})}
    _write_private(OUTBOX / f"{int(now.timestamp())}-{item['id']}.json", json.dumps(item))
    mark(key, "queued")
    log_event("dm-queued", id=item["id"], **base)
    return "queued"


def post_picture(chat_guid: str, text: str, image_b64: str | None, expires_s: int = 1800,
                 now: dt.datetime | None = None, fallback: str | None = None, verbatim: bool = False) -> str:
    """A finished picture (or a short 'the brush slipped' line) back to the chat that asked: the group or a
    DM (review R2: pictures are async). Not a proactive post: no once-only key, no daily cap, no quiet hours;
    the kill switch still holds it. Only a watcher that says img_ok gets it. Returns queued | paused | empty.
    `fallback`: text queued to the same chat if the picture fails to send or expires unsent (the text bracket).
    `verbatim`: the text goes word for word (module doc)."""
    now = now or dt.datetime.now(CT)
    texts = [text if verbatim else text.strip()] if text and text.strip() else []
    if not chat_guid or not (texts or image_b64):
        return "empty"
    if paused():
        log_event("picture-paused", chat="..." + chat_guid[-6:])
        return "paused"
    item = {"id": uuid.uuid4().hex[:12], "kind": "picture", "key": f"picture:{uuid.uuid4().hex[:8]}",
            "texts": texts, "chat": chat_guid, "image": image_b64, "reply": True,
            "created": now.timestamp(), "expires": now.timestamp() + expires_s, **({"verbatim": True} if verbatim else {})}
    if image_b64 and fallback and fallback.strip():
        item["fallback"] = fallback.strip()
    _write_private(OUTBOX / f"{int(now.timestamp())}-{item['id']}.json", json.dumps(item))
    log_event("picture-queued", id=item["id"], chat="..." + chat_guid[-6:], image=bool(image_b64))
    return "queued"


def _picture_fallback(item: dict, why: str) -> None:
    """A picture that failed or expired unsent: its fallback text goes to the same chat instead (text only,
    no further fallback)."""
    if item.get("fallback") and item.get("chat"):
        st = post_picture(item["chat"], item["fallback"], None)
        log_event("picture-fallback", id=item.get("id"), why=why[:100], result=st)


def next_item(now: float | None = None, dm_ok: bool = False, img_ok: bool = False,
              audio_ok: bool = False, video_ok: bool = False) -> dict | None:
    """For the sidecar: the oldest live item, or None when paused, dry run or
    no group. Expired items are dropped (a reminder after lock is worse than
    none). DM items ({"to": handle}) only go to a watcher that says it can send
    them (dm_ok); an older watcher would only ever send to a group. Picture
    replies ({"reply": true, "chat", "image"}) only go to a watcher that says img_ok."""
    cfg = config()
    if paused() or cfg["dry_run"] or not cfg.get("group_guid") or not OUTBOX.exists():
        return None
    now = now or time.time()
    for p in sorted(OUTBOX.glob("*.json")):
        item = _read_json(p, None)
        if not item:
            p.unlink(missing_ok=True)
            continue
        if item.get("expires", 0) < now:
            log_event("expired", id=item.get("id"), kind=item.get("kind"), key=item.get("key"),
                      tried=bool(item.get("claimed_at")))  # handed to the watcher, which never said how it went
            p.unlink(missing_ok=True)
            _picture_fallback(item, "expired")
            continue
        if item.get("to") and not dm_ok:
            continue
        if item.get("reply") and not img_ok:
            continue
        if item.get("claimed_at") and now - item["claimed_at"] < 600:
            continue  # the watcher has it; give it 10 min to ack
        item["claimed_at"] = now
        _write_private(p, json.dumps(item))
        out = {"id": item["id"], "texts": item["texts"], "kind": item["kind"], "expires": item["expires"],
               **({"verbatim": True} if item.get("verbatim") else {})}
        if item.get("to"):
            out["to"] = item["to"]
            if audio_ok and video_ok and item.get("video"):  # a bit preview's .mp4 (auto_bits.py), after the texts
                out["video"] = item["video"]
            return out
        if item.get("reply"):
            return out | {"chat": item["chat"], "image": item.get("image"), "reply": True}
        out["chat"] = cfg["group_guid"]
        if audio_ok and item.get("audio"):  # a voice note after the texts; an older watcher gets the texts only
            out["audio"] = item["audio"]
        if audio_ok and video_ok and item.get("video"):  # the talking-Picky .mp4 goes instead, the .m4a if it fails
            out["video"] = item["video"]
        return out
    return None


def ack(item_id: str, sent: int, ok: bool, error: str = "") -> bool:
    for p in OUTBOX.glob(f"*-{re.sub(r'[^0-9a-f]', '', item_id)}.json"):
        item = _read_json(p, {})
        p.unlink(missing_ok=True)
        log_event(("dm-" if item.get("to") else "") + ("delivered" if ok else "delivery-failed"), id=item_id,
                  kind=item.get("kind"),
                  key=item.get("key"), sent=sent, of=len(item.get("texts") or []), error=error[:200])
        if not ok:
            _picture_fallback(item, error or "delivery failed")
        return True
    return False
