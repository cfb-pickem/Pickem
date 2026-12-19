"""
Picky's Bowl Trivia (bowl_quiz.py, Charlie 2026-12-09): a live multiple-choice question during every bowl game, one
open at a time, 15 minutes to answer, a reveal with super-short congrats and roasts.
Pins: a valid MC set for every card fact (4 unique options, the answer from the sourced fact), per-bowl coverage of
this season's schedule, the one-open lock with overlapping games, the 15-minute reveal, answer matching (first answer
counts, late ones don't), the line bank (names, length, banned topics, rotation), the rail and the outbox rules.
No model, no network; never the live state.
Run:  ./.venv/bin/python3 -I test_bowl_quiz.py
"""
from __future__ import annotations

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
TMP = Path(tempfile.mkdtemp(prefix="bowlquiz-test-"))
os.environ["PICKY_BITS_STATE"] = str(TMP / "bits.json")
os.environ["PICKY_BOWL_TRIVIA_STATE"] = str(TMP / "bowl.json")
os.environ["PICKY_BOWL_QUIZ_STATE"] = str(TMP / "quiz.json")
os.environ["PICKY_LATE_TRIVIA_BIT"] = str(TMP / "late.json")
os.environ["PICKY_PRIVATE_DIR"] = str(TMP / "private")
os.environ.pop("PICKY_BOWL_TRIVIA", None)
os.environ.pop("PICKY_BOWL_RAIL", None)
import bowl_quiz as Q  # noqa: E402
import bowl_trivia as B  # noqa: E402

CT = B.CT
TEAMS = {"Kevin": "Kevin", "TG": "TG", "Ackbar": "Ackbar", "Blinkstradamus": "Blinky", "DaddyFreeman": "Freeman"}


def at(s: str) -> dt.datetime:
    return dt.datetime.fromisoformat(s).replace(tzinfo=CT)


def g(gid: str, start_ct: str, away: str, home: str, note: str, state="pre") -> dict:
    k = at(start_ct).astimezone(dt.timezone.utc)
    return {"id": gid, "start": k.strftime("%Y-%m-%dT%H:%MZ"), "season_type": 3, "away": {"name": away},
            "home": {"name": home}, "note": note, "state": state, "final": state == "post"}


# this season's postseason schedule as the data feed had it on 2026-12-09 (ESPN notes): every one needs a question
SCHEDULE = [
    "IS4S Salute to Veterans Bowl", "Frisco Football Classic", "TransPerfect San Juan Bowl",
    "CURE Auto Insurance Boca Raton Bowl", "Union Home Mortgage Gasparilla Bowl",
    "College Football Playoff First Round Game", "College Football Playoff First Round Game",
    "College Football Playoff First Round Game", "College Football Playoff First Round Game", "Myrtle Beach Bowl",
    "Famous Idaho Potato Bowl", "Sanders Grossman Law Puerto Rico Bowl", "StaffDNA Cure Bowl",
    "Radiance Technologies Independence Bowl", "AWM New Orleans Bowl", "Lockheed Martin Armed Forces Bowl",
    "San Diego County Credit Union Poinsettia Bowl", "Frisco Bowl", "Isleta New Mexico Bowl", "Sheraton Hawaiʻi Bowl",
    "Bad Boy Mowers Pinstripe Bowl", "Wasabi Fenway Bowl", "Duke's Mayo Bowl", "68 Ventures Bowl", "Cactus Bowl",
    "Freedom Mortgage Military Bowl", "The Onion Holiday Bowl", "JLab Birmingham Bowl", "Pop-Tarts Bowl",
    "Valero Alamo Bowl", "TaxSlayer Gator Bowl", "Liberty Mutual Music City Bowl",
    "College Football Playoff Quarterfinal at the Vrbo Fiesta Bowl", "ReliaQuest Bowl", "Old El Paso Sun Bowl",
    "Las Vegas Bowl", "Kinder's Texas Bowl", "College Football Playoff Quarterfinal at the Goodyear Cotton Bowl Classic",
    "College Football Playoff Quarterfinal at the Chick-fil-A Peach Bowl",
    "College Football Playoff Quarterfinal at the Rose Bowl Presented by Prudential", "Ethos Citrus Bowl",
    "SERVPRO First Responder Bowl", "Snoop Dogg Arizona Bowl", "AutoZone Liberty Bowl",
    "College Football Playoff Semifinal at the Capital One Orange Bowl",
    "College Football Playoff Semifinal at the Allstate Sugar Bowl",
    "College Football Playoff National Championship Presented by AT&T",
]


def fresh():
    for p in (TMP / "bits.json", TMP / "bowl.json", TMP / "quiz.json", TMP / "late.json"):
        p.unlink(missing_ok=True)


def names():
    return patch.object(Q, "member_names", lambda: dict(TEAMS))


class Outbox:
    """A fake group_outbox.post: records every queued text."""

    def __init__(self, result="queued"):
        self.calls, self.result = [], result

    def __call__(self, kind, text, key, expires_s, now):
        self.calls.append({"kind": kind, "text": text, "key": key, "now": now})
        return self.result


def chat_with(qtext: str, ts: float, answers=()) -> callable:
    """A fake chat.db reader: Picky's question at ts, then (who, seconds after, text) answers."""
    rows = [{"rowid": 1, "who": "Picky", "ts": ts, "text": qtext}]
    rows += [{"rowid": i + 2, "who": w, "ts": ts + s, "text": t} for i, (w, s, t) in enumerate(answers)]
    return lambda after: [r for r in rows if r["ts"] >= after - 5]


# ---- the card: a valid multiple-choice set for every fact -----------------------------------------------------

_STOP = B._STOP | {"which", "what", "who", "the", "a", "an"}


def _w(s):
    return {w for w in re.findall(r"[a-z0-9]+", B._norm(s).lower().replace("'s", "")) if w not in _STOP and len(w) > 1}


def test_every_fact_has_a_valid_multiple_choice_set():
    fs = B.facts()
    assert len(fs) >= 110
    for f in fs:
        qz = f.get("quiz")
        assert isinstance(qz, dict) and set(qz) == {"question", "answer", "wrong", "fun"}, f["id"]
        opts = [qz["answer"], *qz["wrong"]]
        assert len(qz["wrong"]) == 3 and all(isinstance(o, str) and o.strip() for o in opts), f["id"]
        assert len({Q._n(o) for o in opts}) == 4, (f["id"], opts)  # 4 different options
        assert qz["question"].rstrip().endswith("?") and 15 <= len(qz["question"]) <= 160, f["id"]
        assert all(len(o) <= 60 for o in opts), (f["id"], opts)
        assert "—" not in json.dumps(qz, ensure_ascii=False), f["id"]  # no em dashes
        assert not re.search(r"\b(not|never)\b.*\?$", qz["question"], re.I) or f["id"] == "rose-arizona-never", f["id"]


def test_the_answer_matches_the_sourced_fact():
    for f in B.facts():
        qz, src = f["quiz"], f["text"] + " " + f["quote"] + " " + f["bowl"]
        nums = set(re.findall(r"\d+", qz["answer"]))
        assert nums <= set(re.findall(r"\d+", src)), (f["id"], qz["answer"])
        aw = _w(qz["answer"]) - {"no"}
        assert not aw or len(aw & _w(src)) / len(aw) >= 0.5, (f["id"], qz["answer"])  # the answer is in the fact
        for w in qz["wrong"]:  # a wrong option is never the fact's own answer said another way
            assert not re.search(rf"\b{re.escape(Q._n(qz['answer']))}\b", Q._n(w)), (f["id"], w)


def test_the_fun_line_is_the_fact_trimmed():
    for f in B.facts():
        fun, src = f["quiz"]["fun"], f["text"] + " " + f["quote"]
        assert 20 <= len(fun) <= 200, (f["id"], len(fun))
        assert set(re.findall(r"\d+", fun)) <= set(re.findall(r"\d+", src)), (f["id"], fun)
        fw = _w(fun)
        assert len(fw & _w(src)) / len(fw) >= 0.75, (f["id"], fun)


def test_question_and_reveal_fit_one_text():
    st = Q.load(at("2026-12-20 12:00"))
    for f in B.facts():
        b = Q.build(f, random.Random(1))
        assert len(b["text"]) <= 450, (f["id"], len(b["text"]))
        assert sorted(b["options"]) == sorted([f["quiz"]["answer"], *f["quiz"]["wrong"]])
        assert b["options"][Q.LETTERS.index(b["letter"])] == f["quiz"]["answer"]
        q = b | {"posted": 0, "deadline": 1}
        rev = Q.reveal_text(q, ["Blinkstradamus", "DaddyFreeman", "Kevin"], ["Ackbar", "TG", "Nugget"], 6, st, 0)
        assert len(rev) <= 450, (f["id"], len(rev))
        assert rev.startswith(f"Answer: {b['letter']}) {f['quiz']['answer']}. {f['quiz']['fun']}")


