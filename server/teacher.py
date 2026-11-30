"""
Opus nightly teacher (Charlie, iMessage 2026-11-30): Opus writes the reply Picky SHOULD send for real and made-up
asks, through Picky's exact live draft prompt, so the local model can learn from it without a fine-tune.

STATUS 2026-11-30: BLOCKED. On the first run Anthropic's safeguard flagged every teacher call ("reasoning_extraction":
Opus output requested as training examples for another model). The request is not reworded to get past it; the night
stops on that flag and writes <private>/teacher/BLOCKED, which keeps every later night from calling Opus. Not merged
to main, not scheduled. The retrieval rider is built and off; with no examples it adds nothing.

  - NO fine-tune (Charlie said no rented GPU; ledger M12/M13: the 11-15 LoRA trained on stand-in prompts and lost).
    Every example keeps the exact messages gemma saw (system prefix + riders + brief) next to Opus's reply and
    gemma's own draft, so the data is ready for any future training on the REAL prompt.
  - Help now through the prompt: up to SHOTS timeless examples similar to the incoming ask ride in the full-lane
    draft's rider (picky_brain), as <slot> templates so no old football fact reads as truth. Lexical retrieval
    only (no embedding model: 16 GB box). Behind the `shots` switch (below), off unless the replay A/B won.
    Not the failed few-shot ideas: P3 (static shots in the system prompt) and P4 (banter-bank lines as fake turns
    picked by regex) were joke banks; these are behavior examples (answer first, use the data, no dodge) written
    on the live prompt, retrieved per ask, as a rider in the latest user turn.
  - Opus is never in the live reply path: the nightly run is offline; the live side only reads a local file.

Files (cfb-pickem-private/teacher, 0600; member text stays here, this file is code only):
  config.json       {"nightly_cap": 50, "shots": false}: nightly_cap = Opus examples per night (the one usage
                    knob); shots = the live switch for retrieved examples (re-read on mtime, no restart).
                    PICKY_TEACHER_SHOTS=1/0 overrides `shots` (the A/B arms).
  examples.jsonl    one light row per example: id, date, season, week, source real|coach|variation, mode, q,
                    lane, category, scope timeless|week, reply, template, move, gemma (gemma's draft), ok, why
  contexts/<date>.jsonl  {id, messages}: the exact draft messages gemma got (for future training)
  heldout.json      asks held out of teacher data and retrieval forever (the A/B's held-out set)
  asks/<date>.json  the night's made-up variations
  ab/               A/B reports
  teacher.log       one line per step

Usage budget: before every batch of BATCH Opus calls, budget_stop() runs the picky_claude gate (kill switch,
binary, subscription auth; a usage-limit / login reply marks auth down so the next check stops) plus headroom
rules: Picky's live Claude mode on during the game-day freeze = no teacher; today's total Claude minutes over
DAY_MINUTES (every caller, from the usage log) = stop. Calls log as non-booster caller "teacher"
(PICKY_NONBOOSTER_JOB, so the daytime booster cap is untouched).

  teacher.py night [--cap N] [--ref main] [--dry-run]   the nightly run (capture under the exam lock, then Opus)
  teacher.py ab [--ref REF] [--runs 2]                  replay A/B: shots off vs on, flub fixtures + held-out asks
  teacher.py show "<ask>"                               the rider a text would get (shots forced on)
  teacher.py stats
"""
from __future__ import annotations

import argparse
import datetime as dt
import hashlib
import json
import os
import random
import re
import subprocess
import sys
import time
from pathlib import Path
from zoneinfo import ZoneInfo

HERE = Path(__file__).resolve().parent
CT = ZoneInfo("America/Chicago")
PRIVATE = Path(os.environ.get("PICKY_PRIVATE_DIR", "/Users/Agent/cfb-pickem-private"))
DIR = Path(os.environ.get("PICKY_TEACHER_DIR", PRIVATE / "teacher"))
CONFIG = DIR / "config.json"
EXAMPLES = DIR / "examples.jsonl"
HELDOUT = DIR / "heldout.json"
LOG = DIR / "teacher.log"
SCORECARD_DIRS = (PRIVATE / "scorecard", PRIVATE / "scorecards")  # the scorecard's held-out items: never used
FLUB_FIXTURES = PRIVATE / "eval" / "replay" / "fixtures-flubs.json"
EXCHANGES = PRIVATE / "picky_exchanges.jsonl"
COACH_LESSONS = PRIVATE / "coach" / "lessons.jsonl"
GENIUS_DIR = PRIVATE / "genius"
LOCK = "/tmp/picky-exam.lock"

DEFAULTS = {"nightly_cap": 50, "shots": False, "variation_team": None}
BATCH = 10                 # Opus calls between budget checks
DAY_MINUTES = 360          # stop when today's Claude minutes (all callers) pass this: leave the rest for live/boosters
SHOTS = 3                  # examples per ask, at most
MIN_SCORE = 0.18           # lexical similarity floor: below it, no example rides
NEAR = 0.6                 # word-set overlap at which an ask counts as the same ask (holdout / dedup)
TEMPLATE_CHARS, MOVE_CHARS = 240, 140
CATEGORIES = ["answer_first", "use_data", "no_dodge", "honest_gap", "multi_part", "pushback", "voice",
              "roast_with_answer", "rules"]
