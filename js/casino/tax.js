// js/casino/tax.js: Tax the Rich (Charlie, 2026-12-26). docs/casino.md, "Tax the Rich".
// Worth 10,000,000 or more: Picky takes 500,000 a day out of the wallet at 5 AM. 100,000,000 or more: 1,000,000 a day. Postgres does all
// of it (casino_tax_*); this shows the pop-up on the way into the club, which is also the "you moved up a level" note (what's harder,
// what you got), and "Picky collected" afterwards. Picky keeps half; whoever is under 10,000,000 gets an equal share of the other half,
// in bonus bets (Charlie, 2026-12-28; bonus.js), and a note about it. All of it arrives with casino_prizes() (rank.js), so there's nothing extra to ask for.
import { ranks, midHand } from './rank.js';
import { LADDER } from './ladder.js';
import { afterReveal, till } from './hold.js';
import { startBonus, useBonus, when } from './bonus.js';

const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c] || '&#39;'));
const fmt = n => Number(n || 0).toLocaleString('en-US');
const still = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
const CLUB = { tenm: '$10 Million Club', club100: '$100 Million Club' };

/** Pure: "Tuesday, Dec 29". Chicago, whatever clock the phone is on. */
export const dayName = iso => new Date(iso).toLocaleDateString('en-US', { timeZone: 'America/Chicago', weekday: 'long', month: 'short', day: 'numeric' });
/** Pure: what changes at this level. Every line is something you can see and plan around; the cards themselves never change. */
export function level(tier, { ladder = false, prizes = false } = {}) {
  const top = tier === 'club100';
  const harder = [`The smallest bet is ${top ? '1,000,000' : '100,000'}`];
  if (ladder) harder.push(`Your own blackjack table: ${top ? 'the dealer hits soft 17 and nobody surrenders' : 'the dealer hits soft 17'}. House edge ${LADDER[tier].edge}%, not ${LADDER.main.edge}%`);
  const yours = top ? ['Your number on the wall, for good', 'Castles, moons and countries for chips', 'Your name in platinum everywhere']
    : ['The penthouse, with your name on the desk', 'Your name in gold everywhere', prizes ? 'A shot at the prizes in the Club\'s own window' : 'Diamonds and superyachts for chips'];
  return { harder, yours };
}
/** Pure: everything the paper says. n: the notice (casino_tax_view), v: the whole answer, b: a bill that came before the paper did (tiers.sh tax-start). */
export function words(n, v = {}, b = null) {
  const t = v.tax || {}, at = fmt(t.at?.[n.tier]), rate = fmt(n.rate), top = n.tier === 'club100', took = b && fmt(b.amount), since = b?.today && b.days === 1 ? ' today' : '';
  const who = t.share ? `${100 - t.share}% me. ${t.share}% everybody under ${fmt(t.at?.tenm)}, in bonus bets` : 'Nobody. That\'s the equality';
  if (n.kind === 'under') return {
    kicker: `What the ${CLUB.tenm} costs now`, rate,
    body: `Anybody worth ${at} or more now pays Picky ${rate} a day, straight off their balance, for income equality.`,
    rows: [['You today', b ? `I took ${took}${since}. Under ${at} now, so that's it` : `Under ${at}. Nothing is being taken`], ['Get back over it', 'And you see this again first, then it starts'], ['Who gets it', t.share ? `${who}. You too` : who]], ok: 'Good to know' };
  return {
    kicker: `${n.back ? 'Back in' : n.new ? 'New in' : 'Welcome to'} the ${CLUB[n.tier]}`, rate,
    body: `As long as you're worth ${at} or more, I'm taking ${rate} Picky Bucks out of your balance every day, whether you show up or not. For income equality.${top ? ` It replaces the ${fmt(t.tenm)} you were paying downstairs.` : ''}${b ? ` I already took ${took}${since}.` : ''}`,
    rows: [[b ? 'Next bill' : 'First bill', `${dayName(n.first)}, 5 AM Central`], top ? [`Under ${at}`, `Back to ${fmt(t.tenm)} a day`] : ['It stops', `Under ${at}, live bets counted`], ['I won\'t touch', `A live bet, or the last ${fmt(t.keep)} in your wallet`], ['Who gets it', who]],
    level: level(n.tier, v), ok: 'Fine. Take it' };
}
/** Pure: the note afterwards. */
export const billLine = b => (b.days > 1 ? `Picky collected ${fmt(b.amount)}: ${b.days} days of tax` : `Picky collected ${fmt(b.amount)}${b.today ? ' this morning' : ''}`);
/** Pure: tap it for where it went. Nothing to say when it wasn't split (switched off, or everybody is rich). */
export const billDetail = b => (b.players ? `I kept ${fmt(b.amount - b.each * b.players)}. The other ${fmt(b.each * b.players)} went out as bonus bets to the ${b.players > 1 ? `${b.players} players` : 'one player'} under ten million${b.players > 1 ? `, ${fmt(b.each)} each` : ''}. That's how government works.` : undefined);
/** Pure: the note for everybody who got a share. */
export const cutLine = 'Your bonus bets';
export const cutDetail = (c, line, until) => `I took ${fmt(c.took)} off the rich${c.days > 1 ? ` over ${c.days} days` : c.today ? ' this morning' : ''}, kept ${fmt(c.kept)} and split the rest evenly between everybody under ${fmt(line)}, in bonus bets. That's how government works.\nBet yours on Picky's Loser Slots or one roulette spot a spin by ${when(until)}, or I take it back. Win and you keep the bonus and the winnings, in real chips.`;

