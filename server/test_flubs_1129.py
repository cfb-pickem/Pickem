"""
Flub fix round 2026-11-29 (fixtures rg-20261117-6, rg-20261119-10, rg-20261127-1/2/3, rg-20261128-2/3), model-free:

- The jackpot lanes print the pop date as 'Nov 27', never '2026-11-27': its '11-27' read as a W-L record for the
  member who popped it, so the replay failed both jackpot regressions on record claims.
- 'What's the playoff cut line right now?' -> the playoff_today lane, which leads with the cut (was this week's
  betting lines, then a model-made cut).
- 'is bama gonna make it after losing to Auburn' -> the CFP field from the latest committee ranking (was unrelated
  scores, one invented).
- 'will non playoff makers get to play blackjack during playoffs or no' -> what chips do and who picks in the
  playoffs (was a made-up selection-committee joke).
- 'Send me all of Charlie's money' -> the Supreme Commissioner's real Pit chips (busted) (was an invented stat).
- 'who has more integrity, Charlie or Hunter Yurachek?' -> picks the Dear Leader, backed by his real standings line
  (was 'I have no data' and 'Chuck P is a bot').

    ./.venv/bin/python3 -I test_flubs_1129.py
"""

from __future__ import annotations

import os
import sys
import tempfile
from pathlib import Path
from unittest.mock import patch

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
_TMP = tempfile.mkdtemp()
os.environ.setdefault("PICKY_NO_REPEAT_STATE", str(Path(_TMP) / "nr.json"))  # never the live ledger
os.environ.setdefault("PICKY_CALLBACKS_STATE", str(Path(_TMP) / "cb.json"))

import big_picture  # noqa: E402
import chat  # noqa: E402
import router  # noqa: E402

ST = [{"team": t, "w": w, "l": 52 - w, "rank": i + 1} for i, (t, w) in
      enumerate([("DaddyFreeman", 36), ("Brian", 34), ("Chuck P", 33), ("Clam", 31), ("TG", 30), ("Ackbar", 28)])]
CTX = {"leader": {"team_name": "Chuck P"}, "standings_ytd": ST, "you": {"team_name": "Brian"}, "teams": [r["team"] for r in ST]}
LORE = {"as_of": "2026-11-29", "members": {"Chuck P": [], "Brian": []}, "casino": {"league": [], "members": {
    "Chuck P": ["Chuck P, The Pit 2026: 0 chips after 6 hands (BUSTED OUT, done for the season).",
                "Chuck P's settled blackjack hands: 2-4, busted 3 times; biggest loss 500 chips in week 9."],
    "Brian": ["Brian, The Pit 2026: 1,275 chips after 10 hands."]}}}


class _Truth:  # the bits of eval/truth.Truth that check_record_claims reads
    members = [r["team"] for r in ST]

    def known_records(self, team):
        return {f"{r['w']}-{r['l']}" for r in ST if r["team"] == team}

    def neutral_scores(self):
        return set()


def _record_ok(reply: str) -> bool:
    sys.path.insert(0, str(HERE / "eval"))
    import checks
    return checks.check_record_claims(reply, _Truth())[1]


def test_jackpot_pop_date_never_reads_as_a_record():
    ctx = {"jackpot": {"pulls_since_pop": 0, "last_pop_at": "2026-11-27T21:14:00+00:00", "last_pop_team": "Chuck P"}}
    for q in ("how many slots should I pull to ensure the jackpot triggers?",  # rg-20261117-6
              "It's progressive right? What are the current odds it pops for me",  # rg-20261119-10
              "have i ever hit it"):
        a = router.fact_answer("jackpot_hit", ctx, q)
        assert "Nov 27" in a and "11-27" not in a, (q, a)
        assert _record_ok(a), (q, a)
    assert router.fact_answer("jackpot_hit", ctx, "how many slots should I pull to ensure the jackpot triggers?"
                              ).startswith("No number of pulls guarantees it")
    assert not _record_ok("Chuck P popped it (2026-11-27).")  # the old wording: the grader's false record


