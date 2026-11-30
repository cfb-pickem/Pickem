#!/usr/bin/env python3
"""Picky's weekly ballot for the rankings group (a separate iMessage group, NOT the pick'em league).

Each run (LaunchAgent com.pickem.rankings-group, every 10 min; the sheet is read every 20 min Sun-Tue,
30 min otherwise, or at once when the group gets a "rankings are up" / sheet-link text):
  1. read the input tab, find the newest "Week N" block
  2. if Picky's column there is empty (and the week isn't done in state): add "Picky" to row 3 if missing,
     write ranks 1-25 from rank_ballot.py, re-read and compare
  3. only after that verifies: queue exactly the configured post text ("my picks are up") to the group on
     Picky's own send path (group_outbox's picture-reply item: a chat-addressed outbox item the watcher in
     the picky user sends), once per week; then wait for the watcher's delivered ack
Failures text Charlie one line (picky-marathon/wit_eval.py notify), once per problem per 3 days.
Picky says nothing else in that group: the sidecar only answers the league group (group_outbox config).

Private config + state + logs: /Users/Agent/cfb-pickem-private/rankings-group/ (config.json, state.json,
runs.log). Off switch: touch that dir's PAUSE (or "enabled": false in config.json).
Writes as Picky (pickempicky@gmail.com): token from picky_google_auth.py, kept outside git.

  rankings_group.py run [--force] [--dry-run]   # one poll (the LaunchAgent)
  rankings_group.py post <week>                 # queue the post for a week already filled+verified
  rankings_group.py mark <week> <tab> <col>     # record a week filled+verified by hand (the coordinator)
  rankings_group.py status
"""

from __future__ import annotations

import datetime as dt
import json
import os
import re
import sqlite3
import subprocess
import sys
import time
import urllib.error
import urllib.parse
import urllib.request
import uuid
import zoneinfo
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
import rank_ballot  # noqa: E402

PRIV = Path(os.environ.get("RANKINGS_GROUP_DIR", "/Users/Agent/cfb-pickem-private/rankings-group"))
CONFIG, STATE, LOG, PAUSE = PRIV / "config.json", PRIV / "state.json", PRIV / "runs.log", PRIV / "PAUSE"
LIVE_SERVER = Path("/Users/Agent/picky-live/server")
PICKY_CHAT_DB = Path("/Users/picky/Library/Messages/chat.db")
NOTIFY = ["/usr/bin/python3", "-I", "/Users/Agent/picky-marathon/wit_eval.py", "notify"]
CT = zoneinfo.ZoneInfo("America/Chicago")
RANK_ROWS = (4, 28)          # ranks 1-25 live in rows 4..28, names in row 3, "Week N" in row 1
READ_RANGE = "A1:ZZ28"
TRIGGER = re.compile(r"\b(rankings?|ballots?|polls?)\b.{0,20}\b(up|posted|live|ready|out)\b|docs\.google\.com/spreadsheets", re.I)
RENOTIFY_S = 3 * 86400
DELIVERY_WAIT_S = 240

DEFAULTS = {"enabled": True, "sheet_id": None, "tab": "2027", "chat_guid": None, "post_text": "my picks are up",
            "token_file": "/Users/Agent/.config/google/pickempicky_sheets_token.json", "header": "Picky"}


# ---------------------------------------------------------------- files

def config() -> dict:
    return DEFAULTS | json.loads(CONFIG.read_text())


def load_state() -> dict:
    try:
        return json.loads(STATE.read_text())
    except (OSError, ValueError):
        return {"weeks": {}}


def save_state(st: dict) -> None:
    tmp = STATE.with_suffix(".tmp")
    tmp.write_text(json.dumps(st, indent=2) + "\n")
    os.replace(tmp, STATE)


def log(msg: str) -> None:
    PRIV.mkdir(parents=True, exist_ok=True)
    with LOG.open("a") as f:
        f.write(f"{dt.datetime.now(CT).isoformat(timespec='seconds')} {msg}\n")


def notify(st: dict, sig: str, text: str) -> None:
    """One plain line to Charlie, at most once per problem per RENOTIFY_S."""
    last = (st.setdefault("notified", {})).get(sig, 0)
    if time.time() - last < RENOTIFY_S:
        return
    r = subprocess.run(NOTIFY + [text], capture_output=True, text=True, timeout=60)
    ok = r.returncode == 0
    log(f"notify sig={sig} ok={ok}")
    if ok:
        st["notified"][sig] = time.time()


# ---------------------------------------------------------------- Google Sheets (stdlib)

class SheetError(Exception):
    pass


_TOKEN: dict = {}


