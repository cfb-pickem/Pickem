"""Original inline-SVG art for the Santa Picky Christmas video (drawn here, no outside assets).

Rig = the sleigh team in one SVG (viewBox 0 0 600 300, facing right): sleigh + Santa Picky on the left, the
reindeer (or Dominick the donkey) in front on the right, runners/hooves on y=240.
Backdrops are 720x1280 SVGs, one per scene.
"""
from __future__ import annotations

import random

W, H = 720, 1280

# --- Santa Picky (the site's football, js/picky.js, + hat, beard, brows) -------------------------------------------

PICKY = """
<g id="pk" transform="translate(75 68) scale(1.08)">
 <g id="pk-squash">
  <defs><clipPath id="pk-mclip"><path id="pk-mclip-path" d="M52 52 Q60 54.5 68 52 Q60 57 52 52 Z"/></clipPath></defs>
  <ellipse cx="60" cy="40" rx="52" ry="28" fill="#8B4A1C" stroke="#4a2810" stroke-width="2.5"/>
  <ellipse cx="46" cy="30" rx="18" ry="6" fill="#a7622a" opacity="0.55"/>
  <path d="M10 40 Q18 28 18 40 Q18 52 10 40" fill="#f5efe4" opacity="0.9"/>
  <path d="M110 40 Q102 28 102 40 Q102 52 110 40" fill="#f5efe4" opacity="0.9"/>
  <rect x="56" y="34" width="8" height="12" rx="1.5" fill="#f5efe4"/>
  <line x1="52" y1="38" x2="68" y2="38" stroke="#f5efe4" stroke-width="1.8" stroke-linecap="round"/>
  <line x1="52" y1="42" x2="68" y2="42" stroke="#f5efe4" stroke-width="1.8" stroke-linecap="round"/>
  <!-- beard (behind the mouth) -->
  <path id="pk-beard" d="M22 50 Q24 60 30 64 Q28 74 36 78 Q38 88 48 88 Q54 96 60 92 Q68 97 74 88 Q84 89 86 78
        Q94 73 91 64 Q97 59 98 50 Q90 62 78 60 Q70 66 60 64 Q50 66 42 60 Q30 62 22 50 Z"
        fill="#fbfbf6" stroke="#d9d6cc" stroke-width="1.2"/>
  <g id="pk-sand" opacity="0">
   <circle cx="40" cy="72" r="1.6" fill="#d9a35b"/><circle cx="52" cy="82" r="1.4" fill="#c48a45"/>
   <circle cx="66" cy="78" r="1.7" fill="#d9a35b"/><circle cx="78" cy="70" r="1.3" fill="#c48a45"/>
   <circle cx="58" cy="88" r="1.2" fill="#d9a35b"/><circle cx="34" cy="64" r="1.2" fill="#c48a45"/>
  </g>
  <g id="pk-eyeL"><circle cx="48" cy="26" r="6" fill="#fff"/><circle class="pupil" cx="49" cy="27" r="2.5" fill="#111"/></g>
  <g id="pk-eyeR"><circle cx="72" cy="26" r="6" fill="#fff"/><circle class="pupil" cx="73" cy="27" r="2.5" fill="#111"/></g>
  <g id="pk-brows" opacity="0">
   <path id="pk-browL" d="M41 17 L54 20" stroke="#2a1708" stroke-width="2.6" stroke-linecap="round"/>
   <path id="pk-browR" d="M66 20 L79 17" stroke="#2a1708" stroke-width="2.6" stroke-linecap="round"/>
  </g>
  <path id="pk-smirk" d="M52 52 Q60 58 68 52" fill="none" stroke="#2a1708" stroke-width="2.5" stroke-linecap="round"/>
  <g id="pk-mouth-g" opacity="0">
   <path id="pk-mouth-open" d="M52 52 Q60 54.5 68 52 Q60 57 52 52 Z" fill="#2a1708" stroke="#2a1708" stroke-width="1.4"
         stroke-linejoin="round"/>
   <ellipse cx="60" cy="63" rx="5.2" ry="3.4" fill="#b5452f" clip-path="url(#pk-mclip)"/>
  </g>
  <!-- Santa hat -->
  <g id="pk-hat">
   <path d="M30 16 Q44 -26 92 -30 Q104 -30 108 -22 Q96 -18 92 -6 Q90 4 92 14 Z" fill="#d1232f" stroke="#8d1220" stroke-width="1.6"/>
   <path d="M46 -2 Q60 -20 84 -24" stroke="#ef4a54" stroke-width="3" fill="none" opacity=".6" stroke-linecap="round"/>
   <rect x="24" y="6" width="74" height="15" rx="7.5" fill="#fbfbf6" stroke="#d9d6cc" stroke-width="1.2"
         transform="rotate(-6 61 13)"/>
   <g id="pk-pom"><circle cx="109" cy="-22" r="8" fill="#fbfbf6" stroke="#d9d6cc" stroke-width="1.2"/></g>
  </g>
 </g>
</g>"""


