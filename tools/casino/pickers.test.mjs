// node --test tools/casino/pickers.test.mjs
// The room welcomes ("which game?") must land on a game: a name with no panel opens the lobby.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = p => readFileSync(new URL('../../' + p, import.meta.url), 'utf8');
const html = read('casino.html');

for (const f of ['js/casino/vegas.js', 'js/casino/tenm.js']) {
  test(`${f}: every game button opens that game`, () => {
    const list = read(f).match(/\[\['blackjack', 'Blackjack'\].*?\]\]/)[0];
    const keys = [...list.matchAll(/\['([^']+)',/g)].map(m => m[1]);
    assert.ok(keys.length >= 4);
    for (const k of keys) {
      const [tab, sub] = k.split('/');
      assert.ok(html.includes(`data-panel="${tab}"`), `${k}: no ${tab} panel`);
      if (sub) assert.ok(html.includes(`data-sub-panel="${sub}"`), `${k}: no ${sub} game`);
    }
  });
}
