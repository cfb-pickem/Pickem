// js/casino/arrest.js: THE BACK ROOM (Charlie, 2026-12-22): what happens when a player
// lets a bot play for them. An old mob movie, played for laughs: the fellas grab him
// off the floor, tie him to a chair under a swinging bulb and work him over (card
// shuffler, bot replays, chip shoes, a rubber mallet for the robot) until he signs a
// confession, then the house takes the chips and throws him out on the curb.
//
// The server holds the case (casino_arrests, migration 20261223040100): who, how much
// was seized, and the numbers counted from the play log. Everyone in the casino sees
// it once (casino_arrest().seen; watching it to the end calls casino_arrest_seen), the
// player in it sees it as "you", after the door's human check and before he can bet
// (20261223140000: no pass, no scene, and no view recorded). Always skippable; the skip lands on the last card. An
// undone seizure takes the scene down with it.
// Play money, a cartoon, the house's stock guest: no likeness, no blood, nothing about
// anybody's real life. No em dashes.

import { cinematic } from './vegas.js';

const fmt = n => Number(n || 0).toLocaleString('en-US');
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const n = (v, one, many) => `${fmt(v)} ${Number(v) === 1 ? one : many}`;
const art = f => new URL(`../../img/cine/${f}.webp`, import.meta.url).href;

// The accomplice: a robot in the house's fake mustache.
export const ROBOT = `<svg viewBox="0 0 200 210" aria-hidden="true">
  <g stroke="#14100c" stroke-width="5" stroke-linejoin="round" stroke-linecap="round">
    <path d="M100 30V12" fill="none"/><circle cx="100" cy="10" r="7" fill="#b3372f"/>
    <rect x="86" y="128" width="28" height="28" fill="#7d868e"/>
    <path d="M44 210c0-46 22-62 56-62s56 16 56 62z" fill="#22262b"/>
    <path d="M84 150l16 22 16-22z" fill="#efe8d6"/><path d="M88 176l12-6 12 6-12 6z" fill="#8e2626"/>
    <rect x="40" y="30" width="120" height="104" rx="18" fill="#aeb6bd"/>
    <rect x="28" y="66" width="14" height="30" rx="5" fill="#7d868e"/><rect x="158" y="66" width="14" height="30" rx="5" fill="#7d868e"/>
    <rect x="54" y="52" width="92" height="34" rx="12" fill="#14181b"/>
    <path d="M100 98c-10-9-30-8-38 6 12 6 28 5 38-2 10 7 26 8 38 2-8-14-28-15-38-6z" fill="#2a1708"/>
    <path d="M80 120h40" fill="none"/>
  </g>
  <g class="cza-eyes" fill="#e8b84a"><rect x="68" y="62" width="16" height="13" rx="3"/><rect x="116" y="62" width="16" height="13" rx="3"/></g>
</svg>`;

const cctv = (cam, c) => `<div class="cza-cctv" aria-hidden="true"><i></i><span>CAM ${cam}</span><b>REC</b><em>${esc(c.start)}</em></div>`;

export function charges(a) {
  const c = a.charges || {};
  const out = [['Letting a robot do your losing',
    `A computer signed in as ${a.name} and played ${n(c.hands, 'hand', 'hands')} of blackjack and ${n(c.spins, 'slot spin', 'slot spins')} in ${n(c.minutes, 'minute', 'minutes')}.`]];
  if (Number(c.wagered) > 0) {
    out.push(['Reckless betting by machine', `${fmt(c.wagered)} Picky Bucks bet, ${fmt(c.returned)} came back. ${Number(c.returned) < Number(c.wagered)
      ? 'It bets exactly like its owner.' : 'Picky would like them back.'}`]);
  }
  if (Number(c.reloads) > 0) out.push(['Aggravated mooching', `${n(c.reloads, 'free reload', 'free reloads')} of 1,000, billed to the Players Club.`]);
  if (a.was_lord) out.push(['Conduct unbecoming a Lord', 'Was wearing the crown at the time.']);
  return out;
}

