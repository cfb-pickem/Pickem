// tools/casino/e2e/mp-fuzz.mjs: shared tables under fire, API only (no browser).
//
//   source /tmp/czlite/<port>/env.sh        (a private stack, see lite-stack.mjs)
//   node tools/casino/e2e/mp-fuzz.mjs local --base $BASE --game blackjack|race|holdem|mix
//        [--secs 45] [--players 2,4,6] [--seed 1]
//
// One game per run, so the three run side by side (each its own stack, or one stack: the
// users and tables are the run's own). mix = every player plays all three games at once.
// The time is split over the --players groups.
//
// Everybody acts at random and at the same time: bets, moves out of turn, double sends,
// two tabs of the same player, requests cut off mid-air, going away and coming back (in
// time or too late), changing tables, solo tables, join requests (ask, let in, no thanks,
// take back). The clocks run fast (staged through psql).
// Checked all along: no face-down card or finish leaks, no 5xx / deadlock, one seat per
// player, seats in order, at most 6, a move only for whoever is up, and everybody sees the
// same dealer hand / payouts / finish / pots. At the end: every wallet equals its ledger,
// nothing is left on the felt, each hand / race paid once, hold'em is zero-sum.
// Everybody is in a different room (main, High Roller, Vegas, Evil Picky's, the $10M Club; the
// sixth keeps changing rooms) and plays at the same tables. --rooms off: all on the main floor.
// Also at the end: nobody's room moved, no bet under or over the player's own room's limits,
// no other room's odds on a payout, no hold'em buy-in over 10,000.
// LOCAL ONLY. Every test user is removed.
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { config, makeUser, cleanup, session, log } from './lib.mjs';

const argv = process.argv.slice(2);
if ((argv[0] || 'local') !== 'local') throw new Error('mp-fuzz.mjs is local-only');
const arg = (k, d) => (argv.includes(k) ? argv[argv.indexOf(k) + 1] : d);
const cfg = config('local', arg('--base'));
cfg.teamBase = Number(arg('--team-base', 10000 + (process.pid % 50000) * 10));
const GAME = arg('--game', 'blackjack'), GAMES = GAME === 'mix' ? ['blackjack', 'race', 'holdem'] : [GAME];
const SIZES = String(arg('--players', '2,4,6')).split(',').map(Number), SECS = Number(arg('--secs', 45)) / SIZES.length;
const MIXED = arg('--rooms', 'on') !== 'off', ROOMS = ['main', 'vegas', 'evil', 'high', 'tenm', 'hop'];
const PG = process.env.CASINO_PG;
if (!/@127\.0\.0\.1:/.test(PG || '')) throw new Error('CASINO_PG must point at a local stack (source its env.sh)');
const psql = async s => (await promisify(execFile)('psql', [PG, '-Atqc', s])).stdout.trim();   // async: the players keep playing