def access_token(cfg: dict) -> str:
    if _TOKEN.get("exp", 0) > time.time() + 60:
        return _TOKEN["at"]
    t = json.loads(Path(cfg["token_file"]).read_text())
    data = urllib.parse.urlencode({"client_id": t["client_id"], "client_secret": t["client_secret"],
                                   "refresh_token": t["refresh_token"], "grant_type": "refresh_token"}).encode()
    try:
        r = json.load(urllib.request.urlopen(t.get("token_uri") or "https://oauth2.googleapis.com/token", data, timeout=30))
    except urllib.error.HTTPError as e:
        raise SheetError(f"auth {e.code}") from None
    _TOKEN.update(at=r["access_token"], exp=time.time() + int(r.get("expires_in", 3000)))
    return _TOKEN["at"]


def _api(cfg: dict, method: str, path: str, body: dict | None = None) -> dict:
    url = f"https://sheets.googleapis.com/v4/spreadsheets/{cfg['sheet_id']}/values/{path}"
    req = urllib.request.Request(url, method=method, data=json.dumps(body).encode() if body else None,
                                 headers={"Authorization": "Bearer " + access_token(cfg),
                                          "Content-Type": "application/json"})
    try:
        return json.load(urllib.request.urlopen(req, timeout=30))
    except urllib.error.HTTPError as e:
        raise SheetError(f"sheets {e.code}") from None
    except (urllib.error.URLError, TimeoutError) as e:
        raise SheetError(f"network {type(e).__name__}") from None


def a1(tab: str, rng: str) -> str:
    return urllib.parse.quote(f"'{tab}'!{rng}", safe="")


def read(cfg: dict, rng: str = READ_RANGE) -> list[list[str]]:
    return _api(cfg, "GET", a1(cfg["tab"], rng)).get("values") or []


def write(cfg: dict, rng: str, values: list[list[str]]) -> None:
    _api(cfg, "PUT", a1(cfg["tab"], rng) + "?valueInputOption=RAW", {"values": values})


# ---------------------------------------------------------------- layout

def col_letter(i: int) -> str:
    s = ""
    i += 1
    while i:
        i, r = divmod(i - 1, 26)
        s = chr(65 + r) + s
    return s


def cell(values: list[list[str]], r: int, c: int) -> str:
    """r is the 1-based sheet row, c the 0-based column."""
    row = values[r - 1] if len(values) >= r else []
    return str(row[c]).strip() if len(row) > c and row[c] is not None else ""


def blocks(values: list[list[str]]) -> list[dict]:
    """[{week, col (the 'Week N' column = first name column)}] left to right."""
    out = []
    for c, v in enumerate(values[0] if values else []):
        m = re.fullmatch(r"\s*week\s+(\d+)\s*", str(v or ""), re.I)
        if m:
            out.append({"week": int(m.group(1)), "col": c})
    return out


def picky_col(values: list[list[str]], blk: dict, nxt: dict | None, header: str) -> tuple[int | None, str]:
    """(column, why) for Picky's ballot in a block: his header if there, else the first free column after the
    humans that isn't the next block's rank column. None = the layout doesn't leave room (never insert)."""
    c0 = blk["col"]
    limit = (nxt["col"] - 1) if nxt else c0 + 6       # the next block's "1." column, or one past a 6-wide block
    for c in range(c0, min(limit, c0 + 7)):
        if cell(values, 3, c).lower() == header.lower():
            return c, "header"
    humans = [c for c in range(c0, min(limit, c0 + 7)) if cell(values, 3, c)]
    if not humans:
        return None, "no names in row 3"
    c = max(humans) + 1
    if c >= limit or nxt is None and c > c0 + 5:
        return None, "no free column before the next block"
    if re.fullmatch(r"\d+\.?", cell(values, RANK_ROWS[0], c)):
        return None, "next column holds rank labels"
    if any(cell(values, r, c) for r in range(RANK_ROWS[0], RANK_ROWS[1] + 1)):
        return None, "free column has values but no Picky header"
    return c, "new"


def target(values: list[list[str]], header: str) -> dict | None:
    """The newest week block, with Picky's column and whether his ballot is empty."""
    bl = blocks(values)
    if not bl:
        return None
    newest = max(bl, key=lambda b: (b["week"], b["col"]))
    i = bl.index(newest)
    col, why = picky_col(values, newest, bl[i + 1] if i + 1 < len(bl) else None, header)
    filled = col is not None and any(cell(values, r, col) for r in range(RANK_ROWS[0], RANK_ROWS[1] + 1))
    return {"week": newest["week"], "col": col, "why": why, "filled": filled,
            "has_header": col is not None and cell(values, 3, col).lower() == header.lower()}


# ---------------------------------------------------------------- posting (Picky's outbox -> his watcher)

def _outbox():
    sys.path.insert(0, str(LIVE_SERVER))
    import group_outbox  # noqa: PLC0415  (stdlib only; the live copy the watcher's sidecar reads)
    return group_outbox


