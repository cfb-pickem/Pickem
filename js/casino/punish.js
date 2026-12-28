// js/casino/punish.js: Picky Punishment (Charlie, 2026-12-26). Broke six times in a night: Picky, in the ref's cap, points at the
// door. "Go talk to your wife for 3 minutes before you try again." A joke, not a lock: "Nah, I'm good" is there from the first
// second, the refill is already in the wallet, and the server lets it show once a night (casino_punish_take), whatever phone
// or tab asks. It waits for the hand, and for any other full-screen scene, to be over. Off: tools/casino/friends.sh off punish.
// Also after 30 minutes of play without a 5 minute break (Charlie, 2026-12-27), once a day: the server times it from the bets.
// Once Picky's Store is open to a player, an ad comes instead (pitch.js), and after every 30 minutes of play in all. This one back: friends.sh off ad.
import { till } from './hold.js';

export const SECONDS = 180;
/** What Picky says, by why (casino_punish_take). */
export const LINES = {
  broke: 'Go talk to your wife for 3 minutes before you try again.',
  long: "You've been at it for half an hour straight. Go talk to your wife for 3 minutes.",
};
/** Pure: 180 -> "3:00". */
export const clock = s => `${Math.floor(Math.max(0, s) / 60)}:${String(Math.max(0, s) % 60).padStart(2, '0')}`;

// Picky as he always looks (shell.js), grown arms and legs for the occasion.
const ART = `<svg viewBox="0 48 360 252" role="img" aria-label="Picky in a referee's cap, wagging a finger and pointing at the door">
  <defs><linearGradient id="cpu-glow" x1="1" x2="0"><stop offset="0" stop-color="#ffdf94" stop-opacity=".55"/><stop offset="1" stop-color="#ffdf94" stop-opacity="0"/></linearGradient></defs>
  <path d="M-600 262H960V500H-600z" fill="#0f1511"/><path d="M-600 262H960" stroke="#2a332c" stroke-width="3"/>
  <path d="M278 262L60 300H360V262z" fill="url(#cpu-glow)"/>
  <g stroke="#0b0705" stroke-width="4" stroke-linejoin="round">
    <path d="M272 70h78v194h-78z" fill="#ffe3a3"/><path d="M350 70l26 14v196l-26-16z" fill="#7a3b22"/>
    <path d="M264 62h94v10h-94z" fill="#5d2c18"/><path d="M264 62h10v202h-10z" fill="#5d2c18"/>
  </g>
  <circle cx="357" cy="176" r="4" fill="#dfbd6e"/>
  <path d="M311 128c-9-14-28-4-20 11 4 8 14 14 20 20 6-6 16-12 20-20 8-15-11-25-20-11z" fill="#c0463a"/>
  <path d="M262 264h100l10 16H252z" fill="#6d5a34" stroke="#0b0705" stroke-width="3" stroke-linejoin="round"/><text x="311" y="277" text-anchor="middle" font-family="Oswald,sans-serif" font-size="11" font-weight="600" letter-spacing="2" fill="#efe8d6">HOME</text>
  <path d="M26 268q14-16 30-8 10 5 22-2-4 14-18 17-18 4-34-7z" fill="#f0c419" stroke="#0b0705" stroke-width="3" stroke-linejoin="round"/><circle cx="24" cy="268" r="6" fill="#c9a24a" stroke="#0b0705" stroke-width="3"/>
  <ellipse cx="136" cy="272" rx="78" ry="9" fill="#000" opacity=".35"/>
  <g fill="none" stroke-linecap="round" stroke-linejoin="round">
    <path d="M112 216v46" stroke="#2a1708" stroke-width="13"/><path d="M112 216v46" stroke="#8B4A1C" stroke-width="8"/>
    <g class="cpu-foot"><path d="M162 214l4 48" stroke="#2a1708" stroke-width="13"/><path d="M162 214l4 48" stroke="#8B4A1C" stroke-width="8"/>
      <path d="M156 268q4-14 18-12 18 3 20 12z" fill="#f5efe4" stroke="#0b0705" stroke-width="3.5"/></g>
    <path d="M102 268q4-14 18-12 18 3 20 12z" fill="#f5efe4" stroke="#0b0705" stroke-width="3.5"/>
    <path d="M200 176q24-2 40-14" stroke="#2a1708" stroke-width="14"/><path d="M200 176q24-2 40-14" stroke="#8B4A1C" stroke-width="9"/>
  </g>
  <g fill="#f5efe4" stroke="#0b0705" stroke-width="3.2" stroke-linejoin="round"><path d="M234 154q10-10 20-5l24-8q8 0 5 8l-23 12q2 14-11 15-12 0-15-9z"/><path d="M246 163q8 0 12-3M245 170q7 1 11-3" fill="none"/></g>
  <g transform="translate(20 74) scale(1.93) rotate(-5 60 40)">
    <ellipse cx="60" cy="40" rx="52" ry="28" fill="#8B4A1C" stroke="#4a2810" stroke-width="2.5"/>
    <ellipse cx="42" cy="28" rx="18" ry="6" fill="#a7622a" opacity=".55"/>
    <path d="M10 40Q18 28 18 40Q18 52 10 40M110 40Q102 28 102 40Q102 52 110 40" fill="#f5efe4" opacity=".9"/>
    <rect x="56" y="35" width="8" height="11" rx="1.5" fill="#f5efe4"/>
    <path d="M52 38.500h16M52 42.500h16" stroke="#f5efe4" stroke-width="1.8" stroke-linecap="round"/>
    <circle cx="48" cy="27" r="6.500" fill="#fff"/><circle cx="73" cy="27" r="6.500" fill="#fff"/><circle cx="49" cy="28" r="2.700" fill="#111"/><circle cx="74" cy="28" r="2.700" fill="#111"/>
    <path d="M37 18L55 24M84 18L66 24" stroke="#2a1708" stroke-width="3.600" stroke-linecap="round"/>
    <ellipse cx="61" cy="55" rx="9" ry="6.500" fill="#3b0d0d" stroke="#2a1708" stroke-width="1.800"/><path d="M54 52.500q7-3 14 0v2q-7-2-14 0z" fill="#fff"/><path d="M56 59.500q5-3 10 0-5 2.500-10 0z" fill="#c0463a"/>
    <path d="M28 18Q30-6 60-7Q90-6 92 18Q60 8 28 18z" fill="#f5efe4" stroke="#0b0705" stroke-width="2"/>
    <path d="M44 11.500L46-4.500M60 9.500V-7M76 11.500L74-4.500" stroke="#14100c" stroke-width="4"/><path d="M26 18Q60 4 108 20Q98 27 84 21Q56 11 26 18z" fill="#14100c"/>
    <path d="M30 60Q46 72 66 68" stroke="#dfbd6e" stroke-width="1.600" fill="none"/><path d="M64 63h13v4h-4a5.500 5.500 0 1 1-9 1z" fill="#c9a24a" stroke="#0b0705" stroke-width="1.400"/>
  </g>
  <g class="cpu-wag"><g fill="none" stroke-linecap="round"><path d="M52 184Q22 172 30 126" stroke="#2a1708" stroke-width="14"/><path d="M52 184Q22 172 30 126" stroke="#8B4A1C" stroke-width="9"/></g>
    <path d="M18 122q-6-14 5-17l1-29q1-8 8-7 7 1 6 9l-2 26q13 0 12 11-1 13-14 14-13 1-16-7z" fill="#f5efe4" stroke="#0b0705" stroke-width="3.2" stroke-linejoin="round"/><path d="M36 106q-6 0-8 5M38 113q-6 0-9 4" stroke="#0b0705" stroke-width="2.200" fill="none"/></g>
  <g class="cpu-lines" stroke="#dfbd6e" stroke-width="3" stroke-linecap="round"><path d="M6 78l-9-5M12 62l-7-8M52 62l7-8M58 78l9-4"/></g>
</svg>`;

