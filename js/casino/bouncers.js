// js/casino/bouncers.js: PICKY'S BOUNCERS (Charlie, 2026-12-28: "like you're in the casino doing martingale trying to hide it from the bouncers").
// Whoever the security desk has clearly seen doubling after losses gets Tiny and Moose at the table. They look, wander off, get distracted, come back.
// Double while one of them looks and there's trouble (a warning, then the back room); while they look away he gets away with it.
// The server decides when they look, what they saw and what it means (casino_watch, 20261231234500_casino_bouncers.sql); this file only draws it, for the
// one player it's about. Changing it changes nothing but what he sees. It never covers the game: on the room bar, in Picky's place, and a thin frame
// around the screen while they look, so he can tell with his eyes on the cards. Loaded only when they come (shell.js).
// casino.html?bouncers = a try-out with pretend bets: nothing is sent, nothing goes on anybody's record.

export const TURN_S = 3;      // he turns around this long before he looks
const NAMES = ['Tiny', 'Moose'];
/** Pure: what they're doing at t (epoch seconds). looks: [[from, to], ...] -> {state: away|turn|look, i: which look is next or on, next: when that changes}. */
export function stateAt(looks, t, to = Infinity) {
  if (t >= to) return { state: 'look', i: -1, next: Infinity };      // not told that far ahead: he's better off careful
  for (let i = 0; i < looks.length; i++) {
    const [a, b] = looks[i];
    if (t < a - TURN_S) return { state: 'away', i, next: Math.min(a - TURN_S, to) };
    if (t < a) return { state: 'turn', i, next: Math.min(a, to) };
    if (t < b) return { state: 'look', i, next: Math.min(b, to) };
  }
  return { state: 'away', i: looks.length, next: to };
}
/** Pure: the server's clock from one answer: its time, and when we asked and heard back (ms). -> {off, rtt} seconds */
export const clockOf = (now, asked, heard) => ({ off: now - (asked + heard) / 2000, rtt: (heard - asked) / 1000 });

const GAGS = [['donut', n => `${n} found a donut.`], ['phone', n => `${n} is on the phone with his mom.`], ['ball', n => `${n} is arguing about the playoff.`],
  ['nap', n => `${n} is asleep standing up.`], ['donut', n => `${n} went back for a second donut.`], ['shoe', n => `${n} is tying his loafers. They don't tie.`], ['phone', n => `${n} is on hold with the cable company.`]];
const TURNS = ['Hm? What was that?', 'Hold on a second...', 'Did I hear chips?', 'Wait a minute...'];
const LOOKS = [['Evening. Don\'t mind me.', 'Nice and easy. Normal bets.', 'Just standing here. Looking.'], ['I got my eye on you.', 'I know what you\'re doing.', 'Picky told me about you.'], ['Go ahead. Try me.', 'You\'re this close, pal.', 'I\'m not even blinking.']];
const SAID = { seen: ['HEY. I saw that.', 'Did you just double that?', 'I\'m writing that down.'], snuck: ['Nobody saw that one.', 'Smooth. Real smooth.', 'Got away with it.'], cool: ['They\'re losing interest.', 'They like you a little better now.'] };
const pick = (a, n) => a[Math.abs(Math.floor(n)) % a.length];
const PILL = { look: 'Watching you', turn: 'Turning around', away: 'Not looking' };

