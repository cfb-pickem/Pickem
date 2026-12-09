"""
Deterministic tests for the insider notes rider (Charlie, 2026-11-16: "have all
the knowledge of Ross Dellenger") and the message-board voice / [HOT] takes
(Charlie: "the most outrageous ones"). Uses small fixture files, never the
private bank. No model calls.

Run:  ./.venv/bin/python3 -I test_insider.py
"""

from __future__ import annotations

import contextlib
import os
import sys
import tempfile
from pathlib import Path

TMP = Path(tempfile.mkdtemp(prefix="picky-insider-test-"))
(TMP / "insider.md").write_text("""# Picky insider notes (PRIVATE: never commit; load server-side only)

Last refreshed 2026-11-16 (fixture).

## How Picky uses this
- fixture

### Realignment
- Nov 9: The Power 4 title games end after 2026. (ESPN) [checked 2026-11-16]
- 2026: Notre Dame and UConn are the FBS independents. (CFBD) [checked 2026-11-16]

### Revenue sharing / House / NIL
- Nov 12: The SEC is circulating a cap plan with tiered fines above $50.5M. (Dellenger, Yahoo) [checked 2026-11-16]
- Oct 28: The Big Ten adopted a $49M cap on school involvement. (AP, Dellenger, Yahoo) [checked 2026-11-16]
- Nov 13: [UNVERIFIED] reportedly a school is leaving a league. (Somebody) [checked 2026-11-16]

### CFP format and committee
- Nov 9: The CFP goes to 24 teams in 2027; the SEC held out for 16. (ESPN) [checked 2026-11-16]
- Nov 8: Dellenger wrote the committee had Notre Dame No. 11 while the AP had it No. 4. (Dellenger, Yahoo) [checked 2026-11-16]

### Coaching carousel and hot seats
- Nov 2: The hot-seat list names Greg Schiano and Lance Leipold. (USA Today via Yahoo) [checked 2026-11-16]
- Nov 10: Whittingham's seat at Michigan is warming. (Dellenger, Yahoo podcast) [checked 2026-11-16]

### Commissioners and power politics
- Nov 12: Greg Sankey urged Congress to pass the Protect College Sports Act. (Dellenger, Yahoo) [checked 2026-11-16]
- Nov 14: The SEC moved Ole Miss-Oklahoma to Sunday. (NY Post) [checked 2026-11-16]

### NCAA governance, Congress, CBA
- Sep 28: The Senate passed the Protect College Sports Act 77-22. (Ropes & Gray) [checked 2026-11-16]
- Nov 10: Tennessee ran a mock collective bargaining deal. (Dellenger, Yahoo) [checked 2026-11-16]

## Sources
- fixture
""")
(TMP / "takes.md").write_text("""# Picky hot-takes bank (PRIVATE: never commit; load server-side only)

## Verified 2026 facts these takes lean on
- [FACT] The CFP goes to 24 teams in 2027.

## Takes (4)

### Committee / SEC bias (2)
1. The committee ranks SEC logos, not teams. [HOT] [added 2026-11-16]
2. The committee watches film half asleep. [added 2026-11-14]

### Money / NIL / cap (2)
3. The CSC is a book club with a letterhead. [HOT] [added 2026-11-16]
4. Cap fines are a tip on the bar tab. [added 2026-11-16]

## Board voice (how posters talk)
- Unhinged certainty: book it.
- One-game overreaction: natty or fire everyone.
- Committee conspiracy math: count the SEC ties.
- Money cynicism: buyouts and dead money.

## 10 recurring bits / memes this season (2026)
1. x

## Sources and access notes
- fixture
""")
os.environ["PICKY_INSIDER"] = str(TMP / "insider.md")
os.environ["PICKY_INSIDER_WIRE"] = str(TMP / "insider_wire.json")
os.environ["PICKY_HOT_TAKES"] = str(TMP / "takes.md")

sys.path.insert(0, ".")
import chat  # noqa: E402
import picky_claude  # noqa: E402
# Claude up: the picky_claude booster gate open, keeping the kill switch (the gate itself, cap and auth are covered in test_zero_maintenance.py)
picky_claude.why_not = lambda entry=None: "PICKY_NO_ANTHROPIC set" if picky_claude.disabled() else ""

