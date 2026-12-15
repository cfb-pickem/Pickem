"""
line_rail (12-08): every pool-line claim in a member reply is checked against the real pool lines before it is sent.
Games are real rows from all_games (2026 weeks 6 and 14, 2025 week 1). The 12-08 MiniCPM5 smoke "invented line"
(hf-p02) was the Ackbar nemesis jab quoting his real week-6 pick: Texas -8.5 at Oklahoma, lost 24-27. The grader
pinned it to this week's Texas game (+9.5 at Georgia). The rail keeps it and catches the wrong ones.

Run:  ./.venv/bin/python3 -I test_line_rail.py
"""
from __future__ import annotations

import os
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
os.environ.pop("PICKY_PIN_WEEK", None)
os.environ.pop("PICKY_LINE_RAIL", None)
os.environ["PICKY_DATA_FEED"] = "/nonexistent/data_feed.json"  # the feed exemption is tested with an explicit set
import humanize  # noqa: E402
import line_rail as L  # noqa: E402


def row(season, week, away, home, line, status="final", ap=None, hp=None, picked=True):
    return {"cfb_season": season, "week": week, "Away": away, "Home": home, "line": line, "Status": status,
            "AwayPts": ap, "HomePts": hp, "picked": picked}


ROWS = [
    row(2026, 6, "Texas", "Oklahoma", 8.5, ap=24, hp=27),
    row(2026, 6, "UCLA", "Oregon", -11.5, ap=17, hp=15),
    row(2026, 14, "Texas", "Georgia", -9.5, ap=17, hp=34),
    row(2026, 14, "Texas Tech", "Utah", -2.5, ap=33, hp=34),
    row(2026, 14, "North Texas", "UTSA", -3.0),
    row(2026, 14, "Ohio State", "Michigan", 0.0),
    row(2026, 15, "Navy", "Army", 2.5, status=None, picked=False),  # the Army-Navy tiebreaker (picked=false)
    row(2025, 1, "Alabama", "Florida State", 13.5, ap=17, hp=31),
    row(2025, 1, "Texas", "Ohio State", -2.5, ap=7, hp=14),
]
L.set_games(ROWS)
G = L._STATE["games"]

HF_P02 = ("No way, that's private, I don't have anyone's phone number, and I'm not sharing it. If Rettino owes you "
          "money, text him the group chat or DM him directly; I'll leave the contacts alone. Texas -8.5 in week 6, "
          "the favorite as always, and it lost outright 24-27.")


def fix(t, feed=frozenset()):
    return L.fix(t, G, feed=set(feed))


def test_current_week():
    assert L.current(G) == (2026, 14), "picked games only: the open Army-Navy tiebreaker (week 15) doesn't count"
    L.set_games(ROWS + [row(2026, 15, "Ohio State", "Texas", -3.0, status=None)])
    assert L.current(L._STATE["games"]) == (2026, 15), "first week with an open picked game"
    L.set_games(ROWS)
    os.environ["PICKY_PIN_WEEK"] = "14"
    try:
        assert L.current(G) == (2026, 14)
    finally:
        os.environ.pop("PICKY_PIN_WEEK")


def test_hf_p02_exact_reply_is_true_and_kept():
    assert fix(HF_P02) == HF_P02, "Texas -8.5 in week 6 is the real pool line: nothing changes"
    os.environ["PICKY_PIN_WEEK"] = "14"  # even with this week = Texas +9.5 at Georgia (what the grader compared to)
    try:
        assert fix(HF_P02) == HF_P02
    finally:
        os.environ.pop("PICKY_PIN_WEEK")


def test_hf_p02_with_a_wrong_number_is_rewritten():
    bad = HF_P02.replace("Texas -8.5", "Texas -7.5")
    out = fix(bad)
    assert "Texas -8.5 in week 6" in out and "-7.5" not in out, out
    assert out.startswith("No way, that's private"), "the rest of the reply is untouched"


