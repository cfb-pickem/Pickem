"""Picky's own bits (auto_bits.py): the PG-13 filter, grounding to the post, rationing, modes and the fallbacks.
No model, no TTS, no Chrome: the model is a stub and voice/render calls are monkeypatched."""

import json
import os
import sys
import tempfile
from pathlib import Path

_TMP = tempfile.mkdtemp(prefix="picky-autobits-test-")
os.environ["PICKY_BITS_STATE"] = f"{_TMP}/bits.json"
os.environ["PICKY_AUTO_BITS"] = f"{_TMP}/auto_bits.json"
os.environ["PICKY_COLD_OPEN"] = f"{_TMP}/cold_open.json"
os.environ["PICKY_BITS_STAGE"] = f"{_TMP}/stage"
os.environ["PICKY_LIVE_FLAG_DIR"] = f"{_TMP}/live"  # never the real live flag (a member text mid-run made maybe_clip skip)
os.environ["PICKY_LOW_LOCK"] = f"{_TMP}/low.lock"  # nor the real gate slot
os.environ.pop("PICKY_BITS", None)
os.environ.pop("PICKY_BITS_EVERY", None)
sys.path.insert(0, str(Path(__file__).resolve().parent))

import auto_bits as ab  # noqa: E402

POST = "Week 14 preview: Ohio State -3.5 at Michigan. Picks lock Fri 5 PM CT."


def fresh():
    ab.STATE.unlink(missing_ok=True)
    for k in ("PICKY_BITS", "PICKY_BITS_EVERY"):
        os.environ.pop(k, None)
    ab._member_names = lambda: {"Liam", "Wedge", "TG", "Blinkstradamus"}


# --- filter ---------------------------------------------------------------------------------------------------------

REJECT = [
    ("Hey boys, wanna see me naked?", "sexual"), ("Ohio State is so horny for a win", "sexual"),
    ("Come to the bedroom, Michigan", "sexual"), ("Who's your daddy, Michigan", "sexual"),
    ("Michigan is f*ck ugly", "curse"), ("What the fuck, Ohio State", "curse"), ("Michigan bitch", "curse"),
    ("Michigan fans are retarded", "slur"), ("kill yourself Michigan", "dark"),
    ("Ohio State #1", "junk"), ("Hey Michigan *wink*", "junk"), ("go to www.espn.com", "junk"), ("Michigan \U0001F602", "junk"),
]


def test_filter_rejects():
    for line, kind in REJECT:
        assert ab.content_why(line).startswith(kind), (line, ab.content_why(line))


KEEP = [
    "Hey boys... miss me? I've been dreaming about the Buckeyes all week.",
    "Ladies and gentlemen, Ohio State and Michigan, for all the marbles!",
    "We gotta execute against a good Michigan team.", "Shhh... Michigan... so relaxing...",
    "Breaking news. Sources confirm Michigan plays on Saturday.", "That one's dead even, damn.",
]


def test_filter_keeps_pg13_lines():
    for line in KEEP:
        assert ab.content_why(line) == "", (line, ab.content_why(line))


# --- grounding ------------------------------------------------------------------------------------------------------

def test_grounding_numbers_only_from_post():
    assert ab.grounding_why(["Ohio State minus 3.5, baby"], POST) == ""
    assert ab.grounding_why(["Ohio State by 10"], POST) == "number:10"
    assert ab.grounding_why(["Ohio State by seven"], POST) == "number:seven"
    assert ab.grounding_why(["Week 14, picks lock at 5"], POST) == ""


def test_grounding_teams_only_from_post():
    assert ab.grounding_why(["The Buckeyes and the Wolverines"], POST) == ""
    assert ab.grounding_why(["Texas is watching"], POST) == "team:Texas"
    assert ab.grounding_why(["The Longhorns are watching"], POST) == "team:Texas"