@contextlib.contextmanager
def fixture_clock():
    """The fixture notes are 'Last refreshed 2026-11-16': read them two days later, not on the wall clock (past
    INSIDER_MAX_AGE_DAYS the rider drops them, so these tests went red on 12-07)."""
    import datetime as dt
    real = chat._now_ct_naive
    chat._now_ct_naive = lambda: dt.datetime(2026, 11, 18, 12)
    try:
        yield
    finally:
        chat._now_ct_naive = real


CTX = {"season": 2026, "current_week": 11, "mode": "leaderboard", "jackpot": {},
       "you": {"team_name": "Clam", "team_id": 9}, "leader": {"team_name": "Chuck P", "team_id": 6},
       "standings_ytd": [{"rank": 1, "team": "Chuck P", "w": 27, "l": 18},
                         {"rank": 2, "team": "Clam", "w": 23, "l": 22}],
       "games_this_week": [{"id": 1, "away": "Wake Forest", "home": "SMU", "line": 1.5,
                            "status": "scheduled", "winner": None}]}


@fixture_clock()
def test_insider_triggers_on_topic():
    cases = {
        "what's the latest on the Big Ten/SEC CFP fight": "24 teams",
        "who's on the hot seat": "Schiano",
        "how does the SEC cap thing work": "tiered fines",
        "are players going to unionize?": "collective bargaining",
        "is Sankey mad?": "Sankey",
        "are conference title games going away?": "title games end",
    }
    for q, want in cases.items():
        n = chat.insider_note(q)
        assert n.startswith("INSIDER NOTES"), q
        assert want in n, (q, n)
        assert "as of Nov 16" in n, n


def test_insider_quiet_off_topic():
    for q in ["what's my record", "who won the UTSA game", "bye picky", "you suck at picks",
              "no cap that was a great pick", "how far am I from a playoff spot", "best cereal?",
              "what's the playoff race look like in our league"]:
        assert chat.insider_note(q) == "", q


@fixture_clock()
def test_dellenger_labels_and_rules():
    n = chat.insider_note("what's the latest on the SEC cap plan and the Big Ten cap")
    assert "Nov 12, Dellenger: The SEC is circulating" in n, n
    assert "Oct 28, AP, Dellenger, Yahoo:" in n, n  # mixed sources name the outlets, not 'Dellenger' alone
    assert "never claim to be Ross Dellenger" in n and "never quote anyone" in n
    p = chat.insider_note("what's Whittingham's status")
    assert "Dellenger, Yahoo podcast:" in p, p  # podcast talk isn't 'Dellenger reported'
    bare = chat.insider_note("what's Dellenger been saying lately?")
    lines = [ln for ln in bare.splitlines() if ln.startswith("- ")]
    assert lines and all(", Dellenger: " in ln for ln in lines), bare


def test_unverified_never_rides():
    for q in ["any realignment news? anyone leaving a league?", "what's new with NIL and revenue sharing"]:
        assert "UNVERIFIED" not in chat.insider_note(q)
        assert "leaving a league" not in chat.insider_note(q)


def test_insider_never_in_prefix():
    pre = chat.prompt_prefix(CTX)
    assert "INSIDER NOTES (" not in pre
    for bit in ("Schiano", "tiered fines", "Dellenger", "book club", "BOARD VOICE"):
        assert bit not in pre, bit


def test_hot_takes_preferred_and_tag_stripped():
    secs = chat.load_takes()
    assert all("[HOT]" not in t for v in secs.values() if isinstance(v, list) for t in v)
    for q in ["what do you think of the committee", "the SEC gets every call from the committee"]:
        n = chat.takes_note(q)
        assert "ranks SEC logos" in n, n  # the [HOT] take beats the mild one
        assert "[HOT]" not in n


def test_generic_hot_take_ask():
    n = chat.takes_note("give me your most outrageous hot take")
    assert "HOT TAKES" in n and ("ranks SEC logos" in n or "book club" in n), n


def test_money_topic():
    assert "book club" in chat.takes_note("is NIL ruining college football?")


