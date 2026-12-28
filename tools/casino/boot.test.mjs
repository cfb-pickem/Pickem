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

function graph(entries, imports = /(?:\bfrom\s*|\bimport\s*\(\s*|\bimport\s+)['"](\.{1,2}\/[^'"]+)['"]/g) {
  const seen = new Set();
  const todo = [...entries];
  while (todo.length) {
    const f = todo.pop();
    if (seen.has(f)) continue;
    seen.add(f);
    for (const m of read(f).matchAll(imports)) {
      todo.push(normalize(join(dirname(f), m[1])));
    }
  }
  return seen;
}

const html = read('casino.html');
const list = name => JSON.parse((html.match(new RegExp(`var ${name} = (\\[[\\s\\S]*?\\]);`)) || [, '[]'])[1].replace(/'/g, '"'));
const listed = list('CASINO_MODULES');

test('casino.html stamps every module the page loads', () => {
  const want = [...graph(['js/casino/shell.js', 'js/nav.js', 'js/holidayVideo.js', 'js/newyear.js'])].sort();
  assert.deepEqual([...listed].sort(), want);
});

// 2026-12-23: <link rel="modulepreload" href="./js/vendor/supabase.js"> fetched the bare address and
// the import map then asked for the stamped one: every boot file on the list came down twice.
test('casino.html preloads only stamped addresses, and only what the doors need', () => {
  assert.doesNotMatch(html, /<link[^>]*modulepreload/, 'a static preload misses the ?v= stamp and downloads twice');
  const boot = graph(['js/casino/shell.js', 'js/nav.js', 'js/holidayVideo.js', 'js/newyear.js'], /(?:\bfrom\s*|\bimport\s+)['"](\.{1,2}\/[^'"]+)['"]/g);
  const lazy = list('CASINO_LAZY');
  assert.ok(lazy.length > 20);
  assert.deepEqual(lazy.filter(m => boot.has(m)), [], 'loaded at boot, so not lazy');
  assert.deepEqual(lazy.filter(m => !listed.includes(m)), [], 'not in CASINO_MODULES');
  // the hidden room: stamped, and neither preloaded at boot nor after
  const lounge = list('CASINO_LOUNGE');
  assert.deepEqual([...graph(['js/casino/lounge.js', 'js/casino/drop.js', 'js/casino/rocket.js'])].filter(m => !boot.has(m) && !lazy.includes(m)).sort(), [...lounge].sort());
  assert.deepEqual(lounge.filter(m => !listed.includes(m)), []);
  assert.match(html, /CASINO_LAZY\.concat\(CASINO_LOUNGE\)\.indexOf\(m\) < 0; \}\)\.forEach\(preload\)/);
});

test('casino.html loads its modules only through the stamped loader', () => {
  assert.doesNotMatch(html, /<script[^>]*type="module"/, 'a static module script would load before the import map');
  assert.match(html, /HTMLScriptElement\.supports\('importmap'\)/);
  assert.match(html, /cache: 'no-store'/);
});

test('every lazy-loaded game checks for an old cached shell first', () => {
  const shell = read('js/casino/shell.js');
  const games = [...new Set([...shell.matchAll(/import\('\.\/(\w+)\.js'\)/g)].map(m => m[1]))].filter(g => !['palace', 'grudge', 'backroom', 'bouncers'].includes(g));   // not games: no mount()
  assert.ok(games.length >= 9, games.join(','));
  for (const g of games) {
    const src = read(`js/casino/${g}.js`);
    assert.match(src, /import \{ freshShell \} from '\.\/fresh\.js';/, g);
    assert.match(src, /export default function mount\(el, casino\) \{\n  if \(!freshShell\(casino\)\) return;/, g);
  }
  assert.match(shell, /fresh: true,/);
});
