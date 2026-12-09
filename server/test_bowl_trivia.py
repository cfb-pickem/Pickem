"""
Bowl trivia (bowl_trivia.py, Charlie 2026-12-09: "super obscure knowledge about bowl history not even the stats").
Card integrity (every fact sourced and quoted), the fact lane (verbatim card facts, no repeats, honest misses), the
rail (off-card bowl history can't be sent, card facts and schedule talk pass), the rationed in-passing tail and the
once-a-day game-day post. No model, no network; never the live state.
Run:  ./.venv/bin/python3 -I test_bowl_trivia.py
"""
from __future__ import annotations

import asyncio
import datetime as dt
import json
import os
import random
import re
import sys
import tempfile
from pathlib import Path
from unittest.mock import patch

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
TMP = Path(tempfile.mkdtemp(prefix="bowl-test-"))
os.environ["PICKY_BITS_STATE"] = str(TMP / "bits.json")  # never the live budget
os.environ["PICKY_BOWL_TRIVIA_STATE"] = str(TMP / "bowl.json")  # never the live used-facts list
os.environ["PICKY_NO_REPEAT_STATE"] = str(TMP / "no_repeat.json")
os.environ.pop("PICKY_BOWL_TRIVIA", None)
os.environ.pop("PICKY_BOWL_RAIL", None)
import bowl_trivia as B  # noqa: E402
import rare_bits  # noqa: E402

CT = B.CT


def at(s: str) -> dt.datetime:
    return dt.datetime.fromisoformat(s).replace(tzinfo=CT)


def g(start_ct: str, away: str, home: str, note: str, final=False) -> dict:
    k = at(start_ct).astimezone(dt.timezone.utc)
    return {"start": k.strftime("%Y-%m-%dT%H:%MZ"), "away": {"name": away}, "home": {"name": home}, "note": note,
            "final": final, "state": "post" if final else "pre"}


GAMES = [
    g("2026-12-18 13:30", "Cincinnati", "Alabama", "Union Home Mortgage Gasparilla Bowl"),
    g("2026-12-19 14:30", "Boise State", "Texas", "College Football Playoff First Round Game"),
    g("2026-12-21 10:00", "App State", "Middle Tennessee", "Myrtle Beach Bowl"),
    g("2026-12-21 13:30", "Western Michigan", "Texas State", "Famous Idaho Potato Bowl"),
    g("2026-12-22 16:00", "Toledo", "Georgia Southern", "StaffDNA Cure Bowl"),
    g("2026-12-26 19:30", "Illinois", "North Carolina", "Duke's Mayo Bowl"),
    g("2026-12-29 16:30", "Oklahoma State", "Clemson", "Pop-Tarts Bowl"),
    g("2026-12-30 09:00", "Louisville", "Auburn", "TaxSlayer Gator Bowl"),
    g("2027-01-01 11:00", "TBD", "Notre Dame", "College Football Playoff Quarterfinal at the Goodyear Cotton Bowl Classic"),
    g("2027-01-01 15:00", "TBD", "Wake Forest", "College Football Playoff Quarterfinal at the Rose Bowl Presented by Prudential"),
    g("2026-12-23 12:00", "Louisiana", "Jacksonville State", "AWM New Orleans Bowl"),
    g("2026-12-24 18:00", "San Diego State", "UNLV", "Sheraton Hawaiʻi Bowl"),
    g("2026-12-22 11:00", "Delaware", "Miami (OH)", "Sanders Grossman Law Puerto Rico Bowl"),
]
NOW = at("2026-12-20 12:00")


def fresh():
    for p in (TMP / "bits.json", TMP / "bowl.json"):
        p.unlink(missing_ok=True)
    B._memo.pop("teams", None)


def feed(games=GAMES):
    B._memo.pop("teams", None)
    return patch.object(B, "feed_games", lambda path=None: games)


# ---- the card -------------------------------------------------------------------------------------------------

