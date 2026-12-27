// The $10 Million Club's bet items and the balance in Club terms (js/casino/tenmItems.js).
import test from 'node:test';
import assert from 'node:assert/strict';
import { ITEMS, ITEM_SVG, TENM_MIN, clubTerms } from '../../js/casino/tenmItems.js';

test('items go up in value, none under the Club minimum, each with a picture', () => {
  ITEMS.forEach((it, i) => { assert.ok(it.value >= TENM_MIN && it.value > (ITEMS[i - 1]?.value || 0)); assert.ok(ITEM_SVG[it.key]); });
  assert.equal(ITEMS.find(i => i.key === 'amc').value, 2500000);
});
test('the balance in Club terms, AMC shares included, shorter when asked', () => {
  assert.equal(clubTerms(13560295), '1 superyacht + 1 AMC share + 1 supercar key and change');
  assert.equal(clubTerms(13560295, 1), '1 superyacht and change');
  assert.equal(clubTerms(12500000), '1 superyacht + 1 AMC share');
  assert.equal(clubTerms(99999), 'not even one diamond');
});