def test_letters_are_shuffled():
    f = B.facts()[0]
    letters = {Q.build(f, random.Random(i))["letter"] for i in range(40)}
    assert letters == set("ABCD")


# ---- coverage: every bowl this season -------------------------------------------------------------------------

def test_every_bowl_on_this_seasons_schedule_has_a_question():
    need: dict[str, int] = {}
    for note in SCHEDULE:
        b = Q.quiz_bowl({"note": note})
        assert b, f"no card bowl for {note!r}"
        need[b] = need.get(b, 0) + 1
    have: dict[str, int] = {}
    for f in Q.quiz_facts():
        have[f["bowl"]] = have.get(f["bowl"], 0) + 1
    for b, n in need.items():  # one fresh question per game (the 4 CFP first-round games need 4)
        assert have.get(b, 0) >= n, (b, have.get(b, 0), n)
    assert need["CFP First Round"] == 4 and have["CFP First Round"] >= 5


def test_live_feed_games_all_covered():
    games = B.feed_games()
    if not games:
        print("  (no data feed cache here: skipped)")
        return
    now = at("2026-12-10 12:00")
    for gm in Q.season_games(games, now):
        if Q.ended(gm):
            continue
        assert Q.game_cands(gm, Q.load(now)), (gm.get("note"), gm.get("away"), gm.get("home"))


def test_new_bowls_are_named():
    assert B.bowls_named("TransPerfect San Juan Bowl") == ["San Juan Bowl"]
    assert B.bowls_named("CURE Auto Insurance Boca Raton Bowl") == ["Boca Raton Bowl"]
    assert B.bowls_named("Frisco Football Classic") == ["Frisco Football Classic"]
    assert B.bowls_named("Frisco Bowl") == ["Frisco Bowl"]
    assert B.bowls_named("Liberty Mutual Music City Bowl") == ["Music City Bowl"]
    assert B.bowls_named("College Football Playoff First Round Game") == ["CFP First Round"]
    assert B.bowls_named("College Football Playoff National Championship Presented by AT&T") == ["CFP National Championship"]
    assert B.bowls_named("Sanders Grossman Law Puerto Rico Bowl") == ["Puerto Rico Bowl"]


# ---- the schedule and the one-open lock -----------------------------------------------------------------------

DAY = [  # CFP first round Saturday: three games overlap
    g("cfp1", "2026-12-19 11:00", "Iowa", "Tennessee", "College Football Playoff First Round Game"),
    g("cfp2", "2026-12-19 11:05", "Boise State", "Texas", "College Football Playoff First Round Game"),
    g("rose", "2027-01-01 15:00", "TBD", "Wake Forest", "College Football Playoff Quarterfinal at the Rose Bowl Presented by Prudential"),
]


def live(games, *ids, state="in"):
    return [dict(x, state=state, final=state == "post") if x["id"] in ids else x for x in games]


def test_nothing_before_kickoff_or_before_its_live():
    fresh()
    ob = Outbox()
    assert Q.tick(at("2026-12-19 10:30"), DAY, read=lambda a: [], post=ob) == "idle"
    assert Q.tick(at("2026-12-19 11:20"), DAY, read=lambda a: [], post=ob) == "idle"  # feed still says pre
    assert Q.tick(at("2026-12-19 11:05"), live(DAY, "cfp1"), read=lambda a: [], post=ob) == "idle"  # < kickoff + 8
    assert not ob.calls


def test_one_open_at_a_time_with_overlapping_games():
    fresh()
    ob = Outbox()
    games = live(DAY, "cfp1", "cfp2")
    t0 = at("2026-12-19 11:15")
    assert Q.tick(t0, games, read=lambda a: [], post=ob) == "asked"
    assert len(ob.calls) == 1 and ob.calls[0]["key"] == "bowlquiz:cfp1" and ob.calls[0]["kind"] == "trivia_q"
    st = Q.load(t0)
    assert st["open"]["game"] == "cfp1" and st["open"]["bowl"] == "CFP First Round"
    qtext = ob.calls[0]["text"]
    read = chat_with(qtext, t0.timestamp() + 40)
    # cfp2 is live too, but the lock holds it: no second question while the first is open
    for m in (1, 5, 10, 14):
        r = Q.tick(t0 + dt.timedelta(minutes=m), games, read=read, post=ob)
        assert r in ("posted", "open"), r
        assert len(ob.calls) == 1
    assert Q.ask("bowl trivia?", t0 + dt.timedelta(minutes=6), games).startswith("One at a time.")
    assert len(ob.calls) == 1
    # reveal at posted + 15 min, then the gap, then cfp2's question
    assert Q.tick(t0 + dt.timedelta(minutes=15, seconds=50), games, read=read, post=ob) == "revealed"
    assert ob.calls[-1]["kind"] == "trivia_reveal" and ob.calls[-1]["key"] == "bowlquiz-reveal:gcfp1"
    assert Q.tick(t0 + dt.timedelta(minutes=16, seconds=30), games, read=read, post=ob) == "gap"
    assert Q.tick(t0 + dt.timedelta(minutes=18), games, read=read, post=ob) == "asked"
    assert ob.calls[-1]["key"] == "bowlquiz:cfp2"
    f1, f2 = (Q.load(t0)["games"][x]["fact"] for x in ("cfp1", "cfp2"))
    assert f1 != f2  # never the same fact twice


def test_a_queued_game_that_ends_first_is_dropped():
    fresh()
    ob = Outbox()
    t0 = at("2026-12-19 11:15")
    games = live(DAY, "cfp1", "cfp2")
    Q.tick(t0, games, read=lambda a: [], post=ob)
    read = chat_with(ob.calls[0]["text"], t0.timestamp() + 30)
    Q.tick(t0 + dt.timedelta(minutes=1), games, read=read, post=ob)
    ended = live(live(DAY, "cfp1"), "cfp2", state="post")  # cfp2 ends while cfp1's question is open
    assert Q.tick(t0 + dt.timedelta(minutes=16), ended, read=read, post=ob) == "revealed"
    assert Q.tick(t0 + dt.timedelta(minutes=19), ended, read=read, post=ob) == "idle"
    st = Q.load(t0)
    assert st["games"]["cfp2"]["status"] == "dropped"
    assert [c["key"] for c in ob.calls] == ["bowlquiz:cfp1", "bowlquiz-reveal:gcfp1"]


def test_one_question_per_game_and_none_after_it_ends():
    fresh()
    ob = Outbox()
    t0 = at("2027-01-01 15:20")
    games = live(DAY, "rose")
    assert Q.tick(t0, games, read=lambda a: [], post=ob) == "asked"
    read = chat_with(ob.calls[0]["text"], t0.timestamp() + 20)
    Q.tick(t0 + dt.timedelta(minutes=1), games, read=read, post=ob)
    Q.tick(t0 + dt.timedelta(minutes=17), games, read=read, post=ob)
    assert Q.tick(t0 + dt.timedelta(minutes=40), games, read=read, post=ob) == "idle"  # still live: no second one
    assert len(ob.calls) == 2


def test_undelivered_question_frees_the_lock():
    fresh()
    ob = Outbox()
    t0 = at("2026-12-19 11:15")
    games = live(DAY, "cfp1", "cfp2")
    Q.tick(t0, games, read=lambda a: [], post=ob)
    with patch.object(Q, "delivered_at", lambda key: None):
        assert Q.tick(t0 + dt.timedelta(minutes=5), games, read=lambda a: [], post=ob) == "waiting-delivery"
        assert Q.tick(t0 + dt.timedelta(minutes=11), games, read=lambda a: [], post=ob) == "dropped-undelivered"
    assert Q.load(t0)["open"] is None


def test_delivered_row_is_the_fallback_when_chat_db_is_unreadable():
    fresh()
    ob = Outbox()
    t0 = at("2026-12-19 11:15")
    games = live(DAY, "cfp1")
    Q.tick(t0, games, read=lambda a: None, post=ob)
    sent = t0.timestamp() + 25
    with patch.object(Q, "delivered_at", lambda key: sent if key == "bowlquiz:cfp1" else None):
        assert Q.tick(t0 + dt.timedelta(minutes=1), games, read=lambda a: None, post=ob) == "posted"
    assert Q.load(t0)["open"]["deadline"] == sent + 15 * 60
    assert Q.tick(t0 + dt.timedelta(minutes=16), games, read=lambda a: None, post=ob) == "revealed"
    rev = ob.calls[-1]["text"]
    assert rev.startswith("Answer: ") and "\n" not in rev  # can't see answers: no names, no made-up winners


