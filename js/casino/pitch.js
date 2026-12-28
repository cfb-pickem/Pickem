// js/casino/pitch.js: an ad for Picky's Store, where the Picky Punishment was (Charlie, 2026-12-27; docs/casino.md, "The store's ad").
// punish.js asks for one when it's due; it loads only then. One picture, one line from Picky, the price, Buy, and a way out just as big.
// It gives nothing and may not hint that it does: no chips, no luck, no hurry, no "only 2 left" (tools/casino/pitch.test.mjs).
import { shelfOf } from '../storeFind.js';
import { says } from '../storeFeatured.js';

/** The ads, best first: item -> what Picky says. Anything else people like in the store gets one too, with the joke from its own words. */
export const ADS = {
  zip: "Dress like you're up. Nobody checks.",
  'tax-shirt': "I take from the rich. That's the whole plan.",
  turf: "The only field I've ever owned. Wipe your feet.",
  'last-hand-hoodie': "\u201cLast hand. I swear.\u201d Now it's in writing.",
  'cap-genius': 'Top of my class. It was just me.',
  'other-team-sticker': 'Say it once. Stick it on something.',
  'never-quiet-crewneck': "I'm never right and never quiet. It's very warm.",
  'lock-mug': 'My lock lost by 31. The mug holds up fine.',
  'tech-hoodie': 'It lets go of stains. I let go of nothing.',
  'house-shirt': 'I brought a rake. You brought everything else.',
  'broke-mug': 'Broke before breakfast? Same. Have a coffee.',
  'expert-shirt': 'Headset. Clipboard. Coin. Mostly the coin.',
  'stretch-zip': 'Room to swing. No help with the score.',
  'cap-pickem': 'Put me on your head. One of us should be thinking.',
};
/** The same moment as the sixth refill of a night: a joke about that, never a way back. */
export function brokeLine(i) {
  const on = shelfOf(i);
  if (on === 'shirts') return /shirt$/i.test(i.name) ? 'Lost your shirt? I sell shirts.' : /hood/i.test(i.name) ? 'Lost your shirt? This one has a hood.' : /zip/i.test(i.name) ? 'Lost your shirt? I have something nicer.' : 'Lost your shirt? This one has sleeves.';
  return { hats: 'Rough night? Pull this down low.', bowl: 'Rough night? Pull this down low.', mugs: "Rough night? Here's a mug. Coffee's on you.", stickers: 'Rough night? Here, something that sticks.' }[on]
    || (i.id === 'turf' ? 'Hit the floor? I sell a nicer one.' : "Rough night? Here's something to look at.");
}
export const line = (i, why) => why === 'broke' ? brokeLine(i) : ADS[i.id] || says(i, 0);

const LIKED = 3;
/** Which one next, best first. `shown`: casino_store_shown(). `seen`: what this player was shown, latest first.
    What they haven't seen yet, then the one they turned down longest ago; what people go for comes around three ads sooner. Never the last one again. */
export function order(items, shown, seen = []) {
  const { pins = [], hide = [], liked = [], popular = [] } = shown || {}, by = new Map(items.map(i => [i.id, i]));
  const ids = [...new Set([...pins, ...popular, ...liked, ...Object.keys(ADS)])].filter(id => by.has(id) && !hide.includes(id) && id !== seen[0]);
  const score = id => (seen.includes(id) ? seen.indexOf(id) : 1000) + (liked.includes(id) || popular.includes(id) || pins.includes(id) ? LIKED : 0);
  return ids.sort((a, b) => score(b) - score(a)).map(id => by.get(id));   // a tie stays in the order above
}

