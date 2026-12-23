// tools/casino/boot.test.mjs: casino.html's fresh-code loader (2026-12-12: a phone ran a
// two-day-old cached shell.js with no Vegas invite in it).
//   * CASINO_MODULES in casino.html lists every module the page can load, so each one
//     gets the per-deploy ?v= stamp through the import map. A module left off would
//     load from an unstamped URL and could come back stale (or load twice).
//   * Every game the shell lazy-loads checks freshShell() first, so a page still
//     running an old cached shell reloads itself once.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const read = f => readFileSync(join(root, f), 'utf8');

function graph(entries) {
  const seen = new Set();
  const todo = [...entries];
  while (todo.length) {
    const f = todo.pop();
    if (seen.has(f)) continue;
    seen.add(f);
    for (const m of read(f).matchAll(/(?:\bfrom\s*|\bimport\s*\(\s*|\bimport\s+)['"](\.{1,2}\/[^'"]+)['"]/g)) {
      todo.push(normalize(join(dirname(f), m[1])));
    }
  }
  return seen;
}

const html = read('casino.html');
const listed = JSON.parse(html.match(/var CASINO_MODULES = (\[[\s\S]*?\]);/)[1].replace(/'/g, '"'));

test('casino.html stamps every module the page loads', () => {
  const want = [...graph(['js/casino/shell.js', 'js/nav.js', 'js/holidayVideo.js', 'js/newyear.js'])].sort();
  assert.deepEqual([...listed].sort(), want);
});

test('casino.html loads its modules only through the stamped loader', () => {
  assert.doesNotMatch(html, /<script[^>]*type="module"/, 'a static module script would load before the import map');
  assert.match(html, /HTMLScriptElement\.supports\('importmap'\)/);
  assert.match(html, /cache: 'no-store'/);
});

test('every lazy-loaded game checks for an old cached shell first', () => {
  const shell = read('js/casino/shell.js');
  const games = [...new Set([...shell.matchAll(/import\('\.\/(\w+)\.js'\)/g)].map(m => m[1]))]
    .filter(g => !['escape'].includes(g));   // a card on the page, not a game: only a shell that knows it loads it
  assert.ok(games.length >= 9, games.join(','));
  for (const g of games) {
    const src = read(`js/casino/${g}.js`);
    assert.match(src, /import \{ freshShell \} from '\.\/fresh\.js';/, g);
    assert.match(src, /export default function mount\(el, casino\) \{\n  if \(!freshShell\(casino\)\) return;/, g);
  }
  assert.match(shell, /fresh: true,/);
});