def deer(i: int, dark: bool = False) -> str:
    """A reindeer facing right, local 140x140, hooves at y~132. Leg groups pivot at the hips (GSAP svgOrigin)."""
    c = "#7c4c28" if dark else "#9a6236"
    lg = "#5e391d" if dark else "#6f4424"
    belly = "#a87a52" if dark else "#c89566"
    p = f"d{i}"
    legs = []
    for name, x in (("h1", 40), ("h2", 48), ("f1", 90), ("f2", 98)):
        back = name.endswith("2")
        legs.append(f'<g class="leg {p}-leg" id="{p}-{name}" data-hx="{x}" data-hy="92">'
                    f'<path d="M{x} 90 L{x - 3} 114 L{x - 1} 128" fill="none" stroke="{lg if not back else "#4f3018"}" '
                    f'stroke-width="7" stroke-linecap="round" stroke-linejoin="round"/>'
                    f'<rect x="{x - 6}" y="126" width="10" height="6" rx="2" fill="#2a1a10"/></g>')
    back_legs = "".join(l for l in legs if '-h2"' in l or '-f2"' in l)
    front_legs = "".join(l for l in legs if '-h1"' in l or '-f1"' in l)
    return f"""<g class="deer" id="{p}">
  {back_legs}
  <ellipse cx="26" cy="76" rx="7" ry="5" fill="#f3ead8"/>
  <ellipse cx="66" cy="84" rx="43" ry="21" fill="{c}"/>
  <ellipse cx="66" cy="95" rx="30" ry="8" fill="{belly}"/>
  <path d="M86 78 Q98 58 104 44 L120 50 Q112 70 104 90 Z" fill="{c}"/>
  <g class="deer-head" id="{p}-head">
   <path d="M108 30 C104 18 98 12 92 4 M102 19 L91 17 M98 11 L101 2" fill="none" stroke="#6b4a2a" stroke-width="3.5"
         stroke-linecap="round"/>
   <path d="M114 29 C115 17 119 10 125 2 M116 18 L125 15 M120 9 L128 9" fill="none" stroke="#5a3d22" stroke-width="3.5"
         stroke-linecap="round"/>
   <ellipse cx="105" cy="34" rx="7" ry="3.5" fill="#6f4424" transform="rotate(-30 105 34)"/>
   <ellipse cx="116" cy="42" rx="15" ry="10" fill="{c}" transform="rotate(15 116 42)"/>
   <ellipse cx="129" cy="47" rx="8" ry="6" fill="{belly}"/>
   <circle cx="135" cy="46" r="3.2" fill="#2a1a10"/>
   <circle cx="116" cy="38" r="2.6" fill="#111"/><circle cx="116.8" cy="37.2" r=".9" fill="#fff"/>
   <g class="ice" opacity="0"><rect x="104" y="22" width="22" height="10" rx="3" fill="#7fc8f0" stroke="#3d8fc0"
      stroke-width="1.2" transform="rotate(-12 115 27)"/></g>
  </g>
  <path d="M84 74 Q96 88 100 76" fill="none" stroke="#c8202e" stroke-width="4"/>
  <circle cx="92" cy="84" r="3.2" fill="#f2c14e" stroke="#9c7420" stroke-width="1"/>
  <rect x="58" y="64" width="8" height="40" rx="2" fill="#c8202e"/>
  <circle cx="62" cy="106" r="3.6" fill="#f2c14e" stroke="#9c7420" stroke-width="1"/>
  {front_legs}
  <g class="sweat" opacity="0">
   <path d="M124 26 q4 6 0 9 q-4 -3 0 -9 Z" fill="#9fe0ff"/><path d="M98 20 q4 6 0 9 q-4 -3 0 -9 Z" fill="#9fe0ff"/>
  </g>
  <g class="dizzy" opacity="0">
   <g class="dz"><path d="M112 6 l2 4 4 .5 -3 3 1 4 -4 -2 -4 2 1 -4 -3 -3 4 -.5 Z" fill="#ffd84a"/>
   <path d="M132 10 l1.5 3 3 .4 -2.2 2.1 .6 3 -2.9 -1.5 -2.9 1.5 .6 -3 -2.2 -2.1 3 -.4 Z" fill="#ffd84a"/></g>
  </g>
</g>"""


DONKEY = """
<g id="dk">
 <g class="dk-leg" id="dk-h2"><path d="M58 124 L56 176" stroke="#6d6d77" stroke-width="11" stroke-linecap="round"/>
   <rect x="49" y="172" width="14" height="8" rx="2" fill="#2e2e34"/></g>
 <g class="dk-leg" id="dk-f2"><path d="M128 124 L130 176" stroke="#6d6d77" stroke-width="11" stroke-linecap="round"/>
   <rect x="123" y="172" width="14" height="8" rx="2" fill="#2e2e34"/></g>
 <g id="dk-tail"><path d="M30 100 Q12 112 16 136" fill="none" stroke="#6e6e78" stroke-width="4" stroke-linecap="round"/>
   <ellipse cx="16" cy="140" rx="5" ry="9" fill="#3c3c44"/></g>
 <ellipse cx="86" cy="110" rx="60" ry="31" fill="#8f8f99"/>
 <ellipse cx="90" cy="126" rx="42" ry="12" fill="#c7c7cd"/>
 <path d="M118 96 Q128 70 144 50 L168 62 Q152 88 142 114 Z" fill="#8f8f99"/>
 <path d="M126 82 Q134 60 148 44" fill="none" stroke="#3c3c44" stroke-width="7" stroke-linecap="round"/>
 <g class="dk-leg" id="dk-h1"><path d="M48 124 L46 176" stroke="#85858f" stroke-width="11" stroke-linecap="round"/>
   <rect x="39" y="172" width="14" height="8" rx="2" fill="#2e2e34"/></g>
 <g class="dk-leg" id="dk-f1"><path d="M118 124 L120 176" stroke="#85858f" stroke-width="11" stroke-linecap="round"/>
   <rect x="113" y="172" width="14" height="8" rx="2" fill="#2e2e34"/></g>
 <!-- tricolore scarf + bell collar + name tag -->
 <path d="M134 92 Q150 100 162 84" fill="none" stroke="#c8202e" stroke-width="7" stroke-linecap="round"/>
 <g id="dk-scarf"><path d="M140 96 L132 124 L141 126 L147 98 Z" fill="#1f9a4c"/>
  <path d="M147 98 L141 126 L149 127 L153 98 Z" fill="#f7f4ec"/><path d="M153 98 L149 127 L157 126 L159 96 Z" fill="#d1232f"/></g>
 <g id="dk-bell"><circle cx="150" cy="103" r="7.5" fill="#f2c14e" stroke="#9c7420" stroke-width="1.4"/>
  <rect x="146" y="103" width="8" height="2" fill="#7a5a14"/></g>
 <g id="dk-tag"><rect x="72" y="74" width="74" height="18" rx="4" fill="#f7f4ec" stroke="#7a5a14" stroke-width="1.5"/>
  <text x="109" y="88" text-anchor="middle" font-family="Picky Oswald, sans-serif" font-weight="700" font-size="13"
        letter-spacing="1" fill="#3a2a10">DOMINICK</text></g>
 <g id="dk-head">
  <g id="dk-earB"><ellipse cx="164" cy="22" rx="7" ry="24" fill="#7d7d87" transform="rotate(14 164 22)"/></g>
  <ellipse cx="168" cy="62" rx="28" ry="17" fill="#8f8f99" transform="rotate(28 168 62)"/>
  <ellipse cx="184" cy="80" rx="15" ry="12.5" fill="#e6e0d6"/>
  <ellipse cx="190" cy="80" rx="2.2" ry="3" fill="#6b5d55"/>
  <path id="dk-mouth" d="M175 88 Q183 92 192 87" fill="none" stroke="#5b4d45" stroke-width="2" stroke-linecap="round"/>
  <g id="dk-eye"><circle cx="162" cy="54" r="6.5" fill="#fff"/><circle cx="163.5" cy="55" r="3.3" fill="#111"/>
   <circle cx="164.5" cy="54" r="1" fill="#fff"/>
   <path d="M156 48 l-3 -3 M159 46.5 l-1.5 -3.5 M163 46 l0 -3.6" stroke="#222" stroke-width="1.3" stroke-linecap="round"/></g>
  <g id="dk-earF"><ellipse cx="150" cy="24" rx="7.5" ry="25" fill="#8f8f99" transform="rotate(-16 150 24)"/>
   <ellipse cx="150" cy="26" rx="3.6" ry="17" fill="#e9a7b6" transform="rotate(-16 150 26)"/></g>
  <g id="dk-hat"><path d="M144 44 Q154 8 186 14 Q194 16 196 22 Q184 22 178 32 Q176 40 178 46 Z" fill="#d1232f"
     stroke="#8d1220" stroke-width="1.4"/>
   <rect x="140" y="40" width="42" height="10" rx="5" fill="#fbfbf6" stroke="#d9d6cc" transform="rotate(10 161 45)"/>
   <circle id="dk-pom" cx="197" cy="20" r="5.5" fill="#fbfbf6" stroke="#d9d6cc"/></g>
 </g>
</g>"""