let seed = Number(arg('--seed', Date.now() % 1e6)) >>> 0;
const seed0 = seed;
const rnd = () => { seed = (seed + 0x6D2B79F5) >>> 0; let t = seed; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
const pick = a => a[Math.floor(rnd() * a.length)];
const int = (a, b) => a + Math.floor(rnd() * (b - a + 1));
const sleep = ms => new Promise(r => setTimeout(r, ms));
const problems = new Map(), stats = {};
const problem = m => problems.set(m, (problems.get(m) || 0) + 1);
// once in thousands of polls: two moves cross (the page sends a lost deadlock again), or a seat moves under a poll
// (the next one, a second later, is right). More than 3 of either in a run is a problem.
const passing = new Map(), rare = (kind, m) => { passing.set(kind, (passing.get(kind) || 0) + 1); log('  rare:', m.slice(0, 120)); if (passing.get(kind) > 3) problem(`${passing.get(kind)} x ${kind}`); };
const count = k => { stats[k] = (stats[k] || 0) + 1; };

// ---- what a player may see
const facts = new Map();   // "blackjack 12:3 dealer" -> what the first player saw
function same(key, val, who) {
  const s = JSON.stringify(val), had = facts.get(key);
  if (!had) facts.set(key, { s, who });
  else if (had.s !== s) problem(`different screens, ${key.split(' ')[0]}: ${key}: ${had.who} saw ${had.s.slice(0, 160)}, ${who} saw ${s.slice(0, 160)}`);
}
function look(game, v, who) {
  if (!v || !v.table_id || !v.seats) return;   // casino_sit answers without the table
  const s = JSON.stringify(v), seats = v.seats || [], me = seats.filter(x => x.me);
  if (/"deck"/.test(s)) problem(`${game}: the deck is in the answer`);
  if (/"(uid|user_id|seat_id)"/.test(s)) problem(`${game}: an internal id is in the answer`);
  if (seats.length > 6) problem(`${game}: ${seats.length} seats`);
  if (me.length === 0) rare('a poll without my seat', `${game} ${who}`);
  if (me.length > 1) problem(`${game}: ${me.length} seats of mine at my table (${who})`);
  if (seats.some((x, i) => i && x.seat <= seats[i - 1].seat)) problem(`${game}: seats out of order`);
  if (game === 'blackjack') {
    const live = ['playing', 'insurance'].includes(v.phase), h = `blackjack ${v.table_id}:${v.hand_no}`;
    if (live && v.dealer.cards[1] !== null) problem('blackjack: hole card shown early');
    if (v.phase === 'playing' && seats.filter(x => x.turn).length > 1) problem('blackjack: two seats are up');
    if (v.phase === 'playing' && v.can.hit !== !!me[0]?.turn) problem('blackjack: can move and turn ring disagree');
    if (!live && v.hand_no) {
      same(`${h} dealer`, v.dealer.cards, who);
      for (const x of seats) if (x.hands.length) same(`${h} seat ${x.seat} ${x.name}`, [x.hands, x.payout, x.net], who);
    }
  }
  if (game === 'holdem') {
    for (const x of seats) if (x.cards && !x.me && !(['showdown', 'waiting'].includes(v.phase) && x.hand_name)) problem('holdem: somebody else\'s cards shown');
    if (v.me && v.me.can.fold && v.to_act !== v.me.seat) problem('holdem: can move out of turn');
    if (v.last_hand) same(`holdem ${v.table_id}:${v.last_hand.hand_no} pots`, [v.last_hand.pots, v.last_hand.winners], who);
  }
  if (game === 'race') {
    if (v.phase === 'betting' && (v.order || v.seed)) problem('race: the finish is known while betting is open');
    if (v.phase !== 'betting') same(`race ${v.table_id}:${v.race_no} finish`, [v.order, v.bets.map(b => [b.seat, b.name, b.bet, b.payout])], who);
  }
}

// ---- the wire
async function rpc(p, fn, args = {}, cut = 0) {
  count(fn);
  const r = await fetch(`${cfg.api}/rest/v1/rpc/${fn}`, { method: 'POST', body: JSON.stringify(args), signal: cut ? AbortSignal.timeout(cut) : undefined,
    headers: { apikey: cfg.anon, Authorization: `Bearer ${p.s.access_token}`, 'Content-Type': 'application/json' } });
  return { status: r.status, body: await r.text() };
}
async function call(p, game, fn, args) {
  const cut = rnd() < 0.03 ? int(1, 25) : 0;   // the phone loses the connection: the server may or may not have heard it
  try {
    const { status, body } = await rpc(p, fn, args, cut);
    if (status === 200) { const v = JSON.parse(body); look(game, v, p.name); return v; }
    if (/"40P01"/.test(body)) { rare('deadlock', fn); return null; }
    if (status !== 400 || !/"P0001"/.test(body)) problem(`${fn} -> ${status} ${body.slice(0, 200)}`);
  } catch (e) {
    if (cut) count('cut off');
    else if (e.cause?.code === 'ECONNRESET') count('socket reset');   // a keep-alive socket the test server had closed
    else problem(`${fn}: ${e.message} ${e.cause?.code || ''}`);
  }
  return null;
}
// the same tap twice at once, or once
const tap = (p, g, fn, a) => (rnd() < 0.2 ? Promise.all([call(p, g, fn, a), call(p, g, fn, a)]).then(r => r[0] || r[1]) : call(p, g, fn, a));

// ---- the rooms: a bet that fits the player's own room, now and then one that doesn't
const BET = { main: [1, 200], high: [1, 200], vegas: [5000, 5200], evil: [5000, 5200], tenm: [100000, 100200], hop: [100000, 100200] };
const OFF = { main: 50001, high: 0, vegas: 4999, evil: 4999, tenm: 99999, hop: 99999 };
const amount = p => (OFF[p.room] && rnd() < 0.08 ? OFF[p.room] : int(...BET[p.room]));
async function enterRooms(P) {
  for (const [i, p] of P.entries()) {
    p.room = MIXED ? ROOMS[i % 6] : 'main';
    if (p.room === 'main') continue;
    const to = { high: 90000, vegas: 9000000, evil: 9000000 }[p.room] || 90000000, id = `'${p.id}'`;
    await psql(`select casino_apply(${id}, 'test', ${to} - balance, null) from casino_wallets where user_id = ${id}; select casino_vip_sync(${id})`);
    if (p.room === 'high') await psql(`update casino_wallets set broke_grants = 500 where user_id = ${id}`);
    if (['vegas', 'evil'].includes(p.room)) await psql(`update casino_vip set status = '${p.room}' where user_id = ${id}`);
    const v = await call(p, 'room', 'casino_room', { p_room: p.room === 'hop' ? 'tenm' : p.room });
    if (!v) problem(`${p.name} could not enter ${p.room}`);
  }
}

// ---- how each game is played
const STATE = { blackjack: 'casino_bj_state', race: 'casino_race_state', holdem: 'casino_holdem_state' };
const PLAY = {
  async blackjack(p, v) {
    if (v.can.bet && rnd() < 0.8) return tap(p, 'blackjack', 'casino_bj_bet2', { p_bet: amount(p), p_pp: rnd() < 0.3 ? 1 : 0, p_t3: rnd() < 0.3 ? 1 : 0 });
    const on = Object.keys(v.can).filter(k => v.can[k] && k !== 'bet');
    if (on.length) return tap(p, 'blackjack', 'casino_bj_act', { p_action: pick(on) });
    if (rnd() < 0.2) return call(p, 'blackjack', 'casino_bj_act', { p_action: pick(['hit', 'stand', 'double', 'split', 'surrender', 'insurance']) });
  },
  async race(p, v) {
    if (v.phase !== 'betting') return rnd() < 0.3 ? call(p, 'race', 'casino_race_add_bet', { p_type: 'win', p_horses: [1], p_unit: 5 }) : null;
    const r = rnd();
    if (r < 0.5) return tap(p, 'race', 'casino_race_add_bet', { p_unit: amount(p), ...pick([{ p_type: 'win', p_horses: [int(1, 6)] }, { p_type: 'exacta', p_horses: [2, 5] }, { p_type: 'show', p_horses: [3] }]) });
    if (r < 0.65) return tap(p, 'race', 'casino_race_cancel', { p_idx: 0 });
    if (r < 0.95) return tap(p, 'race', 'casino_race_ready', {});
  },
  async holdem(p, v) {
    if (rnd() < 0.03) return tap(p, 'holdem', 'casino_holdem_stand', {});
    if (v.me.riding === 0) return tap(p, 'holdem', 'casino_holdem_buyin', { p_amount: rnd() < 0.1 ? 10001 : int(400, 1300) });
    if (v.me.sitting_out) return call(p, 'holdem', 'casino_holdem_act', { p_action: 'back' });
    const c = v.me.can;
    if (!c.fold) return rnd() < 0.1 ? call(p, 'holdem', 'casino_holdem_act', { p_action: pick(['check', 'call', 'fold']) }) : null;
    const a = pick([['call', c.call], ['call', c.call], ['check', c.check], ['check', c.check], ['fold', true], ['allin', rnd() < 0.3], ['raise', c.raise], ['bet', c.bet]].filter(x => x[1]))[0];
    return tap(p, 'holdem', 'casino_holdem_act', { p_action: a, p_amount: a === 'raise' || a === 'bet' ? Math.min(c.max, c.min + int(0, 200)) : null });
  },
};
const sit = (p, g, tables) => {
  const r = rnd();
  return tap(p, g, 'casino_sit', { p_game: g, p_solo: g !== 'holdem' && r < 0.12, p_table: r < 0.12 || r > 0.85 ? null : pick(tables[g]) });
};
async function friends(p, g) {
  const v = await call(p, g, 'casino_here', { p_game: g });
  if (!v) return;
  for (const q of v.incoming) await tap(p, g, 'casino_join_answer', { p_id: q.id, p_accept: rnd() < 0.7 });
  if (v.outgoing?.status === 'pending' && rnd() < 0.2) return call(p, g, 'casino_join_cancel', {});
  const f = v.playing.filter(x => x.joinable && x.game === g);
  if (f.length) await tap(p, g, 'casino_join_request', { p_presence: pick(f).id });
}
async function turn(p, g, tables) {
  const v = await call(p, g, STATE[g]);
  if (!v) return;
  if (!v.table_id) return sit(p, g, tables);
  if (p.room === 'hop' && rnd() < 0.05) await call(p, 'room', 'casino_room', { p_room: pick(['main', 'tenm']) });   // refused while anything rides
  const r = rnd();
  if (r < 0.05) return friends(p, g);
  if (r < 0.09) return call(p, g, 'casino_leave', { p_game: g });
  if (r < 0.10) { count('away'); return sleep(int(500, 2500)); }   // tab closed; the clock below may move past them
  return PLAY[g](p, v);
}

// ---- the clocks, fast. late: whoever is up runs out of time
const hurry = (g, ids, late) => ({
  blackjack: `update casino_tables set phase_at = phase_at - interval '15 seconds' where game = 'blackjack' and phase in ('betting','done','insurance') and id in (${ids});`
    + (late ? `update casino_seats set state = state || jsonb_build_object('acted_at', now() - interval '30 seconds') where table_id in (${ids}) and jsonb_typeof(state->'acted_at') = 'string';
      update casino_tables set phase_at = phase_at - interval '30 seconds' where phase = 'playing' and id in (${ids});` : ''),
  race: `update casino_tables set phase_at = now() where game = 'race' and (phase in ('racing','done')${late ? " or (phase = 'betting' and phase_at <> 'infinity')" : ''}) and id in (${ids});`,
  holdem: `update casino_tables set phase_at = now() where game = 'holdem' and (phase = 'showdown'${late ? " or phase in ('preflop','flop','turn','river')" : ''}) and id in (${ids});`,
}[g]);

async function group(P) {
  const ids = P.map(p => `'${p.id}'`).join(','), mine = `select table_id from casino_seats where user_id in (${ids})`;
  const N = async q => Number(await psql(q));
  const total0 = await N(`select sum(balance) from casino_wallets where user_id in (${ids})`);
  const tables = {};
  for (const g of GAMES) {
    tables[g] = (await psql(`insert into casino_tables (game, private, max_seats, room) select '${g}', false, 6, r from unnest(array['main', 'vegas']) r returning id`)).split('\n').map(Number);
  }
  const first = await N('select coalesce(max(id), 0) from casino_ledger');
  const end = Date.now() + SECS * 1000;
  let moves = 0;
  const clock = (async () => {
    while (Date.now() < end) {
      await sleep(500);
      const late = rnd() < 0.2;
      let q = GAMES.map(g => hurry(g, mine, late)).join('');
      if (rnd() < 0.12) q += `update casino_seats set last_seen = now() - interval '95 seconds' where id = (select id from casino_seats where user_id in (${ids}) and left_at is null order by random() limit 1);`;
      if (rnd() < 0.3) q += `update casino_join_requests set created_at = created_at - interval '70 seconds', decided_at = decided_at - interval '70 seconds' where requester in (${ids});`;
      await psql(q).catch(e => { if (!/deadlock/.test(e.message)) throw e; });   // two of the test's own updates against a player: not the site's
    }
  })();
  const play = async p => { while (Date.now() < end) { await turn(p, pick(GAMES), tables); moves++; await sleep(rnd() * 60); } };
  await Promise.all([...P, P[0]].map(play).concat(clock));   // the first player has two tabs open
  // ---- play out what is on the felt, then everybody goes home
  const riding = `select coalesce(sum(riding), 0) from casino_seats where user_id in (${ids})`;
  for (let k = 0; k < 25 && await N(riding); k++) {
    await psql(GAMES.map(g => hurry(g, mine, true)).join(''));
    for (const p of P) for (const g of GAMES) {
      const v = await call(p, g, g === 'holdem' ? 'casino_holdem_stand' : STATE[g]);
      if (g === 'blackjack' && v?.solo) { if (v.can.no_insurance) await call(p, g, 'casino_bj_act', { p_action: 'no_insurance' }); else if (v.can.stand) await call(p, g, 'casino_bj_act', { p_action: 'stand' }); }
      if (g === 'race' && v?.solo && v.phase === 'betting' && v.riding) await call(p, g, 'casino_race_ready', {});
    }
  }
  for (const p of P) for (const g of GAMES) for (let k = 0; k < 3; k++) if (await call(p, g, g === 'holdem' ? 'casino_holdem_stand' : 'casino_leave', g === 'holdem' ? {} : { p_game: g })) break;
  // ---- the books
  const none = async (what, q) => { const n = await psql(q); if (n !== '0') problem(`${what}: ${n}`); };
  const led = `casino_ledger where user_id in (${ids}) and id > ${first}`;
  await none('wallets that differ from their ledger', `select count(*) from casino_wallets w where user_id in (${ids}) and balance <> (select coalesce(sum(delta), 0) from casino_ledger l where l.user_id = w.user_id)`);
  await none('breaks in the ledger chain', `select count(*) from (select balance_after - delta - lag(balance_after) over (partition by user_id order by id) d from casino_ledger where user_id in (${ids})) q where d <> 0`);
  await none('seats still taken', `select count(*) from casino_seats where user_id in (${ids}) and left_at is null`);
  await none('chips stuck on the felt', riding);
  const stuck = await psql(`select s.game || ' seat ' || s.id || ' table ' || t.id || (case when t.private then ' solo' else '' end) || ' ' || t.phase || ' hand ' || t.hand_no || ', riding ' || s.riding
    || ', joined ' || s.joined_at::time(3) || ', left ' || coalesce(s.left_at::time(3)::text, 'no') || ', last seen ' || s.last_seen::time(3) || ', state ' || s.state::text
    || ', join requests ' || coalesce((select string_agg(r.status || ' decided ' || coalesce(r.decided_at::time(3)::text, '-') || ' seated ' || coalesce(r.seated_at::time(3)::text, '-') || ' table ' || r.table_id, '; ') from casino_join_requests r where r.requester = s.user_id), 'none')
    from casino_seats s join casino_tables t on t.id = s.table_id where s.user_id in (${ids}) and s.riding <> 0`);
  if (stuck) log('  stuck:', stuck);
  if (GAMES.includes('blackjack')) for (const kind of ['bet', 'payout']) {
    await none(`blackjack hands with two ${kind} rows`, `select count(*) from (select 1 from ${led} and game = 'blackjack' and note->>'kind' = '${kind}' group by user_id, note->>'table', note->>'hand' having count(*) > 1) q`);
  }
  if (GAMES.includes('race')) {
    await none('races paid twice', `select count(*) from (select 1 from casino_rounds where user_id in (${ids}) and game = 'race' group by user_id, state->>'table_id', state->>'race_no' having count(*) > 1) q`);
    await none('race ledger minus race rounds and their room bonus', `select (select coalesce(sum(delta), 0) from casino_ledger where user_id in (${ids}) and game = 'race') - (select coalesce(sum(payout - bet + coalesce((state->>'bonus')::bigint, 0)), 0) from casino_rounds where user_id in (${ids}) and game = 'race')`);
  }
  if (GAMES.includes('holdem')) await none('hold\'em is not zero-sum', `select coalesce(sum(delta), 0) from ${led} and game = 'holdem'`);
  for (const p of P.filter(x => x.room !== 'hop')) {
    const row = `from ${led.replace(/user_id in \([^)]*\)/, `user_id = '${p.id}'`)}`, lo = BET[p.room][0], pct = { vegas: 1, evil: -1, high: 1 }[p.room] || 0;
    await none(`${p.room}: moved to another room`, `select count(*) from casino_wallets where user_id = '${p.id}' and room <> '${p.room}'`);
    await none(`${p.room}: bets outside its own limits`, `select count(*) ${row} and delta < 0 and not coalesce(note ? 'what', false) and ((game = 'blackjack' and note->>'kind' = 'bet') or game = 'race')
      and (-delta < ${lo}${p.room === 'main' ? ' or -delta > 50000' : ''})`);
    await none(`${p.room}: another room's odds`, `select count(*) ${row} and note ? 'diamond_bonus' and (note->>'room' <> '${p.room}' or sign((note->>'diamond_bonus')::numeric) <> ${pct})`);
    await none(`${p.room}: hold'em buy-ins outside 400 to 10,000`, `select count(*) ${row} and game = 'holdem' and delta < -10000`);
  }
  const total1 = await N(`select sum(balance) from casino_wallets where user_id in (${ids})`);
  const rounds = await psql(`select string_agg(game || ' ' || n, ', ' order by game) from (select game, sum(hand_no) n from casino_tables where id in (${mine}) group by game) q`);
  if (/\b0\b/.test(rounds)) problem(`a game never got a round in: ${rounds}`);
  log(`  ${P.length} players: ${rounds} rounds (tables since the start), ${moves} turns, total ${total0} -> ${total1}`);
}

// the lite stack drops idle keep-alive sockets: a reset there means the request was never read
const again = async f => { for (let i = 0; ; i++) try { return await f(); } catch (e) { if (i > 3 || e.cause?.code !== 'ECONNRESET') throw e; } };
let failed = 0;
try {
  const P = [];
  for (let i = 1; i <= Math.max(...SIZES); i++) {
    const u = await again(() => makeUser(cfg, i)), p = { ...u, s: await again(() => session(cfg, u)) };
    await again(() => rpc(p, 'casino_enter'));
    P.push(p);
  }
  await enterRooms(P);
  for (const n of SIZES) await group(P.slice(0, n));
  failed = problems.size;
  for (const [m, n] of problems) log('  !!', n, 'x', m);
  log(failed ? 'FAIL' : 'PASS', `mp-fuzz ${GAME}, seed ${seed0}:`, Object.entries(stats).map(([k, n]) => `${k.replace('casino_', '')} ${n}`).join(', '));
} finally { log(await cleanup(cfg)); }
process.exit(failed ? 1 : 0);
