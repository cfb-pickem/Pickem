// js/casino/storyLogic.js: the story games' rules, mirrored from Postgres for the tests and for the "how it pays" page. No DOM, no money.
// casino_story_options() in the migration is what's played; tools/casino/sql/story.test.sql and story.test.mjs hold the two together.
import { STORIES } from './storyOdds.js';

const cut8 = x => Math.floor(x * 1e8 + 1e-6) / 1e8;

/** What can be done in this scene: [{id, way, end, need, uses, gives, lose, spots, W, out: [{k, w, x}]}]. x = what each unit held becomes. */
export function options(game, { scene, twist = 'calm', gear = [], signs = [], step = 0 }) {
  const s = STORIES[game], night = s.twists[twist] || {};
  return s.scenes[scene].filter(o => (!o.need || gear.includes(o.need)) && (!o.when || o.when.includes(twist)) && (!o.rare || signs.includes(o.id))).map(o => {
    let W = 100, w, h = o.h || 0, spots;
    if (o.spots) {
      const k = typeof o.spots.k === 'object' ? o.spots.k[twist] ?? o.spots.k.else : o.spots.k;
      spots = { n: o.spots.n, k, ...(o.spots.want ? { want: true } : {}) };
      W = spots.n; w = spots.want ? k : W - k; h = o.spots.h ? W - w : 0;
    } else w = Math.max(5, Math.min(96, o.w + (night[o.tag] || 0)));
    if (!o.spots && w + h > 100) h = 100 - w;
    const worth = step === 0 ? s.cut / 100 : 1, keep = (o.keep || 0) / 100;
    const out = [{ k: 'win', w, x: cut8((worth * W - h * keep) / w) }];
    if (h) out.push({ k: 'hurt', w: h, x: keep });
    if (W - w - h) out.push({ k: 'caught', w: W - w - h, x: 0 });
    return { id: o.id, way: o.way, end: o.end, need: o.need, uses: o.uses, gives: o.gives, lose: o.lose, rare: o.rare, spots, W, out };
  });
}

/** Where a choice can lead: scene names. */
export function leads(game, o, { leg, seen }) {
  const s = STORIES[game];
  if (o.end) return [];
  if (s.scenes[o.way]) return [o.way];   // even on the last leg: a secret is worth one more scene
  if (leg + 1 >= s.legs) return [s.last];
  const fresh = s.pools[o.way].filter(x => !seen.includes(x));
  return fresh.length ? fresh : Object.values(s.pools).flat().filter(x => !seen.includes(x));
}

/** What a clue can add to a scene: every set of secrets the server might roll, with its chance. */
export function rolls(game, scene) {
  return STORIES[game].scenes[scene].filter(o => o.rare).reduce((all, o) => all.flatMap(([ids, p]) => [[[...ids, o.id], p * o.rare / 100], [ids, p * (1 - o.rare / 100)]]), [[[], 1]]);
}

/** Odds of a way through, as the player would say it: "1 in 7". */
export const oneIn = p => (p >= .995 ? 'every time' : `1 in ${p > .28 ? (1 / p).toFixed(1).replace(/\.0$/, '') : Math.round(1 / p).toLocaleString('en-US')}`);
