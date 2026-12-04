"""
Picky talking, HyperFrames look (Charlie, 2026-12-03, after the side-by-side test: "The second picky is much
better."). The default video engine for scheduled voice posts; voice.py falls back to voice_video.py (classic, PIL)
and then to the plain .m4a.

The scene is HTML + GSAP (voice_video_hf.html) rendered to MP4 by HyperFrames in a local headless Chrome:
  - the site's SVG football (js/picky.js), mouth opening in 0.05 steps with the clip's loudness, squash while he
    talks, blinks, a glance at the card and a wink at the end
  - word-by-word captions (3 words a group, the current word gold); a spoken number shows as written ("-8.5")
    when the post wrote it that way
  - a game card when the post is about ONE game: teams (names + colours from the ESPN feed, team_looks.json), the
    line(s), "(was X)" struck through, "our line" with a lock, the score and clock for a cover post
  - a "PICKS LOCK" stamp when the post gives the lock time
  - the one-shot cold open (voice.cold_open_arm, --gag): its own short clip with a long blonde wig, lashes, blush and
    pink lips while the intro plays in a female voice, then the wig is yanked off and flies away just before the
    reveal; all inline SVG. voice.cold_open_splice puts it in front of the next post's video.
Cards come only from the post's own words: every number and team on a card is in the post (grounded() checks it
before anything is drawn; a card that fails is dropped, the talking + captions layout stays).

Install (pinned, reviewed, outside the repo): /Users/Agent/picky-hyperframes (PICKY_HF_HOME), hyperframes 0.10.12
(tag v0.10.12, commit 6672e8ed) from the sandbox-reviewed package-lock.json, `npm ci --ignore-scripts`; bin/ffprobe
(ffprobe-static 3.1.0, x86_64 under Rosetta), bin/ffmpeg -> the pinned /Users/Agent/picky-video/bin/ffmpeg, bin/gsap.min.js
(the copy vendored in the package), fonts/Oswald-wght.ttf (SIL OFL, google/fonts; declared in the scene so nothing
is fetched from Google Fonts at render time); SHA256SUMS there. Chrome = puppeteer's chrome-headless-shell 149. Telemetry,
update checks and auto-installs are off and the page network is restricted to the project's own files.

Cost: 2026-12-03, 14.3 s clip, --workers 1: ~70-76 s. By 12-04 the same setup took ~300 s for a 20 s Voxtral clip:
each Page.captureScreenshot waited ~450 ms on a GPU kept ~80% busy by a desktop Chrome window, with the renderer
itself idle. So the capture runs on Chrome's software rasterizer (--no-browser-gpu: same picture, SSIM 0.98, and the
GPU stays free for gemma) across WORKERS parallel Chromes: a 20 s clip in ~100 s, ~1 GB peak for the tree.
voice.py runs this in its own process group with a timeout, pauses it (SIGSTOP) while a member text is answered
and stops it if memory drops.

CLI:
  python3 -I voice_video_hf.py --wav clip.wav --out clip.mp4 [--times times.json] --text "spoken line"
      [--written "the post as written"] [--kind preview] [--gag gag.json] [--build-only DIR]
Audio source: anything that leaves a mono clip.wav (+ times.json [[start_s, end_s, sentence], ...]) works; the
scene never looks at which TTS made it.
"""

from __future__ import annotations

import argparse
import html
import json
import os
import re
import shutil
import subprocess
import sys
import tempfile
from functools import lru_cache
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))  # run as a script under -I

HF_HOME = Path(os.environ.get("PICKY_HF_HOME", "/Users/Agent/picky-hyperframes"))
NODE = os.environ.get("PICKY_NODE", "/opt/homebrew/bin/node")
CHROME = os.environ.get("PICKY_HF_CHROME", "/Users/Agent/.cache/puppeteer/chrome-headless-shell/mac_arm-149.0.7827.22/"
                                           "chrome-headless-shell-mac-arm64/chrome-headless-shell")
STADIUM = HERE.parent / "stadium-bg.webp"
TEMPLATE = HERE / "voice_video_hf.html"
LOOKS = HERE / "team_looks.json"
FPS = 24
W = H = 720
TAIL = 0.45
WORKERS = 3                       # parallel Chromes: 1 -> 303 s, 3 -> ~100 s (~1 GB), 4 -> ~75 s (1.4-1.8 GB) for 20 s
PROTOCOL_TIMEOUT_MS = 900_000     # CDP call timeout (default 300 s): outlasts a pause for a member text (<= 300 s)
KIND_LABEL = {"saturday": "SATURDAY", "preview": "UPDATE", "recap": "RECAP", "cover": "COVER WATCH"}


# --- the card: facts from the post only -------------------------------------------------------------------------

@lru_cache(maxsize=1)
def teams() -> dict[str, dict]:
    """ESPN's team list (the data feed's team_looks.json): short name -> {"color", "alt", ...}."""
    try:
        return json.loads(LOOKS.read_text())["teams"]
    except (OSError, ValueError, KeyError):
        return {}


SPREAD = r"[+-]\d{1,2}(?:\.5)?"
NUM = re.compile(r"\d+(?:[.:]\d+)?")


@lru_cache(maxsize=1)
def _team_re() -> str:
    names = sorted(teams(), key=len, reverse=True)
    return "(?:" + "|".join(re.escape(n) for n in names) + ")" if names else r"(?!x)x"


def _sentence_at(text: str, i: int) -> str:
    a = max(text.rfind(c, 0, i) for c in ".!?\n")
    b = min([j for j in (text.find(c, i) for c in ".!?\n") if j != -1] or [len(text)])
    return text[a + 1:b]