const INK = '#120a1e', o = `stroke="${INK}" stroke-width="4" stroke-linejoin="round" stroke-linecap="round"`;
const PROPS = {
  donut: `<circle cx="80" cy="62" r="14" fill="#d8934a" ${o}/><path d="M68 60a12 12 0 0 1 24 0q-3 6-6 2-3 5-6 1-3 5-6 0-3 4-6-3z" fill="#e58fa8"/><circle cx="80" cy="62" r="4.500" fill="#1b2520" ${o}/>`,
  phone: `<rect x="74" y="40" width="13" height="28" rx="4" fill="#aeb8bf" ${o} transform="rotate(14 80 54)"/><path d="M78 47l5 1" stroke="${INK}" stroke-width="2.500"/>`,
  ball: `<g transform="rotate(-28 80 32)"><ellipse cx="80" cy="32" rx="15" ry="9.500" fill="#8B4A1C" ${o}/><path d="M74 32h12M77 29v6M83 29v6" stroke="#f5efe4" stroke-width="2"/></g>`,
  nap: `<g fill="none" stroke="#efe8d6" stroke-width="3.500" stroke-linejoin="round"><path d="M72 34h9l-9 10h9"/><path d="M82 14h11l-11 12h11"/></g>`,
  shoe: `<path d="M68 104h12q4 8 16 9v9H66q-2-9 2-18z" fill="#8a5a34" ${o}/>`,
};
/** One of the two, from the shoulders up: the back of his head, half turned, or right at you. */
function bust(who, state, prop, mood) {
  const tiny = who === 0, skin = tiny ? '#9a6238' : '#e2a878', dark = tiny ? '#7c4c29' : '#c08455', hair = tiny ? '' : '#c9973f';
  const body = `<path d="M2 126q0-32 24-38l22-6 22 6q24 6 24 38z" fill="#22262b" ${o}/>`;
  const head = `<path d="M34 70h28v18q-14 12-28 0z" fill="${dark}" ${o}/><path d="M24 44q-9 0-8 9t9 9M72 44q9 0 8 9t-9 9" fill="${skin}" ${o}/>
    <path d="M23 38q0-26 25-26t25 26v20q0 25-25 25T23 58z" fill="${skin}" ${o}/>${hair ? `<path d="M22 34q-2-26 8-28h36q10 2 8 28l-6-9H28z" fill="${hair}" ${o}/>` : `<path d="M35 20q8-5 17-3" stroke="#c48a5a" stroke-width="4" fill="none" stroke-linecap="round"/>`}`;
  if (state === 'away') {
    return `${body}<path d="M36 90q12 8 24 0" fill="none" stroke="#3b4148" stroke-width="3"/>${head.replace(/<path d="M35 20[^>]*>/, '')}
      ${hair ? `<path d="M24 24h48v32q-4 9-8 5l-4 5-5-4-7 5-8-5-5 4-4-5q-4 4-7-5z" fill="${hair}"/><path d="M72 56q-4 9-8 5l-4 5-5-4-7 5-8-5-5 4-4-5q-4 4-7-5" fill="none" ${o} stroke-width="3"/>` : ''}<path d="M34 72q14 7 28 0M36 80q12 6 24 0" fill="none" stroke="${dark}" stroke-width="3.500" stroke-linecap="round"/>
      <path d="M24 56q-6 8-1 14t-2 14q-3 6 4 10" fill="none" stroke="#efe8d6" stroke-width="2.200"/>${PROPS[prop] || ''}`;
  }
  const look = state === 'look', b = look ? 4 + mood * 2 : -3;
  const lens = look ? 46 : 38;
  const face = `<g transform="translate(${look ? 0 : -9} 0)"><g class="czw-eyes">${look ? `<ellipse cx="38" cy="42" rx="6.500" ry="6" fill="#fff"/><ellipse cx="58" cy="42" rx="6.500" ry="6" fill="#fff"/><circle cx="38" cy="43" r="2.800" fill="#111"/><circle cx="58" cy="43" r="2.800" fill="#111"/>` : ''}</g>
    <path d="M27 ${lens}h18l-2 9q-7 5-13 0zM51 ${lens}h18l-3 9q-6 5-13 0zM45 ${lens + 1}h6" fill="#14181c" ${o} stroke-width="3"/><path d="M31 ${lens + 3}l6 0" stroke="#7d8790" stroke-width="2"/>
    <path d="M28 ${33 - b / 2}L44 ${33 + b / 2}M68 ${33 - b / 2}L52 ${33 + b / 2}" stroke="${hair ? '#8a6320' : INK}" stroke-width="5" stroke-linecap="round"/>
    ${tiny ? `<path d="M36 64q6-6 12-2 6-4 12 2-6 5-12 2-6 3-12-2z" fill="${INK}"/>` : ''}<path d="${look ? (mood > 1 ? 'M38 74q10-7 20 0' : 'M39 72h18') : 'M44 73q5 4 10 0'}" fill="none" ${o} stroke-width="3.500"/></g>`;
  return `${body}<path d="M36 88l12 14 12-14-4 38H40z" fill="#efe8d6" ${o}/><path d="M44 101h8l4 25H40z" fill="#8e2626" ${o} stroke-width="3"/>${head}${face}<path d="M24 56q-6 8-1 14t-2 14q-3 6 4 10" fill="none" stroke="#efe8d6" stroke-width="2.200"/>
    ${look && mood > 1 ? '<g fill="#efe8d6" opacity=".9"><circle cx="12" cy="30" r="5"/><circle cx="6" cy="20" r="3.500"/><circle cx="84" cy="30" r="5"/><circle cx="90" cy="20" r="3.500"/></g>' : ''}
    ${look ? `<g class="czw-hand"><path d="M70 126q-3-18 4-24l-6-17q-1-6 4-7t6 5l5 14 1-18q0-6 5-6t5 6l1 22q3 14-6 25z" fill="${skin}" ${o}/></g>` : ''}`;
}