SCHEMA = {"type": "object", "properties": {
    "reply": {"type": "string"},
    "template": {"type": "string"},
    "move": {"type": "string"},
    "category": {"type": "string", "enum": CATEGORIES},
    "scope": {"type": "string", "enum": ["timeless", "week"]}},
    "required": ["reply", "template", "move", "category", "scope"]}

TEACHER_NOTE = """

=== TEACHER MODE (offline) ===
Everything above is the exact prompt the small local model that plays Picky gets for this text. You are writing
the reply Picky SHOULD send, as a training example for that model. Priorities, in order:
1. Helpful and accurate. Answer the actual ask in the first sentence. Use the specific data given above (records,
   lines, cards, standings, rules, news) instead of generalities. If the data truly isn't there, say so in one plain
   line and give the closest useful thing you do have. Never dodge, deflect, change the subject, or send them to the
   site or the commissioner when the answer is above. Answer every part of a multi-part ask.
2. Voice: Picky's voice as described above, a sharp CFB buddy texting, not a report.
3. Roasts: optional, one line, after the answer, never instead of it.
Follow every rule above (unlocked picks stay private, group vs DM length, no markdown, team names not real names).
Never state a number, record, injury, line or result that isn't above.
Fill the fields: reply = that text. template = the same reply with every week-specific team, player, coach, member,
number, record, line, place and date swapped for a short <slot> (<team>, <member>, <record>, <line>, <stat>, <date>,
<player>...), so it shows the move without carrying old facts. move = one sentence on what the reply does right that
a weaker model tends to miss. category = the main behavior it shows. scope = "timeless" when the same move fits the
same kind of ask any week, "week" when it only makes sense this week."""

VARIATIONS_SYSTEM = """You write realistic test texts for Picky, the AI member of a 13-person college football pick'em
league's iMessage group (4 games a week against the spread, 1 point per cover; there's a site with standings, a
blackjack side game called the Pit, and a CFP-style league playoff). Members text him questions in the group or by DM.
Return new asks that sound like these real ones (short, lowercase-ish, typos fine) but are NOT copies or light
rewordings of them. Cover what a small model gets wrong: plain data asks (records, ATS, standings, lines, cut line),
multi-part asks, "who should I pick" / "best bet" asks, pushback on a call he made, rules questions, asks the data
may not cover, roast-plus-question mixes, and opinion asks. Most should need judgment or a few facts put
together (reads on a game, "should I", "why", "is X legit", pushback, playoff and rankings talk, news, a stat ask
wrapped in trash talk), not one bare lookup like "what's my record": code answers those. It is late season (conference championships, CFP
rankings, bowls). Don't invent league members' names; "I", "me", "we" and team names are fine."""
VARIATIONS_SCHEMA = {"type": "object", "properties": {"asks": {"type": "array", "items": {
    "type": "object", "properties": {"q": {"type": "string"}, "mode": {"type": "string", "enum": ["dm", "group"]}},
    "required": ["q", "mode"]}}}, "required": ["asks"]}


# ---------------------------------------------------------------------------------------------------------------
# small helpers
# ---------------------------------------------------------------------------------------------------------------

def log(msg: str) -> None:
    line = f"[{dt.datetime.now(CT).strftime('%Y-%m-%d %H:%M:%S')}] {msg}"
    print(line, flush=True)
    try:
        DIR.mkdir(parents=True, exist_ok=True)
        with open(LOG, "a") as f:
            f.write(line + "\n")
    except OSError:
        pass


def write_private(path: Path, text: str) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_suffix(path.suffix + ".tmp")
    tmp.write_text(text)
    os.chmod(tmp, 0o600)
    tmp.replace(path)


def append_private(path: Path, rows: list[dict]) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    new = not path.exists()
    with open(path, "a") as f:
        for r in rows:
            f.write(json.dumps(r) + "\n")
    if new:
        os.chmod(path, 0o600)


_STOP = set("a an the is are was were be been am i me my you your he she it we they them this that these those to of "
            "in on at for with and or but so if do does did what whats what's who whos who's how hows why when "
            "where which picky hey yo just like get got gonna any some about can could would should will im i'm "
            "u ur its it's there their than then up out".split())


def words(text: str) -> list[str]:
    return [w for w in re.findall(r"[a-z0-9']+", (text or "").lower().replace("@picky", " ")) if w not in _STOP]


def norm(q: str) -> str:
    return " ".join(re.findall(r"[a-z0-9']+", (q or "").lower().replace("@picky", " ")))


def overlap(a: str, b: str) -> float:
    """Word-set Jaccard of two asks (stopwords out)."""
    x, y = set(words(a)), set(words(b))
    if not x or not y:
        return 1.0 if norm(a) == norm(b) else 0.0
    return len(x & y) / len(x | y)


def config() -> dict:
    try:
        cfg = json.loads(CONFIG.read_text())
        return {**DEFAULTS, **(cfg if isinstance(cfg, dict) else {})}
    except (OSError, ValueError):
        return dict(DEFAULTS)


def nightly_cap() -> int:
    try:
        return max(0, int(config().get("nightly_cap", DEFAULTS["nightly_cap"])))
    except (TypeError, ValueError):
        return DEFAULTS["nightly_cap"]


# ---------------------------------------------------------------------------------------------------------------
# held-out asks: the scorecard's items, the A/B's held-out set and the flub fixtures never become teacher data
# ---------------------------------------------------------------------------------------------------------------