def queue_post(cfg: dict, week: int) -> tuple[str, str | None]:
    """Queue the post as a chat-addressed outbox item. Returns (status, item id)."""
    go = _outbox()
    if go.paused():
        return "paused", None
    gcfg = go.config()
    if gcfg.get("dry_run") or not gcfg.get("group_guid"):
        return "outbox-off", None  # next_item hands nothing out in dry run / before the league group is known
    now = time.time()
    item = {"id": uuid.uuid4().hex[:12], "kind": "rankings", "key": f"rankings:{cfg['tab']}:{week}",
            "texts": [cfg["post_text"]], "chat": cfg["chat_guid"], "image": None, "reply": True,
            "created": now, "expires": now + 6 * 3600}
    go._write_private(go.OUTBOX / f"{int(now)}-{item['id']}.json", json.dumps(item))
    go.log_event("rankings-queued", id=item["id"], week=week, chat="..." + cfg["chat_guid"][-6:])
    return "queued", item["id"]


def delivery(item_id: str) -> str | None:
    """delivered | delivery-failed | expired | None (no ack yet)."""
    try:
        lines = _outbox().SEND_LOG.read_text().splitlines()[-400:]
    except OSError:
        return None
    for ln in reversed(lines):
        try:
            r = json.loads(ln)
        except ValueError:
            continue
        if r.get("id") == item_id and r.get("event") in ("delivered", "delivery-failed", "expired"):
            return r["event"]
    return None


def post_week(cfg: dict, st: dict, week: int, wait: int = DELIVERY_WAIT_S) -> str:
    w = st["weeks"].setdefault(str(week), {})
    if not w.get("verified"):
        log(f"post week {week} refused: sheet write not verified")
        return "not-verified"
    if w.get("post_id"):
        return w.get("post") or "queued"
    status, pid = queue_post(cfg, week)
    w.update(post=status, post_id=pid, post_queued=time.time() if pid else None)
    save_state(st)
    log(f"post week {week}: {status} id={pid}")
    if not pid:
        notify(st, f"post-{status}", f"Picky filled his week {week} rankings but couldn't post in the rankings "
               f"group: Picky's outbox is {status}.")
        return status
    return check_delivery(st, week, wait)


def check_delivery(st: dict, week: int, wait: int = 0) -> str:
    w = st["weeks"][str(week)]
    end = time.time() + wait
    while True:
        ev = delivery(w["post_id"])
        if ev or time.time() >= end:
            break
        time.sleep(10)
    if ev:
        w["post"] = ev
        save_state(st)
        log(f"post week {week}: {ev}")
        if ev != "delivered":
            notify(st, f"post-{ev}-{week}", f"Picky's week {week} rankings are in the sheet but his "
                   f"\"my picks are up\" text {ev.replace('-', ' ')} in the rankings group.")
    elif time.time() - (w.get("post_queued") or 0) > 3600:
        notify(st, f"post-noack-{week}", f"Picky's week {week} rankings are in the sheet but his watcher "
               "hasn't sent the \"my picks are up\" text after an hour.")
    return w.get("post") or "queued"


# ---------------------------------------------------------------- the run

def group_trigger(cfg: dict, st: dict) -> bool:
    """True if the rankings group got a new "rankings are up"-style text or a sheet link since last time.
    Only the regex result is kept: no text from that group is stored or sent anywhere."""
    try:
        db = sqlite3.connect(f"file:{PICKY_CHAT_DB}?mode=ro", uri=True, timeout=5)
        if "last_rowid" not in st:  # first run: start from now, never from history
            st["last_rowid"] = db.execute("SELECT COALESCE(MAX(ROWID), 0) FROM message").fetchone()[0]
            db.close()
            return False
        rows = db.execute("SELECT m.ROWID, m.text FROM message m JOIN chat_message_join j ON j.message_id = m.ROWID "
                          "JOIN chat c ON c.ROWID = j.chat_id WHERE c.guid = ? AND m.ROWID > ? AND m.is_from_me = 0 "
                          "ORDER BY m.ROWID", (cfg["chat_guid"], int(st.get("last_rowid") or 0))).fetchall()
        db.close()
    except sqlite3.Error:
        return False
    if not rows:
        return False
    st["last_rowid"] = rows[-1][0]
    return any(TRIGGER.search(t or "") for _, t in rows)


def due(st: dict, now: dt.datetime) -> bool:
    every = 20 * 60 if now.weekday() in (6, 0, 1) else 30 * 60   # Sun, Mon, Tue
    return now.timestamp() - float(st.get("last_poll") or 0) >= every


