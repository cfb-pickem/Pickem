// What goes in the store's Featured deck (js/storeFeatured.js; docs/casino.md, "The Featured deck").
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { featured, rest, says, today, STARTERS, SIZE } from '../../js/storeFeatured.js';
import { shelfOf } from '../../js/storeFind.js';

const it = (id, name, more) => ({ id, name, blurb: 'It is a thing. It does nothing.', url: 'https://x.test', ...more });
const START = [it('turf', 'Fake Turf Rug'), it('tax-shirt', 'Tax Shirt'), it('cap-genius', 'Genius Cap'), it('other-team-sticker', 'Other Sticker'), it('never-quiet-crewneck', 'Quiet Crewneck'), it('lock-mug', 'Lock Mug')];
const REST = [it('shirt', 'Lord Shirt'), it('zip', 'Quarter-Zip'), it('hoodie', 'A Hoodie'), it('mug', 'A Mug'), it('picky-hat', 'Picky Hat'), it('sticker', 'Broke Sticker'), ...Array.from({ length: 12 }, (_, n) => it(`cap-${10 + n}`, `Cap ${n}`))];
const ALL = [...REST, ...START], NOW = Date.parse('2026-12-28T18:00:00Z'), DAY = 864e5;
const ids = (shown, now = NOW, items = ALL) => featured(items, shown, now).map(f => f.i.id), why = (id, shown, now = NOW, items = ALL) => featured(items, shown, now).find(f => f.i.id === id)?.why;
const days = n => Array.from({ length: n }, (_, d) => NOW + d * DAY);

test('nobody has touched anything, or the counting is broken: the starters lead', () => {
  for (const none of [null, undefined, {}, { liked: [], popular: [], pins: [], hide: [] }]) {
    const l = ids(none); assert.equal(l.length, SIZE); assert.deepEqual(l.slice(0, 5), STARTERS.slice(0, 5));
    assert.ok(!featured(ALL, none, NOW).some(f => f.why === 'Popular'), 'and nothing is called popular');
  }
  assert.deepEqual(ids(null, NOW, ALL.filter(i => i.id !== 'turf')).slice(0, 2), ['tax-shirt', 'cap-genius'], 'one that is off sale is skipped');
  assert.equal(ids(null, NOW, REST).length, SIZE, 'no starter left at all: still a full deck'); assert.equal(ids(null, NOW, REST.slice(0, 3)).length, 3);
});
test('what people like goes first, three at most, and a hand-picked one always stays', () => {
  const l = ids({ liked: ['mug', 'picky-hat', 'zip', 'sticker', 'hoodie'] });
  assert.deepEqual(l.slice(0, 3), ['mug', 'picky-hat', 'zip']); assert.ok(l.some(i => STARTERS.includes(i))); assert.equal(l.length, SIZE);
  assert.deepEqual(ids({ liked: ['shirt', 'zip', 'hoodie', 'mug'] }).slice(0, 3), ['shirt', 'zip', 'mug'], 'no more than two from one shelf');
  assert.equal(ids({ liked: ['gone', 'mug'] })[0], 'mug', 'something no longer for sale is skipped');
});
test('"Popular" only when the numbers said so', () => {
  assert.equal(why('mug', { liked: ['mug'], popular: ['mug'] }), 'Popular'); assert.equal(why('mug', { liked: ['mug'], popular: [] }), '');
});
test('pins are first in their order, hidden ones never show', () => {
  assert.deepEqual(ids({ pins: ['cap-15', 'mug'], liked: ['zip', 'mug'] }).slice(0, 3), ['cap-15', 'mug', 'zip']);
  for (const now of days(40)) assert.ok(!ids({ hide: ['turf', 'cap-12'], liked: ['turf'] }, now).some(i => i === 'turf' || i === 'cap-12'));
});
test('everything gets its turn, whatever is popular', () => {
  const seen = new Set(); for (const now of days(60)) for (const id of ids({ liked: ['mug', 'picky-hat', 'zip'], popular: ['mug'] }, now)) seen.add(id);
  assert.deepEqual(ALL.map(i => i.id).filter(i => !seen.has(i) && !STARTERS.includes(i)), []);
  for (const now of days(30)) assert.equal(featured(ALL, null, now).filter(f => f.why === 'Hat of the day' && shelfOf(f.i) === 'bowl').length, 1);
  assert.notEqual(ids(null, NOW).at(-1), ids(null, NOW + DAY).at(-1), 'a new hat tomorrow');
});
test('a new item is in the deck by itself, says so, and stops being new', () => {
  const add = [it('blanket', 'A Blanket', { since: new Date(NOW - DAY).toISOString() })], l = [...ALL, ...add], busy = { liked: ['mug', 'picky-hat', 'zip'] };
  assert.equal(why('blanket', busy, NOW, l), 'New'); assert.equal(why('blanket', busy, NOW + 12 * DAY, l), 'New'); assert.notEqual(why('blanket', busy, NOW + 14 * DAY, l), 'New');
  const three = [...ALL, ...['a', 'b', 'c'].map(x => it(x, `Thing ${x}`, { since: new Date(NOW).toISOString() }))], seen = new Set(days(3).map(n => featured(three, busy, n).find(f => f.why === 'New').i.id));
  assert.equal(seen.size, 3, 'three new ones take turns');
});
test('never twice, never short, and "more" is everything else, shelves mixed', () => {
  for (const now of days(40)) { const l = ids({ liked: ['mug', 'cap-11', 'turf'], pins: ['turf'] }, now); assert.equal(new Set(l).size, SIZE);
    const more = rest(ALL, new Set(l), today(now)).map(i => i.id); assert.deepEqual([...l, ...more].sort(), ALL.map(i => i.id).sort()); }
  assert.ok(new Set(rest(ALL, new Set(), 5).slice(0, 5).map(shelfOf)).size >= 5);
});
test('a day changes at midnight in Chicago', () => { assert.equal(today(Date.parse('2026-12-28T05:59:00Z')) + 1, today(Date.parse('2026-12-28T06:01:00Z'))); });
test('Picky says something else on every tap, starts with the joke, and uses no em dash', () => {
  for (const i of ALL) for (let n = 0; n < 12; n++) { assert.ok(says(i, n) && says(i, n).length <= 80); assert.notEqual(says(i, n), says(i, n + 1)); }
  const long = it('turf', 'Rug', { blurb: 'A 36 x 24 inch rug printed to look like midfield, for a floor, a porch or a wall. It is not real. Nobody won on it.' });
  assert.equal(says(long, 0), 'It is not real. Nobody won on it.'); assert.equal(says(it('x', 'Mug', { blurb: 'Short. Sweet.' }), 0), 'Short. Sweet.'); assert.ok(says(it('x', 'Mug', { blurb: '' }), 0));
  assert.ok(says(it('x', 'Hoodie', { blurb: 'One long sentence about a hoodie in maroon, S to 3XL, with a front pocket for whatever you have left.' }), 0).length <= 80, 'words that don\'t fit stay on the shelf');
  for (const f of ['js/storeFeatured.js', 'js/storeDeck.js']) { const t = readFileSync(new URL('../../' + f, import.meta.url), 'utf8'); assert.ok(!t.includes('\u2014'), f); assert.ok(!/casino pass|lounge|only \d+ left|selling fast|hurry|limited time/i.test(t), f); }
});