def test_paused_holds_without_using_the_game():
    fresh()
    ob = Outbox("paused")
    t0 = at("2026-12-19 11:15")
    assert Q.tick(t0, live(DAY, "cfp1"), read=lambda a: [], post=ob) == "paused"
    assert Q.load(t0)["open"] is None and "cfp1" not in Q.load(t0)["games"]


def test_whole_season_never_repeats_a_fact():
    fresh()
    ob = Outbox()
    games = [g(f"s{i}", "2026-12-20 12:00", "A", "B", n) for i, n in enumerate(SCHEDULE)]
    t = at("2026-12-20 12:10")
    for i in range(len(SCHEDULE)):
        gs = live(games, f"s{i}")
        assert Q.tick(t, gs, read=lambda a: [], post=ob) == "asked", SCHEDULE[i]
        read = chat_with(ob.calls[-1]["text"], t.timestamp() + 10)
        Q.tick(t + dt.timedelta(minutes=1), gs, read=read, post=ob)
        assert Q.tick(t + dt.timedelta(minutes=16), gs, read=read, post=ob) == "revealed"
        t += dt.timedelta(minutes=20)
    st = Q.load(t)
    facts = [v["fact"] for v in st["games"].values() if v["status"] == "asked"]
    assert len(facts) == len(SCHEDULE) == len(set(facts))
    for v, note in zip((st["games"][f"s{i}"] for i in range(len(SCHEDULE))), SCHEDULE):
        assert v["bowl"] == Q.quiz_bowl({"note": note})  # each question is about THAT game's bowl


def test_new_season_starts_fresh():
    fresh()
    st = Q.load(at("2026-12-20 12:00"))
    st["facts"]["rose-chariots"] = 1.0
    st["games"]["x"] = {"status": "asked"}
    Q.save(st)
    assert "rose-chariots" in Q.load(at("2027-01-05 12:00"))["facts"]  # same season (2026)
    nxt = Q.load(at("2027-12-20 12:00"))
    assert nxt["season"] == 2027 and not nxt["facts"] and not nxt["games"]


# ---- the 15-minute reveal and answer matching -----------------------------------------------------------------

def test_parse_answer():
    opts = ["Arlington, Texas", "Atlanta, Georgia", "Glendale, Arizona", "Los Angeles"]
    yes = {"B": "B", "b": "B", "C!": "C", "d.": "D", "(a)": "A", "A) Arlington": "A", "@Picky B": "B",
           "going with C": "C", "I'll say d": "D", "it's A": "A", "Final answer: B": "B", "b is the answer": "B",
           "B for sure": "B", "Arlington, Texas": "A", "los angeles?": "D", "pickempicky@gmail.com c": "C"}
    for t, want in yes.items():
        assert Q.parse_answer(t, opts) == want, (t, Q.parse_answer(t, opts))
    for t in ("a lot of people miss this", "Dude no way", "Bowl season baby", "lol", "", "can't wait for the game",
              "Atlanta or Glendale, not sure", "I think it's a trick question", "Cool"):
        assert Q.parse_answer(t, opts) is None, t


def _open_q(t0, fid="rose-1942-only", seed=3):
    f = B.facts_by_id()[fid]
    b = Q.build(f, random.Random(seed))
    return b | {"qid": "t", "posted": t0, "deadline": t0 + 900}


def test_grade_first_answer_counts_and_late_ones_dont():
    t0 = at("2026-12-20 12:00").timestamp()
    q = _open_q(t0)
    right_l = q["letter"]
    wrong_l = next(x for x in "ABCD" if x != right_l)
    msgs = [
        {"who": "Kevin", "ts": t0 + 30, "text": right_l},
        {"who": "Kevin", "ts": t0 + 60, "text": wrong_l},          # changed his mind: first answer stands
        {"who": "TG", "ts": t0 + 100, "text": wrong_l},
        {"who": "TG", "ts": t0 + 120, "text": right_l},            # too late to fix it
        {"who": "Ackbar", "ts": t0 + 200, "text": "lol what"},     # not an answer
        {"who": "Ackbar", "ts": t0 + 300, "text": right_l.lower()},
        {"who": "Blinkstradamus", "ts": t0 + 901, "text": right_l},  # after the 15 minutes: ignored
        {"who": "DaddyFreeman", "ts": t0 + 50, "text": right_l, "reaction": "liked"},  # a tapback isn't an answer
        {"who": "a guest", "ts": t0 + 40, "text": right_l},        # not a league member
        {"who": "Picky", "ts": t0 + 1, "text": right_l},
    ]
    with names():
        right, wrong, n = Q.grade(msgs, q)
    assert right == ["Kevin", "Ackbar"] and wrong == ["TG"] and n == 3, (right, wrong, n)


def test_reveal_waits_the_full_15_minutes_then_names_people():
    fresh()
    ob = Outbox()
    t0 = at("2027-01-01 15:20")
    games = live(DAY, "rose")
    with names():
        Q.tick(t0, games, read=lambda a: [], post=ob)
        st = Q.load(t0)
        right_l = st["open"]["letter"]
        wrong_l = next(x for x in "ABCD" if x != right_l)
        landed = t0.timestamp() + 45
        read = chat_with(ob.calls[0]["text"], landed, [("Kevin", 60, right_l), ("TG", 120, wrong_l),
                                                      ("Blinkstradamus", 899, right_l), ("Ackbar", 905, right_l)])
        assert Q.tick(t0 + dt.timedelta(minutes=1), games, read=read, post=ob) == "posted"
        assert Q.load(t0)["open"]["deadline"] == landed + 900
        just_before = dt.datetime.fromtimestamp(landed + 899, CT)
        assert Q.tick(just_before, games, read=read, post=ob) == "open"
        assert len(ob.calls) == 1
        assert Q.tick(dt.datetime.fromtimestamp(landed + 900, CT), games, read=read, post=ob) == "revealed"
    rev = ob.calls[-1]["text"].split("\n")
    assert len(rev) == 3, rev
    assert rev[0].startswith(f"Answer: {right_l}) ")
    assert "Kevin" in rev[1] and "Blinky" in rev[1] and "TG" not in rev[1] and "Ackbar" not in rev[1]
    assert "TG" in rev[2] and "Kevin" not in rev[2] and "Ackbar" not in rev[2]  # Ackbar was late: not named at all
    h = Q.load(t0)["history"][-1]
    assert h["right"] == ["Kevin", "Blinky"] and h["wrong"] == ["TG"]


def test_reveal_nobody_and_sweep_lines():
    st = Q.load(at("2026-12-20 12:00"))
    q = _open_q(0)
    none = Q.reveal_text(q, [], [], 0, st, 0, random.Random(1)).split("\n")
    assert len(none) == 2 and none[1] in Q.NOBODY
    sweep = Q.reveal_text(q, ["Kevin", "TG"], [], 2, st, 0, random.Random(1)).split("\n")
    assert len(sweep) == 3 and "Kevin and TG" in sweep[1] and sweep[2] in Q.SWEEP
    solo = Q.reveal_text(q, ["Kevin"], [], 1, st, 0, random.Random(1)).split("\n")
    assert len(solo) == 2 and "Kevin" in solo[1]
    allwrong = Q.reveal_text(q, [], ["Kevin", "TG", "Ackbar"], 3, st, 0, random.Random(1)).split("\n")
    assert len(allwrong) == 2 and "Kevin, TG and Ackbar" in allwrong[1]


# ---- the line bank --------------------------------------------------------------------------------------------

BANNED = re.compile(r"\b(ugly|good-looking|fat|bald|weight|hair|face|wife|husband|girlfriend|mom|mother|dad|father|kids?|"
                    r"family|jobs?|work|boss|fired|unemployed|money|broke|poor|cheap|salary|rent|health|sick|doctor|"
                    r"hospital|diet|age|old man|drunk|divorce\w*|dead|die)\b", re.I)


def test_every_line_is_super_short_and_safe():
    for bank, lines in Q.BANKS.items():
        assert len(lines) >= 5, bank
        assert len(set(lines)) == len(lines), bank
        for ln in lines:
            words = ln.replace("{names}", "X").split()
            assert len(words) <= 10, (bank, ln, len(words))
            assert not BANNED.search(ln), (bank, ln)
            assert "—" not in ln
            assert ("{names}" in ln) == (bank in ("congrats", "roast", "charlie_congrats", "charlie_miss")), (bank, ln)
    assert len(Q.CONGRATS) >= 12 and len(Q.ROAST) >= 12


