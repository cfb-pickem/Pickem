// js/casino/diamond.js: DIAMOND TIERS, the casino's easter egg (Charlie, 2026-12-12).
//
// Chuck P refills (casino_wallets.broke_grants, counted in Postgres) unlock two
// tiers, set in ONE place on the server (casino_tiers() in migration
// 20261212080000_casino_diamond_lord.sql) and sent down as diamond.tiers:
//   Diamond        225 refills: 5% better odds, one-tap reload, Diamond flair.
//   Black Diamond  500 refills: 10% better odds (not stacked), everything Diamond
//                  gets, the High Roller Room (no max bet), darker premium flair.
// The odds are real and server-side (casino_apply folds the bonus into the
// payout). This module is only the show:
//
//   reveal     a full-screen takeover per tier, once each (casino_diamond_seen
//              stamps it when they close it): the gem lands over a rendered room,
//              one burst of shards, the perks revealed one at a time, what the next tier brings, a
//              chime if they've touched the page (and haven't muted the slots),
//              a buzz on phones. Black Diamond's is bigger; the Lord's coronation
//              (coronation.js) is bigger still.
//   benefits   tapping the member chip (or your own badge on the Leaderboard)
//              opens "Your Diamond Benefits" any time.
//   flair      body.cz-diamond (+ body.cz-black): a brass hairline on the header, a member
//              title, and the instant reload: the broke modal's button IS the
//              certification statement; one tap certifies it (casino_broke_tap,
//              Diamonds only on the server), no typing.
//   bonus      a routine balance tick when a win paid the tier's extra (diamond.last_bonus).
//   table      every other player at a shared table gets a short "A Diamond
//              member has joined" moment (casino_table_diamonds, polled while a
//              table game is open).
//
// Everything honors prefers-reduced-motion. No em dashes in any copy.

// The reload statement: Chuck P's until a new Lord is crowned (the server sends the current one).
export const PHRASE = 'Chuck P is the smartest CFB Genius I have ever met';
let phrase = PHRASE;
export function setPhrase(p) { if (p) phrase = p; document.querySelectorAll('[data-diamond-phrase]').forEach(e => { e.textContent = phrase; }); }
export const REVEAL_TITLE = 'Congrats! You have unlocked Diamond Tier';
export const BLACK_TITLE = 'Congrats! You have unlocked Black Diamond Tier';
const DEFAULT_TIERS = [{ key: 'diamond', name: 'Diamond', at: 225, pct: 5 }, { key: 'black', name: 'Black Diamond', at: 500, pct: 10 }];
export const oddsText = pct => `Every win at Blackjack, Slots, Video Poker and the Races pays you ${pct}% more. Hold'em is you against other players, so it stays fair.`;
const tiersOf = d => (d && Array.isArray(d.tiers) && d.tiers.length ? d.tiers : DEFAULT_TIERS);
const tierOf = (d, key) => tiersOf(d).find(t => t.key === key) || DEFAULT_TIERS.find(t => t.key === key);

import { FX, shake as fxShake } from './fx.js';
import { every as beat } from './pulse.js';
import { backdropClip } from './vegas.js';

const reduced = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const fmt = n => Number(n || 0).toLocaleString('en-US');

const DIAMOND_SVG = `
<svg viewBox="0 0 200 170" width="100%" height="100%" aria-hidden="true">
  <defs>
    <linearGradient id="czdG1" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#ffffff"/><stop offset="1" stop-color="#a5f3fc"/></linearGradient>
    <linearGradient id="czdG2" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#67e8f9"/><stop offset="1" stop-color="#3b82f6"/></linearGradient>
    <linearGradient id="czdG3" x1="1" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#e9d5ff"/><stop offset="1" stop-color="#818cf8"/></linearGradient>
  </defs>
  <g stroke="rgba(255,255,255,.75)" stroke-width="1.2" stroke-linejoin="round">
    <polygon points="5,55 45,10 50,55" fill="#bae6fd"/>
    <polygon points="45,10 80,10 50,55" fill="url(#czdG1)"/>
    <polygon points="50,55 80,10 100,55" fill="#7dd3fc"/>
    <polygon points="80,10 120,10 100,55" fill="#ffffff"/>
    <polygon points="100,55 120,10 150,55" fill="url(#czdG3)"/>
    <polygon points="120,10 155,10 150,55" fill="#cffafe"/>
    <polygon points="150,55 155,10 195,55" fill="#a5b4fc"/>
    <polygon points="5,55 50,55 100,165" fill="url(#czdG2)"/>
    <polygon points="50,55 100,55 100,165" fill="#a5f3fc"/>
    <polygon points="100,55 150,55 100,165" fill="url(#czdG3)"/>
    <polygon points="150,55 195,55 100,165" fill="#6366f1"/>
  </g>
</svg>`;