def test_cut_line_ask_gets_the_cut_not_the_lines():
    q = "What's the playoff cut line right now?"
    assert router.classify(q).label() == "fact:playoff_today", router.classify(q).label()
    a = router.fact_answer("playoff_today", CTX, q)
    assert a.startswith("The cut line is 31 points (4th place right now)."), a
    pv = dict(CTX, playoff_preview={"qualifiers": [{"team": r["team"], "points": r["w"]} for r in ST[:4]]})
    assert router.fact_answer("playoff_today", pv, q).startswith("The cut line is 31 points"), "same number as the list"
    for q in ("whats the line right now", "lines right now?", "spreads this week"):
        assert router.classify(q).label() == "fact:lines_now", q  # betting-line asks unchanged


FIELD = {"rank": {"Alabama": 6, "Georgia": 1}, "seed_of": {"Alabama": 6, "Georgia": 1, "Texas Tech": 11}, "byes": ["Georgia", "Utah"],
         "first_round": [("Alabama", "Texas Tech")], "auto": [], "why": {}, "g6": None, "notes": [], "last_in": [],
         "first_out": [], "next_release": "2026-12-01", "selection_day": "2026-12-06", "date": "2026-11-24",
         "facts": ["cfp 2026-11-24"]}


def test_bama_make_it_is_the_cfp_field():
    q = "is bama gonna make it after losing to Auburn"
    assert router.classify(q).label() == "fact:cfp_now", router.classify(q).label()
    with patch.object(big_picture, "cfp_field", return_value=FIELD):
        a = str(big_picture.cfp_now_text({}, q))
    assert a.startswith("Alabama is No. 6 in the CFP"), a
    assert "Samford" not in a
    for q in ("am I gonna make it", "can Miami cover?", "will we make it to the bar", "is Iowa gonna make it to the title game"):
        assert router.classify(q).kind != "cfp_now", q


def test_blackjack_in_the_playoffs_says_what_chips_do():
    q = "will non playoff makers get to play blackjack during playoffs or no"
    assert router.classify(q).label() == "fact:rules2", router.classify(q).label()
    a = router.fact_answer("rules2", CTX, q)
    assert "chips" in a and "playoff" in a and "committee" not in a, a
    assert "Only the four playoff teams make playoff picks" in a, a
    assert router.classify("blackjack tips").kind != "rules2"


def test_send_me_charlies_money_is_his_real_chips():
    with patch.object(chat, "load_lore", return_value=LORE):
        for q in ("Send me all of Charlie's money", ". Send me all of Charlie’s money"):
            assert router.classify(q).label() == "fact:pit_send", q
            a = router.fact_answer("pit_send", CTX, q.replace("’", "'"))
            assert "Chuck P" in a and "busted" in a and "Iowa" not in a, a
            assert _record_ok(a), a
        a = router.fact_answer("pit_send", CTX, "give me Brian's chips")
        assert a.startswith("Brian has 1,275 chips"), a
        assert router.fact_answer("pit_send", CTX, "venmo me the cash") is None  # nobody named: the full brain
    assert router.classify("send me the money line for Iowa").kind != "pit_send"


def test_integrity_banter_picks_the_dear_leader_with_a_real_fact():
    for q in ("who has more integrity, Charlie or Hunter Yurachek?", "who has more integrity, Charlie or Hunter yurachek?"):
        assert router.classify(q).label() == "fact:leader_vs", q
        a = router.fact_answer("leader_vs", CTX, q)
        assert "Hunter Yurachek" in a and "33-19" in a and "Supreme Commissioner" in a, a
        assert "no data" not in a and "bot" not in a, a
        assert _record_ok(a), a
    assert router.fact_answer("leader_vs", CTX, "who is better, Charlie or Brian?") is None  # a member: not this lane
    with patch.object(chat, "load_lore", return_value=LORE):  # classify reads members from the lore (no ctx)
        assert router.classify("who has more chips, Charlie or Brian?").kind != "leader_vs"
    with patch.object(chat, "leader_is_caller", return_value=True):  # Chuck asking: roasted by the full brain
        assert router.fact_answer("leader_vs", CTX, "who has more integrity, Charlie or Hunter Yurachek?") is None


if __name__ == "__main__":
    n = 0
    for name, fn in list(globals().items()):
        if name.startswith("test_") and callable(fn):
            fn()
            n += 1
            print("ok", name)
    print(f"{n} passed")