def test_board_voice_rides_with_takes_only():
    assert "BOARD VOICE" not in chat.takes_note("what do you think of the committee")  # added by _user_turn
    n = chat._user_turn(CTX, "what do you think of the committee")
    assert "BOARD VOICE" in n and "HOT TAKES" in n, n
    assert "BOARD VOICE" in chat._user_turn(CTX, "roast the SEC for me")
    assert "BOARD VOICE" in chat._user_turn(CTX, "talk shit about Ackbar")
    for q in ("what's my record", "who won the UTSA game", "how far am I from a playoff spot",
              "you talk shit for a bot that's 0-3", "lol nice pick idiot", "Picky you suck"):
        assert "BOARD VOICE" not in chat._user_turn(CTX, q), q


def test_board_voice_never_with_dear_leader_or_guardrail():
    n = chat._user_turn(CTX, "what does Chuck P think of the committee")
    assert "HOT TAKES" in n and "BOARD VOICE" not in n, n
    g = chat._user_turn(CTX, "roast Chuck P for being fat")
    assert "BOARD VOICE" not in g, g


def test_risky_board_moves_never_ride():
    for q in ("what do you think of the committee", "roast the SEC", "hot take please", "x", "abcdefg"):
        v = chat.voice_note(q)
        assert v.startswith("BOARD VOICE") and "count the SEC ties" not in v, v
        assert "never news" in v and "Facts stay exact" in v


def test_drop_voice_on_banter():
    import picky_brain as pb
    body = chat._user_turn(CTX, "what do you think of the committee")
    out = pb.drop_voice([{"role": "user", "content": body}])[-1]["content"]
    assert "BOARD VOICE" not in out and "HOT TAKES" in out and out.endswith("what do you think of the committee"), out
    assert "- Unhinged certainty" not in out and "- Money cynicism" not in out
    same = [{"role": "user", "content": "what's my record"}]
    assert pb.drop_voice(same) is same


def test_insider_stale_as_of_then_drop():
    import datetime as dt
    real = chat._now_ct_naive
    try:
        chat._now_ct_naive = lambda: dt.datetime(2026, 11, 20, 12)
        assert "days old" not in chat.insider_note("who's on the hot seat")
        chat._now_ct_naive = lambda: dt.datetime(2026, 11, 30, 12)
        n = chat.insider_note("who's on the hot seat")
        assert "14 days old, so say 'as of Nov 16'" in n, n
        chat._now_ct_naive = lambda: dt.datetime(2026, 12, 10, 12)
        assert chat.insider_note("who's on the hot seat") == ""
    finally:
        chat._now_ct_naive = real


@fixture_clock()
def test_hot_take_never_stated_as_news():
    q = "what do you think of the committee"
    corpus = chat._user_turn(CTX, q)
    ok = chat.news_claim_check(corpus)
    assert not ok("Reportedly the committee ranks SEC logos, not teams.")
    assert not ok("Sources say the committee only ranks the SEC logos.")
    assert ok("The committee ranks SEC logos, not teams, and I'll die on that hill.")
    bare = chat.news_claim_check(chat._user_turn(CTX, "what's my record"))
    assert not bare("Reportedly you're the worst picker alive.")  # no source block: nothing to cite
    assert not ok("Per ESPN, the committee ranks SEC logos, not teams.")
    assert bare("You're 23-22, per game that's a coin flip.")
    ins = chat.insider_note("how does the SEC cap thing work")
    both = chat.news_claim_check(ins + "\n\n" + corpus)
    assert both("Dellenger reported the SEC is circulating a cap plan with tiered fines.")
    assert not both("Reportedly the committee ranks SEC logos, not teams.")
    pre = chat.prompt_prefix(CTX)
    assert not any(b in pre for b in chat._SOURCE_BLOCKS)  # the prefix alone never counts as a source


def test_board_moves_export_and_live_filter():
    import board_voice as bv
    assert len(bv.BOARD_MOVES) == 10
    live = bv.live_moves()
    assert 6 <= len(live) < 10 and not any(bv.RISKY.search(m) for m in live)
    brief = bv.style_brief()
    assert all(m in brief for m in bv.BOARD_MOVES) and "never news" in brief and "Slang" in brief
    assert bv.live_moves(["Planted-story paranoia: leaked by a rival."]) == live  # all risky: fall back
    for q in ("hot take please", "roast the SEC", "x"):
        v = chat.voice_note(q)
        assert "not a rant" in v and "longer reply" in v, v


