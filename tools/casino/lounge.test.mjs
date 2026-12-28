// The Members' Lounge, the page's own sums (the money is in sql/lounge.test.sql, the odds in rtp/lounge.mjs).
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as D from '../../js/casino/dropLogic.js';
import * as R from '../../js/casino/rocketLogic.js';
import { extra, opensOn, pageOf, place, profit, views } from './store.mjs';
import { shelfOf, find } from '../../js/storeFind.js';

test('The Drop: every risk gives back 96%, and the page says so', () => {
  for (const [r] of D.RISKS) assert.ok(Math.abs(D.rtp(r) - 0.96) < 0.0002, `${r} ${D.rtp(r)}`);
  assert.ok(Math.abs([...Array(13).keys()].reduce((a, k) => a + D.chance(k), 0) - 1) < 1e-12);
});
test('every ball lands in the slot the server named, one peg at a time', () => {
  for (let p = 0; p < 4096; p += 7) {
    const slot = D.rights(p), end = D.ballAt(p, D.BALL_MS);
    assert.equal(end.done, true); assert.equal(end.x, 2 * slot - 12);
    let was = D.ballAt(p, 0);
    for (let ms = 10; ms <= D.BALL_MS; ms += 10) { const b = D.ballAt(p, ms); assert.ok(Math.abs(b.x - was.x) < 0.2, 'no jumps'); assert.ok(b.row >= was.row); was = b; }
  }
});
test('Moonshot: any way out gives back 96%, and the page is never ahead of the clock', () => {
  for (const x of [101, 150, 200, 777, 10000]) assert.ok(Math.abs(R.reach(x) * x / 100 - 0.96) < 1e-9);
  for (const x of [150, 200, 1000, 9999]) { assert.equal(R.height(R.secsTo(x)), x); assert.ok(R.height(R.secsTo(x) - 0.02) < x); }
  assert.equal(R.height(1e9), R.MOON); assert.equal(R.payout(7, 135), 9);
  assert.deepEqual(['2.5', '2x', '1', '1.004', '101', 'x', ''].map(R.parseAuto), [250, 200, null, null, null, null, null]);
});
test('a loss reads like a loss', () => {
  assert.equal(R.sayFlight({ bet: 100, payout: 0, crash: 100, how: 'bust' }), 'Blew up on the pad.');
  assert.equal(R.sayFlight({ bet: 100, payout: 135, at: 135, how: 'cash' }), 'Out at 1.35x. Paid 135 on 100 (+35).');
});
test('the art fits its print area, and what is left counts every fee', () => {
  const p = place({ w: 3000, h: 3420 }, [0.82, 0.8, 0.5, 0.42], 4500, 5400);
  assert.ok(p.scale <= 0.82 && p.scale * 4500 * (3420 / 3000) <= 0.8 * 5400 + 1 && p.sharp > 0.6);
  assert.equal(profit(15, 6.44, 6.69).toFixed(2), '6.29');
});
test('the best picture goes first, the others stay, and nothing is asked twice', () => {
  const at = (c, d) => ({ src: `x.jpg?camera_label=${c}`, is_default: d, is_selected_for_publishing: c !== 'hidden' }), l = [at('front', true), at('left', false), at('hidden', false)];
  assert.deepEqual(views({ view: 'left' }, l), [l[1], l[0]]);
  for (const v of ['front', 'hidden', 'nope', undefined]) assert.equal(views({ view: v }, l), null);
});
test('something with sizes opens at them, on a large; one size opens as it is', () => {
  const vs = (first, ...t) => t.map(title => ({ title, is_default: title === first })), open = v => opensOn(v)?.title;
  assert.equal(open(vs('Forest / XL', 'Forest / XL', 'Forest / L', 'Forest / 2XL')), 'Forest / L'); assert.equal(open(vs('2XL / Navy', '2XL / Navy', 'L / Navy')), 'L / Navy');
  assert.equal(open(vs('Red / L', 'Navy / L', 'Red / L', 'Red / M')), 'Red / L', 'the color it already opens on stays');
  assert.equal(open([{ title: 'S' }, { title: 'L', is_available: false }]), undefined, 'a large that is out is no place to start');
  for (const t of [['11oz'], ['ADJ / Green'], ['24" x 36"', '36" x 60"']]) { assert.equal(open(vs(t[0], ...t)), undefined); assert.equal(pageOf('https://x.test/1', vs(t[0], ...t)), 'https://x.test/1'); }
  assert.equal(pageOf('https://x.test/1', vs('', 'S', 'M')), 'https://x.test/1#:~:text=Size%20guide');
});
test('every item has a shelf, new ones too', () => {
  const on = (id, name) => shelfOf({ id, name });
  assert.deepEqual([on('a', 'Lord Shirt'), on('b', 'A Hoodie'), on('c', 'Never Crewneck'), on('d', 'Loser Hat'), on('cap-casino', 'Casino Cap'), on('cap-07', 'Spud Cap'), on('e', 'A Mug'), on('f', 'A Sticker'), on('g', 'Beach Towel'), on('h', 'Clubhouse Quarter-Zip'), on('tk-x', 'Bumper Sticker')],
    ['shirts', 'shirts', 'shirts', 'hats', 'hats', 'bowl', 'mugs', 'stickers', 'more', 'shirts', 'trinkets']);
});
test('a search finds the hat somebody means first', () => {
  const l = [['Fruit Slice Cap', 'citrus orange White'], ['Juggler Cap', 'orange miami Olive'], ['Jester Cap', 'new orleans beads'], ['Sweet Tooth Cap', 'sugar new orleans Navy'], ['Pastry Cap', 'tart breakfast'], ['Taco Cap', 'sun el paso'], ['House Shirt', 'Black']].map(([name, find]) => ({ name, find }));
  const first = s => find(l, s).map(i => i.name.split(' ')[0]).join(' ');
  assert.equal(first('Orange Bowl'), 'Juggler Fruit'); assert.equal(first('new orleans'), 'Jester Sweet'); assert.equal(first('sugar'), 'Sweet'); assert.equal(first('ta'), 'Taco Pastry');
  assert.equal(first('the sun bowl'), 'Taco'); assert.equal(first('tarts'), 'Pastry'); assert.equal(first('zebra taco'), 'Taco'); assert.equal(first('black shirt'), 'House'); assert.equal(first('zebra'), ''); assert.equal(first('taco b'), 'Taco'); assert.equal(first('salute to miami orange'), 'Juggler Fruit'); assert.equal(first("Hous'e"), 'House'); assert.equal(find(l, 'bowl').length, 7); assert.equal(find(l, '!').length, 0);
});
test('nothing on the public site gives the lounge or the store away', () => {
  const page = readFileSync(new URL('../../store.html', import.meta.url), 'utf8').replace(/<style>[\s\S]*?<\/style>/, '').replace(/<!--[\s\S]*?-->/g, '');
  assert.ok(!/merch|picky's store|lounge|\$\d/i.test(page.replace(/<script[\s\S]*?<\/script>/g, '')), 'the empty page says nothing');
  for (const f of ['store.html', 'js/store.js', 'js/storeFind.js', 'js/storeFeatured.js', 'js/storeDeck.js', 'js/casino/lounge.js', 'js/casino/drop.js', 'js/casino/rocket.js', 'js/casino/dropLogic.js', 'js/casino/rocketLogic.js'])
    assert.ok(!readFileSync(new URL('../../' + f, import.meta.url), 'utf8').replace(/^\s*(\/\/|\*|\/\*).*$/gm, '').includes('\u2014'), `${f}: no em dash`);
});
test('a big size carries its own cost to the dollar, and cents never change a price', () => {
  assert.deepEqual([0, 47, 99, 100, 165, 373].map(extra), [0, 0, 0, 100, 200, 400]);
});
test('merch gives nothing in the casino: no word on the store page says it does, nor at the lounge door, nor in the tool', () => {
  const code = f => readFileSync(new URL('../../' + f, import.meta.url), 'utf8').replace(/^\s*(\/\/|\*|\/\*).*$/gm, '').replace(/ {2,}\/\/ .*$/gm, '');
  const store = ['js/store.js', 'js/storeDeck.js', 'js/storeFeatured.js'].map(code).join('\n').replace(/^import .*$/gm, '').replace(/rpc\('casino_store(_shown|_tap)?'/g, '');
  assert.ok(!/lounge|casino|unlock|\bpass\b|bonus|perk|picky bucks|members|order number|play.money/i.test(store), store.match(/.{40}(lounge|casino|unlock|\bpass\b|bonus|perk|members).{40}/i)?.[0]);
  assert.ok(!/merch|store\.html|\bbuy|\border|shirt/i.test(code('js/casino/lounge.js').replace(/order:7/, '')));
  assert.ok(!/orders\.json|webhooks|playwright|casino_merch|printify\.me/i.test(code('tools/casino/store.mjs')), 'no made-up orders, no order messages, none of its pages');
  assert.match(store, /helps cover the AI and server bill/);
  assert.ok(!/please|donat|support us|support the|tip jar|chip in|all proceeds/i.test(store), 'not begging');
});