const CSS = `
.cz-hero.has-bouncer .cz-says{visibility:hidden;margin-left:var(--czw-in,0px);margin-right:6.700rem}
.cz-hero.has-bouncer .cz-picky,.cz-hero.has-bouncer.is-low .cz-title{visibility:hidden}
.czw{position:absolute;inset:0;z-index:2;display:block;width:100%;padding:0;border:0;background:none;color:var(--cz-ivory,#efe8d6);text-align:left;pointer-events:none;overflow:hidden;border-radius:inherit}
.czw-guy{position:absolute;left:var(--czw-x,6px);bottom:0;width:var(--czw-w,48px);height:var(--czw-h,62px);pointer-events:auto;cursor:pointer}
.czw-guy svg{display:block;width:100%;height:100%;overflow:visible}
.czw-line{position:absolute;left:var(--czw-tx,60px);top:var(--czw-ly,0);width:var(--czw-tw,180px);height:var(--czw-lh,27px);display:flex;align-items:center;font:400 var(--czw-fs,.74rem)/1.15 'Roboto',sans-serif}
.czw-line>span{display:-webkit-box;-webkit-box-orient:vertical;-webkit-line-clamp:var(--czw-lc,2);overflow:hidden}
.czw-pill{position:absolute;right:var(--czw-pr,.55rem);top:var(--czw-ty,0);width:6.300rem;height:var(--czw-th,27px);display:flex;align-items:center;justify-content:center;box-sizing:border-box;border-radius:5px;border:1px solid transparent;
  font:600 .7rem/1 'Oswald',sans-serif;letter-spacing:.05em;text-transform:uppercase;white-space:nowrap}
.czw-pill,.czw-tag{--pill:#1f3a2c;--ink:#bfe0c6;--edge:#3b6a4f}
.czw[data-czw="turn"] .czw-pill,.czw-tag[data-czw="turn"] .czw-pill{--pill:#c9a24a;--ink:#17130a;--edge:#dfbd6e}
.czw[data-czw="look"] .czw-pill,.czw-tag[data-czw="look"] .czw-pill{--pill:#a32a22;--ink:#fff;--edge:#d9564c}
.czw-pill{background:var(--pill);color:var(--ink);border-color:var(--edge)}
.czw-tag{position:absolute;right:0;top:100%;display:flex;align-items:center;gap:.4rem;padding:.2rem .5rem;background:var(--cz-panel,#131815);border:1px solid var(--cz-line,rgba(233,222,193,.14));border-top:0;border-radius:0 0 8px 8px;pointer-events:none}
.czw-mini{flex:none;width:34px;height:44px}.czw-tag svg{display:block;width:34px;height:44px;overflow:visible}.czw-tag .czw-pill{position:static;height:24px}.czw-tag[hidden]{display:none}
.czw-frame{position:fixed;inset:0;z-index:394;pointer-events:none;border:4px solid transparent}
.czw-frame[data-czw="turn"]{border:4px dashed #c9a24a}.czw-frame[data-czw="look"]{border:4px solid #c23a30}
.czw-sr{position:absolute;width:1px;height:1px;overflow:hidden;clip-path:inset(50%);white-space:nowrap}
.czw-guy.is-new svg{animation:czwIn .28s ease-out}
@keyframes czwIn{from{transform:translateY(16px)}to{transform:none}}
.czw[data-czw="look"] .czw-hand{animation:czwHand .32s .15s ease-in-out 4 alternate both;transform-box:view-box}
@keyframes czwHand{from{transform:translate(0,6px)}to{transform:translate(-4px,-4px)}}
.czw[data-czw="turn"] .czw-pill,.czw-frame[data-czw="turn"]{animation:czwBlink .5s ease-in-out infinite alternate}
@keyframes czwBlink{from{opacity:.55}to{opacity:1}}
.czw.is-out .czw-guy{transform:translateX(-140%);transition:transform .5s ease-in}
.czw-try{position:fixed;left:50%;transform:translateX(-50%);bottom:calc(env(safe-area-inset-bottom) + .6rem);z-index:380;box-sizing:border-box;width:min(25rem,calc(100vw - 1rem));display:grid;grid-template-columns:1fr 1fr;gap:.5rem;padding:.7rem;
  background:var(--cz-panel,#131815);border:1px solid var(--cz-line-strong,rgba(201,162,74,.6));border-radius:10px;color:var(--cz-ivory,#efe8d6);box-shadow:var(--cz-shadow,0 8px 24px rgba(0,0,0,.4))}
.czw-try p{grid-column:1/-1;margin:0;font:400 .86rem/1.35 'Roboto',sans-serif}
.czw-try button{min-height:44px;border-radius:6px;border:1px solid var(--cz-line-strong,rgba(201,162,74,.6));background:none;color:inherit;font:600 .86rem 'Oswald',sans-serif;letter-spacing:.05em;text-transform:uppercase;cursor:pointer}
.czw-try button.is-main{background:var(--cz-brass,#c9a24a);color:#17130a}.czw-try button.is-end{grid-column:1/-1;border-color:var(--cz-line,rgba(233,222,193,.14))}
@media (max-width:350px){.czw-pill{width:5.600rem;font-size:.62rem}.cz-hero.has-bouncer .cz-says{margin-right:6rem}}
@media (prefers-reduced-motion:reduce){.czw *,.czw-frame,.czw-tag *{animation:none!important;transition:none!important}}
`;

