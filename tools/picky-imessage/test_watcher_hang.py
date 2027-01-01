"""Watcher: Messages hangs on a send (2026-12-30 to 01-01). A fake Messages + a real sqlite chat.db + a fake clock; no
AppleScript, no process is touched, nothing is sent.
Run:  /usr/bin/python3 -I tools/picky-imessage/test_watcher_hang.py
"""
import os
import sqlite3
import subprocess
import sys
import tempfile
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import watcher as w  # noqa: E402

GROUP = "any;+;league"
DM = "any;-;+15550001111"
TEXT = "Picky's Bowl Trivia, Cotton Bowl edition: who ate the soup?"


class Messages:
    """What each osascript send meets, in turn (the last one repeats): ok | hang (never goes) | slow (goes, no answer) |
    pending (a row that never leaves) | no (rc 1). `deaf`: it doesn't answer a plain question until restarted."""

    def __init__(self, *script, deaf=False, restart_helps=True):
        self.script, self.deaf, self.restart_helps = list(script), deaf, restart_helps
        self.tmp = Path(tempfile.mkdtemp())
        self.clock, self.tries, self.events = 1_800_000_000.0, [], []
        w.STATE_DIR, w.STATE_FILE, w.OUT_DIR = self.tmp, self.tmp / "state.json", self.tmp / "out"
        w.LATENCY_FILE, w.CHAT_DB, w.HOME = self.tmp / "lat.jsonl", self.tmp / "chat.db", Path("/Users/picky")
        db = sqlite3.connect(w.CHAT_DB)
        db.executescript("""
            CREATE TABLE chat (guid TEXT, style INT); CREATE TABLE chat_message_join (chat_id INT, message_id INT);
            CREATE TABLE message (text TEXT, attributedBody BLOB, is_from_me INT, is_sent INT, error INT);
            CREATE TABLE attachment (transfer_name TEXT);
            CREATE TABLE message_attachment_join (message_id INT, attachment_id INT);""")
        db.executemany("INSERT INTO chat VALUES (?,?)", [(GROUP, w.GROUP_STYLE), (DM, 45)])
        db.commit()
        self.db = db
        self.row(GROUP, TEXT)  # the same words sent long ago never count as this send
        w.subprocess = self
        w.time = self

    # time
    def time(self):
        return self.clock

    def sleep(self, s):
        self.clock += s

    def __getattr__(self, k):  # strftime, localtime
        import time
        return getattr(time, k)

    # subprocess
    TimeoutExpired = subprocess.TimeoutExpired

    def row(self, guid, what, sent=1):
        chat = self.db.execute("SELECT ROWID FROM chat WHERE substr(guid, 5) = ?", (guid.split(";", 1)[1],)).fetchone()[0]
        mid = self.db.execute("INSERT INTO message VALUES (?,NULL,1,?,0)",
                              (None if what.startswith("/") else what, sent)).lastrowid
        self.db.execute("INSERT INTO chat_message_join VALUES (?,?)", (chat, mid))
        if what.startswith("/"):
            a = self.db.execute("INSERT INTO attachment VALUES (?)", (Path(what).name,)).lastrowid
            self.db.execute("INSERT INTO message_attachment_join VALUES (?,?)", (mid, a))
        self.db.commit()

    def run(self, args, timeout=None, **kw):
        def done(rc=0, err=""):
            return subprocess.CompletedProcess(args, rc, "", err)

        def hang():
            self.clock += timeout
            raise subprocess.TimeoutExpired(args, timeout)
        if args[0].endswith("pkill"):
            self.events.append("kill " + args[-1])
            return done()
        if args[0].endswith("pgrep"):
            return done(1)
        if args[0].endswith("open"):
            self.events.append("open")
            self.deaf = self.deaf and not self.restart_helps
            return done()
        if "count chats" in args[2]:
            return hang() if self.deaf else done()
        what, to = args[-2:]
        how = self.script.pop(0) if len(self.script) > 1 else self.script[0]
        self.tries.append((to, what))
        if how == "no":
            return done(1, "nope")
        if how == "1712":
            return done(1, "Messages got an error: AppleEvent timed out. (-1712)")
        if how != "hang":
            self.row(to, what, 0 if how == "pending" else 1)
        return done() if how == "ok" else hang()

    def went(self, what=TEXT):
        return self.db.execute("SELECT count(*) FROM message WHERE text = ? AND ROWID > 1", (what,)).fetchone()[0]

    def restarts(self):
        return self.events.count("open")