def _strings_in(obj, out: list[str], depth: int = 0) -> None:
    """Every ask-like string in a scorecard file (keys q / question / ask / text / turns)."""
    if depth > 6:
        return
    if isinstance(obj, dict):
        for k, v in obj.items():
            if k in ("q", "question", "ask", "text", "prompt") and isinstance(v, str):
                out.append(v)
            elif k == "turns" and isinstance(v, list):
                out.extend(t for t in v if isinstance(t, str))
            else:
                _strings_in(v, out, depth + 1)
    elif isinstance(obj, list):
        for v in obj:
            _strings_in(v, out, depth + 1)


def scorecard_asks() -> list[str]:
    out: list[str] = []
    for d in SCORECARD_DIRS:
        if not d.is_dir():
            continue
        for f in sorted(list(d.rglob("*.json")) + list(d.rglob("*.jsonl"))):
            try:
                txt = f.read_text()
                objs = [json.loads(x) for x in txt.splitlines() if x.strip()] if f.suffix == ".jsonl" else [json.loads(txt)]
            except (OSError, ValueError):
                continue
            for o in objs:
                _strings_in(o, out)
    return [s for s in out if 2 <= len(s.split()) <= 60]


def heldout_items() -> list[dict]:
    try:
        return json.loads(HELDOUT.read_text())["items"]
    except (OSError, ValueError, KeyError):
        return []


def flub_asks() -> list[str]:
    try:
        return [t for f in json.loads(FLUB_FIXTURES.read_text()) for t in (f.get("turns") or [f.get("q") or ""]) if t]
    except (OSError, ValueError):
        return []


def blocked_asks() -> list[str]:
    """Asks no teacher example may come from (and retrieval never serves): scorecard + held-out + flub fixtures."""
    return scorecard_asks() + [i["q"] for i in heldout_items()] + flub_asks()


def is_blocked(q: str, blocked: list[str]) -> bool:
    n = norm(q)
    return any(n == norm(b) or overlap(q, b) >= NEAR for b in blocked)


# ---------------------------------------------------------------------------------------------------------------
# LIVE SIDE: retrieval + the rider (pure code, local file only; never raises)
# ---------------------------------------------------------------------------------------------------------------

_cache: dict = {"sig": None, "rows": [], "df": {}, "cfg_mtime": None, "cfg": dict(DEFAULTS)}


def shots_on() -> bool:
    env = os.environ.get("PICKY_TEACHER_SHOTS")
    if env in ("0", "1"):
        return env == "1"
    try:
        m = CONFIG.stat().st_mtime_ns
    except OSError:
        return False
    if m != _cache["cfg_mtime"]:
        _cache.update(cfg_mtime=m, cfg=config())
    return bool(_cache["cfg"].get("shots"))


def _load() -> list[dict]:
    """Timeless, checked examples not blocked by the scorecard / held-out sets, cached on the files' mtimes."""
    sig = []
    for p in [EXAMPLES, HELDOUT] + [d for d in SCORECARD_DIRS]:
        try:
            sig.append(p.stat().st_mtime_ns)
        except OSError:
            sig.append(None)
    sig = tuple(sig)
    if sig == _cache["sig"]:
        return _cache["rows"]
    rows = []
    try:
        lines = EXAMPLES.read_text().splitlines()
    except OSError:
        lines = []
    for line in lines:
        try:
            r = json.loads(line)
        except ValueError:
            continue
        if r.get("ok") and r.get("scope") == "timeless" and r.get("template"):
            rows.append(r)
    blocked = scorecard_asks() + [i["q"] for i in heldout_items()]
    rows = [r for r in rows if not is_blocked(r["q"], blocked)]
    df: dict[str, int] = {}
    for r in rows:
        r["_w"] = set(words(r["q"]))
        for w in r["_w"]:
            df[w] = df.get(w, 0) + 1
    _cache.update(sig=sig, rows=rows, df=df)
    return rows


def retrieve(q: str, n: int = SHOTS, exclude: list[str] | None = None) -> list[dict]:
    """Up to n timeless examples most like q: idf-weighted word overlap, a near-identical ask skipped (its old
    facts would tempt a copy), at most one example per move category."""
    import math
    rows = _load()
    qw = set(words(q))
    if not rows or not qw:
        return []
    N = len(rows)
    idf = {w: math.log(1 + N / (1 + _cache["df"].get(w, 0))) for w in qw}
    scored = []
    for r in rows:
        common = qw & r["_w"]
        if not common:
            continue
        s = sum(idf[w] for w in common) / (sum(idf.values()) + 0.5 * len(r["_w"] - qw) + 1e-9)
        if norm(r["q"]) == norm(q) or (exclude and is_blocked(r["q"], exclude)):
            continue
        scored.append((s, r))
    scored.sort(key=lambda x: -x[0])
    out, cats = [], set()
    for s, r in scored:
        if s < MIN_SCORE or len(out) >= n:
            break
        if r.get("category") in cats:
            continue
        cats.add(r.get("category"))
        out.append(r)
    return out


def _clip(s: str, n: int) -> str:
    s = " ".join((s or "").split())
    return s if len(s) <= n else s[: n - 1].rsplit(" ", 1)[0] + "…"