let W = null;      // the visit on screen: {w, off, rtt, el, tag, frame, sr, casino, refresh, timer, ...}
const now = () => Date.now() / 1000 + W.off;

function build() {
  if (!document.getElementById('casino-bouncers-css')) { const s = document.createElement('style'); s.id = 'casino-bouncers-css'; s.textContent = CSS; document.head.appendChild(s); }
  const hero = document.querySelector('#cz-casino .cz-hero'), tabs = document.querySelector('#cz-casino .cz-tabs');
  if (!hero) return false;
  const el = W.el = document.createElement('div');
  el.className = 'czw'; el.dataset.testid = 'bouncers';
  el.innerHTML = '<span class="czw-guy" role="button" tabindex="0" aria-label="What are they doing here?" data-testid="bouncers-guy"></span><span class="czw-line"><span data-testid="bouncers-line"></span></span><span class="czw-pill" data-testid="bouncers-state"></span>';
  hero.classList.add('has-bouncer'); hero.appendChild(el);
  const g = el.querySelector('.czw-guy');
  g.addEventListener('click', explain);
  g.addEventListener('keydown', e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); g.click(); } });
  W.tag = document.createElement('div'); W.tag.className = 'czw-tag'; W.tag.hidden = true; W.tag.innerHTML = '<span class="czw-mini"></span><span class="czw-pill"></span>'; W.tag.setAttribute('aria-hidden', 'true');
  tabs?.appendChild(W.tag);
  W.frame = document.createElement('div'); W.frame.className = 'czw-frame'; W.frame.dataset.testid = 'bouncers-frame'; document.body.appendChild(W.frame);
  W.sr = document.createElement('div'); W.sr.className = 'czw-sr'; W.sr.setAttribute('role', 'status'); document.body.appendChild(W.sr);
  W.hero = hero;
  // a wide screen scrolled down: a small tag hangs off the tabs instead
  W.io = new IntersectionObserver(es => { if (W?.tag) W.tag.hidden = es[es.length - 1].intersectionRatio > .6; }, { threshold: [0, .6, 1] }); W.io.observe(hero);
  W.ro = new ResizeObserver(() => place()); W.ro.observe(hero);
  place();
  return true;
}

