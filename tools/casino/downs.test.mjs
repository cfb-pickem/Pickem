// node --test tools/casino/downs.test.mjs : the 3D Picky Downs, everything that isn't pixels
import { readFolk } from '../../js/casino/downsFolk.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import { makeCard, drawOrder, racePlan, raceTime, wallTime, slowFinish, standings, marginCue, favoriteOf, pos, ticketNow, betPayout, oddsTable, raceCalls, mulberry32, NAMES, RACE_SECS } from '../../js/casino/racingLogic.js';
import { racePaths, at, FINISH_S, LAP } from '../../js/casino/downsTrack.js';
import { pose, BONES, GAIT, readMesh, toeOf, stepsOf, strideAt, lenOf, groups, hair } from '../../js/casino/downsHorse.js';
import { OPS, follow, cover } from '../../js/casino/downsCam.js';
import { footfalls, nextCall } from '../../js/casino/raceSound.js';
import { CUES, MORE, TRACK } from '../../js/casino/raceVoice.js';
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
      assert.ok(a.w[i][k] > 0.5 && a.w[i][k] < 15, `on the track: ${a.w[i][k]}`);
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
  const B = new Float32Array(BONES * 4);
  for (const gait of Object.keys(GAIT)) for (let p = 0; p < 1; p += 0.02) for (const push of [0, 1]) for (const whip of [0, 1]) {
    pose(B, { gait, p, t: p * 9, crouch: push, push, whip, punch: whip, seed: 3 });
    assert.ok(B.every(Number.isFinite), `${gait} ${p}`);
  }
});

test('a foot on the ground stays where it landed, and a foot in the air stays out of the ground', () => {
  const B = new Float32Array(BONES * 4);
  for (const [gait, S] of [['gallop', { h: GAIT.gallop.Sh, f: GAIT.gallop.Sf }], ['walk', { h: GAIT.walk.Sh, f: GAIT.walk.Sf }]]) for (const n of ['hl', 'hr', 'fl', 'fr']) {
    const L = GAIT[gait].stride, down = [];
    for (let k = 0; k < 200; k++) { const p = k / 200; pose(B, { gait, p, t: 1, crouch: 1 }, null); const f = toeOf(B, n); assert.ok(f[1] > -0.03, `${gait} ${n} ${p}: ${f[1]}`); let q = p - GAIT[gait].at[n]; q -= Math.floor(q); if (q > 0.01 && q < S[n[0]] * 0.8) down.push(f[0] + q * L); }
    assert.ok(Math.max(...down) - Math.min(...down) < 0.02, `${gait} ${n} slides ${Math.max(...down) - Math.min(...down)}`);
  }
});

test('the bodies: every bone and triangle in range, light enough for a phone', () => {
  for (const [f, tris] of [['horse', 16000], ['jockey', 7000]]) {
    const b = readFileSync(new URL(`../../img/downs/${f}.bin`, import.meta.url)), m = readMesh(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength)); assert.equal(m.length, 2); assert.ok(b.length < 450e3 && m[0].i.length / 3 < tris && m[1].i.length < m[0].i.length / 2);
    for (const { v, i } of m) { const n = v.length / 24; assert.ok(i.every(x => x < n)); for (let k = 0; k < n; k++) { assert.ok(v[k * 24 + 8] < BONES); assert.equal(v[k * 24 + 12] + v[k * 24 + 13] + v[k * 24 + 14] + v[k * 24 + 15], 255); } }
  }
});

test('one thud for every hoof that lands: none dropped, none twice, slow frames and slow motion included', () => {
  const st = [], n = {}, T = 12, sp = 17; let t = 0, k = 0;
  while (t < T) { const rate = t > 8 ? 0.3 : 1, s = t < 8 ? sp * t : sp * 8 + sp * 0.3 * (t - 8); footfalls(st, [0, 1, 2, 3, 4, 5].map(i => ({ i, x: stepsOf(7, i, s), f: sp / strideAt(s, lenOf(7, i)), g: 1, me: i === 2 })), rate, (kind, dt) => { assert.ok(dt >= 0 && dt < 0.13); n[kind] = (n[kind] || 0) + 1; }); t += ++k % 9 ? 1 / 60 : 0.09; }
  const s = sp * 8 + sp * 0.3 * (T - 8), want = [0, 1, 2, 3, 4, 5].reduce((a, i) => a + 4 * (stepsOf(7, i, s) - stepsOf(7, i, 0)), 0);
  assert.ok(Math.abs(n.hoof - want) < 20, `${n.hoof} of ${want}`); assert.ok(n.out > 10 && n.in > 10);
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
  assert.deepEqual([...seen].sort(), ['day', 'gold', 'gray', 'night', 'snow', 'snownight']);
});