def card_for(text: str, kind: str = "") -> dict:
    """{"chip", "game" (or None), "lock" (or None)} from the post's words. The game card only when exactly one game
    is named; the numbers are copied, never computed."""
    t = text
    T = _team_re()
    m_week = re.search(r"\b[Ww](?:ee)?k\.?\s+(\d{1,2})\b", t)
    label = KIND_LABEL.get(kind, "")
    chip = " ".join(x for x in (f"WEEK {m_week.group(1)}" if m_week else "", label) if x) or "PICKY SAYS"

    lock = None
    m = re.search(r"\b[Pp]icks lock\s+(?:on\s+)?(?P<day>(?:Mon|Tue|Wed|Thu|Fri|Sat|Sun)[a-z]*\.?),?\s+(?:at\s+)?"
                  r"(?P<time>\d{1,2}(?::\d\d)?\s*[AaPp]\.?\s?[Mm]\.?)(?:\s+(?P<tz>CT|ET|PT|central|eastern))?", t)
    if m:
        day = m.group("day").rstrip(".")[:3].upper()
        lock = f"PICKS LOCK · {day} {m.group('time').upper().replace('.', '')}" + (f" {m.group('tz').upper()}" if m.group("tz") else "")
    elif re.search(r"\b[Pp]icks lock at kickoff|\bat kickoff,? when picks lock", t):
        lock = "PICKS LOCK AT KICKOFF"

    games, game = [], None
    mu = list(re.finditer(rf"(?P<a>{T})(?:\s+(?P<sa>{SPREAD}))?\s+(?P<sep>at|vs\.?|versus|@)\s+(?P<b>{T})(?![\w])", t))
    sc = list(re.finditer(rf"(?P<a>{T})\s+(?P<pa>\d{{1,3}}),\s+(?P<b>{T})\s+(?P<pb>\d{{1,3}})\b", t))
    for x in mu + sc:
        pair = frozenset((x.group("a"), x.group("b")))
        if len(pair) == 2 and pair not in games:
            games.append(pair)
    if len(games) == 1:
        if mu:
            x = mu[0]
            away, home, sep = x.group("a"), x.group("b"), "@" if x.group("sep") in ("at", "@") else "VS"
        else:
            x = sc[0]
            away, home, sep = x.group("a"), x.group("b"), "·"
        score = {sc[0].group("a"): sc[0].group("pa"), sc[0].group("b"): sc[0].group("pb")} if sc else {}
        rows, seen = [], set()
        for s in re.finditer(rf"(?P<t>{T})\s+(?P<s>{SPREAD})(?![\d.])(?:\s*\(was\s+(?P<was>{SPREAD})\))?", t):
            if s.group("t") not in (away, home):
                continue
            sent = _sentence_at(t, s.start()).lower()
            ours = re.search(r"\b(?:our|my|pool|league)(?:'s)? line\b", sent[:sent.find(s.group("t").lower()) + 1])
            label_ = "OUR LINE" if ours else ("MARKET" if "market" in sent else "LINE")
            key = (label_, s.group("t"), s.group("s"))
            if key in seen:
                continue
            seen.add(key)
            rows.append({"label": label_, "team": s.group("t"), "spread": s.group("s"), "was": s.group("was"),
                         "lock": bool(ours)})
            if len(rows) == 2:
                break
        clock = None
        mc = re.search(r"\b(\d{1,2}:\d\d) left in the (1st|2nd|3rd|4th|OT)\b", t)
        if mc:
            clock = f"{mc.group(1)} LEFT · {mc.group(2).upper()}"
        game = {"away": away, "home": home, "sep": sep, "score": score, "rows": rows, "clock": clock}
    card = {"chip": chip, "game": game, "lock": lock}
    if game and not grounded({"game": game}, text):
        card["game"] = None
    if lock and not grounded({"lock": lock}, text):
        card["lock"] = None
    return card


def _strings(x) -> list[str]:
    if isinstance(x, dict):
        return [s for v in x.values() for s in _strings(v)]
    if isinstance(x, (list, tuple)):
        return [s for v in x for s in _strings(v)]
    return [x] if isinstance(x, str) else []


def grounded(card: dict, text: str) -> bool:
    """Every number on the card is in the post, and every team named on the game card is in the post."""
    have = set(NUM.findall(text))
    if any(n not in have for s in _strings(card) for n in NUM.findall(s)):
        return False
    g = card.get("game")
    return not g or all(name in text for name in (g["away"], g["home"], *(r["team"] for r in g["rows"])))


# --- captions -----------------------------------------------------------------------------------------------------

def _norm(w: str) -> str:
    return re.sub(r"[^\w'-]", "", w).lower()


def _said_as(written: str) -> list[tuple[list[str], str]]:
    """(spoken words, written token) for each number-ish token in the post, longest first: "minus eight and a half"
    -> "-8.5". A token whose spoken form depends on context and comes out differently just shows as words."""
    import voice
    pat = r"[+-]?\$?\d+(?:[.:]\d+)?(?:\s*-\s*\d+)?(?:\s*[AaPp]\.?\s?[Mm]\.?(?![a-z]))?(?:%|st|nd|rd|th)?"
    out = {}
    for tok in re.findall(pat, written):
        tok = tok.strip()
        said = [_norm(w) for w in voice.speakable(tok).split()]
        said = [w for w in said if w]
        if said and " ".join(said) != tok.lower():
            out[tok] = said
    return sorted(((v, k) for k, v in out.items()), key=lambda p: -len(p[0]))


def _syl(w: str) -> int:
    return max(1, len(re.findall(r"[aeiouy]+", w.lower())))


