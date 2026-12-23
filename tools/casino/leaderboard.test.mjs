// Leaderboard rows: only the CURRENT Lord wears a tag; no fallen-king / old-lord tags (Charlie 2026-12-12).
import test from 'node:test';
import assert from 'node:assert/strict';
import { rowHtml } from '../../js/casino/leaderboard.js';
import { coronationHtml } from '../../js/casino/coronation.js';

const base = { team_id: 1, name: 'X', balance: 10000, progress: 0.01 };

test('the commissioner gets no fallen-king or old-lord tag', () => {
  const h = rowHtml({ ...base, name: 'Chuck P', commissioner: true });
  assert.doesNotMatch(h, /fallen|old lord|leaderboard-lord-mark/i);
});

test('the commissioner is on the way to the crown like anybody, and wears it as the Lord (Charlie 2026-12-23)', () => {
  const h = rowHtml({ ...base, name: 'Chuck P', commissioner: true, progress: 42.8 });
  assert.match(h, /42\.8% to the crown/);
  assert.match(h, /width:42\.8%/);
  assert.doesNotMatch(h, /Can't be crowned/);
  const l = rowHtml({ ...base, name: 'Chuck P', commissioner: true, is_lord: true });
  assert.match(l, /leaderboard-lord-mark/);
  assert.match(l, /Crowned/);
});

test('the coronation: Chuck P is the returned king, anybody else dethrones him', () => {
  for (const is_me of [true, false]) {
    const c = coronationHtml({ name: 'Chuck P', balance: 1000500, is_me });
    assert.doesNotMatch(c, /fallen|new Lord/i);
    assert.match(c, is_me ? /You are the Lord again/ : /The king is back/);
    assert.match(coronationHtml({ name: 'Brian', balance: 1000500, is_me }), is_me ? /Chuck P has fallen/ : /Chuck P is a fallen king/);
  }
});

test('the current Lord wears the crown', () => {
  assert.match(rowHtml({ ...base, is_lord: true }), /leaderboard-lord-mark/);
});

test('a player who used to be Lord shows nothing extra', () => {
  assert.doesNotMatch(rowHtml({ ...base, was_lord: true }), /clb-tag/);
});
