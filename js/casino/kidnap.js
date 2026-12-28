// js/casino/kidnap.js: the way out of Evil Picky's lock (Charlie, 2026-12-28; docs/casino.md "Locked in Evil Picky's").
// Evil Picky offers a deal: kidnap Mrs. Picky, and Picky lifts the sanctions to get her back. It always works. The server ends
// the lock (casino_evil_kidnap) before the scene plays, so a closed page or a second tap changes nothing. No chips, ever.
// She's a football like him, nobody lays a hand on her, and she's having the best night in years. No weapons, no em dashes.
import { cinematic } from './vegas.js';

const INK = '#0b0705';
const LEATHER = '#8B4A1C', EDGE = '#2a1708', GLOVE = '#f5efe4';
const limb = (d, w = 9) => `<g fill="none" stroke-linecap="round" stroke-linejoin="round"><path d="${d}" stroke="${EDGE}" stroke-width="${w}"/><path d="${d}" stroke="${LEATHER}" stroke-width="${w - 4}"/></g>`;
const glove = (x, y, r = 7) => `<circle cx="${x}" cy="${y}" r="${r}" fill="${GLOVE}" stroke="${INK}" stroke-width="2.400"/>`;
const body = `<ellipse cx="60" cy="40" rx="52" ry="28" fill="${LEATHER}" stroke="#4a2810" stroke-width="2.500"/><ellipse cx="42" cy="28" rx="18" ry="6" fill="#a7622a" opacity=".55"/>
  <path d="M10 40Q18 28 18 40Q18 52 10 40M110 40Q102 28 102 40Q102 52 110 40" fill="${GLOVE}" opacity=".9"/>`;

// Picky as he always looks (shell.js), on the big screen, losing it.
const PICKY = `${body}<rect x="56" y="35" width="8" height="11" rx="1.500" fill="${GLOVE}"/><path d="M52 38.500h16M52 42.500h16" stroke="${GLOVE}" stroke-width="1.800" stroke-linecap="round"/>
  <circle cx="46" cy="27" r="8" fill="#fff"/><circle cx="75" cy="27" r="8" fill="#fff"/><circle cx="46" cy="28" r="2.200" fill="#111"/><circle cx="75" cy="28" r="2.200" fill="#111"/>
  <path d="M34 17Q42 8 54 12M87 17Q79 8 67 12" fill="none" stroke="${EDGE}" stroke-width="3.400" stroke-linecap="round"/>
  <ellipse cx="61" cy="56" rx="10" ry="7" fill="#3b0d0d" stroke="${EDGE}" stroke-width="1.800"/><path d="M54 60q7-5 14 0-6 4-14 0z" fill="#c0463a"/>
  <path d="M17 18q-5 7 0 10 5-3 0-10zM104 14q-5 7 0 10 5-3 0-10z" fill="#bfe3f5" stroke="${INK}" stroke-width="1.200"/>`;