// Black Diamond: the same cut in obsidian with silver light and a gold edge.
const BLACK_SVG = DIAMOND_SVG
  .replace(/czd(G1|G2|G3)/g, 'czb$1')
  .replace('stroke="rgba(255,255,255,.75)"', 'stroke="rgba(240,199,94,.85)"')
  .replace('<stop offset="0" stop-color="#ffffff"/><stop offset="1" stop-color="#a5f3fc"/>', '<stop offset="0" stop-color="#e5e7eb"/><stop offset="1" stop-color="#1f2937"/>')
  .replace('<stop offset="0" stop-color="#67e8f9"/><stop offset="1" stop-color="#3b82f6"/>', '<stop offset="0" stop-color="#4b5563"/><stop offset="1" stop-color="#030712"/>')
  .replace('<stop offset="0" stop-color="#e9d5ff"/><stop offset="1" stop-color="#818cf8"/>', '<stop offset="0" stop-color="#9ca3af"/><stop offset="1" stop-color="#111827"/>')
  .replace('fill="#bae6fd"', 'fill="#374151"').replace('fill="#7dd3fc"', 'fill="#1f2937"').replace('fill="#ffffff"', 'fill="#d1d5db"')
  .replace('fill="#cffafe"', 'fill="#6b7280"').replace('fill="#a5b4fc"', 'fill="#111827"').replace('fill="#a5f3fc"', 'fill="#0b0f19"')
  .replace('fill="#6366f1"', 'fill="#030712"');
const gemSvg = key => (key === 'black' ? BLACK_SVG : DIAMOND_SVG);