// Picky, on tax business: the visor, the little glasses, the pencil
const TAXMAN = `<svg viewBox="0 -6 120 82" aria-hidden="true"><ellipse cx="60" cy="42" rx="52" ry="28" fill="#8B4A1C" stroke="#2b1709" stroke-width="2.500"/><path d="M12 36Q30 20 60 18" stroke="#b9743a" stroke-width="5" opacity=".45" fill="none" stroke-linecap="round"/>
  <path d="M46 62h28M51 57.500v9M57 57.500v9M63 57.500v9M69 57.500v9" stroke="#f5efe4" stroke-width="2.600" stroke-linecap="round"/><circle cx="46" cy="36" r="8.500" fill="#fff" stroke="#2b1709" stroke-width="2.200"/><circle cx="74" cy="36" r="8.500" fill="#fff" stroke="#2b1709" stroke-width="2.200"/>
  <path d="M54.500 35h11" stroke="#2b1709" stroke-width="2.200"/><circle cx="47" cy="39" r="3.200" fill="#111"/><circle cx="73" cy="39" r="3.200" fill="#111"/><path d="M50 52q10 5 21-3" stroke="#2b1709" stroke-width="2.800" fill="none" stroke-linecap="round"/>
  <path d="M20 22Q60-6 100 22L108 31Q60 12 12 31z" fill="#2f7d4f" stroke="#14371f" stroke-width="2.200" stroke-linejoin="round"/><path d="M20 22Q60 4 100 22" fill="none" stroke="#7fc79a" stroke-width="1.600" opacity=".7"/><path d="M92 14l20-14 3 4-20 14-5 1z" fill="#e3b04b" stroke="#2b1709" stroke-width="1.600" stroke-linejoin="round"/></svg>`;
