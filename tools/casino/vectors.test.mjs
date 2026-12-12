// The SQL and the JS can't drift: every *_vectors.test.sql carries vectors the
// JS wrote; this re-scores each one with today's JS and fails if a file is stale.
// The machine and video poker configs inside the migrations must equal the JS.
//   node --test tools/casino/vectors.test.mjs
// Fix a failure by running: node tools/casino/gen-machines.mjs && node tools/casino/vectors/write-sql.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { GAMES as VECTOR_GAMES, extract } from './vectors/write-sql.mjs';
import { SQL_FILE, VP_FILE, configJson, vpJson, embedded, vpEmbedded } from './gen-machines.mjs';

const sqlDir = fileURLToPath(new URL('./sql/', import.meta.url));

test('slot machine configs in the migration = js/casino/machines.js', () => {
  assert.deepEqual(embedded(readFileSync(SQL_FILE, 'utf8')), JSON.parse(configJson()));
});

test('video poker paytables in the migration = js/casino/vpVariants.js', () => {
  assert.deepEqual(vpEmbedded(readFileSync(VP_FILE, 'utf8')), JSON.parse(vpJson()));
});

for (const g of VECTOR_GAMES) {
  test(`${g} vectors: JS still scores every embedded case the same`, async () => {
    const mod = await import(`./vectors/${g}.mjs`);
    const v = extract(readFileSync(sqlDir + `${g}_vectors.test.sql`, 'utf8'));
    assert.ok(Array.isArray(v) && v.length > 0, 'vectors present');
    assert.deepEqual(v, JSON.parse(JSON.stringify(mod.build())), `${g}_vectors.test.sql is stale: rerun write-sql.mjs`);
    if (mod.rescore) {
      for (const [i, x] of v.entries()) {
        const want = x.expect;
        if (want === undefined) continue;
        assert.deepEqual(JSON.parse(JSON.stringify(mod.rescore(x))), want, `${g} #${i + 1}`);
      }
    }
  });
}
