// tools/casino/e2e/sit-race.mjs: N players call casino_sit at the same instant;
// all must land at one table (max 6), the 7th at a second one.
//   node tools/casino/e2e/sit-race.mjs local|prod [game]
import { config, makeUser, session, rpcAs, cleanup, log } from './lib.mjs';
const cfg = config(process.argv[2] || 'local');
const game = process.argv[3] || 'blackjack';
let ok = true;
try {
  const users = [];
  for (let i = 0; i < 7; i++) users.push(await makeUser(cfg, 60 + i));
  const sess = await Promise.all(users.map(u => session(cfg, u)));
  await Promise.all(sess.map(s => rpcAs(cfg, s, 'casino_enter')));
  for (let round = 0; round < 3; round++) {
    const res = await Promise.all(sess.slice(0, 6).map(s => rpcAs(cfg, s, 'casino_sit', { p_game: game })));
    const tables = new Set(res.map(r => r.table_id));
    const seats = res.map(r => r.seat).sort().join(',');
    log(`round ${round}: tables ${[...tables]} seats ${seats}`);
    if (tables.size !== 1 || seats !== '1,2,3,4,5,6') ok = false;
    const seventh = await rpcAs(cfg, sess[6], 'casino_sit', { p_game: game });
    if (tables.has(seventh.table_id)) ok = false;
    log(`  seventh -> table ${seventh.table_id}`);
    await Promise.all(sess.map(s => rpcAs(cfg, s, 'casino_leave', { p_game: game })));
  }
} catch (e) { ok = false; console.error(e); }
finally { log('cleanup:', await cleanup(cfg)); }
console.log(ok ? 'PASS sit race' : 'FAIL sit race');
process.exit(ok ? 0 : 1);