SLEIGH_BACK = """
<g id="sack"><path d="M8 118 Q2 70 26 52 Q40 44 58 52 Q80 66 76 118 Z" fill="#8a5a2e" stroke="#5a3a1c" stroke-width="2"/>
 <rect x="18" y="40" width="22" height="20" rx="2" fill="#2f9a5a" transform="rotate(-12 29 50)"/>
 <rect x="27" y="40" width="4" height="20" fill="#f2c14e" transform="rotate(-12 29 50)"/>
 <rect x="42" y="34" width="24" height="22" rx="2" fill="#3a6fd1" transform="rotate(10 54 45)"/>
 <rect x="52" y="34" width="4" height="22" fill="#f7f4ec" transform="rotate(10 54 45)"/>
 <g id="sack-ball"><ellipse cx="34" cy="32" rx="11" ry="7" fill="#8B4A1C" stroke="#4a2810" stroke-width="1.5" transform="rotate(-30 34 32)"/>
 <line x1="30" y1="34" x2="38" y2="30" stroke="#f5efe4" stroke-width="1.5"/></g>
</g>
<g id="riders" opacity="0">
 <g transform="translate(-6 18)">
  <path d="M30 26 C26 14 20 8 14 0 M24 15 L13 13" fill="none" stroke="#6b4a2a" stroke-width="3.2" stroke-linecap="round"/>
  <path d="M36 25 C37 13 41 6 47 -2 M38 14 L47 11" fill="none" stroke="#5a3d22" stroke-width="3.2" stroke-linecap="round"/>
  <ellipse cx="34" cy="40" rx="15" ry="13" fill="#9a6236"/><ellipse cx="44" cy="46" rx="7" ry="5.5" fill="#c89566"/>
  <circle cx="49" cy="45" r="2.8" fill="#2a1a10"/><circle cx="35" cy="36" r="2.4" fill="#111"/>
  <rect x="24" y="20" width="22" height="9" rx="3" fill="#7fc8f0" stroke="#3d8fc0" stroke-width="1.2" transform="rotate(-10 35 24)"/>
 </g>
 <g transform="translate(26 26)">
  <path d="M30 26 C26 14 20 8 14 0 M24 15 L13 13" fill="none" stroke="#6b4a2a" stroke-width="3.2" stroke-linecap="round"/>
  <path d="M36 25 C37 13 41 6 47 -2 M38 14 L47 11" fill="none" stroke="#5a3d22" stroke-width="3.2" stroke-linecap="round"/>
  <ellipse cx="34" cy="40" rx="15" ry="13" fill="#8a5630"/><ellipse cx="44" cy="46" rx="7" ry="5.5" fill="#c89566"/>
  <circle cx="49" cy="45" r="2.8" fill="#2a1a10"/><circle cx="35" cy="36" r="2.4" fill="#111"/>
  <rect x="24" y="20" width="22" height="9" rx="3" fill="#7fc8f0" stroke="#3d8fc0" stroke-width="1.2" transform="rotate(8 35 24)"/>
 </g>
</g>"""

SLEIGH_FRONT = """
<g id="sleigh">
 <path d="M28 240 L232 240 Q264 240 266 214 Q267 198 252 199" fill="none" stroke="#e2b23a" stroke-width="6" stroke-linecap="round"/>
 <line x1="62" y1="206" x2="62" y2="240" stroke="#e2b23a" stroke-width="5"/>
 <line x1="196" y1="206" x2="196" y2="240" stroke="#e2b23a" stroke-width="5"/>
 <path d="M22 150 Q10 104 40 96 L66 96 Q82 160 140 168 L222 168 Q242 168 248 148 L252 136 Q262 132 262 148
          Q256 200 214 210 L60 210 Q24 206 22 150 Z" fill="#c8202e" stroke="#7d0f19" stroke-width="3"/>
 <path d="M40 104 Q78 172 140 176 L222 176" fill="none" stroke="#f2c14e" stroke-width="3" opacity=".9"/>
 <path d="M40 196 Q120 204 214 198" fill="none" stroke="#a3121f" stroke-width="3" opacity=".6"/>
 <circle cx="150" cy="190" r="7" fill="#f2c14e" stroke="#9c7420" stroke-width="1.5"/>
</g>"""


def rig() -> str:
    """The whole sleigh team, viewBox 0 0 600 300."""
    harness = ('<g id="harness-deer"><path d="M250 150 Q300 168 352 186" fill="none" stroke="#6b3a1a" stroke-width="3"/>'
               '<path d="M250 156 Q350 196 488 186" fill="none" stroke="#6b3a1a" stroke-width="3"/></g>'
               '<g id="harness-dk" opacity="0"><path d="M252 152 Q300 166 350 196" fill="none" stroke="#6b3a1a" stroke-width="3.5"/>'
               '<path d="M252 160 Q296 182 342 206" fill="none" stroke="#6b3a1a" stroke-width="3.5"/></g>')
    team = (f'<g id="team">'
            f'<g id="t-wheelB" transform="translate(286 98)">{deer(2, dark=True)}</g>'
            f'<g id="t-leadB" transform="translate(424 98)">{deer(4, dark=True)}</g>'
            f'<g id="t-wheel" transform="translate(272 110)">{deer(1)}</g>'
            f'<g id="t-lead" transform="translate(410 110)">{deer(3)}</g></g>')
    return (f'<svg id="rig-svg" viewBox="0 0 600 300" width="600" height="300" overflow="visible">'
            f'{SLEIGH_BACK}{PICKY}{SLEIGH_FRONT}{harness}{team}'
            f'<g id="dk-wrap" transform="translate(262 15) scale(1.25)" opacity="0">{DONKEY}</g>'
            '<g id="dust" opacity="0">' + ''.join(f'<circle class="puff" cx="{x}" cy="{y}" r="{r}" fill="#d8cfc0"/>'
            for x, y, r in ((300, 236, 22), (350, 228, 28), (410, 238, 24), (470, 230, 30), (530, 238, 22), (250, 240, 18))) + '</g></svg>')


