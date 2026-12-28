#!/usr/bin/env node
// Picky's Store (docs/casino.md, "Picky's Store"): from an empty shop on Printify to an open one. Production, at once.
//   node tools/casino/store.mjs plan           what would be made, and the art against its sizes; asks nobody anything
//   node tools/casino/store.mjs load [ID ...]  makes the products (or only those) and stops: nothing is published, connected or opened.
//                                              Works before the shop is a Pop-Up Store. `go` finds these again and makes no second one
//   node tools/casino/store.mjs go [--hold]    makes the products, connects the orders, tries an unpaid one and the real
//                                              checkout, then opens the store and the lounge (--hold: all but opening).
//                                              Safe to run again: it picks up where it stopped. Tells nobody.
//   node tools/casino/store.mjs check          every item for sale can still be bought; the store closes itself if not
// The caps (ids cap-...) are many and alike: one that can't be made, priced or bought is left out by name, it never stops or closes the store.
// The shop's key is in the keychain (CFB_PICKEM__PRINTIFY_TOKEN). What's for sale, with prices, is ~/picky-merch/print/items.json:
// this repo is public and nobody sees a price before the store is open. lounge.sh turns the store and the lounge off and on.
// STORE_DB, STORE_ITEMS, STORE_PAGES, PRINTIFY_API, PRINTIFY_TOKEN, MERCH_HOOK, STRIPE point it at a made-up shop (e2e/store.mjs).
import { execFileSync } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, extname, join } from 'node:path';