function place() {
  if (!W?.el) return;
  const h = W.hero.getBoundingClientRect(), p = W.hero.querySelector('.cz-picky').getBoundingClientRect(), v = (k, x) => W.el.style.setProperty(k, x);
  if (!h.height || !p.width) return;
  const tall = Math.round(Math.min(h.height - 3, 92)), wide = Math.round(tall * 96 / 126), phone = innerWidth <= 480;
  const x = Math.round(phone ? 3 : p.left - h.left + (p.width - wide) / 2);
  v('--czw-x', `${x}px`); v('--czw-h', `${tall}px`); v('--czw-w', `${wide}px`);
  const s = W.hero.querySelector('.cz-says');
  W.hero.style.setProperty('--czw-in', phone ? `${Math.max(0, Math.round(x + wide + 6 - (parseFloat(getComputedStyle(W.hero).paddingLeft) || 0)))}px` : '0px');
  const r = s.getBoundingClientRect(), one = r.height < 22;
  W.hero.classList.toggle('is-low', one);
  v('--czw-tx', `${Math.round(r.left - h.left)}px`); v('--czw-ty', `${Math.round(r.top - h.top - (one ? 2 : 1))}px`); v('--czw-ly', one ? '3px' : 'var(--czw-ty)'); v('--czw-lh', one ? `${Math.round(h.height - 6)}px` : 'var(--czw-th)'); v('--czw-tw', `${Math.round(one ? Math.min(r.width, W.hero.querySelector('.cz-bal').getBoundingClientRect().left - r.left - 4) : r.width)}px`); v('--czw-th', `${Math.round(Math.min(34, r.height + (one ? 3 : 1)))}px`);
  v('--czw-pr', `${Math.max(8, Math.round(h.right - r.right - (parseFloat(getComputedStyle(s).marginRight) || 0)))}px`);
  v('--czw-lc', one ? 4 : 2); v('--czw-fs', one ? '.66rem' : phone ? '.74rem' : '.9rem');
}

const rule = () => (W.w.reason === 'count' ? 'Bouncers. Don\'t let them see your bet jump.' : 'Bouncers. Don\'t double after a loss while they look.');
const explain = () => line(rule(), 7000);

function paint() {
  if (!W) return;
  clearTimeout(W.timer);
  const t = now();
  if (t >= W.w.until) { W.refresh ? ask() : leave(); if (!W) return; }
  if (W.refresh && W.w.to - t < 45) ask();
  const s = stateAt(W.w.looks, t, W.w.to), key = `${s.state}${s.i}${W.w.mood}`;
  if (key !== W.key) {
    const from = W.w.looks[s.i]?.[0] ?? 0, n = Math.floor(from), who = n % 2, gag = pick(GAGS, n / 2);
    const svg = `<svg viewBox="0 0 96 126" aria-hidden="true">${bust(who, s.state, gag[0], W.w.mood)}</svg>`, g = W.el.querySelector('.czw-guy');
    g.innerHTML = svg; W.tag.querySelector('.czw-mini').innerHTML = svg;
    if (W.state !== s.state) { g.classList.remove('is-new'); void g.offsetWidth; g.classList.add('is-new'); W.sr.textContent = `Bouncers: ${PILL[s.state].toLowerCase()}.`; }
    for (const x of [W.el, W.tag, W.frame]) x.dataset.czw = s.state;
    for (const x of [W.el, W.tag]) x.querySelector('.czw-pill').textContent = PILL[s.state];
    W.idle = s.state === 'away' ? gag[1](NAMES[who]) : s.state === 'turn' ? pick(TURNS, n) : pick(LOOKS[W.w.mood] || LOOKS[0], n / 3);
    W.key = key; W.state = s.state;
  }
  if (W.said && Date.now() > W.said.end) W.said = null;
  W.el.querySelector('.czw-line>span').textContent = W.said?.text || W.idle;
  const wake = Math.min((s.next - t) * 1000, W.said ? W.said.end - Date.now() : Infinity, t < W.w.until ? (W.w.until - t) * 1000 : 3000, 20000);
  W.timer = setTimeout(paint, Math.max(60, wake + 15));
}

function ask() {
  if (W.asked && Date.now() - W.asked < 15000) return;
  W.asked = Date.now(); W.refresh().catch(() => { /* no signal: he can't bet either */ });
}

const line = (text, ms = 4200) => { if (W) { W.said = { text, end: Date.now() + ms }; paint(); } };

function leave(quiet) {
  const me = W; if (!me) return;
  W = null; clearTimeout(me.timer); me.io?.disconnect(); me.ro?.disconnect(); document.removeEventListener('visibilitychange', paint);
  for (const x of [me.tag, me.frame, me.sr, me.box]) x?.remove();
  const gone = () => { me.el?.remove(); if (!W) { me.hero?.classList.remove('has-bouncer', 'is-low'); } };
  if (quiet || !me.el) { gone(); return; }
  me.el.classList.add('is-out'); setTimeout(gone, 550);
  me.casino.say('Tiny and Moose wandered off. Never saw a thing.');
}

