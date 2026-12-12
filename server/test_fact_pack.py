"""router-slim (2026-12-01): fact pack selection, budgets, the claim-check rewrite path and its privacy rails.
Offline, synthetic bundle; no Ollama, no models (the worker and the model stream are faked)."""

from __future__ import annotations

import asyncio
import json
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))

import fact_pack as fp  # noqa: E402
import pack_check  # noqa: E402

BUNDLE = """Season 2026, current week 13 (all of this week's pool games are in THIS WEEK below).

SEASON STANDINGS (rank team W-L; 1 point per correct pick):
  1. Alpha 37-19
  2. Bravo 33-23
  3. Zulu 24-28

'LAST WEEK' in the league's sense is week 12 (the pool's current week only moves once the week ends).

THIS WEEK'S POOL GAMES:
  Baylor at Houston, Houston -5.5

GRADED POOL GAMES THIS SEASON (all final; members are graded on COVERING the pool line):
  w12: Iowa 20 at Nebraska 17 (final). Pool line Iowa +3. Iowa covered. Alpha, Bravo took Iowa.
  w11: Utah 31 at BYU 14 (final). Pool line Utah -6.5. Utah covered. Zulu took BYU.

LEAGUE LORE (true, computed from the league database):
  - Alpha, 2026 so far: best week 4-0 (week 11), longest hit streak 7 picks.
  - Bravo, 2026 so far: worst week 0-4 (week 8).
  - Zulu has the league's longest miss streak this season: 9 picks.

LEAGUE MATERIAL FACTS (validated, through week 13):
  - Playoff cut line (4th place) is 32 wins; Zulu is eliminated from the playoff race.
  - Weeks left in the regular season: 2 (weeks 14 and 15).

THE PIT / SLOTS (true casino facts):
  - Bravo, The Pit 2026: 1,250 chips after 12 hands.
  - The progressive jackpot is 113 chips.

GAME CARD, Baylor at Houston (built offline Sat 7:02 AM; every number is computed):
  Houston -5.5, total 48.5. SP+ Houston 8.1, Baylor 4.0.
"""


def test_flags_default_off():
    assert not fp.ON and not pack_check.EMBED_ON and not pack_check.CHECK_ON  # a release turns them on


def test_core_always_and_member_lines_reserved():
    core, slices = fp.select(BUNDLE, "how's Zulu doing?", ["Zulu"], [], budget=400)
    assert "SEASON STANDINGS" in core and "THIS WEEK'S POOL GAMES" in core
    assert "longest miss streak" in slices and "eliminated" in slices  # every Zulu line fits the budget
    assert "Bravo, The Pit" not in slices  # nothing about Zulu, nothing in the question


def test_budget_respected():
    _, slices = fp.select(BUNDLE, "tell me about Alpha Bravo Zulu", ["Alpha", "Bravo", "Zulu"], [], budget=150)
    lines = [l for l in slices.split("\n") if l.strip() and not l.isupper() and not l.startswith(("LEAGUE", "GRADED",
                                                                                                    "THE PIT"))]
    assert sum(len(l) + 1 for l in lines) <= 150 + 5


def test_team_named_gets_card():
    _, slices = fp.select(BUNDLE, "baylor houston thoughts?", [], ["Baylor", "Houston"])
    assert "GAME CARD, Baylor at Houston" in slices and "SP+ Houston 8.1" in slices


def test_similarity_brings_unnamed_fact():
    """B: 'how many weeks are left' names nobody and shares no rare word with the weeks-left line: only the
    similarity score brings it in."""
    us = fp.units(BUNDLE)
    sims = [0.9 if "Weeks left" in u[2] else 0.1 for u in us]
    _, plain = fp.select(BUNDLE, "are we close to done?", [], [])
    _, emb = fp.select(BUNDLE, "are we close to done?", [], [], sims=sims)
    assert "Weeks left" not in plain and "Weeks left" in emb


def test_similarity_never_pushes_out_named_member():
    us = fp.units(BUNDLE)
    sims = [0.95 if "Pit" in u[3] else 0.0 for u in us]  # similarity loves the Pit lines
    _, s = fp.select(BUNDLE, "zulu?", ["Zulu"], [], budget=200, sims=sims)
    assert "Zulu has the league's longest miss streak" in s


def test_prompt_budget_trims_history_not_facts():
    hist = [{"role": "user", "content": "x" * 1400}, {"role": "assistant", "content": "y" * 1400}] * 30
    old = fp.MAX_PROMPT_CHARS
    fp.MAX_PROMPT_CHARS = 9000
    try:
        msgs, prefix = fp.build_messages(core="CORE " * 300, slices="SLICE " * 300, computed="", tools="",
                                         history=hist, recent="r" * 5000, sender="Alpha", q="who leads?",
                                         charlie=False)
    finally:
        fp.MAX_PROMPT_CHARS = old
    total = sum(len(m["content"]) for m in msgs)
    assert total <= 9000 + 200, total
    assert "CORE" in msgs[0]["content"] and "SLICE" in msgs[0]["content"]