test('the caller: a clip for all he says, true to the running order that second, hardly a silence, and no winner before the wire', () => {
  for (const n of ['race', ...NAMES]) for (const C of [CUES, MORE]) assert.ok(C[n] && existsSync(new URL(`../../audio/downs/${C[n].f}.mp3`, import.meta.url)), n);
  const clip = (n, k) => CUES[n][k] || MORE[n][k];
  for (const f in TRACK) assert.ok(existsSync(new URL(`../../audio/downs/${f}.mp3`, import.meta.url)), f);
  const RANK = { a1: 0, b1: 0, c1: 0, lead: 0, a2: 1, b2: 1, c2: 1, b3: 2, c3: 2, a6: 5, away: 0 }, names = new Set(), said = {};
  for (let r = 0; r < 200; r++) {
    const { horses, order, plan } = race(r), wire = wallTime(plan, plan.T[order[0] - 1]), T = { done: { off: 1 } }; let busy = 1.1, spoken = 0;
    for (const c of raceCalls(plan, horses, mulberry32(r))) if (c.say) assert.ok(clip(c.say[1] ? horses[c.say[1] - 1].name : 'race', c.say[0]), `${c.say}`);
    const paths = racePaths(plan, r), L = 2.5;
    for (let w = 1.1; w < wire - .55; w += 1 / 30) {
      if (w < busy) continue;
      const t = raceTime(plan, w), st = standings(plan, t), m = [0, 1, 2, 3, 4, 5].map(i => pos(plan, i, t) * 1200), lane = n => paths.lane(n, t), x = nextCall(T, st, m, lane); if (!x) continue;
      const cue = clip(x[1] ? horses[x[1] - 1].name : 'race', x[0]); assert.ok(cue, `${x}`); said[x[0]] = (said[x[0]] || 0) + 1;
      const clear = (m[st[0] - 1] - m[st[1] - 1]) / L, D = { day1: [.8, 1.3], day2: [1.7, 2.4], day3: [3, 99], neck: [0, .3], heads: [0, .5], clear: [3.5, 99], away: [2, 99] }[x[0]];
      if (D) assert.ok(clear >= D[0] && clear <= D[1], `race ${r}: ${x[0]} with ${clear.toFixed(2)} lengths`);
      if (x[0] === 'rail') assert.ok(!lane(x[1])[0] && lane(x[1])[1]); if (x[0] === 'wide') assert.ok(lane(x[1])[0] && !lane(x[1])[1]); if (x[0] === 'fade') assert.ok(st.indexOf(x[1]) >= 3); assert.ok(!['win', 'photo', 'camera'].includes(x[0]));
      if (x[0] in RANK) assert.equal(st.indexOf(x[1]), RANK[x[0]], `race ${r} at ${w.toFixed(1)}: ${x} with ${st}`);
      if (x[1]) names.add(x[1]); busy = w + cue[1] + .1; spoken += cue[1];
    }
    assert.ok(spoken > (wire - 2) * .72, `race ${r}: he talks ${spoken.toFixed(0)} of ${wire.toFixed(0)} s`);
    assert.equal(nextCall(T, order, [1, 2, 3, 4, 5, 6].map(() => 1201)), null, 'nothing at the wire until the winner has been named');
    T.over = 1; assert.deepEqual([nextCall(T, order, Array(6).fill(1201)), nextCall(T, order, Array(6).fill(1201)), nextCall(T, order, Array(6).fill(1201))], [['c2', order[1]], ['c3', order[2]], null]);
  }
  assert.equal(names.size, 6); for (const k of ['day1', 'day2', 'day3', 'neck', 'away', 'rail', 'wide', 'fade']) assert.ok(said[k] > 2, `he does say ${k}`);
});