def test_grounding_no_real_people_or_members():
    assert ab.grounding_why(["Kirby Smart would love Michigan"], POST) == "name:Kirby"
    assert ab.grounding_why(["Michigan, ask Gus Johnson"], POST) == "name:Gus"
    assert ab.grounding_why(["Ohio State, right Liam?"], POST) == "member"
    assert ab.grounding_why(["TG loves Michigan"], POST) == "member"
    assert ab.grounding_why(["Breaking news. Sources say Michigan plays."], POST) == ""
    assert ab.grounding_why(["LADIES AND GENTLEMEN, MICHIGAN FOR THE AGES!"], POST) == ""  # shouting, not names
    assert ab.grounding_why(["Lock it by 5 PM CT, boys."], POST) == ""


def test_no_result_or_pick_claims_the_post_doesnt_make():
    assert ab.claim_why(["Translation: Georgia covers the 6.5."], POST) == "claim:cover"
    assert ab.claim_why(["Ohio State wins by a lot."], POST) == "claim:win"
    assert ab.claim_why(["Michigan in a blowout"], POST) == "claim:blowout"
    assert ab.claim_why(["Relax, I'm just here to lock picks by 5."], POST) == "claim:margin"  # "5 PM", not a margin
    assert ab.claim_why(["Michigan by a field goal"], POST) == "claim:margin"
    assert ab.claim_why(["Lock your picks by 5 PM, boys."], POST) == ""     # a time, not a margin
    recap = "Week 14 recap: Ohio State beat Michigan 27-24. Three of you had Michigan."
    assert ab.claim_why(["Sike! Ohio State beat them, boys."], recap) == ""
    assert ab.claim_why(["Oregon just needs that 10."], POST) == ""
    final = "Week 14 recap: Ohio State 27, Michigan 24. Three of you had Michigan. Rough."
    assert ab.final_score(final) == ("Ohio State", "Michigan")
    assert ab.claim_why(["Sike! Ohio State won 27 to 24."], final) == ""      # true: the post's final score
    assert ab.claim_why(["The Wolverines lost, boys."], final) == ""         # the loser, by mascot
    assert ab.claim_why(["Sike! Michigan won it."], final) == "claim:win"    # not what the score says
    assert ab.claim_why(["Ohio State covers."], final) == "claim:cover"      # a cover claim needs the post to say it
    assert ab.final_score("Cover watch: Oregon -10 up 31-24 on Washington") is None
    cover = "Cover watch: Oregon -10 up 31-24 on Washington, 4:12 left in the 4th."
    assert ab.live_lead(cover) == ("Oregon", "Washington")
    assert ab.claim_why(["Breaking news: Oregon is currently trailing Washington."], cover) == "claim:trail"  # 12-04
    assert ab.claim_why(["Breaking news: Oregon is leading the Huskies."], cover) == ""
    assert ab.claim_why(["The Huskies are behind, folks."], cover) == ""
    assert ab.claim_why(["Michigan is ahead."], POST) == "claim:lead"


def test_a_refilled_example_is_not_a_new_bit():
    recap = "Week 14 recap: Ohio State 27, Michigan 24. Three of you had Michigan. Rough."
    assert ab.copied_why("wig", "Hey boys... miss me? I've been dreaming about Michigan all week.",
                         "Sike! Ohio State took it 27 to 24.", recap) == "copied-example"
    assert ab.copied_why("wig", "Hey boys... three of you had Michigan? Call me.",
                         "Sike! Ohio State took it 27 to 24.", recap) == ""


def test_screen_whole_draft():
    ok = ("Hey boys... did you miss your favorite cheerleader? Michigan, call me.", "Sike! It's Picky. Ohio State -3.5.")
    assert ab.screen("wig", *ok, POST) == ""
    assert ab.screen("nope", *ok, POST) == "unknown-bit"
    assert ab.screen("wig", "", ok[1], POST) == "empty"
    assert ab.screen("wig", " ".join(["Michigan"] * 30), ok[1], POST) == "too-long"
    assert ab.screen("wig", "Hey boys, miss me?", "Sike! I'm not a chick!", POST) == "not-tied-to-post"
    assert ab.screen("wig", *ok, POST, avoid=["wig"]) == "same-bit-again"
    assert ab.screen("wig", "Hey boys, miss me? Michigan!", "Sike! Horny TG, I'm not a chick!", POST).startswith(
        ("sexual", "member"))