def test_lines_name_the_right_people():
    st = Q.load(at("2026-12-20 12:00"))
    for i in range(30):
        c = Q.line("congrats", st, i * 86400 * 4, random.Random(i), names=Q.join_names(["Kevin", "TG"]))
        r = Q.line("roast", st, i * 86400 * 4, random.Random(i), names="Ackbar")
        assert "Kevin and TG" in c and "Ackbar" not in c
        assert "Ackbar" in r and "Kevin" not in r


def test_lines_dont_repeat_within_three_days():
    st = {"lines": {}}
    now = at("2026-12-20 12:00").timestamp()
    used = []
    for i in range(len(Q.ROAST)):  # one reveal every 2 hours: every roast line once before any comes back
        used.append(Q.line("roast", st, now + i * 7200, random.Random(i), names="X"))
    assert len(set(used)) == len(Q.ROAST)
    again = Q.line("roast", st, now + len(Q.ROAST) * 7200, random.Random(99), names="X")
    assert again == used[0]  # all used inside 3 days: the one used longest ago


def test_join_names():
    assert Q.join_names(["A"]) == "A" and Q.join_names(["A", "B"]) == "A and B"
    assert Q.join_names(["A", "B", "C"]) == "A, B and C" and Q.join_names(["A", "A"]) == "A"


# ---- on demand ------------------------------------------------------------------------------------------------

def test_ask_opens_one_and_the_tick_reveals_it():
    fresh()
    ob = Outbox()
    t0 = at("2026-12-13 20:00")
    reply = Q.ask("@Picky bowl trivia?", t0, DAY, rng=random.Random(2))
    assert reply.startswith("Picky's Bowl Trivia, ") and reply.endswith(Q.FOOTER), reply
    st = Q.load(t0)
    assert st["open"]["via"] == "ask" and st["open"]["deadline"] == t0.timestamp() + 900
    assert Q.ask("another one", t0 + dt.timedelta(minutes=3), DAY).startswith("One at a time.")
    assert Q.tick(t0 + dt.timedelta(minutes=10), DAY, read=lambda a: [], post=ob) == "open"
    # never seen landing: a minute of slack, the clock starts when it was sent, not when it was written (12-15)
    assert Q.tick(t0 + dt.timedelta(minutes=15), DAY, read=lambda a: [], post=ob) == "open"
    assert Q.tick(t0 + dt.timedelta(minutes=16), DAY, read=lambda a: [], post=ob) == "revealed"
    assert ob.calls[0]["kind"] == "trivia_reveal" and ob.calls[0]["key"].startswith("bowlquiz-reveal:a")


def test_ask_clock_starts_when_the_question_landed():
    fresh()
    ob = Outbox()
    t0 = at("2026-12-13 20:00")
    text = Q.ask("@Picky bowl trivia?", t0, DAY, rng=random.Random(2))
    read = chat_with(text, t0.timestamp() + 240)  # the send was stuck for 4 minutes
    assert Q.tick(t0 + dt.timedelta(minutes=5), DAY, read=read, post=ob) == "open"
    for m in (15, 16, 18.9):
        assert Q.tick(t0 + dt.timedelta(minutes=m), DAY, read=read, post=ob) == "open", m
    assert Q.tick(t0 + dt.timedelta(minutes=19), DAY, read=read, post=ob) == "revealed" and len(ob.calls) == 1


def test_ask_prefers_the_named_bowl_and_keeps_game_questions_in_reserve():
    fresh()
    t0 = at("2026-12-13 20:00")
    r = Q.ask("bowl trivia about the Sun Bowl", t0, DAY, rng=random.Random(0))
    assert "Sun Bowl edition" in r, r
    fresh()
    games = [g(f"r{i}", "2026-12-19 11:00", "A", "B", "College Football Playoff First Round Game") for i in range(5)]
    st = Q.load(t0)
    assert "CFP First Round" in Q.reserved(st, games, t0)  # 5 games ahead, 5 facts: none to spare
    r = Q.ask("cfp first round trivia", t0, games, rng=random.Random(0))
    assert "CFP first round" not in r, r


def test_ack_only_while_open_and_only_for_answers():
    fresh()
    t0 = at("2026-12-13 20:00")
    assert Q.ack("B", t0) is None  # nothing open
    Q.ask("bowl trivia?", t0, DAY, rng=random.Random(2))
    assert Q.ack("B", t0 + dt.timedelta(minutes=2)).startswith("Locked in. Answer at ")
    assert Q.ack("who wins today", t0 + dt.timedelta(minutes=2)) is None
    assert Q.ack("B", t0 + dt.timedelta(minutes=16)) is None


def test_off_switch():
    fresh()
    with patch.dict(os.environ, {"PICKY_BOWL_TRIVIA": "0"}):
        assert Q.tick(at("2026-12-19 11:15"), live(DAY, "cfp1"), read=lambda a: [], post=Outbox()) == "off"
        assert Q.ask("bowl trivia?", at("2026-12-13 20:00"), DAY) is None


# ---- the rail, humanize and the outbox ------------------------------------------------------------------------

def test_quiz_texts_pass_the_rail_and_humanize_untouched():
    import humanize
    st = Q.load(at("2026-12-20 12:00"))
    for i, f in enumerate(B.facts()):
        b = Q.build(f, random.Random(i))
        q = b | {"posted": 0, "deadline": 1}
        rev = Q.reveal_text(q, ["Kevin"], ["TG"], 2, st, i * 86400 * 5, random.Random(i))
        for t in (b["text"], rev, "One at a time. This one's still open, answer drops at 7:45 pm.\n" + b["text"]):
            assert B.rail(t, year=2026) == t, (f["id"], B.rail(t, year=2026))
            assert humanize.reply(t, "group") == t, (f["id"], humanize.reply(t, "group"))
            assert humanize.texts([t], "outbox:trivia_q") == [t], f["id"]


def test_rail_still_blocks_made_up_quiz_text():
    fake = ("Picky's Bowl Trivia, Rose Bowl edition:\nThe first Rose Bowl in 1890 was played in Fresno as a raisin "
            "festival. Who won?\nA) Michigan\nB) Stanford\nC) Fresno\nD) USC\nReply A, B, C or D. Answer in 15 min.")
    out = B.rail(fake, year=2026)
    assert "1890" not in out and "Fresno as a raisin" not in out, out
    assert not B.in_quiz("The Rose Bowl was first played in 1890 in Fresno.")
    assert B.in_quiz("B) The 1962 Gotham Bowl") and B.in_quiz("Answer: C) The 1962 Gotham Bowl")


def test_outbox_quiz_kinds_skip_cap_and_coach_and_fit_one_long_text():
    import group_outbox as ob
    ob._write_private(ob.CONFIG_FILE, json.dumps({"group_guid": "any;+;g", "dry_run": False}))
    for i in range(6):  # a full day of other posts: the cap is hit
        ob.log_event("queued", kind="recap", key=f"x{i}", texts=["x"])
    with patch.object(ob.voice, "maybe_clip", lambda *a, **k: None):
        assert ob.post("announce", ["hello"], "cap-test") == "capped"
        text = max((Q.build(f, random.Random(0))["text"] for f in B.facts()), key=len)
        assert len(text) > 280
        assert ob.post("trivia_q", [text], "bowlquiz:test") == "queued"
        item = json.loads(sorted(ob.OUTBOX.glob("*.json"))[-1].read_text())
        assert item["texts"] == [text]  # verbatim, not clipped to 280, not rewritten
        assert ob.post("trivia_reveal", ["Answer: A) x. y"], "bowlquiz-reveal:test") == "queued"
    assert ob.limits("trivia_q") == (450, 1) and ob._coach_post("trivia_q", "k", ["x"], ["x"], 450) == ["x"]
    assert ob._posts_last_day() == 6  # the quiz posts don't use up the daily cap