// Mrs. Picky: the same football, better dressed. Curls, sun hat, lashes, lipstick, pearls.
const MRS = `<g fill="#c0562a" stroke="${INK}" stroke-width="2.400"><circle cx="24" cy="22" r="9"/><circle cx="17" cy="35" r="8"/><circle cx="97" cy="22" r="9"/><circle cx="104" cy="35" r="8"/></g>${body}
  <circle cx="46" cy="33" r="7.500" fill="#fff"/><circle cx="74" cy="33" r="7.500" fill="#fff"/><circle cx="48" cy="34" r="3" fill="#111"/><circle cx="76" cy="34" r="3" fill="#111"/>
  <path d="M37.500 32.500Q46 23 54.500 32.500zM65.500 32.500Q74 23 82.500 32.500z" fill="#5f8f86" stroke="${EDGE}" stroke-width="1.800" stroke-linejoin="round"/>
  <path d="M38 31l-5-4M41 27.500l-3.500-5M79 27.500l3.500-5M82 31l5-4" stroke="${EDGE}" stroke-width="2" stroke-linecap="round"/>
  <ellipse cx="35" cy="45" rx="6" ry="3.500" fill="#d8735a" opacity=".6"/><ellipse cx="85" cy="45" rx="6" ry="3.500" fill="#d8735a" opacity=".6"/>
  <path d="M48 49q6-4.500 12-1.500 6-3 12 1.500-12 13-24 0z" fill="#c22f3c" stroke="${EDGE}" stroke-width="1.600" stroke-linejoin="round"/><path d="M50 49.600q10 3 20 0" fill="none" stroke="${EDGE}" stroke-width="1.400"/>
  <g fill="#fffdf5" stroke="${INK}" stroke-width="1.300">${[[27, 62], [35, 66.500], [44, 69.500], [53, 71], [62, 71.200], [71, 70.200], [80, 67.500], [88, 63.500]].map(([x, y]) => `<circle cx="${x}" cy="${y}" r="4.200"/>`).join('')}</g>
  <path d="M34 15Q36-9 60-10 84-9 86 15z" fill="#efe0b4" stroke="${INK}" stroke-width="2.400" stroke-linejoin="round"/><path d="M34.500 9Q60 1 85.500 9L86 16Q60 8 34 16z" fill="#c22f3c"/>
  <ellipse cx="60" cy="16" rx="50" ry="7.500" fill="#f5e8c4" stroke="${INK}" stroke-width="2.400"/>`;

/** The hideout: a hostage with her feet up, and Picky on the big screen giving in. */
const HIDEOUT = `<div class="ckn-room"><svg viewBox="0 0 390 700" role="img" aria-label="Mrs. Picky on a lounge chair with a drink, under a sign that says hostage. Picky is on the screen, panicking and waving a white flag.">
  <rect x="-1500" y="-900" width="3400" height="1390" fill="#33201f"/><path d="M-1500 392H1900V490H-1500z" fill="#281716"/><path d="M-1500 392H1900" stroke="#160b0a" stroke-width="5"/>
  <rect x="-1500" y="490" width="3400" height="1200" fill="#1a0f0e"/><path d="M-1500 490H1900" stroke="#0e0706" stroke-width="5"/>
  <ellipse cx="196" cy="548" rx="178" ry="26" fill="#6b2a24" stroke="${INK}" stroke-width="4"/><ellipse cx="196" cy="548" rx="150" ry="19" fill="none" stroke="#c9a24a" stroke-width="2.500" opacity=".7"/>
  <g><path d="M92 214l-10-22M298 214l10-22" stroke="${INK}" stroke-width="6" stroke-linecap="round"/><rect x="62" y="72" width="266" height="152" rx="12" fill="#101513" stroke="${INK}" stroke-width="6"/><rect x="74" y="84" width="242" height="128" rx="6" fill="#26463a"/>
    <path d="M74 176h242v36H74z" fill="#1c352c"/><g class="ckn-panic"><g transform="translate(108 98) scale(1.320)">${limb('M20 56Q4 66 2 50')}${glove(2, 48)}${PICKY}${limb('M102 54Q122 52 122 34')}</g>
      <g class="ckn-flag"><path d="M270 168V98" stroke="#7a5030" stroke-width="6" stroke-linecap="round"/><path d="M272 98q16-9 34 0v28q-18-9-34 0z" fill="#fffdf5" stroke="${INK}" stroke-width="2.600" stroke-linejoin="round"/><circle cx="270" cy="146" r="9" fill="${GLOVE}" stroke="${INK}" stroke-width="3"/></g></g>
    <circle cx="90" cy="100" r="5" fill="#d23b32"/><text x="101" y="105" font-size="12" fill="#efe8d6">LIVE</text></g>
  <g class="ckn-sign"><path d="M36 250L76 236 116 250" fill="none" stroke="#c9a24a" stroke-width="3"/><circle cx="76" cy="236" r="4" fill="#c9a24a"/><rect x="18" y="250" width="116" height="50" rx="5" fill="#efe8d6" stroke="${INK}" stroke-width="4"/>
    <text x="76" y="273" text-anchor="middle" font-size="20" fill="#8e2626">HOSTAGE</text><text x="76" y="290" text-anchor="middle" font-size="10.500" fill="#3a2a22">do not disturb</text></g>
  <g stroke="${INK}" stroke-width="4" stroke-linejoin="round"><path d="M70 520v30M312 520v30M196 520v30" stroke="#4d2f1c" stroke-width="10" stroke-linecap="round"/>
    <path d="M44 372q-10-16 8-22 16-4 24 12l44 104H92z" fill="#b8433a"/><path d="M78 462h254q18 0 18 18v24q0 16-16 16H92q-20 0-22-20z" fill="#b8433a"/><path d="M96 484h240" stroke="#8a2f29" stroke-width="4" fill="none"/></g>
  <g class="ckn-feet">${limb('M206 452Q250 436 292 452', 15)}${limb('M200 462Q252 456 300 462', 15)}
    <g fill="#c22f3c" stroke="${INK}" stroke-width="3" stroke-linejoin="round"><path d="M290 434q16-4 18 14l-2 14q-12 4-18-6z"/><path d="M298 446q16-4 18 14l-2 12q-12 4-18-6z"/></g></g>
  <g class="ckn-mrs"><g transform="translate(80 330) rotate(-8 100 70) scale(1.620)">${MRS}</g>${limb('M112 426Q92 452 124 462', 15)}<circle cx="128" cy="462" r="10" fill="${GLOVE}" stroke="${INK}" stroke-width="3"/></g>
  <g class="ckn-sip">${limb('M250 408Q286 414 294 380', 15)}<path d="M282 336h36l-6 42q-12 6-24 0z" fill="#f0a63c" stroke="${INK}" stroke-width="3" stroke-linejoin="round"/><path d="M305 336l10-26" stroke="#fffdf5" stroke-width="4" stroke-linecap="round"/>
    <path d="M270 330q14-20 32-6z" fill="#c22f3c" stroke="${INK}" stroke-width="2.600" stroke-linejoin="round"/><path d="M287 324l5 18" stroke="${INK}" stroke-width="2.600"/><circle cx="297" cy="376" r="11" fill="${GLOVE}" stroke="${INK}" stroke-width="3"/></g>
  <g stroke="${INK}" stroke-width="3" stroke-linejoin="round"><path d="M340 506h36v44h-36z" fill="#5b3b24"/><path d="M332 498h52v10h-52z" fill="#7a5030"/><path d="M340 478h36l-5 20h-26z" fill="#c9a24a"/><path d="M342 479q3-15 10-7 5-13 11-2 9-6 11 9z" fill="#fff3cf"/></g>
</svg></div>`;