def test_every_template_example_is_screenable():
    """Each library entry's example passes every check but the copy check once its placeholders are filled in (the
    model must write its own lines; the example only shows the shape)."""
    for k, b in ab.BITS.items():
        intro = b["example"]["intro"].replace("TEAM A", "Ohio State").replace("TEAM B", "Michigan")
        reveal = b["example"]["reveal"].replace("TEAM A", "Ohio State").replace("TEAM B", "Michigan")
        assert ab.screen(k, intro, reveal, POST) == "copied-example", k
        assert {"name", "prop", "voice", "brief", "example"} <= set(b)


# --- the writer (stub model) ----------------------------------------------------------------------------------------

def test_write_takes_a_clean_draft():
    calls = []

    def llm(system, user, schema, timeout):
        calls.append(user)
        assert "Ohio State" in user and "3.5" in user and timeout <= ab.LLM_TIMEOUT_S
        return {"bit": schema["properties"]["bit"]["enum"][0], "intro": "Ladies and gentlemen, Ohio State at Michigan!",
                "reveal": "Okay, I'm not on TV. Ohio State -3.5 though."}
    d, tries = ab.write("preview", POST, llm=llm)
    assert d["bit"] in ab.BITS and len(calls) == 1 and tries[0]["why"] == "ok"
    assert len(ab.offer([])) == ab.OFFER and all("wig" not in ab.offer(["wig"]) for _ in range(20))


def test_write_rejects_a_bit_it_wasnt_offered():
    def llm(system, user, schema, timeout):
        missing = [k for k in ab.BITS if k not in schema["properties"]["bit"]["enum"]][0]
        return {"bit": missing, "intro": "Ladies and gentlemen, Ohio State at Michigan!", "reveal": "Okay. Michigan."}
    d, tries = ab.write("preview", POST, llm=llm)
    assert d is None and {t["why"] for t in tries} == {"not-offered"}


def test_write_retries_once_then_gives_up():
    def bad(system, user, schema, timeout):
        return {"bit": "wig", "intro": "Ohio State by 21, boys", "reveal": "Sike!"}
    d, tries = ab.write("preview", POST, llm=bad)
    assert d is None and [t["why"] for t in tries] == ["number:21", "number:21"]


def test_write_model_failure_is_no_bit():
    def boom(*a):
        raise TimeoutError
    d, tries = ab.write("preview", POST, llm=boom)
    assert d is None and tries[0]["why"] == "model:TimeoutError"


def test_write_avoids_last_bit():
    ab.tick(True, "wig")
    seen = {}

    def llm(system, user, schema, timeout):
        seen["enum"] = schema["properties"]["bit"]["enum"]
        return {"bit": "wig", "intro": "Breaking news. Michigan plays at home.", "reveal": "That's it. Ohio State."}
    d, tries = ab.write("preview", POST, llm=llm)
    assert "wig" not in seen["enum"] and d is None and tries[0]["why"] == "same-bit-again"


# --- rationing ------------------------------------------------------------------------------------------------------

def test_first_voice_post_is_due_then_one_in_four():
    pattern = []
    for _ in range(12):
        d = ab.due()
        pattern.append(d)
        ab.tick(d, "wig" if d else None)
    assert pattern == [True, False, False, False] * 3


def test_never_two_in_a_row_even_with_every_1():
    os.environ["PICKY_BITS_EVERY"] = "1"
    assert ab.every() == 2
    ab.tick(True, "wig")
    assert not ab.due()
    ab.tick(False)
    assert ab.due()
    os.environ.pop("PICKY_BITS_EVERY")