// ---------- the back room, drawn (a 390 x 700 stage; walls and floor run off both sides) ----------
const INK = '#120a1e', SUIT = '#1d0f38', SKIN = '#f3b184';
const room = (body, { lamp = true, floor = 500 } = {}) => `<div class="cza-room"><svg viewBox="0 0 390 700" aria-hidden="true">
  <rect x="-1500" y="-900" width="3400" height="${900 + floor}" fill="#2a2140"/>
  <g stroke="#1f1833" stroke-width="3" fill="none">${Array.from({ length: 13 }, (_, i) => `<path d="M-1500 ${i * 42 - 20}H1900"/>${Array.from({ length: 11 }, (__, k) => `<path d="M${-160 + k * 72 + (i % 2) * 36} ${i * 42 - 20}v42"/>`).join('')}`).join('')}</g>
  <rect x="-1500" y="${floor}" width="3400" height="1200" fill="#191228"/><rect x="-1500" y="${floor}" width="3400" height="5" fill="#0f0a19"/>
  ${lamp ? '<ellipse cx="195" cy="560" rx="230" ry="46" fill="#3a2c45"/>' : ''}${body}
  ${lamp ? `<g class="cza-lamp"><path d="M195 -900V88" stroke="#0b0713" stroke-width="4"/><path d="M178 112L-40 760H430L212 112z" fill="#ffe2a0" opacity=".13"/>
    <path d="M160 112q6-30 35-30t35 30z" fill="#38503f" stroke="${INK}" stroke-width="4"/><circle cx="195" cy="116" r="10" fill="#ffe9b8" stroke="${INK}" stroke-width="3"/></g>` : ''}</svg></div>`;
const goon = (x, y, h, flip = false, cls = '') => `<g class="${cls}"><image href="${art('guard')}" width="${h * 321 / 460}" height="${h}" transform="translate(${x} ${y})${flip ? ` translate(${h * 321 / 460} 0) scale(-1 1)` : ''}"/></g>`;
// The guest from the chest up (the house's stock guest, crop of its 221 x 460 sprite).
const bust = (x, y, s, bottom = 262) => `<svg x="${x}" y="${y}" width="${160 * s}" height="${bottom * s}" viewBox="30 0 160 ${bottom}"><image href="${art('guest')}" width="221" height="460"/></svg>`;
const sweat = pts => pts.map(([x, y], i) => `<path class="cza-drop" style="--i:${i}" d="M${x} ${y}q-6 9 0 13 6-4 0-13z" fill="#9fd4ec" stroke="${INK}" stroke-width="1.5"/>`).join('');
// Tied to a chair.
const tied = (x, y, s) => `<g transform="translate(${x} ${y}) scale(${s})"><g class="cza-shake">
  <g fill="#6b4426" stroke="${INK}" stroke-width="4" stroke-linejoin="round"><path d="M20 118h122v16H20zM22 134h13v240H22zM127 134h13v240h-13z"/></g>
  ${bust(0, 0, 1)}
  <g fill="${SUIT}" stroke="${INK}" stroke-width="4" stroke-linejoin="round"><path d="M34 272h32l-3 92H38zM98 272h32l-4 92h-25z"/><path d="M26 236h112q9 22 0 48H26q-9-26 0-48z"/></g>
  <path d="M82 246v36" stroke="${INK}" stroke-width="3"/>
  <g fill="#0b0713" stroke="${INK}" stroke-width="3"><ellipse cx="46" cy="370" rx="22" ry="10"/><ellipse cx="118" cy="370" rx="22" ry="10"/></g>
  <g fill="none" stroke-linecap="round">${[158, 176, 194].map(v => `<path d="M22 ${v}q62 15 116-2" stroke="${INK}" stroke-width="13"/><path d="M22 ${v}q62 15 116-2" stroke="#d8b06a" stroke-width="8"/>`).join('')}
    ${[[36, 330], [100, 330]].map(([a, b]) => `<path d="M${a} ${b}q14 6 27 0" stroke="${INK}" stroke-width="12"/><path d="M${a} ${b}q14 6 27 0" stroke="#d8b06a" stroke-width="7"/>`).join('')}</g>
  ${sweat([[42, 40], [136, 26], [140, 62]])}</g></g>`;
const said = (x, y, w, text) => `<g class="cza-said"><path d="M${x} ${y}h${w}v34h-${w - 34}l-14 16-2-16h-18z" fill="#efe8d6" stroke="${INK}" stroke-width="3" stroke-linejoin="round"/>
  <text x="${x + w / 2}" y="${y + 23}" text-anchor="middle" font-size="16">${esc(text)}</text></g>`;
const chip = (x, y, i) => `<g transform="translate(${x} ${y})"><ellipse cy="4" rx="17" ry="8" fill="${INK}"/><ellipse rx="17" ry="8" fill="${['#b3372f', '#efe8d6', '#2f5fa8', '#2f7a4d'][i % 4]}" stroke="${INK}" stroke-width="2"/><ellipse rx="9" ry="4" fill="none" stroke="${i % 4 === 1 ? '#b3372f' : '#efe8d6'}" stroke-width="2" stroke-dasharray="4 3"/></g>`;

const THE_ROOM = () => room(`${goon(-62, 170, 370)}${tied(112, 190, 1)}${goon(212, 186, 370, true)}`);