def test_card_every_fact_sourced_and_quoted():
    fs = B.facts()
    assert 60 <= len(fs) <= 120, len(fs)
    ids = [f["id"] for f in fs]
    assert len(ids) == len(set(ids)), "duplicate ids"
    for f in fs:
        assert set(f) >= {"id", "bowl", "teams", "tags", "text", "sources", "quote"}, f["id"]
        assert re.fullmatch(r"[a-z0-9&-]+", f["id"]), f["id"]
        assert f["bowl"] and f["text"].strip() and f["quote"].strip(), f["id"]
        assert 40 <= len(f["text"]) <= B.POST_MAX, (f["id"], len(f["text"]))
        assert f["sources"] and all(u.startswith("https://") for u in f["sources"]), f["id"]
        assert f["sources"][0].startswith("https://en.wikipedia.org/wiki/"), f["id"]
        assert isinstance(f["teams"], list) and isinstance(f["tags"], list), f["id"]
        assert "—" not in f["text"], f["id"]  # no em dashes
    assert sum(len(f["sources"]) > 1 for f in fs) >= 10  # a second (non-Wikipedia) source on the marquee facts
    assert json.loads(B.CARD_FILE.read_text())["verified"] == "2026-12-09"


def test_card_never_trips_another_rationed_bit():
    for f in B.facts():  # a fact going out must never spend (or count as) the milk / indy budgets
        assert not [b for b in rare_bits.BITS if rare_bits.mentions(b, f["text"])], f["id"]


def test_card_pins_a_few_checked_facts():
    by = {f["id"]: f for f in B.facts()}
    assert "49, Stanford 0" in by["rose-chariots"]["text"] and "13 years" in by["rose-chariots"]["text"]
    assert "45 years" in by["cotton-nd-ban"]["text"] and "21-17" in by["cotton-nd-ban"]["text"]
    assert "26-14" in by["gator-wake-first"]["text"] and "7,362" in by["gator-wake-first"]["text"]
    assert "Elk Grove Village" in by["bahamas-elk-grove"]["text"]
    assert "mayonnaise" in by["mayo-dump"]["text"]
    assert len(B.bowls()) >= 40


# ---- names / the ask ------------------------------------------------------------------------------------------

def test_bowl_names_and_aliases():
    assert B.bowls_named("who wins the dukes mayo bowl") == ["Duke's Mayo Bowl"]
    assert B.bowls_named("Pop Tarts bowl line?") == ["Pop-Tarts Bowl"]
    assert B.bowls_named("the Sheraton Hawaiʻi Bowl") == ["Hawaii Bowl"]
    assert B.bowls_named("College Football Playoff Quarterfinal at the Goodyear Cotton Bowl Classic") == ["Cotton Bowl"]
    assert B.bowls_named("the old Outback Bowl") == ["ReliaQuest Bowl"]
    assert "Liberty Bowl" not in B.bowls_named("Liberty Mutual Music City Bowl")
    assert B.bowls_named("is texas bowl eligible", strict=True) == []  # Texas's bowl game, not the Texas Bowl
    assert B.bowls_named("the Texas Bowl is on the 31st", strict=True) == ["Texas Bowl"]


ASKS = ["got any bowl trivia?", "Picky give me a fun fact about the Rose Bowl", "bowl trivia please",
        "why is it called the Duke's Mayo Bowl", "tell me something weird about the Gator Bowl",
        "what's the history of the Sun Bowl", "any obscure bowl facts?", "Gator Bowl origin story?",
        "random fact about the Pop-Tarts Bowl", "deep cut bowl trivia on Notre Dame"]
NOT_ASKS = ["what bowl is Texas in", "when is the Rose Bowl", "who do you like in the Gator Bowl",
            "what's the line on the Pop-Tarts Bowl", "who's playing in the Cotton Bowl", "standings?",
            "what's Notre Dame's bowl record", "how many bowl wins does Alabama have", "toss me the salad bowl lol",
            "trivia night at the bar tonight", "Picky who covers in the Sun Bowl"]


def test_wants_trivia_asks_only():
    for q in ASKS:
        assert B.wants(q), q
    for q in NOT_ASKS:
        assert not B.wants(q), q


def test_router_lane_and_no_stealing():
    import router
    for q in ASKS:
        assert router.fact_intent(q) == ("bowl_trivia", "BOWL_TRIVIA"), q
        assert router.classify(q).lane == "fact" and router.classify(q).kind == "bowl_trivia", q
    for q in NOT_ASKS:
        fi = router.fact_intent(q)
        assert not fi or fi[0] != "bowl_trivia", (q, fi)


