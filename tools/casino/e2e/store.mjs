// tools/casino/e2e/store.mjs: Picky's Store from an empty shop to an open one (docs/casino.md, "Picky's Store"), against a made-up
// shop. LOCAL ONLY.   source /tmp/czlite/PORT/env.sh; node tools/casino/e2e/store.mjs   (STORE_ITEMS=... tries the real list)
// The made-up shop stands in for Printify's API, its storefront and the card form. tools/casino/store.mjs, the merch-order edge
// function (in Deno) and the database's signature check are the real ones; only reading an order back is a table instead of the web.
import { execFileSync, spawn } from 'node:child_process';
import { createHmac } from 'node:crypto';
import { createServer } from 'node:http';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { config, makeUser, session, rpcAs } from './lib.mjs';
const cfg = config('local'), PG = process.env.CASINO_PG, root = new URL('../../..', import.meta.url).pathname;
if (!/127\.0\.0\.1/.test(PG) || !/127\.0\.0\.1/.test(cfg.api)) throw new Error('local only');
const sql = q => execFileSync('psql', [PG, '-v', 'ON_ERROR_STOP=1', '-qAtc', q], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
let bad = 0; const ok = (c, m) => { if (!c) bad++; console.log(c ? 'PASS' : 'FAIL', m); };
const dir = mkdtempSync('/tmp/store-e2e-'), lit = s => `'${String(s).replace(/'/g, "''")}'`;

sql(`create schema if not exists extensions; create extension if not exists pgcrypto schema extensions; create schema if not exists vault;
  create table if not exists vault.secrets (id uuid primary key default gen_random_uuid(), name text unique, secret text); delete from vault.secrets;
  create or replace view vault.decrypted_secrets as select id, name, secret as decrypted_secret from vault.secrets;
  create or replace function vault.create_secret(s text, n text) returns uuid language sql as 'insert into vault.secrets (name, secret) values (n, s) returning id';
  create or replace function vault.update_secret(i uuid, s text) returns void language sql as 'update vault.secrets set secret = s where id = i';
  create table if not exists public.zz_store (id text primary key, o jsonb); delete from public.zz_store;
  create or replace function public.casino_merch_get(p_path text) returns jsonb language sql as $$
    select case when p_path like '/orders.json%' then (select jsonb_build_object('data', coalesce(jsonb_agg(o), '[]')) from public.zz_store)
      else (select o from public.zz_store where id = substr(p_path, 9, length(p_path) - 13)) end $$;
  delete from casino_merch_orders; delete from casino_store_items; delete from casino_lounge_passes;
  update casino_lounge_cfg set open = false, store = false, shop_id = null, heard_at = null`);

// ---- the made-up shop
const shop = { products: [], shelf: [], hooks: [], calls: [] }, how = {};
const variants = [...['Forest', 'Black', 'White', 'Red', 'Natural', 'Navy', 'Maroon'].flatMap((c, i) => ['S', 'M', 'L', 'XL', '2XL', '3XL', '11oz', '15oz', '3″ × 3″', 'One size'].map((s, j) => ({ id: 100 * i + j + 1, title: `${c} / ${s}`, options: { color: c, surface: c, size: s } })))];
const area = { 12: [4500, 5400], 49: [3852, 4398], 77: [3531, 2352], 68: [2475, 1155], 479: [2327, 1086], 1447: [1200, 675], 400: [900, 900], 6967: [1800, 750] };
const cost = id => ({ 12: 1129, 49: 1787, 77: 2158, 68: 644, 479: 711, 1447: 1612, 400: 142, 6967: 3200 }[id] * (how.dear === id ? 3 : 1));
const send = async (o, type, key = shop.hooks[0]?.secret, change = b => b) => {
  const h = shop.hooks.find(x => x.topic === type); if (!h || how.silent) return null;
  const body = JSON.stringify({ id: 'x', type, created_at: '2026-12-26', resource: { id: o.id, type: 'order', data: { shop_id: 777 } } });
  const r = await fetch(h.url, { method: 'POST', headers: { 'x-pfy-signature': 'sha256=' + createHmac('sha256', key).update(body).digest('hex') }, body: change(body) });
  return r.status;
};
const keep = o => { sql(`insert into zz_store values (${lit(o.id)}, ${lit(JSON.stringify(o))}) on conflict (id) do update set o = excluded.o`); return o; };
let n = 0, me;
const pages = (path, all) => { const at = +(path.match(/[?&]page=(\d+)/)?.[1] || 1); return { data: all.slice(2 * at - 2, 2 * at), last_page: 1 }; };   // two to a page and a count that's behind, like the real one: it has to read on until there's nothing
const answer = async (q, path, b) => {
  const p = path.replace(/^\/v1\/shops\/777/, ''), m = q.method; let x;
  if (path === '/v1/shops.json') return [{ id: 777, title: 'Made-up', sales_channel: how.channel || 'pop-up store' }];
  if (x = path.match(/blueprints\/(\d+)\//)) return { variants: variants.map(v => ({ ...v, placeholders: [...(x[1] === '1447' ? [{ position: 'front_dtf', decoration_method: 'dtf', width: 1500, height: 600 }] : []), { position: x[1] === '6967' ? 'front_embroidery' : 'front', decoration_method: /^(1447|6967)$/.test(x[1]) ? 'embroidery' : 'dtg', width: area[x[1]][0], height: area[x[1]][1] }] })) };
  if (path === '/v1/uploads/images.json') { const u = { id: `img${++n}`, file_name: b.file_name, preview_url: `https://img.example.test/${b.file_name}` }; shop.shelf.push(u); return u; }
  if (path.startsWith('/v1/uploads.json')) return pages(path, shop.shelf);
  if (p.startsWith('/products.json')) {
    if (m === 'GET') return pages(p, shop.products);
    const o = { id: `prod${++n}`, title: b.title, description: b.description, blueprint_id: b.blueprint_id, print_areas: b.print_areas, images: ['front', 'left'].map(c => ({ mockup_id: `${b.title} ${c}`, src: `https://img.example.test/pic.png?camera_label=${c}`, is_default: c === 'front', is_selected_for_publishing: true })),
      variants: b.variants.map(v => ({ ...v, title: variants.find(z => z.id === v.id).title, cost: cost(b.blueprint_id) * (how.dearCap && b.title === how.dearCap ? 2 : 1) + (/[23]XL/.test(variants.find(z => z.id === v.id).title) ? 240 : 0), is_available: true })) };
    shop.products.push(o); return o;
  }
  if (x = p.match(/^\/products\/(\w+)/)) {
    const o = shop.products.find(z => z.id === x[1]);
    if (m === 'PATCH') { const keep = b.groups.flatMap(g => g.mockup_ids); for (const i of o.images) i.is_selected_for_publishing = keep.includes(i.mockup_id), i.is_default = i.mockup_id === keep[0]; return {}; }
    if (m === 'PUT' && b.description) o.description = b.description;
    if (m === 'PUT') for (const v of b.variants || []) Object.assign(o.variants.find(z => z.id === v.id), v);
    if (/publish/.test(p) && !how.stuck) o.shown = Math.min(...o.variants.map(v => v.price)) / 100, o.external = { id: o.id, handle: `https://shop.example.test/${o.id}` }, o.lead = o.images.find(i => i.is_default).src;
    return o;
  }
  if (p.startsWith('/webhooks')) {
    if (m === 'GET') return shop.hooks;
    if (m === 'DELETE') { shop.hooks = shop.hooks.filter(h => !p.includes(h.id)); return {}; }
    const h = { ...b, id: `hook${++n}` }; shop.hooks.push(h); return h;
  }
  if (p === '/orders.json') { const o = keep({ id: `a1b2c3order${++n}`, status: 'on-hold', address_to: b.address_to, metadata: { order_type: 'api' } }); setTimeout(() => send(o, 'order:created'), 30); return { id: o.id }; }
  if (x = p.match(/^\/orders\/(\w+?)(\/cancel)?\.json/)) {
    const o = JSON.parse(sql(`select o from zz_store where id = ${lit(x[1])}`)); if (x[2] && !how.uncancelable) { o.status = 'canceled'; keep(o); } return o;
  }
  return null;
};
const page = o => `<title>${o.title}</title><h1>${o.title}</h1><p>$${o.shown}</p><button onclick="out.hidden=false">Add to cart</button>
  <button id="out" hidden onclick="document.body.insertAdjacentHTML('beforeend', '${how.dead || how.deadPage === o.title || how.deadOnce === o.title && delete how.deadOnce ? '<p>Checkout is not available</p>' : `<iframe src=${me}/card></iframe>`}')">Checkout</button>`;
const srv = createServer(async (q, r) => {
  let t = ''; for await (const c of q) t += c;
  const path = q.url.split('?')[0], b = t && JSON.parse(t); shop.calls.push([q.method, path, b]);
  if (path === '/card') return r.end('card form');
  const o = shop.products.find(x => path === `/p/${x.id}`); if (o) { r.setHeader('content-type', 'text/html'); return r.end(page(o)); }
  const a = q.headers.authorization === 'Bearer made-up-token' ? await answer(q, q.url, b) : null;
  r.writeHead(a ? 200 : 404, { 'content-type': 'application/json' }); r.end(JSON.stringify(a || { error: 'no' }));
});
srv.keepAliveTimeout = 60_000; await new Promise(d => srv.listen(0, '127.0.0.1', d)); me = `http://127.0.0.1:${srv.address().port}`;
// the edge function itself
const EP = 20000 + Math.floor(Math.random() * 9000), hook = `http://127.0.0.1:${EP}/`;
const fn = spawn('deno', ['run', '--allow-net', '--allow-env', join(root, 'supabase/functions/merch-order/index.ts')], { env: { ...process.env, DENO_SERVE_ADDRESS: `tcp:127.0.0.1:${EP}`, SUPABASE_URL: cfg.api, SUPABASE_SERVICE_ROLE_KEY: cfg.service }, stdio: ['ignore', 'ignore', 'inherit'] });
for (let i = 0; i < 100 && !await fetch(hook).then(() => true, () => false); i++) await new Promise(d => setTimeout(d, 100));

// a made-up list: the art is only a header, that's all anybody here reads
const head = (w, h) => { const b = Buffer.alloc(33); b.writeUInt32BE(w, 16); b.writeUInt32BE(h, 20); b[24] = 8; b[25] = 6; return b; };
for (const [f, w, h] of [['tee.png', 3000, 3400], ['mug.png', 1100, 1000], ['sticker.png', 1000, 1000], ['small.png', 300, 300]]) writeFileSync(join(dir, f), head(w, h));
const list = [{ id: 'shirt', name: 'Made-up Shirt', blurb: "It's a shirt.", blueprint: 12, only: { color: '^Forest$', size: '^(S|M|L|XL|2XL|3XL)$' }, area: '^front$', art: 'tee.png', fit: [0.82, 0.8, 0.5, 0.42], price: 22, ship: 3.99 },
  { id: 'mug', name: 'Made-up Mug', blurb: 'A mug.', blueprint: 68, only: { size: '^11', color: 'White' }, area: '^front$', art: 'mug.png', fit: [0.38, 0.86, [0.24, 0.76], 0.5], view: 'left', price: 15, ship: 6.69 },
  { id: 'sticker', name: 'Made-up Sticker', blurb: 'A sticker.', blueprint: 400, only: { size: '^3"', color: 'White' }, area: '^front$', art: 'sticker.png', fit: [1, 1, 0.5, 0.5], price: 4, ship: 4.29 }].map(i => ({ ...i, provider: 99 }));
const items = (l = list) => { writeFileSync(join(dir, 'items.json'), JSON.stringify({ about: 'Made up.', items: l })); return join(dir, 'items.json'); };
items();
const run = (args, l) => new Promise(d => { const c = spawn('node', [join(root, 'tools/casino/store.mjs'), ...args], { env: { ...process.env, STORE_DB: PG, PRINTIFY_API: me, MERCH_HOOK: hook, STRIPE: me + '/card', STORE_ITEMS: (l && items(l)) || process.env.STORE_ITEMS || join(dir, 'items.json'), PRINTIFY_TOKEN: 'made-up-token', STORE_PAGES: me + '/p' } });
  let t = ''; for (const s of [c.stdout, c.stderr]) s.on('data', x => { t += x; }); c.on('close', code => d({ code, t })); });
const isOpen = () => sql("select store or open from casino_lounge_cfg") === 't';
const fails = async (what, h, re, l) => { Object.assign(how, h); const r = await run(['go'], l); for (const k of Object.keys(h)) delete how[k]; items(); ok(r.code === 1 && re.test(r.t) && !isOpen(), `${what}: it stops and stays closed. ${r.t.trim().split('\n').pop()}`); };
const many = process.env.STORE_ITEMS ? JSON.parse(readFileSync(process.env.STORE_ITEMS, 'utf8')).items.length : 3;
try {
  if (!process.env.STORE_ITEMS) {
    how.channel = 'disconnected'; let l = await run(['load', 'shirt']); const first = shop.products[0]?.id;
    ok(l.code === 0 && shop.products.length === 1 && shop.products[0].title === 'Made-up Shirt', `load one item before the Pop-Up Store: only that one is made ${l.code ? l.t : ''}`);
    l = await run(['load', 'nope']); ok(l.code === 1 && shop.products.length === 1, 'an item that isn\'t on the list: it says so and makes nothing');
    l = await run(['load']); l = await run(['load']); how.channel = null;
    ok(l.code === 0 && shop.products.length === 3 && shop.products[0].id === first && shop.products[0].variants.find(v => / 3XL$/.test(v.title)).price === 2500, `load the rest, twice: three products, the first one kept, big sizes priced ${l.code ? l.t : ''}`);
    ok(!shop.calls.some(c => /publish|webhooks|orders/.test(c[1])) && !isOpen() && sql('select count(*) from casino_store_items') === '0', 'and nothing is published, connected, ordered or open');
    shop.products = [];
    await fails('no Pop-Up Store yet', { channel: 'disconnected' }, /isn't a Pop-Up Store/);
    await fails('art too small', {}, /too small/, [{ ...list[0], art: 'small.png' }]);
    await fails('it costs more than it sells for', { dear: 68 }, /Made-up Mug would leave \$-/); shop.products = shop.products.filter(x => x.blueprint_id !== 68);
    await fails('on sale only by hand', { stuck: true }, /Tap Publish/);
    await fails('the shop never says a word', { silent: true }, /never told the casino/);
    await fails('the order can\'t be cancelled', { uncancelable: true }, /still "on-hold"/);
    await fails('no card form', { dead: true }, /never got to a card form/);
  }
  let r = await run(['go', '--hold']); ok(r.code === 0 && /Nothing is open/.test(r.t) && !isOpen() && Number(sql('select count(*) from casino_store_items')) === many, `ready, and held: ${r.t.trim()}`);
  ok(shop.products.length === many && shop.hooks.length === 4, `after every run: ${shop.products.length} products, ${shop.hooks.length} connections, nothing twice`);
  r = await run(['go']); ok(r.code === 0 && isOpen() && shop.products.length === many && shop.hooks.length === 4, 'go: open, still nothing twice');
  if (!process.env.STORE_ITEMS) { r = await run(['go'], list.map(i => i.id === 'mug' ? { ...i, price: 16, blurb: 'Another mug.' } : i)); items(); ok(r.code === 0 && sql("select price from casino_store_items where id = 'mug'") === '$16' && shop.products.some(o => o.description.startsWith('Another mug.')) && shop.products.length === many, `a new price and new words: on the shop's page and ours ${r.code ? r.t : ''}`); }
  ok(sql("select string_agg(id || ' ' || split_part(img, '=', 2), ', ' order by id) from casino_store_items where id in ('mug', 'shirt')") === 'mug left, shirt front', 'the mug shows the side with the art on it');
  if (!process.env.STORE_ITEMS) ok(/left/.test(shop.products.find(o => o.title === 'Made-up Mug').lead) && shop.products.find(o => o.title === 'Made-up Mug').images.every(i => i.is_selected_for_publishing), 'on the shop\'s own page too, with the other views still there');
  ok(sql("select find from casino_store_items where id = 'shirt'") === 'Forest', 'a color can be searched for');
  const tee = shop.products[0], p = t => tee.variants.find(v => t.test(v.title)).price; ok(p(/ S$/) === 2200 && p(/ 3XL$/) === 2500, 'the big sizes carry what they cost');
  ok(tee.variants.filter(v => v.is_default).map(v => v.title).join() === 'Forest / L' && !shop.products.some(o => o.blueprint_id === 68 && o.variants.some(v => 'is_default' in v)) && sql("select string_agg(id, ' ' order by sort) from casino_store_items where url like '%#:~:text=Size\\%20guide'") === (process.env.STORE_ITEMS ? sql("select string_agg(id, ' ' order by sort) from casino_store_items where url like '%#%'") : 'shirt'), 'a shirt opens on a large, and its link at the sizes; a mug is left alone');
  ok(tee.print_areas.length === 1 && tee.print_areas[0].variant_ids.length === 6 && shop.products[1].print_areas[0].placeholders[0].images.length === 2, 'six shirts share a print, the mug has it on both sides');
  ok(shop.products.filter(p => p.blueprint_id === 1447).every(p => p.print_areas.every(z => z.placeholders.every(h => h.decoration_method === 'embroidery'))), 'a hat is stitched, not a heat transfer');
  ok(!/secret|token/i.test(r.t) && !r.t.includes(shop.hooks[0].secret), 'and no key in what it says');
  ok(sql("select count(*) from zz_store where o->>'status' <> 'canceled'") === '0' || !!process.env.STORE_ITEMS === false && sql("select count(*) from zz_store where o->>'status' <> 'canceled'") === '1', 'no test order left standing but the one nobody could cancel');
  ok(sql('select count(*) from casino_lounge_passes') === '0', 'and no test order gave a pass');

  // ---- orders, through the edge function
  const [A, B] = await Promise.all([1, 2].map(async () => { const u = await makeUser(cfg, 2000 + Math.floor(Math.random() * 90000)); u.s = await session(cfg, u); await rpcAs(cfg, u.s, 'casino_enter'); return u; }));
  const inside = async u => (await rpcAs(cfg, u.s, 'casino_status')).lounge.in, order = (id, email, status) => keep({ id, app_order_id: '1.2', status, address_to: { email }, metadata: { order_type: 'external' } });
  const a = order('63fd0123456789abcdef0001', A.email.toUpperCase(), 'on-hold');
  ok(await send(a, 'order:created') === 200 && !await inside(A), 'not paid yet: no pass');
  a.status = 'in-production'; keep(a);
  ok(await send(a, 'order:updated', 'x'.repeat(48)) === 401 && await send(a, 'order:updated', undefined, b => b.replace('777', '778')) === 401 && !await inside(A), 'forged, or changed on the way: 401, no pass');
  ok((await fetch(hook, { method: 'POST', body: '{}' })).status === 401 && (await fetch(hook)).status === 405 && (await fetch(hook, { method: 'POST', headers: { 'x-pfy-signature': 'sha256=' + '0'.repeat(64) }, body: 'x'.repeat(100_001) })).status === 413, 'no signature, no POST, too big: refused');
  ok(await send(a, 'order:sent-to-production') === 200 && await inside(A), 'paid: the door opens by itself');
  await Promise.all([1, 2, 3, 4, 5].map(() => send(a, 'order:updated')));
  ok(sql(`select count(*) from casino_lounge_passes where user_id = '${A.id}'`) === '1' && sql(`select balance from casino_wallets where user_id = '${A.id}'`) === '10000', 'five more at once: one pass, not one chip');
  ok(await send(a, 'order:refunded') === 200 && !await inside(A) && await send(a, 'order:updated') === 200 && !await inside(A), 'refunded: the door shuts, and a late message doesn\'t open it');
  const c = order('63fd0123456789abcdef0002', 'somebody.else@example.test', 'in-production');
  ok(await send(c, 'order:created') === 200 && !await inside(B), 'another email: it waits');
  ok((await rpcAs(cfg, B.s, 'casino_lounge_claim', { p_code: c.id, p_email: 'Somebody.Else@example.test' })).ok && await inside(B), 'and its number with that email opens the door');

  if (!process.env.STORE_ITEMS) {
    r = await run(['check']); ok(r.code === 0 && isOpen(), 'check: everything can be bought');
    how.deadOnce = 'Made-up Mug'; r = await run(['check']); ok(r.code === 0 && isOpen() && !how.deadOnce, `one item fails once: it gets another try, the store stays open ${r.t.trim()}`);
    how.dead = true; r = await run(['check']); ok(r.code === 1 && sql('select store from casino_lounge_cfg') === 'f' && await inside(B), 'the checkout breaks: the store closes itself, the lounge stays open for who paid');
  }
  if (!process.env.STORE_ITEMS) {   // the caps: many, and none of them can shut the store
    const capRow = (n, c) => ({ id: `cap-${n}`, name: `Made-up Cap ${n}`, blurb: 'A cap.', blueprint: 6967, provider: 491, only: { color: `^${c}$`, size: '^One size$' }, area: '^front_embroidery$', art: 'tee.png', pic: 'sticker.png', fit: [4 / 6, 0.8, 0.5, 0.5], find: `town${n}`, price: 42, ship: 7.79 });
    const more = [...list, capRow('01', 'Forest'), capRow('02', 'Black'), capRow('03', 'White'), { ...capRow('04', 'Red'), art: 'small.png' }], sold = () => sql('select string_agg(id, \' \' order by sort) from casino_store_items');
    how.dead = false; how.dearCap = 'Made-up Cap 02'; how.deadPage = 'Made-up Cap 03'; r = await run(['go'], more); how.dearCap = how.deadPage = null;
    ok(r.code === 0 && isOpen() && sold() === 'shirt mug sticker cap-01' && sql("select find from casino_store_items where id = 'cap-01'") === 'town01 Forest' && /Cap 02 would leave/.test(r.t) && /Cap 03: the checkout never/.test(r.t) && /Cap 04: small.png is too small/.test(r.t), `one cap costs too much, one can't be bought, one has bad art: the store opens without them and says so ${r.t.trim().split('\n').slice(-3).join(' | ')}`);
    shop.products = shop.products.filter(o => o.title !== 'Made-up Cap 02');
    r = await run(['load'], more.slice(0, -1)); ok(r.code === 0 && shop.products.length === 6 && new Set(shop.products.map(o => o.title)).size === 6, `load again, over three pages of products: six, nothing twice ${r.code ? r.t : ''}`);
    r = await run(['go'], more.slice(0, -1)); how.deadPage = 'Made-up Cap 01'; const c = await run(['check'], more); how.deadPage = null;
    ok(r.code === 0 && c.code === 0 && isOpen() && sold() === 'shirt mug sticker cap-02 cap-03' && /Taken out of the store: Made-up Cap 01/.test(c.t), `a cap breaks later: it's taken out, the store stays open ${c.t.trim()}`);
    const o = shop.products.find(x => x.title === 'Made-up Cap 02'); ok(o.print_areas.length === 1 && o.print_areas[0].placeholders.length === 1 && o.print_areas[0].placeholders[0].position === 'front_embroidery', 'a cap is stitched on the front and nowhere else');
    ok(o.images.filter(i => i.is_selected_for_publishing).length === 1 && shop.shelf.filter(u => /^cap-02-/.test(u.file_name)).length === 1 && /^https:\/\/img.example.test\/cap-02-\w+\.png$/.test(sql("select img from casino_store_items where id = 'cap-02'")), 'its page drops the blank views, ours shows our own photo, uploaded once');
    items();
  }
  if (process.env.STORE_ITEMS) console.log(shop.products.map(x => `${x.title}: ${x.variants.map(v => `${v.title} $${v.price / 100}`).join(', ')}`).join('\n'));
} finally { fn.kill(); srv.close(); srv.closeAllConnections(); rmSync(dir, { recursive: true }); }
console.log(bad ? `${bad} FAILED` : 'store: all passed'); process.exit(bad ? 1 : 0);