const CSS = `
.czd-takeover{position:fixed;inset:0;z-index:300;display:flex;align-items:center;justify-content:center;padding:1rem;overflow:hidden;
  background:var(--cz-bg,#0c0f0d);animation:czdFade .45s ease-out both}
.czd-takeover.is-leaving{animation:czdFadeOut .4s ease-in forwards}
.czd-stage{position:relative;width:100%;max-width:27rem;max-height:calc(100dvh - 2rem);overflow-y:auto;text-align:center;padding:.25rem .25rem 1rem}
.czd-gem{position:relative;width:min(36vw,150px);aspect-ratio:200/170;margin:0 auto .5rem;animation:czdPop .9s cubic-bezier(.2,1.6,.4,1) both}
.czd-kicker{font:500 .72rem/1 'Oswald',sans-serif;letter-spacing:.12em;text-transform:uppercase;color:var(--cz-brass-hi,#dfbd6e);margin:.25rem 0 .5rem;
  animation:czdUp .5s ease-out .5s both}
.czd-title{font:600 clamp(1.4rem,6.4vw,1.9rem)/1.15 'Oswald',sans-serif;letter-spacing:.01em;margin:0 0 .5rem;color:var(--cz-ivory,#efe8d6);
  text-shadow:0 1px 1px rgba(0,0,0,.8);animation:czdUp .6s ease-out .7s both}
.czd-sub{color:var(--cz-ivory,#efe8d6);font-size:.95rem;line-height:1.45;margin:0 0 .75rem;text-shadow:0 1px 1px rgba(0,0,0,.8);animation:czdUp .5s ease-out 1s both}
.czd-perk{text-align:left;margin:.5rem 0;padding:.75rem 1rem;border-radius:var(--cz-r,10px);
  background:var(--cz-panel,#131815);border:1px solid var(--cz-line,rgba(233,222,193,.14));animation:czdPerk .5s ease-out both}
.czd-perk:nth-of-type(1){animation-delay:1.45s}.czd-perk:nth-of-type(2){animation-delay:2.15s}.czd-perk:nth-of-type(3){animation-delay:2.85s}.czd-perk:nth-of-type(4){animation-delay:3.55s}
.czd-perk h3{font:600 .9rem/1.2 'Oswald',sans-serif;letter-spacing:.08em;text-transform:uppercase;color:var(--cz-brass-hi,#dfbd6e);margin:0 0 .25rem}
.czd-perk p{color:var(--cz-ivory,#efe8d6);font-size:.88rem;line-height:1.4;margin:0}
.czd-phrase{margin-top:.5rem}
.czd-tap-preview{display:flex;flex-direction:column;gap:.25rem;width:100%;padding:.5rem .75rem;border-radius:var(--cz-r-sm,6px);text-align:center;
  color:#17130a;background:var(--cz-brass,#c9a24a)}
.czd-tap-preview small{font:500 .62rem/1 'Oswald',sans-serif;letter-spacing:.08em;text-transform:uppercase;opacity:.75}
.czd-tap-preview span{font:500 .95rem/1.3 'Oswald',sans-serif}
.czd-cta{margin-top:1rem;width:100%;min-height:50px;border-radius:var(--cz-r-sm,6px);border:0;cursor:pointer;
  font:600 1rem 'Oswald',sans-serif;letter-spacing:.08em;text-transform:uppercase;color:#17130a;background:var(--cz-brass,#c9a24a);
  animation:czdUp .5s ease-out 3.5s both}
.czd-cta:active{background:var(--cz-brass-lo,#a8863a)}
.czd-next{margin:.75rem 0 0;padding:.5rem .75rem;border-radius:var(--cz-r-sm,6px);border:1px solid var(--cz-line,rgba(233,222,193,.14));
  color:var(--cz-muted,#a29d8e);font-size:.86rem;line-height:1.4;animation:czdUp .5s ease-out 3.3s both}
.czd-next b{color:var(--cz-ivory,#efe8d6);font-weight:500}
/* Black Diamond: the same reveal, a bigger gem and a heavier landing */
.czb .czd-gem{width:min(44vw,180px);animation:czbSlam 1.1s cubic-bezier(.2,1.5,.35,1) both}
.czb .czd-title{color:var(--cz-brass-hi,#dfbd6e)}
.czb .czd-cta{animation-delay:4.2s}
.czb .czd-next{animation-delay:4s}
@keyframes czbSlam{0%{transform:scale(3) rotate(18deg);opacity:0}55%{opacity:1}70%{transform:scale(.92)}100%{transform:scale(1) rotate(0)}}

/* Your Diamond Benefits, any time */
.czd-card-wrap{position:fixed;inset:0;z-index:290;display:flex;align-items:center;justify-content:center;padding:1rem;background:rgba(0,0,0,.72);
  animation:czdFade .25s ease-out both}
.czd-card{position:relative;width:100%;max-width:25rem;max-height:calc(100dvh - 2rem);overflow-y:auto;border-radius:var(--cz-r,10px);padding:1rem;
  background:var(--cz-panel,#131815);border:1px solid var(--cz-line-strong,rgba(201,162,74,.6));box-shadow:var(--cz-shadow,0 8px 24px rgba(0,0,0,.4))}
.czd-card .czd-gem{width:72px;margin:0 auto .25rem;animation:none}
.czd-card h2{font:600 1.25rem/1.15 'Oswald',sans-serif;letter-spacing:.04em;text-transform:uppercase;text-align:center;margin:.25rem 0;color:var(--cz-ivory,#efe8d6)}
.czd-card .czd-card-sub{text-align:center;color:var(--cz-muted,#a29d8e);font-size:.84rem;margin:0 0 .5rem}
.czd-card .czd-perk{background:var(--cz-panel-2,#1a201c)}
.czd-card .czd-perk,.czd-card .czd-next,.czd-card .czd-cta{animation:none}
.czd-card-x{position:absolute;top:.25rem;right:.25rem;width:44px;height:44px;border:0;border-radius:50%;background:transparent;color:var(--cz-muted,#a29d8e);font-size:1.4rem;cursor:pointer}

/* the member title under the room name (the frame is just a brass hairline) */
body.cz-diamond .cz-hero{border-color:var(--cz-line-strong,rgba(201,162,74,.6))}
.czd-title-chip{display:none;align-items:center;gap:.25rem;margin-top:.25rem;padding:.1rem .35rem;border-radius:4px;width:max-content;max-width:100%;
  cursor:pointer;min-height:24px;-webkit-tap-highlight-color:transparent;background:transparent;border:1px solid var(--cz-line-strong,rgba(201,162,74,.6));
  font:500 .62rem/1.4 'Oswald',sans-serif;letter-spacing:.08em;text-transform:uppercase;color:var(--cz-brass-hi,#dfbd6e)}
body.cz-diamond .czd-title-chip{display:inline-flex}
.czd-title-chip::after{content:'›';margin-left:.15rem;font-size:.9rem;line-height:1}
@media (max-width:480px){
  body.cz-diamond .cz-hero{grid-template-areas:"picky title bal" "picky chip bal" "says says says";row-gap:.25rem}
  body.cz-diamond .cz-title{align-self:end}
  .czd-title-chip{grid-area:chip;align-self:start;margin-top:0}
}
/* the instant reload: for a Diamond the statement itself is the button, and the typing goes away */
.cz-tap-phrase{display:none;flex-direction:column;align-items:center;gap:.25rem;width:100%;margin:.75rem 0 .25rem;padding:.75rem 1rem;min-height:64px;
  border-radius:var(--cz-r-sm,6px);cursor:pointer;color:#17130a;border:0;background:var(--cz-brass,#c9a24a);-webkit-tap-highlight-color:transparent}
.cz-tap-phrase:active{background:var(--cz-brass-lo,#a8863a)}
.cz-tap-phrase:disabled{opacity:.6;cursor:wait}
.cz-tap-k{font:500 .66rem/1 'Oswald',sans-serif;letter-spacing:.08em;text-transform:uppercase;opacity:.75}
.cz-tap-s{font:500 1.02rem/1.3 'Oswald',sans-serif}
body.cz-diamond .cz-tap-phrase{display:flex}
body.cz-diamond #cz-broke .cz-phrase,body.cz-diamond #cz-broke textarea,body.cz-diamond #cz-broke-go,
body.cz-diamond #cz-broke label{display:none}
body.cz-diamond #cz-broke .cz-card{border-color:var(--cz-line-strong,rgba(201,162,74,.6))}
.czd-chip{position:fixed;z-index:320;width:26px;height:26px;border-radius:50%;pointer-events:none;border:3px dashed rgba(255,255,255,.8);
  box-shadow:0 2px 0 rgba(0,0,0,.4);animation:czdChip .75s cubic-bezier(.4,.1,.6,1) forwards}
@keyframes czdChip{to{transform:translate(var(--dx),var(--dy)) scale(.5) rotate(540deg);opacity:.2}}

/* a Diamond sits down at your table */
.czd-join{position:fixed;left:50%;top:max(.75rem,env(safe-area-inset-top));z-index:250;transform:translateX(-50%);
  width:max-content;max-width:calc(100vw - 1.5rem);padding:.5rem 1rem;border-radius:var(--cz-r,10px);color:var(--cz-ivory,#efe8d6);pointer-events:none;
  background:var(--cz-panel,#131815);border:1px solid var(--cz-line-strong,rgba(201,162,74,.6));box-shadow:var(--cz-shadow,0 8px 24px rgba(0,0,0,.4));
  animation:czdJoin 3.6s ease-in-out forwards}
.czd-join b{display:block;font:500 .7rem/1.2 'Oswald',sans-serif;letter-spacing:.08em;text-transform:uppercase;color:var(--cz-brass-hi,#dfbd6e)}
.czd-join span{display:block;font-size:.92rem;line-height:1.3;overflow-wrap:anywhere}

@media (max-height:760px){
  .czd-gem{width:min(28vw,120px);margin-bottom:.25rem}
  .czd-sub{font-size:.9rem;margin-bottom:.5rem}
  .czd-perk{margin:.4rem 0;padding:.5rem .75rem}
  .czd-perk p{font-size:.84rem}
}
@keyframes czdFade{from{opacity:0}to{opacity:1}}
@keyframes czdFadeOut{to{opacity:0}}
@keyframes czdPop{0%{transform:scale(.1) rotate(-25deg);opacity:0}60%{opacity:1}100%{transform:scale(1) rotate(0)}}
@keyframes czdUp{from{opacity:0;transform:translateY(12px)}to{opacity:1;transform:none}}
@keyframes czdPerk{from{opacity:0;transform:translateY(16px)}to{opacity:1;transform:none}}
@keyframes czdJoin{0%{opacity:0;transform:translate(-50%,-140%)}12%,82%{opacity:1;transform:translate(-50%,0)}100%{opacity:0;transform:translate(-50%,-140%)}}
@media (prefers-reduced-motion:reduce){
  .czd-takeover,.czd-gem,.czd-kicker,.czd-title,.czd-sub,.czd-perk,.czd-cta,.czd-join,.czd-next,.czd-card-wrap{animation:none!important}
  .czd-chip{display:none}
  .czd-join{opacity:1}
}
`;