const E = process.env, home = homedir(), root = new URL('../..', import.meta.url).pathname;
const itemsFile = E.STORE_ITEMS || join(home, 'picky-merch/print/items.json');
let about, items;
const key = s => execFileSync('security', ['find-generic-password', '-s', s, '-w'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
const say = (...a) => console.log(...a), stop = m => { throw new Error(m); }, wait = ms => new Promise(r => setTimeout(r, ms));
const q = s => `'${String(s).replace(/'/g, "''")}'`;
let ref; const casino = () => ref ||= JSON.parse(readFileSync(join(home, 'cfb-pickem-private/casino_home.json'), 'utf8')).ref;

/** One statement on the casino's database, as rows. It may carry the shop's key: only ever in a private file, never on a command line. */
function sql(text) {
  const dir = mkdtempSync('/tmp/store-'), f = join(dir, 'q.sql');
  try {
    writeFileSync(f, E.STORE_DB ? `with q as (${text}) select coalesce(json_agg(q), '[]') from q` : text, { mode: 0o600 });
    const out = E.STORE_DB ? execFileSync('psql', [E.STORE_DB, '-tA', '-v', 'ON_ERROR_STOP=1', '-f', f], { encoding: 'utf8' })
      : execFileSync('supabase', ['db', 'query', `--remote=${casino()}`, '--yes', '-o', 'json', '-f', f],
        { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], env: { ...E, SUPABASE_ACCESS_TOKEN: E.SUPABASE_ACCESS_TOKEN || key('CFB_PICKEM__SUPABASE_ACCESS_TOKEN') } });
    const r = JSON.parse(out); return Array.isArray(r) ? r : r.rows;
  } finally { rmSync(dir, { recursive: true }); }
}
let token;
async function api(method, path, body) {
  const ask = () => fetch((E.PRINTIFY_API || 'https://api.printify.com') + '/v1' + path, { method, signal: AbortSignal.timeout(60_000),
    headers: { authorization: `Bearer ${token}`, 'user-agent': 'order-check', ...(body && { 'content-type': 'application/json' }) }, body: body && JSON.stringify(body) });
  // a dropped line: again, but never something that could then exist twice
  const once = () => ask().catch(e => method === 'GET' || /cancel/.test(path) ? wait(1000).then(ask) : stop(`no answer from the shop to ${method} ${path} (${e.cause?.code || e.message}). Run it again.`));
  let r = await once(); for (let i = 0; r.status === 429 && i < 5; i++) { await wait(E.STORE_DB ? 50 : 15_000); r = await once(); }   // too fast for it: it did nothing, ask again
  const t = await r.text();
  if (!r.ok) stop(`the shop answered ${r.status} to ${method} ${path}: ${t.slice(0, 300)}`);
  return t ? JSON.parse(t) : {};
}

/** Every page of a list, until there's nothing: its own count of them runs behind. */
async function all(path) { const out = []; for (let page = 1, r; ; page++) { r = (await api('GET', `${path}?limit=50&page=${page}`)).data; if (!r.length) return out; out.push(...r); } }
const cap = it => /^cap-/.test(it.id);
/** fn over a list, n at a time, answers in order. */
async function pool(list, n, fn) { const out = [], todo = list.entries(); await Promise.all(Array.from({ length: n }, async () => { for (const [i, x] of todo) out[i] = await fn(x); })); return out; }
const catalog = {}, blanks = it => catalog[`${it.blueprint}/${it.provider}`] ||= api('GET', `/catalog/blueprints/${it.blueprint}/print_providers/${it.provider}/variants.json`);
const png = f => { const b = readFileSync(f); return { b, w: b.readUInt32BE(16), h: b.readUInt32BE(20), clear: b[25] === 6 }; };
const art = it => png(join(dirname(itemsFile), it.art));
/** Where the art goes in a print area of W x H: as big as it fits in its share of it. `sharp`: its pixels for each one printed. */
export function place(a, [fw, fh, x, y], W, H) {
  const scale = Math.min(fw, fh * H * (a.w / a.h) / W);
  return { scale: +scale.toFixed(4), y, xs: [x].flat(), sharp: a.w / (scale * W) };
}
/** Left for the seller, in dollars, counting everything against us: 10.25% tax on making and mailing it, 2.9% + 30c for the card. */
export const profit = (price, cost, ship) => price - cost - 0.1025 * (cost + ship) - 0.029 * (price + ship) - 0.3;

/** The pictures shown for an item, best one first: `view` in items.json names it (a mug's own first one is the blank middle). Null: they already are. */
export function views(it, images) {
  const shown = images.filter(i => i.is_selected_for_publishing), best = it.view && shown.find(i => i.src.includes(`camera_label=${it.view}`) && !i.is_default);
  return best ? [best, ...shown.filter(i => i !== best)] : null;
}

/** Does the buyer have a size to pick? Then its page opens on a large: left alone, the shop picks (one hoodie was an M). Null: no large to be had. */
const size = /(?:^| )(S|M|L|XL)(?: |$)/, sized = vs => vs.length > 1 && vs.some(v => size.test(v.title));
export const opensOn = vs => { const large = sized(vs) ? vs.filter(v => v.title.match(size)?.[1] === 'L' && v.is_available !== false) : []; return large.find(v => v.is_default) || large[0] || null; };
/** An item's page, from our store: with sizes, at the sizes and not at the top, where a phone shows Add to cart and no sizes. A link there can't pick the size or skip a step (12-27). */
export const pageOf = (url, vs) => sized(vs) ? `${url}#:~:text=Size%20guide` : url;

/** Our own photo of it ("pic" in items.json), on the shop's public shelf of uploads: put there once, named after what's in it. */
let shelf; async function photo(it) {
  const b = readFileSync(join(dirname(itemsFile), it.pic)), name = `${it.id}-${createHash('sha256').update(b).digest('hex').slice(0, 10)}${extname(it.pic)}`;
  return ((await (shelf ||= all('/uploads.json'))).find(u => u.file_name === name) || await api('POST', '/uploads/images.json', { file_name: name, contents: b.toString('base64') })).preview_url;
}

async function product(shop, it, have, draft) {
  const cat = await blanks(it);
  const vs = cat.variants.filter(v => Object.entries(it.only).every(([k, re]) => v.options[k] == null || new RegExp(re).test(v.options[k].replace(/[″”]/g, '"'))));
  if (!vs.length) stop(`${it.name}: nothing matches ${JSON.stringify(it.only)}; they have ${[...new Set(cat.variants.map(v => v.title))].slice(0, 60).join(', ')}`);
  const a = art(it), areas = new Map();   // sizes that share a print area go together
  for (const v of vs) {
    const p = v.placeholders.find(h => new RegExp(it.area).test(h.position)) || stop(`${it.name}: no ${it.area} to print on, only ${v.placeholders.map(h => h.position)}`);
    const k = `${p.position} ${p.width}x${p.height}`; areas.set(k, { p, ids: [...(areas.get(k)?.ids || []), v.id] });
  }
  for (const [k, { p }] of areas) { const s = place(a, it.fit, p.width, p.height); say(`  ${it.name}: ${k}, art at ${Math.round(100 * s.sharp)}% of the print's own sharpness`); if (s.sharp < 0.6) stop(`${it.art} is too small for ${k}`); }
  const words = `${it.spec ? it.spec + ' ' : ''}${it.blurb}\n\n${about}`; let p = have.find(x => x.title === it.name);
  if (!p) {
    const img = await api('POST', '/uploads/images.json', { file_name: it.art, contents: a.b.toString('base64') });
    p = await api('POST', `/shops/${shop}/products.json`, { title: it.name, description: words, blueprint_id: it.blueprint, print_provider_id: it.provider,
      variants: vs.map(v => ({ id: v.id, price: it.price * 100, is_enabled: true })),
      print_areas: [...areas.values()].map(({ p: h, ids }) => { const s = place(a, it.fit, h.width, h.height);
        return { variant_ids: ids, placeholders: [{ position: h.position, ...(h.decoration_method && { decoration_method: h.decoration_method }), images: s.xs.map(x => ({ id: img.id, x, y: s.y, scale: s.scale, angle: 0 })) }] }; }) });
  }
  const said = p.description === words; if (!said) await api('PUT', `/shops/${shop}/products/${p.id}.json`, { description: words });
  const front = cap(it) && p.images.find(i => i.is_default);   // the shop draws the caps' other views with nothing on them: only the front is shown
  if (front && p.images.some(i => i !== front && i.is_selected_for_publishing)) await api('PATCH', `/shops/${shop}/products/${p.id}/mockup-selection.json`, { groups: [{ variant_ids: front.variant_ids, mockup_ids: [front.mockup_id] }] });
  const order = !draft && views(it, p.images);
  if (order) { await api('PATCH', `/shops/${shop}/products/${p.id}/mockup-selection.json`, { groups: [{ variant_ids: order[0].variant_ids, mockup_ids: order.map(i => i.mockup_id) }] }); p = await api('GET', `/shops/${shop}/products/${p.id}.json`); }
  // big sizes cost more to make: they carry their own difference, to the dollar
  const on = p.variants.filter(v => v.is_enabled), least = Math.min(...on.map(v => v.cost));
  const first = opensOn(on), variants = on.map(v => ({ id: v.id, price: it.price * 100 + Math.ceil((v.cost - least) / 100) * 100, is_enabled: true, cost: v.cost, title: v.title }));
  const worst = Math.min(...variants.map(v => profit(v.price / 100, v.cost / 100, it.ship)));
  say(`  ${it.name}: costs $${(least / 100).toFixed(2)} and up, sells for $${it.price}, leaves at least $${worst.toFixed(2)}`);
  if (worst < 1) stop(`${it.name} would leave $${worst.toFixed(2)}. Raise its price in items.json.`);
  const priced = variants.every(v => p.variants.find(x => x.id === v.id).price === v.price) && (!first || first.is_default), live = () => /^https:/.test(p.external?.handle || '');
  if (!priced) await api('PUT', `/shops/${shop}/products/${p.id}.json`, { variants: variants.map(({ id, price }) => ({ id, price, is_enabled: true, ...(first && { is_default: id === first.id }) })) });
  const out = p.variants.some(v => v.is_enabled && v.is_available === false);
  if (out) say(`  ${it.name}: some sizes are out of stock right now`);
  if (draft) return { it };
  if (!priced || !said || order || !live()) {   // a new price, new words, another first size or picture is on its page only once it's published again
    await api('POST', `/shops/${shop}/products/${p.id}/publish.json`, { title: true, description: true, images: true, variants: true, tags: true, keyFeatures: true, shipping_template: true })
      .catch(e => say(`  ${it.name}: ${e.message}`));
    for (let i = 0; i < 20 && !live(); i++) { await wait(E.STORE_DB ? 50 : 3000); p = await api('GET', `/shops/${shop}/products/${p.id}.json`); }
    if (!live()) return { it, stuck: true };
  }
  const max = Math.max(...variants.map(v => v.price)) / 100;
  return { it, url: pageOf(p.external.handle, on), variant: variants[0].id, product: p.id, img: it.pic ? await photo(it) : (p.images.find(i => i.is_default) || p.images[0]).src, find: [it.find, it.only.color?.replace(/[\^$]/g, '')].filter(Boolean).join(' '), price: max > it.price ? `$${it.price} to $${max}` : `$${it.price}` };
}

/** A buyer's own steps on a phone, up to the card form, for each item. Types nothing and pays nothing. What's wrong, or null. */
async function buyable(list) {
  const { chromium, devices } = await import('./e2e/node_modules/playwright/index.mjs');
  const b = await chromium.launch();
  try {
    const one = async ({ id, url, name, price }) => {
      const c = await b.newContext({ ...devices['iPhone 13'] }), p = await c.newPage(), t = 20_000;
      try {
        const r = await p.goto(E.STORE_PAGES ? E.STORE_PAGES + new URL(url).pathname : url, { waitUntil: 'domcontentloaded', timeout: 30_000 });
        if (r.status() !== 200) return { id, why: `${name}: its page answers ${r.status()}` };
        await p.getByText(name, { exact: false }).first().waitFor({ state: 'attached', timeout: t });
        if (!(await p.textContent('body')).includes(price.split(' ')[0])) return { id, why: `${name}: its page doesn't say ${price}` };
        const add = p.getByRole('button', { name: /add to cart/i }).first(), out = p.getByRole('button', { name: /check\s?out/i }).first();
        await add.waitFor({ timeout: t });
        for (let i = 0; i < 6 && !await out.isVisible(); i++) { await add.click({ timeout: t }).catch(() => {}); await out.waitFor({ timeout: 4000 }).catch(() => {}); }   // the page wakes up a moment after it shows
        await out.click({ timeout: t });
        for (let i = 0; i < (E.STORE_DB ? 12 : 80); i++) { if (p.frames().some(f => f.url().startsWith(E.STRIPE || 'https://js.stripe.com/'))) return null; await wait(250); }
        return { id, why: `${name}: the checkout never got to a card form` };
      } catch (e) { return { id, why: `${name}: ${e.message.split('\n')[0]}` }; } finally { await c.close(); }
    };
    const bad = (await pool(list, 6, one)).filter(Boolean);   // a busy Mac is too slow for a good item too: a few that failed get another try, one at a time
    return bad.length > 10 ? bad : (await pool(list.filter(x => bad.some(b => b.id === x.id)), 1, one)).filter(Boolean);
  } finally { await b.close(); }
}

/** An order nobody pays for, to somebody who doesn't exist: does the shop tell us, and can we read it back? Then it's cancelled. */
async function tryOrder(shop, p) {
  const since = sql('select clock_timestamp()::text as t')[0].t;
  const { id } = await api('POST', `/shops/${shop}/orders.json`, { external_id: `test-${Date.now()}`, label: 'connection test', shipping_method: 1, send_shipping_notification: false,
    line_items: [{ product_id: p.product, variant_id: p.variant, quantity: 1 }],
    address_to: { first_name: 'Connection', last_name: 'Test', email: 'test@example.com', phone: '', country: 'US', region: 'NY', address1: '350 5th Ave', address2: '', city: 'New York', zip: '10118' } });
  try {
    if (sql(`select public.casino_merch_get('/orders/' || ${q(id)} || '.json')->>'id' as id`)[0].id !== id) stop("the casino can't read an order back from the shop");
    for (let i = 0; ; i++) {
      if (sql(`select heard_at > ${q(since)}::timestamptz as ok from public.casino_lounge_cfg where id`)[0].ok) break;
      if (i > 25) stop("the shop never told the casino about its order"); await wait(E.STORE_DB ? 100 : 3000);
    }
  } finally {
    await api('POST', `/shops/${shop}/orders/${id}/cancel.json`).catch(() => {});
    const s = await api('GET', `/shops/${shop}/orders/${id}.json`).then(o => o.status, () => 'unknown');
    if (!/^cancell?ed$/.test(s)) stop(`the test order ${id} is still "${s}": cancel it in the Printify app before anything else. The store stays closed.`);
  }
}

async function connect(shop) {
  const word = randomBytes(24).toString('hex'), url = E.MERCH_HOOK || `https://${casino()}.supabase.co/functions/v1/merch-order`;
  const vault = (n, v) => sql(`select case when exists (select 1 from vault.secrets where name = ${q(n)}) then (select vault.update_secret(id, ${q(v)})::text from vault.secrets where name = ${q(n)}) else vault.create_secret(${q(v)}, ${q(n)})::text end as x`);
  vault('casino_merch_token', token); vault('casino_merch_secret', word);
  sql(`select public.casino_store_shop(${q(shop)}) as x`);
  for (const h of await api('GET', `/shops/${shop}/webhooks.json`)) if (h.url === url) await api('DELETE', `/shops/${shop}/webhooks/${h.id}.json?host=${new URL(url).host}`);
  for (const topic of ['order:created', 'order:updated', 'order:sent-to-production', 'order:refunded']) await api('POST', `/shops/${shop}/webhooks.json`, { topic, url, secret: word });
}

async function shopOf() {
  token = E.PRINTIFY_TOKEN || (() => { try { return key('CFB_PICKEM__PRINTIFY_TOKEN'); } catch { return stop('no shop key yet: security add-generic-password -U -a drake -s CFB_PICKEM__PRINTIFY_TOKEN -w'); } })();
  const shops = await api('GET', '/shops.json'), mine = shops.filter(s => /pop|storefront/i.test(s.sales_channel));
  const shop = mine.length === 1 ? mine[0] : shops.length === 1 ? shops[0] : stop(`which shop? ${JSON.stringify(shops)}`);
  return { shop, have: await all(`/shops/${shop.id}/products.json`) };
}
/** The caps, a few at a time: the ones that worked, and why the others didn't. */
async function caps(list, fn) {
  const all = await pool(list.filter(cap), 3, it => fn(it).then(m => m.stuck ? { why: `${it.name}: made but not on sale yet, tap Publish on it in the Printify app` } : m, e => ({ why: e.message.startsWith(it.name) ? e.message : `${it.name}: ${e.message}` })));
  return { made: all.filter(m => !m.why), out: all.flatMap(m => m.why || []) };
}
async function load(ids) {
  const list = ids.length ? items.filter(i => ids.includes(i.id)) : items;
  if (!list.length || list.length < ids.length) stop(`items.json has ${items.map(i => i.id).join(', ')}`);
  const { shop, have } = await shopOf(); say(`Shop: ${shop.title} (${shop.sales_channel})`);
  for (const it of list.filter(i => !cap(i))) await product(shop.id, it, have, true);
  const out = (await caps(list, it => product(shop.id, it, have, true))).out;
  say(`${list.length - out.length} in the shop. Nothing is published or open.`); if (out.length) stop(`left out: ${out.join('. ')}`);
}

async function go(hold) {
  const { shop, have } = await shopOf(), made = [];
  if (/disconnected|custom/i.test(shop.sales_channel)) stop(`"${shop.title}" isn't a Pop-Up Store yet (${shop.sales_channel})`);
  say(`Shop: ${shop.title} (${shop.sales_channel})`);
  for (const it of items.filter(i => !cap(i))) made.push(await product(shop.id, it, have));
  const stuck = made.filter(m => m.stuck).map(m => m.it.name);
  if (stuck.length) stop(`made but not on sale yet: ${stuck.join(', ')}. Tap Publish on each in the Printify app, then run this again.`);
  const more = await caps(items, it => product(shop.id, it, have)), out = more.out; made.push(...more.made);
  await connect(shop.id); say('Orders connected');
  await tryOrder(shop.id, made.find(m => m.it.id === 'sticker') || made[0]); say('An unpaid order came through, was read back and is cancelled');
  const bad = await buyable(made.map(m => ({ id: m.it.id, url: m.url, name: m.it.name, price: m.price }))), worst = bad.filter(b => !cap(b));
  if (worst.length) stop(`can't be bought yet, so the store stays closed. ${worst.map(b => b.why).join('. ')}`);
  out.push(...bad.map(b => b.why)); const good = made.filter(m => !bad.some(b => b.id === m.it.id));
  say(`${good.length} items get to the card form`);
  if (out.length) say(`Left out of the store, run this again once fixed: ${out.join('. ')}`);
  sql(`select public.casino_store_put(${q(JSON.stringify(good.map((m, i) => ({ id: m.it.id, sort: i, name: m.it.name, blurb: m.it.blurb, price: m.price, url: m.url, img: m.img, find: m.find }))))}::jsonb, ${!hold}) as x`);
  say(hold ? 'Ready. Nothing is open: tools/casino/lounge.sh open' : "Picky's Store and the Members' Lounge are open. Nobody was told.");
}

const [cmd, ...rest] = process.argv.slice(2);
if (import.meta.url === `file://${process.argv[1]}`) try {
  if (['plan', 'load', 'go'].includes(cmd)) ({ about, items } = JSON.parse(readFileSync(itemsFile, 'utf8')));
  if (cmd === 'plan') for (const it of items) { const a = art(it); say(`${it.name}  $${it.price}  ${it.art} ${a.w}x${a.h}${a.clear ? '' : ' NOT TRANSPARENT'}`); }
  else if (cmd === 'load') await load(rest);
  else if (cmd === 'go') await go(rest[0] === '--hold');
  else if (cmd === 'check') {
    const bad = await buyable(sql('select id, name, price, url from public.casino_store_items')), worst = bad.filter(b => !cap(b));
    if (worst.length) { sql('select public.casino_store_shut() as x'); stop(`store closed: ${worst.map(b => b.why).join('. ')}`); }
    if (bad.length) sql(`delete from public.casino_store_items where id in (${bad.map(b => q(b.id))}) returning id`);
    say(bad.length ? `Taken out of the store: ${bad.map(b => b.why).join('. ')}` : 'Everything can be bought');
  } else say(readFileSync(new URL(import.meta.url), 'utf8').split('\n').slice(1, 12).join('\n'));
} catch (e) { console.error(`Stopped: ${e.message}`); process.exitCode = 1; }
