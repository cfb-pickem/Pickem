"""
Picky's Higgs voice (Charlie picked it 2026-12-04 from the v7 test clips: Higgs Audio v3 TTS 4B, our 4-bit MLX build,
cloned from the Expresso speaker ex01; the wig cold open's female is ex04). Install + licences: HIGGS_HOME/README.md
(/Users/Agent/higgs-voice). Runs only inside that venv, started by voice.py's engine subprocess; the pure helpers at
the top (tag_line, words, wer, split_by_words) import nothing heavy, so the server tests use them.

How a line is spoken (speak()):
  - Sentence-level emotion tags come from the post kind and the sentence itself (tag_line); text that already has
    <|...|> tags (the cold open) is used as written.
  - Consecutive sentences are generated in ONE pass with the tags inline, in groups of up to ONE_PASS_WORDS words
    (one breath and one recording level across those seams; longer one-pass takes drift and drop words).
  - Every take is checked by Whisper base.en (MLX, the same process) against the words it should say. A take with a
    wrong or missing word is redone; the best take wins. A group that slips is redone sentence by sentence
    (SENTENCE_TRIES / SHORT_TRIES seeds each, best kept), and voice_mix stitches the pieces smoothly.
  - Sentence times come from Whisper's word timestamps (word counts per sentence), so the captions and the mouth stay
    on the words.
  - ONE speaker the whole time (Charlie 12-04 on v8: "his accent changes so much"; measured, see voice_spk_check):
    the voice is cloned from ONE recording setup (refs.json "picky" = Expresso ex01, two takes from the same ex04-ex01
    sessions: laughing_001 for the energy + narration_001 for clear words; the old 4-take stitch mixed three session
    pairs and its own parts matched each other at ECAPA 0.10 only), every group after the first is conditioned on the previous
    accepted group's audio as a second reference (Engine.say prev: the same man carrying on, not a fresh draw), and every
    take is scored by a speaker-verification model (SpeechBrain ECAPA VoxCeleb, MLX, HOME/spk) against the voice so
    far (its reference take + the clip's accepted pieces, sim_to). A take under SPK_MIN counts as a slip and is redone
    like a wrong word.
The model stops talking but often never emits its end token, so generation is capped (max_steps) and cut at the first
long silence (cut_tail).
"""

from __future__ import annotations

import json
import os
import re
from pathlib import Path

HOME = Path(os.environ.get("PICKY_HIGGS_HOME", "/Users/Agent/higgs-voice"))
TAG = re.compile(r"<\|[a-z_]+:[a-z_]+\|>")
LAUGH = re.compile(r"^(ha|he|hah|heh|hee|ah|mm|hm|lol)+$")
ONE_PASS_WORDS = 14          # sentences are generated together up to this many words (see groups())
SENTENCE_TRIES = 2           # takes for one sentence (the best by Whisper wins)
SHORT_TRIES = 3              # ... for a short one (<= 5 words: "Hammer it, boys!" slips the most, and is cheap)
BUDGET_S = 45                # no retry starts after this many s of speaking (voice.HIGGS_TIMEOUT is the hard stop)
TEMPERATURE, TOP_P = 0.8, 0.95
SEED = 11
CACHE_MB = 256
STEPS_PER_S = 37.3            # codec steps per second of audio
SPK_DIR = "spk/ecapa-voxceleb"   # under HOME: SpeechBrain ECAPA VoxCeleb (MLX export, pinned; README/SHA256SUMS there)
SPK_MIN = 0.35               # a take whose speaker cosine to the voice so far (sim_to) is under this is a slip (redone).
                             # 12-04 measured: continued takes 0.42-0.65, fresh ones 0.35-0.47, garbled/drifting
                             # ones 0.05-0.30
SPK_PENALTY = 0.5            # ... counted like half the words wrong when takes are compared (words still come first)
CLIP_MEAN = 0.38             # voice_spk_check: a finished clip's mean sentence-to-sentence speaker cosine must reach
CLIP_MIN = 0.20              # this, and no pair may drop under CLIP_MIN. 12-04, same check: v8 recap 0.34 mean / v8 wig
                             # reveal 0.15 (fail); v9 0.39-0.61 mean. Real speech by this model: the two reference
                             # takes' own 1-2 s pieces go down to 0.16, so single pairs are noisy and the mean leads