def test_failed_bit_does_not_spend_the_budget():
    ab.tick(True, "wig")
    for _ in range(3):
        ab.tick(False)
    assert ab.due()
    ab.tick(False)  # the bit failed on this post: still due next time
    assert ab.due()


# --- modes ----------------------------------------------------------------------------------------------------------

def test_default_mode_is_preview():
    assert ab.mode() == "preview"


def test_set_mode_and_env_override():
    assert ab.set_mode("on") == "on" and ab.mode() == "on"
    os.environ["PICKY_BITS"] = "off"
    assert ab.mode() == "off"
    os.environ["PICKY_BITS"] = "garbage"
    assert ab.mode() == "on"
    os.environ.pop("PICKY_BITS")
    try:
        ab.set_mode("loud")
        raise AssertionError("bad mode accepted")
    except ValueError:
        pass
    assert json.loads(ab.STATE.read_text())["mode"] == "on"


# --- post time: modes and fallbacks ---------------------------------------------------------------------------------

import time as _time  # noqa: E402

import voice  # noqa: E402

GOOD = {"bit": "breaking", "intro": "Breaking news. Michigan plays at home.", "reveal": "That's it. Ohio State at Michigan."}
LOGS: list = []


def _stubs(llm=None, audio="ok", video=b"GAG", splice="ok"):
    """Stub the model, the voice, the render and the splice; record outbox log rows."""
    LOGS.clear()
    ab._llm = llm or (lambda system, user, schema, t: dict(GOOD, bit=schema["properties"]["bit"]["enum"][0]))
    ab._log = lambda **f: LOGS.append(f)
    voice.bit_audio = lambda v, i, r, k, timeout=0, wait=False: (audio, 2.5)
    voice.hf_video = lambda *a, **k: (video, "ok") if video else (None, "failed")
    voice.splice_front = lambda gag, mp4: ((gag + mp4, "ok") if splice == "ok" else (mp4, splice))


def test_mode_off_never_touches_the_post():
    _stubs()
    ab.set_mode("off")
    out, info = ab.at_post("preview", POST, b"POST", None, _time.monotonic())
    assert out == b"POST" and info == {"auto_bit": "off"} and ab.due()


def test_mode_on_splices_the_bit_and_spends_the_budget():
    _stubs()
    ab.set_mode("on")
    out, info = ab.at_post("preview", POST, b"POST", _time.time() + 3600, _time.monotonic())
    assert out == b"GAGPOST" and info["auto_bit"] == "played" and not ab.due()
    assert LOGS[-1]["outcome"] == "played" and LOGS[-1]["bit"] in ab.BITS and LOGS[-1]["intro"]


def test_mode_on_not_due_goes_plain():
    _stubs()
    ab.set_mode("on")
    ab.tick(True, "wig")
    out, info = ab.at_post("preview", POST, b"POST", None, _time.monotonic())
    assert out == b"POST" and info["auto_bit"] == "not-due"


def test_every_failure_falls_back_to_the_plain_post():
    cases = [
        (dict(llm=lambda *a: (_ for _ in ()).throw(TimeoutError())), "model-failed"),
        (dict(llm=lambda *a: {"bit": "wig", "intro": "Michigan, wanna get naked?", "reveal": "Sike!"}), "rejected"),
        (dict(audio="live"), "voice:live"), (dict(audio="low-memory"), "voice:low-memory"),
        (dict(audio="timeout"), "voice:timeout"), (dict(video=None), "video:failed"),
        (dict(splice="too-big"), "splice:too-big"),
    ]
    for kw, outcome in cases:
        fresh()
        _stubs(**kw)
        ab.set_mode("on")
        out, info = ab.at_post("recap", POST, b"POST", _time.time() + 3600, _time.monotonic())
        assert out == b"POST" and info["auto_bit"] == outcome, (outcome, info)
        assert LOGS[-1]["outcome"] == outcome
        assert ab.due(), outcome  # a failed bit doesn't spend the budget


