"""HyperFrames project for the Santa Picky Christmas video (720x1280, GSAP timeline, all art from art.py).

  python3 scene.py <proj_dir> <timing.json>
timing.json (from make.py): {"dur", "lines": [{"id", "start", "end", "who", "text"}], "words": [[w, t0, t1]],
"mouth": [[t, openness, d]], "bray": [[t0, t1]]}. With no timing file, a placeholder timing is used (art preview).
"""
from __future__ import annotations

import html
import json
import shutil
import sys
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
import art  # noqa: E402

HF_HOME = Path("/Users/Agent/picky-hyperframes")
W, H, FPS = 720, 1280, 30

# scene windows (s), the music is written to the same bar lines (120 bpm, 2 s a bar)
S = {"s1": (0, 5), "s2": (5, 8), "s3": (8, 11), "s4": (11, 14), "s5": (14, 20), "s6": (20, 28), "s7": (28, 34),
     "s8": (34, 42), "s9": (42, 49)}
DUR = 49.0
CHIPS = [(0.2, "SANTA MODE"), (5.0, "PARIS"), (8.0, "LONDON"), (11.0, "CAIRO"), (14.0, "ITALIA"), (20.0, "UPHILL"),
         (28.0, "NEW STARTER"), (34.0, "4TH & A MILE"), (40.0, "FIRST DOWN!"), (42.0, "BUON NATALE")]

CSS = """
@font-face { font-family: "Picky Oswald"; src: url("assets/oswald.ttf") format("truetype"); font-weight: 200 700; }
#root { position: absolute; inset: 0; overflow: hidden; font-family: "Picky Oswald", sans-serif; background: #05060f; }
.scene { position: absolute; left: 0; top: 0; width: 720px; height: 1280px; opacity: 0; }
.scene svg { position: absolute; left: 0; top: 0; }
#rig { position: absolute; left: -300px; top: -240px; width: 600px; height: 300px; transform-origin: 300px 240px; opacity: 0; }
#rig svg { overflow: visible; }
#snow { position: absolute; inset: 0; pointer-events: none; }
#streak { position: absolute; inset: 0; opacity: 0;
  background: linear-gradient(90deg, rgba(255,255,255,0) 0%, rgba(255,255,255,.55) 45%, rgba(255,255,255,.85) 50%, rgba(255,255,255,.55) 55%, rgba(255,255,255,0) 100%); }
#flash { position: absolute; inset: 0; background: #fff; opacity: 0; }
#vig { position: absolute; inset: 0; background: radial-gradient(ellipse at 50% 45%, rgba(0,0,0,0) 55%, rgba(0,0,0,.55) 100%); }
#capband { position: absolute; left: 0; right: 0; bottom: 0; height: 250px;
  background: linear-gradient(180deg, rgba(0,0,0,0), rgba(0,0,0,.55)); }
#head { position: absolute; left: 0; right: 0; top: 22px; text-align: center; color: #daa520; font-weight: 700;
  font-size: 40px; letter-spacing: 6px; text-shadow: 0 2px 0 #000, 0 0 12px rgba(0,0,0,.8); }
#rule { position: absolute; left: 300px; width: 120px; top: 80px; height: 3px; background: #daa520; }
#chip { position: absolute; left: 0; right: 0; top: 94px; text-align: center; }
.chip { position: absolute; left: 0; right: 0; text-align: center; opacity: 0; }
.chip span { display: inline-block; background: #daa520; color: #120c02; font-weight: 700; font-size: 24px;
  letter-spacing: 2px; padding: 4px 16px; border-radius: 8px; box-shadow: 0 6px 18px rgba(0,0,0,.45); }
.chip.red span { background: #d1232f; color: #fff; }
.big { position: absolute; left: 0; right: 0; text-align: center; font-weight: 700; text-transform: uppercase; opacity: 0;
  text-shadow: 0 4px 0 #3a0a0a, 0 0 24px rgba(0,0,0,.7); }
#title1 { top: 170px; font-size: 92px; color: #f6c445; letter-spacing: 3px; line-height: 1; }
#title1 small { display: block; font-size: 34px; color: #fff; letter-spacing: 8px; margin-top: 10px; }
#merry { top: 172px; font-size: 72px; color: #f6c445; line-height: 1; }
#natale { top: 256px; font-size: 84px; line-height: 1; }
#natale .g { color: #2fc46a; } #natale .w { color: #fff; } #natale .r { color: #ff4a4a; }
.bubble { position: absolute; opacity: 0; background: #fff; color: #1a1a1a; font-weight: 700; font-size: 46px; padding: 6px 20px;
  border-radius: 26px; border: 4px solid #1a1a1a; transform-origin: 85% 100%; letter-spacing: 1px; }
.bubble:after { content: ""; position: absolute; right: 30px; bottom: -22px; border: 12px solid transparent;
  border-top: 14px solid #1a1a1a; }
.cap { position: absolute; left: 24px; right: 24px; bottom: 96px; text-align: center; font-weight: 700; font-size: 54px;
  line-height: 1.1; text-transform: uppercase; color: #fff; text-shadow: 0 0 2px #000, 0 3px 0 #000, 0 0 14px rgba(0,0,0,.9); opacity: 0; }
.cw { display: inline-block; margin: 0 .14em; }
"""


