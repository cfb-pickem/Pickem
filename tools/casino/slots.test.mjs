// node --test tools/casino/slots.test.mjs
// Slots logic: every paytable line, flooring, exact RTP + hit rate, strip
// sanity, and the JS strips byte-for-byte equal to the SQL migration's.
// VECTORS below are repeated verbatim in tools/casino/sql/slots.test.sql.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import {
  SYMBOLS, SYMBOL_IDS, STRIPS, PAYTABLE, evaluate, payout, lineFor, gridFor, spin, rtp, resultText,
} from '../../js/casino/slotsLogic.js';

const root = fileURLToPath(new URL('../../', import.meta.url));

// [stops, expected line, win name or null, multiplier]
const VECTORS = [
  [[11, 3, 13], ['picky', 'picky', 'picky'],          'Picky Jackpot',      250],
  [[7, 8, 0],   ['trophy', 'trophy', 'trophy'],       'Three Trophies',     50],
  [[10, 9, 8],  ['helmet', 'helmet', 'helmet'],       'Three Helmets',      25],
  [[18, 5, 1],  ['football', 'football', 'football'], 'Three Footballs',    15],
  [[5, 1, 4],   ['hotdog', 'hotdog', 'hotdog'],       'Three Hot Dogs',     10],
  [[11, 3, 20], ['picky', 'picky', 'goalpost'],       'Two Pickys',         10],
  [[11, 3, 4],  ['picky', 'picky', 'hotdog'],         'Two Pickys',         10],
  [[14, 14, 16], ['goalpost', 'goalpost', 'goalpost'], 'Three Goalposts',   8],
  [[16, 2, 2],  ['finger', 'finger', 'finger'],       'Three Foam Fingers', 5],
  [[5, 3, 12],  ['hotdog', 'picky', 'hotdog'],        'Two Hot Dogs',       5],
  [[11, 1, 4],  ['picky', 'hotdog', 'hotdog'],        'Two Hot Dogs',       5],
  [[7, 1, 20],  ['trophy', 'hotdog', 'goalpost'],     'Hot Dog',            2],
  [[12, 9, 4],  ['goalpost', 'helmet', 'hotdog'],     'Hot Dog',            2],
  [[0, 9, 20],  ['hotdog', 'helmet', 'goalpost'],     'Hot Dog',            2],
  [[12, 9, 20], ['goalpost', 'helmet', 'goalpost'],   null,                 0],
  [[14, 14, 21], ['goalpost', 'goalpost', 'football'], null,                0],
  [[11, 0, 0],  ['picky', 'goalpost', 'trophy'],      null,                 0],
];

// Exact enumeration: multipliers summed over all 23^3 combos, and paying combos.
const COMBOS = 12167, PAID = 11645, HITS = 3407;

test('vectors: line, win and multiplier', () => {
  for (const [stops, line, name, mult] of VECTORS) {
    assert.deepEqual(lineFor(stops), line, `line ${stops}`);
    const w = evaluate(line);
    if (name === null) assert.equal(w, null, `no win ${stops}`);
    else assert.deepEqual(w, { name, multiplier: mult }, `win ${stops}`);
    const r = spin(100, stops);
    assert.equal(r.payout, mult * 100);
    assert.deepEqual(r.line, line);
  }
});

test('every paytable line is hit by some vector', () => {
  const names = new Set(VECTORS.map(v => v[2]));
  for (const p of PAYTABLE) assert.ok(names.has(p.name), p.name);
});

test('three of a kind for every symbol pays its own row', () => {
  for (const id of SYMBOL_IDS) {
    const w = evaluate([id, id, id]);
    const row = PAYTABLE.find(p => p.key === id + '3');
    assert.ok(row, id);
    assert.deepEqual(w, { name: row.name, multiplier: row.multiplier });
  }
});

test('consolation precedence', () => {
  assert.equal(evaluate(['picky', 'hotdog', 'picky']).name, 'Two Pickys');
  assert.equal(evaluate(['hotdog', 'picky', 'picky']).name, 'Two Pickys');
  assert.equal(evaluate(['hotdog', 'picky', 'hotdog']).name, 'Two Hot Dogs');
  assert.equal(evaluate(['picky', 'trophy', 'hotdog']).name, 'Hot Dog');
  assert.equal(evaluate(['picky', 'trophy', 'trophy']), null);
  assert.equal(evaluate(['trophy', 'trophy', 'helmet']), null);
});

