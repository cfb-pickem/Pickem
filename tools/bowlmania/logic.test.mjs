// node --test tools/bowlmania/logic.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import * as L from '../../js/bowlmania/logic.js';
import { themeFor, THEMES, CFP_THEMES, DEFAULT, shortName } from '../../js/bowlmania/themes.js';
import { PICKY_SVG, pickyCostume, ITEMS } from '../../js/bowlmania/art.js';

const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..');

// ESPN's 2026 bowl names (the 36 non-CFP bowls) and its CFP names.
const BOWLS = ['IS4S Salute to Veterans Bowl', 'Frisco Football Classic', 'TransPerfect San Juan Bowl',
  'CURE Auto Insurance Boca Raton Bowl', 'Union Home Mortgage Gasparilla Bowl', 'Myrtle Beach Bowl', 'Famous Idaho Potato Bowl',
  'Sanders Grossman Law Puerto Rico Bowl', 'StaffDNA Cure Bowl', 'Radiance Technologies Independence Bowl', 'AWM New Orleans Bowl',
  'Lockheed Martin Armed Forces Bowl', 'San Diego County Credit Union Poinsettia Bowl', 'Frisco Bowl', 'Isleta New Mexico Bowl',
  'Sheraton Hawaiʻi Bowl', 'Bad Boy Mowers Pinstripe Bowl', 'Wasabi Fenway Bowl', "Duke's Mayo Bowl", '68 Ventures Bowl', 'Cactus Bowl',
  'Freedom Mortgage Military Bowl', 'The Onion Holiday Bowl', 'JLab Birmingham Bowl', 'Pop-Tarts Bowl', 'Valero Alamo Bowl',
  'TaxSlayer Gator Bowl', 'Liberty Mutual Music City Bowl', 'ReliaQuest Bowl', 'Old El Paso Sun Bowl', 'Las Vegas Bowl',
  "Kinder's Texas Bowl", 'Ethos Citrus Bowl', 'SERVPRO First Responder Bowl', 'Snoop Dogg Arizona Bowl', 'AutoZone Liberty Bowl'];
const CFP = ['College Football Playoff First Round Game', 'College Football Playoff Quarterfinal at the Vrbo Fiesta Bowl',
  'College Football Playoff Quarterfinal at the Goodyear Cotton Bowl Classic', 'College Football Playoff Quarterfinal at the Chick-fil-A Peach Bowl',
  'College Football Playoff Quarterfinal at the Rose Bowl Presented by Prudential', 'College Football Playoff Semifinal at the Capital One Orange Bowl',
  'College Football Playoff Semifinal at the Allstate Sugar Bowl', 'College Football Playoff National Championship Presented by AT&T'];

test('every 2026 bowl has its own theme, and no two bowls share one', () => {
  const keys = BOWLS.map(b => themeFor(b).key);
  for (const [i, k] of keys.entries()) assert.notEqual(k, 'default', `${BOWLS[i]} fell through to the default theme`);
  assert.equal(new Set(keys).size, BOWLS.length, `shared themes: ${keys.filter((k, i) => keys.indexOf(k) !== i)}`);
});

test('the two Frisco bowls and the two Cure bowls are told apart', () => {
  assert.equal(themeFor('Frisco Football Classic').key, 'frisco-classic');
  assert.equal(themeFor('Frisco Bowl').key, 'frisco');
  assert.equal(themeFor('StaffDNA Cure Bowl').key, 'cure');
  assert.equal(themeFor('CURE Auto Insurance Boca Raton Bowl').key, 'boca');
  assert.equal(themeFor('Isleta New Mexico Bowl').key, 'new-mexico');
  assert.equal(themeFor('AutoZone Liberty Bowl').key, 'liberty');
});

test('every CFP game gets a playoff theme; the named bowls get their own gag', () => {
  const want = ['first-round', 'fiesta', 'cotton', 'peach', 'rose', 'orange', 'sugar', 'title'];
  assert.deepEqual(CFP.map(n => themeFor(n, { cfp: true }).key), want);
});

test('an unknown bowl still gets a fun default, with a readable short name', () => {
  const t = themeFor('Acme Widgets Tostitos Bowl');
  assert.equal(t.key, 'default');
  assert.equal(t.short, 'Tostitos Bowl');
  assert.ok(t.gag && t.costume && t.win && t.lose);
  assert.equal(shortName('Bowl Game'), 'Bowl Game');
});

