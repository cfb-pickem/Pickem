// tools/newyear.test.mjs: the New Year's party windows (js/newyearLogic.js).
//   node --test tools/newyear.test.mjs
//   TZ=Pacific/Auckland node --test tools/newyear.test.mjs   (same answers in any viewer zone)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  chicagoTime, chicagoParts, phaseAt, countdownText, bonusOpenAt, nextChangeIn, previewClock,
  PARTY_START, MIDNIGHT_ARUBA, BONUS_END, HANGOVER_START, PARTY_END, PREVIEW_AT,
} from '../js/newyearLogic.js';

const ct = (y, mo, d, h = 0, mi = 0, s = 0) => chicagoTime(y, mo, d, h, mi, s);
const MIN = 60e3;

test('the edges are the right instants (Central is UTC-6 in winter)', () => {
  assert.equal(PARTY_START, Date.UTC(2026, 11, 31, 6, 0));
  assert.equal(MIDNIGHT_ARUBA, Date.UTC(2027, 0, 1, 4, 0), '22:00 CT');
  assert.equal(BONUS_END, Date.UTC(2027, 0, 1, 4, 30), '22:30 CT');
  assert.equal(HANGOVER_START, Date.UTC(2027, 0, 1, 11, 0), '05:00 CT 1-1');
  assert.equal(PARTY_END, Date.UTC(2027, 0, 2, 6, 0), '00:00 CT 1-2');
});

test('the countdown target is midnight in Aruba (UTC-4, no DST)', () => {
  const aruba = new Intl.DateTimeFormat('en-US', { timeZone: 'America/Aruba', hourCycle: 'h23', year: 'numeric',
    month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' }).format(new Date(MIDNIGHT_ARUBA));
  assert.equal(aruba, '01/01/2027, 00:00');
  assert.deepEqual(chicagoParts(MIDNIGHT_ARUBA), { y: 2026, mo: 12, d: 31, h: 22, mi: 0, s: 0 });
});

test('window edges', () => {
  assert.equal(phaseAt(ct(2026, 12, 30, 23, 59, 59)), 'off', '12-30 23:59:59 off');
  assert.equal(phaseAt(ct(2026, 12, 30, 23, 59)), 'off', '12-30 23:59 off');
  assert.equal(phaseAt(ct(2026, 12, 31, 0, 0)), 'nye', '12-31 00:00 on');
  assert.equal(phaseAt(ct(2026, 12, 31, 15, 0)), 'nye');
  assert.equal(phaseAt(ct(2026, 12, 31, 21, 59, 59)), 'nye', 'one second to go is still the countdown');
  assert.equal(phaseAt(ct(2026, 12, 31, 22, 0)), 'nye-midnight', '22:00 CT flips to the celebration');
  assert.equal(phaseAt(ct(2027, 1, 1, 0, 0)), 'nye-midnight', 'Central midnight still festive');
  assert.equal(phaseAt(ct(2027, 1, 1, 4, 59, 59)), 'nye-midnight');
  assert.equal(phaseAt(ct(2027, 1, 1, 5, 0)), 'hangover', '1-1 05:00 hangover on');
  assert.equal(phaseAt(ct(2027, 1, 1, 23, 59, 59)), 'hangover');
  assert.equal(phaseAt(ct(2027, 1, 2, 0, 0)), 'off', '1-2 00:00 off');
  assert.equal(phaseAt(ct(2027, 12, 31, 22, 0)), 'off', 'one year only');
  assert.equal(phaseAt(ct(2026, 12, 13, 12, 0)), 'off', 'a normal day');
  assert.equal(phaseAt(NaN), 'off');
});

test('countdown', () => {
  assert.equal(countdownText(ct(2026, 12, 31, 20, 36, 15)), '1:23:45');
  assert.equal(countdownText(ct(2026, 12, 31, 0, 0)), '22:00:00');
  assert.equal(countdownText(ct(2026, 12, 31, 21, 59, 59)), '0:00:01');
  assert.equal(countdownText(MIDNIGHT_ARUBA - 400), '0:00:01', 'part of a second rounds up, never shows 0 early');
  assert.equal(countdownText(MIDNIGHT_ARUBA), '0:00:00');
  assert.equal(countdownText(MIDNIGHT_ARUBA + 5000), '0:00:00');
});

test('the casino bonus window: 22:00 to 22:30 CT', () => {
  assert.equal(bonusOpenAt(MIDNIGHT_ARUBA - 1000), false);
  assert.equal(bonusOpenAt(MIDNIGHT_ARUBA), true);
  assert.equal(bonusOpenAt(ct(2026, 12, 31, 22, 29, 59)), true);
  assert.equal(bonusOpenAt(ct(2026, 12, 31, 22, 30)), false);
});

test('next change', () => {
  assert.equal(nextChangeIn(PARTY_START - MIN), MIN);
  assert.equal(nextChangeIn(MIDNIGHT_ARUBA - 1), 1);
  assert.equal(nextChangeIn(HANGOVER_START), PARTY_END - HANGOVER_START);
  assert.equal(nextChangeIn(PARTY_END), null);
});

test('DST-proof Chicago wall time', () => {
  // summer (CDT, UTC-5) and winter (CST, UTC-6)
  assert.equal(ct(2026, 7, 4, 12, 0), Date.UTC(2026, 6, 4, 17, 0));
  assert.equal(ct(2026, 1, 15, 12, 0), Date.UTC(2026, 0, 15, 18, 0));
  // the days the clocks change
  assert.equal(ct(2026, 3, 8, 1, 59), Date.UTC(2026, 2, 8, 7, 59));
  assert.equal(ct(2026, 3, 8, 3, 0), Date.UTC(2026, 2, 8, 8, 0));
  assert.equal(ct(2026, 11, 1, 0, 30), Date.UTC(2026, 10, 1, 5, 30));
  assert.equal(ct(2026, 11, 1, 3, 0), Date.UTC(2026, 10, 1, 9, 0));
  for (const t of [ct(2026, 3, 8, 3, 30), ct(2026, 11, 1, 2, 30), PARTY_START, HANGOVER_START]) {
    const p = chicagoParts(t);
    assert.equal(ct(p.y, p.mo, p.d, p.h, p.mi, p.s), t, 'round trip ' + new Date(t).toISOString());
  }
});

test('previews only with a parameter, and the preview clock ticks', () => {
  let real = 1000;
  const now = () => real;
  assert.equal(previewClock('', now), null);
  assert.equal(previewClock('?week=3', now), null);
  assert.equal(previewClock('?holiday=christmas', now), null, 'unknown preview = real clock');
  assert.equal(previewClock('?ny_now=garbage', now), null);
  const nye = previewClock('?holiday=nye', now);
  assert.equal(phaseAt(nye()), 'nye');
  real += 5000;
  assert.equal(nye(), PREVIEW_AT.nye + 5000);
  assert.equal(phaseAt(previewClock('?holiday=nye-midnight', now)()), 'nye-midnight');
  assert.ok(bonusOpenAt(previewClock('?holiday=nye-midnight', now)()));
  assert.equal(phaseAt(previewClock('?holiday=hangover', now)()), 'hangover');
  assert.equal(phaseAt(previewClock('?holiday=off', now)()), 'off');
  const edge = previewClock('?ny_now=2026-12-31T21:59:50-06:00', now);
  assert.equal(phaseAt(edge()), 'nye');
  assert.equal(countdownText(edge()), '0:00:10');
});