function injectOnce() {
  if (document.getElementById('casino-diamond-css')) return;
  const s = document.createElement('style');
  s.id = 'casino-diamond-css';
  s.textContent = CSS;
  document.head.appendChild(s);
}

// A short bright chime, only after the player has touched the page and only if
// they haven't muted the slots. Best effort: failure is silence.
function chime() {
  try {
    if (localStorage.getItem('cfb-slots-sound') === '0') return;
    if (navigator.userActivation && !navigator.userActivation.hasBeenActive) return;
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return;
    const c = new AC();
    if (c.state === 'suspended') c.resume().catch(() => {});
    const out = c.createGain();
    out.gain.value = 0.16;
    out.connect(c.destination);
    const bell = (t, f, len, peak) => {
      const o = c.createOscillator(); const o2 = c.createOscillator(); const g = c.createGain();
      o.type = 'sine'; o2.type = 'triangle';
      o.frequency.value = f; o2.frequency.value = f * 2.01;
      g.gain.setValueAtTime(0.0001, t);
      g.gain.exponentialRampToValueAtTime(peak, t + 0.01);
      g.gain.exponentialRampToValueAtTime(0.0001, t + len);
      o.connect(g); o2.connect(g); g.connect(out);
      o.start(t); o2.start(t); o.stop(t + len + 0.05); o2.stop(t + len + 0.05);
    };
    const t = c.currentTime + 0.05;
    [1318.5, 1661.2, 1975.5, 2637].forEach((f, i) => bell(t + i * 0.08, f, 0.5, 0.5));
    [1318.5, 1661.2, 1975.5, 2637, 3322.4].forEach(f => bell(t + 0.42, f, 1.6, 0.32));
    for (let i = 0; i < 14; i++) bell(t + 0.6 + i * 0.07 + Math.random() * 0.04, 2600 + Math.random() * 2400, 0.25, 0.12);
    setTimeout(() => c.close().catch(() => {}), 3500);
  } catch (e) { /* silence */ }
}