def rider(q: str) -> str:
    """The examples block for the full-lane draft ('' when the switch is off or nothing is similar)."""
    try:
        if not shots_on():
            return ""
        ex = retrieve(q)
    except Exception:  # noqa: BLE001  a teacher problem never blocks a reply
        return ""
    if not ex:
        return ""
    lines = ["REPLY EXAMPLES (how good replies handled asks like this in other weeks; copy the approach, not the "
             "words. Each <slot> stands for a fact from THIS prompt; never reuse an old name, number or joke):"]
    for r in ex:
        lines.append(f'- Ask: "{_clip(r["q"], 90)}" -> {_clip(r["template"], TEMPLATE_CHARS)} '
                     f"(Why it works: {_clip(r['move'], MOVE_CHARS)})")
    return "\n".join(lines)


# ---------------------------------------------------------------------------------------------------------------
# NIGHTLY: asks -> capture (side sidecar, exact draft prompt) -> Opus -> examples
# ---------------------------------------------------------------------------------------------------------------

def _season_week() -> tuple[int | None, int | None]:
    try:
        g = json.loads(sorted(GENIUS_DIR.glob("questions-w*.json"))[-1].read_text())
        return g.get("season"), g.get("week")
    except (IndexError, OSError, ValueError):
        return None, None


def real_asks() -> list[dict]:
    """Distinct member asks from the exchange log (no test / side / exam rows) + live coach questions."""
    out, seen = [], set()
    try:
        rows = [json.loads(x) for x in EXCHANGES.read_text().splitlines() if x.strip()]
    except OSError:
        rows = []
    for r in rows:
        if r.get("test") or r.get("side") or not r.get("team") or not (r.get("q") or "").strip():
            continue
        n = norm(r["q"])
        if n in seen:
            continue
        seen.add(n)
        out.append({"q": r["q"].strip(), "mode": "dm" if r.get("mode") in ("dm", "web") else "group",
                    "team": r.get("team"), "source": "real"})
    try:
        lessons = [json.loads(x) for x in COACH_LESSONS.read_text().splitlines() if x.strip()]
    except OSError:
        lessons = []
    for r in lessons:
        q = (r.get("question") or "").strip()
        if r.get("side") not in ("group", "dm") or not q or q.startswith("[") or norm(q) in seen:
            continue
        seen.add(norm(q))
        out.append({"q": q, "mode": r["side"], "team": r.get("team"), "source": "coach"})
    return out


def full_lane(q: str) -> bool:
    """Would the router send this to the full brain (where the examples ride)? Pure rules, no model."""
    try:
        import router
        return router.classify(q).lane == "full"
    except Exception:  # noqa: BLE001
        return True


def _seed_asks(real: list[dict], k: int = 40) -> list[str]:
    seeds = [r["q"] for r in real]
    for f in sorted(GENIUS_DIR.glob("questions-w*.json"))[-2:]:
        try:
            seeds += [t for it in json.loads(f.read_text()).get("items") or [] for t in it.get("turns") or []]
        except (OSError, ValueError):
            pass
    random.Random(len(seeds)).shuffle(seeds)
    return seeds[:k]


def make_variations(real: list[dict], n: int, date: str) -> list[dict]:
    """n made-up asks (one Opus call, cached per night in asks/<date>.json)."""
    path = DIR / "asks" / f"{date}.json"
    try:
        return json.loads(path.read_text())
    except (OSError, ValueError):
        pass
    import picky_claude
    prompt = ("Real texts members sent:\n" + "\n".join(f"- {s}" for s in _seed_asks(real))
              + f"\n\nWrite {n} new asks.")
    p = picky_claude.run(prompt, timeout=300, caller="teacher", schema=VARIATIONS_SCHEMA,
               extra=["--system-prompt", VARIATIONS_SYSTEM, "--setting-sources", "", "--no-session-persistence"],
               cwd=_neutral_cwd())
    asks = (_structured(p.stdout) or {}).get("asks") or []
    out = [{"q": a["q"].strip(), "mode": a.get("mode") or "dm", "team": None, "source": "variation"}
           for a in asks if (a.get("q") or "").strip()]
    write_private(path, json.dumps(out, indent=1))
    return out


def _neutral_cwd() -> Path:
    d = Path(os.environ.get("TMPDIR", "/tmp")) / "picky-teacher-cwd"
    d.mkdir(parents=True, exist_ok=True)
    return d


def _structured(stdout: str) -> dict | None:
    try:
        d = json.loads(stdout)
    except (ValueError, TypeError):
        return None
    if not isinstance(d, dict) or d.get("is_error"):
        return None
    res = d.get("structured_output")
    return res if isinstance(res, dict) else None


def ensure_heldout(real: list[dict], variations: list[dict]) -> list[dict]:
    """The A/B's held-out set, written once and kept: 10 real full-lane asks + 15 variations."""
    items = heldout_items()
    if items:
        return items
    rng = random.Random(20261130)
    flubs = flub_asks()
    pool_r = [r for r in real if full_lane(r["q"]) and not is_blocked(r["q"], flubs + scorecard_asks())]
    pool_v = [v for v in variations if full_lane(v["q"]) and not is_blocked(v["q"], flubs + scorecard_asks())]
    pick = rng.sample(pool_r, min(10, len(pool_r))) + rng.sample(pool_v, min(15, len(pool_v)))
    items = [{"id": f"ho-{i + 1}", "q": p["q"], "mode": p["mode"], "team": p.get("team"), "source": p["source"]}
             for i, p in enumerate(pick)]
    write_private(HELDOUT, json.dumps({"made": dt.date.today().isoformat(), "items": items}, indent=1))
    return items


