// tools/casino/e2e/vegas-smoke.mjs: Picky's Casino Las Vegas round trip over the API.
//
//   node tools/casino/e2e/vegas-smoke.mjs local|prod [--team-base 9500]
//
// One fixture user: 120,000 (service key) -> invited -> accept (+50,000, Vegas room,
// Players Club) -> 40,000 -> thrown out -> throw-out seen -> back to the regular
// casino -> 100,001 -> Las Vegas again, and no second 50,000 (once every 24 hours); a day later,
// one more. No heist here (prod's roll is real). The user is removed afterwards.
import { config, makeUser, cleanup, session, rpcAs, log } from './lib.mjs';

const argv = process.argv.slice(2);
const target = argv[0] || 'local';
const arg = (k, d) => (argv.includes(k) ? argv[argv.indexOf(k) + 1] : d);
const cfg = config(target, arg('--base'));
cfg.teamBase = Number(arg('--team-base', target === 'prod' ? 9500 : 3600));
const must = (ok, msg) => { if (!ok) throw new Error(msg); };
const setBalance = async (uid, n) => {
  const r = await fetch(`${cfg.api}/rest/v1/casino_wallets?user_id=eq.${uid}`, {
    method: 'PATCH', body: JSON.stringify({ balance: n }),
    headers: { apikey: cfg.service, Authorization: `Bearer ${cfg.service}`, 'Content-Type': 'application/json', Prefer: 'return=minimal' },
  });
  must(r.ok, `set balance: ${r.status} ${await r.text()}`);
};

let ok = false;
try {
  const A = await makeUser(cfg, 1);
  const S = await session(cfg, A);
  must((await rpcAs(cfg, S, 'casino_enter')).balance === 10000, 'welcome 10,000');
  await setBalance(A.id, 120000);
  let v = (await rpcAs(cfg, S, 'casino_status')).diamond.vip;
  must(v.status === 'invited' && v.gift === 50000 && v.vegas_pct === 2, 'invited: ' + JSON.stringify(v).slice(0, 160));
  const acc = await rpcAs(cfg, S, 'casino_vip_accept');
  must(acc.balance === 170000 && acc.diamond.room === 'vegas' && acc.diamond.room_pct === 2 && acc.diamond.vip.club, 'accept: ' + JSON.stringify(acc).slice(0, 200));
  let again = ''; try { await rpcAs(cfg, S, 'casino_vip_accept'); } catch (e) { again = String(e); }
  must(/no invitation/.test(again), 'second accept refused: ' + again);
  const badges = await rpcAs(cfg, S, 'casino_badges');
  must(badges.some(b => b.team_id === A.team_id && b.vegas && b.club), 'Vegas VIP + Players Club badges');
  await setBalance(A.id, 40000);
  v = (await rpcAs(cfg, S, 'casino_status')).diamond;
  must(v.room === 'main' && v.vip.status === 'out' && v.vip.kick.unseen && v.vip.kick.can_rob, 'thrown out: ' + JSON.stringify(v.vip.kick));
  let shut = ''; try { await rpcAs(cfg, S, 'casino_room', { p_room: 'vegas' }); } catch (e) { shut = String(e); }
  must(/invitation only/.test(shut), 'Vegas door shut: ' + shut);
  v = (await rpcAs(cfg, S, 'casino_vip_seen', { p_kick: 1 })).diamond.vip;
  must(!v.kick.unseen && v.kick.curb, 'throw-out seen, curb next');
  v = (await rpcAs(cfg, S, 'casino_vip_back')).diamond.vip;
  must(!v.kick.curb, 'back to the regular casino');
  await setBalance(A.id, 100001);
  v = (await rpcAs(cfg, S, 'casino_status')).diamond.vip;
  must(v.status === 'invited' && v.paid === true, 'invited again, no gift promised: ' + JSON.stringify(v).slice(0, 160));
  const two = await rpcAs(cfg, S, 'casino_vip_accept');
  must(two.balance === 100001 && two.diamond.room === 'vegas' && two.diamond.vip.trips === 2, 'second trip, no gift: ' + JSON.stringify(two).slice(0, 200));
  const lastGift = async hours => { const r = await fetch(`${cfg.api}/rest/v1/casino_vip?user_id=eq.${A.id}`, { method: 'PATCH', body: JSON.stringify({ gift_at: new Date(Date.now() - hours * 36e5).toISOString() }),
    headers: { apikey: cfg.service, Authorization: `Bearer ${cfg.service}`, 'Content-Type': 'application/json', Prefer: 'return=minimal' } }); must(r.ok, `gift_at: ${r.status} ${await r.text()}`); };
  const again24 = async () => { await setBalance(A.id, 99999); await setBalance(A.id, 100001); const p = (await rpcAs(cfg, S, 'casino_status')).diamond.vip.paid; return `${p} ${(await rpcAs(cfg, S, 'casino_vip_accept')).balance}`; };
  await lastGift(23.9);
  for (let i = 0; i < 3; i++) { const got = await again24(); must(got === 'true 100001', 'under 24 hours: ' + got); }
  await lastGift(24);
  let got = await again24(); must(got === 'false 150001', 'a day on: ' + got);
  got = await again24(); must(got === 'true 100001', 'and only one: ' + got);
  let rig = ''; try { await rpcAs(cfg, S, 'casino_rob_resolve', { p_uid: A.id, p_roll: 0 }); } catch (e) { rig = String(e); }
  must(/permission denied|not find|42501|PGRST202/i.test(rig), 'no rigged roll from a session: ' + rig);
  ok = true;
  log('PASS vegas smoke', target);
} catch (e) {
  log('FAIL vegas smoke', target, String(e?.message || e));
} finally {
  log('cleanup:', await cleanup(cfg));
}
process.exit(ok ? 0 : 1);
