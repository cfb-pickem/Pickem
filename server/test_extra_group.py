"""
Extra group chats (Charlie 2026-11-30): Picky answers in Pond Poll (a weekly CFB top-25 ranking group) the way he
does in the league chat, with a named non-league guest (Joe), no league automation, nothing crossing between the
two groups, and Pond's own daily reply cap. The league group must behave exactly as before. No network, no model.

Run:  ./.venv/bin/python3 -I test_extra_group.py
"""

from __future__ import annotations

import asyncio
import contextlib
import json
import os
import sys
import tempfile
import time
from pathlib import Path
from unittest.mock import patch

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
_TMP = Path(tempfile.mkdtemp(prefix="picky-extra-group-"))
LEAGUE = "any;+;league000"
POND = "any;+;pond000"
JOE = "+14145550196"
CHUCK = "+12195550100"
MEMBERS = {"members": [{"team": "Chuck P", "name": "Charlie", "handles": [CHUCK]},
                       {"team": "TG", "name": "TG", "handles": ["+14105550104"]}],
           "guests": [{"name": "Pepto", "handles": ["+15555550049"]}]}
(_TMP / "members.json").write_text(json.dumps(MEMBERS))
(_TMP / "picky_group_members.json").write_text(json.dumps(MEMBERS))  # group_outbox.member_names reads this one
(_TMP / "picky_group_config.json").write_text(json.dumps({"group_guid": LEAGUE, "dry_run": False}))
EXTRA = {"groups": [{"guid": POND, "tag": "pond", "name": "Pond Poll", "kind": "rankings", "daily_replies": 3,
                     "about": "A weekly college football top-25 ranking group; everyone posts a ballot in a sheet.",
                     "guests": [{"name": "Joe", "handles": ["(414) 555-0196"]}]}]}
(_TMP / "extra.json").write_text(json.dumps(EXTRA))
RANK = _TMP / "rankings"
RANK.mkdir()
(RANK / "state.json").write_text(json.dumps({"weeks": {"14": {"verified": True, "ballot": ["Georgia", "Utah", "Notre Dame"]},
                                                        "15": {"verified": False, "ballot": ["Ohio St."]}}}))
(RANK / "ballot-week14.json").write_text(json.dumps({"ballot": [{"rank": 3, "team": "Notre Dame", "record": "11-1"}]}))
os.environ.update({
    "PICKY_PRIVATE_DIR": str(_TMP), "PICKY_GROUP_MEMBERS": str(_TMP / "members.json"),
    "PICKY_EXTRA_GROUPS": str(_TMP / "extra.json"), "PICKY_EXTRA_GROUP_CAPS": str(_TMP / "caps.json"),
    "PICKY_RANKINGS_DIR": str(RANK), "PICKY_EXCHANGE_LOG": str(_TMP / "x.jsonl"),
    "PICKY_IMESSAGE_HISTORY": str(_TMP / "h.json"), "PICKY_LIVE_CLAUDE": str(_TMP / "switch.json"),
    "PICKY_CLAUDE_USAGE_DIR": str(_TMP / "usage"), "PICKY_COACH_DIR": str(_TMP / "coach"),
    "PICKY_GROUP_SECRET": "s3cret"})
import callbacks  # noqa: E402
import chat  # noqa: E402
import group_chat as gc  # noqa: E402
import group_outbox as ob  # noqa: E402
import member_memory  # noqa: E402
import picky_brain  # noqa: E402

for _p in ("CONFIG_FILE", "OUTBOX", "STATE_FILE"):  # the outbox reads the temp private dir, never the real one
    assert str(getattr(ob, _p)).startswith(str(_TMP)), (_p, getattr(ob, _p))


def rows() -> list[dict]:
    p = Path(os.environ["PICKY_EXCHANGE_LOG"])
    return [json.loads(x) for x in p.read_text().splitlines()] if p.exists() else []


def env(sender: gc.Sender):
    """gc.answer with no Supabase and no model: the session is a no-op, the draft model is never called."""
    class Resp:
        @property
        async def body_iterator(self):
            yield 'data: {"content": "Sure."}\n\n'

    async def fake_chat(req):
        return Resp()

    gc.VIEWER.jwt = "jwt-picky"
    return [patch.object(chat, "chat", fake_chat),
            patch.object(gc.VIEWER, "session", lambda c: asyncio.sleep(0)),
            patch.object(gc.VIEWER, "sender", lambda h: sender)]


