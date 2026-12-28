// js/storeFeatured.js: what goes in the Featured deck at the top of Picky's Store, and what Picky says about it
// (docs/casino.md, "The Featured deck"). No page needed (tools/casino/featured.test.mjs). A new item needs no change here.
import { SHELVES, shelfOf } from './storeFind.js';

/** Picked by hand, for a store nobody has touched yet. One that isn't for sale is skipped. */
export const STARTERS = ['turf', 'zip', 'tax-shirt', 'cap-genius', 'other-team-sticker', 'lock-mug', 'never-quiet-crewneck'];
export const SIZE = 7;
const LIKED = 3, SAME = 2, NEW_DAYS = 14, DAY = 864e5;

/** The day it is in Chicago, as a number (an hour off in summer). */
export const today = (now = Date.now()) => Math.floor((now - 6 * 36e5) / DAY);
/** Everything else, a different one first each day, one shelf after another so it's never five hats in a row. */
export function rest(items, taken, day) {
  const shelves = SHELVES.map(([key]) => items.filter(i => shelfOf(i) === key && !taken.has(i.id))).filter(l => l.length), out = [];
  const lap = Math.floor(day / shelves.length);   // each day starts on the next shelf; each lap of the shelves, one further along each of them
  for (let n = 0; shelves.some(l => n < l.length); n++) shelves.forEach((_, s) => { const l = shelves[(day + s) % shelves.length]; if (n < l.length) out.push(l[(lap + n) % l.length]); });
  return out;
}

/** The deck: [{ i, why }], best first. `shown` is casino_store_shown()'s answer, or nothing at all: then it's the starters.
    Pins, up to three that people like, the starters, one new item, one off the shelves and the hat of the day. The last three change every day,
    so everything gets its turn whatever is popular, and no shelf gets more than two of the first places. */
export function featured(items, shown, now = Date.now()) {
  const { pins = [], hide = [], liked = [], popular = [] } = shown || {}, day = today(now);
  const pool = items.filter(i => !hide.includes(i.id)), by = new Map(pool.map(i => [i.id, i])), out = [], taken = new Set();
  const add = (i, why) => { if (i && !taken.has(i.id) && out.length < SIZE) { taken.add(i.id); out.push({ i, why: popular.includes(i.id) ? 'Popular' : why }); return true; } return false; };
  const fits = i => out.filter(o => shelfOf(o.i) === shelfOf(i)).length < SAME;
  for (const id of pins) add(by.get(id), "Picky's pick");
  let n = 0; for (const id of liked) if (n < LIKED && by.has(id) && fits(by.get(id)) && add(by.get(id), '')) n++;
  // three places are kept for today's: found first, so a starter doesn't take one
  const isNew = i => i.since && now - Date.parse(i.since) < NEW_DAYS * DAY, left = l => l.filter(i => !taken.has(i.id) && !STARTERS.includes(i.id));
  const turn = l => l.length ? l[day % l.length] : null, daily = [], keep = (i, why) => { if (i && !daily.some(t => t[0] === i)) daily.push([i, why]); };
  keep(turn(left(pool.filter(isNew))), 'New');
  keep(rest(pool.filter(i => shelfOf(i) !== 'bowl'), new Set([...taken, ...STARTERS, ...daily.map(t => t[0].id)]), day)[0], '');
  keep(turn(left(pool.filter(i => shelfOf(i) === 'bowl'))), 'Hat of the day');
  for (const id of STARTERS) { if (out.length + daily.length >= SIZE) break; if (by.has(id) && fits(by.get(id))) add(by.get(id), "Picky's pick"); }
  for (const [i, why] of daily) add(i, why);
  for (const i of rest(pool, taken, day)) add(i, '');
  return out;
}

// What Picky says under a picture. First the joke in the item's own words (its blurb), then, tap by tap, these: by shelf, then for anything.
const SAYS = {
  shirts: ['Slimming. On me, anyway.', "Wear it Saturday. By Sunday it's evidence.", 'It goes with everything except winning.', "I'd wear it, but I don't have shoulders."],
  hats: ['Covers the part of your head that made those picks.', "Pull it down low. Nobody has to know it's you.", 'It fits. Everything fits. I am mostly head.'],
  mugs: ['Holds coffee. Also holds tears, about eleven ounces.', "Two hands. You're shaky after last week.", 'Fill it, sit down, and think about what you did.'],
  trinkets: ['Small, cheap and always underfoot. We get along.', "It's a knickknack. You've bought worse at three in the morning.", 'Every desk needs one thing that judges you.'],
  stickers: ['Put it on the laptop. Let the office find out.', "Cheapest thing here. I didn't say you were cheap.", 'It sticks to things. Unlike your lead.'],
  more: ["You don't need it. That was never the question.", "Ask at home first. Or don't, and act surprised when it comes."],
  bowl: ["That's me, dressed for work.", 'I sat for this portrait. Nineteen minutes. No snacks.', "One bowl, one hat. I don't make the rules. I do make the hats."],
  any: ['Go on, tap me again. I have all day.', 'Good eye. First one all season.', "Closer? That's as close as we get.", "I'm told I have a face for merchandise.", "Still looking? It's a store, not a museum."],
};
const FITS = 80;   // three lines on a small phone: the card stays the same height whatever he says
/** What he says on tap n of this item; 0 is before anybody tapped. It goes around, never the same line twice in a row. */
export function says(i, n) {
  const own = [...SAYS[shelfOf(i)], ...SAYS.any], blurb = String(i.blurb ?? '').trim();
  const joke = blurb.length > FITS || /^[^.!?]*\d/.test(blurb) ? blurb.replace(/^.*?[.!?] (?=\S)/, '') : blurb;   // most start with what it's made of (long, or with a number in it): that's on the shelf below
  if (!n && joke && joke.length <= FITS) return joke;
  let h = 0; for (const c of i.id) h = (h * 31 + c.charCodeAt(0)) >>> 0;   // two hats next to each other don't get the same joke
  return own[(h + n) % own.length];
}