def chips_html() -> tuple[str, str]:
    out, js = [], []
    for i, (t, label) in enumerate(CHIPS):
        red = " red" if label in ("FIRST DOWN!", "NEW STARTER") else ""
        out.append(f'<div class="chip{red}" id="chip{i}" style="top:94px"><span>{html.escape(label)}</span></div>')
        end = CHIPS[i + 1][0] if i + 1 < len(CHIPS) else DUR
        js.append(f'tl.fromTo("#chip{i}",{{opacity:0,scale:.6,rotation:-5}},{{opacity:1,scale:1,rotation:0,duration:.35,ease:"back.out(2.5)"}},{t});')
        js.append(f'tl.to("#chip{i}",{{opacity:0,duration:.12}},{end - .12:.2f});')
    return "".join(out), "\n".join(js)


def captions(words: list, groups_of: int = 3) -> tuple[str, str]:
    gs, cur = [], []
    for w in words:
        cur.append(w)
        # a new caption group after N words, at a sentence end, or across a pause
        if len(cur) >= groups_of or w[0].endswith((".", "!", "?")):
            gs.append(cur)
            cur = []
    if cur:
        gs.append(cur)
    out, js = [], []
    for gi, g in enumerate(gs):
        start = max(0.05, g[0][1] - 0.06)
        nxt = gs[gi + 1][0][1] - 0.06 if gi + 1 < len(gs) else 1e9
        end = min(nxt, g[-1][2] + 0.45)
        spans = " ".join(f'<span class="cw" id="c{gi}_{wi}">{html.escape(w[0])}</span>' for wi, w in enumerate(g))
        out.append(f'<div class="cap" id="cap{gi}">{spans}</div>')
        js.append(f'tl.fromTo("#cap{gi}",{{y:18,scale:.92,opacity:0}},{{y:0,scale:1,opacity:1,duration:.14,ease:"back.out(2)"}},{start:.3f});')
        for wi, w in enumerate(g):
            js.append(f'tl.fromTo("#c{gi}_{wi}",{{color:"#ffffff",scale:1}},{{color:"#f6b21a",scale:1.12,duration:.08}},{w[1]:.3f});'
                      f'tl.to("#c{gi}_{wi}",{{color:"#ffffff",scale:1,duration:.12}},{w[2]:.3f});')
        js.append(f'tl.to("#cap{gi}",{{opacity:0,duration:.1}},{max(start + .15, end - .1):.3f});')
    return "\n".join(out), "\n".join(js)