def ask(sender: gc.Sender, text: str, chat_id: str) -> dict:
    with contextlib.ExitStack() as st:
        for p in env(sender):
            st.enter_context(p)
        tok = picky_brain.CODE_ONLY.set(True)
        try:
            return asyncio.run(gc.answer(sender.handle, text, chat_id=chat_id, recent=[]))
        finally:
            picky_brain.CODE_ONLY.reset(tok)


def test_config_and_guest_lookup():
    assert gc.extra_group(POND)["tag"] == "pond"
    assert gc.extra_group("iMessage;+;pond000")["tag"] == "pond"  # same chat, other service prefix
    assert gc.extra_group(LEAGUE) is None and gc.extra_group("any;+;other") is None and gc.extra_group("") is None
    g = gc.extra_group(POND)
    assert gc.group_guest(g, "+1 414 555 0196") == "Joe" and gc.group_guest(g, CHUCK) is None
    assert gc.group_guest(None, JOE) is None
    assert not gc.is_guest(JOE)  # a Pond guest is NOT allowlisted to DM Picky (that's the members file's list)
    # the league guid listed as an extra group is still the league group, never an extra one
    with patch.object(gc.group_outbox, "config", return_value={"group_guid": POND}):
        assert gc.extra_group(POND) is None


def _client():
    from fastapi.testclient import TestClient
    return TestClient(gc.app)


def test_group_routing_pond_league_and_others():
    calls, hooks = [], []

    async def fake_answer(handle, text, chat_id="", dm=False, allowlisted=False, recent=None):
        calls.append(chat_id)
        return {"reply": "Notre Dame at 3, fight me.", "image": None, "mode": "group", "lane": "full"}

    h = {"x-picky-group-secret": "s3cret"}
    with patch.object(gc, "SECRET", "s3cret"), patch.object(gc, "answer", fake_answer), \
            patch.object(gc.maintenance, "active", lambda: False), patch.object(gc.beef, "target", lambda h: None), \
            patch.object(gc.callbacks, "hook", lambda *a, **k: hooks.append(a[0])), \
            patch.object(gc, "flag_reply", lambda *a: None):
        c = _client()
        r = c.post("/group", json={"handle": CHUCK, "text": "@Picky where's ND?", "chat": POND}, headers=h).json()
        assert r["reply"] == "Notre Dame at 3, fight me." and calls == [POND], (r, calls)
        assert c.post("/group", json={"handle": JOE, "text": "nice ballot lol", "chat": POND}, headers=h).json() \
            == {"reply": None}  # no @Picky, no reply: the league chat's trigger rule
        assert c.post("/group", json={"handle": CHUCK, "text": "@Picky hi", "chat": "any;+;random"},
                      headers=h).json() == {"reply": None}  # any other group: silent, as before
        assert calls == [POND]
        r = c.post("/group", json={"handle": CHUCK, "text": "@Picky who's winning?", "chat": LEAGUE}, headers=h).json()
        assert r["reply"] and calls[-1] == LEAGUE  # the league group: unchanged
        assert hooks == [LEAGUE], hooks  # Pond exchanges never become callbacks; league ones still do
        # Pond's own daily cap (3 here): 1 used; 2 more, then silent. The league never counts against it.
        caps = json.loads(Path(os.environ["PICKY_EXTRA_GROUP_CAPS"]).read_text())
        assert caps["pond"]["n"] == 1 and set(caps) == {"pond"}, caps
        for _ in range(2):
            assert c.post("/group", json={"handle": JOE, "text": "@Picky top 3?", "chat": POND}, headers=h).json()["reply"]
        assert c.post("/group", json={"handle": JOE, "text": "@Picky top 3?", "chat": POND}, headers=h).json() \
            == {"reply": None}
        assert c.post("/group", json={"handle": CHUCK, "text": "@Picky who's first?", "chat": LEAGUE},
                      headers=h).json()["reply"]  # the league still answers with Pond capped
        # a test request (release canary) is answered past the cap and spends none of it
        with patch.object(chat, "TEST_TOKEN", "tt"):
            r = c.post("/group", json={"handle": JOE, "text": "@Picky top 3?", "chat": POND},
                       headers={**h, "x-picky-test": "tt"}).json()
        assert r["reply"], r
        assert json.loads(Path(os.environ["PICKY_EXTRA_GROUP_CAPS"]).read_text())["pond"]["n"] == 3
    Path(os.environ["PICKY_EXTRA_GROUP_CAPS"]).unlink()