def word_times(times: list, written: str = "") -> list[list]:
    """[[shown, start, end, sentence_end], ...]: each sentence's span spread over its words by syllables, then spoken
    numbers merged back into the post's written form."""
    ws = []
    for s, e, sent in times:
        parts = sent.split()
        if not parts:
            continue
        tot = sum(_syl(w) for w in parts)
        at = s
        for w in parts:
            d = (e - s) * _syl(w) / tot
            ws.append([w, at, at + d, False])
            at += d
        ws[-1][3] = True
    pairs = _said_as(written) if written else []
    out, i = [], 0
    while i < len(ws):
        for said, shown in pairs:
            n = len(said)
            if [_norm(w[0]) for w in ws[i:i + n]] == said:
                trail = re.sub(r"[\w'-]", "", ws[i + n - 1][0])
                out.append([shown + trail, ws[i][1], ws[i + n - 1][2], ws[i + n - 1][3]])
                i += n
                break
        else:
            out.append(ws[i])
            i += 1
    return out


def groups(ws: list, maxw: int = 3) -> list[list]:
    gs, cur = [], []
    for w in ws:
        cur.append(w)
        if w[3] or len(cur) >= maxw or (w[0].endswith(",") and len(cur) >= 2):
            gs.append(cur)
            cur = []
    if cur:
        gs.append(cur)
    return gs


# --- mouth ------------------------------------------------------------------------------------------------------

def mouth(x, rate: int, frames: int, lead: float = 1 / FPS) -> list[float]:
    """Mouth openness 0..1 per frame (0.05 steps): fast open, slower close."""
    import numpy as np
    hop = rate / FPS
    rms = np.zeros(frames, np.float32)
    for i in range(frames):
        c = (i / FPS + lead) * rate
        seg = x[max(0, int(c - 0.6 * hop)):max(0, int(c + 0.6 * hop))]
        rms[i] = float(np.sqrt(np.mean(seg ** 2))) if len(seg) else 0.0
    voiced = rms[rms > 0.01]
    ref = float(np.percentile(voiced, 90)) if len(voiced) else 1.0
    o = np.clip((rms / ref - 0.08) / 0.75, 0, 1)
    out, prev = [], 0.0
    for v in o:
        prev = v if v > prev else prev + (v - prev) * 0.55
        out.append(round(float(prev) * 20) / 20)
    return out


def mouth_d(o: float) -> str:
    """Open-mouth path in Picky's 120x80 viewBox for openness 0..1."""
    lx, rx, cy = 52 - 1.5 * o, 68 + 1.5 * o, 52 - 0.5 * o
    up, lo = 54.5 - 1.0 * o, 57 + 11 * o
    return f"M{lx:.2f} {cy:.2f} Q60 {up:.2f} {rx:.2f} {cy:.2f} Q60 {lo:.2f} {lx:.2f} {cy:.2f} Z"


# --- the scene ----------------------------------------------------------------------------------------------------

def _fit(text: str, max_px: int, width: int = 296, k: float = 0.55, floor: int = 18) -> int:
    return max(floor, min(max_px, int(width / (k * max(1, len(text))))))


def _ink(hexcolor: str) -> str:
    try:
        r, g, b = (int(hexcolor[i:i + 2], 16) for i in (0, 2, 4))
    except (ValueError, TypeError):
        return "#fff"
    return "#120c02" if (0.299 * r + 0.587 * g + 0.114 * b) / 255 > 0.62 else "#fff"


def _chip(name: str, score: str | None) -> str:
    look = teams().get(name, {})
    color = look.get("color") or "3a3a46"
    if not re.fullmatch(r"[0-9a-fA-F]{6}", color):
        color = "3a3a46"
    label = html.escape(name + (f" {score}" if score else ""))
    return f'<span class="tm" style="background:#{color};color:{_ink(color)}">{label}</span>'


def _first_time(ws: list, pred, default: float) -> float:
    return next((w[1] for w in ws if pred(w)), default)