TIMELINE = r"""
const tl = gsap.timeline({ paused: true });
const DUR = __DUR__;
const SLOPE = (x) => 1170 - 0.75 * x, ANG = -36.87;
function rigAt(t, x, y, s, r) { tl.set("#rig", { x: x, y: y, scale: s, rotation: r }, t); }
function rigTo(t, d, x, y, s, r, ease) { tl.to("#rig", { x: x, y: y, scale: s, rotation: r, duration: d, ease: ease || "none" }, t); }
function gallop(sel, t0, t1, per, amp) {   // legs swing about the hip; front/hind pairs out of phase
  const n = Math.max(1, Math.round((t1 - t0) / per));
  document.querySelectorAll(sel).forEach((el, i) => {
    const a = (i % 2 ? amp : -amp);
    tl.fromTo(el, { rotation: a, transformOrigin: "50% 0%" }, { rotation: -a, duration: per, ease: "sine.inOut", yoyo: true,
      repeat: n - 1, immediateRender: false }, t0);
    tl.to(el, { rotation: 0, duration: .15 }, t1);
  });
}
function show(sel, t, on) { tl.set(sel, { opacity: on ? 1 : 0 }, t); }

// ---------- scenes in and out ----------
show("#s1", 0, 1);
const WHIPS = [[5, "#s1", "#s2"], [8, "#s2", "#s3"], [11, "#s3", "#s4"], [14, "#s4", "#s5"]];
for (const [t, a, b] of WHIPS) {
  tl.set(b, { opacity: 1, x: 720 }, t - .22);
  tl.to(a, { x: -720, duration: .42, ease: "power3.inOut" }, t - .22);
  tl.to(b, { x: 0, duration: .42, ease: "power3.inOut" }, t - .22);
  tl.set(a, { opacity: 0, x: 0 }, t + .21);
  tl.fromTo("#streak", { opacity: 0, x: 500 }, { opacity: 1, x: -500, duration: .42, ease: "power2.inOut" }, t - .22);
  tl.set("#streak", { opacity: 0 }, t + .21);
}
const FADES = [[20, "#s5", "#s6", .3], [28, "#s6", "#s7", .35], [34, "#s7", "#s8", .3], [42, "#s8", "#s9", .25]];
for (const [t, a, b, d] of FADES) {
  tl.fromTo(b, { opacity: 0 }, { opacity: 1, duration: d }, t - d / 2);
  tl.set(a, { opacity: 0 }, t + d / 2);
}
tl.fromTo("#flash", { opacity: .85 }, { opacity: 0, duration: .5, immediateRender: false }, 42);
// slow camera drift on the wide shots
tl.fromTo("#s1 svg", { scale: 1.08, transformOrigin: "50% 60%" }, { scale: 1, duration: 5, ease: "none" }, 0);
tl.fromTo("#s5 svg", { scale: 1, transformOrigin: "60% 40%" }, { scale: 1.06, duration: 6, ease: "none" }, 14);
tl.fromTo("#s9 svg", { scale: 1.05, transformOrigin: "50% 50%" }, { scale: 1, duration: 7, ease: "power1.out" }, 42);

// ---------- HUD ----------
tl.fromTo("#head", { opacity: 0, y: -20 }, { opacity: 1, y: 0, duration: .35, ease: "power3.out" }, 0);
tl.fromTo("#rule", { scaleX: 0 }, { scaleX: 1, duration: .35 }, .1);
__CHIPJS__
tl.fromTo("#title1", { opacity: 0, scale: .4, rotation: -8 }, { opacity: 1, scale: 1, rotation: 0, duration: .55, ease: "back.out(2.2)" }, .15);
tl.to("#title1", { y: -6, duration: .8, yoyo: true, repeat: 2, ease: "sine.inOut" }, .7);
tl.to("#title1", { opacity: 0, y: -40, duration: .3 }, 3.3);
tl.fromTo("#merry", { opacity: 0, scale: .3 }, { opacity: 1, scale: 1, duration: .5, ease: "back.out(2.4)" }, 42.7);
tl.fromTo("#natale", { opacity: 0, scale: .3, rotation: 6 }, { opacity: 1, scale: 1, rotation: 0, duration: .5, ease: "back.out(2.4)" }, __NATALE__);
tl.to("#merry, #natale", { scale: 1.06, duration: .45, yoyo: true, repeat: 5, ease: "sine.inOut" }, __NATALE__ + .6);

// ---------- snow (deterministic: wraps with a modulo) ----------
const SN = __SNOW__;
for (const f of SN) {
  tl.fromTo("#" + f.id, { y: 0 }, { y: f.speed * DUR, duration: DUR, ease: "none",
    modifiers: { y: (v) => (((parseFloat(v) + f.off) % 1340) - 30) + "px" } }, 0);
  tl.fromTo("#" + f.id, { x: -f.sway }, { x: f.sway, duration: f.sp, yoyo: true, repeat: Math.ceil(DUR / f.sp), ease: "sine.inOut" }, 0);
}
tl.to("#snow", { opacity: 0, duration: .3 }, 10.8);   // no snow in Cairo
tl.to("#snow", { opacity: .55, duration: .3 }, 13.9);
tl.to("#snow", { opacity: 1, duration: .5 }, 41.8);

// ---------- twinkles ----------
document.querySelectorAll(".star").forEach((el, i) => {
  if (i % 3) return;
  tl.to(el, { opacity: .15, duration: .5 + (i % 5) * .15, yoyo: true, repeat: Math.ceil(DUR / (.6 + (i % 5) * .15)), ease: "sine.inOut" }, (i % 7) * .2);
});
tl.to("#eiffel-beacon", { scale: 2.2, opacity: .3, transformOrigin: "50% 50%", duration: .45, yoyo: true, repeat: 6 }, 5);
tl.fromTo("#bb-min", { rotation: -50, svgOrigin: "530 332" }, { rotation: 0, svgOrigin: "530 332", duration: 2.2, ease: "power1.inOut" }, 8.2);
tl.to("#np-aurora", { x: 30, duration: 2.5, yoyo: true, repeat: 1, ease: "sine.inOut" }, 0);
tl.to(".bulb.b0", { opacity: .25, duration: .35, yoyo: true, repeat: 19, ease: "steps(1)" }, 42);
tl.to(".bulb.b1", { opacity: .25, duration: .35, yoyo: true, repeat: 19, ease: "steps(1)" }, 42.35);
tl.to("#tree-star", { scale: 1.25, transformOrigin: "50% 50%", duration: .4, yoyo: true, repeat: 15, ease: "sine.inOut" }, 42);
tl.to("#nonna-arm", { rotation: 28, svgOrigin: "154 604", duration: .22, yoyo: true, repeat: 21, ease: "sine.inOut" }, 43.2);
const FW = [[42.5, 0], [43.3, 1], [44.4, 2], [45.5, 3], [46.6, 4], [47.5, 1], [48.2, 0]];
for (const [t, i] of FW) {
  tl.fromTo("#fw" + i, { scale: .1, opacity: 1, transformOrigin: "0 0" }, { scale: 1.3, duration: .7, ease: "power2.out", immediateRender: false }, t);
  tl.to("#fw" + i, { opacity: 0, duration: .4 }, t + .45);
}

// ---------- the rig ----------
tl.set("#rig", { opacity: 1 }, 0);
// s1 North Pole: close on Santa Picky, then takeoff over the moon
rigAt(0, 560, 840, 1.3, 0);
tl.to("#t-lead .deer-head, #t-wheel .deer-head", { rotation: -6, transformOrigin: "60% 80%", duration: .5, yoyo: true, repeat: 5, ease: "sine.inOut" }, .3);
gallop(".leg", 3.3, 4.95, .11, 26);
tl.to("#rig", { y: 846, duration: .15, yoyo: true, repeat: 1 }, 3.25);
rigTo(3.55, 1.4, 900, 300, .5, -16, "power2.in");
// s2 Paris, s3 London, s4 Cairo flybys
rigAt(5.05, -260, 800, .62, -10); gallop(".leg", 5.05, 7.95, .12, 26); rigTo(5.1, 2.85, 1000, 480, .62, -6);
rigAt(8.05, -260, 720, .62, -8); gallop(".leg", 8.05, 10.95, .12, 26); rigTo(8.1, 2.85, 1000, 540, .62, -4);
rigAt(11.05, -260, 680, .62, -6); gallop(".leg", 11.05, 13.95, .12, 26); rigTo(11.1, 2.85, 1000, 620, .62, -2);
tl.to("#pk-sand", { opacity: 1, duration: .2 }, 12.1);
tl.set("#pk-sand", { opacity: 0 }, 14.0);
// s5 Italy: swoop in and land on the road
rigAt(14.05, -220, 250, .45, 16); gallop(".leg", 14.05, 15.8, .12, 26);
tl.to("#rig", { x: 330, duration: 1.75, ease: "power1.out" }, 14.1);
tl.to("#rig", { y: 1060, scale: .62, rotation: 0, duration: 1.75, ease: "power2.in" }, 14.1);
tl.to("#rig", { y: 1046, duration: .12, yoyo: true, repeat: 1, ease: "power1.out" }, 15.86);
tl.fromTo("#it-arrow", { opacity: 0, y: -30 }, { opacity: 1, y: 0, duration: .35, ease: "back.out(2)" }, __ARROW__);
tl.to("#it-arrow", { y: -8, duration: .3, yoyo: true, repeat: 4 }, __ARROW__ + .4);
// s6 the hill wins: climb, stall, slide back, pile-up
rigAt(20.0, 350, SLOPE(350), 1.0, ANG);
tl.set("#pk-brows", { opacity: 1 }, 20.0);
tl.set("#pk-browL", { attr: { d: "M41 20 L54 16" } }, 20.0);
tl.set("#pk-browR", { attr: { d: "M66 16 L79 20" } }, 20.0);
gallop(".leg", 20.1, 23.35, .07, 34);
tl.to("#rig", { x: 440, y: SLOPE(440), duration: 2.1, ease: "sine.out" }, 20.15);
tl.to("#rig", { x: "+=4", duration: .06, yoyo: true, repeat: 15, ease: "none" }, 22.3);
tl.to(".sweat", { opacity: 1, duration: .1 }, 21.4);
tl.to(".sweat", { y: -6, duration: .25, yoyo: true, repeat: 9 }, 21.4);
tl.to("#rig", { x: 335, y: SLOPE(335), duration: .6, ease: "power2.in" }, 23.35);
tl.set(".sweat", { opacity: 0 }, 23.95);
tl.to("#rig", { rotation: ANG + 7, duration: .1, yoyo: true, repeat: 1 }, 23.95);
tl.to("#t-lead", { rotation: 100, transformOrigin: "50% 80%", y: "+=26", duration: .35, ease: "power2.in" }, 23.95);
tl.to("#t-leadB", { rotation: -70, transformOrigin: "50% 80%", y: "+=20", duration: .35, ease: "power2.in" }, 24.0);
tl.to("#t-wheel", { rotation: -40, transformOrigin: "50% 80%", duration: .3, ease: "power2.in" }, 24.0);
tl.to("#t-wheelB", { rotation: 30, transformOrigin: "50% 80%", duration: .3, ease: "power2.in" }, 24.05);
tl.to("#pk", { rotation: 14, transformOrigin: "50% 80%", duration: .12, yoyo: true, repeat: 1 }, 23.95);
tl.to(".dizzy", { opacity: 1, duration: .15 }, 24.25);
tl.to("#s6 svg", { x: 9, y: -6, duration: .045, yoyo: true, repeat: 7, ease: "none" }, 23.95);
tl.set("#dust", { opacity: 1 }, 23.95);
tl.fromTo(".puff", { scale: .2, opacity: .95, transformOrigin: "50% 50%" }, { scale: 1.8, opacity: 0, duration: .9, ease: "power2.out", immediateRender: false }, 23.95);
tl.set("#dust", { opacity: 0 }, 25.0);
tl.to(".dz", { rotation: 360, transformOrigin: "50% 50%", duration: .9, repeat: 3, ease: "none" }, 24.25);
tl.set(".dizzy", { opacity: 0 }, 28.0);
// s7 the bench and the new starter
tl.set("#team, #harness-deer", { opacity: 0 }, 28.0);
tl.set("#t-lead, #t-leadB, #t-wheel, #t-wheelB", { rotation: 0, y: "-=0" }, 28.0);
tl.set("#pk-browL", { attr: { d: "M41 16 L54 14" } }, 28.0);
tl.set("#pk-browR", { attr: { d: "M66 14 L79 16" } }, 28.0);
rigAt(28.0, 420, 1010, 1.05, 0);
tl.set("#dk-wrap", { opacity: 1, x: 262 + 560, y: 15 }, 28.0);
gallop(".dk-leg", 28.25, 29.55, .1, 24);
tl.to("#dk-wrap", { x: 262, duration: 1.3, ease: "power2.out" }, 28.25);
tl.to("#dk-wrap", { rotation: -4, transformOrigin: "50% 100%", duration: .12, yoyo: true, repeat: 1 }, 29.5);
tl.to("#dk-head", { rotation: 9, transformOrigin: "20% 80%", duration: .16, yoyo: true, repeat: 3, ease: "sine.inOut" }, 29.7);
tl.to("#dk-pom", { y: 4, duration: .12, yoyo: true, repeat: 7 }, 29.6);
tl.fromTo("#harness-dk", { opacity: 0 }, { opacity: 1, duration: .1 }, 29.95);
tl.to(".benched-bob", { y: 4, duration: .7, yoyo: true, repeat: 7, ease: "sine.inOut" }, 28.0);
// s8 Dominick climbs it
rigAt(34.0, 300, SLOPE(300), .95, ANG);
tl.set("#riders", { opacity: 1 }, 34.0);
tl.set("#pk-brows", { opacity: 0 }, 34.0);
gallop(".dk-leg", 34.1, 41.3, .16, 20);
tl.to("#rig", { x: 452, y: SLOPE(452), duration: 5.8, ease: "sine.inOut" }, 34.15);
tl.to("#rig", { x: 525, y: SLOPE(525), duration: 1.3, ease: "power1.out" }, 39.95);
tl.fromTo("#s8-fd", { opacity: 0 }, { opacity: 1, duration: .3 }, 34.4);
tl.to("#s8-fd", { opacity: .3, duration: .12, yoyo: true, repeat: 5 }, 40.0);
tl.fromTo("#flash", { opacity: .5 }, { opacity: 0, duration: .35, immediateRender: false }, 40.0);
tl.to("#dk-head", { rotation: -6, transformOrigin: "20% 80%", duration: .32, yoyo: true, repeat: 21, ease: "sine.inOut" }, 34.1);
// s9 the piazza
rigAt(42.0, 280, 1030, 1.0, 0);
gallop(".dk-leg", 42.0, 42.8, .1, 22);
tl.to("#rig", { x: 470, duration: .8, ease: "power2.out" }, 42.0);
__BRAYJS__
// Picky: blinks, a wink to close
for (const t of __BLINKS__) {
  tl.to("#pk-eyeL, #pk-eyeR", { scaleY: .1, transformOrigin: "50% 50%", duration: .06 }, t).to("#pk-eyeL, #pk-eyeR", { scaleY: 1, duration: .08 }, t + .1);
}
tl.to("#pk-eyeR", { scaleY: .1, transformOrigin: "50% 50%", duration: .1 }, __WINK__);
tl.to("#pk-pom", { rotation: 14, svgOrigin: "100 -14", duration: .4, yoyo: true, repeat: Math.ceil(DUR / .4), ease: "sine.inOut" }, 0);
// Picky's mouth from his audio
const MK = __MOUTH__;
for (const [t, o, d] of MK) {
  tl.set("#pk-mouth-open", { attr: { d } }, t);
  tl.set("#pk-mclip-path", { attr: { d } }, t);
  tl.set("#pk-smirk", { opacity: o < .06 ? 1 : 0 }, t);
  tl.set("#pk-mouth-g", { opacity: o < .06 ? 0 : 1 }, t);
  tl.set("#pk-squash", { scaleY: 1 + .05 * o, scaleX: 1 - .02 * o, transformOrigin: "50% 100%" }, t);
}
// captions
__CAPJS__
tl.set({}, {}, DUR);
window.__timelines["xmas"] = tl;
"""


