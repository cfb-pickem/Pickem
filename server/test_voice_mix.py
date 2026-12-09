"""
Picky's clip smoothing (voice_mix.py + voice.mix) and the Higgs engine's pure helpers (voice_higgs.py: tags, the
Whisper word check, sentence timing). numpy only: no model, no ffmpeg needed (the chain is skipped without it).

Run:  ./.venv/bin/python3 -I test_voice_mix.py
"""

from __future__ import annotations

import math
import os
import sys
import tempfile
from pathlib import Path

import numpy as np

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
_TMP = tempfile.mkdtemp(prefix="picky-mix-test-")
os.environ["PICKY_COLD_OPEN"] = str(Path(_TMP) / "cold_open.json")
import voice  # noqa: E402
import voice_higgs as H  # noqa: E402
import voice_mix as vm  # noqa: E402

SR = 24000
FF = voice.FFMPEG if Path(voice.FFMPEG).exists() else None


def tone(secs: float, amp: float = 0.3, f: float = 220.0, rate: int = SR, seed: int = 1) -> np.ndarray:
    """Speech-ish: a buzzy tone with a syllable envelope and a little noise floor."""
    t = np.arange(int(secs * rate)) / rate
    x = amp * (np.sin(2 * np.pi * f * t) + 0.4 * np.sin(2 * np.pi * 3 * f * t)) * (0.6 + 0.4 * np.sin(2 * np.pi * 4 * t))
    return (x + 0.001 * np.random.default_rng(seed).standard_normal(len(t))).astype(np.float32)


def db(x) -> float:
    return 20 * math.log10(float(np.sqrt(np.mean(np.square(x, dtype=np.float64)))) + 1e-12)


# --- loudness ---------------------------------------------------------------------------------------------------
def test_lufs_matches_the_bs1770_reference_tone():
    for rate in (48000, 24000):  # a full-scale 997 Hz sine is -3.01 LUFS by definition
        t = np.arange(3 * rate) / rate
        x = np.sin(2 * np.pi * 997 * t)
        assert abs(vm.lufs(x, rate) + 3.01) < 0.15, (rate, vm.lufs(x, rate))
        assert abs(vm.lufs(x * 10 ** (-10 / 20), rate) + 13.01) < 0.15
    assert vm.lufs(np.zeros(SR), SR) == float("-inf")
    assert np.isfinite(vm.lufs(tone(0.2), SR))  # shorter than one 400 ms block: measured whole


def test_match_brings_a_whisper_and_a_shout_to_one_level():
    quiet, loud = tone(1.5, 0.02), tone(1.5, 0.6, f=180)
    a, b = vm.match([quiet, loud], SR)
    assert abs(vm.lufs(a, SR) - vm.PIECE_LUFS) < 0.5 and abs(vm.lufs(b, SR) - vm.PIECE_LUFS) < 0.5
    assert not vm.match([np.zeros(100, np.float32)], SR)[0].any()  # silence stays silence


# --- edges ------------------------------------------------------------------------------------------------------
def test_trim_cuts_lead_and_tail_silence_the_same_way_for_every_piece():
    x = np.concatenate([np.zeros(SR), tone(1.0), np.zeros(SR)])
    a, b = vm.trim_bounds(x, SR)
    assert abs(a / SR - (1.0 - vm.HEAD_S)) < 0.02 and abs(b / SR - (2.0 + vm.TAIL_S)) < 0.02
    quiet = x * 0.05  # same shape, much quieter: the same cut (relative to the piece's own level)
    assert vm.trim_bounds(quiet, SR) == (a, b)
    assert len(vm.trim(x, SR)) == b - a
    assert vm.trim_bounds(np.zeros(500, np.float32), SR) == (0, 500)


def test_fades_are_equal_power_and_end_at_zero():
    x = vm.fade(np.ones(SR, np.float32), SR, 0.05, 0.05)
    n = int(0.05 * SR)
    assert x[0] == 0 and abs(x[-1]) < 1e-6 and x[n] == 1
    ramp_in, ramp_out = x[:n], x[-n:]  # the fade-in against the fade-out, sample for sample
    assert np.allclose(ramp_in ** 2 + ramp_out ** 2, 1, atol=1e-3)  # sin^2 + cos^2: an even crossfade