const CSS = `
.cpu{position:fixed;inset:0;z-index:420;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:.5rem;overflow:hidden auto;overscroll-behavior:contain;
  padding:calc(env(safe-area-inset-top) + .75rem) 1rem calc(env(safe-area-inset-bottom) + 1rem);background:#1b2a21;color:var(--cz-ivory,#efe8d6)}
.cpu-say{position:relative;flex:none;width:min(100%,25rem);padding:.85rem 1rem 1rem;border-radius:18px;background:#fffdf5;color:#17130a;text-align:center}
.cpu-say::after{content:"";position:absolute;left:38%;bottom:-25px;border:13px solid transparent;border-top-color:#fffdf5}
.cpu-say h2{margin:0;font:700 clamp(1.7rem,8.6vw,2.3rem)/1.05 'Oswald',sans-serif;letter-spacing:.02em;text-transform:uppercase;color:#a92f22}
.cpu-say p{margin:.45rem 0 0;font:500 clamp(1.15rem,5.4vw,1.4rem)/1.28 'Roboto',sans-serif}
.cpu-art{flex:0 1 auto;min-height:9rem;width:min(100%,27rem);margin-top:.9rem}
.cpu-art svg{display:block;width:100%;height:100%;max-height:44vh;overflow:visible}
.cpu-t{flex:none;font:700 clamp(3rem,17vw,4.4rem)/1 'Oswald',sans-serif;font-variant-numeric:tabular-nums;letter-spacing:.02em;color:var(--cz-brass-hi,#dfbd6e)}
.cpu button{flex:none;width:min(100%,20rem);min-height:52px;border:0;border-radius:var(--cz-r-sm,6px);cursor:pointer;background:var(--cz-brass,#c9a24a);color:#17130a;
  font:600 1.05rem 'Oswald',sans-serif;letter-spacing:.06em}
.cpu button:focus-visible{outline:3px solid #fffdf5;outline-offset:2px}
.cpu-wag{transform-origin:44px 176px;animation:cpu-wag .5s ease-in-out infinite alternate}
.cpu-foot{transform-origin:158px 268px;animation:cpu-tap .42s ease-in-out infinite alternate}
.cpu-say{animation:cpu-in .3s cubic-bezier(.16,1,.3,1)}
@keyframes cpu-wag{from{transform:rotate(-9deg)}to{transform:rotate(9deg)}}
@keyframes cpu-tap{from{transform:none}to{transform:rotate(-9deg)}}
@keyframes cpu-in{from{opacity:0;transform:scale(.9)}}
@media (orientation:landscape) and (max-height:480px){.cpu{justify-content:flex-start}.cpu-art{display:none}}
@media (prefers-reduced-motion:reduce){.cpu *{animation:none!important}}`;

