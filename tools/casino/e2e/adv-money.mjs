// Adversarial MONEY + SECURITY run against the casino RPCs (LOCAL by default).
//   node tools/casino/e2e/adv-money.mjs     # local only, teamBase 2000 (TEAM_BASE=... to change)
// Direct REST with the anon key and user JWTs; psql (superuser) only to stage
// state on LOCAL (drain a wallet, seed a playoff team). Prints FAIL lines and
// exits 1 on any failure. Cleans up every user it made.
import { execFileSync } from 'node:child_process';
import * as L from './lib.mjs';
const HERE = new URL('.', import.meta.url).pathname;

const target = process.argv[2] || 'local';
if (target !== 'local') throw new Error('adv-money is local-only (it stages state with psql)');
const cfg = L.config('local');
cfg.teamBase = Number(process.env.TEAM_BASE || 2000);
const PG = 'postgresql://postgres:postgres@127.0.0.1:57622/postgres';
const sql = q => execFileSync('psql', [PG, '-qAtX', '-v', 'ON_ERROR_STOP=1', '-c', q], { encoding: 'utf8' }).trim();

let fails = 0;
const fail = (...a) => { fails++; console.log('FAIL', ...a); };
const ok = (c, ...a) => { if (!c) fail(...a); return c; };

async function raw(fn, body, token) {
  const r = await fetch(`${cfg.api}/rest/v1/rpc/${fn}`, {
    method: 'POST',
    headers: { apikey: cfg.anon, Authorization: `Bearer ${token || cfg.anon}`, 'Content-Type': 'application/json' },
    body: typeof body === 'string' ? body : JSON.stringify(body ?? {}),
  });
  const text = await r.text();
  let data; try { data = JSON.parse(text); } catch { data = text; }
  return { status: r.status, data };
}
async function rest(method, path, body, token, headers = {}) {
  const r = await fetch(`${cfg.api}/rest/v1/${path}`, {
    method,
    headers: { apikey: cfg.anon, Authorization: `Bearer ${token || cfg.anon}`, 'Content-Type': 'application/json', ...headers },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  return { status: r.status, text: await r.text() };
}
const call = async (u, fn, body) => {
  const r = await raw(fn, body, u.tok);
  if (r.status >= 300) throw new Error(`${fn} ${r.status} ${JSON.stringify(r.data)}`);
  return r.data;
};
const bal = u => Number(sql(`select balance from casino_wallets where user_id = '${u.id}'`));
const riding = u => Number(sql(`select casino_riding('${u.id}')`));
const setBal = (u, n) => { const b = bal(u); if (b !== n) sql(`select casino_apply('${u.id}', 'test', ${n - b}, '{"adv":"money"}')`); };
// fast-forward u's race table clocks (LOCAL staging) until u's race money is back
async function raceFinish(u) {
  for (let i = 0; i < 6; i++) {
    const tid = sql(`select table_id from casino_seats where user_id = '${u.id}' and game = 'race' and left_at is null`);
    if (!tid) return;
    if (Number(sql(`select coalesce(sum(riding), 0) from casino_seats where user_id = '${u.id}' and game = 'race'`)) === 0) return;
    sql(`update casino_tables set phase_at = now() - interval '1 second' where id = ${tid} and phase_at <> 'infinity'`);
    await raw('casino_race_state', {}, u.tok);
  }
}
async function raceBetting(u) {
  for (let i = 0; i < 6; i++) {
    const st = await call(u, 'casino_race_state');
    if (st.phase === 'betting') return;
    sql(`update casino_tables set phase_at = now() - interval '1 second' where id = ${st.table_id} and phase_at <> 'infinity'`);
  }
}
const invariants = () => execFileSync('psql', [PG, '-AtX', '-f', HERE + 'adv-money-invariants.sql'], { encoding: 'utf8' }).trim();

const PUBLIC = {
  casino_status: {}, casino_enter: {}, casino_broke: { p_phrase: L.PHRASE }, casino_feed: {},
  casino_sit: { p_game: 'blackjack', p_solo: true }, casino_leave: { p_game: 'blackjack' },
  casino_bj_state: {}, casino_bj_bet: { p_bet: 10 }, casino_bj_act: { p_action: 'hit' },
  casino_slots_spin: { p_bet: 10 },
  casino_vp_state: {}, casino_vp_deal: { p_bet: 10 }, casino_vp_draw: { p_holds: [] },
  casino_race_state: {}, casino_race_bet: { p_horse: 1, p_bet: 10 },
  casino_race_add_bet: { p_type: 'win', p_horses: [1], p_unit: 10 }, casino_race_cancel: { p_idx: 0 }, casino_race_ready: {},
  casino_holdem_state: {}, casino_holdem_buyin: { p_amount: 400 }, casino_holdem_act: { p_action: 'fold' },
  casino_holdem_stand: {}, casino_holdem_solo: { p_bots: 1, p_buyin: 100 },
};

// Granted on purpose since this suite was written (each reviewed 2026-12-23: the page calls it, or it is read-only /
// needs Picky's token). Anything NOT listed here still fails, so a new grant has to be looked at.
const GRANTED = new Set([
  'casino_arrest', 'casino_arrest_seen', 'casino_badges', 'casino_bet_cap', 'casino_bj_bet2', 'casino_black_at',
  'casino_prizes', 'casino_prize_seen', 'casino_tax_seen',
  'casino_escape_spin', 'casino_escape_state', 'casino_offer_roulette_spin',
  'casino_bowl_enter', 'casino_bowls', 'casino_broke_tap', 'casino_chat', 'casino_chat_picky_odds', 'casino_chat_send',
  'casino_chat_visible', 'casino_cheat_diamond', 'casino_craps_roll', 'casino_craps_state', 'casino_craps_take_down',
  'casino_daily', 'casino_daily_claim', 'casino_diamond_at', 'casino_diamond_seen', 'casino_here', 'casino_history',
  'casino_human_verify', 'casino_jackpots_view', 'casino_join_answer', 'casino_join_cancel', 'casino_join_request',
  'casino_leaderboard', 'casino_lord_admin', 'casino_lord_seen', 'casino_nye', 'casino_nye_claim',
  'casino_offer_clock', 'casino_offer_open', 'casino_offer_optout', 'casino_offer_redeem', 'casino_offers',
  'casino_phrase_norm', 'casino_promo_admin', 'casino_promo_dash', 'casino_promo_spin', 'casino_rob', 'casino_room',
  'casino_roulette_spin', 'casino_slot_machines_view', 'casino_slot_spin', 'casino_table_diamonds', 'casino_tier_of',
  'casino_tiers', 'casino_vip_accept', 'casino_vip_back', 'casino_vip_seen', 'casino_vpx_collect', 'casino_vpx_deal',
  'casino_vpx_double', 'casino_vpx_draw', 'casino_vpx_pick', 'casino_vpx_state',
]);
const ANON_OK = new Set(['casino_status',
  'casino_badges', 'casino_bet_cap', 'casino_black_at', 'casino_chat_picky_odds', 'casino_cheat_diamond',
  'casino_diamond_at', 'casino_leaderboard', 'casino_phrase_norm', 'casino_tier_of', 'casino_tiers',
]);

async function main() {
  // ---------------------------------------------------------------- grants
  const exe = sql(`select string_agg(p.oid::regprocedure::text || ':' || has_function_privilege('anon', p.oid, 'execute') || ':' ||
                   has_function_privilege('authenticated', p.oid, 'execute'), E'\\n')
                   from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and p.proname like 'casino%'`);
  const pubNames = new Set(Object.keys(PUBLIC));
  for (const line of exe.split('\n')) {
    const [sig, an, au] = line.split(':');
    const name = sig.split('(')[0];
    if (an === 'true' && !ANON_OK.has(name)) fail('anon can EXECUTE', sig);
    if (au === 'true' && !pubNames.has(name) && !GRANTED.has(name)) fail('authenticated can EXECUTE internal', sig);
    if (au !== 'true' && pubNames.has(name)) fail('public RPC not executable', sig);
  }
  const tp = sql(`select string_agg(c.relname || ':' || privilege_type || ':' || grantee, ',') from information_schema.role_table_grants g
                   join pg_class c on c.relname = g.table_name where g.table_schema = 'public' and g.table_name like 'casino%'
                   and grantee in ('anon', 'authenticated', 'PUBLIC') and not (grantee = 'authenticated' and privilege_type = 'SELECT'
                   and g.table_name in ('casino_wallets', 'casino_ledger'))`);
  ok(!tp, 'unexpected table grants', tp);
  const cp = sql(`select count(*) from information_schema.column_privileges where table_schema = 'public' and table_name like 'casino%'
                   and grantee in ('anon', 'authenticated', 'PUBLIC') and privilege_type <> 'SELECT'`);
  ok(cp === '0', 'column write grants', cp);
  const pub = sql(`select coalesce(string_agg(tablename, ','), '') from pg_publication_tables where tablename like 'casino%'`);
  ok(!pub, 'casino tables in a realtime publication', pub);
  L.log('grants checked');

  // ---------------------------------------------------------------- users
  const A = await L.makeUser(cfg, 1), B = await L.makeUser(cfg, 2), C = await L.makeUser(cfg, 3);
  const P = await L.makeUser(cfg, 4, 'playoff'), N = await L.makeUser(cfg, 5), E = await L.makeUser(cfg, 6);
  sql(`delete from teams where team_id = ${N.team_id}`);   // N: signed in, no team (local fixture only)
  for (const u of [A, B, C, P, N, E]) u.tok = (await L.session(cfg, u)).access_token;
  await call(A, 'casino_enter'); await call(B, 'casino_enter'); await call(E, 'casino_enter');

  // ---------------------------------------------------------------- anon key alone
  for (const [fn, body] of Object.entries(PUBLIC)) {
    const r = await raw(fn, body);
    if (fn === 'casino_status') ok(r.status === 200 && r.data.standing === 'signed_out' && r.data.balance === null, 'anon status', r);
    else ok(r.status >= 400, 'anon called', fn, r.status, r.data);
  }
  // internal functions as anon and as a user
  const internals = exe.split('\n').map(l => l.split(':')[0]).filter(s => !pubNames.has(s.split('(')[0]) && !GRANTED.has(s.split('(')[0]));
  for (const sig of internals) {
    const name = sig.split('(')[0];
    for (const tok of [null, A.tok]) {
      const r = await raw(name, {}, tok);
      ok(r.status >= 400, 'internal callable', name, tok ? 'user' : 'anon', r.status);
    }
  }
  // the obvious money movers with the right arguments, as a user
  for (const [fn, body] of [
    ['casino_apply', { p_uid: A.id, p_game: 'x', p_delta: 1000000, p_note: null }],
    ['casino_take_bet', { p_uid: B.id, p_game: 'x', p_bet: -1000000, p_note: null }],
    ['casino_seat_settle', { p_seat_id: 1, p_release: 0, p_payout: 1000000, p_note: null }],
    ['casino_seat_stake', { p_seat_id: 1, p_amount: 1, p_note: null }],
    ['casino_slots_resolve', { p_uid: A.id, p_bet: 1000, p_stops: [11, 3, 13] }],
    ['casino_vp_start', { p_uid: A.id, p_bet: 1, p_deck: [...Array(52).keys()] }],
    ['casino_race_resolve', { p_table: 1, p_order: [1, 2, 3, 4, 5, 6], p_seed: 1 }],
    ['casino_bj_place', { p_uid: A.id, p_bet: 1, p_shoe: [0] }],
    ['casino_holdem_start_hand', { p_table: 1, p_deck: [0] }],
  ]) {
    const r = await raw(fn, body, A.tok);
    ok(r.status >= 400, 'user called internal with args', fn, r.status, r.data);
  }
  ok(bal(A) === 10000, 'A balance moved by internal calls', bal(A));
  L.log('anon + internals checked');

  // ---------------------------------------------------------------- table writes via PostgREST
  for (const t of ['casino_wallets', 'casino_ledger', 'casino_rounds', 'casino_tables', 'casino_seats', 'casino_holdem_tables', 'casino_holdem_players']) {
    for (const tok of [null, A.tok]) {
      const w = await rest('POST', t, [{ user_id: A.id, balance: 99999999, delta: 1, game: 'x', balance_after: 1 }], tok,
        { Prefer: 'resolution=merge-duplicates' });
      ok(w.status >= 400, 'insert/upsert', t, w.status, w.text);
      const p = await rest('PATCH', `${t}?user_id=eq.${A.id}`, { balance: 99999999 }, tok);
      ok(p.status >= 400, 'patch', t, p.status, p.text);
      const d = await rest('DELETE', `${t}?user_id=eq.${B.id}`, undefined, tok);
      ok(d.status >= 400, 'delete', t, d.status, d.text);
    }
    const rd = await rest('GET', `${t}?select=*`, undefined, A.tok);
    if (['casino_wallets', 'casino_ledger'].includes(t)) {
      const rows = JSON.parse(rd.text);
      ok(rd.status === 200 && rows.every(r => r.user_id === A.id), 'read others rows', t);
    } else ok(rd.status >= 400, 'read hidden table', t, rd.status);
  }
  ok(bal(A) === 10000 && bal(B) === 10000, 'wallets changed by table writes');
  L.log('table writes checked');

  // ---------------------------------------------------------------- bad bet values
  const bads = [0, -1, -1000, 'NaN', 'Infinity', '-Infinity', 1e30, '1e30', 1.5, '1.5', 2 ** 63, '9223372036854775807',
    '9223372036854775808', '-9223372036854775808', null, [], [5], {}, 'abc', true, '10; select 1', 1000001, 10001];
  const betFns = [['casino_slots_spin', v => ({ p_bet: v })], ['casino_vp_deal', v => ({ p_bet: v })],
    ['casino_race_bet', v => ({ p_horse: 1, p_bet: v })], ['casino_bj_bet', v => ({ p_bet: v })],
    ['casino_holdem_buyin', v => ({ p_amount: v })]];
  await call(A, 'casino_sit', { p_game: 'blackjack', p_solo: true });
  await call(A, 'casino_sit', { p_game: 'race', p_solo: true });
  for (const [fn, mk] of betFns) {
    for (const v of bads) {
      const r = await raw(fn, mk(v), A.tok);
      ok(r.status >= 400, 'bad bet accepted', fn, JSON.stringify(v), r.status, JSON.stringify(r.data).slice(0, 120));
    }
    // extra / wrong args
    const r = await raw(fn, { ...mk(10), p_uid: B.id, extra: 1 }, A.tok);
    ok(r.status >= 400, 'extra args accepted', fn, r.status);
  }
  for (const v of [0, 7, -1, 'NaN', null, 1e30]) {
    const r = await raw('casino_race_bet', { p_horse: v, p_bet: 10 }, A.tok);
    ok(r.status >= 400, 'bad horse accepted', JSON.stringify(v), r.status);
  }
  for (const v of [[5], [-1], [0, 0, 0, 0, 0, 0, 0, 0], ['x'], [1e30], 'NaN', [null]]) {
    const r = await raw('casino_vp_draw', { p_holds: v }, A.tok);
    ok(r.status >= 400, 'vp_draw bad holds without a hand', JSON.stringify(v), r.status);
  }
  for (const [a, amt] of [['raise', -5], ['raise', 1e30], ['bet', 'NaN'], ['allin', null], ['steal', 1], [null, null]]) {
    const r = await raw('casino_holdem_act', { p_action: a, p_amount: amt }, A.tok);
    ok(r.status >= 400, 'holdem_act bad', a, amt, r.status);
  }
  for (const g of ['slots', 'poker', null, "blackjack'; --", 'BLACKJACK']) {
    const r = await raw('casino_sit', { p_game: g, p_solo: true }, A.tok);
    ok(r.status >= 400, 'sit bad game', g, r.status);
  }
  ok(bal(A) === 10000, 'A balance moved by bad bets', bal(A));
  L.log('bad values checked');

  // ---------------------------------------------------------------- welcome x20 in parallel (fresh user C)
  const ents = await Promise.all(Array.from({ length: 20 }, () => raw('casino_enter', {}, C.tok)));
  ok(ents.every(r => r.status === 200), 'enter x20 errors', ents.filter(r => r.status !== 200).map(r => r.data));
  ok(ents.filter(r => r.data.first_visit).length === 1, 'first_visit count', ents.filter(r => r.data.first_visit).length);
  ok(bal(C) === 10000, 'C after 20 parallel enters', bal(C));
  ok(sql(`select count(*) from casino_ledger where user_id = '${C.id}' and game = 'welcome'`) === '1', 'welcome rows for C');

  // ---------------------------------------------------------------- broke
  let r = await call(C, 'casino_broke', { p_phrase: L.PHRASE });
  ok(!r.ok && r.reason === 'not_broke' && bal(C) === 10000, 'broke with money', r);
  setBal(C, 0);
  // (extra spaces and a trailing ./! are forgiven since 20261210170100_casino_fix_core)
  for (const ph of ['', null, 'Chuck P', L.PHRASE + ' please', L.PHRASE.replace(' ever', ''), L.PHRASE.replace(/ /g, ''), 'x'.repeat(100000)]) {
    const rr = await raw('casino_broke', { p_phrase: ph }, C.tok);
    ok(rr.status === 200 ? !rr.data.ok : true, 'bad phrase granted', JSON.stringify(ph).slice(0, 40));
  }
  const brokes = await Promise.all(Array.from({ length: 20 }, () => raw('casino_broke', { p_phrase: L.PHRASE }, C.tok)));
  ok(brokes.filter(x => x.data && x.data.ok).length === 1, 'parallel broke grants', brokes.filter(x => x.data && x.data.ok).length);
  ok(bal(C) === 1000, 'C after 20 parallel brokes', bal(C));

  // broke while money is riding: video poker open hand
  setBal(C, 100);
  await call(C, 'casino_vp_deal', { p_bet: 100 });
  r = await call(C, 'casino_broke', { p_phrase: L.PHRASE });
  ok(!r.ok && r.reason === 'open_hand', 'broke with open vp hand', r);
  await call(C, 'casino_vp_draw', { p_holds: [0, 1, 2, 3, 4] });
  // broke while a solo blackjack hand is live
  setBal(C, 50);
  await call(C, 'casino_sit', { p_game: 'blackjack', p_solo: true });
  for (let i = 0; i < 30; i++) {
    setBal(C, Math.max(bal(C), 0) === 0 ? 0 : bal(C));
    if (bal(C) === 0 && riding(C) === 0) setBal(C, 50);
    if (riding(C) === 0) await call(C, 'casino_bj_bet', { p_bet: bal(C) });
    if (riding(C) > 0 && bal(C) === 0) break;
  }
  if (riding(C) > 0 && bal(C) === 0) {
    r = await call(C, 'casino_broke', { p_phrase: L.PHRASE });
    ok(!r.ok && r.reason === 'open_hand', 'broke with live blackjack hand', r);
    const lv = await raw('casino_leave', { p_game: 'blackjack' }, C.tok);
    ok(lv.status >= 400, 'left blackjack with a live hand', lv.status);
    for (let i = 0; i < 10 && riding(C) > 0; i++) { await raw('casino_bj_act', { p_action: 'no_insurance' }, C.tok); await raw('casino_bj_act', { p_action: 'stand' }, C.tok); }
    ok(riding(C) === 0, 'blackjack riding cleared after stand', riding(C));
  } else fail('could not stage a live blackjack hand at zero');
  await call(C, 'casino_leave', { p_game: 'blackjack' });
  L.log('welcome + broke checked');

  // ---------------------------------------------------------------- hold'em stack on my own 2-seat table
  const ht = sql(`insert into casino_tables (game, private, max_seats) values ('holdem', false, 2) returning id`);
  L.created.tables.add(Number(ht));
  setBal(C, 400);
  await call(C, 'casino_sit', { p_game: 'holdem', p_table: Number(ht) });
  await call(C, 'casino_holdem_buyin', { p_amount: 400 });
  ok(bal(C) === 0 && riding(C) === 400, 'C buyin', bal(C), riding(C));
  r = await call(C, 'casino_broke', { p_phrase: L.PHRASE });
  ok(!r.ok && r.reason === 'open_hand', 'broke with a holdem stack', r);
  let lv = await raw('casino_leave', { p_game: 'holdem' }, C.tok);
  ok(lv.status >= 400, 'casino_leave holdem with a stack', lv.status);
  // 20 parallel stands: exactly one cash-out
  const stands = await Promise.all(Array.from({ length: 20 }, () => raw('casino_holdem_stand', {}, C.tok)));
  ok(stands.every(x => x.status === 200), 'stand x20 errors', stands.filter(x => x.status !== 200).map(x => x.data));
  ok(bal(C) === 400 && riding(C) === 0, 'C after 20 stands', bal(C), riding(C));
  // re-sit and 20 parallel buy-ins with 10,000 in the wallet: capped at 10,000 on the table
  setBal(C, 20000);
  await call(C, 'casino_sit', { p_game: 'holdem', p_table: Number(ht) });
  await Promise.all(Array.from({ length: 20 }, () => raw('casino_holdem_buyin', { p_amount: 3000 }, C.tok)));
  ok(riding(C) === 9000 && bal(C) === 11000, 'parallel buy-ins', riding(C), bal(C));
  await call(C, 'casino_holdem_stand');
  ok(riding(C) === 0 && bal(C) === 20000, 'cashout after buyins', riding(C), bal(C));

  // hold'em heads-up between A and B on the same table, then walk away mid-hand
  setBal(A, 10000); setBal(B, 10000);
  await call(A, 'casino_sit', { p_game: 'holdem', p_table: Number(ht) });
  await call(B, 'casino_sit', { p_game: 'holdem', p_table: Number(ht) });
  await call(A, 'casino_holdem_buyin', { p_amount: 1000 });
  await call(B, 'casino_holdem_buyin', { p_amount: 1000 });
  let hv = await call(A, 'casino_holdem_state');
  ok(['preflop', 'flop', 'turn', 'river'].includes(hv.phase), 'holdem hand started', hv.phase);
  // 20 parallel identical actions by whoever is to act: only one may land
  const actor = hv.to_act === hv.me.seat ? A : B;
  const acts = await Promise.all(Array.from({ length: 20 }, () => raw('casino_holdem_act', { p_action: 'call' }, actor.tok)));
  ok(acts.filter(x => x.status === 200).length === 1, 'parallel holdem calls landed', acts.filter(x => x.status === 200).length);
  // the other one goes all in, then stands while all in (leaving)
  hv = await call(A, 'casino_holdem_state');
  const other = hv.to_act === hv.me.seat ? A : B;
  if (hv.to_act) await call(other, 'casino_holdem_act', { p_action: 'allin' });
  hv = await call(A, 'casino_holdem_state');
  // try to cash out twice / leave while all in
  await Promise.all([raw('casino_holdem_stand', {}, A.tok), raw('casino_holdem_stand', {}, B.tok), raw('casino_leave', { p_game: 'holdem' }, A.tok)]);
  for (let i = 0; i < 20; i++) {
    for (const u of [A, B]) {
      const s = await raw('casino_holdem_state', {}, u.tok);
      if (s.data?.me?.can?.call) await raw('casino_holdem_act', { p_action: 'call' }, u.tok);
      else if (s.data?.me?.can?.check) await raw('casino_holdem_act', { p_action: 'check' }, u.tok);
    }
    await raw('casino_holdem_stand', {}, A.tok); await raw('casino_holdem_stand', {}, B.tok);
    if (riding(A) === 0 && riding(B) === 0) break;
    await new Promise(res => setTimeout(res, 800));
  }
  ok(riding(A) === 0 && riding(B) === 0, 'holdem riding after both stood', riding(A), riding(B));
  ok(bal(A) + bal(B) === 20000, 'holdem conserved chips A+B', bal(A), bal(B));
  L.log('holdem checked', bal(A), bal(B));

  // ---------------------------------------------------------------- races and doubles
  // slots: balance for exactly 5 spins of 100, 20 in parallel
  setBal(A, 500);
  const spins = await Promise.all(Array.from({ length: 20 }, () => raw('casino_slots_spin', { p_bet: 100 }, A.tok)));
  const landed = spins.filter(x => x.status === 200);
  ok(landed.length >= 5 && bal(A) >= 0, 'slots parallel', landed.length, bal(A));
  const sumPay = landed.reduce((s, x) => s + x.data.payout, 0);
  ok(bal(A) === 500 - 100 * landed.length + sumPay, 'slots parallel books', bal(A), landed.length, sumPay);
  // vp deal x20 then draw x20
  setBal(A, 1000);
  const deals = await Promise.all(Array.from({ length: 20 }, () => raw('casino_vp_deal', { p_bet: 100 }, A.tok)));
  ok(deals.filter(x => x.status === 200).length === 1, 'vp parallel deals', deals.filter(x => x.status === 200).length);
  ok(bal(A) === 900, 'vp one debit', bal(A));
  const draws = await Promise.all(Array.from({ length: 20 }, () => raw('casino_vp_draw', { p_holds: [0, 1, 2, 3, 4] }, A.tok)));
  const dok = draws.filter(x => x.status === 200);
  ok(dok.length === 1, 'vp parallel draws', dok.length);
  ok(bal(A) === 900 + (dok[0]?.data.payout || 0), 'vp one payout', bal(A));
  // cross-game: 4 games x 300 at once with 1000: never below zero
  setBal(A, 1000);
  await call(A, 'casino_sit', { p_game: 'blackjack', p_solo: true });
  await call(A, 'casino_sit', { p_game: 'race', p_solo: true });
  const cross = await Promise.all([
    raw('casino_slots_spin', { p_bet: 300 }, A.tok), raw('casino_vp_deal', { p_bet: 300 }, A.tok),
    raw('casino_bj_bet', { p_bet: 300 }, A.tok), raw('casino_race_bet', { p_horse: 2, p_bet: 300 }, A.tok),
    raw('casino_slots_spin', { p_bet: 300 }, A.tok), raw('casino_vp_deal', { p_bet: 300 }, A.tok)]);
  ok(bal(A) >= 0, 'cross-game negative', bal(A), cross.map(x => x.status));
  // race: 20 parallel bets on a solo table (each posts at once) and on my 1-seat public table (replacing)
  const rt = sql(`insert into casino_tables (game, private, max_seats) values ('race', false, 1) returning id`);
  L.created.tables.add(Number(rt));
  await raw('casino_vp_draw', { p_holds: [] }, A.tok);
  for (let i = 0; i < 10 && riding(A) > 0; i++) { await raw('casino_bj_act', { p_action: 'no_insurance' }, A.tok); await raw('casino_bj_act', { p_action: 'stand' }, A.tok); }
  await raceFinish(A);
  ok(riding(A) === 0, 'A riding after cross-game', riding(A));
  await call(A, 'casino_leave', { p_game: 'race' });
  await call(A, 'casino_leave', { p_game: 'blackjack' });
  setBal(A, 5000);
  await call(B, 'casino_leave', { p_game: 'race' });
  await call(B, 'casino_sit', { p_game: 'race', p_table: Number(rt) });
  setBal(B, 5000);
  // public table with one seat: every bet replaces, all bettors seated -> posts at once (nb >= ns)
  const rb = await Promise.all(Array.from({ length: 20 }, (_, i) => raw('casino_race_bet', { p_horse: 1 + (i % 6), p_bet: 100 + i }, B.tok)));
  ok(bal(B) >= 0, 'race parallel negative', bal(B));
  await raceFinish(B);
  L.log('race parallel statuses', rb.map(x => x.status).join(','), 'B', bal(B), riding(B));

  // ---------------------------------------------------------------- playoff / no team / seeded later
  // The whole league gets in (2026-12-12): P (seeded) enters with the 10,000 welcome; N (no team) is refused.
  const pen = await call(P, 'casino_enter');
  ok(pen.allowed === true && pen.balance === 10000, 'playoff member enters with 10,000', pen);
  for (const u of [N]) {
    const en = await call(u, 'casino_enter');
    ok(en.allowed === false, 'enter allowed', u.kind, en);
    for (const [fn, body] of Object.entries(PUBLIC)) {
      if (fn === 'casino_status' || fn === 'casino_enter') continue;
      const rr = await raw(fn, body, u.tok);
      ok(rr.status >= 400, 'refused user called', u.n, fn, rr.status, rr.data);
    }
    ok(sql(`select count(*) from casino_wallets where user_id = '${u.id}'`) === '0', 'refused user got a wallet', u.n);
  }
  // E: eliminated with a wallet and money on a hold'em stack, then seeded into the playoffs: still in, money intact
  setBal(E, 5000);
  await call(E, 'casino_sit', { p_game: 'holdem', p_table: Number(ht) });
  await call(E, 'casino_holdem_buyin', { p_amount: 2000 });
  sql(`insert into playoffs (season, team_id, seed, source) values (2026, ${E.team_id}, 99, 'e2e')`);
  L.created.playoffs.push(E.team_id);
  const est = await call(E, 'casino_status');
  ok(est.allowed === true && est.balance === 3000, 'seeded user status', est);
  ok(bal(E) === 3000 && riding(E) === 2000, 'seeded user money untouched', bal(E), riding(E));
  await call(E, 'casino_holdem_stand');
  ok(bal(E) === 5000 && riding(E) === 0, 'seeded user cashes out', bal(E), riding(E));
  sql(`delete from playoffs where season = 2026 and team_id = ${E.team_id}`);
  L.log('access checked');

  // ---------------------------------------------------------------- part 2: seat races
  // blackjack solo: 20 parallel bets (two tabs x10), then 20 parallel doubles
  setBal(A, 1000);
  await call(A, 'casino_sit', { p_game: 'blackjack', p_solo: true });
  let doubledOnce = false;
  for (let tries = 0; tries < 15 && !doubledOnce; tries++) {
    const mark = sql(`select coalesce(max(id), 0) from casino_ledger`);
    const bets = await Promise.all(Array.from({ length: 20 }, () => raw('casino_bj_bet', { p_bet: 100 }, A.tok)));
    const nb = bets.filter(x => x.status === 200).length;
    // a hand that finishes on the deal (blackjack) reopens betting at once, so more than one may land in sequence
    const debits = Number(sql(`select count(*) from casino_ledger where user_id = '${A.id}' and game = 'blackjack' and note->>'kind' = 'bet' and id > ${mark}`));
    ok(nb === debits, 'bj bets landed vs debits', nb, debits);
    if (riding(A) > 0) {
      const st = await call(A, 'casino_bj_state');
      if (st.can && st.can.double) {
        const ds = await Promise.all(Array.from({ length: 20 }, () => raw('casino_bj_act', { p_action: 'double' }, A.tok)));
        ok(ds.filter(x => x.status === 200).length === 1, 'parallel doubles landed', ds.filter(x => x.status === 200).length);
        doubledOnce = true;
      }
      for (let i = 0; i < 10 && riding(A) > 0; i++) { await raw('casino_bj_act', { p_action: 'no_insurance' }, A.tok); await raw('casino_bj_act', { p_action: 'stand' }, A.tok); }
    }
    ok(riding(A) === 0, 'bj riding left after hand', riding(A));
    if (bal(A) < 300) setBal(A, 1000);
  }
  ok(doubledOnce, 'never got a doublable hand');
  // split race
  let splitOnce = false;
  for (let tries = 0; tries < 200 && !splitOnce; tries++) {
    setBal(A, 1000);
    await call(A, 'casino_bj_bet', { p_bet: 100 });
    if (riding(A) > 0) {
      const st = await call(A, 'casino_bj_state');
      if (st.can && st.can.split) {
        const ss = await Promise.all(Array.from({ length: 20 }, () => raw('casino_bj_act', { p_action: 'split' }, A.tok)));
        ok(ss.filter(x => x.status === 200).length === 1, 'parallel splits landed', ss.filter(x => x.status === 200).length);
        ok(riding(A) === 200 || riding(A) === 0, 'riding after split', riding(A));
        splitOnce = true;
      }
      for (let i = 0; i < 10 && riding(A) > 0; i++) { await raw('casino_bj_act', { p_action: 'no_insurance' }, A.tok); await raw('casino_bj_act', { p_action: 'stand' }, A.tok); }
    }
  }
  L.log('bj split race tried', splitOnce);
  await call(A, 'casino_leave', { p_game: 'blackjack' });

  // race: two seats at my own 2-seat public table; B replaces its bet 20x in parallel while A waits
  const rt2 = Number(sql(`insert into casino_tables (game, private, max_seats) values ('race', false, 2) returning id`));
  L.created.tables.add(rt2);
  await call(B, 'casino_leave', { p_game: 'race' });
  await call(A, 'casino_leave', { p_game: 'race' });
  await call(A, 'casino_sit', { p_game: 'race', p_table: rt2 });
  await call(B, 'casino_sit', { p_game: 'race', p_table: rt2 });
  await call(A, 'casino_race_state');
  setBal(B, 3000);
  const rr2 = await Promise.all(Array.from({ length: 20 }, (_, i) => raw('casino_race_bet', { p_horse: 1 + (i % 6), p_bet: 100 + i }, B.tok)));
  ok(rr2.every(x => x.status === 200), 'race replace errors', rr2.filter(x => x.status !== 200).map(x => x.data));
  const rid = riding(B);
  ok(rid >= 100 && rid <= 119 && bal(B) === 3000 - rid, 'race replace books', rid, bal(B));
  // broke with a race ticket riding
  setBal(B, 0);
  r = await call(B, 'casino_broke', { p_phrase: L.PHRASE });
  ok(!r.ok && r.reason === 'open_hand', 'broke with a race ticket', r);
  lv = await raw('casino_leave', { p_game: 'race' }, B.tok);
  ok(lv.status >= 400, 'left race with a ticket riding', lv.status);
  // A bets too -> everyone bet -> posts at once; B gets paid or not, riding clears
  setBal(A, 1000);
  await call(A, 'casino_race_bet', { p_horse: 3, p_bet: 50 });
  await raceFinish(A); await raceFinish(B);
  ok(riding(A) === 0 && riding(B) === 0, 'race riding after post', riding(A), riding(B));
  await call(A, 'casino_leave', { p_game: 'race' }).catch(() => {});
  await call(B, 'casino_leave', { p_game: 'race' }).catch(() => {});

  // race slip (multi-bet racing): bad values, 20 parallel adds (cap 10), 20 parallel cancels
  await call(A, 'casino_sit', { p_game: 'race', p_table: rt2 }).catch(() => {});
  await call(B, 'casino_sit', { p_game: 'race', p_table: rt2 }).catch(() => {});
  setBal(A, 5000);
  await raceBetting(A);
  for (const [t, h, u] of [['win', [1, 1], 10], ['win', [0], 10], ['win', [7], 10], ['win', [], 10], ['win', null, 10],
    ['trifecta_box', [1, 2, 3, 4, 5, 6, 7], 10], ['win', [1], 'NaN'], ['win', [1], -1], ['win', [1], 0], ['win', [1], 1e30],
    ['trifecta_box', [1, 2, 3, 4, 5, 6], 10000], ['WIN', [1], 10], [null, [1], 10], ['exacta', [1], 10], ['win', [1, 2], 10],
    ['win', [1.5], 10], ['win', ['x'], 10], ['win', [null], 10]]) {
    const rr = await raw('casino_race_add_bet', { p_type: t, p_horses: h, p_unit: u }, A.tok);
    ok(rr.status >= 400, 'bad race slip accepted', t, JSON.stringify(h), u, rr.status);
  }
  ok(bal(A) === 5000 && riding(A) === 0, 'A moved by bad slips', bal(A), riding(A));
  for (const v of [-1, 99, null, 'NaN', 1e30]) {
    const rr = await raw('casino_race_cancel', { p_idx: v }, A.tok);
    ok(rr.status >= 400, 'bad cancel accepted', v, rr.status);
  }
  const adds = await Promise.all(Array.from({ length: 20 }, () => raw('casino_race_add_bet', { p_type: 'trifecta_box', p_horses: [1, 2, 3], p_unit: 10 }, A.tok)));
  const nAdd = adds.filter(x => x.status === 200).length;
  ok(nAdd <= 10 && riding(A) === 60 * nAdd && bal(A) === 5000 - 60 * nAdd, 'parallel slip adds', nAdd, riding(A), bal(A));
  const cans = await Promise.all(Array.from({ length: 20 }, () => raw('casino_race_cancel', { p_idx: 0 }, A.tok)));
  ok(cans.filter(x => x.status === 200).length === nAdd && riding(A) === 0 && bal(A) === 5000, 'parallel cancels', cans.filter(x => x.status === 200).length, riding(A), bal(A));
  // ready with no bets, then a box at zero balance
  ok((await raw('casino_race_ready', {}, A.tok)).status >= 400, 'ready with no bets');
  setBal(A, 59);
  ok((await raw('casino_race_add_bet', { p_type: 'trifecta_box', p_horses: [1, 2, 3], p_unit: 10 }, A.tok)).status >= 400, 'box costing more than the wallet');
  ok(bal(A) === 59 && riding(A) === 0, 'A after refused box', bal(A), riding(A));
  // a slip riding blocks broke; A goes to 0 with a bet on
  setBal(A, 60);
  await raceBetting(A);
  await call(A, 'casino_race_add_bet', { p_type: 'trifecta_box', p_horses: [1, 2, 3], p_unit: 10 });
  r = await call(A, 'casino_broke', { p_phrase: L.PHRASE });
  ok(!r.ok && r.reason === 'open_hand', 'broke with a race slip', r);
  setBal(B, 100); await call(A, 'casino_race_ready'); await call(B, 'casino_race_bet', { p_horse: 2, p_bet: 10 });
  const during = await call(A, 'casino_race_state');
  L.log('race phase after both ready:', during.phase, 'A riding', riding(A));
  if (during.phase === 'racing') {
    ok((await raw('casino_race_add_bet', { p_type: 'win', p_horses: [during.order?.[0] || 1], p_unit: 10 }, A.tok)).status >= 400, 'bet after the order is public');
    ok((await raw('casino_race_cancel', { p_idx: 0 }, A.tok)).status >= 400, 'cancel after the order is public');
    ok((await raw('casino_leave', { p_game: 'race' }, A.tok)).status >= 400, 'left while racing');
  }
  await raceFinish(A); await raceFinish(B);
  ok(riding(A) === 0 && riding(B) === 0, 'race slip riding after the race', riding(A), riding(B));
  await call(A, 'casino_leave', { p_game: 'race' }).catch(() => {});
  await call(B, 'casino_leave', { p_game: 'race' }).catch(() => {});

  // sit spam: 20 parallel solo sits -> one seat
  const sits = await Promise.all(Array.from({ length: 20 }, () => raw('casino_sit', { p_game: 'race', p_solo: true }, A.tok)));
  ok(new Set(sits.filter(x => x.status === 200).map(x => x.data.table_id)).size === 1, 'parallel solo sits made several tables');
  await call(A, 'casino_leave', { p_game: 'race' });

  // ---------------------------------------------------------------- invariants
  const inv = invariants();
  ok(!inv, 'invariants:\n' + inv);
}

try {
  await main();
} catch (e) {
  fail('crashed', e.stack);
} finally {
  // seats still riding would block cleanup of tables; settle nothing, just report
  console.log(await L.cleanup(cfg).catch(e => 'CLEANUP FAILED ' + e.message));
  console.log(fails ? `${fails} FAIL` : 'ALL PASS');
  process.exit(fails ? 1 : 0);
}