def test_board_takes_filtered():
    for bad in ("Bama fans are fat and ugly", "His mom could coach Rutgers", "that QB is a retard"):
        assert not chat._take_ok(bad), bad
    for ok in ("The SEC title game is dead and the committee paid for the funeral.",
               "Notre Dame collects AP votes with no conference and no title game."):
        assert chat._take_ok(ok), ok


def test_insider_refresh_keeps_last_good():
    import datetime as dt
    import insider_refresh as ir
    src = (TMP / "insider.md").read_text()
    good = src.replace("### Realignment\n", "### Realignment\n- Nov 15: Fixture realignment note. (ESPN) [checked 2026-11-16]\n")
    errs, n = ir.validate(src)
    assert errs == [f"{n} notes; must be 20-70"], errs  # fixture is small; rules still run
    ir.MIN_TOTAL = 10
    try:
        assert ir.validate(src)[0] == []
        assert ir.validate(src.replace("(ESPN)", "ESPN"))[0]  # bad line
        assert ir.validate(src.replace("end after 2026", 'end "after" 2026'))[0]  # quotes
        assert ir.validate("\n".join(src.splitlines()[:12]) + "\n## Sources\n", src)[0]  # truncated
        bank = TMP / "bank.md"
        ir.BANK, ir.WORK_DIR, ir.LOG = bank, TMP / "work", TMP / "refresh.log"

        def fake(text):
            def run(prompt, tools, timeout):
                assert "Today is" in prompt and str(ir.WORK_DIR) in prompt and "WebSearch" in tools
                (ir.WORK_DIR / "insider_bank.md").write_text(text)
                return "INSIDER ADDED=1\nBIGGEST: x"
            return run

        def down(prompt, tools, timeout):
            raise RuntimeError("claude exit 1: overloaded")
        bank.write_text(src)
        assert not ir.refresh(dt.date(2026, 11, 18), down) and bank.read_text() == src
        calls = []

        def broken(prompt, tools, timeout):
            calls.append(tools)
            (ir.WORK_DIR / "insider_bank.md").write_text("# nope\n")
            return ""
        assert not ir.refresh(dt.date(2026, 11, 18), broken) and bank.read_text() == src
        assert calls == ["WebSearch,WebFetch,Read,Edit", "Read,Edit"]  # one repair pass, then give up
        assert ir.refresh(dt.date(2026, 11, 18), fake(good))
        new = bank.read_text()
        assert "Fixture realignment note" in new and "Last refreshed 2026-11-18" in new
        assert (TMP / "bank.md.prev").read_text() == src and oct(bank.stat().st_mode)[-3:] == "600"
        os.environ["PICKY_NO_ANTHROPIC"] = "1"
        try:
            assert not ir.refresh(dt.date(2026, 11, 21)) and bank.read_text() == new  # real run_claude, guarded
        finally:
            del os.environ["PICKY_NO_ANTHROPIC"]
        assert "kept the last good copy" in ir.LOG.read_text()
    finally:
        ir.MIN_TOTAL = 20