# ---- 1) the fact lane -----------------------------------------------------------------------------------------

def _fact_of(reply: str) -> dict:
    hits = [f for f in B.facts() if reply.endswith(f["text"])]
    assert len(hits) == 1, reply
    return hits[0]


def test_answer_is_an_opener_plus_a_card_fact_verbatim():
    fresh()
    with feed():
        for q in ASKS:
            out = B.answer({}, q, rng=random.Random(3), now=NOW)
            f = _fact_of(out)
            assert out in (f"{o} {f['text']}" for o in B.OPENERS) or out.startswith("Nothing in my bowl book"), out
        f = _fact_of(B.answer({}, "fun fact about the Rose Bowl", now=NOW))
        assert f["bowl"] == "Rose Bowl"
        f = _fact_of(B.answer({}, "bowl trivia about BYU", now=NOW))
        assert "BYU" in f["teams"]
        assert B.answer({}, "fun fact about the Rose Bowl ||| earlier reply", now=NOW)  # ctx kinds pass ' ||| '


def test_router_fact_answer_needs_no_league_data():
    import router
    fresh()
    with feed():
        out = router.fact_answer("bowl_trivia", None, "bowl trivia?")  # DB down: the card still answers
        _fact_of(out)
        out = router.fact_answer("bowl_trivia", {"error": "db"}, "fun fact about the Gator Bowl")
        assert _fact_of(out)["bowl"] == "Gator Bowl"


def test_no_repeats_until_the_bowl_runs_out():
    fresh()
    n = len([f for f in B.facts() if f["bowl"] == "Bacardi Bowl"])
    with feed():
        got = [_fact_of(B.answer({}, "Bacardi Bowl trivia", rng=random.Random(i), now=NOW))["id"] for i in range(n)]
        assert len(set(got)) == n, got
        again = _fact_of(B.answer({}, "Bacardi Bowl trivia", now=NOW))["id"]
        assert again == got[0]  # all used: the one heard longest ago


def test_honest_miss_for_a_bowl_the_card_lacks():
    fresh()
    with feed():
        out = B.answer({}, "any trivia on the Puerto Rico Bowl?", now=NOW)
        assert out.startswith("Nothing in my bowl book on the Puerto Rico Bowl. Here is one I do have: "), out
        _fact_of(out)


def test_generic_ask_prefers_todays_then_this_seasons_bowls():
    fresh()
    with feed():
        f = _fact_of(B.answer({}, "bowl trivia?", now=at("2026-12-26 10:00")))
        assert f["bowl"] == "Duke's Mayo Bowl", f  # the only card bowl on the 26th
        f = _fact_of(B.answer({}, "bowl trivia?", now=at("2026-12-25 10:00")))  # no game today: this season's
        assert f["bowl"] in set(B.season_bowls(at("2026-12-25 10:00"), GAMES)), f


def test_lane_off_switch():
    with patch.dict(os.environ, {"PICKY_BOWL_TRIVIA": "0"}):
        import router
        assert B.answer({}, "bowl trivia?") is None
        assert router.fact_intent("bowl trivia?") != ("bowl_trivia", "BOWL_TRIVIA")
        assert B.post_due(at("2026-12-21 09:40"), GAMES) is None
        assert B.tail("ok.", "who you got in the myrtle beach bowl", now=NOW, games=GAMES) == "ok."


def test_fact_reply_adds_no_model_line():
    import picky_brain
    import router

    async def boom(*a, **k):
        raise AssertionError("no model call for a bowl trivia answer")
    st = {"route": router.Route("fact", "bowl_trivia", why="BOWL_TRIVIA"), "ctx": {}, "q": "bowl trivia?"}
    ans = "Deep cut: " + B.facts()[0]["text"]
    with patch.object(picky_brain, "_json_call", boom):
        assert asyncio.run(picky_brain.fact_reply(st, "prefix", ans)) == ans