def card_html(card: dict, ws: list, end_t: float, dur: float) -> tuple[str, str, str, list[str]]:
    """(card markup, lock-stamp markup, timeline JS, every string drawn) for the scene."""
    js, drawn = [], [card["chip"]]
    g, lock = card.get("game"), card.get("lock")
    lock_t = None
    if lock:
        lock_t = _first_time(ws, lambda w: _norm(w[0]) in ("lock", "locks"), max(0.8, dur - 2.6))
        lock_t = max(0.8, lock_t - 0.1)
    card_out, cin = "", 0.0
    if g:
        names = {g["away"], g["home"]}
        name_words = {_norm(p) for n in names for p in n.split()}
        nums = {n for r in g["rows"] for n in NUM.findall(r["spread"])} | set(g["score"].values())
        cin = _first_time(ws, lambda w: _norm(w[0]) in name_words or any(n in w[0] for n in nums), 0.9)
        cin = max(0.9, cin - 0.25)
        cout = (lock_t - 0.05) if lock_t and lock_t > cin + 2.0 else dur - 0.3
        sa, sb = g["score"].get(g["away"]), g["score"].get(g["home"])
        long_ = len(g["away"]) + len(g["home"]) + len(sa or "") + len(sb or "") > 14
        fs = _fit(max(g["away"] + " " + (sa or ""), g["home"] + " " + (sb or ""), key=len) if long_
                  else f"{g['away']} {sa or ''} @ {g['home']} {sb or ''}", 34, 260)
        teams_html = (f'<div class="teams{" stack" if long_ else ""}" style="font-size:{fs}px">{_chip(g["away"], sa)}'
                      f'<span class="at">{html.escape(g["sep"])}</span>{_chip(g["home"], sb)}</div>')
        drawn += [g["away"], g["home"], g["sep"], *(x for x in (sa, sb) if x)]
        rows_html = []
        if g["clock"]:
            rows_html.append(f'<div class="clock">{html.escape(g["clock"])}</div>')
            drawn.append(g["clock"])
        for i, r in enumerate(g["rows"]):
            team, spread, was = r["team"], r["spread"], r["was"]
            val_len = len(team) + 1 + len(spread) + (len(was) + 2 if was else 0)
            fs_v = _fit("x" * val_len, 40, 250 if r["lock"] else 296)
            if was:
                val = (f'{html.escape(team)} <span class="old" id="old{i}">{html.escape(was)}<span class="strike" id="strike{i}">'
                       f'</span></span><span class="new" id="new{i}">{html.escape(spread)}</span>')
                t_new = _first_time(ws, lambda w, s=spread: w[0].startswith(s), cin + 0.6)
                js += [f'tl.fromTo("#strike{i}",{{scaleX:0}},{{scaleX:1,duration:.2,ease:"power2.out",transformOrigin:"0% 50%"}},{max(cin + .4, t_new - .1):.3f});',
                       f'tl.fromTo("#new{i}",{{scale:0,opacity:0}},{{scale:1,opacity:1,duration:.3,ease:"back.out(3)"}},{max(cin + .5, t_new):.3f});',
                       f'tl.to("#old{i}",{{opacity:.55,duration:.2}},{max(cin + .5, t_new):.3f});']
                drawn.append(was)
            else:
                val = f"{html.escape(team)} {html.escape(spread)}"
            lock_svg = ""
            if r["lock"]:
                lock_svg = (f'<svg class="lock" id="lock{i}" data-layout-allow-overflow viewBox="0 0 40 48"><path id="shackle{i}" '
                            'd="M10 22 V14 a10 10 0 0 1 20 0 V22" fill="none" stroke="#daa520" stroke-width="5"/>'
                            '<rect x="4" y="22" width="32" height="24" rx="5" fill="#daa520"/></svg>')
                t_our = _first_time(ws, lambda w: _norm(w[0]) in ("our", "my"), cin + 1.2)
                t_our = min(max(cin + .6, t_our), cout - .8)
                js += [f'tl.to("#row{i}",{{borderColor:"rgba(218,165,32,1)",backgroundColor:"rgba(218,165,32,.16)",duration:.25}},{t_our:.3f});',
                       f'tl.fromTo("#shackle{i}",{{y:-7}},{{y:0,duration:.25,ease:"bounce.out"}},{t_our + .35:.3f});',
                       f'tl.fromTo("#lock{i}",{{scale:1}},{{scale:1.25,duration:.12,yoyo:true,repeat:1,transformOrigin:"50% 60%"}},{t_our + .45:.3f});']
            rows_html.append(f'<div class="row" id="row{i}"><div class="lab">{html.escape(r["label"])}</div>'
                             f'<div class="val" style="font-size:{fs_v}px">{val}</div>{lock_svg}</div>')
            drawn += [r["label"], team, spread]
        card_out = (f'<div id="linecard" class="clip" data-start="{cin - .2:.3f}" data-duration="{cout + .45 - (cin - .2):.3f}" '
                    f'data-track-index="4"><div id="card-in">{teams_html}{"".join(rows_html)}</div></div>')
        js = [f'tl.to("#ball-wrap",{{x:-178,scale:.7,duration:.5,ease:"power3.inOut"}},{cin - .3:.3f});',
              f'tl.to("#chip-in",{{opacity:0,duration:.2}},{cin - .3:.3f});',
              f'tl.fromTo("#card-in",{{x:380,opacity:0}},{{x:0,opacity:1,duration:.5,ease:"power3.out"}},{cin - .2:.3f});',
              f'tl.to(".pupil",{{x:1.6,duration:.2}},{cin + .1:.3f});'] + js
        if cout < dur - 0.4:
            js += [f'tl.to("#card-in",{{x:380,opacity:0,duration:.4,ease:"power3.in"}},{cout - .4:.3f});',
                   f'tl.to("#ball-wrap",{{x:0,scale:1,duration:.5,ease:"power3.inOut"}},{cout - .25:.3f});',
                   f'tl.to(".pupil",{{x:0,duration:.2}},{cout - .25:.3f});']
    lock_out = ""
    if lock:
        lock_out = (f'<div id="lockchip" class="clip" data-start="{lock_t:.3f}" data-duration="{dur - lock_t:.3f}" data-track-index="5">'
                    f'<span id="lockchip-in">{html.escape(lock)}</span></div>')
        js.append(f'tl.fromTo("#lockchip-in",{{scale:1.8,opacity:0,rotation:-8}},{{scale:1,opacity:1,rotation:-3,duration:.3,ease:"back.out(2)"}},{lock_t:.3f});')
        drawn.append(lock)
    return card_out, lock_out, "\n    ".join(js), drawn


