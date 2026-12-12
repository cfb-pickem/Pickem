// Leaderboard rows: only the CURRENT Lord wears a tag; no fallen-king / old-lord tags (Charlie 2026-12-12).
import test from 'node:test';
import assert from 'node:assert/strict';
import { rowHtml } from '../../js/casino/leaderboard.js';

const base = { team_id: 1, name: 'X', balance: 10000, progress: 0.01 };

test('the commissioner gets no fallen-king or old-lord tag', () => {
  const h = rowHtml({ ...base, name: 'Chuck P', commissioner: true });
  assert.doesNotMatch(h, /fallen|old lord|leaderboard-lord-mark/i);
});

test('the current Lord wears the crown', () => {
  assert.match(rowHtml({ ...base, is_lord: true }), /leaderboard-lord-mark/);
});

test('a player who used to be Lord shows nothing extra', () => {
  assert.doesNotMatch(rowHtml({ ...base, was_lord: true }), /clb-tag/);
});