def test_coach_and_outbox_leave_it_verbatim():
    import group_chat
    import group_outbox
    assert "bowl_trivia" in group_chat.CODE_EXACT
    assert "trivia" in group_outbox.VERBATIM_KINDS
    assert group_outbox._coach_post("trivia", "k", ["x"], ["x"], 280) == ["x"]


# ---- the rail -------------------------------------------------------------------------------------------------

INVENTED = [
    "The Rose Bowl was first played in 1890 in Fresno as a raisin festival.",
    "Fun fact: the Pop-Tarts Bowl trophy is made of solid gold.",
    "Wake Forest won the first Gator Bowl ever, beating Clemson.",
    "The Sun Bowl was originally called the Cactus Bowl.",
    "Indiana won the 2026 Rose Bowl over Georgia.",
    "Back in 1962 the Cotton Bowl was played on ice skates.",
    "The Duke's Mayo Bowl is named after a duke who loved mayo.",
    "The Gator Bowl trophy is an actual stuffed alligator, a tradition since 1950.",
]
SCHEDULE = [
    "Clemson is a 3.5-point favorite over Oklahoma State in the Pop-Tarts Bowl.",
    "The Gator Bowl kicks off at 11 CT today, first bowl game of the day.",
    "Notre Dame plays the winner of Indiana-BYU in the Cotton Bowl on Jan. 1.",
    "Bowl season starts Saturday with the Salute to Veterans Bowl.",
    "The first round of the CFP is Friday, then the winners head to the Orange Bowl and the Sugar Bowl.",
    "Tiebreakers: 1) the Army-Navy pick, if it wasn't already used to set the field, 2) regular season points, 3) other bowl games.",
    "I like Wake Forest in the Rose Bowl, the defense travels.",
]


def test_rail_drops_off_card_bowl_history():
    for s in INVENTED:
        out = B.rail("Indiana by 7. " + s, year=2026)
        assert out == "Indiana by 7.", (s, out)


def test_rail_passes_card_facts_leads_and_schedule_talk():
    for f in B.facts():
        assert B.rail(f["text"], year=2026) == f["text"], f["id"]
        for o in B.OPENERS:
            assert B.rail(f"{o} {f['text']}", year=2026) == f"{o} {f['text']}", f["id"]
        for lead in B.TAIL_LEADS:
            t = f"Clemson by 3. {lead.format(b=f['bowl'])} {f['text']}"
            assert B.rail(t, year=2026) == t, f["id"]
    for s in SCHEDULE:
        assert B.rail(s, year=2026) == s, s


def test_rail_allows_light_rewording_and_same_bowl_combos():
    ok = ["Wake Forest won the very first Gator Bowl, beating South Carolina 26-14.",
          "Woody Hayes hit Clemson's Charlie Bauman in the 1978 Gator Bowl and got fired the next day.",
          "Notre Dame skipped bowls for 45 years, then lost the 1970 Cotton Bowl to Texas 21-17."]
    for s in ok:
        assert B.rail(s, year=2026) == s, s


def test_rail_never_empty_and_member_words_count_as_given():
    out = B.rail("The Rose Bowl was first played in 1890 in Fresno.", year=2026)
    assert out.startswith("Can't back that one up, so here's a real one: ") and _fact_of(out)["bowl"] == "Rose Bowl"
    assert B.rail("Fun fact: the Glorp Bowl was invented in 1901.", year=2026).startswith("Not sure on that")
    q = "is it true the Pop-Tarts Bowl trophy was a toaster that weighed 77 pounds?"
    s = "Yep, the Pop-Tarts Bowl trophy was a working toaster that weighed 77 pounds."
    assert B.rail(s, q=q, year=2026) == s  # on the card; the member's words count as given
    q = "is it true the Pop-Tarts Bowl trophy weighed 300 pounds?"
    s = "Yep, the Pop-Tarts Bowl trophy weighed 300 pounds."
    assert B.rail(s, q=q, year=2026) != s  # a member's number isn't a card number: no confirming it


def test_rail_runs_at_every_member_send_point_and_has_an_off_switch():
    import humanize
    bad = "Texas by 3. The Sun Bowl was originally called the Cactus Bowl."
    assert humanize.reply(bad, "group") == "Texas by 3."
    with patch.dict(os.environ, {"PICKY_BOWL_RAIL": "0"}):
        assert B.rail(bad, year=2026) == bad
    assert B.rail(None) is None and B.rail("") == ""