# --- backdrops ---------------------------------------------------------------------------------------------------

def _stars(rng: random.Random, n: int, ymax: int, cls: str = "star") -> str:
    out = []
    for _ in range(n):
        x, y, r = rng.uniform(0, W), rng.uniform(0, ymax), rng.choice((0.8, 1.0, 1.3, 1.6, 2.1))
        out.append(f'<circle class="{cls}" cx="{x:.0f}" cy="{y:.0f}" r="{r}" fill="#fff" opacity="{rng.uniform(.45, 1):.2f}"/>')
    return "".join(out)


def _windows(rng: random.Random, x0, x1, y0, y1, w=10, h=14, gap=10, p=0.55, color="#ffd27a") -> str:
    out = []
    y = y0
    while y + h <= y1:
        x = x0
        while x + w <= x1:
            if rng.random() < p:
                out.append(f'<rect x="{x}" y="{y}" width="{w}" height="{h}" fill="{color}" opacity="{rng.uniform(.55, 1):.2f}"/>')
            x += w + gap
        y += h + gap
    return "".join(out)


def grad(id_: str, stops: list[tuple[float, str]], vertical: bool = True) -> str:
    s = "".join(f'<stop offset="{o}" stop-color="{c}"/>' for o, c in stops)
    xy = 'x1="0" y1="0" x2="0" y2="1"' if vertical else 'x1="0" y1="0" x2="1" y2="0"'
    return f'<linearGradient id="{id_}" {xy}>{s}</linearGradient>'


def svg(body: str, defs: str = "", id_: str = "") -> str:
    return (f'<svg {f"id={chr(34)}{id_}{chr(34)} " if id_ else ""}viewBox="0 0 {W} {H}" width="{W}" height="{H}" '
            f'preserveAspectRatio="xMidYMid slice"><defs>{defs}</defs>{body}</svg>')


def north_pole() -> str:
    rng = random.Random(1)
    defs = (grad("np-sky", [(0, "#060b24"), (.55, "#15265a"), (1, "#3b4f93")]) +
            '<radialGradient id="np-moon"><stop offset=".55" stop-color="#fff6d6"/><stop offset=".72" stop-color="#fff0c0" stop-opacity=".35"/>'
            '<stop offset="1" stop-color="#fff0c0" stop-opacity="0"/></radialGradient>' +
            grad("np-aur", [(0, "#4dffb0"), (1, "#4dffb0")]) +
            '<linearGradient id="np-aurf" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#5dffc0" stop-opacity="0"/>'
            '<stop offset=".5" stop-color="#5dffc0" stop-opacity=".35"/><stop offset="1" stop-color="#8a7dff" stop-opacity="0"/></linearGradient>')
    body = (f'<rect width="{W}" height="{H}" fill="url(#np-sky)"/>' + _stars(rng, 90, 760) +
            '<g id="np-aurora" opacity=".85"><path d="M-40 420 Q120 300 260 380 T560 330 T780 360 L780 560 Q560 520 420 580 T120 560 T-40 600 Z" fill="url(#np-aurf)"/>'
            '<path d="M-40 300 Q160 210 300 280 T620 230 T780 250 L780 380 Q600 360 460 410 T160 400 T-40 440 Z" fill="url(#np-aurf)" opacity=".6"/></g>'
            '<circle cx="530" cy="560" r="230" fill="url(#np-moon)"/>'
            '<circle cx="530" cy="560" r="128" fill="#fff3cc"/><circle cx="490" cy="520" r="20" fill="#efe0ae"/>'
            '<circle cx="572" cy="600" r="28" fill="#efe0ae"/><circle cx="548" cy="508" r="11" fill="#efe0ae"/>'
            # snowy hills
            '<path d="M-20 930 Q160 860 360 900 T760 880 L760 1300 L-20 1300 Z" fill="#c9d6ef"/>'
            # workshop
            '<g><rect x="40" y="800" width="170" height="110" fill="#6b3524"/><path d="M26 806 L125 730 L224 806 Z" fill="#a8262e"/>'
            '<path d="M26 806 L125 730 L224 806" fill="none" stroke="#fbfbf6" stroke-width="10" stroke-linejoin="round"/>'
            '<rect x="64" y="832" width="34" height="30" fill="#ffcf6b"/><rect x="152" y="832" width="34" height="30" fill="#ffcf6b"/>'
            '<rect x="110" y="852" width="30" height="58" fill="#3b1c12"/><rect x="176" y="740" width="22" height="46" fill="#5a2c1e"/></g>'
            # candy-striped pole sign
            '<g><rect x="262" y="760" width="14" height="160" fill="#fbfbf6"/>'
            + "".join(f'<rect x="262" y="{760 + i * 22}" width="14" height="10" fill="#d1232f"/>' for i in range(8)) +
            '<circle cx="269" cy="752" r="12" fill="#f2c14e"/>'
            '<rect x="214" y="790" width="110" height="34" rx="6" fill="#fbfbf6" stroke="#7d0f19" stroke-width="3"/>'
            '<text x="269" y="815" text-anchor="middle" font-family="Picky Oswald" font-weight="700" font-size="19" fill="#7d0f19">NORTH POLE</text></g>'
            '<path d="M-20 1000 Q200 940 420 990 T760 960 L760 1300 L-20 1300 Z" fill="#eef3fb"/>'
            '<path d="M-20 1110 Q260 1060 520 1100 T760 1090 L760 1300 L-20 1300 Z" fill="#dfe8f6"/>')
    return svg(body, defs)