function buzz(pattern) {
  try { if (navigator.vibrate && (!navigator.userActivation || navigator.userActivation.hasBeenActive)) navigator.vibrate(pattern); } catch (e) { /* no haptics */ }
}

const SHARD_COLORS = ['#ffffff', '#a5f3fc', '#67e8f9', '#c4b5fd', '#818cf8', '#e0f2fe', '#F0C75E'];
const BLACK_COLORS = ['#F0C75E', '#DAA520', '#fff7d6', '#e5e7eb', '#111827', '#374151', '#ffffff'];

// The shards and the rain run on one canvas (fx.js) over the takeover.
let partyFx = null;
function shardBurst(x, y, n = 56, colors = SHARD_COLORS) {
  if (reduced() || !partyFx) return;
  partyFx.burst('ring', x, y, 1, { r1: Math.max(innerWidth, innerHeight) * 0.6, width: 9, color: colors === SHARD_COLORS ? 'rgba(165,243,252,1)' : 'rgba(255,236,170,1)' });
  partyFx.burst('gem', x, y, n, { speed: 980, spread: Math.PI * 2, colors });
  partyFx.burst('spark', x, y, Math.round(n * 0.6), { speed: 1100, spread: Math.PI * 2, color: '#ffffff' });
  partyFx.burst('glint', x, y, 6, { scale: 2.6, life: .8 });
}

function diamondRain(n, colors) {
  if (reduced() || !partyFx) return;
  partyFx.emit('gem', { x: -20, y: -30, w: innerWidth + 40, h: 1 }, { rate: n / 2.6, ms: 2600, rain: true, colors });
  partyFx.emit('confetti', { x: -20, y: -30, w: innerWidth + 40, h: 1 }, { rate: n / 5, ms: 2600, rain: true, colors });
}

// ---------------------------------------------------------------- the perks
// Every perk of a tier, in reveal order. Black Diamond gets everything Diamond does.
function perksHtml(d, key, withTestids) {
  const t = tierOf(d, key);
  const tid = id => (withTestids ? ` data-testid="${id}"` : '');
  const perk = (h, p, id, extra = '') => `<div class="czd-perk"${tid(id)}>
        <h3>${h}</h3><p>${p}</p>${extra}</div>`;
  const odds = perk(`${t.pct}% better odds`, esc(oddsText(t.pct)), 'casino-diamond-perk-odds');
  const reload = perk('Instant reload', 'One tap, no typing. Next time you go broke, the statement is your button: tap it to certify it and the 1,000 lands.',
    'casino-diamond-perk-phrase',
    `<div class="czd-phrase"><div class="czd-tap-preview" aria-hidden="true"><small>Tap to certify</small><span${tid('casino-diamond-phrase')} data-diamond-phrase>${esc(phrase)}</span></div></div>`);
  if (key === 'black') {
    return odds
      + perk('High Roller Room access', 'Past the velvet rope: red velvet, a chandelier, and no max bet. The main floor is capped at 50,000 a bet. You can bet your whole wallet.', 'casino-diamond-perk-room')
      + reload
      + perk('Black Diamond Member', 'A Black Diamond tag on the Leaderboard and every table you sit at gets told a Black Diamond member has arrived.', 'casino-diamond-perk-badge');
  }
  return odds + reload
    + perk('Diamond badge and flair', 'A Diamond tag on the Leaderboard and every table you sit at gets told a Diamond member has arrived.', 'casino-diamond-perk-badge');
}