test('every theme is complete and every costume and gag item draws', () => {
  for (const t of [...THEMES, ...CFP_THEMES, DEFAULT]) {
    assert.ok(t.key && t.bg?.length === 2 && t.ink && t.tag, t.key);
    assert.ok(ITEMS[t.gag.item], `${t.key}: no item art for ${t.gag.item}`);
    const svg = pickyCostume(t.costume);
    assert.match(svg, /^<svg[\s\S]*<\/svg>$/, t.key);
    assert.doesNotMatch(svg, /undefined|NaN/, t.key);
  }
  for (const t of THEMES) assert.ok(t.win && t.lose, t.key);
});

test('Picky is the house art: art.js matches js/casino/shell.js exactly', () => {
  const shell = readFileSync(join(root, 'js/casino/shell.js'), 'utf8');
  const m = shell.match(/export const PICKY_SVG = `([\s\S]*?)`;/);
  assert.equal(PICKY_SVG, m[1]);
});

test('no sponsor logos or images in the theme art (drawn shapes only)', () => {
  const src = readFileSync(join(root, 'js/bowlmania/art.js'), 'utf8');
  assert.doesNotMatch(src, /<image|href=|https?:\/\//);
});

test('kickoff times read as Central wall-clock time', () => {
  assert.equal(L.fmtKick('2026-12-29T16:30:00'), 'Tue 12/29 · 4:30 PM CT');
  assert.equal(L.fmtKick('2027-01-02T11:00:00'), 'Sat 1/2 · 11:00 AM CT');
  assert.equal(L.fmtKick('2026-12-24T00:05:00'), 'Thu 12/24 · 12:05 AM CT');
  assert.equal(L.fmtKick(null), 'Time TBA');
  assert.equal(L.dayLabel('2026-12-26T11:00:00'), 'Saturday, Dec 26');
});

test('byDay groups in order', () => {
  const g = L.byDay([{ kickoff: '2026-12-26T11:00:00' }, { kickoff: '2026-12-26T19:00:00' }, { kickoff: '2026-12-27T11:00:00' }]);
  assert.deepEqual(g.map(x => [x.key, x.games.length]), [['2026-12-26', 2], ['2026-12-27', 1]]);
});

test('card state: open, tbd, locked, live, final won/lost/no pick, void', () => {
  const base = { void: false, final: false, locked: false, pickable: true, status: null, away_pts: null };
  assert.equal(L.cardState(base).state, 'open');
  assert.equal(L.cardState({ ...base, pickable: false }).state, 'tbd');
  assert.equal(L.cardState({ ...base, locked: true, pickable: false }).state, 'locked');
  assert.equal(L.cardState({ ...base, locked: true, status: 'in', away_pts: 7 }).state, 'live');
  // The pool's lock calls a game with no schedule row "closed"; before kickoff that's still TBD.
  assert.equal(L.cardState({ ...base, locked: true, started: false, pickable: false }).state, 'tbd');
  assert.equal(L.cardState({ ...base, locked: true, started: true, pickable: false }).state, 'locked');
  const fin = { ...base, locked: true, final: true, winner: 'Tulsa' };
  assert.deepEqual(L.cardState(fin, 'Tulsa'), { state: 'final', result: 'won' });
  assert.deepEqual(L.cardState(fin, 'Kennesaw State'), { state: 'final', result: 'lost' });
  assert.deepEqual(L.cardState(fin, undefined), { state: 'final', result: 'nopick' });
  assert.equal(L.cardState({ ...fin, void: true }).state, 'void');
});

test('progress counts picks and the next game that still needs one', () => {
  const games = [{ game_id: 1, pickable: false }, { game_id: 2, pickable: true }, { game_id: 3, pickable: true }, { game_id: 4, void: true }];
  const p = L.progress(games, { 1: 'A', 3: 'B' });
  assert.deepEqual([p.total, p.picked, p.openCount, p.needed, p.nextNeeded.game_id], [3, 2, 2, 1, 2]);
});

test('tied ranks get the T', () => {
  assert.deepEqual([...L.tiedRanks([{ rank: 1 }, { rank: 2 }, { rank: 2 }, { rank: 4 }])], [2]);
});

test('tiebreak note: before and after the final coin flip', () => {
  assert.match(L.tiebreakNote({ final: null }), /Tiebreak 1: Picky's Casino balance/);
  const t = L.tiebreakNote({ final: { seed: 'bowlmania:2026:401874395:24-21' } });
  assert.match(t, /bowlmania:2026:401874395:24-21/);
  assert.match(t, /lowest hash wins/);
});

test('nudge: only eliminated members who have not joined, while it is open', () => {
  assert.equal(L.showNudge({ standing: 'eliminated', entered: false, open: true }), true);
  assert.equal(L.showNudge({ standing: 'eliminated', entered: true, open: true }), false);
  assert.equal(L.showNudge({ standing: 'playoff', entered: false, open: true }), false);
  assert.equal(L.showNudge({ standing: 'eliminated', entered: false, open: false }), false);
  assert.equal(L.showNudge(null), false);
  assert.equal(L.NUDGE_TEXT, "You're out of the playoffs. Get back in it: Bowl Mania");
});

test('buy-in notice is the exact wording (pay Clam), rules say ATS with the noon-day-before lock', () => {
  assert.equal(L.BUY_IN_TEXT, '$30 buy-in, pay Clam before joining, winner take all.');
  const html = readFileSync(join(root, 'bowlmania.html'), 'utf8');
  assert.match(html, /against the spread/);
  assert.match(html, /line locks at noon CT the day before the game/);
  assert.match(html, /graded against the locked line/);
  assert.doesNotMatch(html, /straight up|no spreads/);
});

test('no payment tracking on the page: no paid toggle, no set_paid call, nobody but Clam named', () => {
  const js = readFileSync(join(root, 'js/bowlmania/page.js'), 'utf8');
  assert.doesNotMatch(js, /bowlmania_set_paid|bm-paid|setPaid/);
  assert.match(js, /I've paid Clam the \$30 buy-in/);
  assert.doesNotMatch(js, /Charlie/);
});

test('line text: favourite and number, the main site\'s pool-line style', () => {
  const g = { away: 'Boise State', home: 'Texas', line: -20.5 };
  assert.equal(L.lineText(g), 'Texas -20.5');
  assert.equal(L.lineText({ away: 'Alabama', home: 'Oklahoma', line: 1.5 }), 'Alabama -1.5');
  assert.equal(L.lineText({ away: 'A', home: 'B', line: null }), null);
  assert.equal(L.lineText({ away: null, home: 'B', line: -3.5 }), null);
  assert.equal(L.sideSpread(g, 'home'), '-20.5');
  assert.equal(L.sideSpread(g, 'away'), '+20.5');
  assert.equal(L.sideSpread({ line: null }, 'home'), null);
  assert.equal(L.pickWithLine(g, 'Boise State'), 'Boise State +20.5');
  assert.equal(L.pickWithLine(g, 'Texas'), 'Texas -20.5');
  assert.equal(L.pickWithLine({ ...g, line: null }, 'Texas'), 'Texas');
});

test('line status: locked vs not final yet (with the noon-day-before time) vs none', () => {
  assert.equal(L.fmtLockAt('2026-12-18T12:00:00'), 'Fri 12/18 noon CT');
  assert.deepEqual(L.lineStatus({ line: -3.5, line_locked: true }), { state: 'locked', label: 'Line locked' });
  assert.deepEqual(L.lineStatus({ line: -3.5, line_locked: false, line_lock_at: '2026-12-18T12:00:00' }),
    { state: 'open', label: 'Not final · locks Fri 12/18 noon CT' });
  assert.deepEqual(L.lineStatus({ line: null, line_locked: false }), { state: 'none', label: 'No line yet' });
});

test('server errors become short lines', () => {
  assert.equal(L.errorText({ message: 'bowlmania: this game is locked' }), 'This game is locked.');
  assert.equal(L.errorText({ message: 'permission denied for function bowlmania_join' }), 'Sign in first.');
  assert.equal(L.errorText('boom'), 'Something went wrong. Try again.');
});

test('finals play their gag once per browser', () => {
  const games = [{ game_id: 1, final: true }, { game_id: 2, final: true }, { game_id: 3, final: false }];
  assert.deepEqual(L.unseenFinals(games, new Set(['1'])).map(g => g.game_id), [2]);
});

test('the page respects reduced motion', () => {
  const css = readFileSync(join(root, 'css/bowlmania.css'), 'utf8');
  assert.match(css, /@media \(prefers-reduced-motion: reduce\)[\s\S]*animation: none !important/);
  const js = readFileSync(join(root, 'js/bowlmania/page.js'), 'utf8');
  assert.match(js, /if \(!cardEl \|\| reduced\(\)\) return;/);
});