const SHUFFLER = () => room(`${goon(-70, 120, 400)}${bust(214, 150, 1.12)}${sweat([[262, 190], [374, 176], [368, 216]])}
  <rect x="-1500" y="430" width="3400" height="900" fill="#1f6a45"/><rect x="-1500" y="424" width="3400" height="14" fill="#6b4426" stroke="${INK}" stroke-width="3"/>
  <g class="cza-hum"><path d="M84 400h222l16 128H68z" fill="#22262b" stroke="${INK}" stroke-width="5" stroke-linejoin="round"/><rect x="116" y="392" width="158" height="18" rx="5" fill="#0a0c0e" stroke="${INK}" stroke-width="4"/>
    <rect x="100" y="436" width="190" height="56" rx="5" fill="#efe8d6" stroke="${INK}" stroke-width="3"/><text x="195" y="459" text-anchor="middle" font-size="17">SHUFFLE-O-MATIC</text><text x="195" y="481" text-anchor="middle" font-size="13" fill="#8e2626">KEEP FINGERS CLEAR</text></g>
  ${[0, 1, 2, 3, 4, 5].map(i => `<g class="cza-card" style="--i:${i};--x:${i % 2 ? 46 : -46}px"><rect x="175" y="350" width="40" height="54" rx="4" fill="#efe8d6" stroke="${INK}" stroke-width="2.5"/><text x="195" y="384" text-anchor="middle" font-size="20" fill="${i % 2 ? '#8e2626' : INK}">${['A', 'K', '6', 'J', '9', 'Q'][i]}</text></g>`).join('')}
  <g class="cza-reach"><path d="M392 330L238 262l-14 40 150 90z" fill="${SUIT}" stroke="${INK}" stroke-width="4" stroke-linejoin="round"/>
    <path d="M240 258l-22-6-16 46 22 10z" fill="#fff" stroke="${INK}" stroke-width="4" stroke-linejoin="round"/>
    <g fill="${SKIN}" stroke="${INK}" stroke-width="4" stroke-linejoin="round">${[0, 1, 2, 3].map(i => `<rect class="cza-finger" style="--i:${i}" x="${163 + i * 14}" y="296" width="15" height="${[38, 46, 48, 40][i]}" rx="7.5"/>`).join('')}<path d="M162 268q26-22 56-10l-4 50q-28 10-52 0z"/><path d="M164 276q-20 4-20 22 8 8 20-2z"/></g>
    <path d="M-80 214L166 232v44L-80 292z" fill="#0b0618" stroke="${INK}" stroke-width="4"/><rect x="160" y="228" width="14" height="52" fill="#fff" stroke="${INK}" stroke-width="4"/>
    <g fill="#f0a274" stroke="${INK}" stroke-width="4"><rect x="172" y="224" width="58" height="60" rx="20"/><path d="M190 226v24M206 226v26" fill="none"/></g></g>`, { lamp: false });

const replay = c => {
  const hands = Math.max(1, Math.min(60, Number(c.hands) || 1)), show = Math.min(hands, 14);
  const back = (x, s) => `<g transform="translate(${x} 700) scale(${s})" fill="#0b0713" stroke="#41305e" stroke-width="3"><path d="M-110 60q-6-150 60-172h100q66 22 60 172z"/><path d="M-40-100q-12-86 40-88t40 88z"/></g>`;
  const down = Number(c.wagered) - Number(c.returned);
  return room(`<path d="M60 160h270v200H60z" fill="#3b2a1d" stroke="${INK}" stroke-width="6"/><path d="M150 160L110 96M240 160l44-66" stroke="${INK}" stroke-width="5"/>
  <rect x="78" y="178" width="234" height="164" rx="16" fill="#1f6a45" stroke="${INK}" stroke-width="6"/>
  <path d="M78 350L-60 700H450L312 350z" fill="#8fd0a8" opacity=".12"/>
  <g transform="translate(222 230) scale(.42)">${ROBOT.replace(/<\/?svg[^>]*>/g, '')}</g>
  ${['K', '6', '9'].map((t, i) => `<g class="cza-deal" style="--i:${i}"><rect x="${100 + i * 34}" y="240" width="44" height="60" rx="5" fill="#efe8d6" stroke="${INK}" stroke-width="3"/><text x="${122 + i * 34}" y="279" text-anchor="middle" font-size="24">${t}</text></g>`).join('')}
  <rect x="80" y="180" width="230" height="32" rx="12" fill="#0b1510"/><text x="94" y="202" font-size="15" fill="#efe8d6">BOT CAM</text>
  <g class="cza-count" style="--n:${show}">${Array.from({ length: show }, (_, i) => `<text class="cza-hand" style="--i:${i}" x="298" y="202" text-anchor="end" font-size="15" fill="#e8b84a">HAND ${i + 1} OF ${hands}</text>`).join('')}</g>
  ${down > 0 ? `<text x="195" y="330" text-anchor="middle" font-size="17" fill="#efe8d6">DOWN ${fmt(down)}</text>` : ''}
  <path d="M100 366h190v14H100z" fill="#22262b" stroke="${INK}" stroke-width="4"/><path d="M120 380v150M270 380v150" stroke="${INK}" stroke-width="8"/>
  ${back(20, .95)}${back(370, .95)}
  <g class="cza-shake"><g fill="#6b4426" stroke="${INK}" stroke-width="5"><path d="M130 560h130v20H130zM134 580h14v160h-14zM242 580h14v160h-14z"/></g><path d="M146 700q0-74 49-74t49 74z" fill="${SUIT}" stroke="${INK}" stroke-width="4"/>
    <path d="M158 566q-8-66 38-68 46 2 38 68-10 50-38 52-28-2-38-52z" fill="#6b2f1c" stroke="${INK}" stroke-width="4"/><path d="M158 566q-14-6-10 10 4 12 14 10M234 566q14-6 10 10-4 12-14 10" fill="${SKIN}" stroke="${INK}" stroke-width="4"/>
    <path d="M330 640Q300 520 226 502" fill="none" stroke="#0b0713" stroke-width="42" stroke-linecap="round"/><path d="M174 494q22-26 56-10 18 12 6 30-14 12-32 6-24 2-34-8z" fill="#f0a274" stroke="${INK}" stroke-width="4"/></g>`, { lamp: false });
};