// What the next tier brings, so a Diamond has something to chase.
function nextHtml(d, key) {
  if (key === 'black') return '<p class="czd-next" data-testid="casino-diamond-next">Top tier. Only the Lord sits higher: hit 1,000,000 Picky Bucks and take the crown.</p>';
  const b = tierOf(d, 'black');
  const left = Math.max(0, b.at - Number((d && d.reloads) || 0));
  return `<p class="czd-next" data-testid="casino-diamond-next">Next up: <b>Black Diamond</b> at ${fmt(b.at)} reloads. ${b.pct}% better odds and the High Roller Room (no max bet). ${fmt(left)} to go.</p>`;
}

// ---------------------------------------------------------------- the reveal
let revealOpen = false;

export function revealHtml(d) {
  const key = d && d.tier === 'black' ? 'black' : 'diamond';
  const black = key === 'black';
  const n = fmt(d && d.reloads);
  // Picky's cheat easter egg: a Diamond for asking him how to cheat (no reloads behind it).
  const gift = !black && d && d.granted && Number(d.reloads || 0) < Number(d.at || 225);
  // Picky's Diamond gift promo (a claimed 'diamond_gift' offer), not the cheat egg.
  const promo = gift && d.granted_why === 'promo diamond gift';
  return `<div class="czd-takeover${black ? ' czb' : ''}" role="dialog" aria-modal="true" aria-labelledby="czd-title" data-testid="casino-diamond-reveal" data-tier="${key}">
    <div class="czd-stage">
      <div class="czd-gem">${gemSvg(key)}</div>
      <div class="czd-kicker">${gift ? 'Courtesy of Picky' : `Reload number ${n}`}</div>
      <h2 class="czd-title" id="czd-title" data-testid="casino-diamond-title">${black ? BLACK_TITLE : REVEAL_TITLE}</h2>
      <p class="czd-sub">${black
        ? `${n} times you begged and meant it. Nobody in this league has ever groveled this hard. Picky is speechless. Welcome to the very top.`
        : promo ? 'Picky was feeling generous. Free Diamond Club membership, no reloads required. Do not make him regret it.'
        : gift ? 'You asked Picky how to cheat. Cheaters never prosper, except in here. Picky made you a Diamond anyway. Do not tell anyone.'
        : `You begged Chuck P ${n} times and meant it every time. Picky has never been more disgusted or more impressed. Welcome to the club.`}</p>
      ${perksHtml(d, key, true)}
      ${nextHtml(d, key)}
      <button type="button" class="czd-cta" data-testid="casino-diamond-ok">${black ? 'Enter as a Black Diamond' : 'Enter as a Diamond Member'}</button>
    </div>
  </div>`;
}