def test_crossfade_has_no_dip_or_bump_and_no_click():
    a, b = tone(1.0, 0.3), tone(1.0, 0.3, seed=2)
    y, starts = vm.join([a, b], [0.0], SR, bed_rms=0)
    assert abs(starts[1] - (0.1 + 1.0 - vm.XFADE_S)) < 0.002  # overlapped by XFADE_S
    seam = int((starts[1] + vm.XFADE_S / 2) * SR)
    w = int(0.25 * SR)  # one full syllable either side: level steady through the crossfade
    assert abs(db(y[seam - w:seam]) - db(y[seam:seam + w])) < 1.5
    assert abs(db(y[seam - 1200:seam + 1200]) - db(a[len(a) // 2 - 1200:len(a) // 2 + 1200])) < 3


def test_pieces_start_and_end_soft_on_a_room_tone_bed():
    hard = np.full(SR // 2, 0.5, np.float32)  # a piece that starts and stops abruptly (worst case for clicks)
    y, starts = vm.join([hard, hard], [0.3], SR, bed_rms=10 ** (-62 / 20))
    s0, s1 = int(starts[0] * SR), int(starts[1] * SR)
    assert abs(y[s0]) < 0.01 and abs(y[s1]) < 0.01  # faded in
    assert np.abs(np.diff(y)).max() < 0.05  # no step anywhere
    gap = y[s0 + len(hard) + 200:s1 - 200]
    assert gap.any() and db(gap) < -55  # the gap isn't digital silence, just a quiet bed
    assert abs(starts[1] - starts[0] - (0.5 + 0.3)) < 0.002


def test_pauses_follow_the_punctuation_and_speaker_changes():
    assert vm.pause_after("Lock it in.") == vm.PAUSE["."] and vm.pause_after("You took Alabama?") == vm.PAUSE["?"]
    assert vm.pause_after("Let's go!") == vm.PAUSE["!"] and vm.pause_after("Alright,") == vm.PAUSE[","]
    assert vm.pause_after("Hey.", speaker_change=True) == vm.PAUSE["speaker"]
    assert all(0.1 <= v <= 0.3 for v in vm.PAUSE.values())  # natural: 100-300 ms


# --- master -----------------------------------------------------------------------------------------------------
def test_limiter_never_passes_the_ceiling_and_leaves_quiet_audio_alone():
    x = tone(2.0, 1.4)
    y = vm.limit(x, SR)
    assert len(y) == len(x) and np.abs(y).max() <= vm.PEAK + 1e-6
    assert db(y) > db(x) - 6  # limited, not crushed
    q = tone(1.0, 0.2)
    assert np.array_equal(vm.limit(q, SR), q)


def test_master_lands_every_clip_on_target_loudness_same_length():
    for amp in (0.02, 0.8):
        x = np.concatenate([tone(1.0, amp), np.zeros(SR // 4, np.float32), tone(1.0, amp, f=170)])
        y = vm.master(x, SR, FF)
        assert len(y) == len(x) and np.abs(y).max() <= vm.PEAK + 1e-6
        assert abs(vm.lufs(y, SR) - vm.TARGET_LUFS) < 1.0, (amp, vm.lufs(y, SR))
    assert len(vm.master(tone(0.5), SR, None)) == SR // 2  # no ffmpeg: gain + limiter only


def test_chain_is_off_by_default_and_on_only_with_the_flag():
    x = np.concatenate([tone(1.0, 0.3), tone(1.0, 0.3, f=3000)])
    old = os.environ.pop("PICKY_VOICE_CHAIN", None)
    try:
        assert vm.chain(x, SR, FF) is x  # default: raw tone, no EQ/compression/exciter
        os.environ["PICKY_VOICE_CHAIN"] = "off"
        assert vm.chain(x, SR, FF) is x
        g = 10 ** ((vm.TARGET_LUFS - vm.lufs(x, SR)) / 20)
        assert np.allclose(vm.master(x, SR, FF), vm.limit(x * g, SR), atol=1e-5)  # off: only gain + limiter
        if FF:
            os.environ["PICKY_VOICE_CHAIN"] = "on"
            assert not np.allclose(vm.chain(x, SR, FF), x, atol=1e-3)  # on: the old polish is back
    finally:
        os.environ.pop("PICKY_VOICE_CHAIN", None)
        if old is not None:
            os.environ["PICKY_VOICE_CHAIN"] = old


def test_yank_sfx_is_synthesized_short_and_under_the_voice():
    sfx, whoosh_at = vm.yank_sfx(SR)
    assert whoosh_at == 0.08 and 0.55 < len(sfx) / SR < 0.7 and np.abs(sfx).max() > 0
    assert vm.lufs(sfx, SR) < vm.PIECE_LUFS
    assert db(vm.whoosh(SR)[-int(0.1 * SR):]) > db(vm.whoosh(SR)[:int(0.1 * SR)])  # it rises with the flying wig


def test_wav_round_trip():
    p = Path(_TMP) / "rt.wav"
    x = tone(0.5)
    vm.write_wav(p, x, SR)
    y, rate = vm.read_wav(p)
    assert rate == SR and len(y) == len(x) and np.abs(y - x).max() < 1e-3


# --- voice.mix: every engine's clip -------------------------------------------------------------------------------
def test_mix_levels_pieces_and_keeps_times_on_the_words():
    pieces = [{"audio": np.concatenate([np.zeros(SR // 2), tone(1.0, 0.02), np.zeros(SR)]), "speaker": "male",
               "sents": [[0.5, 1.5, "Alright, title week."]]},
              {"audio": tone(1.2, 0.7, f=170), "speaker": "male", "sents": [[0.0, 1.2, "Lock it in!"]]}]
    y, times = voice.mix(pieces, SR, ffmpeg=None)
    assert [t[2] for t in times] == ["Alright, title week.", "Lock it in!"]
    (a0, a1, _), (b0, b1, _) = times
    assert abs(a0 - 0.1) < 0.05 and abs((a1 - a0) - 1.0) < 0.05  # lead silence trimmed, the words kept
    assert abs(b0 - a1 - (vm.TAIL_S + vm.PAUSE["."] + vm.HEAD_S)) < 0.06  # a sentence pause, not a gulf
    l0, l1 = vm.lufs(y[int(a0 * SR):int(a1 * SR)], SR), vm.lufs(y[int(b0 * SR):int(b1 * SR)], SR)
    assert abs(l0 - l1) < 1.5, (l0, l1)  # 31 dB apart going in, one level coming out
    assert abs(vm.lufs(y, SR) - vm.TARGET_LUFS) < 1.0


def test_mix_cold_open_yank_lands_the_reveal_on_the_wig():
    pieces = [{"audio": tone(2.0, 0.05, f=330), "speaker": "female", "sents": [[0.0, 2.0, "Hey boys... miss me?"]]},
              {"audio": tone(1.5, 0.5, f=150), "speaker": "male", "sents": [[0.0, 1.5, "Sike!"]]}]
    y, times = voice.mix(pieces, SR, yank=True, ffmpeg=None)
    intro_end, reveal = times[0][1], times[1][0]
    assert abs(reveal - intro_end - voice.YANK_GAP_S) < 0.01  # (no silence on these pieces to trim)
    w = reveal - voice.WIG_LEAD_S  # where cold_open_arm puts wig_off (times[n_intro][0] - WIG_LEAD_S)
    beat = y[int((intro_end + 0.05) * SR):int((w - 0.02) * SR)]
    yank = y[int(w * SR):int((w + 0.6) * SR)]
    assert db(yank) > db(beat) + 20  # a beat of near-silence, then the rip + whoosh right on the wig yank
    plain, _ = voice.mix(pieces, SR, yank=False, ffmpeg=None)
    assert len(plain) < len(y)  # without the gag: a normal speaker-change pause, no sfx


# --- voice_higgs: tags --------------------------------------------------------------------------------------------
def test_tags_follow_the_v7_rules_and_leave_tagged_text_alone():
    assert H.tag_line("Let's go!") == "<|emotion:elation|><|style:shouting|>Let's go!"
    assert H.tag_line("That line is free money tonight, boys!").startswith("<|emotion:enthusiasm|><|prosody:expressive_high|>")
    assert H.tag_line("Haha, enjoy last place.") == "<|emotion:amusement|><|sfx:laughter|>Haha, enjoy last place."
    assert H.tag_line("You took Alabama?") == "<|emotion:amusement|>You took Alabama?"
    assert H.tag_line("Clam is in last.", "recap") == "<|emotion:amusement|>Clam is in last."
    assert H.tag_line("Georgia minus three and a half.", "preview") == "<|emotion:determination|>Georgia minus three and a half."
    assert H.tag_line("Alright, title week.", "preview", first=True) == "<|emotion:enthusiasm|>Alright, title week."
    tagged = "<|emotion:pride|>Buddy."
    assert H.tag_line(tagged) == tagged
    assert H.spoken("<|emotion:elation|><|style:shouting|>Horny T.G., I'm not a chick!") == "Horny TG, I'm not a chick!"
    assert H.spoken("Horny T G!") == "Horny TG!"


def test_tagged_text_splits_into_sentences_with_their_tags():
    s = H._tagged_sentences(voice.GAG_DEFAULT["reveal"])
    assert s == ["<|emotion:amusement|><|sfx:laughter|>Hahaha!", "Sike!",
                 "<|emotion:elation|><|style:shouting|>Horny T.G., I'm not a chick!"]


def test_one_pass_groups_stay_short():
    sents = ["Look, bub and Liam swept the week four to zero.", "Liam jumps from fifth to second.",
             "Clam, you're the goat of the week.", "Enjoy last place, buddy."]
    g = H.groups(sents)
    assert g == [[sents[0]], [sents[1], sents[2]], [sents[3]]]
    assert all(sum(len(s.split()) for s in grp) <= H.ONE_PASS_WORDS or len(grp) == 1 for grp in g)
    assert H.groups(["One two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen."]) \
        == [["One two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen."]]


# --- voice_higgs: the word check ----------------------------------------------------------------------------------
def test_word_check_ignores_how_whisper_writes_numbers_and_laughs():
    same = [("Georgia minus three and a half against Alabama.", "Georgia -3.5 against Alabama."),
            ("Liam jumps from fifth to second.", "Liam jumps from 5th to 2nd."),
            ("swept the week four to zero.", "swept the week 4-0."),
            ("seven thirty-nine left in the fourth.", "739 left in the fourth."),
            ("seven thirty-nine left", "7:39 left"),
            ("Picks lock Friday five P M central.", "Picks lock Friday 5 p.m. Central."),
            ("Tune to ESPN2.", "Tune to ESPN 2."),
            ("Hahaha! Sike!", "Hahahaha, psych!"),
            ("Horny TG, I'm not a chick!", "horny T.G. I'm not a chick."),
            ("week fourteen update", "week 14 updates"),
            ("nine and oh", "9-0"),
            ("the year twenty twenty six", "the year 2026")]
    for ref, hyp in same:
        assert H.wer(ref, hyp) == 0, (ref, hyp, H.words(ref), H.words(hyp))


def test_word_check_catches_real_slips():
    slips = [("That line is free money!", "I lied it's free month!"), ("Hammer it, boys!", "Amber boys."),
             ("Buddy. That's adorable.", "Bloody. That's adorable."), ("Lock it in.", ""),
             ("Clam, you're the goat of the week.", "I am here to go to the week."),
             ("Hehe.", "I'm going to go back to the next one.")]
    for ref, hyp in slips:
        assert H.wer(ref, hyp) > 0, (ref, hyp)
    assert H.near("update", "updates") and not H.near("money", "month") and not H.near("hammer", "amber")


def test_names_prime_whisper_with_proper_nouns_only():
    assert H.names(["Look, bub and Liam swept the week.", "Clam, you're the goat."]) == "Liam"
    assert H.names(["Horny TG, I'm not a chick!"]) == "TG"
    assert "free" not in H.names(["That line is free money!"])  # never the line itself


def test_sentence_times_come_from_the_words():
    ws = [(" Liam", 0.0, 0.3), (" jumps", 0.3, 0.6), (" from", 0.6, 0.7), (" 5th", 0.7, 1.0), (" to", 1.0, 1.1),
          (" 2nd.", 1.1, 1.5), (" Clam,", 1.9, 2.2), (" you're", 2.2, 2.4), (" the", 2.4, 2.5), (" goat", 2.5, 2.8),
          (" of", 2.8, 2.9), (" the", 2.9, 3.0), (" week.", 3.0, 3.3)]
    tt = H.split_by_words(["Liam jumps from fifth to second.", "Clam, you're the goat of the week."], ws, 3.8)
    assert tt == [[0.0, 1.5], [1.9, 3.6]]
    assert H.split_by_words(["One two.", "Three."], ws, 3.8) is None  # counts don't line up: silence split instead


def test_clip_to_words_drops_a_stray_blip_after_the_line():
    x = np.concatenate([tone(1.0), np.zeros(int(0.6 * SR)), tone(0.1, 0.5), np.zeros(SR // 2)]).astype(np.float32)
    y, off = H.clip_to_words(x, SR, [("Lock", 0.0, 0.4), ("it", 0.4, 0.6), ("in.", 0.6, 0.95)])
    assert off == 0 and 1.0 < len(y) / SR < 1.3  # the blip at 1.6 s is gone, the word tail kept
    lead = np.concatenate([tone(0.1, 0.5), np.zeros(int(0.5 * SR)), tone(1.0)]).astype(np.float32)
    y, off = H.clip_to_words(lead, SR, [("Lock", 0.62, 1.0), ("in.", 1.0, 1.55)])
    assert 0.5 < off < 0.62 and len(y) == len(lead) - int(off * SR)
    assert H.clip_to_words(x, SR, [])[0] is x  # no words: untouched


def test_generation_cap_and_tail_cut():
    assert H.max_steps("Lock it in.") == int(H.STEPS_PER_S * (0.55 * 3 + 2.0))
    assert H.max_steps("<|sfx:laughter|>Haha, sure.") > H.max_steps("Haha, sure.")
    x = np.concatenate([tone(1.0), np.zeros(2 * SR), tone(0.5)]).astype(np.float32)
    assert len(H.cut_tail(x, SR)) < 1.6 * SR  # the model's endless silence (and anything after it) cut


# --- voice_higgs: one speaker the whole time (Charlie 12-04: "his accent changes so much") ------------------------
class FakeEngine:
    """say() returns a tone; hear() what was meant unless told to slip; sim() from a queue (per take)."""
    rate = SR

    def __init__(self, sims, slip_words=()):
        self.sims, self.slip, self.calls, self._last = list(sims), set(slip_words), [], ""

    def say(self, ref, text, seed, prev=None):
        self.calls.append({"ref": ref, "text": H.spoken(text), "prev": prev})
        self._last = H.spoken(text)
        return tone(1.0 + 0.1 * len(self._last.split())), ("codes", self._last)

    def hear(self, x, names=""):
        heard = " ".join("wrong" if w.strip(".,!?").lower() in self.slip else w for w in self._last.split())
        ws = [(w, 0.1 * i, 0.1 * i + 0.08) for i, w in enumerate(heard.split())]
        return heard, ws

    def embed(self, x):
        return np.array([1.0, 0.0])

    def sim_to(self, ref, emb, extra=()):
        self.extra_seen = len(list(extra))
        return self.sims.pop(0) if self.sims else 0.8


def test_speaker_slip_is_redone_like_a_wrong_word_and_words_still_come_first():
    assert H.slipped(0.0, H.SPK_MIN - 0.01) and not H.slipped(0.0, H.SPK_MIN) and not H.slipped(0.0, None)
    assert H.score(0.0, 0.8) < H.score(0.0, 0.5) < H.score(0.0, H.SPK_MIN - 0.1)  # same words: the closer voice
    assert H.score(0.0, H.SPK_MIN - 0.1) < H.score(0.6, 0.9)  # a different-sounding take beats a garbled one
    assert H.score(0.1, 0.9) < H.score(0.0, H.SPK_MIN - 0.1)  # ... but one small slip beats a different man


def test_consistency_is_the_worst_pair():
    a, b = np.array([1.0, 0.0]), np.array([0.6, 0.8])
    assert H.consistency([a, b, a]) == {"pair_min": 0.6, "pair_mean": round((0.6 + 1.0 + 0.6) / 3, 3)}
    assert H.consistency([a])["pair_min"] == 1.0


def test_a_take_that_sounds_like_another_man_is_retaken_and_the_closer_one_kept():
    eng = FakeEngine(sims=[0.12, 0.71])  # first take: someone else; retake: Picky
    pieces = H.speak(eng, [("picky", "Hammer it, boys!")], "preview", log=lambda m: None)
    assert len(eng.calls) == 2 and len(pieces) == 1 and pieces[0]["spk"] == 0.71
    eng = FakeEngine(sims=[])
    H.speak(eng, [("picky", "Lock it in, boys. I like the Buckeyes minus three and a half on the road this week.")],
            "preview", log=lambda m: None)
    assert eng.extra_seen == 1  # the second group is judged against the reference + the clip's first piece


def test_every_group_after_the_first_continues_from_the_last_good_one():
    text = ("Alright boys, Saturday is here and the board is set for you. I like the Buckeyes minus three and a "
            "half on the road. Clam, you took Purdue again this week? That is adorable, buddy, truly adorable.")
    eng = FakeEngine(sims=[])
    H.speak(eng, [("picky", text)], "preview", log=lambda m: None)
    assert len(eng.calls) >= 3
    assert eng.calls[0]["prev"] is None and all(c["prev"] is not None for c in eng.calls[1:])
    assert eng.calls[1]["prev"][1] == eng.calls[0]["text"]  # the previous group's own words go with its audio


def test_a_badly_slipped_take_is_never_the_context_and_context_words_are_what_was_heard():
    eng = FakeEngine(sims=[], slip_words={"buckeyes", "like"})  # 2 of 4 words wrong: way past CTX_MAX_WER
    H.speak(eng, [("picky", "Big game today, boys, and I am ready. I like the Buckeyes. Lock it in, fellas.")],
            "preview", log=lambda m: None)
    for c in eng.calls:
        assert c["prev"] is None or "Buckeyes" not in c["prev"][1]
    eng = FakeEngine(sims=[], slip_words={"ready"})  # one word off in 9: still the same man, carried on as heard
    H.speak(eng, [("picky", "Big game today, boys, and I am so very ready. Lock it in, fellas, right now.")],
            "preview", log=lambda m: None)
    assert eng.calls[-1]["prev"] is not None and "wrong" in eng.calls[-1]["prev"][1]


def test_a_retake_after_a_continued_slip_is_a_fresh_draw():
    eng = FakeEngine(sims=[], slip_words={"espn"})
    H.speak(eng, [("picky", "Baylor plus five and a half is covering by one and a half. Tune to ESPN.")], "cover",
            log=lambda m: None)
    tune = [c for c in eng.calls if c["text"].startswith("Tune")]
    assert len(tune) == H.SHORT_TRIES and tune[0]["prev"] is not None and tune[1]["prev"] is None
    assert tune[2]["prev"] is not None


def test_each_voice_keeps_its_own_context():
    eng = FakeEngine(sims=[])
    H.speak(eng, [("female", "Hey boys... miss me?"), ("picky", "Sike! I'm not a chick!")], "", log=lambda m: None)
    picky = [c for c in eng.calls if c["ref"] == "picky"]
    assert picky[0]["prev"] is None  # the wig voice's audio never becomes Picky's


if __name__ == "__main__":
    tests = [v for k, v in dict(globals()).items() if k.startswith("test_") and callable(v)]
    failed = 0
    for fn in tests:
        try:
            fn()
            print(f"  ok  {fn.__name__}")
        except AssertionError as e:
            print(f"FAIL  {fn.__name__}: {e}")
            failed += 1
        except Exception as e:  # noqa: BLE001
            print(f"ERR   {fn.__name__}: {type(e).__name__}: {e}")
            failed += 1
    print("\nALL GREEN" if not failed else f"\n{failed} FAILED")
    sys.exit(1 if failed else 0)