const CSS = `
.ckn-room{position:absolute;inset:0;overflow:hidden;background:#1a0f0e}
.ckn-room>svg{display:block;width:100%;height:100%;overflow:visible}
.ckn-room text{font-family:'Oswald',sans-serif;font-weight:600;letter-spacing:.04em}
.ckn-room g{transform-box:view-box}
.ckn-panic{animation:cknPanic .32s ease-in-out infinite alternate}
@keyframes cknPanic{from{transform:translate(-2px,1px)}to{transform:translate(2px,-1px)}}
.ckn-flag{transform-origin:270px 168px;animation:cknFlag .5s ease-in-out infinite alternate}
@keyframes cknFlag{from{transform:rotate(-9deg)}to{transform:rotate(9deg)}}
.ckn-sign{transform-origin:76px 236px;transform:rotate(-4deg)}
.ckn-mrs{transform-origin:160px 460px;animation:cknRelax 3.2s ease-in-out infinite alternate}
@keyframes cknRelax{from{transform:rotate(-.8deg)}to{transform:rotate(.8deg)}}
.ckn-feet{transform-origin:206px 458px;animation:cknRelax 1.1s ease-in-out infinite alternate}
.ckn-sip{transform-origin:250px 408px;animation:cknSip 4.2s ease-in-out infinite}
@keyframes cknSip{0%,55%,100%{transform:none}70%,85%{transform:rotate(-9deg)}}
.is-still .ckn-room *{animation:none!important}
.ckn-ui{box-sizing:border-box;display:grid;justify-items:center;gap:.6rem;width:min(100%,25rem);padding:.85rem 1rem 1rem;border-radius:8px;background:rgba(20,11,10,.94);border:1px solid var(--cz-red,#8e2626);color:var(--cz-ivory,#efe8d6);text-align:center}
.ckn-ui p{margin:0;font:400 .95rem/1.4 'Roboto',sans-serif}
.ckn-ui h2{margin:0;font:600 1.35rem/1.15 'Oswald',sans-serif;letter-spacing:.04em;text-transform:uppercase;color:var(--cz-brass-hi,#dfbd6e)}
.ckn-ui button{width:100%}
.ckn-ui .cv-card-err{min-height:0}.ckn-ui .cv-card-err:empty{display:none}`;
function style() {
  if (document.getElementById('casino-kidnap-css')) return;
  document.head.appendChild(Object.assign(document.createElement('style'), { id: 'casino-kidnap-css', textContent: CSS }));
}