CTX_MAX_S = 12.0             # the previous group is a context reference only up to this long ...
CTX_MAX_WER = 0.25           # ... and only with at most this many words off (its words = what Whisper heard)
SAME = {"psych": "sike", "goo": "go", "okay": "ok", "oh": "zero"}   # Whisper spellings that are the same word
FREE = {"a", "the", "to", "and", "of"}  # a dropped/added little word costs nothing ("4-0" = "four to zero")


# --- pure helpers (no mlx) --------------------------------------------------------------------------------------
def spoken(text: str) -> str:
    """The words without tags, single spaces; spelled-out letters ("T G", "T.G.") back to "TG" for the captions."""
    s = re.sub(r"\s+", " ", TAG.sub("", text)).strip()
    s = re.sub(r"\b([A-Z])\.([A-Z])\.", r"\1\2", s)       # T.G. -> TG
    return re.sub(r"\b([A-Z]) (?=[A-Z]\b)", r"\1", s)


def tag_line(sentence: str, kind: str = "", first: bool = False) -> str:
    """One sentence with Higgs sentence-level tags (unchanged if it already has tags). Rules from the v7 clips
    Charlie liked: a laugh word -> amusement + a real laugh; a short "!" -> elation, shouted; a longer "!" ->
    enthusiasm, expressive; "?" -> amusement (Picky's questions are digs); a recap's plain sentence -> amusement
    (roast); a pick/line read -> determination; the opener -> enthusiasm."""
    s = sentence.strip()
    if not s or TAG.search(s):
        return s
    w = s.split()
    head = re.sub(r"[^a-z]", "", w[0].lower()) if w else ""
    if LAUGH.match(head) and head not in ("ah", "mm", "hm"):
        return f"<|emotion:amusement|><|sfx:laughter|>{s}"
    if s.endswith("!"):
        return (f"<|emotion:elation|><|style:shouting|>{s}" if len(w) <= 3
                else f"<|emotion:enthusiasm|><|prosody:expressive_high|>{s}")
    if s.endswith("?"):
        return f"<|emotion:amusement|>{s}"
    if kind == "recap":
        return f"<|emotion:amusement|>{s}"
    if first:
        return f"<|emotion:enthusiasm|>{s}"
    if re.search(r"\b(minus|plus|points?|lock|hammer|take|taking|like|line)\b", s, re.I):
        return f"<|emotion:determination|>{s}"
    return f"<|emotion:enthusiasm|>{s}"


_ONES = ("zero one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen "
         "seventeen eighteen nineteen").split()
_TENS = "_ _ twenty thirty forty fifty sixty seventy eighty ninety".split()