def drain(m, item, acks, polls=None):
    def post(url, payload, secret, timeout=10):
        if url.endswith("/ack"):
            acks.append(payload)
            return {}
        if polls is not None:
            polls.append(payload)
        return {"item": item}
    w._post = post
    w.drain_outbox(m.db, "s", w.RateLimit(gap=0), None)


def post_item(iid="a1", **kw):
    return {"id": iid, "kind": "trivia_q", "texts": [TEXT], "chat": GROUP} | kw


def test_timed_out_but_delivered():
    m, acks = Messages("slow"), []
    drain(m, post_item(), acks)
    assert acks == [{"id": "a1", "sent": 1, "ok": True, "error": ""}], acks
    assert len(m.tries) == 1 and m.went() == 1 and m.restarts() == 0
    assert w.load_health()["timeouts"] == 0


def test_timed_out_and_not_delivered_is_reported_not_resent():
    m, acks = Messages("hang"), []
    drain(m, post_item(), acks)  # Messages answers other questions: one timeout, no restart
    assert len(acks) == 1 and acks[0]["ok"] is False and "timed out" in acks[0]["error"], acks
    assert len(m.tries) == 1 and m.went() == 0 and m.restarts() == 0


def test_the_real_outage_heals_itself():
    m, acks = Messages("hang", "ok", deaf=True), []
    drain(m, post_item(expires=m.clock + 600), acks)
    assert m.events == ["kill Messages", "kill imagent", "kill identityservicesd", "open"], m.events
    assert acks == [{"id": "a1", "sent": 1, "ok": True, "error": ""}], acks
    assert m.went() == 1 and len(m.tries) == 2
    assert m.clock - 1_800_000_000 < 300, "the sidecar calls a watcher dead after 300 s without a poll"


def test_second_timeout_in_a_row_restarts():
    m, acks = Messages("hang", "hang", "ok"), []
    drain(m, post_item("a1"), acks)
    drain(m, post_item("a2"), acks)
    assert m.restarts() == 1 and [a["ok"] for a in acks] == [False, True] and m.went() == 1


def test_repeated_timeouts_restarts_are_limited():
    m, acks, polls = Messages("hang", deaf=True, restart_helps=False), [], []
    for i in range(30):  # a post every 20 min for 10 h
        drain(m, post_item(f"b{i}"), acks, polls)
        m.clock += 1200
    assert m.restarts() == w.RESTARTS_PER_DAY, m.restarts()
    assert len(acks) == 30 and not any(a["ok"] for a in acks) and m.went() == 0
    assert polls[-1]["send_health"]["timeouts"] >= 2 and polls[-1]["send_health"]["last_ok"] == 0


def test_restarted_but_sends_still_hang_says_so():
    m, acks = Messages("hang", deaf=True), []
    drain(m, post_item(), acks)
    assert m.restarts() == 1 and len(m.tries) == 2 and acks[0]["ok"] is False
    assert w.load_health()["timeouts"] >= 2


def test_never_late():
    m, acks = Messages("hang", "ok", deaf=True), []
    drain(m, post_item(expires=m.clock + 60), acks)  # it expires while Messages restarts
    assert len(m.tries) == 1 and m.went() == 0 and acks[0]["ok"] is False and "expired" in acks[0]["error"], acks
    m, acks = Messages("ok"), []
    drain(m, post_item(expires=m.clock - 1), acks)
    assert m.tries == [] and acks[0]["ok"] is False


def test_lost_ack_never_sends_twice():
    m, acks = Messages("ok"), []
    drain(m, post_item(), acks)
    m.clock += 700
    drain(m, post_item(), acks)  # handed out again after 10 min
    assert len(m.tries) == 1 and m.went() == 1 and acks[0] == acks[1]


def test_watcher_died_mid_send_never_sends_twice():
    m, acks = Messages("ok"), []
    w.save_health(outbox={"a1": {"ts": m.clock - 650, "sent": 0, "ok": False, "error": "watcher stopped"}})
    drain(m, post_item(), acks)
    assert m.tries == [] and acks[0]["ok"] is False


def test_a_row_still_waiting_is_never_resent():
    m, acks = Messages("pending", deaf=True), []
    drain(m, post_item(), acks)
    assert len(m.tries) == 1 and m.went() == 1 and acks[0]["ok"] is False