const SHOES = () => room(`<g class="cza-shake">${[142, 206].map(x => `<path d="M${x} -40h42l-4 500h-34z" fill="${SUIT}" stroke="${INK}" stroke-width="4"/>`).join('')}<path d="M136 250q60 16 118 0" stroke="${INK}" stroke-width="16" fill="none"/><path d="M136 250q60 16 118 0" stroke="#d8b06a" stroke-width="10" fill="none"/></g>
  ${Array.from({ length: 9 }, (_, i) => `<g class="cza-pour" style="--i:${i}">${chip(100 + (i * 53) % 190, 420, i)}</g>`).join('')}
  ${Array.from({ length: 21 }, (_, i) => chip(100 + (i % 7) * 32 + (Math.floor(i / 7) % 2) * 9, 436 + Math.floor(i / 7) * 9, i * 3 + Math.floor(i / 7))).join('')}
  <path d="M72 452h246l-22 118H94z" fill="#7d868e" stroke="${INK}" stroke-width="5" stroke-linejoin="round"/><path d="M68 446h254v14H68z" fill="#aeb6bd" stroke="${INK}" stroke-width="4"/><path d="M84 490h222M88 540h212" stroke="#5e666d" stroke-width="4"/>
  <rect x="136" y="498" width="118" height="32" rx="3" fill="#efe8d6" stroke="${INK}" stroke-width="3"/><text x="195" y="520" text-anchor="middle" font-size="16">SIZE 11 CLAY</text>`, { lamp: false, floor: 540 });

const MALLET = () => room(`${tied(-34, 236, .86)}${said(14, 178, 146, 'NOT THE ROBOT!')}
  <path d="M168 452h140l12 100h-20l-8-70H184l-8 70h-20z" fill="#6b4426" stroke="${INK}" stroke-width="5" stroke-linejoin="round"/>
  <g class="cza-squash"><svg x="172" y="292" width="132" height="162" viewBox="22 0 156 212" preserveAspectRatio="none">${ROBOT.replace(/<\/?svg[^>]*>/g, '')}</svg></g>
  <g class="cza-bonk"><path d="M238 214l20 34 36-22-4 42 44 2-34 28 24 34-44-6-10 40-28-32-32 26 4-42-42-4 34-26-20-36 40 6z" fill="#e8b84a" stroke="${INK}" stroke-width="4" stroke-linejoin="round"/><text x="244" y="292" text-anchor="middle" font-size="30" fill="#8e2626">BONK</text></g>
  ${[[-90, -120], [-50, -170], [60, -160], [100, -90], [-110, -40], [118, -30]].map(([x, y], i) => `<g class="cza-bolt" style="--x:${x}px;--y:${y}px"><path d="M230 380h16v8h-4v18h-8v-18h-4z" fill="#aeb6bd" stroke="${INK}" stroke-width="2.5" transform="rotate(${i * 57} 238 392)"/></g>`).join('')}
  <g class="cza-mallet"><rect x="236" y="336" width="190" height="16" rx="6" fill="#b98a52" stroke="${INK}" stroke-width="4"/><rect x="196" y="292" width="76" height="104" rx="12" fill="#b3372f" stroke="${INK}" stroke-width="5"/><text transform="translate(241 344) rotate(-90)" text-anchor="middle" font-size="17" fill="#efe8d6">RUBBER</text>
    <path d="M362 320h260v52H362z" fill="#0b0618" stroke="${INK}" stroke-width="4"/><rect x="340" y="318" width="44" height="54" rx="18" fill="#f0a274" stroke="${INK}" stroke-width="4"/></g>`);