def test_group_chat_quiz_scope():
    import group_chat as gc
    import router
    trivia = router.Route("fact", "bowl_trivia", why="BOWL_TRIVIA")
    other = router.Route("banter", "insult", why="x")
    with patch.object(gc.group_outbox, "config", lambda: {"group_guid": "any;+;league"}), \
            patch.object(gc.bowl_quiz, "ask", lambda q: "ASK"), patch.object(gc.bowl_quiz, "ack", lambda q: "ACK"):
        assert gc.bowl_quiz_reply("bowl trivia?", trivia, "group", None, "any;+;league") == "ASK"
        assert gc.bowl_quiz_reply("B", other, "group", None, "any;+;league") == "ACK"
        assert gc.bowl_quiz_reply("bowl trivia?", trivia, "dm", None, "any;+;league") is None
        assert gc.bowl_quiz_reply("bowl trivia?", trivia, "group", {"tag": "pond"}, "any;+;league") is None
        assert gc.bowl_quiz_reply("bowl trivia?", trivia, "group", None, "exam-1") is None
        tok = gc.TEST_REQ.set(True)
        try:
            assert gc.bowl_quiz_reply("bowl trivia?", trivia, "group", None, "any;+;league") is None
        finally:
            gc.TEST_REQ.reset(tok)
    with patch.object(gc.group_outbox, "config", lambda: {"group_guid": "any;+;league"}), \
            patch.object(gc.bowl_quiz, "ask", lambda q: 1 / 0):
        assert gc.bowl_quiz_reply("bowl trivia?", trivia, "group", None, "any;+;league") is None  # fails open


def test_demo_runs_without_saving():
    fresh()
    out = Q.demo(at("2026-12-19 08:00"), DAY)
    assert "Picky's Bowl Trivia, CFP first round edition:" in out and "--- sample reveal ---" in out, out
    assert not Q.STATE.exists()


# ---- DMs (12-09): one recipient -> the reveal is the reply to the first answer; never the brain ----------------

def _dm_open(teams=("TG",), t0=None):
    t0 = t0 or at("2026-12-09 18:45")
    sent = []
    with names():
        out = Q.dm_send(list(teams), t0, DAY, post=lambda team, text, key, exp, now: sent.append((team, text, key)) or "queued",
                        rng=random.Random(3))
    return t0, out, sent, Q.load(t0)["dms"]


def test_dm_single_recipient_reveals_on_first_answer():
    fresh()
    t0, out, sent, dms = _dm_open(("TG", "DaddyFreeman"))
    assert out == {"TG": "queued", "DaddyFreeman": "queued"} and len(sent) == 2
    assert sent[0][1] == sent[1][1] and "Reply A, B, C or D" in sent[0][1]  # one question, each DMed on their own
    o = dms["TG"]
    wrong = next(x for x in "ABCD" if x != o["letter"])
    fun = B.facts_by_id()[o["fact"]]["quiz"]["fun"]
    with names():
        r = Q.dm_answer("TG", wrong, t0 + dt.timedelta(minutes=2), rng=random.Random(1))  # 2 min in, not 15
    head, tail = r.split("\n")
    assert head == f"Answer: {o['letter']}) {o['options'][Q.LETTERS.index(o['letter'])]}. {fun}", head
    assert tail in [ln.format(names="TG") for ln in Q.ROAST] and len(tail.split()) <= 10
    with names():
        assert Q.dm_answer("TG", o["letter"], t0 + dt.timedelta(minutes=3)) == "Already locked in."  # first counts
        right = Q.dm_answer("DaddyFreeman", f"going with {o['letter']}", t0 + dt.timedelta(minutes=4),
                            rng=random.Random(2))
    assert right.split("\n")[1] in [ln.format(names="Freeman") for ln in Q.CONGRATS]
    st = Q.load(t0)
    assert st["dms"]["TG"]["answer"] == wrong and st["dms"]["DaddyFreeman"]["answer"] == o["letter"]
    assert st["open"] is None  # a DM question never holds the group's one-open lock


def test_dm_non_answers_and_no_question_pass_through():
    fresh()
    with names():
        assert Q.dm_answer("TG", "A", at("2026-12-09 18:47")) is None  # no DM question for him
    t0, *_ = _dm_open(("TG",))
    with names():
        assert Q.dm_answer("TG", "who wins tonight?", t0 + dt.timedelta(minutes=1)) is None
        assert Q.dm_answer("Kevin Culligan", "A", t0 + dt.timedelta(minutes=1)) is None  # not his question
        assert Q.dm_answer(None, "A", t0 + dt.timedelta(minutes=1)) is None


def test_dm_timeout_reveals_with_a_jab_and_late_answers_stay_out_of_the_brain():
    fresh()
    t0, _, _, dms = _dm_open(("TG",))
    o = dms["TG"]
    posts = []
    post = lambda team, text, key, exp, now: posts.append((team, text, key)) or "queued"  # noqa: E731
    with names():
        assert Q.dm_tick(t0 + dt.timedelta(minutes=14), post=post) == 0
        assert Q.dm_tick(t0 + dt.timedelta(minutes=15, seconds=1), post=post, rng=random.Random(4)) == 1
        assert Q.dm_tick(t0 + dt.timedelta(minutes=16), post=post) == 0  # once
        late = Q.dm_answer("TG", "A", t0 + dt.timedelta(minutes=20))
    assert posts[0][1].split("\n")[1] in Q.DM_NOBODY and posts[0][2].startswith("bowlquiz-dm-reveal:")
    assert late == "Too late, that one's closed."  # the tick already sent him the answer: never twice
    with names():
        Q.dm_tick(t0 + dt.timedelta(hours=7), post=post)
        assert "TG" not in Q.load(t0)["dms"]
        assert Q.dm_answer("TG", "A", t0 + dt.timedelta(hours=7)) is None  # long gone: a plain DM again


def test_dm_send_skips_a_member_with_one_open():
    fresh()
    t0, *_ = _dm_open(("TG",))
    with names():
        out = Q.dm_send(["TG"], t0 + dt.timedelta(minutes=1), DAY, post=lambda *a: "queued", rng=random.Random(5))
    assert out == {"TG": "open"}


def test_charlie_never_roasted_in_dm_or_group_reveals():
    fresh()
    t0, _, _, dms = _dm_open(("Chuck P",))
    o = dms["Chuck P"]
    wrong = next(x for x in "ABCD" if x != o["letter"])
    tm = dict(TEAMS, **{"Chuck P": "Charlie"})
    with patch.object(Q, "member_names", lambda: tm), patch.object(Q, "is_charlie", lambda t: t == "Chuck P"):
        miss = Q.dm_answer("Chuck P", wrong, t0 + dt.timedelta(minutes=1), rng=random.Random(1)).split("\n")[1]
        assert miss in [ln.format(names="Charlie") for ln in Q.CHARLIE_MISS], miss
        st = Q.load(t0)
        q = _open_q(0)
        for i in range(12):  # group: Charlie wrong next to others -> others roasted, Charlie gets the gentle line
            out = Q.reveal_text(q, ["Kevin"], ["TG", "Charlie"], 3, st, i * 86400 * 4, random.Random(i)).split("\n")
            assert out[1] in [ln.format(names="Kevin") for ln in Q.CONGRATS]
            assert out[2] in [ln.format(names="TG") for ln in Q.ROAST] and "Charlie" not in out[2]
            assert out[3] in [ln.format(names="Charlie") for ln in Q.CHARLIE_MISS]
            right = Q.reveal_text(q, ["Charlie", "Kevin"], [], 2, st, i * 86400 * 4, random.Random(i)).split("\n")
            assert right[1] in [ln.format(names="Charlie and Kevin") for ln in Q.CHARLIE_CONGRATS]
        for t in range(3):
            st = {"lines": {}}
            o2 = dict(o, answer=None, revealed=None)
            line = Q._dm_reveal(o2, "Chuck P", None, st, 0, random.Random(t)).split("\n")[1]
            assert line in Q.CHARLIE_NOBODY


def test_sidecar_dm_answer_never_reaches_the_brain():
    import asyncio
    import group_chat as gc
    fresh()
    t0, _, _, dms = _dm_open(("TG",), t0=dt.datetime.now(CT))
    brain = []

    async def fake_brain(*a, **k):
        brain.append(a)
        return {"reply": "BRAIN", "image": None, "mode": "dm"}

    async def no_save(*a, **k):
        return None

    with names(), patch.object(gc.group_outbox, "member_handles", lambda: {"+14105550123": "TG"}), \
            patch.object(gc, "_answer", fake_brain), patch.object(gc, "_raw_answer", fake_brain), \
            patch.object(gc, "picky_claude_raw", lambda: True), patch.object(gc, "save_turn", no_save):
        out = asyncio.run(gc.answer("+14105550123", "A", chat_id="any;-;+14105550123", dm=True))
        assert out["lane"] == "bowl_quiz" and out["reply"].startswith("Answer: ") and not brain, (out, brain)
        again = asyncio.run(gc.answer("+14105550123", "B", chat_id="any;-;+14105550123", dm=True))
        assert again["reply"] == "Already locked in." and not brain
        plain = asyncio.run(gc.answer("+14105550123", "who's in first?", chat_id="any;-;+14105550123", dm=True))
        assert plain["reply"] == "BRAIN" and len(brain) == 1  # a non-answer goes to the brain as always
        group = asyncio.run(gc.answer("+14105550123", "@Picky A", chat_id="any;+;league", dm=False))
        assert group["reply"] == "BRAIN"  # the league group keeps its own path (15-min window)
        tok = gc.TEST_REQ.set(True)
        try:
            fresh()
            _dm_open(("TG",), t0=dt.datetime.now(CT))
            assert asyncio.run(gc.answer("+14105550123", "A", chat_id="x", dm=True))["reply"] == "BRAIN"  # test asks
        finally:
            gc.TEST_REQ.reset(tok)
    with patch.object(gc.group_outbox, "member_handles", lambda: {"+14105550123": "TG"}), \
            patch.object(gc.bowl_quiz, "dm_answer", lambda *a, **k: 1 / 0):
        assert asyncio.run(gc.bowl_quiz_dm("+14105550123", "A", "x")) is None  # fails open