// Picky, the site's own drawing, in a salesman's straw hat, pointing up at the goods
const PICKY = `<svg viewBox="0 0 124 128" aria-hidden="true">
  <g fill="none" stroke-linecap="round"><path d="M46 100v18M74 100v18" stroke="#2a1708" stroke-width="9"/><path d="M46 100v18M74 100v18" stroke="#8B4A1C" stroke-width="5"/><path d="M14 84q-10 8-4 18" stroke="#2a1708" stroke-width="9"/><path d="M14 84q-10 8-4 18" stroke="#8B4A1C" stroke-width="5"/></g>
  <g fill="#f5efe4" stroke="#0b0705" stroke-width="2.4"><path d="M36 124q2-9 12-8 10 1 11 8zM66 124q2-9 12-8 10 1 11 8z"/><circle cx="11" cy="104" r="7"/></g>
  <ellipse cx="60" cy="78" rx="52" ry="28" fill="#8B4A1C" stroke="#4a2810" stroke-width="2.5"/><ellipse cx="42" cy="68" rx="18" ry="6" fill="#a7622a" opacity=".55"/>
  <path d="M10 78Q18 66 18 78Q18 90 10 78M110 78Q102 66 102 78Q102 90 110 78" fill="#f5efe4"/>
  <rect x="56" y="72" width="8" height="11" rx="1.5" fill="#f5efe4"/><path d="M52 75.500h16M52 79.500h16" stroke="#f5efe4" stroke-width="1.8" stroke-linecap="round"/>
  <circle cx="47" cy="64" r="6.500" fill="#fff"/><circle cx="73" cy="64" r="6.500" fill="#fff"/><circle cx="49" cy="62" r="2.700" fill="#111"/><circle cx="75" cy="62" r="2.700" fill="#111"/>
  <path d="M36 57q9-8 18-2M66 55q9-6 18 2" fill="none" stroke="#2a1708" stroke-width="3" stroke-linecap="round"/>
  <path d="M42 88q19 5 37-1-4 15-19 15-14 0-18-14z" fill="#3b0d0d" stroke="#2a1708" stroke-width="1.800"/><path d="M44 89q17 4 33-1l-2 5q-15 4-29 0z" fill="#fff"/><path d="M64 90.600v4.200" stroke="#c9a24a" stroke-width="5"/>
  <path d="M36 50V31q24-7 48 0v19z" fill="#e9cf8f" stroke="#0b0705" stroke-width="2.200"/><path d="M36 41q24-6 48 0v9q-24-6-48 0z" fill="#a92f22"/><ellipse cx="60" cy="51" rx="38" ry="6.500" fill="#f0dba6" stroke="#0b0705" stroke-width="2.200"/>
  <g class="cpt-jab"><path d="M106 80q12-8 8-34" stroke="#2a1708" stroke-width="9" fill="none" stroke-linecap="round"/><path d="M106 80q12-8 8-34" stroke="#8B4A1C" stroke-width="5" fill="none" stroke-linecap="round"/>
    <g transform="rotate(16 113 44)" fill="#f5efe4" stroke="#0b0705" stroke-width="2.200" stroke-linejoin="round"><path d="M105 40l-7-6q-4-1-4 3 1 5 10 12z"/><path d="M104 45q-2-9 3-11l1-19q1-5 5-4 4 1 3 6l-1 14q9 0 9 9 0 11-11 11-8 0-9-6z"/><path d="M115 37h7M115 42h8" fill="none" stroke-width="1.600"/></g></g></svg>`;

const CSS = `
.cpt{position:fixed;inset:0;z-index:420;display:flex;flex-direction:column;align-items:center;justify-content:center;overflow:hidden auto;overscroll-behavior:contain;background:#1b2a21;color:var(--cz-ivory,#efe8d6);
  padding:calc(env(safe-area-inset-top) + .6rem) 1rem calc(env(safe-area-inset-bottom) + .8rem)}
.cpt:focus{outline:none}.cpt>*{flex:none;width:min(100%,27rem)}
.cpt-from{margin:0 0 .5rem;text-align:center;font:500 .85rem/1.2 'Oswald',sans-serif;letter-spacing:.08em;color:var(--cz-muted,#a29d8e)}
.cpt-evil{margin:0 0 .5rem;padding:.5rem .7rem;border-radius:var(--cz-r-sm,6px);text-align:center;background:#8e2626;color:#fffdf5;font:600 1rem/1.25 'Oswald',sans-serif;letter-spacing:.02em}   /* locked in Evil Picky's (vegas.js) */
.cpt .cpt-pic{flex:0 1 27rem;min-height:9rem;display:block;overflow:hidden;border-radius:12px;background:#f3f1eb}
.cpt-pic img{display:block;width:100%;height:100%;object-fit:cover;mix-blend-mode:multiply}
.cpt-cap img{transform:scale(1.18);transform-origin:50% 42%}.cpt-fit{background:#f2f1ec}.cpt-fit img{object-fit:contain;mix-blend-mode:darken}
.cpt-say{position:relative;display:flex;align-items:flex-end;gap:.7rem;margin-top:-1.5rem}
.cpt-say svg{flex:none;width:7rem;overflow:visible}
.cpt-say h2{position:relative;flex:1;margin:0 0 .5rem;padding:.7rem .8rem .75rem;border-radius:14px;background:#fffdf5;color:#a92f22;font:700 clamp(1.25rem,5.9vw,1.6rem)/1.14 'Oswald',sans-serif;text-wrap:balance}
.cpt-say h2::before{content:"";position:absolute;left:-17px;bottom:18px;border:9px solid transparent;border-right-color:#fffdf5}
.cpt-what{display:flex;align-items:baseline;justify-content:space-between;gap:.8rem;margin:.55rem 0 .7rem;font:600 1.2rem/1.2 'Oswald',sans-serif}
.cpt-what b{white-space:nowrap;font-weight:600;color:var(--cz-brass-hi,#dfbd6e)}
.cpt-do{display:grid;grid-template-columns:1fr 1fr;gap:.6rem}
.cpt-do>*{display:flex;align-items:center;justify-content:center;min-height:54px;border:0;border-radius:var(--cz-r-sm,6px);cursor:pointer;text-decoration:none;color:#17130a;background:#efe8d6;font:600 1.15rem/1 'Oswald',sans-serif;letter-spacing:.03em}
.cpt-do a{background:var(--cz-brass,#c9a24a)}
.cpt :is(a,button):focus-visible{outline:3px solid #fffdf5;outline-offset:2px}
.cpt-fine{margin:.6rem 0 0;text-align:center;font:400 .85rem/1.35 'Roboto',sans-serif;color:var(--cz-muted,#a29d8e)}
.cpt-pic,.cpt-say h2{animation:cpt-in .28s cubic-bezier(.16,1,.3,1)}.cpt-jab{animation:cpt-jab .45s ease-in-out 6 alternate}
@keyframes cpt-in{from{opacity:0;transform:translateY(14px)}}@keyframes cpt-jab{to{transform:translateY(-6px)}}
@media (orientation:landscape) and (max-height:480px){.cpt{justify-content:flex-start}.cpt .cpt-pic{flex:none;height:11rem}}
@media (prefers-reduced-motion:reduce){.cpt *{animation:none!important}}`;
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