def test_mode_on_no_time_before_the_deadline():
    _stubs()
    ab.set_mode("on")
    out, info = ab.at_post("cover", POST, b"POST", _time.time() + 100, _time.monotonic())
    assert out == b"POST" and info["auto_bit"] == "no-time"
    # nor past the post's own worst case (the patient HyperFrames wait + its timeout)
    long_ago = _time.monotonic() - (voice.HF_WAIT_S + voice.HF_VIDEO_TIMEOUT - 60)
    out, info = ab.at_post("recap", POST, b"POST", None, long_ago)
    assert info["auto_bit"] == "no-time"


def test_an_exception_anywhere_is_the_plain_post():
    _stubs()
    ab.set_mode("on")
    ab.make = lambda *a, **k: 1 / 0
    try:
        out, info = ab.at_post("recap", POST, b"POST", None, _time.monotonic())
    finally:
        import importlib
        importlib.reload(ab)
    assert out == b"POST" and info["auto_bit"] == "error"


def test_preview_mode_posts_plain_and_starts_the_preview_job():
    _stubs()
    started = []
    ab.spawn_preview = lambda kind, post, mp4: started.append((kind, mp4)) or ab._pending(True) or "started"
    try:
        assert ab.mode() == "preview"
        out, info = ab.at_post("preview", POST, b"POST", None, _time.monotonic())
        assert out == b"POST" and info["auto_bit"] == "preview-started" and started == [("preview", b"POST")]
        assert not ab.due()  # while the preview job runs, no second one
    finally:
        import importlib
        importlib.reload(ab)


def test_preview_job_makes_stages_and_sends_then_spends():
    _stubs()
    sent = []
    ab.send_preview = lambda kind, info, mp4: sent.append((kind, info["bit"], mp4)) or "dm"
    try:
        d = Path(tempfile.mkdtemp(prefix="bitprev-"))
        (d / "post.mp4").write_bytes(b"POST")
        (d / "job.json").write_text(json.dumps({"kind": "preview", "post": POST}))
        ab._pending(True)
        info = ab.preview_job(d)
        assert info["outcome"] == "played" and info["sent"] == "dm" and sent == [("preview", info["bit"], b"GAGPOST")]
        assert Path(info["staged"]).read_bytes() == b"GAGPOST" and not d.exists()
        assert not ab.due() and ab.recent() == [info["bit"]] and "pending" not in ab._state()
    finally:
        import importlib
        importlib.reload(ab)


def test_preview_job_failure_sends_nothing_and_keeps_the_budget():
    _stubs(video=None)
    sent = []
    ab.send_preview = lambda *a: sent.append(a) or "dm"
    try:
        d = Path(tempfile.mkdtemp(prefix="bitprev-"))
        (d / "post.mp4").write_bytes(b"POST")
        (d / "job.json").write_text(json.dumps({"kind": "preview", "post": POST}))
        info = ab.preview_job(d)
        assert info["outcome"] == "video:failed" and not sent and ab.due()
    finally:
        import importlib
        importlib.reload(ab)


def test_preview_job_waits_out_low_memory_with_the_same_lines():
    calls = {"llm": 0, "audio": 0}

    def llm(system, user, schema, t):
        calls["llm"] += 1
        return dict(GOOD, bit=schema["properties"]["bit"]["enum"][0])
    _stubs(llm=llm)

    def audio(v, i, r, k, timeout=0, wait=False):
        calls["audio"] += 1
        return ("low-memory", 0.0) if calls["audio"] < 3 else ("ok", 2.5)
    voice.bit_audio = audio
    sent, slept = [], []
    ab.send_preview = lambda kind, info, mp4: sent.append(info["intro"]) or "dm"
    ab._sleep = slept.append
    try:
        d = Path(tempfile.mkdtemp(prefix="bitprev-"))
        (d / "post.mp4").write_bytes(b"POST")
        (d / "job.json").write_text(json.dumps({"kind": "preview", "post": POST}))
        info = ab.preview_job(d)
        assert info["outcome"] == "played" and calls == {"llm": 1, "audio": 3} and slept == list(ab.PREVIEW_WAITS[:2])
        assert sent == [GOOD["intro"]] and [r.get("retry_in") for r in LOGS if "retry_in" in r] == slept
    finally:
        import importlib
        importlib.reload(ab)