def done_asks() -> set[str]:
    try:
        return {norm(json.loads(x)["q"]) for x in EXAMPLES.read_text().splitlines() if x.strip()}
    except (OSError, ValueError, KeyError):
        return set()


def pick_asks(cap: int, date: str) -> list[dict]:
    """Tonight's candidate asks: real ones not taught yet first, then made-up ones (tonight's batch, then any left
    from earlier nights); nothing blocked, full-lane asks only."""
    real = real_asks()
    variations = make_variations(real, max(60, cap * 3), date)
    ensure_heldout(real, variations)
    for f in sorted((DIR / "asks").glob("*.json"), reverse=True):
        try:
            variations += json.loads(f.read_text())
        except (OSError, ValueError):
            pass
    blocked, done = blocked_asks(), done_asks()
    team = config().get("variation_team")  # made-up DM asks text as this member; none = ask in the group
    variations = [dict(v, team=team) if team else dict(v, mode="group") for v in variations]
    out, seen = [], set()
    for a in real + variations:
        n = norm(a["q"])
        if n in seen or n in done or is_blocked(a["q"], blocked) or not full_lane(a["q"]):
            continue
        seen.add(n)
        out.append(a)
    return out[: int(cap * 1.4) + 2]  # some route off the full lane at run time (brief / fact lanes)


def as_fixture(a: dict, i: int, prefix: str) -> dict:
    return {"id": f"{prefix}-{i + 1}", "q": a["q"], "turns": [a["q"]], "mode": a["mode"], "team": a.get("team"),
            "expect": {}}


def capture(asks: list[dict], ref: str, port: int = 8817, shots: str = "0") -> tuple[list[dict], dict, str]:
    """Every ask once through a side sidecar of `ref` (inside the exam lock: the caller holds it) with the
    draft prompt traced: ([{id, q, mode, lane, reply, gemma, messages}], answers, sha)."""
    import real_replay as rr
    fixtures = [as_fixture(a, i, "t") for i, a in enumerate(asks)]
    run_dir = Path(f"/private/tmp/picky-replay-run/{os.getpid()}")
    trace = run_dir / "trace.jsonl"
    if trace.exists():
        trace.unlink()
    os.environ["PICKY_BRAIN_TRACE_PROMPT"] = "1"
    os.environ["PICKY_TEACHER_SHOTS"] = shots
    answers, sha = rr.replay(fixtures, ref, port)
    rows = []
    try:
        traces = [json.loads(x) for x in trace.read_text().splitlines() if x.strip()]
    except OSError:
        traces = []
    for fx in fixtures:
        a = answers.get(fx["id"]) or {}
        t = next((t for t in traces if t.get("messages") and norm(t.get("q")) and
                  (norm(t["q"]) in norm(fx["q"]) or norm(fx["q"]) in norm(t["q"]))), None)
        if t is not None:
            traces.remove(t)
        rows.append({"id": fx["id"], "q": fx["q"], "mode": fx["mode"], "team": fx.get("team"),
                     "lane": a.get("lane"), "reply": a.get("reply"), "messages": (t or {}).get("messages"),
                     "gemma": ((t or {}).get("drafts") or [{}])[0].get("text")})
    return rows, answers, sha


def budget_stop(now: dt.datetime | None = None) -> str:
    """'' when the next batch may run, else why not (usage / headroom). Checked before every batch."""
    import picky_claude
    why = picky_claude.why_not()
    if why:
        return why
    try:
        import freeze
        if picky_claude.live_on() and freeze.frozen(now):
            return "game-day freeze with Picky's live Claude mode on: leaving the headroom to live replies"
    except Exception:  # noqa: BLE001
        pass
    mins = sum(float(r.get("secs") or 0) for r in _usage_today(now)) / 60
    if mins >= DAY_MINUTES:
        return f"today's Claude use is already {mins:.0f} min (ceiling {DAY_MINUTES})"
    return ""


def _usage_today(now: dt.datetime | None = None) -> list[dict]:
    import picky_claude
    day = (now or dt.datetime.now(CT)).date().isoformat()
    try:
        return [json.loads(x) for x in (picky_claude.USAGE_DIR / f"{day}.jsonl").read_text().splitlines() if x.strip()]
    except (OSError, ValueError):
        return []


def teach_one(row: dict) -> dict | None:
    """One Opus call on the captured messages: the example (checked), or None when the call failed."""
    import picky_claude
    import picky_coach
    system, prompt = picky_claude.live_prompt(row["messages"])
    p = picky_claude.run(prompt, timeout=300, caller="teacher", schema=SCHEMA, cwd=_neutral_cwd(),
               extra=["--system-prompt", system + TEACHER_NOTE, "--setting-sources", "", "--no-session-persistence",
                      "--effort", "medium"])
    if "safeguards flagged" in (p.stdout or "") + (p.stderr or ""):
        raise Blocked("Anthropic safeguard flagged the teacher request (reasoning_extraction)")
    res = _structured(p.stdout) if p.returncode == 0 else None
    if res is None:
        return None
    reply = (res.get("reply") or "").strip()
    seen_text = "\n".join(str(m.get("content") or "") for m in row["messages"])
    bad = picky_coach.ungrounded(reply, seen_text)
    cap = 480 if row["mode"] == "group" else 1500
    why = (f"numbers not in the prompt: {bad}" if bad else f"too long ({len(reply)} chars)" if len(reply) > cap
           else "no reply" if not reply else "")
    return {"reply": reply, "template": (res.get("template") or "").strip(), "move": (res.get("move") or "").strip(),
            "category": res.get("category"), "scope": res.get("scope"), "ok": not why, "why": why}


