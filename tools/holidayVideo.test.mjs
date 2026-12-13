// node tools/holidayVideo.test.mjs
import assert from 'node:assert/strict';
import { holidayActive, chicagoDay } from '../js/holidayVideo.js';

let passed = 0;
const t = (name, fn) => { fn(); passed++; console.log('ok -', name); };

t('Chicago calendar day, not UTC', () => {
  assert.equal(chicagoDay(new Date('2026-12-23T05:59:00Z')), '2026-12-22');
  assert.equal(chicagoDay(new Date('2026-12-23T06:00:00Z')), '2026-12-23');
});

t('on from Dec 23 00:00 through Dec 25 23:59 CT, off before and after', () => {
  assert.equal(holidayActive(new Date('2026-12-23T05:59:59Z')), false);   // Dec 22 23:59:59 CT
  assert.equal(holidayActive(new Date('2026-12-23T06:00:00Z')), true);    // Dec 23 00:00 CT
  assert.equal(holidayActive(new Date('2026-12-25T14:00:00Z')), true);    // Christmas morning
  assert.equal(holidayActive(new Date('2026-12-26T05:59:59Z')), true);    // Dec 25 23:59:59 CT
  assert.equal(holidayActive(new Date('2026-12-26T06:00:00Z')), false);   // Dec 26 00:00 CT
  assert.equal(holidayActive(new Date('2026-12-13T15:00:00Z')), false);
  assert.equal(holidayActive(new Date('2027-12-24T15:00:00Z')), false);   // this year's video only
});

console.log(`${passed} passed`);