def test_evidence_picks_lines_sharing_numbers_and_names():
    lines = ["Alpha 37-19 leads.", "Bravo 33-23.", "Jackpot 113 chips.", "Weather is nice.", "Zulu 24-28."]
    ev = fp.evidence(lines, "Alpha is 37-19 and the jackpot sits at 113.", ["Alpha", "Bravo", "Zulu"])
    assert ev == ["Alpha 37-19 leads.", "Jackpot 113 chips."]


def test_cut_flagged_by_number_and_span():
    text = "Alpha leads at 37-19. Zulu is 30-1. The jackpot is 113."
    assert fp.cut_flagged(text, ["30"]) == "Alpha leads at 37-19. The jackpot is 113."
    s = text.index("The jackpot")
    assert fp.cut_flagged(text, [], [{"start": s + 4, "end": s + 11, "text": "jackpot"}]) == \
        "Alpha leads at 37-19. Zulu is 30-1."
    assert fp.cut_flagged("Zulu is 30-1.", ["30"]) == ""


def test_is_claim_skips_jokes():
    names = ["Alpha", "Bravo"]
    assert pack_check.is_claim(" 31-3 last week", names)
    assert pack_check.is_claim("Bravo won", names)
    assert not pack_check.is_claim(" you're a clown", names)


# ---- reply(): the model stream and the worker are faked -------------------------------------------------------

def _stream_of(replies: list[str], seen: list):
    async def stream(messages, prefix):
        seen.append(messages)
        text = replies.pop(0)
        yield "data: " + json.dumps({"content": text}) + "\n\n"
        yield "data: [DONE]\n\n"
    return stream


def _run_reply(replies, flags_fn, tools="", check_on=True):
    seen: list = []
    old = (fp.FACTS_FILE, pack_check.CHECK_ON, pack_check.EMBED_ON, pack_check.flagged, fp.code_answers)
    tmp = Path("/tmp/test_fact_pack_bundle.txt")
    tmp.write_text(BUNDLE)
    fp.FACTS_FILE, pack_check.CHECK_ON, pack_check.EMBED_ON = str(tmp), check_on, False

    async def flagged(passages, q, answer, names):
        return flags_fn(answer)
    pack_check.flagged = flagged
    fp.code_answers = lambda ctx, q, teams: tools
    try:
        st = {"q": "how did Bravo do last week?", "sender": "Alpha", "team": "Alpha", "ctx": {}, "options": {}}
        msgs = [{"role": "system", "content": "x"}, {"role": "user", "content": "how did Bravo do last week?"}]
        out = asyncio.run(fp.reply(st, msgs, _stream_of(list(replies), seen)))
    finally:
        fp.FACTS_FILE, pack_check.CHECK_ON, pack_check.EMBED_ON, pack_check.flagged, fp.code_answers = old
    return out, seen, st


def _span(answer: str, part: str) -> list[dict]:
    i = answer.find(part)
    return [{"start": i, "end": i + len(part), "text": part, "confidence": 0.9}] if i >= 0 else []


def test_flagged_draft_gets_one_rewrite_naming_the_span():
    bad = "Bravo went 4-0 and won 900 chips."
    good = "Bravo took Iowa and it covered."
    out, seen, st = _run_reply([bad, good], lambda a: _span(a, " won 900 chips"))
    assert out == good
    assert len(seen) == 2 and "won 900 chips" in seen[1][-1]["content"]  # the rewrite turn names the span
    assert st["pack"]["spans"] == [" won 900 chips"]


def test_still_flagged_after_rewrite_is_cut_never_sent():
    bad = "Bravo took Iowa. Bravo won 900 chips."
    worse = "Bravo won 900 chips. Bravo won 900 chips again."
    out, seen, _ = _run_reply([bad, worse], lambda a: _span(a, "won 900 chips"))
    assert out == "Bravo took Iowa."


def test_nothing_left_falls_back_to_code_answer_then_honest_line():
    bad = "Bravo won 900 chips."
    out, _, st = _run_reply([bad, bad], lambda a: _span(a, "won 900 chips"), tools="- Bravo has 1,250 chips.")
    assert out == "Bravo has 1,250 chips." and st["pack"]["fallback"] == "code"
    out, _, st = _run_reply([bad, bad], lambda a: _span(a, "won 900 chips"))
    assert out == fp.NO_FACT_LINE and "900" not in out


def test_clean_draft_no_rewrite():
    good = "Bravo took Iowa and Iowa covered, so a nice week 12 for him."
    out, seen, _ = _run_reply([good], lambda a: [])
    assert out == good and len(seen) == 1


def test_check_unavailable_keeps_number_check():
    bad = "Bravo went 3-1 and has 7777 chips."
    out, seen, _ = _run_reply([bad, "Bravo took Iowa."], lambda a: None)  # worker failed: spans None
    assert out == "Bravo took Iowa." and "7777" in seen[1][-1]["content"]