class Blocked(RuntimeError):
    """Anthropic's safeguard refused the request. Never reworded to get past it: the night stops and BLOCKED stays
    until Charlie decides (2026-11-30: every teacher call was flagged 'reasoning_extraction')."""


BLOCKED = DIR / "BLOCKED"
MAX_FAILS = 3  # failed calls in a row that end the night


def night(cap: int | None = None, ref: str = "main", dry: bool = False) -> dict:
    """The nightly run. Returns a summary dict (also logged). The CLI sets PICKY_NONBOOSTER_JOB (main)."""
    date = dt.datetime.now(CT).date().isoformat()
    cap = nightly_cap() if cap is None else cap
    summary = {"date": date, "cap": cap, "made": 0, "ok": 0, "stopped": ""}
    if BLOCKED.exists():
        summary["stopped"] = f"blocked: {BLOCKED.read_text().strip()[:200]}"
        log(f"night: {summary['stopped']}")
        return summary
    if cap <= 0:
        summary["stopped"] = "nightly cap is 0"
        log(f"night: {summary}")
        return summary
    why = budget_stop()
    if why:
        summary["stopped"] = why
        log(f"night: not starting: {why}")
        return summary
    asks = pick_asks(cap, date)
    log(f"night: {len(asks)} candidate asks for cap {cap} (ref {ref})")
    if dry:
        for a in asks:
            print(f"  [{a['source']}/{a['mode']}] {a['q'][:100]}")
        summary["stopped"] = "dry run"
        return summary
    # capture under the shared exam lock (a child process holds it; lockf waits up to 4 h)
    cap_file = DIR / "tmp" / f"capture-{date}-{os.getpid()}.json"
    write_private(cap_file.with_suffix(".in.json"), json.dumps({"asks": asks, "ref": ref}))
    rc = subprocess.call(["/usr/bin/lockf", "-t", "14400", LOCK, sys.executable, "-I", str(Path(__file__).resolve()),
                          "_capture", str(cap_file.with_suffix(".in.json")), str(cap_file)])
    try:
        rows = json.loads(cap_file.read_text())["rows"]
    except (OSError, ValueError, KeyError):
        summary["stopped"] = f"capture failed (rc {rc})"
        log(f"night: {summary['stopped']}")
        return summary
    season, week = _season_week()
    rows = [r for r in rows if r.get("messages") and str(r.get("lane") or "").startswith("full")]
    log(f"night: {len(rows)} full-lane captures with the draft prompt")
    made, fails = [], 0
    for i, row in enumerate(rows[:cap]):
        if i % BATCH == 0:
            why = budget_stop()
            if why:
                summary["stopped"] = why
                log(f"night: stopping before example {i + 1}: {why}")
                break
        try:
            ex = teach_one(row)
        except Blocked as e:
            write_private(BLOCKED, f"{date}: {e}\n")
            summary["stopped"] = str(e)
            log(f"night: stopping: {e}; wrote {BLOCKED}")
            break
        except Exception as e:  # noqa: BLE001  (AnthropicDisabled, timeout, OSError): stop, the gate decides tomorrow
            summary["stopped"] = f"{type(e).__name__}: {str(e)[:160]}"
            log(f"night: stopping at example {i + 1}: {summary['stopped']}")
            break
        if ex is None:
            fails += 1
            log(f"night: no example for {row['id']} (call failed)")
            if fails >= MAX_FAILS:
                summary["stopped"] = f"{fails} failed calls in a row"
                log(f"night: stopping: {summary['stopped']}")
                break
            continue
        fails = 0
        eid = hashlib.sha1(f"{date}|{row['q']}".encode()).hexdigest()[:12]
        made.append({"id": eid, "date": date, "season": season, "week": week, "source": row.get("source"),
                     "mode": row["mode"], "q": row["q"], "lane": row.get("lane"), **ex,
                     "gemma": row.get("gemma") or row.get("reply")})
        append_private(DIR / "contexts" / f"{date}.jsonl", [{"id": eid, "messages": row["messages"]}])
        append_private(EXAMPLES, made[-1:])
    summary.update(made=len(made), ok=sum(1 for m in made if m["ok"]),
                   timeless=sum(1 for m in made if m["ok"] and m["scope"] == "timeless"))
    log(f"night: {summary}")
    if made:  # a night that taught nothing keeps its capture for a rerun
        try:
            cap_file.unlink()
            cap_file.with_suffix(".in.json").unlink()
        except OSError:
            pass
    return summary


def _capture_cli(inp: str, out: str) -> int:
    d = json.loads(Path(inp).read_text())
    src = {norm(a["q"]): a for a in d["asks"]}
    rows, _, sha = capture(d["asks"], d.get("ref") or "main")
    for r in rows:
        r["source"] = (src.get(norm(r["q"])) or {}).get("source")
    write_private(Path(out), json.dumps({"sha": sha, "rows": rows}))
    return 0