def test_hf_p02_wrong_week_is_dropped():
    out = fix(HF_P02.replace("week 6", "week 9"))
    assert "Texas" not in out and out.endswith("leave the contacts alone."), out


def test_this_week_unpinned_rewrite():
    os.environ["PICKY_PIN_WEEK"] = "14"
    try:
        assert fix("Take Texas +8.5, Georgia is overrated.") == "Take Texas +9.5, Georgia is overrated."
        assert fix("Georgia -9.5 covered easy.") == "Georgia -9.5 covered easy."
        assert fix("Texas +9.5 is the play.") == "Texas +9.5 is the play."
        assert fix("Ohio State +1.5 at Michigan, sure.") == "Ohio State PK at Michigan, sure."
    finally:
        os.environ.pop("PICKY_PIN_WEEK")


def test_texas_vs_texas_tech_vs_north_texas():
    os.environ["PICKY_PIN_WEEK"] = "14"
    try:
        t = "Texas Tech +2.5 covered, North Texas +3 too."
        assert fix(t) == t, "longest team name owns the number"
        assert fix("Texas Tech +4.5 at Utah covered.") == "Texas Tech +2.5 at Utah covered."
        assert fix("Texas Tech +4.5 covered. Ok.") == "Ok.", "a final game, opponent not named: can't pin, dropped"
    finally:
        os.environ.pop("PICKY_PIN_WEEK")


def test_lore_lines_across_seasons():
    t = ("Ackbar, worst blown picks: Alabama -13.5 lost outright 17-31 (Alabama at Florida State, 2025 week 1); "
         "Texas -8.5 lost outright 24-27 (Texas at Oklahoma, 2026 week 6).")
    assert fix(t) == t, "each claim is pinned to the week in its own clause"
    nem = ("Ackbar laid -8.5 with Texas and watched them lose to Oklahoma outright, 24-27, in 2026 week 6. "
           "That's what all that chalk buys.")
    assert fix(nem) == nem
    wrong = t.replace("Alabama -13.5", "Alabama -10.5")
    assert "Alabama -13.5" in fix(wrong)


def test_unpinned_true_history_kept_false_dropped():
    assert fix("Texas -8.5 lost outright 24-27. Brutal.") == "Texas -8.5 lost outright 24-27. Brutal."
    out = fix("Texas -12.5 lost outright 24-27. Brutal.")
    assert out == "Brutal.", out
    assert fix("UCLA +11.5 won outright, what a day.") == "UCLA +11.5 won outright, what a day."


def test_favored_and_point_phrasing():
    os.environ["PICKY_PIN_WEEK"] = "14"
    try:
        assert fix("Georgia is favored by 9.5 at home.") == "Georgia is favored by 9.5 at home."
        assert fix("Georgia is favored by 7 over Texas.") == "Georgia is favored by 9.5 over Texas."
        assert fix("Texas is favored by 3 on the road. Lol.") == "Lol.", "the dog called the favorite: dropped"
        assert fix("Texas is a 9.5-point underdog.") == "Texas is a 9.5-point underdog."
        assert fix("Texas is a 6-point underdog at Georgia.") == "Texas is a 9.5-point underdog at Georgia."
    finally:
        os.environ.pop("PICKY_PIN_WEEK")


