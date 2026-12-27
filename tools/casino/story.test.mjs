// The story games' numbers: node --test tools/casino/story.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { STORIES } from '../../js/casino/storyOdds.js';
import { options, leads, rolls } from '../../js/casino/storyLogic.js';
import { STORY_FILE, embedded } from './gen-story.mjs';

/** What a run is worth per unit bet, for the best and the worst way to play it, over every state there is. Also the longest shot. */
export function worth(game) {
  const s = STORIES[game], memo = new Map(), nights = Object.keys(s.twists);
  const go = st => {   // {scene, leg, step, gear, seen, twist} -> [best, worst, most]
    const key = [st.scene, st.leg, st.step ? 1 : 0, [...st.gear].sort(), [...st.seen].sort(), st.twist].join('|');
    if (memo.has(key)) return memo.get(key);
    let any = 0, all = 0, pr = 0;   // over what the server might have hidden here
    for (const [signs, chance] of rolls(game, st.scene)) { const v = play({ ...st, signs }); any += chance * v[0]; all += chance * v[1]; pr = Math.max(pr, v[2]); }
    memo.set(key, [any, all, pr]);
    return memo.get(key);
  };
  const play = st => {
    let best = st.step ? 1 : -1, low = st.step ? 1 : 9, most = 1;   // leaving with what's held
    for (const o of options(game, st)) {
      let hi = 0, lo = 0, top = 0;
      for (const x of o.out) {
        let v = [x.k === 'caught' ? 0 : 1, x.k === 'caught' ? 0 : 1, 1];
        if (x.k !== 'caught' && !o.end) {
          const gear = new Set(st.gear);
          if (o.uses) gear.delete(o.uses);
          if (o.gives && x.k === 'win') gear.add(o.gives);
          const next = leads(game, o, st).map(scene => go({ scene, leg: st.leg + (s.scenes[o.way] ? 0 : 1), step: st.step + 1, gear: [...gear], seen: [...st.seen, scene], twist: st.twist }));
          assert.ok(next.length, `${o.id} leads somewhere`);
          v = [next.reduce((a, n) => a + n[0], 0) / next.length, next.reduce((a, n) => a + n[1], 0) / next.length, Math.max(...next.map(n => n[2]))];
        }
        hi += x.w / o.W * x.x * v[0]; lo += x.w / o.W * x.x * v[1]; top = Math.max(top, x.x * v[2]);
      }
      best = Math.max(best, hi); low = Math.min(low, lo); most = Math.max(most, top);
    }
    return [best, low, most];
  };
  const all = nights.flatMap(twist => (s.starts || [s.first]).map(at => go({ scene: at, leg: 1, step: 0, gear: [], seen: [at], twist })));
  return { best: Math.max(...all.map(a => a[0])), worst: Math.min(...all.map(a => a[1])), most: Math.max(...all.map(a => a[2])), states: memo.size };
}

for (const game of Object.keys(STORIES)) {
  test(`${game}: the best play and the worst give back the same share, whatever the night`, () => {
    const w = worth(game), cut = STORIES[game].cut / 100;
    console.log(`  ${game}: ${w.states} states, best ${w.best.toFixed(6)}, worst ${w.worst.toFixed(6)}, longest shot ${Math.round(w.most)}x`);
    assert.ok(Math.abs(w.best - cut) < 1e-5 && Math.abs(w.worst - cut) < 1e-5);
    assert.ok(w.most < 9000);
  });
  test(`${game}: every scene and thing is reachable, and every choice is worth making`, () => {
    const s = STORIES[game], pools = Object.values(s.pools).flat(), given = new Set(Object.values(s.scenes).flat().map(o => o.gives).filter(Boolean));
    const ways = new Set([s.first, s.last, ...pools, ...Object.values(s.scenes).flat().map(o => o.way).filter(w => s.scenes[w])]);
    assert.deepEqual([...ways].sort(), Object.keys(s.scenes).sort());
    for (const [name, list] of Object.entries(s.scenes)) for (const o of list) {
      assert.ok(o.end || s.scenes[o.way] || s.pools[o.way], `${name}.${o.id} leads somewhere`);
      if (o.need) assert.ok(given.has(o.need), `${o.need} can be found`);
      for (const twist of o.when || Object.keys(s.twists)) for (const x of options(game, { scene: name, twist, gear: o.need ? [o.need] : [], signs: [o.id], step: !o.rare && (s.starts || [s.first]).includes(name) ? 0 : 1 }).find(y => y.id === o.id).out)
        if (x.k === 'win') assert.ok(x.x >= 1.04, `${name}.${o.id} pays on a ${twist} night (${x.x})`);
    }
  });
}
test('every way a story can end has a name and a line of its own', async () => {
  const books = { hunt: (await import('../../js/casino/huntBook.js')).BOOK, caper: (await import('../../js/casino/caperBook.js')).BOOK };
  for (const [game, s] of Object.entries(STORIES)) { const want = new Set(['left']), B = books[game]; for (const [scene, list] of Object.entries(s.scenes)) for (const o of list) { assert.ok(B.scenes[scene].o[o.id], `${scene}.${o.id} has words`); if (o.end) want.add(o.end); if (Object.keys(s.twists).some(twist => options(game, { scene, twist, gear: o.need ? [o.need] : [], signs: [o.id], step: 1 }).find(y => y.id === o.id)?.out.some(x => x.k === 'caught'))) want.add(`x-${scene}-${o.id}`); }
    assert.deepEqual(Object.keys(B.ends).sort(), [...want].sort()); assert.ok(!/\u2014|\u2013/.test(JSON.stringify(B)), 'no long dashes'); }
});
test('the migration plays from these numbers', () => assert.deepEqual(embedded(readFileSync(STORY_FILE, 'utf8')), JSON.parse(JSON.stringify(STORIES))));