/** The screen itself. Resolves 'skip' (the button) or 'served' (they really went). */
export function showPunish({ seconds = SECONDS, why = 'broke' } = {}) {
  if (!document.getElementById('cpu-css')) document.head.appendChild(Object.assign(document.createElement('style'), { id: 'cpu-css', textContent: CSS }));
  return new Promise(resolve => {
    const el = document.createElement('div'), back = document.activeElement;
    el.className = 'cpu';
    el.dataset.testid = 'casino-punish';
    for (const [k, v] of [['role', 'dialog'], ['aria-modal', 'true'], ['aria-labelledby', 'cpu-h'], ['aria-describedby', 'cpu-p']]) el.setAttribute(k, v);
    el.innerHTML = `<div class="cpu-say"><h2 id="cpu-h">Picky Punishment</h2><p id="cpu-p">${LINES[why] || LINES.broke}</p></div>
      <div class="cpu-art">${ART}</div><div class="cpu-t" role="timer" data-testid="casino-punish-clock">${clock(seconds)}</div>
      <button type="button" data-testid="casino-punish-skip">Nah, I'm good</button>`;
    document.body.appendChild(el);
    const end = Date.now() + seconds * 1000, t = el.querySelector('.cpu-t'), b = el.querySelector('button');
    const done = how => { clearInterval(tick); removeEventListener('keydown', key, true); el.remove(); back?.focus?.({ preventScroll: true }); resolve(how); };
    // the wall clock, so a locked phone counts too: that's the idea
    const tick = setInterval(() => { const left = Math.ceil((end - Date.now()) / 1000); t.textContent = clock(left); if (left <= 0) done('served'); }, 250);
    const key = e => { if (e.key === 'Escape') done('skip'); else if (e.key === 'Tab') { e.preventDefault(); b.focus(); } };
    addEventListener('keydown', key, true);
    b.addEventListener('click', () => done('skip'));
    b.focus({ preventScroll: true });
  });
}

const BUSY = '.czl,.cv-cine,.czt,.cv-modal,.cv-hold,.pz-bg,.pz-win,.pt-bg,.tx-bg,.tm-modal,.cz-modal:not([hidden])';   // a scene or a form of the casino's own goes first
const ask = () => new URLSearchParams(location.search).get('ad');   // casino.html?ad (or ?ad=broke, ?ad=zip): a look at the store's ad now, for whoever the store is open to
let waiting = false, asked = false;
/** Every balance the page reads says if it's due (diamond view, `punish`). Shows once the table is at rest. */
export async function punishUpdate(d, casino) {
  asked ||= ask() === null;
  if (!d || waiting || (asked && !d.punish)) return;
  waiting = true;
  const free = () => !document.hidden && !till.busy() && !document.querySelector(BUSY);
  const rest = async () => { while (!free()) await new Promise(r => setTimeout(r, 400)); };
  await rest();
  let why = null, ad = null;
  const look = !asked; asked = true;
  try { why = look ? (ask() === 'broke' ? 'broke' : 'total') : await casino.rpc('casino_punish_take'); } catch (e) { /* it's a joke: never in the way */ }
  if (why && why !== 'long') try {   // Picky's Store is open to them: an ad instead (pitch.js). 'long' is the server saying it isn't
    const m = await import('./pitch.js'), next = await m.nextPitch(casino, look ? ask() : null); if (next) ad = () => m.showPitch(next, why, casino);
  } catch (e) { /* no ad, then */ }
  if (why) await rest();   // a bet that went in while we asked is played out first
  if (ad) await ad();
  else if (why && !look && why !== 'total' && await showPunish({ why }) === 'served') {
    const line = 'Three whole minutes. She says you owe her a dinner.';
    casino.say(line);
    casino.notify({ text: 'Time served', detail: line });
  }
  waiting = false;
}
