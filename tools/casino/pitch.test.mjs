// The ad for Picky's Store (js/casino/pitch.js): which one is next, and what it may say. The clock and the switch are in sql/store_ad.test.sql.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { ADS, brokeLine, line, order } from '../../js/casino/pitch.js';

const ids = Object.keys(ADS), items = [...ids, 'mug', 'cap-07'].map(id => ({ id, name: id, blurb: 'Made of something. It holds coffee.', url: 'https://x.test/1', img: 'https://x.test/1.jpg', price: '$1' }));
/** n ads in a row for one player, the way the server keeps them (latest first). */
const run = (n, shown = {}, list = items, seen = []) => { const out = []; for (let k = 0; k < n; k++) { const i = order(list, shown, seen)[0]; out.push(i.id); seen = [i.id, ...seen.filter(x => x !== i.id)]; } return out; };

test('nobody knows anything yet: the quarter-zip first, then every other one before any comes back', () => {
  const l = run(ids.length); assert.equal(l[0], 'zip'); assert.deepEqual([...l].sort(), [...ids].sort());
});
test('never the same one twice in a row, whatever people like', () => {
  for (const shown of [{}, { liked: ['turf'] }, { liked: ['mug', 'zip'], popular: ['mug'] }, { pins: ['zip'] }]) { const l = run(200, shown); l.forEach((id, k) => assert.notEqual(id, l[k - 1])); }
  assert.deepEqual(run(4, {}, items.slice(0, 2)), ['zip', 'tax-shirt', 'zip', 'tax-shirt']); assert.equal(order(items.slice(0, 1), {}, ['zip']).length, 0, 'one thing for sale: not again right away');
});
test('what people go for comes first and comes around more; the one just turned down waits', () => {
  const l = run(140, { liked: ['mug', 'turf'], popular: ['mug'] }), n = id => l.filter(x => x === id).length;
  assert.deepEqual(l.slice(0, 3), ['mug', 'turf', 'zip'], 'an item without an ad of its own gets in when people like it');
  assert.ok(n('mug') > n('zip') && n('turf') > n('zip') && Math.min(...ids.map(n)) >= 7, 'and everything still gets its turn');
  l.forEach((id, k) => { const again = l.indexOf(id, k + 1); assert.ok(again < 0 || again - k > 8, `${id} came back after ${again - k}`); });
});
test('off sale or hidden from the deck: skipped, nothing breaks', () => {
  assert.equal(run(1, {}, items.filter(i => i.id !== 'zip'))[0], 'tax-shirt'); assert.ok(!run(40, { hide: ['zip', 'turf'] }).some(x => /^(zip|turf)$/.test(x)));
  assert.equal(order([], {}, []).length, 0); assert.equal(run(1, null)[0], 'zip');
});
test('a broke one fits the thing', () => {
  const b = (id, name) => brokeLine({ id, name });
  assert.match(b('tax-shirt', 'Tax the Rich Shirt'), /I sell shirts/); assert.match(b('x', 'A Hoodie'), /hood/); assert.match(b('zip', 'Clubhouse Quarter-Zip'), /nicer/); assert.match(b('y', 'Crewneck'), /sleeves/);
  assert.match(b('cap-07', 'Spud Cap'), /down low/); assert.match(b('z', 'A Mug'), /Coffee/); assert.match(b('w', 'A Sticker'), /sticks/); assert.match(b('turf', 'Rug'), /floor/); assert.ok(b('q', 'Beach Towel'));
});
test('honest: nothing in return, no hurry, no made-up stock, nobody named, and it fits', () => {
  const all = [...Object.values(ADS), ...items.flatMap(i => [line(i), line(i, 'broke')])];
  for (const l of all) assert.ok(l.length <= 52 && !/\u2014/.test(l), l);
  const src = readFileSync(new URL('../../js/casino/pitch.js', import.meta.url), 'utf8').replace(/^\s*(\/\/|\*|\/\*).*$/gm, '').replace(/ {2,}\/\/ .*$/gm, '').replace(/<svg[\s\S]*?<\/svg>/g, '').replace(/const CSS = `[\s\S]*?`;/, '');
  const m = src.match(/.{0,30}(picky bucks|bonus|refill|\bfree\b|unlock|\bperk|win (it )?back|better odds|lounge|discount|% off|hurry|only \d|\d+ left|last chance|today only|selling fast|wife|\u2014).{0,30}/i);
  assert.equal(m, null, m?.[0]); assert.match(src, /It won't change your luck/); assert.match(src, /plus shipping/);
});
