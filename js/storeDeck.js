// js/storeDeck.js: the Featured deck at the top of Picky's Store (docs/casino.md, "The Featured deck"). Swipe it, tap a picture for a
// closer look and another word from Picky, or go buy it. What's in it: storeFeatured.js. It tells the store what somebody liked (tell()).
import { featured, rest, says, today } from './storeFeatured.js';

const MORE = 5;
// Picky, the site's own drawing (js/casino/shell.js), looking up at what he's selling
const PICKY = `<svg viewBox="0 0 120 74" aria-hidden="true"><ellipse cx="60" cy="40" rx="52" ry="28" fill="#8B4A1C" stroke="#4a2810" stroke-width="2.5"/><ellipse cx="46" cy="30" rx="18" ry="6" fill="#a7622a" opacity=".55"/>
  <path d="M10 40Q18 28 18 40Q18 52 10 40M110 40Q102 28 102 40Q102 52 110 40" fill="#f5efe4"/><rect x="56" y="34" width="8" height="12" rx="1.5" fill="#f5efe4"/><path d="M52 38H68M52 42H68" stroke="#f5efe4" stroke-width="1.8" stroke-linecap="round"/>
  <circle cx="48" cy="26" r="6" fill="#fff"/><circle cx="72" cy="26" r="6" fill="#fff"/><circle cx="50" cy="24" r="2.5" fill="#111"/><circle cx="74" cy="24" r="2.5" fill="#111"/>
  <path d="M30 14L44 19M90 14L76 19M50 53Q62 59 70 50" fill="none" stroke="#2a1708" stroke-width="2.6" stroke-linecap="round"/></svg>`;

/** html() goes in the page with the rest, so nothing moves afterwards; wire(el) makes it work. `esc` cleans what the shop wrote. */
export function deck(items, shown, esc, tell) {
  const first = featured(items, shown), have = new Set(first.map(f => f.i.id)), more = rest(items.filter(i => !shown?.hide?.includes(i.id)), have, today());
  let at = 0;
  const card = ({ i, why }) => { const n = at++, sized = i.url.includes('#'), name = i.name.replace(/ Performance Cap$/, ' Cap');
    return `<li class="st-card" data-id="${esc(i.id)}" data-testid="deck-${esc(i.id)}">
      <button type="button" class="st-shot" aria-pressed="false" aria-label="A closer look: ${esc(i.name)}"><img src="${esc(i.img)}" alt="" width="800" height="800" decoding="async"${n ? '' : ' fetchpriority="high"'}${n > 1 ? ' loading="lazy"' : ''}><span>Look closer</span></button>
      ${why ? `<span class="st-why">${esc(why)}</span>` : ''}
      <div class="st-side"><p class="st-picky">${PICKY}<span class="st-says" aria-live="polite">${esc(says(i, 0))}</span></p>
        <h3${name.length > 25 ? ' class="st-long"' : ''}>${esc(name)}</h3>
        <a class="st-go" href="${esc(i.url)}" target="_blank" rel="noopener noreferrer" aria-label="${sized ? 'Pick size' : 'Buy'}: ${esc(i.name)}, ${esc(i.price)}"><span>${esc(i.price)}</span><b>${sized ? 'Pick size' : 'Buy'}</b></a></div></li>`; };
  const left = () => more.length ? `<p>${more.length === 1 ? "One more thing I haven't shown you." : `${more.length} more things I haven't shown you.`}</p><button type="button" class="st-again" data-testid="deck-more">Show me ${more.length > MORE ? 'five more' : 'the rest'}</button>`
    : `<p>That's everything I own.</p><button type="button" class="st-again" data-back data-testid="deck-back">Back to the first one</button>`;
  const html = () => `<section class="st-front" aria-label="Featured" data-testid="store-featured"><div class="st-bar"><h2>Featured</h2><span class="st-arrows"><button type="button" data-step="-1" aria-label="The one before">&#8592;</button><button type="button" data-step="1" aria-label="The next one">&#8594;</button></span></div>
      <ul class="st-deck" tabindex="0" aria-label="Featured items, swipe sideways">${first.map(card).join('')}<li class="st-card st-end">${PICKY}<div>${left()}</div></li></ul></section>`;

  const wire = el => {
    const row = el.querySelector('.st-deck'), end = row.querySelector('.st-end'), arrows = el.querySelectorAll('[data-step]'), taps = new Map(), by = new Map(items.map(i => [i.id, i]));
    const calm = matchMedia('(prefers-reduced-motion: reduce)'), go = c => c && row.scrollTo({ left: c.offsetLeft - row.firstElementChild.offsetLeft, behavior: calm.matches ? 'instant' : 'smooth' });
    const now = () => [...row.children].reduce((a, c) => Math.abs(c.offsetLeft - row.firstElementChild.offsetLeft - row.scrollLeft) < Math.abs(a.offsetLeft - row.firstElementChild.offsetLeft - row.scrollLeft) ? c : a);
    const ends = () => { arrows[0].disabled = row.scrollLeft < 8; arrows[1].disabled = row.scrollLeft > row.scrollWidth - row.clientWidth - 8; };
    row.addEventListener('scroll', ends, { passive: true }); ends();
    el.addEventListener('click', e => {
      const b = e.target.closest('button, a'), c = b?.closest('.st-card'), id = c?.dataset.id;
      if (!b) return;
      if (b.dataset.step) { const l = [...row.children]; go(l[Math.min(l.length - 1, Math.max(0, l.indexOf(now()) + +b.dataset.step))]); return; }
      if (b.matches('.st-go')) { tell(id, 'deck'); return; }
      if (b.matches('.st-shot')) {
        const n = (taps.get(id) || 0) + 1; taps.set(id, n); if (n === 1) tell(id, 'look');
        const near = b.getAttribute('aria-pressed') !== 'true'; b.setAttribute('aria-pressed', String(near)); b.querySelector('span').textContent = near ? 'Step back' : 'Look closer';
        const p = c.querySelector('.st-picky'), w = p.querySelector('.st-says'); w.textContent = says(by.get(id), n);
        p.classList.remove('st-hop'); void p.offsetWidth; p.classList.add('st-hop'); return;
      }
      if (b.matches('.st-again')) {
        if ('back' in b.dataset) { go(row.firstElementChild); return; }
        const next = more.splice(0, MORE); end.insertAdjacentHTML('beforebegin', next.map(i => card({ i, why: '' })).join('')); end.querySelector('div').innerHTML = left(); ends();
        const c1 = [...row.children].find(x => x.dataset.id === next[0].id); go(c1); c1.querySelector('.st-shot').focus({ preventScroll: true });
      }
    });
  };
  return { html, wire };
}
