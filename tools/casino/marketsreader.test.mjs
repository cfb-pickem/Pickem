// tools/casino/marketsreader.test.mjs: the big board's reader (markets/run.mjs) against a pretend database and market.
// How often it calls the database, that a look and a bet are still answered at once, and that it survives a dead market.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { spawn } from 'node:child_process';

const wait = ms => new Promise(r => setTimeout(r, ms));
async function rig(answer, clob = () => true) {
  const pushes = [], t0 = Date.now();
  const srv = http.createServer((q, r) => {
    let b = ''; q.on('data', d => { b += d; }); q.on('end', () => {
      const say = (x, c = 200) => { r.writeHead(c, { 'content-type': 'application/json' }); r.end(JSON.stringify(x)); };
      if (q.url.startsWith('/rest/')) { const p = JSON.parse(b).p; pushes.push({ p, at: Date.now() - t0 }); return say({ on: false, watching: false, near: false, asks: [], hot: [], held: [], ...answer(p, pushes.length) }); }
      if (q.url.startsWith('/books')) return clob() ? say(JSON.parse(b).map(x => ({ asset_id: x.token_id, timestamp: String(Date.now()), bids: [{ price: '0.40', size: '900' }], asks: [{ price: '0.42', size: '900' }] }))) : say({}, 500);
      say({ markets: [] });
    });
  });
  await new Promise(r => srv.listen(0, '127.0.0.1', r));
  const u = `http://127.0.0.1:${srv.address().port}`;
  const kid = spawn(process.execPath, [new URL('./markets/run.mjs', import.meta.url).pathname], { env: { ...process.env, MARKETS_URL: u, MARKETS_KEY: 'k', MARKETS_GAMMA: u, MARKETS_CLOB: u }, stdio: 'ignore' });
  return { pushes, hellos: () => pushes.filter(x => !Object.keys(x.p).length), prices: () => pushes.filter(x => x.p.prices?.length), stop() { kid.kill(); srv.close(); srv.closeAllConnections(); } };
}
const Q = { id: '7', token: 'tok7' };

// one call at the start and then the shared marks, so one more or less depending on the second it started
test('nobody around, somebody on the Sports tab, somebody on the board: 30, 10 and 5 seconds', { concurrency: true }, async t => {
  await Promise.all([[{}, 1, 2], [{ near: true }, 2, 3], [{ watching: true }, 3, 4]].map(async ([w, lo, hi]) => {
    const r = await rig(() => w); await wait(13500); r.stop();
    const n = r.hellos().length;
    assert.ok(n >= lo && n <= hi, `${JSON.stringify(w)}: ${n} calls in 13 s`);
  }));
});

test('a question somebody opens is priced at once and every 5 seconds, one call a round', async () => {
  const r = await rig((p, n) => ({ watching: true, hot: n >= 2 ? [Q] : [] })); await wait(13500); r.stop();
  const first = r.prices()[0], seen = r.pushes[1];
  assert.ok(first && first.at - seen.at < 1000, `first price ${first?.at - seen?.at} ms after the look`);
  assert.ok(r.prices().length >= 3, `${r.prices().length} price reads`);
  assert.ok(r.hellos().length <= 2, 'no hello on top of the prices');
});

test('a bet: the book is read again after the wait and sent straight back', async () => {
  const r = await rig((p, n) => ({ watching: true, asks: n === 1 ? [{ ...Q, wait: 2000 }] : [] })); await wait(4000); r.stop();
  const d = r.prices()[0];
  assert.ok(d && d.p.prices[0].id === '7' && d.p.prices[0].age < 1000, 'a fresh read');
  assert.ok(d.at - r.pushes[0].at >= 2000 && d.at - r.pushes[0].at < 3000, `after ${d.at - r.pushes[0].at} ms`);
});

test('the market is down: the reader keeps saying hello and hears about bets', async () => {
  const r = await rig((p, n) => ({ watching: true, hot: [Q], asks: n === 1 ? [{ ...Q, wait: 100 }] : [] }), () => false); await wait(9000); r.stop();
  assert.ok(r.pushes.length >= 3, `${r.pushes.length} calls`);
  assert.equal(r.prices().length, 0);
});
