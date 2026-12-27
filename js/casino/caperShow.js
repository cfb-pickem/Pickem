// js/casino/caperShow.js: "Creative Accounting" as the story engine (story.js) wants it: words, cast, scenes, endings, and the odds and ends.
import { BOOK } from './caperBook.js';
import { Play, arrive } from './caperPlay.js';
import { ACTS, ENDINGS } from './caperActs.js';
import { V } from './storyGl.js';

export { BOOK, Play, arrive, ACTS, ENDINGS };
export const still = {}, spots = {};
export const cam = P => P.S.cam;
export const TRAILER = ['countroom', 'laundry', 'airport', 'gala', 'bank', 'yacht', 'audit'];
/** Behind the title: the two of you, and somebody in the doorway. */
export function poster(P, T) { const { you, norman, audit } = P; you.look = null; norman.look = () => V.add(audit.pos, [0, 1.7, 0]); P.at(audit, [.95, 0, -2.15, -.2], 'stand', { brow: -.6, lid: .3 }); audit.look = () => V.add(you.pos, [0, 1.2, 0]); you.pose('scared', { mouth: .2 }, true); T.cam({ eye: [.35, 1.45, 3.7], at: [0, 1.35, -.9], fov: 1.0, shift: .36, hand: .5 }, 0); T.cam({ eye: [-.30, 1.5, 3.2], at: [0, 1.38, -.9], fov: 1.0, shift: .36, hand: .5 }, 26, 'lin'); }
export const endBed = (e, won) => (!won || e === 'his' ? 'drawer' : e === 'left' || e === 'ceo' ? 'sea' : 'gala');
export const endStill = (e, won) => (!won || e === 'his' ? 'drawer' : e === 'left' || e === 'ceo' ? 'bank' : 'audit');
/** The label on the drawer they file you in. */
export const plate = { p: [0, 1.955, -.68], w: .52 };
export const MAP = {
  key: 'cz-story-trail', label: 'The paper trail', half: still,
  at: { countroom: [34, 128], shredder: [82, 134], meeting: [66, 86], board: [112, 98], laundry: [142, 140], airport: [168, 92], gala: [128, 52], bank: [222, 118], yacht: [246, 70], audit: [312, 104], office: [206, 42] },
  name: { countroom: 'Vault', shredder: 'Linda', meeting: 'Question', board: 'The board', laundry: 'Laundry', airport: 'Airport', gala: 'Gala', bank: 'Island', yacht: 'Boat', audit: '9 AM', office: '???' },
  ground: '<rect width="345" height="172" fill="#5a3d28"/><rect x="7" y="7" width="331" height="158" rx="3" fill="#a87a4e"/><path d="M20 30h54v34H20zM258 18h62v36h-62zM30 146h44v12H30zM268 132h50v22h-50z" fill="#efe6cf" opacity=".5"/><path d="M26 38h36M26 45h42M26 52h28M266 27h42M266 34h48M266 41h30M275 140h34M275 147h26" stroke="#7d6a52" stroke-width="2" opacity=".55"/><path d="M92 14l30-4 4 26-30 4zM150 12h30v24h-30z" fill="#d9c48c" opacity=".45"/>',
};