def test_guest_never_gets_league_stats():
    joe = gc.Sender(handle=JOE)  # unmapped in the members map
    if True:
        for q in ["@Picky what's my record?", "@Picky who's winning the pick'em?", "@Picky how's Chuck P doing in the pool",
                  "@Picky what's Charlie's record?", "@Picky who's in first place in the league standings?",
                  "@Picky what do I need to make the playoffs", "@Picky how much is the buy-in?",
                  "@Picky who did TG pick in the Ohio State game?", "@Picky am i in the playoff spot"]:
            out = ask(joe, q, POND)
            assert out["lane"] == "guest_league", (q, out["lane"], out["reply"])
            assert "Joe" in out["reply"] and not any(ch.isdigit() for ch in out["reply"]), (q, out)
    r = [x for x in rows() if x.get("lane") == "guest_league"]
    assert r and all(x["group"] == "pond" and x["guest"] == "Joe" and x["team"] is None for x in r), r[-1]
    # rankings / football asks from the guest are NOT league asks: the normal pipeline answers
    for q in ["where's Notre Dame on your ballot?", "is Utah really #2?", "what's Notre Dame's record?",
              "who wins Georgia vs Texas?", "why no SEC bias?", "what are your picks this week"]:
        assert not gc.guest_league_ask(q, chat_router(q)), q


def chat_router(q):
    import router
    return router.classify(q)


def test_guest_and_member_riders_in_pond():
    g = gc.extra_group(POND)
    ctx = {}
    with patch.object(gc, "_orig_system_tail", lambda ctx: "BASE"), patch.object(gc.group_voice, "group_block",
                                                                                 lambda local=False: ""):
        def tail(sender, extra):
            toks = gc.SENDER.set(sender), gc.EXTRA.set(extra), gc.MODE.set("group"), gc.RECENT.set("")
            try:
                return gc._system_tail(ctx)
            finally:
                gc.SENDER.reset(toks[0]); gc.EXTRA.reset(toks[1]); gc.MODE.reset(toks[2]); gc.RECENT.reset(toks[3])

        t = tail(gc.Sender(handle=JOE, name="Joe"), g)
        assert "Pond Poll" in t and "NOT the pick'em league chat" in t and "Joe" in t
        assert "NOT in the pick'em league" in t and "never give him league numbers" in t
        assert "YOUR BALLOT (week 14" in t and "3. Notre Dame (11-1)" in t and "Ohio St." not in t  # verified week only
        assert "picks for games that haven't kicked off" in t  # the league chat's reveal rule still holds
        assert gc.GROUP_RIDER not in t
        t = tail(gc.Sender(handle=CHUCK, team="Chuck P", team_id=1, user_id="u"), g)
        assert 'Call them "Chuck P"' in t and "Pond Poll" in t and "NOT in the pick'em league" not in t
        # the league group: exactly the old tail
        t = tail(gc.Sender(handle=CHUCK, team="Chuck P", team_id=1, user_id="u"), None)
        assert t.startswith("BASE" + gc.GROUP_RIDER) and "Pond Poll" not in t and "YOUR BALLOT" not in t
    # the recent-chat block names the guest; an unknown handle stays "a member"
    b = gc.recent_block([{"handle": JOE, "text": "Utah at 2 is a joke", "ts": time.time()},
                         {"handle": "+19995550000", "text": "lol", "ts": time.time()}], guests=g)
    assert "Joe (guest): Utah at # is a joke" in b and "a member: lol" in b
    assert "a member: Utah" in gc.recent_block([{"handle": JOE, "text": "Utah", "ts": time.time()}])  # league: as before


def test_member_in_pond_logs_tag_and_no_memory():
    chuck = gc.Sender(handle=CHUCK, team="Chuck P", team_id=1, user_id="uuid-chuck")
    seen = {}
    real_rider = picky_brain.memory_rider

    def spy(st):
        seen["no_memory"] = picky_brain.NO_MEMORY.get()
        return real_rider(st)

    n0 = len(rows())
    with patch.object(picky_brain, "memory_rider", spy):
        ask(chuck, "@Picky how do you not have Ohio State top 10", POND)
        assert rows()[n0:] and rows()[-1]["group"] == "pond" and rows()[-1]["team"] == "Chuck P" \
            and "guest" not in rows()[-1], rows()[-1]
        ask(chuck, "@Picky what did you think of this weekend's games?", LEAGUE)
        assert "group" not in rows()[-1] and rows()[-1]["mode"] == "group", rows()[-1]  # league rows unchanged
    assert picky_brain.NO_MEMORY.get() is False  # reset after the request
    with patch.object(member_memory, "lines_for", lambda *a, **k: ["2026-11-20 (group): Chuck P said X"]):
        assert picky_brain.memory_rider({"team": "Chuck P", "q": "x"}).startswith("MEMBER MEMORY")
        tok = picky_brain.NO_MEMORY.set(True)
        try:
            assert picky_brain.memory_rider({"team": "Chuck P", "q": "x"}) == ""
        finally:
            picky_brain.NO_MEMORY.reset(tok)