const CSS = `
.tx-bg{position:fixed;inset:0;z-index:412;display:grid;place-items:safe center center;overflow:auto;padding:1rem .75rem;background:rgba(5,6,8,.88)}
.tx-p{position:relative;width:min(100%,24rem);padding:1rem 1.1rem 1.1rem;background:linear-gradient(180deg,#f7f0dc,#efe5c9);color:#1c1a15;border-radius:3px;box-shadow:0 18px 40px rgba(0,0,0,.6),0 1px 0 #fffaf0 inset}
.tx-p::before{content:"";position:absolute;left:0;right:0;top:-5px;height:6px;background:radial-gradient(circle at 5px 0,transparent 3.500px,#f7f0dc 4px) repeat-x;background-size:10px 6px}
.tx-h{display:flex;align-items:center;gap:.6rem;border-bottom:3px solid #1c1a15;padding-bottom:.5rem}
.tx-h svg{flex:none;width:5.2rem;height:auto}
.tx-h small,.tx-lv small{display:block;font:500 .7rem/1.25 'Oswald',sans-serif;letter-spacing:.1em;text-transform:uppercase;color:#5b5442}
.tx-h h2{margin:.1rem 0 0;font:700 2.05rem/.95 'Oswald',sans-serif;letter-spacing:.005em;text-transform:uppercase;color:#1c1a15}
.tx-n{display:flex;align-items:baseline;gap:.4rem;margin:.7rem 0 .1rem;font:700 clamp(2.5rem,13vw,3.2rem)/1 'Oswald',sans-serif;color:#a3201b;font-variant-numeric:tabular-nums}
.tx-n small{font:600 1rem/1 'Oswald',sans-serif;letter-spacing:.02em}
.tx-p p{margin:.3rem 0 0;font-size:.95rem;line-height:1.42}
.tx-r{margin:.7rem 0 0;border-top:1px solid #1c1a15}
.tx-r div{display:flex;justify-content:space-between;gap:.75rem;padding:.38rem 0;border-bottom:1px solid rgba(28,26,21,.28);font-size:.84rem;line-height:1.3}
.tx-r dt{flex:none;color:#5b5442}.tx-r dd{margin:0;text-align:right;font-weight:600}
.tx-lv{display:grid;grid-template-columns:1fr 1fr;gap:.75rem;margin:.75rem 0 0}
.tx-lv ul{margin:.2rem 0 0;padding:0;list-style:none}
.tx-lv li{padding:.18rem 0;font-size:.79rem;line-height:1.3}
.tx-ok{position:relative;width:100%;min-height:48px;margin-top:.85rem;border:0;border-radius:4px;cursor:pointer;background:#1c1a15;color:#f7f0dc;font:600 1rem 'Oswald',sans-serif;letter-spacing:.06em;text-transform:uppercase}
.tx-ok:focus-visible{outline:3px solid #a3201b;outline-offset:2px}
.tx-st{position:absolute;right:.6rem;top:5.6rem;padding:.12rem .5rem;border:4px double #a3201b;border-radius:5px;color:#a3201b;font:700 1.5rem/1.1 'Oswald',sans-serif;letter-spacing:.06em;text-transform:uppercase;transform:rotate(-11deg);opacity:0;pointer-events:none;mix-blend-mode:multiply}
.tx-st.is-on{opacity:.86}
.tx-p.is-100{box-shadow:0 18px 40px rgba(0,0,0,.6),0 0 0 3px #d9d6e3,0 0 0 7px #4b2a78}
@media (max-width:359px){.tx-h h2{font-size:1.7rem}.tx-h svg{width:4.2rem}}
`;
const BUSY = '.czl,.cv-cine,.czt,.cv-modal,.cv-hold,.cpu,.pz-bg,.pz-win,.pt-bg,.tm-modal,.cz-modal:not([hidden])';
const wait = ms => new Promise(r => setTimeout(r, ms));
let showing = false;
const shown = new Set();   // on this page: an answer that was already on its way doesn't open it twice