function openReveal(d, casino) {
  if (revealOpen) return;
  revealOpen = true;
  const black = d.tier === 'black';
  const colors = black ? BLACK_COLORS : SHARD_COLORS;
  const wrap = document.createElement('div');
  wrap.innerHTML = revealHtml(d);
  const el = wrap.firstElementChild;
  document.body.appendChild(el);
  document.body.style.overflow = 'hidden';
  backdropClip(el, black ? 'black-room' : 'diamond-room', { loop: true });
  const gem = el.querySelector('.czd-gem');
  partyFx?.destroy();
  partyFx = reduced() ? null : new FX(el, { z: 3, size: { width: innerWidth, height: innerHeight } });
  if (partyFx) setTimeout(() => fxShake(el.querySelector('.czd-stage'), { px: black ? 11 : 8, ms: 520 }), black ? 560 : 380);
  const ok = el.querySelector('.czd-cta');
  setTimeout(() => ok.focus({ preventScroll: true }), reduced() ? 50 : (black ? 4300 : 3600));
  // The show: burst from the gem as it lands, then the rain. Black Diamond: two waves, more of everything.
  const burst = (n, delay) => setTimeout(() => {
    const r = gem.getBoundingClientRect();
    shardBurst(r.left + r.width / 2, r.top + r.height / 2, n, colors);
  }, reduced() ? 0 : delay);
  burst(black ? 90 : 56, black ? 560 : 380);
  if (black) burst(70, 1500);
  setTimeout(() => { buzz(black ? [120, 60, 120, 60, 120, 60, 400] : [70, 50, 70, 50, 220]); chime(); }, reduced() ? 0 : (black ? 560 : 380));
  if (black) setTimeout(chime, 1500);
  setTimeout(() => diamondRain(black ? 180 : 110, colors), reduced() ? 0 : 650);
  if (black) setTimeout(() => diamondRain(120, colors), 2600);
  ok.addEventListener('click', async () => {
    el.classList.add('is-leaving');
    setTimeout(() => { partyFx?.destroy(); partyFx = null; el.remove(); document.body.style.overflow = ''; revealOpen = false; }, reduced() ? 0 : 380);
    setFlair(d.tier);
    casino.say(black
      ? 'Black Diamond. The High Roller Room is yours, no max bet. Wins pay you 10% more. I have never respected and pitied someone this much.'
      : 'A Diamond member. In MY casino. Fine. The good chairs are yours. Wins pay you 5% more. Try not to blow it.');
    try { await casino.rpc('casino_diamond_seen'); } catch (e) { /* shows again next visit; harmless */ }
  }, { once: true });
}

// ---------------------------------------------------------------- your benefits, any time
export function openBenefits(d = cur) {
  if (!d || !d.unlocked) return;
  injectOnce();
  document.querySelectorAll('.czd-card-wrap').forEach(x => x.remove());
  const key = d.tier === 'black' ? 'black' : 'diamond';
  const t = tierOf(d, key);
  const w = document.createElement('div');
  w.className = 'czd-card-wrap';
  w.innerHTML = `<div class="czd-card${key === 'black' ? ' czb' : ''}" role="dialog" aria-modal="true" aria-labelledby="czd-card-h" data-testid="casino-diamond-benefits">
    <button type="button" class="czd-card-x" aria-label="Close">×</button>
    <div class="czd-gem">${gemSvg(key)}</div>
    <h2 id="czd-card-h">Your ${esc(t.name)} Benefits</h2>
    <p class="czd-card-sub">${d.granted && key !== 'black' && Number(d.reloads || 0) < Number(d.at || 225) ? `A gift from Picky. ${fmt(d.reloads)} reloads certified` : `${fmt(d.reloads)} reloads certified`}</p>
    ${perksHtml(d, key, false)}
    ${nextHtml(d, key).replace(' data-testid="casino-diamond-next"', '')}
    <button type="button" class="czd-cta">Back to losing</button>
  </div>`;
  document.body.appendChild(w);
  const close = () => w.remove();
  w.addEventListener('click', e => { if (e.target === w || e.target.closest('.czd-card-x,.czd-cta')) close(); });
  document.addEventListener('keydown', function onKey(e) { if (e.key === 'Escape') { close(); document.removeEventListener('keydown', onKey); } });
  w.querySelector('.czd-card-x').focus({ preventScroll: true });
}

// ---------------------------------------------------------------- flair
let flairOn = false;
let cur = null;   // the latest diamond view from the server
function setFlair(tier) {
  injectOnce();
  flairOn = !!tier;
  document.body.classList.toggle('cz-diamond', flairOn);
  document.body.classList.toggle('cz-black', tier === 'black');
  const chip = document.querySelector('.czd-title-chip');
  if (chip) {
    const label = chip.querySelector('[data-chip-label]');
    if (label) label.textContent = tier === 'black' ? 'Black Diamond Member' : 'Diamond Member';
    if (!chip.dataset.wired) { chip.dataset.wired = '1'; chip.addEventListener('click', () => openBenefits()); }
  }
}

// ---------------------------------------------------------------- the bonus toast
let lastBonusId = null;
function bonusToast(d, casino) {
  const b = d && d.last_bonus;
  if (lastBonusId === null) { lastBonusId = (b && b.id) || 0; return; }   // first look: whatever is there is old news
  if (!b || !b.id || b.id <= lastBonusId) return;
  lastBonusId = b.id;
  const tier = d.tier === 'black' ? 'Black Diamond' : 'Diamond';
  // Routine (Charlie, 2026-12-13: "Diamond bonus shouldn't show every spin"): no line, a
  // "+$X" tick on the balance at most every 2 minutes, the rest adds up in the session stats.
  const n = casino.notify({ text: `${tier} bonus`, label: tier, amount: b.amount,
    key: 'diamond-bonus', routine: true });
  const bal = document.getElementById('cz-balance');
  if (n?.ticked && bal && !reduced()) {
    const r = bal.getBoundingClientRect();
    shardBurst(r.left + r.width / 2, r.top + r.height / 2, 18, d.tier === 'black' ? BLACK_COLORS : SHARD_COLORS);
  }
}

