// node --test tools/casino/downs.test.mjs : the 3D Picky Downs, everything that isn't pixels
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import { makeCard, drawOrder, racePlan, raceTime, wallTime, slowFinish, standings, pos, ticketNow, betPayout, oddsTable, raceCalls, mulberry32, NAMES, RACE_SECS } from '../../js/casino/racingLogic.js';
import { racePaths, at, FINISH_S, LAP } from '../../js/casino/downsTrack.js';
import { buildHorse, pose, BONES, GAIT } from '../../js/casino/downsHorse.js';
import { CUES } from '../../js/casino/raceVoice.js';
import { skyFor } from '../../js/casino/downs3d.js';

const src = readFileSync(new URL('../../js/casino/racing.js', import.meta.url), 'utf8');
const [, INTRO, RUN, HOLD] = src.match(/INTRO = ([\d.]+), RUN_SECS = ([\d.]+), PHOTO_HOLD = ([\d.]+)/).map(Number);
const race = r => {   // the plan the page plays, for one random race
  const rng = mulberry32(r * 7 + 1), horses = makeCard(rng), order = drawOrder(horses, rng), plan = racePlan(order, { rng: mulberry32(r), duration: RUN });
  if (plan.hold) { plan.hold = HOLD; plan.total = plan.end + plan.hold; }
  return { horses, order, plan: slowFinish(plan) };
};

test('the show fits inside the server\'s race, photo and slow motion included, and lands on the paid order', () => {
  for (let r = 0; r < 600; r++) {
    const { order, plan } = race(r), t0 = plan.T[order[0] - 1];
    assert.ok(INTRO + plan.total < RACE_SECS - 0.5, `race ${r}: ${INTRO + plan.total}`);
    assert.deepEqual(standings(plan, raceTime(plan, plan.total)), order);
    assert.equal(standings(plan, t0)[0], order[0], 'first to the wire is the winner');
    assert.ok(Math.abs(pos(plan, order[0] - 1, t0) - 1) < 1e-6);
  }
});

test('slow motion: the race clock never runs backwards, and wallTime undoes raceTime', () => {
  for (let r = 0; r < 200; r++) {
    const { plan } = race(r), t0 = plan.T[plan.order[0] - 1]; let last = -1;
    for (let w = 0; w <= plan.total; w += 0.05) { const t = raceTime(plan, w); assert.ok(t >= last - 1e-9); last = t; }
    for (const t of [0.2, 10, t0 - 0.5, t0 - 0.01, t0 + 0.6]) assert.ok(Math.abs(raceTime(plan, wallTime(plan, t)) - t) < 1e-6);
  }
});

test('every phone sees the same trip, and horses do not run through each other', () => {
  let close = 0, over = 0;
  for (let r = 0; r < 120; r++) {
    const { plan } = race(r), a = racePaths(plan, r), b = racePaths(plan, r);
    assert.deepEqual(a.w, b.w);
    for (let k = 0; k < a.N; k++) for (let i = 0; i < 6; i++) {
      assert.ok(a.w[i][k] > 0.5 && a.w[i][k] < 14, `on the track: ${a.w[i][k]}`);
      for (let j = i + 1; j < 6; j++) if (Math.abs(a.m[i][k] - a.m[j][k]) < 2.7) { close++; if (Math.abs(a.w[i][k] - a.w[j][k]) < 0.75) over++; }
    }
  }
  assert.ok(over / close < 0.002, `${over} of ${close}`);
});

test('the track closes on itself and has no kinks', () => {
  for (let s = 0; s < LAP; s += 1) { const p = at(s, 5), q = at(s + 1, 5); assert.ok(Math.hypot(p[0] - q[0], p[1] - q[1]) < 1.06, `s ${s}`); }
  assert.ok(FINISH_S > 870 && FINISH_S < 1338, 'the wire is on the homestretch');
});

test('the horse never comes apart: finite bones in every gait and pose', () => {
  const h = buildHorse(), B = new Float32Array(BONES * 4); assert.ok(h);
  for (const gait of Object.keys(GAIT)) for (let p = 0; p < 1; p += 0.02) for (const push of [0, 1]) for (const whip of [0, 1]) {
    pose(B, { gait, p, t: p * 9, crouch: push, push, whip, punch: whip, seed: 3 });
    assert.ok(B.every(Number.isFinite), `${gait} ${p}`);
  }
});

test('the live ticket pays what the server would if they finished like this', () => {
  const { horses, order } = race(5), odds = oddsTable(horses);
  for (const bet of [{ type: 'win', horses: [order[0]], unit: 100 }, { type: 'exacta', horses: order.slice(0, 2), unit: 50 }, { type: 'trifecta_box', horses: order.slice(0, 3), unit: 10 }]) {
    const now = ticketNow(bet, order, odds);
    assert.equal(now.pays, betPayout(bet, order, odds)); assert.ok(now.pays > 0);
    assert.equal(ticketNow(bet, order.slice().reverse(), odds).pays, betPayout(bet, order.slice().reverse(), odds));
  }
});

test('the weather comes from the table and the race number, nothing the draw could leak through', () => {
  assert.equal(skyFor.length, 2);
  const seen = new Set(); for (let r = 0; r < 200; r++) seen.add(skyFor(12, r, new Date(2026, 11, 24)));
  assert.deepEqual([...seen].sort(), ['day', 'gold', 'night', 'snow', 'snownight']);
});

test('the announcer has a clip for every horse and every call he makes', () => {
  for (const n of ['race', ...NAMES]) assert.ok(CUES[n] && existsSync(new URL(`../../audio/downs/${CUES[n].f}.mp3`, import.meta.url)), n);
  let said = 0;
  for (let r = 0; r < 200; r++) {
    const { horses, plan } = race(r);
    for (const c of raceCalls(plan, horses, mulberry32(r))) if (c.say) { said++; assert.ok(CUES[c.say[1] ? horses[c.say[1] - 1].name : 'race'][c.say[0]], `${c.say}`); }
  }
  assert.ok(said > 200 * 7 && CUES.race.flag);
});