test('the written call and the margin are what is on the screen', () => {
  for (let r = 0; r < 200; r++) {
    const { horses, order, plan } = race(r), paths = racePaths(plan, r), t0 = plan.T[order[0] - 1], by = (1 - pos(plan, order[1] - 1, t0)) * 1200 / 2.5;
    assert.ok(Math.abs(by - plan.margin) < .35 + plan.margin * .06, `drawn ${plan.margin}, run ${by}`); assert.equal(plan.photo, plan.margin < .6);
    const cue = marginCue(plan), want = { m0: [0, .3], m1: [.3, .6], m2: [.6, 1], m3: [.75, 1.25], m4: [1.75, 2.25], m5: [2.75, 3.25], m6: [3.75, 4.25], m7: [4.75, 99] }[cue]; if (want) assert.ok(by >= want[0] - .01 && by <= want[1] + .01, `${cue} for ${by}`); else assert.ok(by > 1.2);
    for (const c of raceCalls(plan, horses, mulberry32(r), paths.lane)) {
      const n = +((c.text.match(/#(\d)/) || [])[1] || 0), m = [0, 1, 2, 3, 4, 5].map(i => pos(plan, i, c.t) * 480), s = m.slice().sort((a, b) => b - a), [i, o] = n ? paths.lane(n, c.t) : [];
      if (/battle to the wire|heads apart/.test(c.text)) assert.ok(s[0] - s[1] < 1); if (/all alone/.test(c.text)) assert.ok(s[0] - s[1] >= 2.5);
      if (/along the rail/.test(c.text)) assert.ok(!i && o); if (/outside|swings wide/.test(c.text)) assert.ok(i >= 2 && !o); if (/splits/.test(c.text)) assert.ok(i && o);
      if (c.then) { assert.equal(c.then.includes('chalk'), order[0] === favoriteOf(horses)); if (c.then.includes('upset')) assert.ok(horses[order[0] - 1].num / horses[order[0] - 1].den >= 8); }
    }
  }
});

test('how far they win by is drawn once, from the seed: the same spread whoever wins, and as many runaways as on a real track', () => {
  const fav = [], dog = []; let photo = 0, run = 0;
  for (let r = 0; r < 500; r++) { const { horses, order, plan } = race(r); (order[0] === favoriteOf(horses) ? fav : dog).push(plan.margin); photo += plan.photo; run += plan.margin > 3; if (r < 40) assert.equal(racePlan(order, { rng: mulberry32(r), duration: RUN }).margin, racePlan([...order].reverse(), { rng: mulberry32(r), duration: RUN }).margin); }
  const mean = a => a.reduce((x, y) => x + y, 0) / a.length; assert.ok(Math.abs(mean(fav) - mean(dog)) < .45, `${mean(fav)} ${mean(dog)}`);
  assert.ok(photo / 500 > .13 && photo / 500 < .21, `photos ${photo / 500}`); assert.ok(run / 500 > .18 && run / 500 < .28, `runaways ${run / 500}`);
});

test('the camera operator: a steady pan is followed without a lag, and the same at any frame rate', () => {
  for (const [w, z] of Object.values(OPS)) {
    const run = fps => { const o = {}; let a = 0; for (let k = 0; k <= 3 * fps; k++) a = follow(o, 0.4 * k / fps, 1 / fps, w, z); return a; };
    assert.ok(Math.abs(run(60) - 1.2) < 0.01, `${w}: ${run(60)} behind a pan at 1.2`);
    assert.ok(Math.abs(run(30) - run(120)) < 0.004);
  }
  const o = {}; follow(o, 3.1, 1 / 60, 7, 0.6); for (let k = 0; k < 120; k++) follow(o, -3.1, 1 / 60, 7, 0.6); assert.ok(Math.abs(o.a - (2 * Math.PI - 3.1)) < 0.02, 'takes the short way round');
});

test('the leader is always inside the picture, whatever the field does', () => {
  const r = mulberry32(5);
  for (let k = 0; k < 2000; k++) {
    const lead = (r() - 0.5) * 6, side = r() < 0.5 ? 1 : -1, at_ = [lead, ...Array.from({ length: 5 }, () => lead + side * r() * 0.9)], [yaw, h] = cover(at_, 0.05, 0.5);
    assert.ok(Math.abs(lead - yaw) <= h * 0.42, 'the leader has room'); assert.ok(h <= 0.5 && h >= 0.05);
    if (Math.max(...at_) - Math.min(...at_) < 0.4) for (const x of at_) assert.ok(Math.abs(x - yaw) <= h * 0.5, 'and when they all fit, they all show');
  }
});

test('the rider, the tack and the roses can each be drawn alone, and nothing is lost', () => {
  const b = readFileSync(new URL('../../img/downs/jockey.bin', import.meta.url));
  for (const m of readMesh(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength))) {
    const tris = i => { const o = []; for (let k = 0; k < i.length; k += 3) o.push(i.slice(k, k + 3).join()); return o.sort(); }, was = tris(m.i), at_ = groups(m);
    assert.deepEqual(tris(m.i.slice(0, at_.roll[0])), was); assert.equal(at_.man[1] + at_.tack[1] + at_.roses[1] + at_.roll[1], m.i.length);   // the fleece noseband is made here, after the rest
    for (let k = at_.roses[0]; k < at_.roses[0] + at_.roses[1]; k++) assert.equal(m.v[m.i[k] * 24 + 23], 16);
  }
});

test('mane and tail: every strip hangs from the horse, moves with its bones, and comes after the body in the list', () => {
  const b = readFileSync(new URL('../../img/downs/horse.bin', import.meta.url));
  readMesh(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength)).forEach((m, k) => {
    const h = hair(m, k ? .5 : 1), d = new DataView(h.v.buffer), part = i => h.v[i * 24 + 23], xyz = i => [0, 2, 4].map(o => d.getInt16(i * 24 + o, true) / 32767 * 2);
    assert.ok(h.v.length / 24 < 65536); assert.ok(h.body > 0 && h.body < h.i.length);
    h.i.forEach((i, at) => { assert.ok(i < h.v.length / 24); assert.equal(part(i) === 1, at >= h.body); });
    for (const i of h.i.slice(h.body)) { const [x, y, z] = xyz(i), w = [12, 13, 14, 15].reduce((a, o) => a + h.v[i * 24 + o], 0); assert.ok(w > 250 && w < 260); assert.ok(x < 0 ? x > -1.9 && y > .7 && y < 1.5 && Math.abs(z) < .16 : x > .1 && x < 1.45 && y > 1.35 && y < 1.86 && Math.abs(z) < .22, [x, y, z].join()); }
  });
});

test('the people with faces: the file is whole, everybody stands on the ground at a real height, and the poses stay close', () => {
  const b = readFileSync(new URL('../../img/downs/near.bin', import.meta.url)), m = readFolk(b.buffer.slice(b.byteOffset, b.byteOffset + b.length)), d = new DataView(m.v.buffer, m.v.byteOffset), nv = m.v.length / 24;
  assert.equal(m.who.reduce((a, w) => a + w.n, 0), m.i.length);
  for (const w of m.who) { let lo = 9, hi = 0; for (let k = w.at; k < w.at + w.n; k++) { assert.ok(m.i[k] < nv); const y = d.getInt16(m.i[k] * 24 + 2, true) / 32767 * 2.4; lo = Math.min(lo, y); hi = Math.max(hi, y); } assert.ok(Math.abs(lo) < .01 && hi > 1.7 && hi < 1.95, `${lo} ${hi}`); assert.ok(w.b < .2 && w.c < .45); }
});

test('a phone that falls behind is helped within a second, and the parade at 30 never counts against it', async () => {
  globalThis.localStorage ||= { getItem: () => null, setItem() {} };
  const { Downs } = await import('../../js/casino/downs3d.js');
  const phone = () => Object.assign(Object.create(Downs.prototype), { step: 0, level: 3, q: 1, big: false });
  const run = (o, dt, s) => { let t = 0; for (; t < s; t += dt) o.pace(dt); return t; };
  let o = phone(); run(o, 1 / 30, 40); assert.equal(o.step, 0, 'a whole parade at 30');
  o.big = true; run(o, 1 / 60, 60); assert.equal(o.step, 0, 'a smooth race');
  let t = 0; while (o.step === 0 && t < 5) { o.pace(0.026); t += 0.026; } assert.ok(t < 1, `helped after ${t.toFixed(2)} s`);
  o = phone(); o.big = true; run(o, 0.040, 1); assert.ok(o.step >= 2, 'far behind: two steps at once');
  o = phone(); o.big = true; run(o, 1 / 30, 20); assert.equal(o.step, 0, 'Low Power Mode holds it to 30: not a slow phone');
  o = phone(); o.big = true; run(o, 0.060, 30); assert.ok(o.step <= 5);
});

test('a hiccup costs the picture nothing for long, and a gear that fails twice is left alone', async () => {
  globalThis.localStorage ||= { getItem: () => null, setItem() {} };
  const { Downs } = await import('../../js/casino/downs3d.js');
  const o = Object.assign(Object.create(Downs.prototype), { step: 0, level: 3, q: 1, big: true }), run = (dt, s) => { for (let t = 0; t < s; t += dt) o.pace(dt); };
  run(0.026, 1); assert.ok(o.step > 0); run(1 / 60, 40); assert.equal(o.step, 0, 'back to the best');
  // a phone that only manages from gear 2 on: it settles there and stops trying
  o.step = 2; let ups = 0, was = 2; for (let t = 0; t < 180; t += 1 / 60) { o.pace(o.step < 2 ? 0.024 : 1 / 60); if (o.step < was) ups++; was = o.step; } assert.equal(o.step, 2); assert.ok(ups <= 2, `${ups} tries`);
});