/** The server's word on it (casino_backroom's watch), or null: nobody there (any more). ms: when we asked and when we heard. */
export function watch(w, ms, casino, refresh) {
  if (!w) { if (W && !W.trial) leave(document.querySelector('.cv-cine')); return; }
  if (W && (W.trial || W.w.id !== w.id)) leave(true);
  const c = clockOf(w.now, ...ms), fresh = !W;
  if (fresh) {
    W = { w, ...c, casino, refresh, last: w.last?.n };
    if (!build()) { W = null; return; }
    document.addEventListener('visibilitychange', paint);
  } else { if (c.rtt <= W.rtt + .05) Object.assign(W, c); W.w = w; }      // the quickest answer has the best clock
  if (w.last && w.last.n !== W.last) {
    W.last = w.last.n;
    if (SAID[w.last.what]) W.said = { text: pick(SAID[w.last.what], w.last.n), end: Date.now() + 4200 };
  }
  if (fresh) explain(); else paint();
  // nothing he does counts before this has gone through: only once they're really in front of him
  if (W && !w.shown && !W.told && !document.hidden) { W.told = true; const me = W; casino.rpc('casino_watch_shown').catch(() => { me.told = false; }); }
}

/** Is he being watched, for the shell: a bigger bet is worth one question when its round is over. */
export const watching = () => !!W && !W.trial;

/** casino.html?bouncers: how it plays, with pretend bets. Nothing leaves the page. */
export function preview(casino, { playBackroom }) {
  if (W) return;
  const t0 = Date.now() / 1000, looks = []; for (let a = t0 + 9; a < t0 + 1200; a += 18 + Math.random() * 6) looks.push([a, a + 8 + Math.random() * 3]);
  const v = { id: 0, reason: 'double', until: t0 + 1200, to: Infinity, looks, mood: 0 };
  W = { w: v, off: 0, rtt: 0, casino, refresh: null, trial: true };
  if (!build()) { W = null; return; }
  document.addEventListener('visibilitychange', paint);
  const box = document.createElement('div'); box.className = 'czw-try'; box.dataset.testid = 'bouncers-try';
  box.innerHTML = `<p><b>Preview.</b> Pretend bets only: no chips, and nothing goes on your record. Lose and double when they're not looking.</p>
    <button type="button" class="is-main" data-testid="bouncers-try-double">Lose and double</button><button type="button" data-testid="bouncers-try-normal">Normal bet</button><button type="button" class="is-end" data-testid="bouncers-try-end">End preview</button>`;
  document.body.appendChild(box); W.box = box;
  let seen = 0, calm = 0, bet = 100, busy = false;
  const end = () => { box.remove(); leave(true); history.replaceState(null, '', location.pathname + location.hash); };
  const stub = { ...casino, notify: () => {}, rpc: async () => ({ now: new Date().toISOString(), case: { until: new Date(Date.now() + 15 * 60000 - 1500).toISOString() } }) };
  const scene = c => playBackroom({ now: new Date().toISOString(), case: { id: `try-${Date.now()}`, seen: false, until: null, ...c } }, stub);
  const on = (id, fn) => box.querySelector(`[data-testid="bouncers-try-${id}"]`).addEventListener('click', async () => { if (busy || !W) return; busy = true; try { await fn(); } finally { busy = false; } });
  on('end', end);
  on('normal', () => { bet = 100; if (seen === 1 && ++calm >= 3) { seen = calm = v.mood = 0; line(SAID.cool[0]); } else line('A normal bet. Nobody cares.'); });
  on('double', async () => {
    bet *= 2; calm = 0;
    if (W.state !== 'look') { line(`${bet} chips. ${pick(SAID.snuck, bet / 100)}`); return; }
    seen++; v.mood = Math.min(2, seen); line(pick(SAID.seen, seen));
    if (seen < 2) return;
    await new Promise(r => setTimeout(r, 900));
    if (seen === 2) { box.hidden = true; await scene({ scene: 'warn', minutes: 0, told: { why: 'The bouncers saw that. You lose, you double the bet, right under their noses. Play a normal bet for a while, or at least wait until they look away.' } }); box.hidden = false; bet = 100; return; }
    leave(true);
    await scene({ scene: 'double', minutes: 15, taken: 0, told: { board: 'I will not double when I lose.', why: 'The bouncers warned you, and then they watched you do it again. For real this is 15 minutes off the tables. This one is pretend.' } });
    box.remove(); history.replaceState(null, '', location.pathname + location.hash); casino.say('That was the preview. Your chips and your record never moved.');
  });
  paint();
}
