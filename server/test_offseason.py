"""
Offseason quiet mode (offseason.py, Charlie 2026-12-12: "over the offseason don't spam too much"): the title game
from the data feed starts it, next season's first kickoff (minus 14 days) ends it, the PICKY_OFFSEASON file
overrides it, and group_outbox.post() allows one proactive group post per rolling 7 days while it's on (in season:
unchanged). The promo caps are in test_casino_promos.py. Temp private dir, no network.

Run:  ./.venv/bin/python3 -I test_offseason.py
"""
from __future__ import annotations

import datetime as dt
import json
import os
import sys
import tempfile
from pathlib import Path

TMP = tempfile.mkdtemp(prefix="offseason-test-")
os.environ["PICKY_PRIVATE_DIR"] = TMP
HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
import group_outbox as ob  # noqa: E402
import offseason as O  # noqa: E402

ob._coach_post = lambda kind, key, texts, full, lim: texts  # never the live Opus coach from a test
ob.voice.maybe_clip = lambda *a, **k: None                   # nor a voice clip

UTC = dt.timezone.utc
TITLE = {"id": "t", "start": "2027-01-26T00:30Z", "season_type": 3, "week": 1, "final": False,
         "note": "College Football Playoff National Championship Presented by AT&T"}
SEMI = {"id": "s", "start": "2027-01-15T00:30Z", "season_type": 3, "week": 1, "final": True,
        "note": "College Football Playoff Semifinal at the Capital One Orange Bowl"}
WEEK1 = {"id": "w1", "start": "2027-08-29T23:30Z", "season_type": 2, "week": 1, "final": False, "note": ""}


def at(s: str) -> dt.datetime:
    return dt.datetime.fromisoformat(s).replace(tzinfo=UTC)


def reset():
    for p in Path(TMP).rglob("*"):
        if p.is_file():
            p.unlink()


def test_title_game_starts_the_offseason():
    reset()
    O.observe([SEMI, TITLE], at("2027-01-20T12:00"))
    assert not O.active(at("2027-01-20T12:00")), "before the title game: in season"
    O.observe([SEMI, TITLE | {"final": True}], at("2027-01-26T04:00"))
    assert O.active(at("2027-01-26T04:00")) and O.active(at("2027-03-01T12:00"))
    st = json.loads(O.STATE_FILE.read_text())
    assert st == {"season": 2026, "title_kick": "2027-01-26T00:30:00+00:00"}, st


def test_no_final_flag_counts_six_hours_after_kickoff():
    reset()
    O.observe([TITLE], at("2027-01-26T05:00"))
    assert not O.active(at("2027-01-26T05:00"))
    O.observe([TITLE], at("2027-01-26T07:00"))
    assert O.active(at("2027-01-26T07:00"))


def test_next_season_ends_it_two_weeks_out():
    reset()
    O.observe([TITLE | {"final": True}], at("2027-01-26T04:00"))
    # ESPN rolls over: the postseason page shows next season's TBD title game, week 1 shows up
    O.observe([TITLE | {"start": "2028-01-25T00:30Z"}, WEEK1], at("2027-03-01T12:00"))
    assert O.active(at("2027-08-14T12:00"))
    assert not O.active(at("2027-08-16T12:00")), "within 14 days of week 1: in season"
    assert not O.active(at("2027-10-01T12:00"))
    # the next title game resets it (the old next_kick doesn't leak into the new offseason)
    O.observe([TITLE | {"start": "2028-01-25T00:30Z", "final": True}], at("2028-01-25T05:00"))
    assert O.active(at("2028-02-01T12:00"))


def test_backstop_and_flag():
    reset()
    assert not O.active(at("2027-03-01T12:00")), "no state: in season"
    O.observe([TITLE | {"final": True}], at("2027-01-26T04:00"))
    assert O.active(at("2027-07-31T12:00")) and not O.active(at("2027-08-01T12:00")), "Aug 1 backstop"
    O.FLAG_FILE.write_text("off\n")
    assert not O.active(at("2027-03-01T12:00"))
    O.FLAG_FILE.write_text("on")
    assert O.active(at("2026-10-01T12:00"))
    O.FLAG_FILE.unlink()


def _group():
    (Path(TMP) / "picky_group_config.json").write_text(json.dumps({"dry_run": False, "group_guid": "any;+;g"}))


def test_group_posts_one_a_week_in_the_offseason():
    reset()
    _group()
    O.FLAG_FILE.write_text("on")
    q = lambda k, kind="announce": ob.post(kind, ["hello"], k, echo=lambda *_: None)  # noqa: E731
    assert q("a") == "queued"
    assert q("b") == "capped" and q("c", "recap") == "capped", "a second post the same week is held"
    log = [json.loads(x) for x in ob.SEND_LOG.read_text().splitlines()]
    assert [r.get("why") for r in log if r["event"] == "skipped"] == ["offseason-weekly-cap"] * 2
    assert ob.post("announce", ["Charlie asked for this one"], "manual-x", echo=lambda *_: None, manual=True) == "queued"
    # a week later there's room again
    old = [json.loads(x) for x in ob.SEND_LOG.read_text().splitlines()]
    for r in old:
        if r["event"] == "queued":
            r["ts"] = (dt.datetime.fromisoformat(r["ts"]) - dt.timedelta(days=8)).isoformat()
    ob.SEND_LOG.write_text("".join(json.dumps(r) + "\n" for r in old))
    assert q("d") == "queued"
    O.FLAG_FILE.unlink()


def test_in_season_unchanged():
    reset()
    _group()
    O.FLAG_FILE.write_text("off")
    res = [ob.post("announce", ["hello"], f"k{i}", echo=lambda *_: None) for i in range(4)]
    assert res == ["queued", "queued", "queued", "capped"], res  # the regular daily cap (4, last slot kept)
    O.FLAG_FILE.unlink()


if __name__ == "__main__":
    n = 0
    for k, fn in list(globals().items()):
        if k.startswith("test_") and callable(fn):
            fn()
            n += 1
            print("ok", k)
    print(f"{n} tests ok")