def test_rail_changes_nothing_without_a_bowl():
    s = "The 1902 Michigan team was the first ever, originally a legend and a tradition."
    assert B.rail(s, year=2026) == s


# ---- 2) the in-passing tail -----------------------------------------------------------------------------------

def test_tail_rationed_season_bowls_only_fresh_facts():
    fresh()
    with feed():
        ans = "Clemson -3.5, I like Clemson."
        out = B.tail(ans, "who you got in the pop tarts bowl", rng=random.Random(1), now=NOW)
        assert out.startswith(ans + " ") and out != ans
        f = _fact_of(out)
        assert f["bowl"] == "Pop-Tarts Bowl"
        assert B.rail(out, year=2026) == out
        assert B.tail(ans, "and the dukes mayo bowl?", now=NOW) == ans  # budget spent (6 h)
        d = json.loads((TMP / "bits.json").read_text())
        d["bowl_tail"] = NOW.timestamp() - 6.5 * 3600  # spent 6.5 h ago
        (TMP / "bits.json").write_text(json.dumps(d))
        assert B.tail(ans, "and the dukes mayo bowl?", now=NOW) != ans  # free again
        fresh()
        assert B.tail(ans, "the Bacardi Bowl was wild", now=NOW) == ans  # defunct: not this season's
        assert B.tail(ans, "Rose Bowl trivia?", now=NOW) == ans  # a trivia ask: the lane answered it
        assert B.tail("", "who you got in the pop tarts bowl", now=NOW) == ""
        assert B.tail(ans, "what's the line", now=NOW) == ans


def test_tail_never_repeats_a_heard_fact():
    fresh()
    with feed():
        n = len([f for f in B.facts() if f["bowl"] == "Duke's Mayo Bowl"])
        seen = set()
        for i in range(n + 1):
            (TMP / "bits.json").unlink(missing_ok=True)
            out = B.tail("ok.", "dukes mayo bowl", rng=random.Random(i), now=NOW)
            if out != "ok.":
                seen.add(_fact_of(out)["id"])
        assert len(seen) == n  # every Mayo fact once, then nothing (fresh only)


def _group(text, team="TG", dm=False, test=False, chat_id="league-guid", extra=None, route=None):
    import group_chat as gc
    import router

    async def nothing(*a, **k):
        return None

    async def jwt(*a, **k):
        return "jwt"

    async def brain(draft, **k):
        return "Clemson -3.5, I like Clemson.", None
    tok = gc.TEST_REQ.set(test)
    try:
        with patch.object(gc.VIEWER, "session", nothing), patch.object(gc.VIEWER, "member_session", jwt), \
                patch.object(gc.VIEWER, "sender", return_value=gc.Sender(handle="+1", team=team, user_id="u")), \
                patch.object(gc, "save_turn", nothing), patch.object(gc, "load_history", return_value=[]), \
                patch.object(gc, "THREAD_RULES", False), patch.object(gc, "coach_on", lambda *a: False), \
                patch.object(gc, "hidden_sides", nothing), patch.object(gc, "extra_group", lambda c: extra), \
                patch.object(gc.router, "classify", return_value=route or router.Route("full", why="no rule")), \
                patch.object(gc.picky_brain, "run", brain), feed():
            return asyncio.run(gc._answer("+1", text, chat_id, dm=dm))
    finally:
        gc.TEST_REQ.reset(tok)


def test_tail_through_the_group_path_group_only():
    import router
    fresh()
    q = "Picky who you got in the Pop-Tarts Bowl"
    assert _group(q, dm=True)["reply"] == "Clemson -3.5, I like Clemson."
    assert _group(q, test=True)["reply"] == "Clemson -3.5, I like Clemson."
    assert _group(q, chat_id="exam-x-1")["reply"] == "Clemson -3.5, I like Clemson."
    assert _group(q, extra={"tag": "pond"})["reply"] == "Clemson -3.5, I like Clemson."
    jb = _group(q, route=router.Route("jailbreak", "", "x"))
    assert not any(f["text"] in (jb["reply"] or "") for f in B.facts())
    out = _group(q)["reply"]
    assert out.startswith("Clemson -3.5, I like Clemson. ") and _fact_of(out)["bowl"] == "Pop-Tarts Bowl", out
    assert _group(q)["reply"] == "Clemson -3.5, I like Clemson."  # rationed