# ---- one reveal per question per recipient (12-09: TG's DM answer revealed at 6:54, a one-off script tried again at
# 7:00) ------------------------------------------------------------------------------------------------------------

def _answer_texts(o, texts):
    ans = f"{o['letter']}) {o['options'][Q.LETTERS.index(o['letter'])]}"
    return [t for t in texts if t and ans in t]


def test_every_dm_reveal_path_checks_the_one_record():
    fresh()
    t0, _, _, dms = _dm_open(("TG",))
    o = dms["TG"]
    posts = []
    post = lambda team, text, key, exp, now: posts.append(text) or "queued"  # noqa: E731
    with names():
        first = Q.dm_answer("TG", "A", t0 + dt.timedelta(minutes=9), rng=random.Random(1))  # the sidecar's reveal
        assert Q.dm_tick(t0 + dt.timedelta(minutes=15, seconds=5), post=post) == 0
        assert Q.reveal_dm("TG", "my bad", t0 + dt.timedelta(minutes=15, seconds=6), post=post) == "already-revealed"
        assert Q.dm_answer("TG", "B", t0 + dt.timedelta(minutes=16)) == "Already locked in."
    assert len(_answer_texts(o, [first] + posts)) == 1 and not posts
    assert list(Q.load(t0)["revealed"]) == [f"{o['fact']}|TG"]


def test_a_manual_reveal_blocks_the_answer_and_the_tick():
    fresh()
    t0, _, _, dms = _dm_open(("TG",))
    o = dms["TG"]
    posts = []
    post = lambda team, text, key, exp, now: posts.append((text, key)) or "queued"  # noqa: E731
    with names():
        assert Q.reveal_dm("TG", "My bad, here you go:", t0 + dt.timedelta(minutes=3), post=post,
                           rng=random.Random(1)) == "queued"
        assert Q.reveal_dm("TG", "", t0 + dt.timedelta(minutes=4), post=post) == "already-revealed"
        late = Q.dm_answer("TG", "A", t0 + dt.timedelta(minutes=5))
        assert Q.dm_tick(t0 + dt.timedelta(minutes=16), post=post) == 0
    assert late == "Too late, that one's closed." and len(posts) == 1
    assert posts[0][0].startswith("My bad, here you go:\nAnswer: ") and posts[0][1] == f"bowlquiz-dm-reveal:{o['fact']}:TG"
    assert Q.reveal_dm("Kevin", "", t0, post=post) == "no-question"


def test_an_answer_past_the_deadline_before_the_tick_is_the_one_reveal():
    fresh()
    t0, _, _, dms = _dm_open(("TG",))
    o = dms["TG"]
    posts = []
    post = lambda team, text, key, exp, now: posts.append(text) or "queued"  # noqa: E731
    with names():
        late = Q.dm_answer("TG", "A", t0 + dt.timedelta(minutes=15, seconds=20))  # tick hasn't run yet
        assert Q.dm_tick(t0 + dt.timedelta(minutes=15, seconds=40), post=post) == 0
        again = Q.dm_answer("TG", "B", t0 + dt.timedelta(minutes=17))
    assert late.startswith("Too late, that one's closed. It was " + o["letter"] + ")") and not posts
    assert again == "Too late, that one's closed."


def test_legacy_revealed_flag_without_a_record_still_counts():
    fresh()
    t0, *_ = _dm_open(("TG",))
    with Q.locked():  # tonight's live state: "revealed" set on the DM entry, no ledger row
        st = Q.load(t0)
        st["dms"]["TG"]["revealed"] = (t0 + dt.timedelta(minutes=9)).timestamp()
        st["revealed"] = {}
        Q.save(st)
    posts = []
    post = lambda *a: posts.append(a) or "queued"  # noqa: E731
    with names():
        assert Q.reveal_dm("TG", "", t0 + dt.timedelta(minutes=10), post=post) == "already-revealed"
        assert Q.dm_answer("TG", "A", t0 + dt.timedelta(minutes=10)) == "Too late, that one's closed."
        assert Q.dm_tick(t0 + dt.timedelta(minutes=16), post=post) == 0
    assert not posts


def test_group_reveal_claims_the_group_record_once():
    fresh()
    t0 = at("2026-12-20 12:00")
    with names():
        Q.ask("", t0, DAY, rng=random.Random(2))
    q = Q.load(t0)["open"]
    with Q.locked():  # some other path already revealed this question to the group
        st = Q.load(t0)
        Q._claim(st, q["fact"], "group", "other", t0.timestamp())
        Q.save(st)
    posts = []
    with names():
        r = Q.tick(t0 + dt.timedelta(minutes=16), DAY, read=lambda after: [], post=lambda *a: posts.append(a) or "queued")
    st = Q.load(t0)
    assert r == "revealed" and not posts and st["open"] is None
    assert st["history"][-1]["how"] == "revealed:already-revealed"


def _race(roles, at_min):
    """Separate processes (the sidecar and the LaunchAgent are), released together, each running one reveal path
    for TG. Returns every text that would reach TG: the outbox posts plus dm_answer's reply (the sidecar sends it)."""
    import subprocess
    fresh()
    t0, _, _, dms = _dm_open(("TG",))
    when = (t0 + dt.timedelta(minutes=at_min)).isoformat()
    out, go, child = TMP / "race.jsonl", TMP / "race.go", TMP / "race_child.py"
    out.unlink(missing_ok=True)
    go.unlink(missing_ok=True)
    child.write_text(
        "import datetime as dt, json, os, sys, time\n"
        f"sys.path.insert(0, {str(Path(__file__).resolve().parent)!r})\n"
        "import bowl_quiz as Q\n"
        "Q.member_names = lambda: {'TG': 'TG'}\n"
        "role, when, out, go = sys.argv[1:5]\n"
        "now = dt.datetime.fromisoformat(when)\n"
        "def emit(t):\n"
        "    fd = os.open(out, os.O_WRONLY | os.O_CREAT | os.O_APPEND)\n"
        "    os.write(fd, (json.dumps({'by': role, 'text': t}) + '\\n').encode()); os.close(fd)\n"
        "post = lambda team, text, key, exp, now: emit(text) or 'queued'\n"
        "print('ready', flush=True)\n"
        "while not os.path.exists(go): time.sleep(0.0005)\n"
        "if role == 'answer': emit(Q.dm_answer('TG', 'A', now))\n"
        "elif role == 'tick': Q.dm_tick(now, post=post)\n"
        "elif role == 'manual': Q.reveal_dm('TG', '', now, post=post)\n")
    env = dict(os.environ, PYTHONDONTWRITEBYTECODE="1")
    ps = [subprocess.Popen([sys.executable, str(child), r, when, str(out), str(go)], stdout=subprocess.PIPE, text=True,
                           env=env) for r in roles]
    for p in ps:
        assert p.stdout.readline().strip() == "ready"
    go.touch()
    for p in ps:
        assert p.wait(60) == 0
    texts = [json.loads(ln)["text"] for ln in out.read_text().splitlines()]
    return dms["TG"], texts


def test_two_reveal_paths_racing_for_one_recipient_send_exactly_one_answer():
    for roles, at_min in ((("answer", "tick"), 15.5), (("answer", "manual"), 2), (("tick", "manual"), 15.5),
                          (("answer", "tick", "manual", "tick", "manual"), 15.5)):
        for _ in range(2):
            o, texts = _race(roles, at_min)
            assert len(_answer_texts(o, texts)) == 1, (roles, texts)


# ---- the 15-minute hold (Charlie 12-15: "wait 15 mins to answer his own trivia Qs in the group") ---------------