def test_unreadable_chat_db_is_never_resent():
    m, acks = Messages("hang", deaf=True), []
    w.newest_rowid, real = (lambda: None), w.newest_rowid
    try:
        drain(m, post_item(), acks)
    finally:
        w.newest_rowid = real
    assert len(m.tries) == 1 and acks[0]["ok"] is False and "unknown" in acks[0]["error"]


def test_applescripts_own_timeout_counts():
    m, acks = Messages("1712"), []
    drain(m, post_item(), acks)
    assert len(m.tries) == 1 and "timed out" in acks[0]["error"], "no second try through the iMessage; guid"


def test_plain_refusal_still_tries_the_other_guid():
    m = Messages("no", "ok")
    assert w.send(GROUP, TEXT) and [to for to, _ in m.tries] == [GROUP, "iMessage;+;league"]


def test_dm_hang_never_falls_through_to_the_second_way():
    m, acks = Messages("hang"), []
    drain(m, {"id": "d1", "kind": "dm", "texts": ["Your picks?"], "to": "+15550001111"}, acks)
    assert len(m.tries) == 1 and acks[0]["ok"] is False


def test_picture_timed_out_but_delivered():
    m, acks = Messages("slow"), []
    drain(m, {"id": "c0ffee", "kind": "picture", "texts": [], "chat": DM, "image": "aGVsbG8=", "reply": True}, acks)
    assert acks[0]["ok"] is True and len(m.tries) == 1


def test_video_hang_keeps_the_post_ok_and_skips_the_voice_note():
    m, acks = Messages("ok", "hang"), []
    drain(m, post_item(video="aGVsbG8=", audio="aGVsbG8="), acks)
    assert acks[0]["ok"] is True and len(m.tries) == 2, m.tries


def reply_rows(m, n):
    return [{"ROWID": 50 + i, "text": "@Picky who covers", "attributedBody": None,
             "date": int((m.clock - w.APPLE_EPOCH) * 1e9), "handle": "+15550001111", "chat_guid": GROUP,
             "style": w.GROUP_STYLE, "associated_message_type": 0, "cache_has_attachments": 0} for i in range(n)]


def test_member_replies():
    asked = []
    w.ask_bot = lambda *a, **k: asked.append(1) or {"reply": "Iowa by 7, obviously."}
    w.recent_messages = lambda *a, **k: []
    for script, deaf, went, tries in ((("slow",), False, 1, 1), (("hang",), False, 0, 1), (("hang", "ok"), True, 1, 2)):
        m = Messages(*script, deaf=deaf)
        asked.clear()
        state = {"last_rowid": 1, "answered_chats": [GROUP]}
        for _ in range(3):  # settled the first time: no retry, no canned line on top
            rows = [r for r in reply_rows(m, 1) if r["ROWID"] > state["last_rowid"]]
            w.process_rows(rows, state, "s", w.RateLimit(gap=0), None, {}, {}, set(), m.clock, clock=m.time)
        assert m.went("Iowa by 7, obviously.") == went and len(m.tries) == tries and len(asked) == 1, (script, m.tries)
        assert state["last_rowid"] == 50


def test_never_restarts_agents_messages():
    m = Messages("hang", deaf=True)
    w.HOME = Path("/Users/Agent")
    assert w.restart_messages(force=True) is False and m.events == []


def test_restart_by_hand():
    m = Messages("ok")
    w.save_health(timeouts=5, restarts=[m.clock - 60] * 3)
    w.LOG_FILE, argv, sys.argv = m.tmp / "log", sys.argv, ["watcher.py", "--restart-messages"]
    user, os.environ["USER"] = os.environ.get("USER", ""), "picky"
    try:
        assert w.main() == 0
    finally:
        sys.argv, os.environ["USER"] = argv, user
    assert m.restarts() == 1 and w.load_health()["timeouts"] == 0 and m.tries == []


def test_same_text():
    assert w.same_text("Iowa’s -7.5 …", "Iowa's -7.5...") and not w.same_text("Iowa by 7", "Iowa by 10")
    assert not w.same_text("", "hello") and not w.same_text("\U0001f480", "\U0001f602")


if __name__ == "__main__":
    for name, fn in list(globals().items()):
        if name.startswith("test_"):
            fn()
            print("ok", name)