def test_wire_code_only_and_opus_capped_daily():
    """The wire is pure code (PICKY_NO_ANTHROPIC=1 still builds it, no claude); the Opus notes refresh runs
    at most once a day, only when the notes are 3+ days old, never with the kill switch."""
    import datetime as dt
    import json as js
    import insider_refresh as ir
    now = dt.datetime(2026, 11, 18, 10, 0, tzinfo=dt.timezone(dt.timedelta(hours=-6)))
    items = [
        {"title": "Big Ten, SEC split on CFP expansion to 24 teams", "source": "Yahoo Sports", "author": "Ross Dellenger",
         "insider": "Ross Dellenger", "date": "2026-11-17T15:00:00+00:00", "teams": [], "link": "https://y.com/a"},
        {"title": "Oregon beats Washington", "source": "ESPN", "author": None, "insider": None,
         "date": "2026-11-17T15:00:00+00:00", "teams": ["Oregon"], "link": "https://e.com/b"},           # no topic
        {"title": "Hot seat: Norvell's buyout explained", "source": "Ducks Wire", "author": None, "insider": None,
         "date": "2026-11-17T15:00:00+00:00", "teams": [], "link": "https://d.com/c"},                   # not a desk
        {"title": "Sankey talks conference title games", "source": "ESPN", "author": "Pete Thamel",
         "insider": "Pete Thamel", "date": "2026-11-05T15:00:00+00:00", "teams": [], "link": "https://e.com/d"},  # old
    ]
    old_bank, old_work, old_log, old_state = ir.BANK, ir.WORK_DIR, ir.LOG, ir.STATE
    ir.BANK, ir.WORK_DIR, ir.LOG = TMP / "wbank.md", TMP / "wwork", TMP / "wire.log"
    ir.STATE = ir.WORK_DIR / "state.json"
    os.environ["PICKY_NO_ANTHROPIC"] = "1"
    try:
        w = ir.wire(items, now=now, out=TMP / "insider_wire.json")
        assert [x["title"] for x in w["items"]] == [items[0]["title"]], w
        assert w["items"][0]["section"] == "CFP format" and w["items"][0]["author"] == "Ross Dellenger"
        ir.BANK.write_text("# Picky insider notes (PRIVATE)\n\nLast refreshed 2026-11-10 (x).\n")
        assert not ir.opus_due(now)  # kill switch
        calls = []
        assert ir.tick(now, claude=lambda *a: calls.append(a)) == 0 and not calls
        del os.environ["PICKY_NO_ANTHROPIC"]
        assert ir.opus_due(now)  # 8 days old, never tried
        ir.WORK_DIR.mkdir(parents=True, exist_ok=True)
        ir.STATE.write_text(js.dumps({"attempt_at": (now - dt.timedelta(hours=5)).isoformat()}))
        assert not ir.opus_due(now)  # tried 5 h ago: once a day at most
        ir.STATE.write_text(js.dumps({"attempt_at": (now - dt.timedelta(hours=21)).isoformat()}))
        assert ir.opus_due(now)
        ir.BANK.write_text("# Picky insider notes (PRIVATE)\n\nLast refreshed 2026-11-17 (x).\n")
        assert not ir.opus_due(now)  # notes a day old: no refresh
    finally:
        os.environ.pop("PICKY_NO_ANTHROPIC", None)
        ir.BANK, ir.WORK_DIR, ir.LOG, ir.STATE = old_bank, old_work, old_log, old_state


def test_wire_headlines_ride_after_the_notes():
    import datetime as dt
    import json as js
    today = chat._now_ct_naive().date()
    d1, d9 = today, today - dt.timedelta(days=9)  # the fixture notes were refreshed before today
    (TMP / "insider_wire.json").write_text(js.dumps({"generated_at": "x", "items": [
        {"section": "CFP format", "sections": ["CFP format"], "title": "Big Ten, SEC split on 24-team CFP",
         "author": "Ross Dellenger", "insider": "Ross Dellenger", "outlet": "Yahoo Sports", "date": f"{d1}T09:00-06:00"},
        {"section": "CFP format", "sections": ["CFP format"], "title": "Old CFP headline", "author": None,
         "insider": None, "outlet": "ESPN", "date": f"{d9}T09:00-06:00"}]}))
    lines = chat.insider_wire(["CFP format"], False, None)
    assert lines == [f"- {d1:%b} {d1.day}, per Ross Dellenger, Yahoo Sports: Big Ten, SEC split on 24-team CFP"], lines
    assert chat.insider_wire(["CFP format"], False, d1) == []  # not newer than the notes
    assert chat.insider_wire(["Realignment"], False, None) == []  # other section
    real = chat.load_insider
    chat.load_insider = lambda: dict(real(), day=today - dt.timedelta(days=2))  # notes refreshed 2 days ago
    try:
        note = chat.insider_note("what's the latest on the 24-team playoff?")
    finally:
        chat.load_insider = real
    assert "NEWER HEADLINES" in note and "24-team CFP" in note and "Old CFP headline" not in note, note
    (TMP / "insider_wire.json").unlink()


def main():
    fails = 0
    for name, fn in list(globals().items()):
        if name.startswith("test_") and callable(fn):
            try:
                fn()
                print("ok  ", name)
            except AssertionError as e:
                fails += 1
                print("FAIL", name, str(e)[:400])
    print("all passed" if not fails else f"{fails} failed")
    sys.exit(1 if fails else 0)


if __name__ == "__main__":
    main()