# The cold open's wig (Picky's 120x80 viewBox): cap with bangs, two long wavy locks, highlights, a pink bow; then
# lashes and blush; and (Charlie 12-04: "He doesn't have boobs in the wig bit") a cartoon fake chest: two round pink
# balloons in a little top with a bow, slapstick and non-graphic, bouncing while he talks and yanked off in the same
# shake as the wig. Part of every wig bit (anything that renders with --gag gets WIG + gag_js). Inline SVG only.
WIG = """<g id="boobs">
          <path d="M44.5 56.5 L39.5 47.5 M75.5 56.5 L80.5 47.5" stroke="#e91e63" stroke-width="1.4" stroke-linecap="round" fill="none"/>
          <g id="boobL">
            <circle cx="49.5" cy="62" r="7.4" fill="#ff5fa2" stroke="#c2185b" stroke-width="1.1"/>
            <ellipse cx="47" cy="59.2" rx="2.5" ry="1.5" fill="#fff" opacity=".6"/>
          </g>
          <g id="boobR">
            <circle cx="70.5" cy="62" r="7.4" fill="#ff5fa2" stroke="#c2185b" stroke-width="1.1"/>
            <ellipse cx="68" cy="59.2" rx="2.5" ry="1.5" fill="#fff" opacity=".6"/>
          </g>
          <path d="M60 60.5 L55.8 57.8 L55.8 63.2 Z M60 60.5 L64.2 57.8 L64.2 63.2 Z" fill="#e91e63" stroke="#c2185b" stroke-width=".6"/>
          <circle cx="60" cy="60.5" r="1.4" fill="#c2185b"/>
        </g>
        <g id="girly">
          <ellipse cx="34" cy="41" rx="6.5" ry="3.4" fill="#ff7aa8" opacity=".6"/>
          <ellipse cx="86" cy="41" rx="6.5" ry="3.4" fill="#ff7aa8" opacity=".6"/>
          <path d="M43 21.5 L40.5 17.5 M47.5 20.3 L47 16 M52 21.5 L54.5 17.8 M68 21.5 L65.5 17.8 M72.5 20.3 L73 16 M77 21.5 L79.5 17.5"
                stroke="#111" stroke-width="1.4" stroke-linecap="round" fill="none"/>
        </g>
        <g id="wig">
          <defs><linearGradient id="wigfill" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0" stop-color="#fff2a8"/><stop offset=".45" stop-color="#f5c843"/><stop offset="1" stop-color="#d9981c"/>
          </linearGradient></defs>
          <path d="M18 22 C4 30 0 46 4 58 C6 66 1 72 6 81 C10 75 14 77 14.5 70 C16 62 12 54 16 44 C18 36 22 30 27 26 Z"
                fill="url(#wigfill)" stroke="#b07a10" stroke-width="1.2"/>
          <path d="M102 22 C116 30 120 46 116 58 C114 66 119 72 114 81 C110 75 106 77 105.5 70 C104 62 108 54 104 44 C102 36 98 30 93 26 Z"
                fill="url(#wigfill)" stroke="#b07a10" stroke-width="1.2"/>
          <path d="M11 34 C7 13 30 1 60 1 C90 1 113 13 109 34 C105 24 97 17 88 18 C84 12 76 12 72 17 C68 11 60 11 56 17 C52 11 44 11 40 17 C33 13 22 18 11 34 Z"
                fill="url(#wigfill)" stroke="#b07a10" stroke-width="1.2"/>
          <path d="M28 9 C38 4 50 3 58 5 M70 4 C82 4 92 8 99 14 M8 42 C6 50 8 60 6 70 M112 42 C114 50 112 60 114 70"
                stroke="#fff6c9" stroke-width="1.5" stroke-linecap="round" fill="none" opacity=".85"/>
          <path d="M86 7 L96 1 L96 13 Z M86 7 L76 1 L76 13 Z" fill="#ff5fa2" stroke="#c2185b" stroke-width=".8"/>
          <circle cx="86" cy="7" r="2.6" fill="#e91e63"/>
        </g>"""


def _yank(sel: str, w: float, x: float, y: float, rot: float) -> list[str]:
    """`sel` tugs, flies off spinning (.08-.63 s after w, gone at .65 s), the same beat as the wig."""
    return [f'tl.to("{sel}",{{y:3,duration:.08,ease:"power1.in"}},{w:.3f});',
            f'tl.to("{sel}",{{x:{x},y:{y},rotation:{rot},duration:.55,ease:"power2.in",transformOrigin:"50% 50%"}},{w + .08:.3f});',
            f'tl.set("{sel}",{{opacity:0}},{w + .65:.3f});']