def run(force: bool = False, dry: bool = False) -> int:
    cfg, st = config(), load_state()
    if PAUSE.exists() or not cfg.get("enabled"):
        return 0
    for wk, w in st["weeks"].items():   # a post still waiting on the watcher's ack
        if w.get("post") == "queued" and w.get("post_id"):
            check_delivery(st, int(wk))
    now = dt.datetime.now(CT)
    trig = group_trigger(cfg, st)
    if not (force or trig or due(st, now)):
        save_state(st)
        return 0
    st["last_poll"] = now.timestamp()
    try:
        values = read(cfg)
    except (SheetError, OSError, KeyError, ValueError) as e:
        save_state(st)
        log(f"poll failed: {e}")
        no_access = "403" in str(e) or str(e).startswith("auth")
        notify(st, f"read-{e}", "Picky can't open the CFB Rankings sheet for his weekly ballot "
               f"({e}). Share it (Editor) with pickempicky@gmail.com so he can fill it himself."
               if no_access else f"Picky's rankings poller can't read the sheet ({e}).")
        save_state(st)
        return 1
    t = target(values, cfg["header"])
    if not t:
        log("poll: no 'Week N' block found")
        notify(st, "layout-noweek", "Picky's rankings poller can't find a 'Week N' block in the sheet's "
               f"{cfg['tab']} tab; the layout may have changed.")
        save_state(st)
        return 1
    w = st["weeks"].get(str(t["week"])) or {}
    log(f"poll{' (group trigger)' if trig else ''}: newest week {t['week']} col={t['col'] is not None and col_letter(t['col'])} "
        f"{t['why']} filled={t['filled']} done={bool(w.get('verified'))}")
    if w.get("verified") or t["filled"]:
        save_state(st)
        return 0
    if t["col"] is None:
        notify(st, f"layout-{t['week']}", f"Picky's week {t['week']} ballot has nowhere to go in the rankings sheet "
               f"({t['why']}); he didn't write anything.")
        save_state(st)
        return 1
    top, blog = rank_ballot.ballot(sheet_values=values)
    names = [r["sheet"] for r in top]
    if len(names) != 25 or len(set(names)) != 25:
        log(f"ballot invalid: {len(names)} names, {len(set(names))} distinct")
        notify(st, "ballot-invalid", "Picky's ranking code didn't produce 25 distinct teams; nothing written.")
        save_state(st)
        return 1
    col = col_letter(t["col"])
    log(f"week {t['week']} ballot -> {col}{RANK_ROWS[0]}:{col}{RANK_ROWS[1]}\n  " + "\n  ".join(blog))
    if dry:
        print("\n".join(blog))
        save_state(st)
        return 0
    try:
        if not t["has_header"]:
            write(cfg, f"{col}3", [[cfg["header"]]])
        write(cfg, f"{col}{RANK_ROWS[0]}:{col}{RANK_ROWS[1]}", [[n] for n in names])
        back = read(cfg, f"{col}3:{col}{RANK_ROWS[1]}")
    except SheetError as e:
        log(f"write failed: {e}")
        notify(st, f"write-{e}", f"Picky couldn't write his week {t['week']} rankings to the sheet ({e}).")
        save_state(st)
        return 1
    got = [str((r or [""])[0]).strip() for r in back] + [""] * 26
    ok = got[0].lower() == cfg["header"].lower() and got[1:26] == names
    st["weeks"][str(t["week"])] = {"tab": cfg["tab"], "col": col, "filled": now.isoformat(timespec="seconds"),
                                   "verified": ok, "ballot": names}
    save_state(st)
    log(f"week {t['week']} write verified={ok}")
    if not ok:
        notify(st, f"verify-{t['week']}", f"Picky wrote his week {t['week']} rankings but the read-back didn't "
               "match, so he didn't post. Check his column in the sheet.")
        return 1
    post_week(cfg, st, t["week"])
    save_state(st)
    return 0


def main(argv: list[str]) -> int:
    cmd = argv[0] if argv else "run"
    if cmd == "run":
        return run(force="--force" in argv, dry="--dry-run" in argv)
    cfg, st = config(), load_state()
    if cmd == "mark":
        week, tab, col = int(argv[1]), argv[2], argv[3]
        ballot = json.loads((PRIV / f"ballot-week{week}.json").read_text())["paste_column"]
        st["weeks"][str(week)] = {"tab": tab, "col": col, "filled": dt.datetime.now(CT).isoformat(timespec="seconds"),
                                  "verified": True, "ballot": ballot, "by": "coordinator (Sheets connector)"}
        save_state(st)
        log(f"week {week} marked filled+verified by hand ({tab}!{col})")
        return 0
    if cmd == "post":
        print(post_week(cfg, st, int(argv[1])))
        return 0
    if cmd == "status":
        print(json.dumps({k: v for k, v in st.items() if k != "notified"}, indent=2))
        return 0
    print(__doc__)
    return 2


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