export const DEAL = "Psst. Kidnap Mrs. Picky and hold her hostage until your sanctions are lifted. Picky folds every time.";

/** The deal. told(): he has answered, so it won't come up by itself again. Resolves when it's over: true if he's out. */
export function offer(casino, told = () => {}) {
  style();
  return new Promise(resolve => {
    cinematic({
      key: 'cz-cine-kidnap-deal', theme: 'evil', scenes: [{ id: 'evil-greet', hold: true, ms: 5800, cam: 'push', bubble: () => DEAL }], onDone: () => resolve(false),
      onHold: (id, me) => {
        me.el.querySelector('.cv-skip').hidden = true;
        me.ui.innerHTML = `<div class="ckn-ui" data-testid="casino-kidnap"><p>It gets you out right now: no more lock, no more extra ads. Your chips stay as they are.</p>
          <button type="button" class="cv-gold-btn" data-testid="casino-kidnap-yes">Kidnap Mrs. Picky</button>
          <button type="button" class="cv-plain-btn" data-testid="casino-kidnap-no">No, I'll do my time</button><p class="cv-card-err" aria-live="polite"></p></div>`;
        const [yes, no] = me.ui.querySelectorAll('button'), err = me.ui.querySelector('.cv-card-err');
        no.addEventListener('click', () => { told(); me.finish(); casino.say('Suit yourself. The offer stands. So does the door.'); });
        yes.addEventListener('click', async () => {
          yes.disabled = no.disabled = true;
          let r;
          try { r = await casino.rpc('casino_evil_kidnap'); } catch (e) {
            if (/free to go/i.test(String(e?.message))) { told(); me.finish(); casino.toast("You're already free to go."); casino.sync(); return; }
            yes.disabled = no.disabled = false;
            err.textContent = 'The van stalled. Try again.';
            return;
          }
          told();
          me.finish(true);
          caper(casino, r).then(() => resolve(true));
        });
      },
    });
  });
}

function caper(casino) {
  return new Promise(done => cinematic({
    key: 'cz-cine-kidnap', theme: 'evil', onDone: () => { casino.sync(); casino.say('She wants to know when you can do it again.'); done(); },
    scenes: [
      { id: 'undercover', ms: 5000, cam: 'pan', mission: 'Find Mrs. Picky. Ask nicely.' },
      { id: 'hideout', art: true, hold: true, ms: 4000, html: () => HIDEOUT },
    ],
    onHold: (id, me) => {
      me.el.querySelector('.cv-skip').hidden = true;
      me.ui.innerHTML = `<div class="ckn-ui" data-testid="casino-kidnap-out"><h2>Sanctions lifted</h2>
        <p>Picky: "Fine! You're free! Just bring her back!"<br>Mrs. Picky: "Tell him Sunday."</p>
        <button type="button" class="cv-gold-btn" data-testid="casino-kidnap-done">Walk out</button></div>`;
      me.ui.querySelector('button').addEventListener('click', () => me.finish());
    },
  }));
}