def _wig_js(w: float) -> list[str]:
    """Pink lips until the yank; the fake chest bounces while the wig voice talks; at `w` the wig AND the chest tug
    down together and fly off spinning (wig up-right, chest up-left), the lashes/blush go."""
    bounce = max(0, int((w - 0.7) / 0.2) // 2 * 2 - 1)  # odd repeats: back at rest before the yank
    return [f'tl.fromTo("#boobs",{{y:0}},{{y:-1.8,duration:.2,yoyo:true,repeat:{bounce},ease:"sine.inOut"}},.7);',
            f'tl.fromTo("#boobL",{{rotation:0}},{{rotation:-6,duration:.2,yoyo:true,repeat:{bounce},ease:"sine.inOut",'
            f'transformOrigin:"50% 0%"}},.8);',
            f'tl.fromTo("#boobR",{{rotation:0}},{{rotation:6,duration:.2,yoyo:true,repeat:{bounce},ease:"sine.inOut",'
            f'transformOrigin:"50% 0%"}},.8);',
            *_yank("#boobs", w, -75, -150, -60),
            'tl.set("#mouth-open",{attr:{fill:"#a3164d",stroke:"#a3164d"}},0);',
            'tl.set("#smirk",{attr:{stroke:"#e0457b"}},0);',
            *_yank("#wig", w, 70, -160, 55),
            f'tl.to("#girly",{{opacity:0,duration:.12}},{w + .08:.3f});',
            f'tl.set("#mouth-open",{{attr:{{fill:"#2a1708",stroke:"#2a1708"}}}},{w + .08:.3f});',
            f'tl.set("#smirk",{{attr:{{stroke:"#2a1708"}}}},{w + .08:.3f});']



HEADSET = """<g id="prop">
          <path d="M14 30 C14 4 106 4 106 30" fill="none" stroke="#1d1d24" stroke-width="4.5" stroke-linecap="round"/>
          <path d="M14 30 C14 6 106 6 106 30" fill="none" stroke="#4a4a57" stroke-width="1.4" stroke-linecap="round"/>
          <rect x="4" y="26" width="13" height="20" rx="5" fill="#1d1d24" stroke="#000" stroke-width="1"/>
          <rect x="6.5" y="29" width="8" height="14" rx="3.5" fill="#d6262b"/>
          <rect x="103" y="26" width="13" height="20" rx="5" fill="#1d1d24" stroke="#000" stroke-width="1"/>
          <rect x="105.5" y="29" width="8" height="14" rx="3.5" fill="#d6262b"/>
          <path d="M108 44 C104 58 90 60 76 56" fill="none" stroke="#1d1d24" stroke-width="2.4" stroke-linecap="round"/>
          <ellipse cx="74" cy="55.5" rx="4.2" ry="3.4" fill="#2b2b33" stroke="#000" stroke-width=".8"/>
        </g>"""

VISOR = """<g id="prop">
          <path d="M12 22 C26 10 94 10 108 22 L106 27 C92 17 28 17 14 27 Z" fill="#14254a" stroke="#0a1328" stroke-width="1.2"/>
          <path d="M30 20 C44 4 76 4 90 20 C76 13 44 13 30 20 Z" fill="#1e3a74" stroke="#0a1328" stroke-width="1.2"/>
          <path d="M34 18 C46 9 74 9 86 18" fill="none" stroke="#f6b21a" stroke-width="1.6"/>
          <text x="60" y="15.5" text-anchor="middle" font-size="5" font-weight="700" fill="#f6b21a"
                font-family="Picky Oswald, sans-serif">COACH</text>
        </g>
        <g id="prop2">
          <rect x="44" y="66" width="5" height="14" rx="1" fill="#2b2b33"/><circle cx="46.5" cy="65" r="4" fill="#3a3a44"/>
          <rect x="57.5" y="64" width="5" height="16" rx="1" fill="#2b2b33"/><circle cx="60" cy="63" r="4.4" fill="#c62828"/>
          <rect x="71" y="66" width="5" height="14" rx="1" fill="#2b2b33"/><circle cx="73.5" cy="65" r="4" fill="#1565c0"/>
        </g>"""

ASMR = """<g id="prop">
          <rect x="94" y="62" width="3" height="18" fill="#3a3a44"/>
          <ellipse cx="95.5" cy="80" rx="9" ry="2" fill="#2b2b33"/>
          <circle cx="95.5" cy="56" r="10" fill="#cfc6b8"/>
          <path d="M85.5 56 l-2 -2 l2.4 -1 l-1 -3 l3 .6 l0 -3 l2.6 1.4 l1.4 -2.8 l2 2.2 l2.4 -2 l1 2.8 l3 -1 l0 3 l3 .4
                   l-1 3 l2.4 1.4 l-2.4 1.4 l1 3 l-3 .4 l0 3 l-3 -1 l-1 2.8 l-2.4 -2 l-2 2.2 l-1.4 -2.8 l-2.6 1.4 l0 -3
                   l-3 .6 l1 -3 l-2.4 -1 Z" fill="#e8e1d5" opacity=".95"/>
        </g>
        <g id="prop2"><rect x="-200" y="-200" width="520" height="480" fill="#5b2a86" opacity=".18"/></g>"""

BREAKING_SVG = """<g id="prop">
          <path d="M57 62 L63 62 L65 66 L62 80 L58 80 L55 66 Z" fill="#c62828" stroke="#7f1010" stroke-width=".8"/>
          <path d="M56 59 L64 59 L63 62 L57 62 Z" fill="#a51d1d"/>
        </g>"""
BREAKING_HTML = """<div id="prop-html" style="position:absolute;left:0;right:0;top:470px;height:92px;">
      <div style="position:absolute;left:0;top:0;height:56px;padding:0 22px;background:#d6262b;color:#fff;font-weight:700;
                  font-size:40px;letter-spacing:3px;line-height:56px;box-shadow:0 6px 18px rgba(0,0,0,.5)">BREAKING NEWS</div>
      <div style="position:absolute;left:0;right:0;top:56px;height:34px;background:#0d0d14;color:#f6b21a;font-size:22px;
                  letter-spacing:2px;line-height:34px;white-space:nowrap;overflow:hidden">
        <span id="prop-tick" style="display:inline-block;padding-left:720px">PICKY NEWS DESK &#183; DEVELOPING STORY &#183;
          MORE AT 11 &#183; PICKY NEWS DESK &#183; DEVELOPING STORY</span></div>
    </div>"""


# Bit props (auto_bits.BITS names one per bit; the wig is the hand-armed cold open's). Each: the guest chip, the SVG
# drawn on Picky (inside his <svg>), an optional HTML overlay, and the GSAP lines that take it off at `w`. Local SVG
# and CSS only, nothing fetched. A new prop: add it here and to auto_bits.BITS.
PROPS = {
    "wig": {"chip": "SPECIAL GUEST", "svg": WIG, "html": "", "js": _wig_js},
    "headset": {"chip": "LIVE · PLAY-BY-PLAY", "svg": HEADSET, "html": "",
                "js": lambda w: _yank("#prop", w, -90, -150, -40)},
    "visor": {"chip": "POSTGAME PRESSER", "svg": VISOR, "html": "",
              "js": lambda w: ['tl.fromTo("#prop2",{y:30,opacity:0},{y:0,opacity:1,duration:.35,ease:"power3.out"},.3);',
                               *_yank("#prop", w, 80, -170, 70),
                               f'tl.to("#prop2",{{y:40,opacity:0,duration:.35,ease:"power2.in"}},{w + .08:.3f});']},
    "asmr": {"chip": "ASMR HOUR", "svg": ASMR, "html": "",
             "js": lambda w: [f'tl.to("#prop",{{y:140,rotation:25,duration:.45,ease:"power2.in",transformOrigin:"50% 100%"}},{w + .05:.3f});',
                              f'tl.set("#prop",{{opacity:0}},{w + .5:.3f});',
                              f'tl.to("#prop2",{{opacity:0,duration:.15}},{w + .05:.3f});']},
    "breaking": {"chip": "PICKY NEWS DESK", "svg": BREAKING_SVG, "html": BREAKING_HTML,
                 "js": lambda w: ['tl.fromTo("#prop-html",{x:-720},{x:0,duration:.35,ease:"power3.out"},.15);',
                                  f'tl.fromTo("#prop-tick",{{x:0}},{{x:-1400,duration:{w + 1:.3f},ease:"none"}},.2);',
                                  f'tl.to("#prop-html",{{y:260,opacity:0,duration:.4,ease:"power2.in"}},{w + .08:.3f});',
                                  *_yank("#prop", w, 40, 150, 120)]},
}


def gag_spec(gag: dict | None, dur: float) -> tuple[str, float] | None:
    """(prop, off) for a cold open / bit: {"prop": "headset", "off": 3.1}, or the wig's older {"wig_off": 3.1}. None
    when there's no gag, the prop is unknown or the time isn't inside the clip."""
    if not gag:
        return None
    prop = gag.get("prop", "wig")
    try:
        off = float(gag.get("off", gag.get("wig_off", 0)))
    except (TypeError, ValueError):
        return None
    return (prop, off) if prop in PROPS and 0 < off < dur else None


def gag_js(w: float, dur: float, prop: str = "wig") -> str:
    """The prop's own lines (the wig: pink lips until the yank, lashes/blush go), then Picky shakes it off; at the end
    he hops out of frame and the header fades, so the post's own drop-in entrance follows on."""
    return "\n    ".join([
        *PROPS[prop]["js"](w),
        f'tl.fromTo("#ball-float",{{x:0}},{{x:-8,duration:.05,yoyo:true,repeat:5,ease:"none"}},{w + .1:.3f});',
        f'tl.to("#ball-wrap",{{y:-480,duration:.3,ease:"power2.in"}},{max(w + .8, dur - .32):.3f});',
        f'tl.to("#head, #rule, #chip-in",{{opacity:0,duration:.25}},{max(w + .8, dur - .3):.3f});',
    ])


def build(wav: Path, times: list | None, spoken: str, written: str, kind: str, proj: Path,
          gsap: Path | None = None, font: Path | None = None, gag: dict | None = None) -> dict:
    """Write the HyperFrames project for one clip into `proj`. Returns what it drew (for logs and tests)."""
    import numpy as np
    from PIL import Image, ImageFilter

    import voice_video
    proj = Path(proj)
    (proj / "assets").mkdir(parents=True, exist_ok=True)
    (proj / "compositions").mkdir(exist_ok=True)
    shutil.copy(wav, proj / "assets/voice.wav")
    shutil.copy(gsap or HF_HOME / "bin/gsap.min.js", proj / "assets/gsap.min.js")
    shutil.copy(font or HF_HOME / "fonts/Oswald-wght.ttf", proj / "assets/oswald.ttf")
    bg = Image.open(STADIUM).convert("RGB")
    s = min(bg.size)
    bg = bg.crop(((bg.width - s) // 2, (bg.height - s) // 2, (bg.width + s) // 2, (bg.height + s) // 2))
    bg = bg.resize((W, H), Image.LANCZOS).filter(ImageFilter.GaussianBlur(6))
    Image.blend(Image.new("RGB", (W, H), (6, 6, 10)), bg, 0.42).save(proj / "assets/bg.jpg", quality=88)

    x, rate = voice_video.read_wav(Path(wav))
    speech = len(x) / rate
    dur = round(speech + TAIL, 3)
    frames = int(dur * FPS)
    if not times:
        times = [[0.1, max(0.2, speech - 0.1), spoken]]
    mo = mouth(np.concatenate([x, np.zeros(int(TAIL * rate), np.float32)]), rate, frames)
    keys, prev = [], None
    for i, o in enumerate(mo):
        if o != prev:
            keys.append([round(i / FPS, 4), o, mouth_d(o)])
            prev = o
    ws = word_times(times, written)
    gs = groups(ws)
    cap_html, cap_js = [], []
    for gi, g in enumerate(gs):
        start = max(0.1, g[0][1] - 0.06)
        end = gs[gi + 1][0][1] - 0.06 if gi + 1 < len(gs) else min(dur, g[-1][2] + 0.35)
        spans = " ".join(f'<span class="w" id="w{gi}_{wi}">{html.escape(w[0])}</span>' for wi, w in enumerate(g))
        cap_html.append(f'<div class="cap clip" id="cap{gi}" data-start="{start:.3f}" '
                        f'data-duration="{max(0.1, end - start):.3f}" data-track-index="3">{spans}</div>')
        cap_js.append(f'tl.fromTo("#cap{gi}",{{y:18,scale:.92,opacity:0}},{{y:0,scale:1,opacity:1,duration:.14,ease:"back.out(2)"}},{start:.3f});')
        for wi, w in enumerate(g):
            cap_js.append(f'tl.fromTo("#w{gi}_{wi}",{{color:"#ffffff",scale:1}},{{color:"#f6b21a",scale:1.12,duration:.08,ease:"power2.out"}},{w[1]:.3f});'
                          f'tl.to("#w{gi}_{wi}",{{color:"#ffffff",scale:1,duration:.12}},{w[2]:.3f});')
        cap_js.append(f'tl.to("#cap{gi}",{{opacity:0,duration:.08}},{max(start + .1, end - 0.08):.3f});')

    end_t = times[-1][1] if times else speech
    card = card_for(written or spoken, kind)
    gag = gag_spec(gag, dur)
    if gag:  # the cold open / bit is its own clip: no post facts, the prop's chip, and it hops out for the post's entrance
        card = {"chip": PROPS[gag[0]]["chip"], "game": None, "lock": None}
    card_markup, lock_markup, scene_js, drawn = card_html(card, ws, end_t, dur)
    blinks, t = [], 1.6
    while t < end_t - 0.5:
        blinks.append(round(t, 2))
        t += 2.7 + 0.3 * (len(blinks) % 3)
    tpl = TEMPLATE.read_text()
    page = (tpl.replace("{{DUR}}", f"{dur}").replace("{{END}}", f"{end_t:.3f}")
            .replace("{{CHIP}}", html.escape(card["chip"])).replace("{{CARD}}", card_markup)
            .replace("{{LOCKCHIP}}", lock_markup).replace("{{CAPTIONS}}", "\n    ".join(cap_html))
            .replace("{{SCENEJS}}", scene_js).replace("{{BLINKS}}", json.dumps(blinks))
            .replace("{{MOUTH}}", json.dumps(keys)).replace("{{CAPJS}}", "\n    ".join(cap_js))
            .replace("{{WIG}}", PROPS[gag[0]]["svg"] if gag else "").replace("{{PROPHTML}}", PROPS[gag[0]]["html"] if gag else "")
            .replace("{{GAGJS}}", gag_js(gag[1], dur, gag[0]) if gag else ""))
    (proj / "compositions/picky.html").write_text(page)
    (proj / "index.html").write_text(f"""<!doctype html>
<html>
  <head><meta charset="utf-8"><script src="assets/gsap.min.js"></script></head>
  <body>
    <div id="root" data-composition-id="main" data-start="0" data-duration="{dur}" data-width="{W}" data-height="{H}">
      <div id="picky" data-composition-id="picky" data-composition-src="compositions/picky.html"
           data-start="0" data-duration="{dur}" data-track-index="1" data-track-kind="graphics"
           data-width="{W}" data-height="{H}"></div>
      <audio id="voice" class="clip" src="assets/voice.wav" data-start="0" data-track-index="2" data-volume="1"></audio>
    </div>
    <script>window.__timelines = window.__timelines || {{}}; window.__timelines["main"] = gsap.timeline({{ paused: true }});</script>
  </body>
</html>
""")
    return {"dur": dur, "frames": frames, "words": len(ws), "groups": len(gs), "card": card, "drawn": drawn,
            "captions": [w[0] for w in ws], "gag": bool(gag), "prop": gag[0] if gag else None}


def render_env() -> dict:
    env = {k: v for k, v in os.environ.items() if k in ("HOME", "USER", "LOGNAME", "TMPDIR", "LANG")}
    state = HF_HOME / "state"
    env.update({
        "PATH": f"{HF_HOME / 'bin'}:/usr/bin:/bin",
        "HYPERFRAMES_NO_TELEMETRY": "1", "DO_NOT_TRACK": "1", "HYPERFRAMES_NO_UPDATE_CHECK": "1", "CI": "1",
        "HYPERFRAMES_NO_AUTO_INSTALL": "1", "HYPERFRAMES_NO_OPTIONAL_INSTALL": "1",
        "PRODUCER_RESTRICT_PAGE_NETWORK": "true",
        "HYPERFRAMES_BROWSER_PATH": CHROME,
        "HYPERFRAMES_FFMPEG_PATH": str(HF_HOME / "bin/ffmpeg"), "HYPERFRAMES_FFPROBE_PATH": str(HF_HOME / "bin/ffprobe"),
        "HYPERFRAMES_CONFIG_DIR": str(state / "config"), "HYPERFRAMES_CACHE_DIR": str(state / "cache"),
        "HYPERFRAMES_RENDER_LOCK_DIR": str(state / "lock"),
    })
    return env


def render(proj: Path, out: Path) -> None:
    cli = HF_HOME / "node_modules/hyperframes/bin/hyperframes.mjs"
    # fast capture (drawElement) fails its self-check with this ffmpeg and redoes the whole capture: ~2 min lost
    # the protocol timeout is wall clock: room for voice.py pausing the render while a member text is answered
    cmd = [NODE, str(cli), "render", str(proj), "-o", str(out), "--fps", str(FPS), "--workers", str(WORKERS),
           "--no-browser-gpu", "--protocol-timeout", str(PROTOCOL_TIMEOUT_MS), "--no-wait",
           "--refuse-outside-files", "--experimental-fast-capture=false", "--quiet"]
    r = subprocess.run(cmd, cwd=str(proj), env=render_env(), capture_output=True, text=True)
    if r.returncode != 0 or not out.exists() or not out.stat().st_size:
        raise RuntimeError(f"hyperframes rc={r.returncode}: {(r.stderr or r.stdout)[-400:]}")


def main(argv: list[str]) -> int:
    a = argparse.ArgumentParser()
    a.add_argument("--wav", required=True)
    a.add_argument("--out", required=True)
    a.add_argument("--times")
    a.add_argument("--text", default="")
    a.add_argument("--written", default="")
    a.add_argument("--kind", default="")
    a.add_argument("--gag")
    a.add_argument("--build-only")
    o = a.parse_args(argv)
    times = json.loads(Path(o.times).read_text()) if o.times else None
    gag = json.loads(Path(o.gag).read_text()) if o.gag else None
    if o.build_only:
        print(json.dumps(build(Path(o.wav), times, o.text, o.written, o.kind, Path(o.build_only), gag=gag), default=str))
        return 0
    with tempfile.TemporaryDirectory(prefix="picky-hf-") as d:
        info = build(Path(o.wav), times, o.text, o.written, o.kind, Path(d) / "scene", gag=gag)
        render(Path(d) / "scene", Path(o.out))
    print(json.dumps({k: info[k] for k in ("dur", "words", "groups", "card")}))
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