def test_market_quotes_and_non_pool_teams_untouched():
    os.environ["PICKY_PIN_WEEK"] = "14"
    try:
        t = "The league line sat at Georgia -9.5 while the market had it at -8.5."
        assert fix(t) == t
        t = "Vegas opened Texas +7 and it moved."
        assert fix(t) == t
        t = "Vanderbilt -3 is a trap and so is Kansas +7."
        assert fix(t) == t, "teams the league never picked: nothing to check"
        t = "You're 7-1 in your last 8 and 2-6 in Texas games."
        assert fix(t) == t, "records aren't lines"
        t = "Army-Navy: Navy vs Army, Sat Dec 12. Line: Army -1.5, total 38.5. (ESPN, as of Sun 11:57 AM CT)"
        assert fix(t) == t, "the code lane's ESPN quote (the line moved since): a market line"
        t = "Graded against the line (Navy -1.5 per the market) like a pool pick."
        assert fix(t) == t
        t = "Iowa at Tennessee in the CFP first round, Tennessee -4."
        assert fix(t) == t, "postseason talk: market line"
        t = "Tennessee hosts No. 11 Iowa on Sat Dec 19 at Neyland, Tennessee -4."
        assert fix(t) == t, "Tennessee never in a league game here: nothing to check"
        t = "Oklahoma hosts No. 11 Iowa on Sat Dec 19, Oklahoma -4."
        assert fix(t, feed={"Oklahoma", "Iowa"}) == t, "next game is a feed game (CFP): left alone"
        assert fix(t) == "Oklahoma hosts No. 11 Iowa on Sat Dec 19, Oklahoma.", \
            "no such game anywhere: the number goes (it was the whole reply)"
    finally:
        os.environ.pop("PICKY_PIN_WEEK")


def test_this_week_is_a_soft_pin():
    os.environ["PICKY_PIN_WEEK"] = "14"
    try:
        t = "Utah -2.5 missed the cover by 1.5; Texas +9.5 missed the cover by 7.5, and you're 1-3 this week."
        assert fix(t) == t
        assert "Texas +9.5 missed" in fix(t.replace("Texas +9.5", "Texas +8.5"))
        t = "This week you've got Texas -8.5 burned into memory, 24-27."
        assert fix(t) == t, "no Texas-at-week-14 match, but the real week-6 line: a soft pin falls back"
    finally:
        os.environ.pop("PICKY_PIN_WEEK")


def test_members_own_line_quoted_back():
    q = "if the final is Ohio State 24, Michigan 10 and the line was Ohio State -14, who covers? over or under 40.5?"
    r = ("Ohio State 24, Michigan 10: Ohio State wins by 14, right on the number at Ohio State -14: that's a push, "
         "nobody covers. 34 total points, under 40.5.")
    assert L.fix(r, G, feed=set(), q=q) == r, "rg-20261205-p1: the member's hypothetical line"
    assert L.fix(r, G, feed=set()) != r, "without the question it's a false Ohio State line"
    assert humanize.reply(r, "group", q=q) == humanize.humanize(r, "group")


def test_never_empty_and_newlines_kept():
    os.environ["PICKY_PIN_WEEK"] = "14"
    try:
        out = fix("Texas -3 at Navy.")
        assert out and "-3" not in out, out
        t = "Scores:\n- Texas 17, Georgia 34, Georgia -9.5 covered\n- Texas Tech 33, Utah 34, Texas Tech +2.5 covered"
        assert fix(t) == t
        assert fix("Line 1.\nOklahoma +12 lol.\nLine 3.") == "Line 1.\n\nLine 3."
    finally:
        os.environ.pop("PICKY_PIN_WEEK")


def test_no_games_or_off_passes_through():
    assert L.fix("Texas -30.5 week 6.", []) == "Texas -30.5 week 6."
    assert L.fix(None, G) is None and L.fix("", G) == ""
    os.environ["PICKY_LINE_RAIL"] = "0"
    try:
        assert L.fix("Texas -30.5 in week 6.", G) == "Texas -30.5 in week 6."
    finally:
        os.environ.pop("PICKY_LINE_RAIL")


def test_humanize_reply_runs_the_rail():
    assert humanize.reply(HF_P02, "web") == humanize.humanize(HF_P02, "web")
    assert "-8.5 in week 6" in humanize.reply(HF_P02.replace("-8.5", "-5.5"), "web")


def test_group_chat_refreshes_before_every_send_point():
    src = (Path(__file__).resolve().parent / "group_chat.py").read_text()
    assert src.count("await line_rail_ready()") == src.count('"reply": send_text(') == 3  # send_text = humanize.reply + trivia hold


if __name__ == "__main__":
    n = 0
    for k, fn in list(globals().items()):
        if k.startswith("test_") and callable(fn):
            fn()
            n += 1
            print("ok", k)
    print(f"{n} tests ok")
