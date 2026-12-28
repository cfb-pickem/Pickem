// js/storeFind.js: which shelf an item is on and what a search finds. No page needed (tools/casino/lounge.test.mjs).

/** Key, the word on its button, its heading, and what goes there: the first one that fits. The bowl hats go by id (cap-01 and up),
    and so do the trinkets (tk-...), or the bumper sticker would be over with the stickers. */
export const SHELVES = [
  ['shirts', 'Shirts', 'Shirts and hoodies', i => /shirt|hoodie|crewneck|quarter-zip/i.test(i.name)],
  ['hats', 'Hats', 'Hats', i => !/^cap-\d/.test(i.id) && /\b(hat|cap)\b/i.test(i.name)],
  ['mugs', 'Mugs', 'Mugs', i => /\bmug\b/i.test(i.name)],
  ['trinkets', 'Trinkets', 'Trinkets', i => /^tk-/.test(i.id)],
  ['stickers', 'Stickers', 'Stickers', i => /sticker/i.test(i.name)],
  ['more', 'More', 'Everything else', i => !/^cap-\d/.test(i.id)],
  ['bowl', 'Bowl hats', 'Bowl hats', () => true]];
export const shelfOf = i => SHELVES.find(s => s[3](i))[0];

const words = s => String(s ?? '').toLowerCase().replace(/['\u2019]/g, '').match(/[a-z0-9]+/g) || [];
const SKIP = new Set(['bowl', 'bowls', 'the', 'a', 'an', 'to', 'of', 'picky', 'game', 'football']);   // on every one of them, or on none
/** Best first. An item's own words (`find`) are in order of how much they're its own; the ones in its name count most.
    Every word typed has to be there; if nothing has them all, whoever has the most of them goes first. */
export function find(items, said) {
  const said1 = words(said), asked = said1.filter((w, n) => !SKIP.has(w) && !(n && n === said1.length - 1 && (w.length < 2 || 'bowl'.startsWith(w)))), all = items.map(i => [...words(i.name), ...words(i.find)]);
  if (!asked.length) return said1.length ? items : [];
  // "taco bo" is on its way to "taco bowl": the last word doesn't count yet. A word being typed fits the start of one of its words, and a plural fits its singular
  const at = (ws, w) => ws.findIndex(x => x.startsWith(w) || x.length > 2 && (w === x + 's' || w === x + 'es'));
  const hits = items.map((i, n) => ({ i, at: asked.map(w => at(all[n], w)) })), full = hits.filter(h => !h.at.includes(-1));
  return (full.length ? full : hits.filter(h => h.at.some(x => x > -1))).map(h => { const got = h.at.filter(x => x > -1); return { i: h.i, n: got.length, first: Math.min(...got) }; })
    .sort((a, b) => b.n - a.n || a.first - b.first).map(h => h.i);
}