test('payout floors', () => {
  assert.equal(payout(100, 250), 25000);
  assert.equal(payout(1, 2), 2);
  assert.equal(payout(7, 0.5), 3);
  assert.equal(payout(1, 0.5), 0);
  assert.equal(payout(1000000, 250), 250000000);
  for (const p of PAYTABLE) assert.ok(Number.isInteger(p.multiplier) && p.multiplier >= 2, p.name);
});

test('grid wraps above and below the payline', () => {
  const g = gridFor([0, 22, 11]);
  assert.deepEqual(g[0], [STRIPS[0][22], STRIPS[0][0], STRIPS[0][1]]);
  assert.deepEqual(g[1], [STRIPS[1][21], STRIPS[1][22], STRIPS[1][0]]);
  assert.deepEqual(g[2], [STRIPS[2][10], STRIPS[2][11], STRIPS[2][12]]);
  assert.deepEqual(g.map(c => c[1]), lineFor([0, 22, 11]));
});

test('exact RTP 0.92..0.97 and hit rate about 1 in 4 to 1 in 3', () => {
  const r = rtp();
  assert.equal(r.combos, COMBOS);
  assert.equal(r.paid, PAID);
  assert.equal(r.hits, HITS);
  assert.ok(r.rtp >= 0.92 && r.rtp <= 0.97, `rtp ${r.rtp}`);
  assert.ok(r.hitRate >= 0.25 && r.hitRate <= 0.34, `hit ${r.hitRate}`);
  assert.equal(r.byLine['Picky Jackpot'], 1);
});

test('strip sanity', () => {
  const want = { picky: 1, trophy: 2, helmet: 3, football: 4, goalpost: 5, finger: 6, hotdog: 2 };
  assert.equal(STRIPS.length, 3);
  for (const s of STRIPS) {
    assert.ok(s.length >= 20 && s.length <= 32);
    for (const id of s) assert.ok(id in SYMBOLS, id);
    const got = {};
    for (const id of s) got[id] = (got[id] || 0) + 1;
    assert.deepEqual(got, want);
    // no symbol twice in a row, wrap included, so the window never shows a stack
    for (let i = 0; i < s.length; i++) assert.notEqual(s[i], s[(i + 1) % s.length]);
  }
  assert.equal(new Set(PAYTABLE.map(p => p.name)).size, PAYTABLE.length);
});

test('JS strips equal the SQL migration strips', () => {
  const sql = readFileSync(root + 'supabase/migrations/20261210150200_casino_slots.sql', 'utf8');
  for (let r = 0; r < 3; r++) {
    const m = sql.match(new RegExp(`when ${r} then array\\[([^\\]]+)\\]`));
    assert.ok(m, `strip ${r} in sql`);
    const ids = m[1].split(',').map(x => x.trim().replace(/^'|'$/g, ''));
    assert.deepEqual(ids, STRIPS[r], `strip ${r}`);
  }
  // and every paytable name + multiplier appears in casino_slots_pay
  for (const p of PAYTABLE) {
    const re = new RegExp(`'name', '${p.name}',\\s*'multiplier', ${p.multiplier}\\)`);
    assert.ok(re.test(sql), `sql pays ${p.name} ${p.multiplier}`);
  }
});

test('SQL test file carries the same vectors and RTP figure', () => {
  const sql = readFileSync(root + 'tools/casino/sql/slots.test.sql', 'utf8');
  for (const [stops, , name, mult] of VECTORS) {
    const s = `(array[${stops.join(',')}], ${name === null ? 'null' : `'${name}'`}, ${mult})`;
    assert.ok(sql.includes(s), `sql vector ${s}`);
  }
  assert.ok(sql.includes(`= ${PAID}`) && sql.includes(`= ${COMBOS}`) && sql.includes(`= ${HITS}`));
});

test('result text', () => {
  assert.equal(resultText({ win: null, payout: 0 }), 'No win');
  assert.equal(resultText({ win: { name: 'Three Trophies', multiplier: 50 }, payout: 2500 }), 'Three Trophies! +2,500');
});

// ---- page-side regressions (adversarial UX pass, 2026-12-10) ----
const src = p => readFileSync(root + p, 'utf8');

test('shell: raw fetch failures become plain text, casino: prefix stripped', async () => {
  const { cleanError, NETWORK_TEXT } = await import('../../js/casino/shell.js');
  for (const m of ['TypeError: Failed to fetch', 'Load failed', 'NetworkError when attempting to fetch resource.', 'TypeError: fetch failed'])
    assert.equal(cleanError({ message: m }), NETWORK_TEXT, m);
  assert.equal(cleanError({ message: 'casino: not enough Picky Bucks' }), 'Not enough Picky Bucks');
  assert.doesNotMatch(NETWORK_TEXT, /[–—]/);
});