def paris() -> str:
    rng = random.Random(2)
    defs = grad("pa-sky", [(0, "#1b1036"), (.45, "#5a2a66"), (.8, "#c4577a"), (1, "#f39a62")])
    lat = "".join(f'<line x1="{250 - 4 * i - 60 + i * 0}" y1="{380 + i * 46}" x2="{250 + 60 + 4 * i}" y2="{380 + i * 46}" stroke="#2a173d" stroke-width="2"/>'
                  for i in range(0))
    tower = (
        '<g id="eiffel" fill="#1d0f2e">'
        '<path d="M222 1030 Q240 860 300 700 L310 700 Q290 860 272 1030 Z"/>'
        '<path d="M418 1030 Q400 860 340 700 L330 700 Q350 860 368 1030 Z"/>'
        '<path d="M262 1030 Q320 900 378 1030 L360 1030 Q320 940 280 1030 Z"/>'
        '<rect x="246" y="842" width="148" height="18" rx="3"/>'
        '<path d="M300 700 L340 700 L332 560 L308 560 Z"/>'
        '<rect x="290" y="690" width="60" height="14" rx="2"/>'
        '<rect x="300" y="550" width="40" height="12" rx="2"/>'
        '<path d="M308 560 L332 560 L324 360 L316 360 Z"/>'
        '<rect x="312" y="340" width="16" height="24"/><rect x="318" y="300" width="4" height="42"/>'
        '</g>'
        '<g id="eiffel-lights">' + "".join(
            f'<circle cx="{x}" cy="{y}" r="2.2" fill="#ffe08a" opacity="{o}"/>'
            for x, y, o in [(rng.uniform(236, 404) if yy > 860 else rng.uniform(300, 340) if yy > 700 else rng.uniform(310, 330), yy,
                             round(rng.uniform(.5, 1), 2))
                            for yy in [rng.uniform(380, 1020) for _ in range(70)]]) + '</g>'
        '<circle id="eiffel-beacon" cx="320" cy="298" r="7" fill="#fff4b0"/>')
    roofs = ('<path d="M-10 1000 L40 1000 L40 960 L70 940 L100 960 L100 990 L150 990 L150 950 L190 950 L190 1000 '
             'L420 1000 L420 970 L470 940 L520 970 L520 990 L580 990 L580 950 L620 930 L660 950 L660 985 L730 985 '
             'L730 1300 L-10 1300 Z" fill="#14091f"/>' + _windows(rng, 10, 700, 1010, 1260, 9, 13, 14, .35, "#ffcf7a"))
    body = (f'<rect width="{W}" height="{H}" fill="url(#pa-sky)"/>' + _stars(rng, 50, 520) +
            '<circle cx="600" cy="260" r="46" fill="#fff1cf" opacity=".95"/>' + tower + roofs)
    return svg(body, defs + lat)


def london() -> str:
    rng = random.Random(3)
    defs = (grad("lo-sky", [(0, "#070f1f"), (.6, "#1c3554"), (1, "#3d5f86")]) +
            grad("lo-fog", [(0, "#9fb4cc"), (1, "#9fb4cc")]))
    tower = ('<g id="bigben" fill="#0f1a2a">'
             '<rect x="470" y="420" width="120" height="640"/>'
             '<rect x="458" y="400" width="144" height="40"/>'
             '<rect x="464" y="260" width="132" height="144"/>'
             '<path d="M464 262 L530 150 L596 262 Z"/><rect x="526" y="90" width="8" height="64"/>'
             '</g>'
             '<circle cx="530" cy="332" r="54" fill="#ffe9a8" stroke="#0f1a2a" stroke-width="6"/>'
             + "".join(f'<line x1="{530 + 44 * __import__("math").cos(a * 0.5236):.1f}" y1="{332 + 44 * __import__("math").sin(a * 0.5236):.1f}" '
                       f'x2="{530 + 50 * __import__("math").cos(a * 0.5236):.1f}" y2="{332 + 50 * __import__("math").sin(a * 0.5236):.1f}" '
                       f'stroke="#3a2a10" stroke-width="3"/>' for a in range(12)) +
             '<g id="bb-hour"><line x1="530" y1="332" x2="530" y2="300" stroke="#2a1f0c" stroke-width="6" stroke-linecap="round"/></g>'
             '<g id="bb-min"><line x1="530" y1="332" x2="530" y2="288" stroke="#2a1f0c" stroke-width="4" stroke-linecap="round"/></g>'
             + _windows(rng, 486, 576, 460, 1040, 8, 22, 14, .6, "#f6d27a"))
    parl = ('<path d="M-10 980 L60 980 L60 930 L80 900 L100 930 L100 960 L170 960 L170 920 L190 890 L210 920 L210 960 '
            'L300 960 L300 935 L320 905 L340 935 L340 965 L470 965 L470 1060 L-10 1060 Z" fill="#0c1522"/>' +
            _windows(rng, 10, 460, 975, 1050, 8, 14, 12, .5, "#f6d27a"))
    water = ('<rect x="-10" y="1060" width="740" height="230" fill="#0b1830"/>' + "".join(
        f'<rect class="ripple" x="{rng.uniform(0, 700):.0f}" y="{rng.uniform(1070, 1270):.0f}" width="{rng.uniform(20, 60):.0f}" height="2" fill="#f6d27a" opacity="{rng.uniform(.2, .6):.2f}"/>'
        for _ in range(26)))
    fog = ('<g id="lo-fog" opacity=".22"><ellipse cx="200" cy="880" rx="420" ry="60" fill="#9fb4cc"/>'
           '<ellipse cx="560" cy="980" rx="380" ry="50" fill="#9fb4cc"/></g>')
    body = (f'<rect width="{W}" height="{H}" fill="url(#lo-sky)"/>' + _stars(rng, 40, 600) + tower + parl + water + fog)
    return svg(body, defs)


def cairo() -> str:
    rng = random.Random(4)
    defs = (grad("ca-sky", [(0, "#0b2242"), (.55, "#24507a"), (.85, "#e58b52"), (1, "#f6c27a")]) +
            grad("ca-sand", [(0, "#e2ad66"), (1, "#b97c3c")]))
    pyr = ('<g id="pyramids">'
           '<path d="M120 1010 L330 700 L540 1010 Z" fill="#d79a52"/><path d="M330 700 L540 1010 L400 1010 Z" fill="#a8703a"/>'
           '<path d="M430 1010 L560 820 L690 1010 Z" fill="#cf9150"/><path d="M560 820 L690 1010 L606 1010 Z" fill="#9c6634"/>'
           '<path d="M-20 1010 L70 880 L160 1010 Z" fill="#c98a4a"/><path d="M70 880 L160 1010 L104 1010 Z" fill="#956031"/>'
           '</g>')
    palms = "".join(
        f'<g transform="translate({x} {y}) scale({s})" fill="#14202a"><path d="M0 0 Q6 -60 2 -120 L8 -120 Q12 -60 8 0 Z"/>'
        '<path d="M5 -120 Q-30 -130 -52 -104 Q-26 -122 5 -114 Z"/><path d="M5 -120 Q40 -134 62 -106 Q34 -124 5 -114 Z"/>'
        '<path d="M5 -122 Q-14 -156 -40 -160 Q-12 -148 3 -118 Z"/><path d="M5 -122 Q26 -158 52 -158 Q24 -146 7 -118 Z"/></g>'
        for x, y, s in ((60, 1060, 1.0), (640, 1080, 1.2), (590, 1070, .8)))
    dunes = ('<path d="M-20 1000 Q180 960 380 1010 T760 990 L760 1300 L-20 1300 Z" fill="url(#ca-sand)"/>'
             '<path d="M-20 1120 Q260 1070 480 1130 T760 1110 L760 1300 L-20 1300 Z" fill="#c48a45"/>')
    body = (f'<rect width="{W}" height="{H}" fill="url(#ca-sky)"/>' + _stars(rng, 60, 560) +
            '<path d="M610 220 a54 54 0 1 0 30 98 a44 44 0 1 1 -30 -98 Z" fill="#fff1c8"/>' + pyr + dunes + palms)
    return svg(body, defs)