T0 = at("2026-12-15 16:38")
INCIDENT = ("The Salute to Veterans Bowl MVP award is named after Ken Stabler, the Hall of Fame QB who grew up in "
            "Montgomery, Alabama. So the answer is A) Ken Stabler. And Ackbar, picking only favorites? Picking against "
            "Iowa has you 1-3. go back to hiding behind favorites")  # his real 4:40 reply, 83 s after the question


def _hold_open(fid="veterans-camellia", t0=T0, landed=True, via="game", seed=3):
    """A group question queued at t0 and (landed) seen in the chat right then, saved like the tick saves it."""
    fresh()
    b = Q.build(B.facts_by_id()[fid], random.Random(seed))
    ts = t0.timestamp()
    st = Q.load(t0)
    st["open"] = b | {"qid": "gx", "game": "x", "via": via, "key": "bowlquiz:x", "created": ts,
                      "posted": ts if landed else None, "deadline": ts + 900 if landed else None}
    Q.save(st)
    return st["open"]


def mins(m, t0=T0):
    return t0 + dt.timedelta(minutes=m)


def _right(o):
    return o["options"][Q.LETTERS.index(o["letter"])]


def test_hold_cuts_the_real_early_answer():
    _hold_open()
    out = Q.hold(INCIDENT, ". What are the odds I pick only favorites?", mins(2))
    assert out == "And Ackbar, picking only favorites? Picking against Iowa has you 1-3. go back to hiding behind favorites", out


def test_hold_runs_the_full_15_minutes_then_stops():
    o = _hold_open()
    leak = f"The answer is {o['letter']}) {_right(o)}."
    for m in (0, 1, 7, 14.99):
        assert Q.hold(leak, "", mins(m)) == "Not touching the trivia till 4:53 pm. Ask me again after.", m
    assert Q.hold(leak, "", mins(15.5)) == Q.CLOSED  # the 15 minutes are up but the reveal isn't out yet
    assert Q.hold(leak, "", mins(21)) == leak and Q.held(mins(21)) is None  # and it can't jam if the tick dies
    fresh()
    assert Q.hold(leak, "", mins(1)) == leak  # nothing open: every reply passes


def test_hold_covers_a_question_still_on_its_way():
    o = _hold_open(landed=False)  # queued, the watcher hasn't sent it yet
    assert _right(o) not in Q.hold(f"It's {_right(o)}.", "", mins(1))
    assert Q.held(mins(24)) and not Q.held(mins(31))  # and can't jam forever if the tick dies


def test_hold_survives_a_restart():
    import subprocess
    o = _hold_open(t0=dt.datetime.now(CT))
    code = ("import sys; sys.path.insert(0, sys.argv[1]); import bowl_quiz as Q; "
            "print(Q.hold(sys.argv[2])); print(Q.early('whats the answer?')); print(Q.seal([{'text': Q.load()['open']['text']}]))")
    p = subprocess.run([sys.executable, "-I", "-c", code, str(HERE), f"The answer is {_right(o)}."],
                       capture_output=True, text=True, env=dict(os.environ))
    assert p.returncode == 0, p.stderr
    held, early, sealed = p.stdout.strip().split("\n")
    assert held.startswith("Not touching the trivia till ") and _right(o) not in p.stdout and sealed == "[]", p.stdout
    assert Q._hm(Q.hold_until(o)) in early
    # and the reveal: every tick is a new process reading the same file, so it still waits
    ob, now = Outbox(), dt.datetime.fromtimestamp(o["posted"], CT)
    read = chat_with(o["text"], o["posted"])
    assert Q.tick(now + dt.timedelta(minutes=14, seconds=59), [], read=read, post=ob) == "open" and not ob.calls
    assert Q.tick(now + dt.timedelta(minutes=15), [], read=read, post=ob) == "revealed"


def test_hold_every_card_answer_every_way_he_might_say_it():
    for f in Q.quiz_facts():
        o = _hold_open(f["id"])
        ans, qz = _right(o), f["quiz"]
        for said in (f"The answer is {o['letter']}) {ans}.", f"It's {o['letter']}.", f"Trivia answer: {ans}",
                     f"{qz['question']} {ans}, easy."):
            for q in ("", "what's the trivia answer?"):
                out = Q.hold("Iowa is a 3 point dog. " + said, q, mins(5))
                body = out.replace("Iowa is a 3 point dog.", "").strip()
                assert not body or (ans not in body and not Q._LETTER_CLAIM.search(body)), (f["id"], said, q, out)
        out = Q.hold(qz["fun"], "what's the trivia answer?", mins(5))
        assert not Q._says(ans, Q._n(out)), (f["id"], out)


def test_hold_leaves_ordinary_talk_alone():
    talk = ["You're 30-30, sitting 10th all by yourself.", "Texas -8.5 is the play, Georgia covers too.",
            "Picks lock Friday at 7pm.", "Three of you are tied at 41-27.", "That line is a lock. It's a trap game.",
            "The answer is no, Kevin.", "Iowa won 24-21 and you still missed it.", "It's A lot of points."]
    for f in Q.quiz_facts():
        _hold_open(f["id"])
        for t in talk:
            assert Q.hold(t, "who covers tonight?", mins(5)) == t, (f["id"], t)


def test_early_asks_get_a_code_answer_and_guesses_stay_guesses():
    o = _hold_open()
    for q in ("what's the answer?", "@Picky just tell us the answer", "answer?", "give me a hint", "is it B?",
              "is it Bart Starr or Ken Stabler?", "did I get it right?", "who is the MVP award named after in Montgomery?"):
        r = Q.early(q, mins(3))
        assert r and "4:53 pm" in r and not any(x in r for x in o["options"]), (q, r)
        assert Q.early(q, mins(16)) == Q.CLOSED and Q.early(q, mins(21)) is None, q
    for q in ("who wins tonight?", "What are the odds I pick only favorites?", "what's your answer to my trade?",
              "how do I get more funds?", "what's the line on the Salute to Veterans Bowl?", "is that right?"):
        assert Q.early(q, mins(3)) is None, q
    assert Q.ack("B", mins(3)) == "Locked in. Answer at 4:53 pm."  # a guess still just gets its receipt
    assert Q.ack("Bart Starr", mins(3)) == Q.ack("Ken Stabler", mins(3))  # right or wrong, the same receipt


def test_the_model_never_sees_the_open_question():
    o = _hold_open()
    rows = [{"from_me": 1, "text": o["text"]}, {"handle": "+1", "text": "B"}, {"handle": "+1", "text": "Ken Stabler"},
            {"handle": "+2", "text": "who you got tonight"}]
    assert Q.seal(rows, mins(2)) == rows[3:]
    assert Q.seal(rows, mins(21)) == rows and Q.seal(None, mins(2)) is None
    turns = [{"role": "user", "content": "bowl trivia?"}, {"role": "assistant", "content": o["text"]}]
    sealed = Q.seal_turns(turns, mins(2))
    assert len(sealed) == 2 and not any(x in sealed[1]["content"] for x in o["options"])
    assert turns[1]["content"] == o["text"] and Q.seal_turns(turns, mins(21)) == turns


def test_hold_lasts_until_the_reveal_is_in_the_group():
    """The real 12-15 minute: deadline 4:53:41, TG texts 4:53:56, the tick reveals 4:54:27, delivered 4:54:45."""
    o = _hold_open()
    rows = [{"from_me": 1, "text": o["text"]}, {"handle": "+1", "text": "A"}]
    tg = "Picky Ken stabler is one of 2 Super Bowl winning QBs who was left handed. Can you name the other?"
    young = "Steve Young, won it with the 49ers."
    assert Q.early(tg, mins(15.2)) is None  # a real question about something else: the brain answers it
    assert Q.seal(rows, mins(15.2)) == []  # without seeing the question or anyone's guess
    assert Q.hold(young, tg, mins(15.2)) == young
    out = []
    with patch.object(Q, "delivered_at", lambda key: out and key == "bowlquiz-reveal:gx"):
        assert Q.tick(mins(15.8), [], read=chat_with(o["text"], T0.timestamp()), post=Outbox()) == "revealed"
        assert Q.load(T0)["open"] is None and Q.seal(rows, mins(16)) == []  # queued, not in the chat yet
        out.append(1)
        assert Q.seal(rows, mins(16.1)) == rows and Q.held(mins(16.1)) is None