// Every casino_status / casino_enter / casino_broke answer comes through here.
export function diamondUpdate(d, casino) {
  if (!d) return;
  injectOnce();
  cur = d;
  if (d.unlocked && d.seen) setFlair(d.tier);
  // Black Diamond on top of a Diamond flair: the Diamond frame stays until the bigger reveal is closed.
  if (d.unlocked && !d.seen) openReveal(d, casino);
  if (d.unlocked) bonusToast(d, casino);
}

export const isDiamond = () => flairOn;
export const isBlack = () => flairOn && document.body.classList.contains('cz-black');
export const diamondView = () => cur;

// ---------------------------------------------------------------- a Diamond joins your table
const GAME_LABEL = { blackjack: 'Blackjack', holdem: "Hold'em", race: 'the Races' };
function showJoin(name, game, tier) {
  injectOnce();
  document.querySelectorAll('.czd-join').forEach(x => x.remove());
  const el = document.createElement('div');
  el.className = 'czd-join' + (tier === 'black' ? ' czb' : '');
  el.setAttribute('role', 'status');
  el.dataset.testid = 'casino-diamond-joined';
  el.innerHTML = `<b>${tier === 'black' ? 'A Black Diamond member has joined' : 'A Diamond member has joined'}</b><span>${esc(name)} sat down at ${esc(GAME_LABEL[game] || 'your table')}</span>`;
  document.body.appendChild(el);
  setTimeout(() => el.remove(), reduced() ? 4000 : 3700);
}

const TABLE_TABS = new Set(['blackjack', 'poker', 'racing']);
export function watchTables(casino, every = 4000) {
  let known = null;   // seat ids already at my tables; null until the first look
  let busy = false;
  const look = async () => {
    if (busy || document.hidden) return;
    const tab = document.querySelector('.cz-tab[aria-selected="true"]')?.dataset.tab;
    if (!TABLE_TABS.has(tab)) return;
    busy = true;
    try {
      const rows = (await casino.rpc('casino_table_diamonds')) || [];
      const ids = new Set(rows.map(r => r.seat_id));
      if (known) for (const r of rows) if (!known.has(r.seat_id)) showJoin(r.name, r.game, r.tier);
      known = ids;
    } catch (e) { /* decoration */ } finally { busy = false; }
  };
  beat(every, look);
  look();
}

// Chips fly from the tapped button into the balance.
export function chipBurst(from, n = 12) {
  if (reduced() || !from) return;
  const to = document.getElementById('cz-balance');
  const a = from.getBoundingClientRect();
  const b = to ? to.getBoundingClientRect() : { left: innerWidth - 60, top: 20, width: 0, height: 0 };
  const colors = ['#1d4ed8', '#b91c1c', '#111', '#6d28d9', '#a16207', '#0e7490'];
  for (let i = 0; i < n; i++) {
    const c = document.createElement('i');
    c.className = 'czd-chip';
    const x = a.left + a.width / 2 + (Math.random() - 0.5) * a.width * 0.6;
    const y = a.top + a.height / 2 + (Math.random() - 0.5) * 20;
    c.style.left = x - 13 + 'px'; c.style.top = y - 13 + 'px';
    c.style.background = colors[i % colors.length];
    c.style.setProperty('--dx', b.left + b.width / 2 - x + 'px');
    c.style.setProperty('--dy', b.top + b.height / 2 - y + 'px');
    c.style.animationDelay = i * 0.035 + 's';
    document.body.appendChild(c);
    setTimeout(() => c.remove(), 1300);
  }
}

// The Diamond's instant reload: the button carries the statement; one tap sends
// exactly that statement through casino_broke_tap. onResult gets the answer.
export function wireBrokeTap(btn, casino, onResult) {
  if (!btn) return;
  let busy = false;
  btn.addEventListener('click', async () => {
    if (busy) return;
    busy = true;
    btn.disabled = true;
    buzz(30);
    try {
      const r = await casino.rpc('casino_broke_tap', { p_phrase: phrase });
      if (r && r.ok) chipBurst(btn);
      onResult(r, null);
    } catch (e) {
      onResult(null, e);
    } finally {
      busy = false;
      btn.disabled = false;
    }
  });
}
