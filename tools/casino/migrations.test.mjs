// Static checks on the casino migrations for things the throwaway Postgres in
// run.sh can't see, because only Supabase's API sessions enforce them.
//   node --test tools/casino/migrations.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';

const dir = new URL('../../supabase/migrations/', import.meta.url);
const files = readdirSync(dir).filter(f => /_casino_|_picky_loser_casino/.test(f)).sort();
const STMT = /\b(update\s+(?:public\.)?[a-z_]+(?:\s+(?!set\b)[a-z_]+)?\s+set\b|delete\s+from\s+(?:public\.)?[a-z_]+\b)(.*?);/gis;
const strip = s => s.replace(/--[^\n]*/g, '');

/** Statements that would trip safeupdate ("UPDATE requires a WHERE clause"). */
export function whereless(sql) {
  const s = strip(sql);
  return [...s.matchAll(STMT)].filter(m => !/\bwhere\b/i.test(m[0])).map(m => m[0].replace(/\s+/g, ' ').slice(0, 120));
}

test('the checker catches a WHERE-less update and ignores triggers, policies and upserts', () => {
  assert.equal(whereless('update public.casino_jackpots set amount = amount + 1, updated_at = now();').length, 1);
  assert.equal(whereless('delete from public.casino_results;').length, 1);
  assert.equal(whereless('update public.casino_jackpots set amount = 1 where tier = $1;').length, 0);
  assert.equal(whereless('create trigger t after update of balance on public.casino_wallets for each row execute function f();').length, 0);
  assert.equal(whereless('insert into x values (1) on conflict (id) do update set y = excluded.y;').length, 0);
  assert.equal(whereless('select * from t for update;').length, 0);
  assert.equal(whereless("-- update public.t set a = 1;\nselect 1;").length, 0);
});

test('every UPDATE / DELETE in a casino migration has a WHERE (Supabase safeupdate)', () => {
  assert.ok(files.length > 20, `found ${files.length} casino migrations`);
  const bad = files.flatMap(f => whereless(readFileSync(new URL(f, dir), 'utf8')).map(x => `${f}: ${x}`));
  assert.deepEqual(bad, []);
});

test('new casino migrations are additive: no DROP TABLE, TRUNCATE or DROP COLUMN', () => {
  const mine = files.filter(f => f >= '20261212160000');
  assert.ok(mine.length >= 7);
  for (const f of mine) {
    const s = strip(readFileSync(new URL(f, dir), 'utf8'));
    assert.ok(!/\bdrop\s+table\b|\btruncate\b|\bdrop\s+column\b/i.test(s), `${f} is destructive`);
  }
});