def test_a_famous_steve_is_not_our_steve():
    """12-15: 'Steve Drolet Young, won it with the 49ers' (Steve: 'Keep me out of this picky')."""
    import router
    n = {"Steve Drolet": "Steve", "Chuck P": "Charlie", "Liam Bryson": "Liam"}
    for s in ("Steve Young, won it with the 49ers.", "Steve Sarkisian's offense stalls", "ask Charlie Weis"):
        assert router.nick_names(s, n) == s, s
    assert router.nick_names("Steve, you missed. Nice one, Charlie", n) == "Steve Drolet, you missed. Nice one, Chuck P"
    assert router.nick_names("Steve Texas is the play. Liam You lost", n) == "Steve Drolet Texas is the play. Liam Bryson You lost"
    assert router.nick_names("Steve Drolet is 2-2", n) == "Steve Drolet is 2-2"


def test_facts_members_caught_are_fixed():
    f = B.facts_by_id()
    assert "Johnny Williams" in f["veterans-camellia"]["quiz"]["fun"]  # TG, 12-15: renamed, Starr was the first name
    assert "was first named after" in f["veterans-camellia"]["quiz"]["question"]
    assert "one of three" not in f["fenway-payout"]["text"]  # the San Juan Bowl is in a ballpark too this year


def test_hold_at_the_sidecar_send_points():
    from fastapi.testclient import TestClient
    import group_chat as gc
    o = _hold_open(t0=dt.datetime.now(CT))
    leak, seen, guid = f"So the answer is {o['letter']}) {_right(o)}. You're 1-3, Ackbar.", [], "any;+;league"
    lane = {"lane": "fact:search"}

    async def fake(handle, text, chat_id="", dm=False, allowlisted=False, recent=None, web=None):
        seen.append(recent)
        return {"reply": leak, "image": None, "mode": "dm" if dm else "group", **lane}

    async def ready():
        return None

    item = {"id": "1", "kind": "announce", "texts": [leak], "audio": "x.m4a"}
    c, h = TestClient(gc.app), {"x-picky-group-secret": "s"}
    with patch.object(gc, "SECRET", "s"), patch.object(gc, "answer", fake), patch.object(gc, "line_rail_ready", ready), \
            patch.object(gc.group_outbox, "config", lambda: {"group_guid": guid}), \
            patch.object(gc.maintenance, "active", lambda: False), patch.object(gc.beef, "target", lambda x: None), \
            patch.object(gc.callbacks, "hook", lambda *a, **k: None), patch.object(gc.VIEWER, "sender", lambda x: gc.Sender(handle=x)), \
            patch.object(gc.group_outbox, "next_item", lambda **k: dict(item)):
        body = {"handle": "+1", "text": "@Picky odds I pick favorites?", "chat": guid, "recent": [{"from_me": 1, "text": o["text"]}]}
        assert c.post("/group", json=body, headers=h).json()["reply"] == "You're 1-3, Ackbar."
        assert seen == [[]]  # and the brain wasn't shown the question
        assert c.post("/group", json=dict(body, dm=True, chat="dm"), headers=h).json()["reply"] == "You're 1-3, Ackbar."
        lane["lane"] = "bowl_quiz"  # the quiz's own code-written reply (a DM reveal, the question itself) goes as is
        assert c.post("/group", json=dict(body, dm=True, chat="dm"), headers=h).json()["reply"] == leak
        got = c.post("/outbox", json={}, headers=h).json()["item"]
        assert got["texts"] == ["You're 1-3, Ackbar."] and "audio" not in got  # a scheduled group post
        item.update(kind="trivia_q", texts=[o["text"]])
        assert c.post("/outbox", json={}, headers=h).json()["item"]["texts"] == [o["text"]]


def test_questions_only_state_numbers_from_the_card():
    by_bowl: dict = {}
    for f in B.facts():
        by_bowl[f["bowl"]] = by_bowl.get(f["bowl"], "") + f" {f['text']} {f['quote']} {f['bowl']}"
    for f in B.facts():
        nums = set(re.findall(r"\d+", f["quiz"]["question"]))
        assert nums <= set(re.findall(r"\d+", by_bowl[f["bowl"]])), (f["id"], f["quiz"]["question"])


def test_a_question_never_gives_its_own_answer():
    for f in B.facts():
        assert not Q._says(f["quiz"]["answer"], Q._n(f["quiz"]["question"])), f["id"]


def test_late_answer_bit_fires_once_after_the_reveal_then_disarms():
    fresh()
    line = "The armed line, as written, with a comma, an apostrophe's and a period."
    Q.late_arm("DaddyFreeman", line)
    Q.rare_bits._write(Q.LATE, Q.late_bit() | {"armed_at": 0}, 1)  # armed before these fake (2027) texts
    ob = Outbox()
    t0 = at("2027-01-01 15:20")
    games = live(DAY, "rose")
    with names():
        Q.tick(t0, games, read=lambda a: [], post=ob)
        st = Q.load(t0)
        right_l, qid = st["open"]["letter"], st["open"]["qid"]
        landed = t0.timestamp() + 45
        rev_at = landed + 960
        rows = [("DaddyFreeman", 100, right_l),              # on time: graded, no bit
                ("DaddyFreeman", 930, right_l),              # after the deadline, before the reveal landed: no bit
                ("Kevin", 1000, right_l),                    # someone else late: no bit
                ("DaddyFreeman", 1010, "lol that was rigged"),  # not an answer: no bit
                ("DaddyFreeman", 1100, f"@Picky {right_l}")]   # late answer after the reveal: the bit
        read = chat_with(ob.calls[0]["text"], landed, rows[:2])
        Q.tick(t0 + dt.timedelta(minutes=1), games, read=read, post=ob)
        reveal = dt.datetime.fromtimestamp(landed + 900, CT)
        with patch.object(Q, "delivered_at", lambda k: None):
            assert Q.tick(reveal, games, read=read, post=ob) == "revealed"
            assert Q.late_tick(reveal, read=read, post=ob) == "no-reveal"   # reveal not out yet
        n = len(ob.calls)
        with patch.object(Q, "delivered_at", lambda k: rev_at if k == f"bowlquiz-reveal:{qid}" else None):
            read = chat_with(ob.calls[0]["text"], landed, rows[:4])
            at_ = dt.datetime.fromtimestamp(landed + 1050, CT)
            assert Q.late_tick(at_, read=read, post=ob) == "waiting" and len(ob.calls) == n
            assert not Q.late_pending("DaddyFreeman", "lol that was rigged", at_)
            assert not Q.late_pending("Kevin", right_l, at_)
            assert Q.late_pending("DaddyFreeman", right_l, at_)   # the sidecar stays quiet on '@Picky B'
            read = chat_with(ob.calls[0]["text"], landed, rows)
            at_ = dt.datetime.fromtimestamp(landed + 1120, CT)
            assert Q.late_tick(at_, read=read, post=ob) == "fired"
            assert ob.calls[-1]["kind"] == "trivia_late" and ob.calls[-1]["text"] == line
            assert len(ob.calls) == n + 1
            assert Q.late_tick(at_, read=read, post=ob) == "unarmed" and len(ob.calls) == n + 1  # once only
            assert not Q.late_pending("DaddyFreeman", right_l, at_)
    b = Q.late_bit()
    assert b["armed"] is False and b["qid"] == qid and b["fired_at"]


def test_late_answer_bit_window_closes_on_the_next_question():
    fresh()
    Q.late_arm("DaddyFreeman", "x")
    now = at("2027-01-01 16:00")
    t = now.timestamp()
    st = Q.load(now)
    st["revealing"] = {"qid": "a", "options": ["Rose", "Sugar", "Orange", "Cotton"], "reveal_at": t}
    assert Q._late_window(st, t + 500) and not Q._late_window(st, t - 1)
    assert not Q._late_window(st, t + Q.LATE_MAX_H * 3600 + 1)
    st["open"] = {"qid": "b"}
    assert not Q._late_window(st, t + 500)
    import group_outbox
    assert Q.LATE_KIND in group_outbox.QUIZ_KINDS and Q.LATE_KIND in group_outbox.VERBATIM_KINDS
    # a late answer sent before it was armed never counts ("next time")
    Q.rare_bits._write(Q.LATE, Q.late_bit() | {"armed_at": t + 200}, 1)
    st["open"] = None
    Q.save(st)
    ob = Outbox()
    then = dt.datetime.fromtimestamp(t + 300, CT)
    old = lambda after: [{"rowid": 9, "who": "DaddyFreeman", "ts": t + 100, "text": "B"}]  # noqa: E731
    assert Q.late_tick(then, read=old, post=ob) == "waiting" and not ob.calls
    new = lambda after: [{"rowid": 10, "who": "DaddyFreeman", "ts": t + 250, "text": "B"}]  # noqa: E731
    assert Q.late_tick(then, read=new, post=ob) == "fired" and len(ob.calls) == 1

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
