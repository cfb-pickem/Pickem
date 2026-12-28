"""humanize.py: the deterministic AI-tell post-filter on Picky's outgoing text."""
import logging
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
os.environ.pop("PICKY_HUMANIZE", None)

import humanize  # noqa: E402
from humanize import humanize as hz  # noqa: E402


# ---- em dashes ----

def test_spaced_em_dash_becomes_comma():
    assert hz("Utah covers — the line is a gift.") == "Utah covers, the line is a gift."


def test_unspaced_em_dash_and_parenthetical_pair():
    assert hz("Texas—the real one—covered by 6.") == "Texas, the real one, covered by 6."


def test_em_dash_between_numbers_is_a_hyphen():
    assert hz("Wake won 49—7 and it wasn't close.") == "Wake won 49-7 and it wasn't close."


def test_em_dash_at_the_end_or_after_punctuation():
    assert hz("Take the points —") == "Take the points"
    assert hz("Fine. — Next question.") == "Fine. Next question."
    assert hz("— Iowa -8.5, done.") == "Iowa -8.5, done."


def test_spaced_en_dash_and_double_hyphen_as_dashes():
    assert hz("Iowa -8.5 – market moved 3.") == "Iowa -8.5, market moved 3."
    assert hz("Iowa -8.5 -- market moved 3.") == "Iowa -8.5, market moved 3."


# ---- openers / closers ----

def test_sycophantic_opener_dropped():
    assert hz("Great question! Texas Tech -3.5 is the value side.") == "Texas Tech -3.5 is the value side."
    assert hz("Certainly! You're 26-14 on the season.") == "You're 26-14 on the season."


def test_opener_alone_is_kept():
    assert hz("Great question!") == "Great question!"


def test_chatbot_closer_dropped():
    assert hz("You're 3-1 this week. Let me know if you want the full card.") == "You're 3-1 this week."
    assert hz("Northwestern -2.5 cashes ours. Hope this helps!") == "Northwestern -2.5 cashes ours."


def test_summary_lead_in_stripped():
    assert hz("Iowa covered. In summary, you got cooked.") == "Iowa covered. You got cooked."
    assert hz("Overall, a coin flip.") == "A coin flip."


# ---- filler and AI vocab ----

def test_filler_words_dropped():
    assert hz("Honestly, a coin flip.") == "A coin flip."
    assert hz("You have to weigh it, but honestly, you're riding favorites.") == \
        "You have to weigh it, but you're riding favorites."
    assert hz("It is basically a coin flip.") == "It is a coin flip."
    assert hz("To be honest, Boise was a mistake.") == "Boise was a mistake."


def test_ai_vocab_swapped():
    assert hz("Let's delve into the card.") == "Let's dig into the card."
    assert hz("A pivotal game for the Big Ten.") == "A big game for the Big Ten."
    assert hz("That cover is a testament to bad luck.") == "That cover is proof of bad luck."
    assert hz("Additionally, Iowa is 7-2.") == "Also, Iowa is 7-2."


# ---- facts never change ----

FACTS = [
    "1. Texas Tech -3.5 at Baylor: opened -1.5, now -3.5.\n2. Tennessee +1.5 vs LSU\n3. Memphis -7.5 at Tulane",
    "Northwestern -2.5 at Minnesota League has it -2.5, market sits on 3 with no move from the open.",
    "Indiana leads the Big Ten at 7-2 (10-2 overall), then Iowa 7-2 and UCLA 7-2.",
    "Wake Forest won 49-7, so SMU +1.5 missed the line by 40.5. Bub, Clam, Liam, Rettino and TG all rode it.",
    "Picks unlock Saturday at 11:00 AM CT. Check https://cfb-pickem.github.io/picks.html?week=14&x=a—b",
    "Run `tools/release/release.sh --canary — now` when it's quiet.",
    "SP+ has Tennessee by 1.9 and EPA by 2.8, so the points are a cushion.",
    "Ackbar is 26-14 on the season, T3rd, $60 behind for the pot.",
    "That's not a pick, it's a public service for the league.",  # style: the prompt's job, not the filter's
    "You're right, Kevin.",
    "Absolutely. Take Texas Tech -3.5.",  # a real yes to a yes/no ask stays
    "“Proven record”? Ackbar out here mixing words together like week 1 Picky",
]


def test_clean_text_unchanged():
    for text in FACTS:
        assert hz(text) == text, (text, hz(text))


def test_numbers_and_teams_survive_a_rewrite():
    src = "Honestly — Texas Tech -3.5 (Utah -2.5) and Tennessee +1.5, 40.5 points, 11:00 AM. Let me know!"
    out = hz(src)
    for tok in ["Texas Tech -3.5", "(Utah -2.5)", "Tennessee +1.5", "40.5", "11:00 AM"]:
        assert tok in out
    assert "—" not in out and "Let me know" not in out and "Honestly" not in out


def test_quoted_text_untouched():
    src = 'He said "honestly — basically a lock" and lost by 20.'
    assert hz(src) == src
    assert hz("He called it “honestly a lock” and lost.") == "He called it “honestly a lock” and lost."


def test_url_untouched():
    src = "Bracket: https://example.com/a—b/honestly-basically"
    assert hz(src) == src


def test_chinese_reply_untouched():
    src = "德州理工——-3.5"
    assert hz(src) == src


def test_lowercase_texter_stays_lowercase():
    assert hz("lol that's a lock") == "lol that's a lock"
    assert hz("honestly, with that defense? no.") == "with that defense? no."


def test_none_and_empty():
    assert hz(None) is None
    assert hz("") == ""


def test_toggle_off():
    src = "Great question! Utah covers — honestly."
    os.environ["PICKY_HUMANIZE"] = "0"
    try:
        assert hz(src) == src
    finally:
        os.environ.pop("PICKY_HUMANIZE", None)
    assert hz(src) == "Utah covers."


def test_changes_are_logged():
    got = []
    h = logging.Handler()
    h.emit = lambda r: got.append(r.getMessage())
    lg = logging.getLogger("picky.humanize")
    lg.addHandler(h)
    lg.setLevel(logging.INFO)
    try:
        hz("Utah covers — basically a lock.", where="group")
        hz("Nothing to change here.", where="group")
    finally:
        lg.removeHandler(h)
    assert len(got) == 1 and "humanize[group]" in got[0] and "em_dash" in got[0] and "filler" in got[0], got


def test_internal_source_names():
    assert hz("His picks are hidden, and I don't have them in FACTS.") == "His picks are hidden, and I don't have them in my notes."
    assert hz("I don't have anything in the fact pack about that.") == "I don't have anything in my notes about that."
    assert hz("That's just FACTS, buddy.") == "That's just FACTS, buddy."


def test_texts_helper():
    assert humanize.texts(["A — B", "C"], where="outbox") == ["A, B", "C"]
    assert humanize.texts(None) is None


if __name__ == "__main__":
    fails = 0
    for name, fn in list(globals().items()):
        if name.startswith("test_") and callable(fn):
            try:
                fn()
                print(f"  ok  {name}")
            except AssertionError as e:
                fails += 1
                print(f"  FAIL {name}: {e!r}")
    print("\nALL GREEN" if not fails else f"\n{fails} FAILED")
    sys.exit(1 if fails else 0)
