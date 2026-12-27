// js/store.js: Picky's Store (docs/casino.md, "Picky's Store"). Everything on it, prices too, comes from casino_store(), which
// answers nothing until the store is open: then this page is an empty room and sends the visitor home. The shop itself
// (Printify's Pop-Up Store) takes the money, prints, ships and answers for it, on its own pages.
import { supabase } from './supabaseClient.js';

const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

const item = i => `<li class="st-item" data-testid="store-${esc(i.id)}"><img src="${esc(i.img)}" alt="${esc(i.name)}" width="600" height="600" loading="lazy">
      <div><div class="st-row"><h2>${esc(i.name)}</h2><span class="st-price">${esc(i.price)}</span></div><p>${esc(i.blurb)}</p>
      <a class="st-buy" href="${esc(i.url)}" target="_blank" rel="noopener noreferrer" aria-label="Buy the ${esc(i.name)}">Buy it</a></div></li>`;

export async function openStore(el) {
  const { data: { session } } = await supabase.auth.getSession();
  const { data } = session ? await supabase.rpc('casino_store') : {};
  if (!data?.items?.length) { location.replace('./index.html'); return; }
  document.title = "Picky's Store | CFB Pick'em";
  // the caps are dozens of one hat (ids cap-..., tools/casino/store.mjs): their own shelf at the end, two across on a phone
  const caps = data.items.filter(i => /^cap-/.test(i.id)), rest = data.items.filter(i => !caps.includes(i));
  el.innerHTML = `<h1>Picky's Store</h1>
    ${data.preview ? '<p class="st-q" data-testid="store-preview">A preview: nobody else can see this page yet.</p>' : ''}
    <p class="st-lead">Things to wear while you lose.${data.lounge ? ` Any one of them gets you into the <b>Members' Lounge</b>, a back room in the casino with two more games.` : ''}</p>
    ${caps.length && rest.length ? `<p class="st-lead"><a href="#caps" data-testid="store-to-caps">Straight to the ${caps.length} performance caps</a></p>` : ''}
    <ul class="st-grid">${rest.map(item).join('')}</ul>
    ${caps.length ? `<h2 class="st-head" id="caps">Performance caps</h2><p class="st-lead">All the same Imperial cap: light, unstructured, Picky stitched on the front, one size with an adjustable strap.</p><ul class="st-grid st-caps">${caps.map(item).join('')}</ul>` : ''}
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
}