def _num(n: int) -> str:
    if n < 20:
        return _ONES[n]
    if n < 100:
        return _TENS[n // 10] + ("" if n % 10 == 0 else " " + _ONES[n % 10])
    if n < 1000:
        return _ONES[n // 100] + " hundred" + ("" if n % 100 == 0 else " " + _num(n % 100))
    if 1900 <= n <= 2099:
        return _num(n // 100) + " " + (_num(n % 100) if n % 100 >= 10 else "oh " + _ONES[n % 100] if n % 100 else "hundred")
    return " ".join(_ONES[int(c)] for c in str(n))


_ORD = {"one": "first", "two": "second", "three": "third", "five": "fifth", "eight": "eighth", "nine": "ninth",
        "twelve": "twelfth"}


def _ordinal(n: int) -> str:
    w = _num(n).split()
    last = w[-1]
    w[-1] = _ORD.get(last) or (last[:-1] + "ieth" if last.endswith("y") else last + "th")
    return " ".join(w)


def _clock(m: re.Match) -> str:
    """A time the way speakable() says it ("seven thirty nine", "five oh five", "five"); "" for what isn't one
    (a year-like 2026, 1999)."""
    h, mm = int(m.group(1)), m.group(2)
    if ":" not in m.group(0) and (h == 0 or h > 12):
        return ""
    return _num(h) + ("" if mm == "00" else " oh " + _ONES[int(mm)] if mm[0] == "0" else " " + _num(int(mm)))


def words(text: str) -> list[str]:
    """Normalized words for comparing what was meant with what Whisper heard: tags, punctuation, laughs and case go;
    digits become words (3.5 -> three and a half, 35 -> thirty five), spelled letters join ("t g" -> "tg")."""
    s = TAG.sub(" ", text).lower().replace("’", "'").replace("%", " percent")
    s = re.sub(r"(^|\s)[-−](?=\d)", r"\1minus ", s).replace("-", " ")
    s = re.sub(r"([a-z])(\d)", r"\1 \2", s)                                   # espn2 -> espn 2
    s = re.sub(r"\b(\d{1,2}):?([0-5]\d)\b(?!\.\d)", lambda m: _clock(m) or m.group(0), s)  # 7:39 / 739 -> seven thirty nine
    s = re.sub(r"\b(\d+)\.5\b", lambda m: _num(int(m.group(1))) + " and a half", s)
    s = re.sub(r"\b(\d+)(st|nd|rd|th)\b", lambda m: _ordinal(int(m.group(1))), s)
    s = re.sub(r"\b(\d+)\b", lambda m: _num(int(m.group(1))), s)
    s = re.sub(r"[^a-z' ]", " ", s)
    out = []
    for w in s.split():
        w = w.strip("'")
        w = re.sub(r"(.)\1{2,}", r"\1\1", w)  # "gooo" -> "goo"
        w = SAME.get(w, w)
        if not w or LAUGH.match(w):
            continue
        out.append(w)
    # join runs of single letters (spelled abbreviations) except the real words "a" / "i"
    joined, run = [], ""
    for w in out:
        if len(w) == 1 and w not in ("a", "i"):
            run += w
            continue
        if run:
            joined.append(run)
            run = ""
        joined.append(w)
    if run:
        joined.append(run)
    return joined


def _lev(a: str, b: str) -> int:
    d = list(range(len(b) + 1))
    for i in range(1, len(a) + 1):
        prev, d[0] = d[:], i
        for j in range(1, len(b) + 1):
            d[j] = min(prev[j] + 1, d[j - 1] + 1, prev[j - 1] + (a[i - 1] != b[j - 1]))
    return d[-1]


def near(a: str, b: str) -> bool:
    """The same word as far as a listener can tell, or a Whisper base.en spelling slip: equal, a plural "s" apart,
    or one letter apart in words of 5+ letters ("update"/"updates"). "money"/"month", "hammer"/"amber" stay errors."""
    return a == b or a.rstrip("s") == b.rstrip("s") or (min(len(a), len(b)) >= 5 and _lev(a, b) <= 1)


def wer(ref: str, hyp: str) -> float:
    """Word error rate of `hyp` against `ref` (after words(); near() words count as right, a missing or extra FREE
    word costs nothing); 0.0 is word-perfect."""
    r, h = words(ref), words(hyp)
    d = [0.0]
    for w in h:
        d.append(d[-1] + (w not in FREE))
    for i in range(1, len(r) + 1):
        prev = d[:]
        d[0] = prev[0] + (r[i - 1] not in FREE)
        for j in range(1, len(h) + 1):
            d[j] = min(prev[j] + (r[i - 1] not in FREE), d[j - 1] + (h[j - 1] not in FREE),
                       prev[j - 1] + (not near(r[i - 1], h[j - 1])))
    return d[-1] / max(1, len(r))


def split_by_words(sentences: list[str], hyp_words: list[tuple[str, float, float]], total: float) -> list[list[float]] | None:
    """[[start, end], ...] per sentence from Whisper's (word, start, end) list, by counting normalized words; None
    when the counts don't line up (then the caller splits on silences)."""
    counts = [len(words(s)) for s in sentences]
    flat = []
    for w, a, b in hyp_words:
        for _ in words(w) or []:
            flat.append((a, b))
    if sum(counts) != len(flat) or not all(counts):
        return None
    out, i = [], 0
    for c in counts:
        out.append([flat[i][0], flat[i + c - 1][1]])
        i += c
    out[0][0] = 0.0
    out[-1][1] = max(out[-1][1], min(total, out[-1][1] + 0.3))
    return [[round(a, 3), round(b, 3)] for a, b in out]


def names(sentences: list[str]) -> str:
    """The capitalized words that aren't a sentence's first word (member/team names), for Whisper's prompt."""
    out = []
    for s in sentences:
        for w in re.findall(r"[A-Za-z'’]+", spoken(s))[1:]:
            if w[0].isupper() and w not in ("I", "I'm", "I'll", "I've") and w not in out:
                out.append(w)
    return ", ".join(out)


def max_steps(text: str) -> int:
    """Generation cap: ~0.55 s a word + 2 s, +1.2 s per sound effect (the model rarely ends on its own)."""
    n = len(TAG.sub(" ", text).split())
    return int(STEPS_PER_S * (0.55 * n + 2.0 + 1.2 * text.count("<|sfx:")))


def score(e: float, sim: float | None) -> tuple:
    """How good a take is, lower is better: word errors first (a speaker slip costs SPK_PENALTY), then the speaker
    match. sim None (no speaker model) = words only."""
    bad = e + (SPK_PENALTY if sim is not None and sim < SPK_MIN else 0.0)
    return (round(bad, 3), -(sim if sim is not None else 0.0))


def slipped(e: float, sim: float | None) -> bool:
    """A take to redo: a wrong word, or a different-sounding man (under SPK_MIN)."""
    return e > 0 or (sim is not None and sim < SPK_MIN)


def consistency(embs: list) -> dict:
    """{"pair_min", "pair_mean"} cosine between every two pieces' unit speaker embeddings (1.0 for one piece)."""
    import numpy as np
    if len(embs) < 2:
        return {"pair_min": 1.0, "pair_mean": 1.0}
    E = np.stack([np.asarray(e, np.float64) for e in embs])
    S = E @ E.T
    iu = np.triu_indices(len(E), 1)
    return {"pair_min": round(float(S[iu].min()), 3), "pair_mean": round(float(S[iu].mean()), 3)}


def refs(home: Path = HOME) -> dict:
    return json.loads((home / "refs" / "refs.json").read_text())


# --- engine (inside the Higgs venv) -----------------------------------------------------------------------------
class Engine:
    """Higgs + Whisper loaded once per clip process, freed when the process exits (voice.py runs one per clip)."""

    def __init__(self, home: Path = HOME):
        os.environ["HF_HUB_OFFLINE"] = "1"
        os.environ["HF_HUB_DISABLE_TELEMETRY"] = "1"
        os.environ["TRANSFORMERS_OFFLINE"] = "1"
        import warnings
        warnings.filterwarnings("ignore")
        import mlx.core as mx
        from mlx_audio.codec.models.higgs_audio import higgs_audio as HA
        from mlx_audio.tts.utils import load_model
        pfx = "tied.embedding.modality_embeddings.0.model."

        def _codec(cls, model_path, **_):
            """The codec's DECODER only: bf16 tensors read with mx.load (safetensors' reader wants torch); the
            encoder + semantic model are never built (the references are pre-encoded, refs/<name>.codes.npy)."""
            from mlx.utils import tree_flatten
            inst = cls(HA.HiggsAudioConfig(semantic_model_config={"model_type": "hubert"}))
            have = {k for k, _ in tree_flatten(inst.parameters())}
            raw = {k[len(pfx):]: v for k, v in mx.load(str(Path(model_path) / "codec.safetensors")).items()}
            inst.load_weights([(k, v) for k, v in inst.sanitize(raw).items() if k in have])
            mx.eval(inst.parameters())
            return inst

        HA.HiggsAudioTokenizer.from_higgs_tts_checkpoint = classmethod(_codec)
        mx.set_cache_limit(CACHE_MB * 2**20)
        self.mx, self.home = mx, home
        self.model = load_model(home / "model")
        self.rate = self.model.sample_rate
        self._refs, self._codes, self._asr = refs(home), {}, None
        self._spk, self._anchors = None, {}

    def ref(self, name: str):
        if name not in self._codes:  # pre-encoded once by tools/encode_refs.py (the encoder needs >3 GB more)
            import numpy as np
            r = self._refs[name]
            self._codes[name] = (self.mx.array(np.load(self.home / "refs" / f"{name}.codes.npy")), r["text"])
        return self._codes[name]

    def asr(self):
        if self._asr is None:
            from mlx.utils import tree_flatten
            from mlx_audio.stt.models.whisper.whisper import Model, ModelDimensions
            p = self.home / "asr" / "whisper-base.en"
            m = Model(ModelDimensions.from_dict(json.loads((p / "config.json").read_text())), self.mx.float16)
            have = dict(tree_flatten(m.parameters()))
            w = {k.replace(".mlp.0.", ".mlp1.").replace(".mlp.2.", ".mlp2."): v
                 for k, v in self.mx.load(str(p / "weights.safetensors")).items()}
            m.load_weights([(k, v) for k, v in w.items() if k in have])
            self._asr = Model.post_load_hook(m, p)
            self.mx.eval(self._asr.parameters())
        return self._asr

    def hear(self, x, names: str = "") -> tuple[str, list[tuple[str, float, float]]]:
        """(Whisper's text, [(word, start_s, end_s), ...]) for a take. `names` (the line's proper nouns only, never
        the whole line, so a slipped word still shows) primes Whisper's spelling of "Bub", "Clam", "TG"."""
        import numpy as np
        n = int(len(x) * 16000 / self.rate)
        y = np.interp(np.linspace(0, len(x) - 1, n), np.arange(len(x)), x).astype(np.float32)  # 24k -> 16k
        r = self.asr().generate(y, language="en", temperature=0.0, condition_on_previous_text=False,
                                word_timestamps=True, verbose=None, initial_prompt=names or None)
        ws = [(w["word"], float(w["start"]), float(w["end"])) for seg in r.segments for w in seg.get("words", [])]
        return r.text.strip(), ws

    def say(self, ref: str, text: str, seed: int, prev=None):
        """One take of `text` (tags inline) in voice `ref`: (float32 samples with the end silence cut, the take's
        context for the next group or None). `prev` (from an earlier say()) rides along as a second reference, so the
        model continues the same performance instead of drawing the voice afresh."""
        import numpy as np
        codes, rtext = self.ref(ref)
        kw = dict(ref_audio_codes=codes, ref_text=rtext) if prev is None else \
            dict(ref_audio_codes_list=[codes, prev[0]], ref_texts=[rtext, prev[1]])
        rows: list = []
        dec = self.model._decode_audio
        self.model._decode_audio = lambda r: (rows.extend(r), dec(r))[1]  # keep the generated codes
        try:
            parts = [np.asarray(g.audio, np.float32).reshape(-1) for g in
                     self.model.generate(text=text, temperature=TEMPERATURE, top_p=TOP_P, seed=seed,
                                         max_new_tokens=max_steps(text), **kw)]
        finally:
            self.model._decode_audio = dec
        self.mx.clear_cache()
        x = np.concatenate(parts) if parts else np.zeros(1, np.float32)
        y = cut_tail(x, self.rate)
        return y, self._context(rows, len(y) / max(1, len(x)), spoken(text))

    def _context(self, rows: list, keep: float, text: str):
        """(delayed codes, words) for the kept part of a take, in the reference layout; None if too short/long."""
        import numpy as np
        from mlx_audio.tts.models.higgs_audio_v3.model import apply_delay_pattern
        if not rows:
            return None
        d = np.array(self.mx.stack(rows))
        n = d.shape[1]
        t = d.shape[0] - n + 1
        fr = int(round(keep * t))
        if t <= 0 or fr < 8 or fr > CTX_MAX_S * STEPS_PER_S:
            return None
        u = np.stack([d[k:k + t, k] for k in range(n)], 1)[:fr]
        if (u >= self.model.config.audio_boc_token_id).any():  # an end/begin marker inside: not clean audio codes
            return None
        c = self.model.config
        return apply_delay_pattern(self.mx.array(u), boc_id=c.audio_boc_token_id, eoc_id=c.audio_eoc_token_id), text

    def spk(self):
        """The speaker-verification model (ECAPA, ~40 MB), or None when it isn't installed (words-only takes)."""
        if self._spk is None:
            p = self.home / SPK_DIR / "model.safetensors"
            if not p.exists():
                self._spk = False
            else:
                from mlx_audio.codec.models.ecapa_tdnn.speaker import EcapaSpeakerEmbeddingExtractor
                self._spk = EcapaSpeakerEmbeddingExtractor.from_pretrained(p.parent)
        return self._spk or None

    def embed(self, x, rate: int | None = None):
        """Unit speaker embedding of a take (np, 192), or None (no model / under 0.5 s)."""
        import numpy as np
        m = self.spk()
        rate = rate or self.rate
        if m is None or len(x) < rate // 2:
            return None
        n = int(len(x) * 16000 / rate)
        y = np.interp(np.linspace(0, len(x) - 1, n), np.arange(len(x)), x).astype(np.float32)
        return np.array(m.encode(self.mx.array(y)))

    def anchor(self, name: str):
        """The voice's speaker anchor: the embedding of its reference take (refs/<name>.spk.npy when pre-made)."""
        if name not in self._anchors:
            import numpy as np
            f = self.home / "refs" / f"{name}.spk.npy"
            if f.exists():
                self._anchors[name] = np.load(f)
            else:
                import soundfile as sf
                x, sr = sf.read(self.home / "refs" / self._refs[name]["wav"], dtype="float32")
                self._anchors[name] = self.embed(x.mean(1) if x.ndim > 1 else x, sr)
        return self._anchors[name]

    def sim_to(self, ref: str, emb, extra=()):
        """Speaker cosine of a take's embedding to the voice as heard so far: voice `ref`'s anchor plus the clip's
        already accepted pieces of it (`extra`), or None without the model. Pieces continued from each other stay
        close to each other but walk a little away from the reference take, so the clip's own voice counts too."""
        import numpy as np
        a = self.anchor(ref)
        if a is None or emb is None:
            return None
        t = a + sum((np.asarray(e) for e in extra if e is not None), np.zeros_like(a))
        return round(float(emb @ (t / max(1e-9, float(np.linalg.norm(t))))), 3)


def check_clip(wav: Path, times: list, home: Path = HOME, first: int = 0, min_s: float = 1.0) -> dict:
    """The speaker check on a finished clip (voice_spk_check): sentences `first`.. from times.json (runs shorter than
    `min_s` joined to the next), one ECAPA embedding each; {"n", "pair_min", "pair_mean", "ok"} with ok = pair_mean >=
    CLIP_MEAN and pair_min >= CLIP_MIN. Loads only the speaker model (no Higgs)."""
    import numpy as np
    import soundfile as sf
    from mlx_audio.codec.models.ecapa_tdnn.speaker import EcapaSpeakerEmbeddingExtractor
    import mlx.core as mx
    m = EcapaSpeakerEmbeddingExtractor.from_pretrained(Path(home) / SPK_DIR)
    x, sr = sf.read(str(wav), dtype="float32")
    x = x.mean(1) if x.ndim > 1 else x
    spans, cur = [], None
    for t0, t1, _ in times[first:]:
        cur = [t0, t1] if cur is None else [cur[0], t1]
        if cur[1] - cur[0] >= min_s:
            spans.append(cur)
            cur = None
    if cur is not None:
        if spans:
            spans[-1][1] = cur[1]
        else:
            spans.append(cur)
    embs = []
    for a, b in spans:
        y = x[int(a * sr):int(b * sr)]
        y = np.interp(np.linspace(0, len(y) - 1, int(len(y) * 16000 / sr)), np.arange(len(y)), y).astype(np.float32)
        embs.append(np.array(m.encode(mx.array(y))))
    c = consistency(embs)
    return {"n": len(embs), **c, "ok": c["pair_mean"] >= CLIP_MEAN and c["pair_min"] >= CLIP_MIN}


def cut_tail(x, rate: int, thr: float = 0.012, stop_s: float = 1.5):
    """Everything after the first silence run >= stop_s once speech has started (the model's missing end token)."""
    import numpy as np
    e = np.convolve(np.abs(x), np.ones(240) / 240, "same") > thr
    idx = np.where(e)[0]
    if not len(idx):
        return x
    run = 0
    for j in range(idx[0], len(x), 240):
        run = run + 240 if not e[j] else 0
        if run >= stop_s * rate:
            return x[:j - run + int(0.3 * rate)]
    return x


def clip_to_words(x, rate: int, ws: list, quiet_db: float = -45.0, run_s: float = 0.2) -> tuple:
    """(the take without stray sounds before its first / after its last word, the cut's start in s). Higgs sometimes
    adds a blip or half a syllable after a pause; the first `run_s` silence after Whisper's last word (or before its
    first) is where the piece ends (starts), keeping 0.1 s (0.05 s) so word ends and breaths stay."""
    import numpy as np
    if not ws or len(x) < rate // 10:
        return x, 0.0
    hop = int(0.01 * rate)
    m = len(x) // hop
    db = 10 * np.log10(np.maximum((np.asarray(x[:m * hop], np.float64).reshape(m, hop) ** 2).mean(axis=1), 1e-12))
    quiet = db < db.max() + quiet_db
    need = int(run_s / 0.01)
    a, b = int(ws[0][1] / 0.01), min(m, int(ws[-1][2] / 0.01) + 1)
    end, run = len(x), 0
    for i in range(b, m):
        run = run + 1 if quiet[i] else 0
        if run >= need:
            end = min(len(x), (i - run + 1) * hop + int(0.1 * rate))
            break
    start, run = 0, 0
    for i in range(min(a, m) - 1, -1, -1):
        run = run + 1 if quiet[i] else 0
        if run >= need:
            start = max(0, (i + run) * hop - int(0.05 * rate))
            break
    return x[start:end], start / rate


def _piece(x, rate: int, ws: list, sents: list[str], meant: list[str], ref: str, e: float) -> dict:
    """A take as a voice_mix piece: stray sounds cut (clip_to_words), sentence times from the words."""
    x, off = clip_to_words(x, rate, ws)
    ws = [(w, a - off, b - off) for w, a, b in ws]
    tt = (split_by_words(meant, ws, len(x) / rate) if len(meant) > 1 else [[0.0, len(x) / rate]]) \
        or _silence_split(x, rate, sents)
    return {"audio": x, "speaker": ref, "wer": round(e, 3),
            "sents": [[round(max(0.0, a), 3), round(min(len(x) / rate, b), 3), m] for (a, b), m in zip(tt, meant)]}


def _silence_split(x, rate: int, sentences: list[str]) -> list[list[float]]:
    """Fallback sentence times for a one-pass take: the pause nearest each sentence's expected start (by its share
    of the words) is the boundary."""
    import numpy as np
    total = len(x) / rate
    shares = np.cumsum([max(1, len(words(s))) for s in sentences])[:-1] / max(1, sum(max(1, len(words(s))) for s in sentences))
    hop = int(0.01 * rate)
    e = np.array([np.abs(x[i:i + hop]).mean() for i in range(0, len(x) - hop, hop)]) if len(x) > hop else np.zeros(1)
    quiet = e < max(1e-4, 0.08 * (np.percentile(e, 95) if len(e) else 1))
    cuts = []
    for sh in shares:
        want = int(sh * len(e))
        cand = [i for i in range(max(0, want - 80), min(len(e), want + 80)) if quiet[i]]
        cuts.append((min(cand, key=lambda i: abs(i - want)) if cand else want) * hop / rate)
    bounds = [0.0, *cuts, total]
    return [[round(bounds[i], 3), round(bounds[i + 1], 3)] for i in range(len(sentences))]


def groups(sents: list[str], max_words: int = None) -> list[list[str]]:
    """Consecutive sentences packed into one-pass groups of at most `max_words` spoken words (a longer single
    sentence is its own group). Long one-pass takes drift (v8 test: no 30+ word take came out word-perfect); short
    ones keep one breath and one level across the seam."""
    max_words = max_words or ONE_PASS_WORDS
    out: list[list[str]] = []
    n = 0
    for s in sents:
        w = len(spoken(s).split())
        if out and n + w <= max_words:
            out[-1].append(s)
            n += w
        else:
            out.append([s])
            n = w
    return out


def speak(eng: "Engine", lines: list[tuple[str, str]], kind: str = "", log=print, budget_s: float = None,
          takes: int | None = None) -> list[dict]:
    """Pieces for voice_mix: [{"audio", "speaker", "wer", "spk", "sents": [[t0, t1, caption], ...] (s, piece-relative)}].
    lines = [(ref name, text)], text plain (tagged by tag_line) or already tagged. Sentences go in one-pass groups
    (groups()); a group take that slips (a wrong word or a different-sounding man, slipped()) is redone sentence by
    sentence. Every take is checked by Whisper and the speaker model and the best (score()) kept; each voice's last
    accepted piece (<= CTX_MAX_WER off, with what Whisper heard as its words) is the context for its next group
    (Engine.say prev). Past `budget_s` s no more retries are
    started (first takes only), so a clip stays inside voice.py's timeout. `takes` overrides the tries per sentence
    (the pre-rendered cold open can afford more)."""
    import time
    from voice import phrases  # the same sentence split as every other engine
    t_end = time.monotonic() + (BUDGET_S if budget_s is None else budget_s)
    first = True
    pieces: list[dict] = []
    prev: dict = {}  # voice -> context (codes, heard words) of its last accepted take
    heard_as: dict = {}  # voice -> speaker embeddings of its accepted pieces (sim_to's "voice so far")

    def take(ref, text, seed, meant, grp, tag, k=0):
        # retakes alternate: continued from the last piece, then a fresh draw (a short line after a long context can
        # come out garbled, "Tune to ESPN2." -> "to."); the speaker check holds the fresh ones to the same voice
        x, ctx = eng.say(ref, text, seed, prev.get(ref) if k % 2 == 0 else None)
        heard, ws = eng.hear(x, names(grp))
        emb = eng.embed(x)
        e, sim = wer(meant, heard), eng.sim_to(ref, emb, heard_as.get(ref, []))
        ctx = (ctx[0], heard) if ctx is not None and heard else ctx  # the transcript that matches the audio
        log(f"higgs {ref} {tag} wer={e:.3f} spk={sim} ctx={'y' if ref in prev and k % 2 == 0 else 'n'} heard={heard!r}")
        return {"e": e, "sim": sim, "x": x, "ws": ws, "ctx": ctx, "emb": emb}

    def keep(ref, t, grp, meant_list):
        pieces.append(_piece(t["x"], eng.rate, t["ws"], grp, meant_list, ref, t["e"]) | {"spk": t["sim"]})
        heard_as.setdefault(ref, []).append(t["emb"])
        if t["e"] <= CTX_MAX_WER and t["ctx"] is not None:
            prev[ref] = t["ctx"]

    for ref, text in lines:
        if TAG.search(text):  # written with tags (the cold open): spoken as written
            sents = _tagged_sentences(text)
        else:
            sents = [tag_line(s, kind, first=first and i == 0) for i, s in enumerate(phrases(text) or [text])]
        first = False
        for gi, grp in enumerate(groups(sents)):
            meant = [spoken(s) for s in grp]
            tries = (min(2, takes) if takes else 1) if len(grp) > 1 else \
                (takes or (SHORT_TRIES if len(meant[0].split()) <= 5 else SENTENCE_TRIES))
            best = None
            for k in range(tries):
                if k and time.monotonic() > t_end:
                    break
                t = take(ref, " ".join(grp), SEED + 7 * gi + 100 * k + len(pieces), " ".join(meant), grp,
                         f"g{gi} n={len(grp)} take{k}", k)
                if best is None or score(t["e"], t["sim"]) < score(best["e"], best["sim"]):
                    best = t
                if not slipped(t["e"], t["sim"]):
                    break
            if not slipped(best["e"], best["sim"]) or len(grp) == 1 or time.monotonic() > t_end:
                keep(ref, best, grp, meant)
                continue
            per = []
            for si, s in enumerate(grp):  # the group slipped: each sentence on its own
                sb = None
                tries = takes or (SHORT_TRIES if len(meant[si].split()) <= 5 else SENTENCE_TRIES)
                for k in range(tries):
                    if k and time.monotonic() > t_end:
                        break
                    t = take(ref, s, SEED + 31 * si + 100 * k + 7 + len(pieces), meant[si], [s], f"g{gi} s{si} take{k}", k)
                    if sb is None or score(t["e"], t["sim"]) < score(sb["e"], sb["sim"]):
                        sb = t
                    if not slipped(t["e"], t["sim"]):
                        break
                per.append(sb)
            n = sum(len(words(m)) for m in meant) or 1
            avg = sum(score(p["e"], p["sim"])[0] * len(words(m)) for p, m in zip(per, meant)) / n
            if score(best["e"], best["sim"])[0] <= avg:  # the group take is no worse
                keep(ref, best, grp, meant)
                continue
            for t, s, m in zip(per, grp, meant):
                keep(ref, t, [s], [m])
    for ref, embs in heard_as.items():
        c = consistency([e for e in embs if e is not None])
        log(f"higgs spk {ref} pieces={len(embs)} pair_min={c['pair_min']} pair_mean={c['pair_mean']}")
    return pieces


def _tagged_sentences(text: str) -> list[str]:
    """Split already-tagged text into sentences, keeping each sentence's leading tags with it."""
    parts = re.split(r"(?<=[.!?])\s+(?=(?:<\|[a-z_]+:[a-z_]+\|>)*[A-Z\"'])", text.strip())
    return [p.strip() for p in parts if p.strip()]


if __name__ == "__main__":  # voice_spk_check, in the Higgs venv: python -I voice_higgs.py check clip.wav times.json [first]
    import sys
    if len(sys.argv) >= 4 and sys.argv[1] == "check":
        r = check_clip(Path(sys.argv[2]), json.loads(Path(sys.argv[3]).read_text()),
                       first=int(sys.argv[4]) if len(sys.argv) > 4 else 0)
        print(json.dumps(r))
        sys.exit(0 if r["ok"] else 1)
    print("usage: voice_higgs.py check clip.wav times.json [first_sentence]")
    sys.exit(2)
