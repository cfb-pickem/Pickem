// js/casino/huntShow.js: "Fourth and Long Island" as the story engine (story.js) wants it: words, cast, scenes, endings, and the odds and ends.
import { BOOK } from './huntBook.js';
import { Play, arrive } from './huntPlay.js';
import { ACTS, ENDINGS } from './huntActs.js';
import { V } from './storyGl.js';

export { BOOK, Play, arrive, ACTS, ENDINGS };
/** Two scenes can share a set; some have their own list of places to pick, or nobody standing in them. */
export const still = { bridge2: 'bridge' }, spots = { bridge2: 'spot2' };
export const cam = (P, run) => (run.scene === 'bridge2' ? P.S.cam2 : P.S.cam);
export const TRAILER = ['shore', 'dogs', 'camp', 'swamp', 'bridge', 'hide', 'lodge'];
export function poster(P, T) { P.count.look = () => V.add(P.you.pos, [0, 1.1, 0]); P.you.pose('scared'); T.cam({ eye: [.35, 1.35, 4.4], at: [-.15, 1.35, -.9], fov: 1.0, shift: .36, hand: .5 }, 0); T.cam({ eye: [-.35, 1.45, 3.9], at: [-.2, 1.4, -.9], fov: 1.0, shift: .36, hand: .5 }, 26, 'lin'); }
export const endBed = (e, won) => (!won || e === 'count' ? 'cellar' : e === 'bed' ? 'bed' : 'sea');
export const endStill = (e, won) => (won ? 'sea' : 'cellar');
/** The brass plate under a mounted head: where it is, and how wide. */
export const plate = { p: [0, 1.445, -1.40], w: .66 };
export const MAP = {
  key: 'cz-story-map', label: 'Your way across the island', half: still,
  at: { shore: [46, 128], cliffs: [36, 78], cave: [78, 52], lagoon: [92, 128], wreck: [140, 140], hide: [122, 88], dogs: [156, 108], swamp: [196, 126], trap: [172, 74], cellar: [262, 112], bridge: [214, 88], bridge2: [230, 72], overlook: [250, 48], camp: [204, 44], ride: [296, 74], lodge: [306, 42] },
  name: { shore: 'Beach', cliffs: 'Cliffs', cave: 'Cave', lagoon: 'Lagoon', wreck: 'Gary', hide: 'Statues', dogs: 'Hounds', swamp: 'Swamp', trap: 'Clearing', cellar: 'Trophies', bridge: 'Bridge', overlook: 'Overlook', camp: 'Dinner', ride: 'Biscuit', lodge: 'Front door' },
  ground: '<rect width="345" height="172" fill="#12303c"/><path d="M22 118C10 92 14 58 44 44C72 22 112 34 148 26C190 12 262 12 304 24C334 34 334 74 318 100C304 132 262 142 222 146C186 158 150 152 116 148C80 156 38 146 22 118z" fill="#d9b77c"/><path d="M32 108C24 88 30 66 52 56C80 36 116 46 150 38C194 24 258 24 298 34C322 42 320 72 308 92C294 118 254 128 218 132C184 140 150 134 116 128C84 128 44 130 32 108z" fill="#47683f"/><path d="M196 122c10-7 26-4 30 3s-10 12-20 10-18-8-10-13zM74 128c6-9 26-10 32-3s-6 14-18 13-18-4-14-10z" fill="#1d4a58"/><path d="M228 52l22-28 24 28zM58 62l20-24 18 24z" fill="#35502f"/>',
};
