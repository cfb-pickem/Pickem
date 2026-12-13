// node --test tools/casino/standing.test.mjs
// The casino is open to the whole league (bb1da8e): a playoff team must never hear
// an eliminated-only line ("Still not a playoff team though"), and an unknown
// status gets only the lines that are safe for everybody.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { standingFrom, linesFor, quip } from '../../js/casino/standing.js';
import { QUIPS as BJ } from '../../js/casino/blackjack.js';
import { QUIPS as SLOTS } from '../../js/casino/slots.js';
import { QUIPS as VP } from '../../js/casino/poker.js';
import { QUIPS as HOLDEM } from '../../js/casino/holdem.js';
import { START_BET, END_WIN, END_LOSE } from '../../js/casino/racing.js';
import { SEVEN_OUT } from '../../js/casino/craps.js';
import { IDLE_LINES, WELCOME_OK, RELOAD_TAIL } from '../../js/casino/shell.js';

const POOLS = {
  ...Object.fromEntries(Object.entries(BJ).map(([k, v]) => [`blackjack.${k}`, v])),
  ...Object.fromEntries(Object.entries(SLOTS).map(([k, v]) => [`slots.${k}`, v])),
  ...Object.fromEntries(Object.entries(VP).map(([k, v]) => [`poker.${k}`, v])),
  ...Object.fromEntries(Object.entries(HOLDEM).map(([k, v]) => [`holdem.${k}`, v])),
  'racing.start': START_BET, 'racing.win': END_WIN, 'racing.lose': END_LOSE, 'craps.sevenOut': SEVEN_OUT,
  'shell.idle': IDLE_LINES, 'shell.welcome': WELCOME_OK, 'shell.reload': RELOAD_TAIL,
};
const GATED = Object.entries(POOLS).filter(([, p]) => !Array.isArray(p));
// Anything that says you're out of it this season.
const OUT_TALK = /missed the playoffs|not a playoff team|out of the playoffs|eliminated|playoff (hopes|odds)|closest you will get to a playoff|playoff team is laughing|your (week \d+ )?picks|pick sheet|picked|all season|your season|this fall|next season|standings-wise|in the pool|national title|trophy|bracket/i;

const PLAYOFF = { status: 'playoff', rival: 'Ackbar' };
const PLAYOFF_NO_RIVAL = { status: 'playoff', rival: null };
const OUT = { status: 'eliminated', rival: null };
const UNKNOWN = { status: null, rival: null };

test('standing from seeds: playoff, eliminated, unknown', () => {
  const seeds = [{ team_id: 3, seed: 1, team_name: 'A' }, { team_id: 7, seed: 2, team_name: 'B' },
    { team_id: 9, seed: 3, team_name: 'C' }, { team_id: 4, seed: 4, team_name: 'D' }];
  assert.deepEqual(standingFrom([9], seeds), { status: 'playoff', rival: 'B' });
  assert.deepEqual(standingFrom([3], seeds), { status: 'playoff', rival: 'B' });
  assert.deepEqual(standingFrom([12], seeds), { status: 'eliminated', rival: null });
  assert.deepEqual(standingFrom([12], []), { status: null, rival: null });
  assert.deepEqual(standingFrom([], seeds), { status: null, rival: null });
});

test('a playoff team never gets an eliminated-only line', () => {
  for (const st of [PLAYOFF, PLAYOFF_NO_RIVAL]) {
    for (const [name, pool] of Object.entries(POOLS)) {
      const lines = linesFor(pool, st);
      assert.ok(lines.length, `${name}: no lines for a playoff team`);
      for (const l of lines) {
        assert.ok(!(pool.out || []).includes(l), `${name}: eliminated-only line for a playoff team: ${l}`);
        assert.ok(!OUT_TALK.test(l), `${name}: line assumes the player is out: ${l}`);
      }
    }
  }
  // and through the random picker, many times
  for (let i = 0; i < 2000; i++) {
    const l = quip(BJ.big, PLAYOFF);
    assert.notEqual(l, 'Big win. Still not a playoff team though.');
    assert.ok(!l.includes('{rival}'));
  }
});

test('playoff teams get their own lines; the rival is named or the line is skipped', () => {
  for (const [name, pool] of GATED) {
    assert.ok((pool.in || []).length, `${name}: no playoff lines`);
    assert.ok((pool.any || []).length, `${name}: no neutral lines`);
    for (const l of linesFor(pool, PLAYOFF_NO_RIVAL)) assert.ok(!l.includes('{rival}'), `${name}: ${l}`);
  }
  const seen = new Set(Array.from({ length: 500 }, () => quip(BJ.big, PLAYOFF)));
  assert.ok(seen.has('Big win. Too bad Ackbar does not take Picky Bucks.'));
});

test('unknown status gets only neutral lines; eliminated keeps the roasts', () => {
  for (const [name, pool] of GATED) {
    for (const l of linesFor(pool, UNKNOWN)) {
      assert.ok(pool.any.includes(l), `${name}: non-neutral line with unknown status: ${l}`);
      assert.ok(!OUT_TALK.test(l), `${name}: neutral line assumes the player is out: ${l}`);
      assert.ok(!/\bplayoffs\b(?! or not)/i.test(l) || /Playoff team or not/.test(l), `${name}: neutral line assumes playoffs: ${l}`);
    }
    for (const l of linesFor(pool, OUT)) assert.ok(!pool.in.includes(l), `${name}: playoff line for an eliminated player`);
    for (const l of pool.out) assert.ok(linesFor(pool, OUT).includes(l));
  }
  assert.ok(linesFor(BJ.big, OUT).includes('Big win. Still not a playoff team though.'));
});