def _house(x, y, w, h, wall, roof, rng, lit=True) -> str:
    out = [f'<rect x="{x}" y="{y}" width="{w}" height="{h}" fill="{wall}"/>',
           f'<path d="M{x - 5} {y + 2} L{x + w / 2} {y - h * .32} L{x + w + 5} {y + 2} Z" fill="{roof}"/>']
    if lit:
        for i in range(max(1, int(w // 22))):
            if rng.random() < .75:
                out.append(f'<rect x="{x + 6 + i * 22}" y="{y + h * .3:.0f}" width="9" height="12" fill="#ffd27a"/>')
    return "".join(out)


def italy() -> str:
    rng = random.Random(5)
    defs = (grad("it-sky", [(0, "#120d30"), (.45, "#3e2560"), (.75, "#a04f6a"), (1, "#f2a65a")]) +
            grad("it-far", [(0, "#3b3d70"), (1, "#2a2c55")]) + grad("it-mid", [(0, "#2f5a4a"), (1, "#1f3d33")]) +
            grad("it-near", [(0, "#2d5a36"), (1, "#173322")]))
    village = ('<g id="it-village">' + "".join(_house(x, y, w, h, c, "#b4512e", rng) for x, y, w, h, c in [
        (500, 438, 46, 40, "#e8c98e"), (540, 430, 40, 48, "#d9a86a"), (578, 446, 50, 34, "#efd5a5"),
        (618, 436, 44, 46, "#d6965c"), (470, 470, 40, 34, "#e2b97c"), (650, 462, 60, 40, "#e8c98e")]) +
        '<rect x="596" y="340" width="26" height="110" fill="#d9b27a"/><path d="M592 342 L609 306 L626 342 Z" fill="#b4512e"/>'
        '<rect x="603" y="356" width="12" height="16" rx="6" fill="#3a2a1a"/><circle cx="609" cy="368" r="4" fill="#f2c14e"/></g>')
    hills = ('<path d="M-20 820 Q140 720 300 790 T620 740 T760 760 L760 1300 L-20 1300 Z" fill="url(#it-far)"/>'
             '<path d="M-20 900 Q120 850 260 880 Q380 900 440 760 Q520 470 600 470 Q680 470 760 520 L760 1300 L-20 1300 Z" fill="url(#it-mid)"/>'
             '<path d="M-20 1010 Q200 950 380 1000 T760 980 L760 1300 L-20 1300 Z" fill="url(#it-near)"/>')
    road = '<path d="M60 1300 Q160 1150 330 1060 Q460 990 470 900 Q480 800 560 640 Q590 560 600 500" fill="none" stroke="#c9a46a" stroke-width="10" stroke-linecap="round" opacity=".7"/>'
    cypress = "".join(f'<ellipse cx="{x}" cy="{y}" rx="{9 * s:.1f}" ry="{42 * s:.1f}" fill="#10261a"/>'
                      for x, y, s in ((40, 960, 1.2), (78, 970, 1.0), (410, 840, .9), (436, 850, .75), (690, 940, 1.3),
                                      (660, 950, 1.0), (520, 660, .7), (548, 640, .6), (240, 1050, 1.3)))
    sign = ('<g id="it-sign"><rect x="560" y="1010" width="8" height="110" fill="#8a8a8a"/>'
            '<rect x="500" y="950" width="128" height="64" rx="6" fill="#f7f4ec" stroke="#222" stroke-width="3"/>'
            '<rect x="500" y="950" width="43" height="12" fill="#1f9a4c"/><rect x="543" y="950" width="42" height="12" fill="#f7f4ec"/>'
            '<rect x="585" y="950" width="43" height="12" fill="#d1232f"/>'
            '<text x="564" y="1002" text-anchor="middle" font-family="Picky Oswald" font-weight="700" font-size="32" fill="#1b1b1b">ITALIA</text></g>')
    arrow = ('<g id="it-arrow" opacity="0"><rect x="380" y="330" width="150" height="44" rx="10" fill="#f6b21a"/>'
             '<text x="455" y="362" text-anchor="middle" font-family="Picky Oswald" font-weight="700" font-size="26" fill="#1a1000">NONNA\'S</text>'
             '<path d="M530 352 L566 380 L544 384 Z" fill="#f6b21a"/></g>')
    body = (f'<rect width="{W}" height="{H}" fill="url(#it-sky)"/>' + _stars(rng, 50, 520) +
            '<path d="M120 200 a46 46 0 1 0 26 84 a38 38 0 1 1 -26 -84 Z" fill="#fff1c8"/>' + hills + village + road + cypress + sign + arrow)
    return svg(body, defs)


SLOPE_A, SLOPE_B = (0, 1170), (720, 630)   # the hill surface line (slope -0.75: 36.87 degrees)


def slope(sid: str, first_down: bool = False) -> str:
    rng = random.Random(6)
    defs = (grad(f"{sid}-sky", [(0, "#120d30"), (.5, "#3e2560"), (.8, "#a04f6a"), (1, "#f2a65a")]) +
            grad(f"{sid}-hill", [(0, "#3b7a44"), (1, "#1c3d24")]))
    (ax, ay), (bx, by) = SLOPE_A, SLOPE_B
    hill = f'<path d="M-200 {ay + 150} L{ax} {ay} L{bx} {by} L{bx + 200} {by - 150} L{bx + 200} 1500 L-200 1500 Z" fill="url(#{sid}-hill)"/>'
    edge = f'<path d="M-200 {ay + 150} L{ax} {ay} L{bx} {by} L{bx + 200} {by - 150}" fill="none" stroke="#4f9a58" stroke-width="8"/>'
    tufts = "".join(
        f'<path d="M{x:.0f} {ay - .75 * (x - ax) + d:.0f} l4 -10 l3 10 l4 -8 l3 8" fill="none" stroke="#5fb06a" stroke-width="2.5" '
        f'stroke-linecap="round"/>' for x, d in [(rng.uniform(0, 700), rng.uniform(14, 120)) for _ in range(40)])
    rocks = "".join(f'<ellipse cx="{x:.0f}" cy="{ay - .75 * (x - ax) + d:.0f}" rx="{rng.uniform(5, 12):.0f}" ry="{rng.uniform(3, 6):.0f}" fill="#6e7a6a"/>'
                    for x, d in [(rng.uniform(0, 700), rng.uniform(30, 260)) for _ in range(16)])
    far = ('<path d="M-20 760 Q160 660 340 720 T760 690 L760 1300 L-20 1300 Z" fill="#2c2e5a"/>'
           + "".join(f'<ellipse cx="{x}" cy="{y}" rx="7" ry="30" fill="#18203a"/>' for x, y in ((80, 720), (104, 728), (300, 700), (322, 712))))
    village = ('<g>' + "".join(_house(x, y, w, h, c, "#b4512e", rng) for x, y, w, h, c in [
        (610, 560, 46, 50, "#e8c98e"), (650, 548, 44, 60, "#d9a86a"), (690, 566, 50, 46, "#efd5a5")]) +
        '<rect x="640" y="440" width="26" height="110" fill="#d9b27a"/><path d="M636 442 L653 404 L670 442 Z" fill="#b4512e"/>'
        '<circle cx="653" cy="468" r="5" fill="#f2c14e"/></g>')
    cypress = "".join(f'<ellipse cx="{x}" cy="{ay - .75 * (x - ax) - 34 * s:.0f}" rx="{9 * s:.1f}" ry="{40 * s:.1f}" fill="#10261a"/>'
                      for x, s in ((40, 1.1), (190, .9), (470, .8), (560, .8)))
    fd = ""
    if first_down:  # the TV first-down line, painted across the hill, + the down marker
        fx = 540
        fy = ay - .75 * (fx - ax)
        fd = (f'<g id="{sid}-fd" opacity="0"><line x1="{fx}" y1="{fy}" x2="{fx + 160}" y2="{fy + 213}" stroke="#ffe23d" '
              f'stroke-width="9" opacity=".9"/>'
              f'<g transform="translate({fx - 8} {fy - 112})"><rect x="0" y="0" width="6" height="110" fill="#222"/>'
              f'<rect x="-20" y="-4" width="46" height="40" rx="4" fill="#ff7a1a"/>'
              f'<text x="3" y="28" text-anchor="middle" font-family="Picky Oswald" font-weight="700" font-size="32" fill="#111">4</text></g></g>')
    body = (f'<rect width="{W}" height="{H}" fill="url(#{sid}-sky)"/>' + _stars(rng, 50, 520) + far + village + hill + edge +
            tufts + rocks + cypress + fd)
    return svg(body, defs)


def base() -> str:
    """Bottom of the hill: flat road, the hill rising behind, the bench of benched reindeer."""
    rng = random.Random(7)
    defs = (grad("ba-sky", [(0, "#120d30"), (.5, "#3e2560"), (.8, "#a04f6a"), (1, "#f2a65a")]) +
            grad("ba-hill", [(0, "#346b3e"), (1, "#1c3d24")]) + grad("ba-gr", [(0, "#4a7a3c"), (1, "#2c4f25")]))
    hill = ('<path d="M-20 900 Q200 880 330 800 Q470 620 560 520 Q640 450 760 430 L760 1300 L-20 1300 Z" fill="url(#ba-hill)"/>'
            '<g>' + "".join(_house(x, y, w, h, c, "#b4512e", rng) for x, y, w, h, c in [
                (590, 420, 40, 42, "#e8c98e"), (630, 410, 40, 50, "#d9a86a"), (670, 424, 46, 40, "#efd5a5")]) + '</g>')
    ground = '<path d="M-20 1000 L760 1000 L760 1300 L-20 1300 Z" fill="url(#ba-gr)"/><rect x="-20" y="1000" width="760" height="40" fill="#b99a64" opacity=".85"/>'

    def sitter(x: int, tilt: float, dark: bool) -> str:
        c = "#7c4c28" if dark else "#9a6236"
        return (f'<g class="benched-bob"><g class="benched" transform="translate({x} 712) rotate({tilt} 30 60)">'
                f'<ellipse cx="30" cy="66" rx="22" ry="28" fill="{c}"/><ellipse cx="30" cy="72" rx="12" ry="16" fill="#c89566"/>'
                f'<path d="M26 18 C22 6 16 0 10 -8 M20 7 L9 5" fill="none" stroke="#6b4a2a" stroke-width="3.2" stroke-linecap="round"/>'
                f'<path d="M34 17 C35 5 39 -2 45 -10 M36 6 L45 3" fill="none" stroke="#5a3d22" stroke-width="3.2" stroke-linecap="round"/>'
                f'<ellipse cx="30" cy="32" rx="15" ry="13" fill="{c}"/><ellipse cx="34" cy="40" rx="8" ry="6" fill="#c89566"/>'
                f'<circle cx="37" cy="40" r="2.6" fill="#2a1a10"/>'
                f'<path d="M22 28 q3 -2 6 0 M33 28 q3 -2 6 0" stroke="#111" stroke-width="1.8" fill="none" stroke-linecap="round"/>'
                f'<rect x="19" y="12" width="22" height="9" rx="3" fill="#7fc8f0" stroke="#3d8fc0" stroke-width="1.2"/></g></g>')
    bench = ('<g id="bench"><rect x="380" y="760" width="300" height="14" rx="4" fill="#7a4a24"/>'
             '<rect x="396" y="774" width="10" height="46" fill="#5a361a"/><rect x="654" y="774" width="10" height="46" fill="#5a361a"/>'
             + sitter(392, -6, False) + sitter(458, 4, True) + sitter(524, -3, False) + sitter(590, 7, True) +
             '<g id="bench-sign"><rect x="452" y="636" width="156" height="50" rx="8" fill="#f7f4ec" stroke="#222" stroke-width="3"/>'
             '<text x="530" y="673" text-anchor="middle" font-family="Picky Oswald" font-weight="700" font-size="34" fill="#c8202e">BENCHED</text>'
             '<rect x="526" y="686" width="8" height="30" fill="#555"/></g></g>')
    body = (f'<rect width="{W}" height="{H}" fill="url(#ba-sky)"/>' + _stars(rng, 40, 420) + hill + ground + bench)
    return svg(body, defs)


def piazza() -> str:
    rng = random.Random(8)
    defs = (grad("pz-sky", [(0, "#070b22"), (.7, "#1b2550"), (1, "#3a3a6e")]) + grad("pz-ground", [(0, "#6b5a4a"), (1, "#3e3228")]))
    church = ('<g><rect x="250" y="420" width="220" height="420" fill="#e0c79a"/><path d="M240 424 L360 330 L480 424 Z" fill="#d1b582"/>'
              '<circle cx="360" cy="462" r="26" fill="#ffd27a" stroke="#b08c58" stroke-width="5"/>'
              '<path d="M320 840 L320 700 Q360 650 400 700 L400 840 Z" fill="#5a3a22"/></g>')
    left = ('<g><rect x="-10" y="380" width="200" height="560" fill="#d79a5c"/><rect x="-10" y="370" width="210" height="18" fill="#b4512e"/>'
            + "".join(f'<g><rect x="{x}" y="{y}" width="40" height="56" fill="#ffd27a"/><rect x="{x - 14}" y="{y}" width="12" height="56" fill="#2f6b45"/>'
                      f'<rect x="{x + 42}" y="{y}" width="12" height="56" fill="#2f6b45"/></g>'
                      for x, y in ((30, 440), (120, 440), (30, 560), (120, 690))) +
            '<g id="nonna"><rect x="112" y="552" width="56" height="70" fill="#ffcf6b"/>'
            '<circle cx="140" cy="584" r="13" fill="#3a2a2a"/><circle cx="140" cy="568" r="8" fill="#9a9a9a"/>'
            '<path d="M124 622 Q140 596 156 622 Z" fill="#3a2a2a"/>'
            '<g id="nonna-arm"><path d="M154 604 Q168 590 170 574" stroke="#3a2a2a" stroke-width="6" fill="none" stroke-linecap="round"/></g></g>'
            '</g>')
    right = ('<g><rect x="530" y="400" width="200" height="540" fill="#e8c98e"/><rect x="520" y="390" width="210" height="18" fill="#b4512e"/>'
             + "".join(f'<g><rect x="{x}" y="{y}" width="40" height="56" fill="#ffd27a"/><rect x="{x - 14}" y="{y}" width="12" height="56" fill="#8a2f2a"/>'
                       f'<rect x="{x + 42}" y="{y}" width="12" height="56" fill="#8a2f2a"/></g>'
                       for x, y in ((570, 460), (660, 460), (570, 580), (660, 580))) + '</g>')
    tree = ('<g id="tree"><rect x="350" y="800" width="20" height="50" fill="#5a3a1a"/>'
            '<path d="M360 560 L440 700 L410 700 L470 810 L250 810 L310 700 L280 700 Z" fill="#1f6b3a"/>'
            + "".join(f'<circle class="orn" cx="{x}" cy="{y}" r="6" fill="{c}"/>' for x, y, c in
                      ((330, 690, "#d1232f"), (392, 680, "#f2c14e"), (360, 640, "#3a6fd1"), (300, 780, "#f2c14e"),
                       (360, 760, "#d1232f"), (420, 784, "#3a6fd1"), (338, 730, "#f7f4ec"), (396, 740, "#f2c14e"))) +
            '<path id="tree-star" d="M360 530 l8 16 18 2 -13 12 4 18 -17 -9 -17 9 4 -18 -13 -12 18 -2 Z" fill="#ffd84a"/></g>')
    bulbs = []
    for k, (x0, y0, x1, y1) in enumerate(((0, 400, 360, 470), (360, 470, 720, 410), (0, 300, 720, 330))):
        for i in range(13):
            t = i / 12
            x = x0 + (x1 - x0) * t
            y = y0 + (y1 - y0) * t + 30 * 4 * t * (1 - t)
            c = ("#ff5a5a", "#ffd84a", "#5ad1ff", "#7dff8a")[(i + k) % 4]
            bulbs.append(f'<circle class="bulb b{(i + k) % 2}" cx="{x:.0f}" cy="{y:.0f}" r="6" fill="{c}"/>')
    wire = ('<path d="M0 400 Q180 495 360 470 M360 470 Q540 470 720 410 M0 300 Q360 390 720 330" fill="none" stroke="#222" stroke-width="2"/>')
    ground = '<path d="M-20 940 L760 940 L760 1300 L-20 1300 Z" fill="url(#pz-ground)"/>' + "".join(
        f'<ellipse cx="{rng.uniform(0, 720):.0f}" cy="{rng.uniform(960, 1270):.0f}" rx="{rng.uniform(14, 26):.0f}" ry="5" fill="#2e251d" opacity=".5"/>'
        for _ in range(40))
    fw = "".join(
        f'<g class="fw" id="fw{i}" transform="translate({x} {y})" opacity="0">' + "".join(
            f'<line x1="0" y1="0" x2="{60 * __import__("math").cos(a / 14 * 6.283):.1f}" y2="{60 * __import__("math").sin(a / 14 * 6.283):.1f}" '
            f'stroke="{c}" stroke-width="4" stroke-linecap="round"/>' for a in range(14)) + '</g>'
        for i, (x, y, c) in enumerate(((150, 180, "#ffd84a"), (560, 140, "#ff5a8a"), (380, 250, "#5ad1ff"), (620, 300, "#7dff8a"),
                                       (110, 300, "#ff9a3a"))))
    body = (f'<rect width="{W}" height="{H}" fill="url(#pz-sky)"/>' + _stars(rng, 70, 420) + fw + church + left + right + tree +
            wire + "".join(bulbs) + ground)
    return svg(body, defs)


def snow(n: int = 70, seed: int = 9) -> tuple[str, list[dict]]:
    rng = random.Random(seed)
    flakes, spec = [], []
    for i in range(n):
        r = rng.choice((1.6, 2.2, 2.8, 3.4, 4.2))
        x = rng.uniform(0, W)
        flakes.append(f'<circle id="sn{i}" cx="{x:.0f}" cy="0" r="{r}" fill="#fff" opacity="{rng.uniform(.5, .95):.2f}"/>')
        spec.append({"id": f"sn{i}", "off": rng.uniform(0, 1340), "speed": rng.uniform(70, 160) * (r / 3),
                     "sway": rng.uniform(8, 26), "sp": rng.uniform(1.6, 3.2)})
    return f'<svg id="snow-svg" viewBox="0 0 {W} {H}" width="{W}" height="{H}">{"".join(flakes)}</svg>', spec
