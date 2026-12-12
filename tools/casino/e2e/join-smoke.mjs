// tools/casino/e2e/join-smoke.mjs: RPC round trip of the join flow on any target.
//   node tools/casino/e2e/join-smoke.mjs prod|local
// Two fresh test players: A sits at a solo blackjack table, B sees A in
// "Playing now", asks, A lets B in, both end up at one shared table. A third
// player can't answer A's requests. Every test user and table is removed.
import { config, makeUser, cleanup, session, rpcAs, log } from './lib.mjs';

const target = process.argv[2] || 'local';
const cfg = config(target);
cfg.teamBase = target === 'local' ? 3400 : 9400;
let fails = 0;
const ok = (c, what) => { log(c ? 'PASS' : 'FAIL', what); if (!c) fails++; };
try {
  const A = await makeUser(cfg, 1), B = await makeUser(cfg, 2), C = await makeUser(cfg, 3);
  const sa = await session(cfg, A), sb = await session(cfg, B), sc = await session(cfg, C);
  for (const s of [sa, sb, sc]) await rpcAs(cfg, s, 'casino_enter');
  await rpcAs(cfg, sa, 'casino_sit', { p_game: 'blackjack', p_solo: true });
  await rpcAs(cfg, sa, 'casino_here', { p_game: 'blackjack' });
  const v = await rpcAs(cfg, sb, 'casino_here', { p_game: 'lobby' });
  const row = v.playing.find(p => p.name === A.name);
  ok(row && row.joinable && row.game === 'blackjack', 'B sees A playing blackjack, joinable');
  await rpcAs(cfg, sb, 'casino_join_request', { p_presence: row.id });
  const inc = (await rpcAs(cfg, sa, 'casino_here', { p_game: 'blackjack' })).incoming;
  ok(inc.length === 1 && inc[0].name === B.name, 'A has the request');
  let e = ''; try { await rpcAs(cfg, sc, 'casino_join_answer', { p_id: inc[0].id, p_accept: true }); } catch (x) { e = String(x); }
  ok(/no such request/.test(e), 'a stranger cannot answer');
  const ans = await rpcAs(cfg, sa, 'casino_join_answer', { p_id: inc[0].id, p_accept: true });
  ok(ans.answered.status === 'seated', 'A lets B in: seated');
  const ta = await rpcAs(cfg, sa, 'casino_bj_state'), tb = await rpcAs(cfg, sb, 'casino_bj_state');
  ok(ta.table_id === tb.table_id && ta.solo === false, `one shared table (${ta.table_id})`);
  await rpcAs(cfg, sa, 'casino_leave', { p_game: 'blackjack' });
  await rpcAs(cfg, sb, 'casino_leave', { p_game: 'blackjack' });
} finally {
  log('cleanup:', await cleanup(cfg));
}
console.log(fails ? `${fails} FAILED` : 'PASS join-smoke');
process.exit(fails ? 1 : 0);