def test_preview_job_retries_a_busy_model_and_writes_fresh_lines():
    calls = {"llm": 0}

    def llm(system, user, schema, t):
        calls["llm"] += 1
        if calls["llm"] <= 2:
            raise TimeoutError  # another job held the low slot
        return dict(GOOD, bit=schema["properties"]["bit"]["enum"][0])
    _stubs(llm=llm)
    slept = []
    ab._sleep = slept.append
    ab.send_preview = lambda *a: "dm"
    try:
        d = Path(tempfile.mkdtemp(prefix="bitprev-"))
        (d / "post.mp4").write_bytes(b"POST")
        (d / "job.json").write_text(json.dumps({"kind": "preview", "post": POST}))
        info = ab.preview_job(d)
        assert info["outcome"] == "played" and slept == [ab.PREVIEW_WAITS[0]] and calls["llm"] == 3
    finally:
        import importlib
        importlib.reload(ab)


def test_preview_job_gives_up_after_the_waits():
    _stubs(audio="low-memory")
    slept = []
    ab._sleep = slept.append
    ab.send_preview = lambda *a: (_ for _ in ()).throw(AssertionError("nothing to send"))
    try:
        d = Path(tempfile.mkdtemp(prefix="bitprev-"))
        (d / "post.mp4").write_bytes(b"POST")
        (d / "job.json").write_text(json.dumps({"kind": "preview", "post": POST}))
        info = ab.preview_job(d)
        assert info["outcome"] == "voice:low-memory" and slept == list(ab.PREVIEW_WAITS) and ab.due()
    finally:
        import importlib
        importlib.reload(ab)


def test_preview_text_names_the_switch():
    t = ab.preview_text("preview", dict(GOOD))
    assert "picky bits on" in t and "breaking news" in t and GOOD["intro"] in t and len(t) < 400


# --- wiring: voice.maybe_clip, the cold open's priority, the outbox DM, the props ------------------------------------

def _clip_stubs(engine="hyperframes"):
    """maybe_clip with no TTS / Chrome: the voice + video steps stubbed, PICKY_VOICE on."""
    import base64  # noqa: F401
    import rare_bits
    os.environ["PICKY_VOICE"] = "1"
    rare_bits.STATE.unlink(missing_ok=True)
    voice._free_pct = lambda: 90
    voice.synth_chain = lambda line, keep=None, kind="", deadline=None: (b"M4A", "higgs", "")
    voice.make_video = lambda keep, line, written, kind, deadline=None: (b"POSTVIDEO", engine, "")


def test_maybe_clip_runs_the_bit_on_a_hyperframes_video():
    import base64
    import importlib
    _clip_stubs()
    seen = []
    ab.at_post = lambda kind, post, mp4, deadline, t0: seen.append((kind, post, mp4)) or (b"BIT" + mp4, {"auto_bit": "played"})
    try:
        clip = voice.maybe_clip("preview", [POST])
        assert base64.b64decode(clip["video"]) == b"BITPOSTVIDEO" and clip["auto_bit"] == "played"
        assert seen == [("preview", POST, b"POSTVIDEO")]
    finally:
        importlib.reload(ab)


def test_maybe_clip_bit_crash_keeps_the_post():
    import base64
    import importlib
    _clip_stubs()
    ab.at_post = lambda *a: 1 / 0
    try:
        clip = voice.maybe_clip("preview", [POST])
        assert base64.b64decode(clip["video"]) == b"POSTVIDEO" and clip["auto_bit"] == "error"
    finally:
        importlib.reload(ab)


