// js/store.js: Picky's Store (docs/casino.md, "Picky's Store"). Everything on it, prices too, comes from casino_store(), which
// answers nothing until the store is open: then this page is an empty room and sends the visitor home. The shop itself
// (Printify's Pop-Up Store) takes the money, prints, ships and answers for it, on its own pages: a card here opens the item there.
import { supabase } from './supabaseClient.js';
import { SHELVES, shelfOf, find } from './storeFind.js';

const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

// the bowl hats are one cap 46 times: only what's different is on the card, the full name is for the shop and screen readers
const item = (i, n) => { const on = shelfOf(i), bowl = on === 'bowl';
  return `<li class="st-item st-on-${on}${/^cap-/.test(i.id) ? ' st-cap' : ''}" data-testid="store-${esc(i.id)}"><a href="${esc(i.url)}" target="_blank" rel="noopener noreferrer" aria-label="Buy the ${esc(i.name)}, ${esc(i.price)}">
      <span class="st-pic"><img src="${esc(i.img)}" alt="" width="800" height="800" decoding="async"${n < 4 ? '' : ' loading="lazy"'}></span>
      <span class="st-name">${esc(bowl ? i.name.replace(/ Performance Cap$/, '') : i.name)}</span>${bowl ? '' : `<span class="st-blurb">${esc(i.blurb)}</span>`}
      <span class="st-row"><span class="st-price">${esc(i.price)}</span><span class="st-buy">Buy</span></span></a></li>`; };
const NOTE = { bowl: "One for every bowl: search the town or what he's wearing. All one Imperial cap, stitched on the front, with an adjustable strap. The page you buy it on shows a flat drawing, so go by the photo here." };
const shelf = (key, title, list) => `<section aria-label="${title}"><h2 class="st-head">${title}</h2>${NOTE[key] ? `<p class="st-q">${NOTE[key]}</p>` : ''}<ul class="st-grid" data-testid="store-shelf-${key}">${list.map(item).join('')}</ul></section>`;

export async function openStore(el) {
  const { data: { session } } = await supabase.auth.getSession();
  const { data } = session ? await supabase.rpc('casino_store') : {};
  if (!data?.items?.length) { location.replace('./index.html'); return; }
  document.title = "Picky's Store | CFB Pick'em";
  const shelves = SHELVES.map(([key, chip, title]) => [key, chip, title, data.items.filter(i => shelfOf(i) === key)]).filter(s => s[3].length);
  el.innerHTML = `<h1>Picky's Store</h1>
    ${data.preview ? '<p class="st-q" data-testid="store-preview">A preview: nobody else can see this page yet.</p>' : ''}
    <p class="st-lead">Things to wear while you lose.${data.lounge ? ` Any one of them gets you into the <b>Members' Lounge</b>, a back room in the casino with two more games.` : ''}</p>
    <nav class="st-chips" aria-label="What to show" data-testid="store-chips"><a href="#all">All</a>${shelves.map(([key, chip]) => `<a href="#${key}" data-testid="store-chip-${key}">${chip}</a>`).join('')}</nav>
    <input class="st-find" type="search" placeholder="Search: taco, peach, black..." aria-label="Search the store" autocomplete="off" enterkeyhint="search" data-testid="store-find">
    <div id="st-list"></div>
    <section class="st-more">
      ${data.lounge ? `<h2>The Members' Lounge</h2>
      <p>Order with the email you sign in with here and the door opens by itself, usually within a day, once your order goes to print. Used another email? Type your order number at the lounge door in <a href="./casino.html">the casino</a>. One order lets one person in, and a refund closes the door again.</p>
      <p>The games are for play money, like the rest of the casino: no prizes, nothing to cash out. The pass comes with no Picky Bucks and better odds for nobody.</p>` : ''}
      <h2>Shipping</h2>
      <p>Everything is made after you order it, then mailed. Shipping is added at checkout, where you see the full price before you pay. Tracking comes by email.</p>
      <h2>Something wrong with it?</h2>
      <p>If it shows up damaged or misprinted, write to the support address in your order email within 30 days, with a photo, and they'll reprint it or refund you. Since each one is made for you, there are no returns or exchanges, so check the size guide first.</p>
      <h2>Who you're buying from</h2>
      <p>Picky's league sells it. Printify takes the payment, prints it, ships it and answers the support email.</p>
    </section>`;
  const list = el.querySelector('#st-list'), box = el.querySelector('.st-find'), chips = el.querySelector('.st-chips');
  const draw = () => {
    const at = shelves.some(s => s[0] === location.hash.slice(1)) ? location.hash.slice(1) : 'all', said = box.value.trim();
    for (const a of chips.children) { const on = !said && a.hash === `#${at}`; if (on) a.setAttribute('aria-current', 'true'); else a.removeAttribute('aria-current'); if (on) chips.scrollTo({ left: a.offsetLeft - 60 }); }
    if (!said) { list.innerHTML = shelves.filter(s => at === 'all' || s[0] === at).map(([key, , title, items]) => shelf(key, title, items)).join(''); return; }
    const hits = find(data.items, said);
    list.innerHTML = hits.length ? shelf('found', hits.length === 1 ? 'Found it' : `${hits.length} found`, hits)
      : `<p class="st-none" data-testid="store-none">Nothing like that. Try a town, a color or what he's wearing.</p>`;
  };
  const top = () => { const y = box.getBoundingClientRect().top + scrollY - chips.offsetHeight; if (scrollY > y) scrollTo({ top: y, behavior: 'instant' }); };   // the buttons stay put, so measure the box under them
  addEventListener('hashchange', () => { box.value = ''; draw(); top(); });
  chips.addEventListener('click', e => { if (e.target.hash === (location.hash || '#all')) { box.value = ''; draw(); top(); } });   // the same chip again changes no hash
  box.addEventListener('input', draw);
  box.addEventListener('keydown', e => { if (e.key === 'Enter') box.blur(); });   // the keyboard gets out of the way
  draw();
}