# ---- privacy rails ------------------------------------------------------------------------------------------

def test_bundle_drop_matches_group_chat():
    """The bundle is built out of process with its own copy of raw mode's drop rule: they must stay the same."""
    import group_chat
    assert fp._RAW_DROP.pattern == group_chat._RAW_DROP.pattern and fp._RAW_DROP.flags == group_chat._RAW_DROP.flags


def test_no_bundle_means_old_path_and_a_background_build():
    old = (fp.FACTS_FILE, fp.BUNDLE_FILE, fp._refresh_bundle)
    calls = []

    async def fake_refresh():
        calls.append(1)
    fp.FACTS_FILE, fp.BUNDLE_FILE, fp._refresh_bundle = None, Path("/tmp/no-such-fact-pack-bundle.txt"), fake_refresh

    async def go():
        t = await fp.facts_text()
        await asyncio.sleep(0)
        return t
    try:
        assert asyncio.run(go()) == "" and calls == [1]
    finally:
        fp.FACTS_FILE, fp.BUNDLE_FILE, fp._refresh_bundle = old


def test_own_submission_only():
    import chat
    ctx = {"you": {"team_name": "Alpha"}, "current_week": 13}
    status = {"Alpha": True, "Bravo": False}
    assert chat.own_submission(ctx, status, "has Bravo made his picks?") is None
    assert chat.own_submission(ctx, status, "who hasn't picked yet?") is None
    assert chat.own_submission(ctx, status, "did I submit my picks?") == {"Alpha": True}


def test_pack_replies_keep_privacy_checks():
    import chat
    calls = []
    checks = [(n, (lambda n: (lambda s: calls.append(n) or "bad" not in s))(n))
              for n in ("record", "pick_claim", "pick_side", "picky_claim", "you_claim", "trait", "member")]
    f = chat._pack_or(checks)
    old = chat.pack_reply
    try:
        chat.pack_reply = lambda: True
        calls.clear()
        assert f("fine") and set(calls) == {"pick_claim", "pick_side", "picky_claim", "you_claim", "trait"}
        assert not f("bad pick")
        chat.pack_reply = lambda: False
        calls.clear()
        assert f("fine") and "record" in calls and "member" in calls
    finally:
        chat.pack_reply = old


FEED = ("LIVE GAME FEED (ESPN, polled every 20-60 s during games; read at 1:51:52 AM CT, 25824 s ago). No game named "
        "here is live; these are the latest facts: use these exact scores.\n"
        "- Texas at Texas A&M: Texas 16, Texas A&M 6, Final.\n"
        "  Last score: Texas Field Goal Good 4Q 5:19: Gianni Spetic 42 Yd Field Goal.\n"
        "  TDs so far, whole game (by player): Cam Coleman (Texas) 1 receiving.\n"
        "  Player status (REPORTED from ESPN's play-by-play): Texas A&M B.Hart injured on the play 4Q 0:14.")


def test_finished_feed_keeps_finals_drops_play_by_play():
    out = fp.computed_blocks("FOCUS: Texas stuff\n\n" + FEED + "\n\nwho do you like in texas-georgia?",
                             "who do you like in texas-georgia?")
    assert "Texas 16, Texas A&M 6, Final." in out and "FOCUS: Texas stuff" in out
    assert "Last score" not in out and "TDs so far" not in out and "Player status" not in out


def test_feed_detail_kept_when_asked_or_live():
    for q in ("who scored the TDs for texas?", "is hart hurt?", "how did the texas game go"):
        assert "TDs so far" in fp.computed_blocks(FEED + "\n\n" + q, q), q
    live = FEED.replace("No game named here is live; these are the latest facts", "These are the CURRENT facts")
    assert "TDs so far" in fp.computed_blocks(live, "who do you like?")
    assert "TDs so far" in fp.computed_blocks(FEED, "who do you like?", trim=False)


def test_casino_lore_block_survives_a_full_budget():
    # 12-12: "what does Diamond get me?" lost the 3.4k casino lore block behind 8.5k of other riders
    lore = "PICKY'S LOSERS CASINO (facts; true):\n- 225 reloads = Diamond: 5% better odds." + " x" * 1700
    other = "\n\n".join("STATS FOCUS %d: " % i + "y" * 2800 for i in range(3))
    q = "what does Diamond get me?"
    out = fp.computed_blocks(other + "\n\n" + lore + "\n\n" + q, q)
    assert "225 reloads = Diamond" in out and len(out) <= fp.RIDER_CHARS
    assert fp.computed_blocks(other + "\n\n" + q, q).count("STATS FOCUS") == 3  # no casino block: unchanged


if __name__ == "__main__":
    fails = 0
    for name, f in list(globals().items()):
        if name.startswith("test_"):
            try:
                f()
                print("ok  ", name)
            except AssertionError as ex:
                fails += 1
                print("FAIL", name, ex)
            except Exception as ex:  # noqa: BLE001
                fails += 1
                print("ERR ", name, repr(ex))
    sys.exit(1 if fails else 0)