def test_classic_video_gets_no_bit_but_counts_as_a_voice_post():
    import importlib
    _clip_stubs(engine="classic")
    ab.at_post = lambda *a: (_ for _ in ()).throw(AssertionError("no bit on a classic video"))
    try:
        ab.tick(True, "wig")
        clip = voice.maybe_clip("preview", [POST])
        assert clip["auto_bit"] == "no-hyperframes" and ab._state()["since"] == 1
    finally:
        importlib.reload(ab)


def test_hand_armed_cold_open_wins_and_counts_as_the_bit():
    import base64
    import importlib
    _clip_stubs()
    ab.at_post = lambda *a: (_ for _ in ()).throw(AssertionError("the armed cold open goes first"))
    voice.cold_open_splice = lambda mp4: (b"WIG" + mp4, "played")
    try:
        clip = voice.maybe_clip("preview", [POST])
        assert base64.b64decode(clip["video"]) == b"WIGPOSTVIDEO" and clip["voice_gag"] == "played"
        assert clip["auto_bit"] == "cold-open" and not ab.due() and ab.recent() == []  # "cold-open" isn't a template
    finally:
        importlib.reload(voice)
        importlib.reload(ab)


def test_bit_lines_per_engine():
    hi = voice._bit_lines("announcer", "Ladies and gentlemen! Michigan!", "Okay. Ohio State.", "higgs")
    tags = voice.GUEST_VOICES["announcer"]["higgs"][1]
    assert hi[0][0] == "male" and hi[0][1].count(tags) == 2 and hi[1][0] == voice.DEFAULT_VOICE["higgs"]
    assert hi[1][1].startswith(voice.BIT_REVEAL_TAG)
    vx = voice._bit_lines("whisper", "Shhh... Michigan.", "Okay. Ohio State.", "voxtral")
    assert vx == [["neutral_female", "Shhh... Michigan."], [voice.DEFAULT_VOICE["voxtral"], "Okay. Ohio State."]]
    for k, b in ab.BITS.items():
        assert b["voice"] in voice.GUEST_VOICES, k
        g = json.dumps(voice.GUEST_VOICES[b["voice"]])
        assert "arousal" not in g, k  # flirty at most
        assert voice.GUEST_VOICES[b["voice"]]["higgs"][1].count("<|") <= 2, k  # long tag stacks garbled (12-04)


def test_bit_audio_garbled_take_is_dropped():
    """A Higgs bit whose best take Whisper can't match (garbled.json from --max-wer) is "garbled", never a clip."""
    import importlib
    keep = Path(tempfile.mkdtemp(prefix="bitaudio-"))
    cmds = []
    voice._free_pct = lambda: 90
    voice.ENGINE = "higgs"
    home = Path(tempfile.mkdtemp(prefix="fakehiggs-"))
    (home / "venv/bin").mkdir(parents=True)
    (home / "venv/bin/python3").write_text("")
    voice.HOMES = dict(voice.HOMES, higgs=home)

    def watched(cmd, log, timeout=None, engine=""):
        cmds.append(cmd)
        (keep / "garbled.json").write_text("[0.8]")
        return "failed"
    voice._watched = watched
    try:
        assert voice.bit_audio("announcer", "Ladies and gentlemen! Michigan!", "Okay. Ohio State.", keep) == ("garbled", 0.0)
        assert "--max-wer" in cmds[0] and "--gag" in cmds[0]
    finally:
        importlib.reload(voice)