test('shell: a deadlocked move (40P01) goes in once more, nothing else does', async () => {
  const body = src('js/casino/shell.js').match(/^async function rpc\([\s\S]*?\n\}\n/m)[0];
  const run = async codes => {
    let n = 0;
    const supabase = { rpc: async () => { const code = codes[n++]; return code ? { error: { code, message: 'x' } } : { data: 'ok' }; } };
    const rpc = new Function('supabase', 'cleanError', 'resyncSoon', 'RIDE_GAMES', 'state', 'trail', `${body}; return rpc;`)(supabase, e => e.message, () => {}, [], {}, () => {});
    return [await rpc('casino_room', {}).catch(e => e.code), n];
  };
  assert.deepEqual(await run(['40P01', null]), ['ok', 2]);
  assert.deepEqual(await run(['40P01', '40P01', null]), ['40P01', 2]);
  assert.deepEqual(await run(['P0001', null]), ['P0001', 1]);
});

test('shell: failed moves resync the balance; broke submit is single-flight', () => {
  const s = src('js/casino/shell.js');
  assert.match(s, /resyncSoon\(\)/, 'a failed RPC asks casino_status for the real balance');
  assert.match(s, /addEventListener\('online', roundOver\)/, 'back online re-reads the balance');
  assert.match(s, /if \(busy\) return;/, 'Enter + button cannot double-submit the phrase');
});

test('shell: a balance read that fails goes again until one gets through', async () => {
  const s = src('js/casino/shell.js');
  const body = s.match(/^let resyncTimer[\s\S]*?\n\}\n/m)[0] + s.match(/^async function roundOver\([\s\S]*?\n\}\n/m)[0];
  let reads = 0, bal = null; const waits = [];
  const noop = () => {};
  const till = { busy: () => false, revealing: () => false, epoch: () => 0 };
  const rpc = async () => { if (++reads < 4) throw new Error('offline'); return { balance: 5215, riding: 0 }; };
  const run = new Function('rpc', 'till', 'state', 'setBalance', 'showRiding', 'showLord', 'applyPhrase', 'tierUpdate', 'openBroke', 'setTimeout', 'clearTimeout', 'console',
    `${body}; return resyncSoon;`)(rpc, till, {}, n => { bal = n; }, noop, noop, noop, noop, noop, (fn, ms) => { waits.push(ms); queueMicrotask(fn); }, noop, { warn: noop });
  run();
  for (let i = 0; i < 50; i++) await null;
  assert.equal(bal, 5215);
  assert.deepEqual(waits, [400, 2000, 4000, 8000]);
});

test('slots: reels move on transform (no layout shift), lever is a real touch control', () => {
  const s = src('js/casino/slots.js');
  assert.doesNotMatch(s, /animate\(\[\s*\{\s*top:/, 'reels must not animate top');
  assert.match(s, /\.csl-lever\{[^}]*touch-action:none/, 'lever blocks scroll / pull-to-refresh');
  assert.match(s, /data-testid="slots-lever"/);
  assert.match(s, /pointerdown/); assert.match(s, /pointercancel/);
  assert.match(s, /const CATCH = 0\.6/, 'short pulls spring back without spinning');
  assert.match(s, /if \(!ready\(\)\)/, 'button and lever share one guard');
});

test('bet picker: amount + Clear/Max on one row, chips on another', () => {
  const s = src('js/casino/ui.js');
  assert.match(s, /class="cbet-top"[\s\S]*data-act="clear"[\s\S]*data-act="max"[\s\S]*class="cbet-chips"/);
  assert.match(s, /\.cbet-top,\.cbet-chips\{[^}]*flex-wrap:nowrap/);
  assert.match(s, /Max bet here is/, 'an over-max typed bet is cut down visibly, never silently');
  assert.match(s, /stopImmediatePropagation/, 'the tap that blurred an over-max bet is swallowed once');
});

test('casino page copy has no em or en dashes', () => {
  for (const f of ['casino.html', 'js/casino/shell.js', 'js/casino/slots.js', 'js/casino/slotsLogic.js', 'js/casino/ui.js',
    'js/casino/blackjack.js', 'js/casino/poker.js', 'js/casino/holdem.js', 'js/casino/racing.js'])
    assert.doesNotMatch(src(f), /[–—]|&mdash;|&ndash;/, f);
});