def bray_js(brays: list) -> str:
    """Dominick's hee-haw: head up, mouth open, a speech bubble (s7 and s9 have their own bubble)."""
    out = []
    for i, (t0, t1) in enumerate(brays):
        b = "#bubble1" if t0 < 40 else "#bubble2"
        out.append(f'tl.to("#dk-head",{{rotation:-20,transformOrigin:"20% 80%",duration:.15}},{t0 - .05:.2f});'
                   f'tl.set("#dk-mouth",{{attr:{{d:"M175 86 Q183 104 193 85"}}}},{t0:.2f});'
                   f'tl.fromTo("{b}",{{opacity:0,scale:.3,rotation:-8}},{{opacity:1,scale:1,rotation:0,duration:.25,ease:"back.out(3)"}},{t0:.2f});'
                   f'tl.to("{b}",{{x:4,duration:.05,yoyo:true,repeat:{max(1, int((t1 - t0) / .05))}}},{t0 + .25:.2f});'
                   f'tl.to("{b}",{{opacity:0,duration:.15}},{t1 + .35:.2f});'
                   f'tl.set("#dk-mouth",{{attr:{{d:"M175 88 Q183 92 192 87"}}}},{t1:.2f});'
                   f'tl.to("#dk-head",{{rotation:0,duration:.2}},{t1:.2f});')
    return "\n".join(out)