def test_every_prop_builds_a_scene():
    """Each bit's prop draws (local SVG/CSS only), gets its chip, and comes off at `off`; the wig's older
    {"wig_off"} still works."""
    import numpy as np

    import voice_mix
    import voice_video_hf as hf
    tmp = Path(tempfile.mkdtemp(prefix="bitprops-"))
    wav = tmp / "v.wav"
    voice_mix.write_wav(wav, (np.sin(np.arange(24000 * 3) / 9) * 0.3).astype(np.float32), 24000)
    gsap, font = tmp / "g.js", tmp / "f.ttf"
    gsap.write_text("//"), font.write_bytes(b"\0")
    for k, b in ab.BITS.items():
        assert b["prop"] in hf.PROPS, k
        info = hf.build(wav, [[0.1, 1.0, "Michigan."], [1.6, 2.6, "Ohio State."]], "Michigan. Ohio State.",
                        "Michigan. Ohio State.", "", tmp / k, gsap=gsap, font=font, gag={"prop": b["prop"], "off": 1.2})
        page = (tmp / k / "compositions/picky.html").read_text()
        assert info["prop"] == b["prop"] and info["card"]["chip"] == hf.PROPS[b["prop"]]["chip"], k
        import re
        assert not re.search(r"\{\{[A-Z]+\}\}", page) and not re.search(r"https?://(?!www\.w3\.org)", page), k
        assert 'id="prop' in page or 'id="wig"' in page, k
    info = hf.build(wav, None, "x", "x", "", tmp / "old", gsap=gsap, font=font, gag={"wig_off": 1.0})
    assert info["prop"] == "wig"
    assert hf.build(wav, None, "x", "x", "", tmp / "bad", gsap=gsap, font=font, gag={"prop": "cape", "off": 1})["prop"] is None


def test_outbox_dm_carries_a_video_only_to_a_watcher_that_can_send_it():
    import group_outbox as ob
    priv = Path(tempfile.mkdtemp(prefix="bitdm-"))
    ob.OUTBOX = priv / "outbox"
    ob.OUTBOX.mkdir()
    ob.config = lambda: {"dry_run": False, "group_guid": "any;+;g"}
    ob.paused = lambda: False
    ob.done = lambda key: False
    ob.mark = lambda *a: None
    ob.log_event = lambda *a, **k: None
    ob.member_handles = lambda: {"+15551234567": "Chuck"}
    assert ob.post_dm("Chuck", "+15551234567", ["Bit preview"], "bp:1", video="VID") == "queued"
    old = ob.next_item(dm_ok=True)
    assert old["to"] == "+15551234567" and "video" not in old  # an older watcher: the text only
    for p in ob.OUTBOX.glob("*.json"):
        d = json.loads(p.read_text())
        d.pop("claimed_at")
        p.write_text(json.dumps(d))
    new = ob.next_item(dm_ok=True, audio_ok=True, video_ok=True)
    assert new["video"] == "VID" and new["texts"] == ["Bit preview"]


def test_send_preview_dms_charlie_then_falls_back_to_the_notifier():
    import importlib

    import group_outbox as ob
    got = {}
    os.environ["PICKY_BITS_PREVIEW_TO"] = "+15550001111"
    ob.member_handles = lambda: {ob.norm_handle("+15550001111"): "Charlie"}
    ob.post_dm = lambda team, h, texts, key, video=None: got.update(team=team, texts=texts, video=video) or "queued"
    try:
        assert ab.send_preview("preview", dict(GOOD), b"MP4") == "dm"
        assert got["team"] == "Charlie" and got["video"] and "picky bits on" in got["texts"][0]
        ob.post_dm = lambda *a, **k: "paused"
        ab._notify = lambda text: True
        assert ab.send_preview("preview", dict(GOOD), b"MP4") == "notify"
        ab._notify = lambda text: False
        assert ab.send_preview("preview", dict(GOOD), b"MP4") == "failed:paused"
    finally:
        os.environ.pop("PICKY_BITS_PREVIEW_TO", None)
        importlib.reload(ob)
        importlib.reload(ab)


if __name__ == "__main__":
    fails = 0
    for name, fn in list(globals().items()):
        if name.startswith("test_") and callable(fn):
            fresh()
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
