// js/casinoHome.js: casino calls go to the casino's database, follow a move both ways, and never bet twice.
//   node --test tools/casinoHome.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { casinoHome, CASINO } from '../js/casinoHome.js';

const DENIED = { code: '42501', hint: null, message: 'permission denied for function casino_status' };
/** Two fake databases; `at` says where the casino is ('football', 'casino' or null = being moved). */
function world(at) {
  const w = { at, calls: [], made: 0, passes: 0, login: 'football-login' };
  const db = name => ({ supabaseUrl: 'https://vopdioszofwdkwnujtiq.supabase.co', auth: { getSession: async () => ({ data: { session: w.login && { access_token: w.login } } }) }, chans: [],
    rpc(fn, args) {
      const q = { signal: null, abortSignal(s) { q.signal = s; return q; },
        then(ok, no) { w.calls.push([name, fn, args, q.signal]);
          if (fn === 'login_pass') return Promise.resolve(w.nopass ? { data: null, error: null } : { data: `pass-${++w.passes}`, error: null }).then(ok, no);
          return Promise.resolve(fn.startsWith('casino_') && w.at !== name ? { data: null, error: DENIED } : { data: `${name}:${fn}`, error: null }).then(ok, no); } };
      return q; },
    channel(n) { const c = { n, on: name }; this.chans.push(c); return c; }, getChannels() { return this.chans; }, removeChannel(c) { w.removed = [name, c]; } });
  w.fb = db('football'); w.home = casinoHome(w.fb, (url, key, o) => { w.made++; w.opts = o; assert.equal(url, CASINO.url); return db('casino'); }, 'football');
  return w;
}

test('football calls never leave football, and the second client is only made when needed', async () => {
  const w = world('football');
  assert.equal((await w.fb.rpc('submission_status')).data, 'football:submission_status');
  assert.equal((await w.fb.rpc('casino_status')).data, 'football:casino_status');
  assert.equal(w.made, 0);
});
test('a moved casino: the refused call goes to the other database once, and the page stays there', async () => {
  const w = world('casino');
  assert.equal((await w.fb.rpc('casino_bj_bet', { p_bet: 5 })).data, 'casino:casino_bj_bet');
  await w.fb.rpc('casino_bj_act');
  assert.deepEqual(w.calls.map(c => c[0]), ['football', 'casino', 'casino']);
  assert.equal(w.home.home(), 'casino');
  assert.equal(w.fb.channel('casino-floor').on, 'casino'); assert.equal(w.fb.channel('all-games').on, 'football');
});
test('the login is swapped for a pass: one per login, a new one when it is renewed, none when signed out', async () => {
  const w = world('casino'); await w.fb.rpc('casino_status'); const t = () => w.opts.accessToken();
  assert.deepEqual(await Promise.all([t(), t()]), ['pass-1', 'pass-1']); assert.equal(await t(), 'pass-1');
  w.login = 'renewed-login'; assert.equal(await t(), 'pass-2');
  w.login = 'third'; w.nopass = true; await assert.rejects(t(), /moving the tables/);
  w.nopass = false; assert.equal(await t(), 'pass-3');
  w.login = null; assert.equal(await t(), null);
});
test('and back again', async () => {
  const w = world('casino'); await w.fb.rpc('casino_status'); w.at = 'football';
  assert.equal((await w.fb.rpc('casino_status')).data, 'football:casino_status'); assert.equal(w.home.home(), 'football');
});
test('mid-move: a plain line, no loop', async () => {
  const w = world(null), r = await w.fb.rpc('casino_bj_bet', { p_bet: 5 });
  assert.match(r.error.message, /moving the tables/); assert.equal(w.calls.length, 2);
});
test('like supabase-js: lazy, sent once however often it is awaited, abortSignal passes through', async () => {
  const w = world('casino'), s = new AbortController().signal, q = w.fb.rpc('casino_chat_send', {}).abortSignal(s);
  assert.equal(w.calls.length, 0); await q; await q;
  assert.deepEqual(w.calls.map(c => c[3]), [s, s]);
});
test('a refusal that is not about the move stays where it is', async () => {
  const w = world('football'); w.fb.rpc = undefined;
  const fb = { ...world('football').fb }; let n = 0;
  fb.rpc = () => { n++; return Promise.resolve({ data: null, error: { code: 'P0001', message: 'casino: not enough' } }); };
  casinoHome(fb, () => assert.fail('no'), 'football');
  assert.equal((await fb.rpc('casino_bj_bet')).error.message, 'casino: not enough'); assert.equal(n, 1);
});
test('a private test copy of the site never reaches for the real casino', async () => {
  const rpc = () => 'its own', fb = { ...world('football').fb, supabaseUrl: 'http://127.0.0.1:8871', rpc };
  casinoHome(fb, () => assert.fail('no'), 'casino');
  assert.equal(fb.rpc, rpc);
});
test('every page may talk to the casino database (CSP)', () => {
  const host = CASINO.url.slice(8), root = new URL('../', import.meta.url);
  for (const f of readdirSync(root).filter(x => x.endsWith('.html'))) {
    const s = readFileSync(new URL(f, root), 'utf8'), csp = s.match(/connect-src[^;"]*/)?.[0];
    if (csp?.includes('vopdioszofwdkwnujtiq')) assert.ok(csp.includes(`https://${host}`) && csp.includes(`wss://${host}`), f);
  }
});