/** The paper itself. Resolves when it's put down; seen runs once it's really on the screen. */
export function taxPaper(n, v, { seen = () => {}, bill = null } = {}) {
  if (!document.getElementById('casino-tax-css')) { const s = document.createElement('style'); s.id = 'casino-tax-css'; s.textContent = CSS; document.head.appendChild(s); }
  const x = words(n, v, bill), w = document.createElement('div'), was = document.activeElement;
  w.className = 'tx-bg'; w.dataset.testid = 'tax-paper'; w.dataset.kind = n.kind; w.dataset.tier = n.tier;
  w.innerHTML = `<div class="tx-p${n.tier === 'club100' ? ' is-100' : ''}" role="dialog" aria-modal="true" aria-labelledby="tx-h">
    <div class="tx-h">${TAXMAN}<div><small>${esc(x.kicker)}</small><h2 id="tx-h">Tax the rich</h2></div></div>
    <div class="tx-n"><span data-testid="tax-rate">${x.rate}</span><small>a day</small></div><p>${esc(x.body)}</p>
    <dl class="tx-r">${x.rows.map(([a, b]) => `<div><dt>${esc(a)}</dt><dd>${esc(b)}</dd></div>`).join('')}</dl>
    ${x.level ? `<div class="tx-lv" data-testid="tax-level"><div><small>Harder up here</small><ul>${x.level.harder.map(l => `<li>${esc(l)}</li>`).join('')}</ul></div>
      <div><small>What you get</small><ul>${x.level.yours.map(l => `<li>${esc(l)}</li>`).join('')}</ul></div></div>` : ''}
    <button type="button" class="tx-ok" data-testid="tax-ok">${esc(x.ok)}</button><span class="tx-st" aria-hidden="true">${n.kind === 'under' ? 'Not yet' : 'Rich'}</span></div>`;
  document.body.appendChild(w);
  const p = w.firstElementChild, st = w.querySelector('.tx-st'), ok = w.querySelector('.tx-ok');
  ok.focus({ preventScroll: true }); seen();
  if (!still()) p.animate([{ transform: 'translateY(-70vh) rotate(-9deg)' }, { transform: 'translateY(1.2vh) rotate(1.2deg)', offset: .75 }, { transform: 'none' }], { duration: 480, easing: 'cubic-bezier(.3,.7,.3,1)' });
  setTimeout(() => { st.classList.add('is-on'); if (!still()) { st.animate([{ transform: 'rotate(-11deg) scale(2.6)', opacity: 0 }, { transform: 'rotate(-11deg)', opacity: .86 }], { duration: 160, easing: 'cubic-bezier(.6,0,1,.5)' }); p.animate([{ transform: 'none' }, { transform: 'translateY(3px) rotate(.4deg)' }, { transform: 'none' }], { duration: 150, delay: 150 }); } }, still() ? 0 : 750);
  return new Promise(done => {
    const bye = () => { w.remove(); was?.focus?.({ preventScroll: true }); done(); };
    ok.addEventListener('click', bye);
    w.addEventListener('keydown', e => { if (e.key === 'Escape') bye(); if (e.key === 'Tab') e.preventDefault(); });
  });
}

/** After every casino_prizes() answer. */
function look(casino) {
  const t = ranks()?.tax;
  if (!t || showing || !(t.notice || t.bill || t.bonus?.fresh)) return;
  showing = true;
  afterReveal('tax', async () => {
    try {
      while (document.hidden || till.busy() || midHand() || document.querySelector(BUSY)) await wait(400);
      const v = ranks(), n = v?.tax?.notice, b = v?.tax?.bill, g = v?.tax?.bonus, c = g?.fresh, said = what => casino.rpc('casino_tax_seen', { p_what: what }).catch(() => {});
      if (b) {
        delete v.tax.bill;
        casino.notify({ key: 'tax-bill', text: billLine(b), detail: billDetail(b), ttl: 7000, testid: 'tax-bill' });
        said('bill');
      }
      if (c) {
        delete g.fresh;
        casino.notify({ key: 'tax-cut', text: cutLine, amount: c.amount, detail: cutDetail(c, v.tax.at.tenm, g.until), testid: 'tax-cut', action: { label: 'Bet them', testid: 'tax-cut-go', run: () => useBonus(casino) } });
        said('cut');
      }
      const id = n && [n.kind, n.tier].join();
      if (n) delete v.tax.notice;
      if (n && shown.has(id)) said(n.kind === 'under' ? 'under' : n.tier);
      else if (n) { shown.add(id); await taxPaper(n, v, { bill: b, seen: () => said(n.kind === 'under' ? 'under' : n.tier) }); }
    } finally { showing = false; }
  }, { hand: true });
}
export function startTax(casino) { startBonus(casino); document.addEventListener('casino:ranks', () => look(casino)); }
