// js/store.js: Picky's Store (docs/casino.md, "Picky's Store"). Everything on it, prices too, comes from casino_store(), which
// answers nothing until the store is open: then this page is an empty room and sends the visitor home. The shop itself
// (Printify's Pop-Up Store) takes the money, prints, ships and answers for it, on its own pages: a card here opens the item there.
// Buying gives nothing in the casino, and no word here may suggest it does (docs/casino.md, "Merch gives nothing in the casino").
import { supabase } from './supabaseClient.js';
import { SHELVES, shelfOf, find } from './storeFind.js';
import { deck } from './storeDeck.js';

const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

// the bowl hats are one cap 46 times: only what's different is on the card, the full name is for the shop and screen readers
// a link that opens at the sizes (store.mjs, pageOf) is one with a size to pick: the button says so
const item = (i, n, lazy) => { const on = shelfOf(i), bowl = on === 'bowl', sized = i.url.includes('#'), buy = sized ? 'Pick size' : 'Buy';
  return `<li class="st-item st-on-${on}${/^cap-/.test(i.id) ? ' st-cap' : ''}${sized ? ' st-sized' : ''}" data-testid="store-${esc(i.id)}"><a href="${esc(i.url)}" target="_blank" rel="noopener noreferrer" aria-label="${buy}: ${esc(i.name)}, ${esc(i.price)}">
      <span class="st-pic"><img src="${esc(i.img)}" alt="" width="800" height="800" decoding="async"${lazy || n > 3 ? ' loading="lazy"' : ''}></span>
      <span class="st-name">${esc(bowl ? i.name.replace(/ Performance Cap$/, '') : i.name)}</span>${bowl ? '' : `<span class="st-blurb">${esc(i.blurb)}</span>`}
      <span class="st-row"><span class="st-price">${esc(i.price)}</span><span class="st-buy">${buy}</span></span></a></li>`; };
const NOTE = { shirts: 'They open on a large. Tap your size, and your color if it comes in more than one, then Add to cart.',
  bowl: "One for every bowl: search the town or what he's wearing. All one Imperial cap, stitched on the front, with an adjustable strap. The page you buy it on shows a flat drawing, so go by the photo here." };
const shelf = (key, title, list, lazy) => `<section aria-label="${title}"><h2 class="st-head">${title}</h2>${NOTE[key] ? `<p class="st-q">${NOTE[key]}</p>` : ''}<ul class="st-grid" data-testid="store-shelf-${key}">${list.map((i, n) => item(i, n, lazy)).join('')}</ul></section>`;

// What somebody goes for, once a visit for each thing: the store keeps one fading number (docs/casino.md, "The Featured deck"). If it can't, nobody notices.
const told = new Set();
const tell = (id, kind) => { if (id && !told.has(id + kind)) { told.add(id + kind); supabase.rpc('casino_store_tap', { p_item: id, p_kind: kind }).then(() => {}, () => {}); } };