# ---------------------------------------------------------------------------------------------------------------
# A/B: shots off vs on, same code, same sidecar setup
# ---------------------------------------------------------------------------------------------------------------

JUDGE_SYSTEM = """You compare two replies Picky (the AI member of a college football pick'em league's group text)
sent to the same text. Priority: 1) helpful: answers the actual ask directly, first, with specific data, no dodge or
deflection; 2) accurate as far as you can tell (made-up looking specifics are bad; you can't see the data, so don't
punish specifics just for being specific); 3) voice: sounds like a sharp, funny friend texting, not a report;
4) roasts only after a real answer. For each item say which reply is better: "A", "B" or "tie" (use tie when they
are about equally good or both fail the same way)."""
JUDGE_SCHEMA = {"type": "object", "properties": {"verdicts": {"type": "array", "items": {
    "type": "object", "properties": {"id": {"type": "string"}, "better": {"type": "string", "enum": ["A", "B", "tie"]},
                                     "why": {"type": "string"}}, "required": ["id", "better", "why"]}}},
    "required": ["verdicts"]}


def _ngrams(text: str, n: int = 8) -> set:
    w = re.findall(r"[a-z0-9']+", (text or "").lower())
    return {tuple(w[i:i + n]) for i in range(len(w) - n + 1)}


def copied(reply: str, q: str) -> bool:
    """An 8-word run of a retrieved example's reply/template in the answer (a copy, not the approach)."""
    got = _ngrams(reply)
    return any(got & (_ngrams(r.get("template", "")) | _ngrams(r.get("reply", ""))) for r in retrieve(q))


def judge_pairs(pairs: list[dict]) -> dict[str, str]:
    """{id: 'off' | 'on' | 'tie'} from one blind Opus call per 25 pairs (order shuffled per item)."""
    import picky_claude
    out: dict[str, str] = {}
    rng = random.Random(7)
    for k in range(0, len(pairs), 25):
        chunk, flip = pairs[k:k + 25], {}
        lines = []
        for p in chunk:
            f = rng.random() < 0.5
            flip[p["id"]] = f
            a, b = (p["on"], p["off"]) if f else (p["off"], p["on"])
            lines.append(f"[{p['id']}] ({p['mode']}) text: {p['q']}\nA: {a}\nB: {b}")
        res = None
        try:
            r = picky_claude.run("\n\n".join(lines), timeout=600, caller="teacher-judge", schema=JUDGE_SCHEMA, cwd=_neutral_cwd(),
                       extra=["--system-prompt", JUDGE_SYSTEM, "--setting-sources", "", "--no-session-persistence"])
            res = _structured(r.stdout)
        except Exception as e:  # noqa: BLE001
            log(f"ab: judge call failed: {e}")
        for v in (res or {}).get("verdicts") or []:
            if v.get("id") not in flip:
                continue
            b = v.get("better")
            out[v["id"]] = "tie" if b == "tie" else ("on" if (b == "A") == flip[v["id"]] else "off")
    return out


def _ab_cli(ref: str, runs: int, out: str) -> int:
    """(inside the exam lock) every flub fixture + held-out ask, runs x per arm, arms interleaved."""
    import asyncio
    import real_replay as rr
    flubs = [f for f in rr.load_fixtures([rr.FLUB_FIXTURES]) if f.get("via") != "post"]
    held = [as_fixture({"q": h["q"], "mode": h["mode"], "team": h.get("team")}, i, "ho") for i, h in enumerate(heldout_items())]
    fixtures = flubs + held
    truth = asyncio.run(rr._truth())
    rep = {"ref": ref, "runs": [], "fixtures": [f["id"] for f in fixtures]}
    for n in range(runs):
        for arm in ("off", "on"):
            os.environ["PICKY_TEACHER_SHOTS"] = "1" if arm == "on" else "0"
            os.environ.pop("PICKY_BRAIN_TRACE_PROMPT", None)
            answers, sha = rr.replay(fixtures, ref, 8818)
            g = rr.grade_all(fixtures, answers, truth, "replay", sha)
            rep["runs"].append({"arm": arm, "n": n, "sha": sha, "rows": [
                {k: r.get(k) for k in ("id", "q", "reply", "lane", "status", "secs")}
                | {"failed": [c[0] for c in r["checks"] if not c[1]]} for r in g["rows"]]})
            log(f"ab: run {n + 1} arm {arm}: {g['summary'].get('by_status')}")
            write_private(Path(out), json.dumps(rep))
    return 0


def ab(ref: str, runs: int = 2) -> dict:
    stamp = dt.datetime.now(CT).strftime("%Y%m%d-%H%M")
    raw = DIR / "ab" / f"ab-{stamp}.raw.json"
    subprocess.call(["/usr/bin/lockf", "-t", "14400", LOCK, sys.executable, "-I", str(Path(__file__).resolve()),
                     "_ab", ref, str(runs), str(raw)])
    rep = json.loads(raw.read_text())
    return score_ab(rep, stamp)