# ---- 3) the game-day post -------------------------------------------------------------------------------------

def test_post_window_once_a_day():
    fresh()
    with feed():
        assert B.post_due(at("2026-12-21 09:00"), GAMES) is None  # before 09:30
        d = B.post_due(at("2026-12-21 09:35"), GAMES, rng=random.Random(0))
        assert d and d["key"] == "bowltrivia:2026-12-21" and d["game"] == "Myrtle Beach Bowl", d
        assert d["text"].startswith("Bowl trivia for today's Myrtle Beach Bowl: ") and len(d["text"]) <= B.POST_MAX
        assert d["expires_s"] == 25 * 60
        assert _fact_of(d["text"])["bowl"] == "Myrtle Beach Bowl"
        assert B.post_due(at("2026-12-21 10:05"), GAMES) is None  # the first kickoff passed
        B.posted(d, at("2026-12-21 09:35").timestamp())
        assert d["fact"] in B.used()
        assert B.post_due(at("2026-12-21 09:50"), GAMES) is None  # spent
        d2 = B.post_due(at("2026-12-22 13:30"), GAMES)  # next day's game: due again
        assert d2 and d2["key"] == "bowltrivia:2026-12-22", d2


def test_post_budget_and_quiet_days():
    fresh()
    with feed():
        assert B.post_due(at("2026-12-13 10:00"), GAMES) is None  # no bowl today
        assert B.post_due(at("2026-12-22 09:40"), GAMES) is None  # Puerto Rico (no facts) at 11 doesn't count
        assert B.post_due(at("2026-12-22 13:30"), GAMES) is not None  # Cure Bowl 16:00: from 13:00
        rare_bits.spend("bowl_post", at("2026-12-22 13:00").timestamp())
        assert B.post_due(at("2026-12-22 13:30"), GAMES) is None  # spent 30 min ago
        fresh()
        d = B.post_due(at("2026-12-19 12:00"), GAMES)  # CFP first round on campus: a fact about its teams
        assert d and d["text"].startswith("Bowl trivia for Boise State vs Texas today: "), d
        assert set(_fact_of(d["text"])["teams"]) & {"Boise State", "Texas"}
        assert B.post_due(at("2026-12-19 10:00"), GAMES) is None  # 14:30 kickoff: from 11:30 (3 h before)


def test_group_posts_tick_queues_once_and_marks_the_fact():
    import group_posts as gp
    fresh()
    calls = []

    def post(kind, texts, key, **kw):
        calls.append((kind, texts, key))
        return "queued" if len(calls) == 1 else "dup"
    done = set()
    with feed(), patch.object(gp.ob, "post", post), patch.object(gp.ob, "done", lambda k: k in done):
        r = gp.tick_bowl_trivia(at("2026-12-26 16:40"))
        assert r == "queued" and calls[0][0] == "trivia" and calls[0][2] == "bowltrivia:2026-12-26", calls
        assert _fact_of(calls[0][1][0])["id"] in B.used()
        assert not rare_bits.available("bowl_post", at("2026-12-26 17:00").timestamp())
        done.add("bowltrivia:2026-12-26")
        assert gp.tick_bowl_trivia(at("2026-12-26 17:00")) is None and len(calls) == 1
    with patch.object(gp.bowl_trivia, "post_due", lambda now: 1 / 0):
        assert gp.tick_bowl_trivia(at("2026-12-26 17:00")) is None  # never breaks the tick


if __name__ == "__main__":
    fails = 0
    for name, fn in list(globals().items()):
        if name.startswith("test_") and callable(fn):
            try:
                fn()
                print(f"ok   {name}")
            except Exception as e:  # noqa: BLE001
                fails += 1
                import traceback
                traceback.print_exc()
                print(f"FAIL {name}: {e!r}")
    print("all green" if not fails else f"{fails} failed")
    sys.exit(1 if fails else 0)