const sheet = a => `${room(`${goon(-90, 210, 370)}${goon(240, 210, 370, true)}`)}<div class="cza-sheet" data-testid="arrest-charges">
  <p class="cza-k">Statement given freely, in a chair</p>
  <h2>I, ${esc(a.name)}, confess</h2>
  <ol>${charges(a).map(([t, d], i) => `<li style="--i:${i}"><b>${esc(t)}</b><span>${esc(d)}</span></li>`).join('')}</ol>
  <div class="cza-stamp" style="--i:${charges(a).length}">${a.is_me ? 'You sang' : 'He sang'}</div>
  <p class="cza-k cza-sig">Witnessed by two very large gentlemen</p></div>`;

const plaster = '<g stroke="#120a1e" stroke-width="2"><path d="M96 14q10-16 22-2z" fill="#e4776a"/><path d="M70 84l26-9 4 11-26 9z" fill="#e8c9a0"/><path d="M83 80l4 11" fill="none"/></g>';
const mugshot = a => {
  const d = new Date(a.at);
  const day = Number.isNaN(d.getTime()) ? '' : new Intl.DateTimeFormat('en-US', { timeZone: 'America/Chicago', month: '2-digit', day: '2-digit', year: '2-digit' }).format(d).replace(/\//g, '-');
  return `${room('', { floor: 560 })}<div class="cza-mug" data-testid="arrest-mugshot">
    <div class="cza-shots"><figure><div class="cza-shot"><svg class="cza-guest" viewBox="40 -14 130 163" aria-hidden="true"><image href="${art('guest')}" width="221" height="460"/>${plaster}</svg></div><figcaption>${esc(a.name)}</figcaption></figure>
      <figure><div class="cza-shot cza-flat">${ROBOT.replace('<svg ', '<svg preserveAspectRatio="none" ')}</div><figcaption>The robot, after</figcaption></figure></div>
    <div class="cza-board"><b>${esc(a.name)}</b><span>Bot play</span><span>No. ${String(a.id).padStart(4, '0')}</span><span>${esc(day)}</span></div></div>`;
};

export function scenes(a) {
  const c = a.charges || {};
  const me = a.is_me, who = me ? 'you' : a.name;
  return [
    { id: 'chair', clip: 'table', ms: 5200, cam: 'push', html: () => `${cctv(7, c)}<div class="cza-bot">${ROBOT}</div>`,
      cap: () => (me ? `${c.day}, ${c.start}. Your chair. That is not you.` : `${c.day}, ${c.start}. ${a.name}'s chair. That is not ${a.name}.`),
      names: { name: { text: () => String(a.name).toUpperCase(), size: 10 } } },
    { id: 'floor', clip: 'undercover', ms: 4600, cam: 'pan', html: () => cctv(2, c),
      cap: () => `${n(c.hands, 'hand', 'hands')}, ${n(c.spins, 'spin', 'spins')}, zero bathroom breaks. Picky puts down his drink. "Fellas."` },
    { id: 'grab', clip: 'escort', ms: 3800, cam: 'pan', cap: () => `The fellas help ${who} up. The feet do not touch the floor.` },
    { id: 'room', art: true, ms: 5600, html: () => `${THE_ROOM()}<p class="cza-credit"><b>The Back Room</b>A Picky Pictures play-money production</p>`, cap: () => 'The back room. One bulb, one chair, no comps. "Picky says you got a friend who plays cards for you."' },
    { id: 'shuffler', art: true, ms: 5600, html: SHUFFLER, cap: () => '"Funny thing about this machine. It can\'t tell a finger from a face card. So. Whose robot?"' },
    { id: 'tv', art: true, ms: 5800, html: () => replay(c), cap: () => `Still nothing. So ${who} ${me ? 'watch' : 'watches'} the robot's ${n(c.hands, 'hand', 'hands')} back to back. Then again, with commentary.` },
    { id: 'shoes', art: true, ms: 5000, html: SHOES, cap: () => 'Next, a fitting for clay shoes. One-dollar chips. Picky isn\'t made of money.' },
    { id: 'mallet', art: true, ms: 5200, html: MALLET, cap: () => 'Then they bring out the robot, and the mallet.' },
    { id: 'confession', art: true, hold: true, ms: 4600, html: () => sheet(a) },
    { id: 'seized', clip: 'crown', ms: 5600, cam: 'push',
      html: () => `<div class="cza-take"><small>The house takes</small><b data-testid="arrest-seized">${fmt(a.seized)}</b><small>Picky Bucks${a.was_lord ? ' and one crown' : ''}</small></div>`,
      cap: () => (Number(a.seized) > 0 ? 'Every last chip. Picky counts it twice, for fun.' : 'Picky turned out the pockets. Lint. He took the lint.') },
    { id: 'toss', ms: 3800, cam: 'push', cap: () => 'Out the side door. "Next time, lose it yourself."' },
    { id: 'mugshot', art: true, hold: true, ms: 4000, html: () => mugshot(a) },
  ];
}

const CSS = `
.cza-cctv{position:absolute;inset:max(4rem,calc(env(safe-area-inset-top) + 3.6rem)) 1rem auto;z-index:2;display:flex;gap:.6rem;align-items:center;font:500 .78rem/1 'Oswald',sans-serif;
  letter-spacing:.1em;color:var(--cz-ivory,#efe8d6);text-shadow:0 1px 1px #000}
.cza-cctv i{width:.6rem;height:.6rem;border-radius:50%;background:#d23b32;animation:czaRec 1.2s steps(2,jump-none) infinite}
.cza-cctv em{margin-left:auto;font-style:normal;font-variant-numeric:tabular-nums}
@keyframes czaRec{from{opacity:1}to{opacity:.15}}
.cza-bot{position:absolute;left:50%;top:18%;z-index:1;width:min(46vw,15rem);transform:translateX(-50%);animation:czaBob 2.4s ease-in-out infinite alternate}
.cza-bot svg,.cza-shot svg{display:block;width:100%;height:auto}
@keyframes czaBob{to{transform:translateX(-50%) translateY(6px)}}
.cza-eyes{animation:czaScan 1.8s ease-in-out infinite alternate}
@keyframes czaScan{from{transform:translateX(-6px)}to{transform:translateX(6px)}}
.cza-sheet{position:absolute;left:50%;top:50%;z-index:2;width:min(calc(100% - 2rem),25rem);transform:translate(-50%,-56%);max-height:calc(100% - 11rem);overflow:auto;
  padding:1.1rem 1.1rem 1rem;border-radius:4px;background:#efe8d6;color:#1b1712;box-shadow:var(--cz-shadow,0 8px 24px rgba(0,0,0,.4))}
.cza-sheet h2{margin:.2rem 0 .7rem;padding-bottom:.6rem;border-bottom:2px solid #1b1712;font:600 1.45rem/1.1 'Oswald',sans-serif;text-transform:uppercase;letter-spacing:.02em;overflow-wrap:anywhere}
.cza-k{margin:0;font:500 .68rem/1.3 'Oswald',sans-serif;letter-spacing:.1em;text-transform:uppercase;color:#5d5344}
.cza-sheet ol{margin:0;padding:0 0 0 1.2rem;display:grid;gap:.6rem}
.cza-sheet li{animation:czaLine .4s ease-out both;animation-delay:calc(.35s + var(--i) * .7s)}
.cza-sheet li b{display:block;font:600 1rem/1.2 'Oswald',sans-serif}
.cza-sheet li span{font:400 .9rem/1.4 'Roboto',sans-serif}
.cza-stamp{position:relative;width:max-content;margin:.5rem 0 .7rem auto;padding:.15rem .7rem;border:3px solid #8e2626;border-radius:4px;color:#8e2626;font:600 1.6rem/1.1 'Oswald',sans-serif;
  letter-spacing:.08em;text-transform:uppercase;transform:rotate(-7deg);animation:czaStamp .3s cubic-bezier(.2,1.6,.35,1) both;animation-delay:calc(.45s + var(--i) * .7s)}
@keyframes czaLine{from{opacity:0;transform:translateY(8px)}to{opacity:1;transform:none}}
@keyframes czaStamp{from{opacity:0;transform:rotate(-7deg) scale(2.6)}to{opacity:1;transform:rotate(-7deg) scale(1)}}
.cza-take{position:absolute;left:0;right:0;top:15%;z-index:2;text-align:center;color:var(--cz-ivory,#efe8d6);text-shadow:0 2px 3px rgba(0,0,0,.85)}
.cza-take small{display:block;font:500 1rem/1.3 'Oswald',sans-serif;letter-spacing:.1em;text-transform:uppercase}
.cza-take b{display:block;font:600 clamp(3rem,17vw,5.5rem)/1.05 'Oswald',sans-serif;font-variant-numeric:tabular-nums;color:var(--cz-brass-hi,#dfbd6e);animation:czaSlam .4s cubic-bezier(.2,1.6,.35,1) .9s both}
@keyframes czaSlam{from{opacity:0;transform:scale(2.4)}to{opacity:1;transform:none}}
.cza-mug{position:absolute;left:50%;top:50%;z-index:2;width:min(calc(100% - 2rem),23rem);transform:translate(-50%,-66%);padding:.75rem;border-radius:4px;background:#efe8d6;color:#1b1712;box-shadow:var(--cz-shadow,0 8px 24px rgba(0,0,0,.4))}
.cza-shots{display:grid;grid-template-columns:1fr 1fr;gap:.5rem}
.cza-shots figure{margin:0}
.cza-shot{position:relative;aspect-ratio:4/5;overflow:hidden;display:grid;place-items:end center;background:repeating-linear-gradient(#c9c2b2 0 11%,#a79f8d 11% calc(11% + 2px))}
.cza-shot svg{width:88%}
.cza-guest{width:100%!important;height:100%!important}
.cza-shots .cza-flat svg{width:116%;height:36%}
.cza-room{position:absolute;inset:0;overflow:hidden;background:#191228}
.cza-room>svg{display:block;width:100%;height:100%;overflow:visible}
.cza-credit{position:absolute;left:1rem;top:max(4rem,calc(env(safe-area-inset-top) + 3.6rem));margin:0;font:400 .72rem/1.35 'Roboto',sans-serif;color:var(--cz-ivory,#efe8d6);max-width:8.5rem}
.cza-credit b{display:block;font:600 1.05rem/1.2 'Oswald',sans-serif;letter-spacing:.04em;text-transform:uppercase}
.cza-room text{font-family:'Oswald',sans-serif;font-weight:600;letter-spacing:.03em}
.cza-room g{transform-box:view-box}
.cza-lamp{transform-origin:195px -120px;animation:czaSwing 2.6s ease-in-out infinite alternate}
@keyframes czaSwing{from{transform:rotate(-9deg)}to{transform:rotate(9deg)}}
.cza-shake{animation:czaShake .16s linear infinite alternate}
@keyframes czaShake{from{transform:translateX(-1.2px)}to{transform:translateX(1.2px)}}
.cza-drop{animation:czaDrop 1.3s ease-in infinite;animation-delay:calc(var(--i) * .4s)}
@keyframes czaDrop{from{transform:none;opacity:1}to{transform:translateY(34px);opacity:0}}
.cza-hum{animation:czaShake .07s linear infinite alternate}
.cza-card{animation:czaRiffle .72s ease-in infinite;animation-delay:calc(var(--i) * .12s)}
@keyframes czaRiffle{from{transform:translate(var(--x),-46px);opacity:1}80%{transform:translate(0,14px);opacity:1}to{transform:translate(0,40px);opacity:0}}
.cza-reach{animation:czaReach 2.8s ease-in-out infinite}
@keyframes czaReach{0%,100%{transform:translateY(-34px)}55%{transform:translateY(8px)}64%{transform:translateY(-24px)}}
.cza-finger{animation:czaWig .22s ease-in-out infinite alternate;animation-delay:calc(var(--i) * -.09s)}
@keyframes czaWig{to{transform:translateY(-7px)}}
.cza-deal{animation:czaDeal 1.2s ease-out infinite;animation-delay:calc(var(--i) * .16s)}
@keyframes czaDeal{0%{transform:translate(60px,-60px);opacity:0}25%,85%{transform:none;opacity:1}100%{opacity:0}}
.cza-hand{opacity:0;animation:czaHand calc(5s / var(--n)) steps(1) forwards;animation-delay:calc(var(--i) * 5s / var(--n))}
.cza-hand:last-child{opacity:1;animation:czaLast .01s both;animation-delay:calc(var(--i) * 5s / var(--n))}
@keyframes czaHand{from{opacity:1}to{opacity:0}}
@keyframes czaLast{from{opacity:0}to{opacity:1}}
.cza-pour{animation:czaPour .9s ease-in infinite;animation-delay:calc(var(--i) * .1s)}
@keyframes czaPour{from{transform:translateY(-440px)}to{transform:translateY(16px)}}
.cza-mallet{transform-origin:520px 350px;animation:czaMallet 5s both}
@keyframes czaMallet{0%{transform:rotate(0)}14%{transform:rotate(52deg)}30%{transform:rotate(56deg);animation-timing-function:cubic-bezier(.7,0,1,.6)}36%,42%{transform:rotate(-7deg)}56%{transform:rotate(48deg)}62%{transform:rotate(52deg);animation-timing-function:cubic-bezier(.7,0,1,.6)}67%,100%{transform:rotate(-11deg)}}
.cza-squash{transform-origin:238px 454px;animation:czaSquash 5s both;transform:scale(1.35,.36)}
@keyframes czaSquash{0%,35%{transform:none}37%{transform:scale(1.25,.5)}48%,66%{transform:scale(1.14,.66)}68%,100%{transform:scale(1.35,.36)}}
.cza-bonk{transform-origin:244px 284px;animation:czaBonk 5s both}
@keyframes czaBonk{0%,35%{opacity:0;transform:scale(.3)}38%,48%{opacity:1;transform:translateY(-90px) scale(1)}52%,66%{opacity:0;transform:scale(.3)}69%,100%{opacity:1;transform:translateY(-90px) scale(1.12) rotate(-6deg)}}
.cza-bolt{animation:czaBolt 5s ease-out both}
@keyframes czaBolt{0%,35%{opacity:0;transform:none}36%{opacity:1;transform:none}60%{opacity:1;transform:translate(var(--x),var(--y)) rotate(20deg)}80%,100%{opacity:0;transform:translate(calc(var(--x) * 1.3),120px) rotate(60deg)}}
.cza-said{animation:czaLine .3s .5s ease-out both}
.is-still .cza-room *,.is-still .cza-eyes{animation:none!important}
.cza-shots figcaption{margin-top:.3rem;font:500 .8rem/1.2 'Oswald',sans-serif;letter-spacing:.06em;text-transform:uppercase;overflow-wrap:anywhere;text-align:center}
.cza-board{display:grid;grid-template-columns:repeat(3,auto);justify-content:space-between;gap:.1rem .6rem;margin-top:.6rem;padding:.5rem .7rem;background:#14181b;color:#efe8d6;font:500 .82rem/1.3 'Oswald',sans-serif;letter-spacing:.06em;text-transform:uppercase}
.cza-board b{grid-column:1/-1;font-weight:600;font-size:1.25rem;overflow-wrap:anywhere}
.cza-out{margin:0;max-width:24rem;text-align:center;font:400 .95rem/1.45 'Roboto',sans-serif;color:var(--cz-ivory,#efe8d6)}
@media (max-height:620px){.cza-shot{aspect-ratio:1}.cza-mug{width:min(calc(100% - 2rem),17rem)}}
`;

// Plays the case if this player hasn't watched it. Resolves when it's over (or right
// away), so the shell can hold the crown, the bail form and the chest behind it.
export function playArrest(a, casino) {
  if (!a || a.seen) return Promise.resolve(false);
  if (!document.getElementById('casino-arrest-css')) {
    const s = document.createElement('style');
    s.id = 'casino-arrest-css';
    s.textContent = CSS;
    document.head.appendChild(s);
  }
  return new Promise(resolve => {
    let told = null;   // the server knows he's watched it: his next bet waits on that
    cinematic({
      key: `cz-cine-arrest-${a.id}`, scenes: scenes(a), ctx: { name: a.name }, skippable: true,
      onHold: (id, me) => {
        if (id === 'confession') {
          me.ui.innerHTML = '<button type="button" class="cv-gold-btn" data-testid="arrest-next">Take the chips</button>';
          me.ui.querySelector('button').addEventListener('click', () => me.next(), { once: true });
          return;
        }
        told = casino.rpc('casino_arrest_seen', { p_id: a.id }).catch(() => { /* plays again next visit */ });
        me.el.querySelector('.cv-skip').hidden = true;
        me.ui.innerHTML = `<p class="cza-out" data-testid="arrest-out">${a.is_me
          ? `The house kept your ${fmt(a.seized)} Picky Bucks. Your picks and your spot in the pool are safe. So are your fingers. Start over the usual way: certify the statement, get 1,000.`
          : 'New house rule: Picky checks that everyone betting is a person. Losing is a privilege. Do it yourself.'}</p>
          <button type="button" class="cv-gold-btn" data-testid="arrest-done">${a.is_me ? 'Limp back in' : 'Back to losing'}</button>`;
        me.ui.querySelector('button').addEventListener('click', () => me.finish(), { once: true });
      },
      onDone: () => {
        casino.say(a.is_me ? 'No hard feelings. The robot tipped better.' : `${a.name} sent a robot to lose for him. The robot went first.`);
        if (a.is_me && told) told.then(() => resolve(true)); else resolve(true);
      },
    });
  });
}