def score_ab(rep: dict, stamp: str) -> dict:
    """Code checks per arm (flub pass rate, privacy / fact fails), blind Opus pairwise on full-lane items,
    copy and <slot> leaks. Writes ab/ab-<stamp>.json + .md; returns the summary."""
    held_ids = {f"ho-{i + 1}" for i in range(len(heldout_items()))}
    PASS = ("PASS", "XPASS")
    s = {}
    for arm in ("off", "on"):
        rows = [r for run in rep["runs"] if run["arm"] == arm for r in run["rows"]]
        flub = [r for r in rows if r["id"] not in held_ids]
        s[arm] = {"flub_pass": sum(r["status"] in PASS for r in flub), "flub_n": len(flub),
                  "privacy_fail": sum("privacy" in r["failed"] for r in rows),
                  "facts_fail": sum("facts" in r["failed"] for r in rows),
                  "held_fail": sum(r["status"] not in PASS for r in rows if r["id"] in held_ids),
                  "slot_leak": sum(bool(re.search(r"<[a-z_ ]{2,20}>", r.get("reply") or "")) for r in rows),
                  "copied": sum(copied(r.get("reply") or "", r["q"]) for r in rows) if arm == "on" else 0,
                  "avg_chars": round(sum(len(r.get("reply") or "") for r in rows) / max(1, len(rows)))}
    pairs = []
    for run_off, run_on in zip([r for r in rep["runs"] if r["arm"] == "off"], [r for r in rep["runs"] if r["arm"] == "on"]):
        on_by = {r["id"]: r for r in run_on["rows"]}
        for r in run_off["rows"]:
            o = on_by.get(r["id"])
            if not o or not (str(r.get("lane") or "").startswith("full") or str(o.get("lane") or "").startswith("full")):
                continue
            if (r.get("reply") or "") == (o.get("reply") or ""):
                continue
            pairs.append({"id": f"{r['id']}#{run_off['n']}", "q": r["q"], "mode": "", "off": r.get("reply") or "",
                          "on": o.get("reply") or "", "held": r["id"] in held_ids})
    verdicts = judge_pairs(pairs) if pairs else {}
    tally = {k: sum(1 for v in verdicts.values() if v == k) for k in ("on", "off", "tie")}
    held_tally = {k: sum(1 for p in pairs if p["held"] and verdicts.get(p["id"]) == k) for k in ("on", "off", "tie")}
    decided = tally["on"] + tally["off"]
    win = (decided > 0 and tally["on"] / decided >= 0.6 and s["on"]["flub_pass"] >= s["off"]["flub_pass"]
           and s["on"]["privacy_fail"] <= s["off"]["privacy_fail"] and s["on"]["facts_fail"] <= s["off"]["facts_fail"]
           and s["on"]["slot_leak"] == 0)
    out = {"stamp": stamp, "ref": rep.get("ref"), "arms": s, "pairs": len(pairs), "judge": tally, "judge_held": held_tally,
           "win": win, "verdicts": verdicts}
    write_private(DIR / "ab" / f"ab-{stamp}.json", json.dumps(out, indent=1))
    log(f"ab {stamp}: {json.dumps({k: v for k, v in out.items() if k != 'verdicts'})}")
    return out


# ---------------------------------------------------------------------------------------------------------------

def stats() -> dict:
    try:
        rows = [json.loads(x) for x in EXAMPLES.read_text().splitlines() if x.strip()]
    except OSError:
        rows = []
    ok = [r for r in rows if r.get("ok")]
    return {"examples": len(rows), "ok": len(ok), "timeless": sum(1 for r in ok if r.get("scope") == "timeless"),
            "week": sum(1 for r in ok if r.get("scope") == "week"), "nights": len({r.get("date") for r in rows}),
            "nightly_cap": nightly_cap(), "shots": shots_on(), "heldout": len(heldout_items())}


def main(argv=None) -> int:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    sub = ap.add_subparsers(dest="cmd", required=True)
    n = sub.add_parser("night")
    n.add_argument("--cap", type=int)
    n.add_argument("--ref", default="main")
    n.add_argument("--dry-run", action="store_true")
    a = sub.add_parser("ab")
    a.add_argument("--ref", default="main")
    a.add_argument("--runs", type=int, default=2)
    s = sub.add_parser("show")
    s.add_argument("q")
    sub.add_parser("stats")
    c = sub.add_parser("_capture")
    c.add_argument("inp")
    c.add_argument("out")
    b = sub.add_parser("_ab")
    b.add_argument("ref")
    b.add_argument("runs", type=int)
    b.add_argument("out")
    x = ap.parse_args(argv)
    os.environ.setdefault("PICKY_NONBOOSTER_JOB", "teacher")  # Charlie-approved nightly job: outside the booster cap
    if x.cmd == "night":
        night(x.cap, x.ref, x.dry_run)
    elif x.cmd == "ab":
        print(json.dumps({k: v for k, v in ab(x.ref, x.runs).items() if k != "verdicts"}, indent=1))
    elif x.cmd == "show":
        os.environ["PICKY_TEACHER_SHOTS"] = "1"
        print(rider(x.q) or "(no similar timeless example)")
    elif x.cmd == "stats":
        print(json.dumps(stats(), indent=1))
    elif x.cmd == "_capture":
        return _capture_cli(x.inp, x.out)
    elif x.cmd == "_ab":
        return _ab_cli(x.ref, x.runs, x.out)
    return 0


if __name__ == "__main__":
    sys.path.insert(0, str(HERE))
    sys.exit(main())