const loads = src => new Promise(done => { const i = new Image(), t = setTimeout(done, 5000, false); i.onload = () => { clearTimeout(t); done(true); }; i.onerror = () => { clearTimeout(t); done(false); }; i.src = src; });
/** The next ad for this player with its picture already here, or null: the store isn't open to them, or there's nothing to show. `want`: one item (casino.html?ad=zip). */
export async function nextPitch(casino, want) {
  const d = await Promise.race([casino.rpc('casino_pitch'), new Promise(done => setTimeout(done, 5000, null))]);
  if (!d?.items?.length) return null;
  const one = d.items.find(i => i.id === want);
  for (const item of one ? [one] : order(d.items, d.shown, d.seen).slice(0, 3)) if (await loads(item.img)) return { item, preview: d.preview };   // a picture that's gone: the next one
  return null;
}

/** The screen itself. Resolves 'skip' or 'buy'. Buy is a plain link to the item's own page, at its sizes when it has some. */
export function showPitch({ item: i, preview }, why, casino) {
  if (!document.getElementById('cpt-css')) document.head.appendChild(Object.assign(document.createElement('style'), { id: 'cpt-css', textContent: CSS }));
  casino.rpc('casino_pitch_seen', { p_item: i.id }).catch(() => {});
  return new Promise(resolve => {
    const el = document.createElement('div'), back = document.activeElement, at = performance.now(), link = `href="${esc(i.url)}" target="_blank" rel="noopener noreferrer"`;
    el.className = 'cpt'; el.tabIndex = -1; el.dataset.testid = 'casino-pitch'; el.dataset.item = i.id;
    for (const [k, v] of [['role', 'dialog'], ['aria-modal', 'true'], ['aria-labelledby', 'cpt-h'], ['aria-describedby', 'cpt-w']]) el.setAttribute(k, v);
    el.innerHTML = `<p class="cpt-from">${preview ? "Picky's Store. A preview: only you see this." : "An ad from Picky's Store"}</p>
      ${document.body.classList.contains('cz-evil-lock') ? '<p class="cpt-evil" data-testid="casino-pitch-evil">Part of your punishment: an ad every 5 minutes.</p>' : ''}
      <a class="cpt-pic${/^cap-/.test(i.id) ? ' cpt-cap' : ''}${/^(trinkets|stickers|more)$/.test(shelfOf(i)) ? ' cpt-fit' : ''}" ${link} tabindex="-1" aria-hidden="true"><img src="${esc(i.img)}" alt=""></a>
      <div class="cpt-say">${PICKY}<h2 id="cpt-h">${esc(line(i, why))}</h2></div>
      <p class="cpt-what" id="cpt-w"><span>${esc(i.name)}</span><b>${esc(i.price)}</b></p>
      <div class="cpt-do"><button type="button" data-testid="casino-pitch-skip">Nah, I'm good</button><a ${link} aria-label="Buy: ${esc(i.name)}, ${esc(i.price)}" data-testid="casino-pitch-buy">Buy</a></div>
      <p class="cpt-fine">Real dollars, plus shipping. It won't change your luck.</p>`;
    document.body.appendChild(el);
    const skip = el.querySelector('button'), stops = [skip, el.querySelector('.cpt-do a')];
    const done = how => { removeEventListener('keydown', key, true); el.remove(); back?.focus?.({ preventScroll: true }); resolve(how); };
    const key = e => { if (e.key === 'Escape') done('skip'); else if (e.key === 'Tab') { e.preventDefault(); stops[+(document.activeElement === skip)].focus(); } };
    addEventListener('keydown', key, true);
    skip.addEventListener('click', () => done('skip'));
    for (const a of el.querySelectorAll('a')) a.addEventListener('click', e => {
      if (performance.now() - at < 500) { e.preventDefault(); return; }   // a tap meant for the table underneath doesn't open a shop
      casino.rpc('casino_store_tap', { p_item: i.id, p_kind: 'deck' }).catch(() => {});
      setTimeout(done, 0, 'buy');   // after the link has opened
    });
    el.focus({ preventScroll: true });   // not on a button: a key meant for the table neither buys nor closes
  });
}