def placeholder() -> dict:
    lines = [("L1", .45, 3.3, "Ho ho ho! Santa Picky, cleared for takeoff!"), ("L2", 5.6, 6.6, "Paris, check!"),
             ("L3", 8.6, 9.6, "London, check!"), ("L4", 11.5, 13.2, "Cairo, check! Sand in my beard!"),
             ("L5", 16.2, 19.6, "Italy! Last stop, Nonna's house. Top of that hill."), ("L6", 20.5, 22.0, "Come on, boys! Pull!"),
             ("L7", 25.0, 27.6, "Uh oh, the reindeer can't climb the hills of Italy."),
             ("L8", 30.0, 33.1, "No problem. Dominick will help me climb the hills!"),
             ("L10", 34.6, 38.8, "Fourth and a mile, all uphill. Somebody give this donkey a scholarship!"), ("L10b", 40.1, 41.0, "First down!"),
             ("L11", 42.9, 46.0, "Merry Christmas, everybody! Buon Natale!")]
    words = []
    for _, a, b, t in lines:
        ws = t.split()
        for i, w in enumerate(ws):
            words.append([w, a + (b - a) * i / len(ws), a + (b - a) * (i + 1) / len(ws)])
    return {"dur": DUR, "lines": [{"id": i, "start": a, "end": b, "who": "picky", "text": t} for i, a, b, t in lines],
            "words": words, "mouth": [], "bray": [[33.3, 33.9], [46.4, 47.0]]}