export async function openStore(el) {
  const { data: { session } } = await supabase.auth.getSession();
  // asked together; what people like may come late or never, and the page doesn't wait for it: then the deck is the starters
  const liked = session && supabase.rpc('casino_store_shown').then(r => r.data, () => null);
  const { data } = session ? await supabase.rpc('casino_store') : {};
  if (!data?.items?.length) { location.replace('./index.html'); return; }
  document.title = "Picky's Store | CFB Pick'em";
  const front = deck(data.items, await Promise.race([liked, new Promise(d => setTimeout(d, 400))]), esc, tell);
  const shelves = SHELVES.map(([key, chip, title]) => [key, chip, title, data.items.filter(i => shelfOf(i) === key)]).filter(s => s[3].length);
  el.innerHTML = `<div class="st-top"><h1>Picky's Store</h1>
      <input class="st-find" type="search" placeholder="Search" aria-label="Search the store: a town, a color, what he's wearing" autocomplete="off" enterkeyhint="search" data-testid="store-find"></div>
    ${data.preview ? '<p class="st-q" data-testid="store-preview">A preview: nobody else can see this page yet.</p>' : ''}
    <nav class="st-chips" aria-label="What to show" data-testid="store-chips"><a href="#all">All</a>${shelves.map(([key, chip]) => `<a href="#${key}" data-testid="store-chip-${key}">${chip}</a>`).join('')}</nav>
    <div id="st-front">${front.html()}
    <p class="st-lead">Things to wear while you lose.</p>
    <p class="st-q" data-testid="store-costs">Every sale helps cover the AI and server bill for Picky and this site. He talks a lot.</p>
    <p class="st-q" data-testid="store-how">Tap one, add it to the cart, check out. Most things ship for $5 to $9.</p></div>
    <div id="st-list"></div>
    <section class="st-more">
      <h2>Checking out</h2>
      <p>Checkout asks for your name, email, phone, address and card. If your phone shows a pay button at the top, it fills those in for you. Want two things? Add the first, come back here for the second: the cart keeps both.</p>
      <h2>Shipping</h2>
      <p>Everything is made after you order it. Printify says that usually takes 2 to 7 business days, then 2 to 5 more in the mail. The cart guesses the shipping, and it can go up by a dollar once your address is in. You see the full price before you pay. Tracking comes by email.</p>
      <h2>Something wrong with it?</h2>
      <p>If it shows up damaged or misprinted, write to the support address in your order email within 30 days, with a photo, and they'll reprint it or refund you. Since each one is made for you, there are no returns or exchanges, so check the size guide first.</p>
      <h2>Who you're buying from</h2>
      <p>Picky's league sells it. Printify takes the payment, prints it, ships it and answers the support email.</p>
    </section>`;
  const list = el.querySelector('#st-list'), box = el.querySelector('.st-find'), chips = el.querySelector('.st-chips'), win = el.querySelector('#st-front');
  const draw = () => {
    const at = shelves.some(s => s[0] === location.hash.slice(1)) ? location.hash.slice(1) : 'all', said = box.value.trim();
    for (const a of chips.children) { const on = !said && a.hash === `#${at}`; if (on) a.setAttribute('aria-current', 'true'); else a.removeAttribute('aria-current'); if (on) chips.scrollTo({ left: a.offsetLeft - 60 }); }
    win.hidden = at !== 'all' || !!said;   // the deck is for looking around; a shelf or a search starts at the top
    if (!said) { list.innerHTML = shelves.filter(s => at === 'all' || s[0] === at).map(([key, , title, items]) => shelf(key, title, items, at === 'all')).join(''); return; }
    const hits = find(data.items, said);
    list.innerHTML = hits.length ? shelf('found', hits.length === 1 ? 'Found it' : `${hits.length} found`, hits)
      : `<p class="st-none" data-testid="store-none">Nothing like that. Try a town, a color or what he's wearing.</p>`;
  };
  const top = () => { const y = (win.hidden ? list : win).getBoundingClientRect().top + scrollY - chips.offsetHeight; if (scrollY > y) scrollTo({ top: y, behavior: 'instant' }); };   // the buttons stay put, so measure what's under them
  addEventListener('hashchange', () => { box.value = ''; draw(); top(); });
  chips.addEventListener('click', e => { if (e.target.hash === (location.hash || '#all')) { box.value = ''; draw(); top(); } });   // the same chip again changes no hash
  let typed; box.addEventListener('input', () => { draw(); clearTimeout(typed);   // a search that stopped at one, two or three things: that's what they were after
    typed = setTimeout(() => { const said = box.value.trim(), hits = said ? find(data.items, said) : []; if (hits.length < 4) for (const i of hits) tell(i.id, 'look'); }, 1500); });
  list.addEventListener('click', e => { const c = e.target.closest('a') && e.target.closest('.st-item'); if (c) tell(c.dataset.testid.slice(6), 'open'); });
  box.addEventListener('keydown', e => { if (e.key === 'Enter') box.blur(); });   // the keyboard gets out of the way
  front.wire(win);
  draw();
}