def test_pond_rows_stay_out_of_member_memory():
    now = time.time()
    data = [{"ts": now - 60, "mode": "group", "team": "Chuck P", "q": "league ask", "a": "x", "chat": "c1"},
            {"ts": now - 50, "mode": "group", "team": "Chuck P", "q": "pond ask", "a": "y", "chat": "c2", "group": "pond"}]
    p = _TMP / "mm.jsonl"
    p.write_text("\n".join(json.dumps(x) for x in data) + "\n")
    with patch.object(member_memory, "EXCHANGES", p):
        got = [r["q"] for r in member_memory.real_rows(now - 3600, now)]
    assert got == ["league ask"], got


def test_flub_harvest_sees_pond_guest_rows():
    import flub_loop
    now = time.time()
    data = [{"ts": now - 60, "mode": "group", "team": None, "q": "test handle", "a": "x", "chat": "c0"},
            {"ts": now - 50, "mode": "group", "team": None, "q": "joe ask", "a": "y", "chat": "c2", "group": "pond",
             "guest": "Joe"},
            {"ts": now - 40, "mode": "group", "team": "TG", "q": "tg pond ask", "a": "z", "chat": "c2", "group": "pond"}]
    p = _TMP / "fl.jsonl"
    p.write_text("\n".join(json.dumps(x) for x in data) + "\n")
    with patch.object(flub_loop, "EXCHANGES", p), patch.object(flub_loop, "STDERR_LOG", _TMP / "none.log"):
        src = Path(flub_loop.__file__).read_text()
        assert 'not r.get("guest")' in src
        rep = flub_loop.harvest("", dry=True, since=now - 3600, until=now)
    blob = json.dumps(rep)
    assert "joe ask" in blob and "tg pond ask" in blob and "test handle" not in blob, blob[:600]


def test_no_league_automation_in_pond():
    """Proactive posts (recaps, reminders, roasts, nudges, beef) only ever go to the league group_guid; group
    detection never picks a 3-member group; Pond only gets chat-addressed replies (the rankings 'my picks are up',
    pictures it asked for)."""
    ob.save_config(group_guid=LEAGUE, dry_run=False, paused=False)
    with patch.object(ob, "in_quiet_hours", lambda *a, **k: False):
        res = ob.post("recap", ["Week 13 recap: Chuck P won the week."], key="recap-test-pond", quiet=True)
    assert res in ("queued", "posted") or "queued" in str(res), res
    item = ob.next_item()
    assert item and item["chat"] == LEAGUE and item["chat"] != POND, item
    ob.ack(item["id"], 1, True)
    big = {"guid": LEAGUE, "handles": [CHUCK, "+14105550104"]}
    pond = {"guid": POND, "handles": [CHUCK, "+14105550104", JOE]}
    members = ob.member_handles()
    assert ob.pick_group([pond], members, 6) is None  # Pond never becomes "the league group"
    # beef mode only ever answers in the league group
    src = Path(gc.__file__).read_text()
    assert 'chat_id == (group_outbox.config().get("group_guid") or "")' in src and "beef.target(handle)" in src
    del big


def test_raw_mode_skips_pond():
    sent = []

    async def fake_raw(*a, **k):
        sent.append(a)
        return {"reply": "raw", "image": None, "mode": "group"}

    joe = gc.Sender(handle=JOE)
    with patch.object(gc, "picky_claude_raw", lambda: True), patch.object(gc, "_raw_answer", fake_raw):
        out = ask(joe, "@Picky what's my record?", POND)
        assert not sent and out["lane"] == "guest_league", out
        ask(gc.Sender(handle=CHUCK, team="Chuck P", team_id=1, user_id="u"), "@Picky hi", LEAGUE)
        assert sent  # the league group: raw mode as before


if __name__ == "__main__":
    tests = [v for k, v in dict(globals()).items() if k.startswith("test_") and callable(v)]
    failed = 0
    for t in tests:
        try:
            t()
            print(f"  ok  {t.__name__}")
        except AssertionError as e:
            print(f"FAIL  {t.__name__}: {e}")
            failed += 1
        except Exception as e:  # noqa: BLE001
            import traceback
            traceback.print_exc()
            print(f"ERROR {t.__name__}: {type(e).__name__}: {e}")
            failed += 1
    print("\nALL GREEN" if not failed else f"\n{failed} FAILED")
    sys.exit(1 if failed else 0)