def build(proj: Path, timing: dict) -> dict:
    proj = Path(proj)
    (proj / "assets").mkdir(parents=True, exist_ok=True)
    (proj / "compositions").mkdir(exist_ok=True)
    shutil.copy(HF_HOME / "bin/gsap.min.js", proj / "assets/gsap.min.js")
    shutil.copy(HF_HOME / "fonts/Oswald-wght.ttf", proj / "assets/oswald.ttf")
    dur = float(timing.get("dur", DUR))
    snow_svg, snow_spec = art.snow()
    chip_html, chip_js = chips_html()
    cap_html, cap_js = captions(timing["words"])
    L = {l["id"]: l for l in timing["lines"]}
    end_talk = max(l["end"] for l in timing["lines"])
    blinks, t = [], 1.4
    while t < dur - 1.5:
        blinks.append(round(t, 2))
        t += 2.6 + 0.4 * (len(blinks) % 3)
    natale = round(L["L11"]["start"] + 1.4, 2) if "L11" in L else 44.2
    for l in timing["lines"]:  # "Buon Natale" lands with the words
        if l["id"] == "L11":
            hit = [w for w in timing["words"] if w[1] >= l["start"] - .05 and w[0].lower().startswith("buon")]
            if hit:
                natale = round(hit[0][1] - .05, 2)
    arrow = round(L["L5"]["start"] + 1.9, 2) if "L5" in L else 18.2
    for w in timing["words"]:
        if 16 < w[1] < 20 and w[0].lower().startswith("top"):
            arrow = round(w[1] - .05, 2)
    wink = round(max(end_talk + .4, dur - 1.6), 2)
    js = (TIMELINE.replace("__DUR__", f"{dur}").replace("__CHIPJS__", chip_js).replace("__SNOW__", json.dumps(snow_spec))
          .replace("__BLINKS__", json.dumps(blinks)).replace("__WINK__", f"{wink}").replace("__MOUTH__", json.dumps(timing["mouth"]))
          .replace("__CAPJS__", cap_js).replace("__BRAYJS__", bray_js(timing.get("bray", []))).replace("__NATALE__", f"{natale}")
          .replace("__ARROW__", f"{arrow}"))
    scenes = {"s1": art.north_pole(), "s2": art.paris(), "s3": art.london(), "s4": art.cairo(), "s5": art.italy(),
              "s6": art.slope("s6"), "s7": art.base(), "s8": art.slope("s8", first_down=True), "s9": art.piazza()}
    body = "\n".join(f'<div class="scene" id="{k}">{v}</div>' for k, v in scenes.items())
    page = f"""<template>
  <style>{CSS}</style>
  <div id="root" data-composition-id="xmas" data-width="{W}" data-height="{H}">
    {body}
    <div id="rig">{art.rig()}</div>
    <div id="snow">{snow_svg}</div>
    <div id="streak"></div>
    <div id="vig"></div>
    <div id="capband"></div>
    <div id="head">PICKY</div><div id="rule"></div>
    {chip_html}
    <div class="big" id="title1">SANTA PICKY<small>CHRISTMAS EVE RUN</small></div>
    <div class="big" id="merry">MERRY CHRISTMAS</div>
    <div class="big" id="natale"><span class="g">BUON</span> <span class="w">NA</span><span class="r">TALE!</span></div>
    <div class="bubble" id="bubble1" style="left:400px; top:735px">HEE-HAW!</div>
    <div class="bubble" id="bubble2" style="left:440px; top:762px">HEE-HAW!</div>
    <div id="flash"></div>
    {cap_html}
  </div>
  <script>{js}</script>
</template>"""
    (proj / "compositions/xmas.html").write_text(page)
    (proj / "index.html").write_text(f"""<!doctype html>
<html>
  <head><meta charset="utf-8"><script src="assets/gsap.min.js"></script></head>
  <body>
    <div id="root" data-composition-id="main" data-start="0" data-duration="{dur}" data-width="{W}" data-height="{H}">
      <div id="xmas" data-composition-id="xmas" data-composition-src="compositions/xmas.html"
           data-start="0" data-duration="{dur}" data-track-index="1" data-track-kind="graphics"
           data-width="{W}" data-height="{H}"></div>
    </div>
    <script>window.__timelines = window.__timelines || {{}}; window.__timelines["main"] = gsap.timeline({{ paused: true }});</script>
  </body>
</html>
""")
    return {"dur": dur, "blinks": len(blinks), "natale": natale, "arrow": arrow, "wink": wink}


if __name__ == "__main__":
    timing = json.loads(Path(sys.argv[2]).read_text()) if len(sys.argv) > 2 else placeholder()
    print(json.dumps(build(Path(sys.argv[1]), timing)))
