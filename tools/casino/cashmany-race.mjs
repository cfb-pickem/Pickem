// tools/casino/cashmany-race.mjs: several cash outs at once, racing everything else that can close a ticket.
// LOCAL ONLY, on a throwaway stack: source /tmp/czlite/<port>/env.sh; node tools/casino/cashmany-race.mjs [rounds]
// Every round 20 open tickets (12 on games, 4 parlays, 4 on the big board). Then at once: two phones sending the same list
// with the same keys (a double tap), a third with keys of its own, the prices coming in (they decide), and two settlers
// ending half of the games and one question. One payout per ticket, wallet = ledger = payouts, nobody deadlocked.
import { spawn, execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
const url = process.env.CASINO_PG_URL || ''; if (!/127\.0\.0\.1:18\d\d\d\//.test(url)) { console.error('local lite stack only'); process.exit(2); }
const ROUNDS = Number(process.argv[2] || 40), L = '11111111-1111-1111-1111-111111111111', G = 991000;
const args = [url, '-v', 'ON_ERROR_STOP=0', '-q', '-tA'], sql = q => execFileSync('psql', args, { input: q, encoding: 'utf8' }).trim();
const session = () => { const p = spawn('psql', args); let buf = '', errs = ''; const waits = []; p.stderr.on('data', d => { errs += d; });
  p.stdout.on('data', d => { buf += d; let i; while ((i = buf.indexOf('~done~\n')) >= 0) { waits.shift()?.(buf.slice(0, i)); buf = buf.slice(i + 7); } });
  return { run: q => new Promise(r => { waits.push(r); p.stdin.write(`${q}\n\\echo ~done~\n`); }), end: () => p.stdin.end(), errs: () => errs }; };
const S = Array.from({ length: 7 }, session), seq = (n, f) => Array.from({ length: n }, (_, i) => f(i));
// no wait at all here: a list asked now is decided by the next prices, so asking, paying and settling really meet
sql(`delete from casino_mkt_asks where market_id like 'r_'; delete from casino_mkt_tickets where market_id like 'r_'; delete from casino_sports_tickets where id between 7000000 and 7999999; delete from casino_ledger where game = 'sportsbook';
  delete from casino_cash_prices where game_id between ${G} and ${G + 11}; delete from casino_sports_games where id between ${G} and ${G + 11};
  insert into auth.users (id) values ('${L}') on conflict do nothing; insert into casino_wallets (user_id, balance) values ('${L}', 0) on conflict do nothing;
  update casino_sports_cfg set enabled = true, live_enabled = true, live_delay = 0; update casino_cash_cfg set enabled = true; update casino_mkt_cfg set enabled = true, delay = 0;
  insert into casino_mkt_cats (key, label, sort, active) values ('zz', 'zz', 99, true) on conflict do nothing;
  select casino_mkt_push('${JSON.stringify({ catalog: seq(4, i => ({ id: `r${i}`, event: `R${i}`, title: 'E', cat: 'zz', rank: 1, cond: `c${i}`, token: `t${i}`, question: 'Q', label: '', side0: 'Yes', side1: 'No', rule: 'r', ends: new Date(Date.now() + 9e9).toISOString(), starts: null, order: 1, one: false })) })}');`);
const push = `select casino_cash_push('${JSON.stringify({ rows: seq(12, g => ({ g: String(G + g), m: 'ml', p: 'home', l: null, age: 0, win: 0.6, safe: 0.6, home_id: `h${g}`, home: 50, away: 40 })) })}');`;
const books = `select casino_mkt_push('${JSON.stringify({ prices: seq(4, i => ({ id: `r${i}`, age: 0, bid: 0.5, ask: 0.51, listed: true })) })}');`;
const seen = {}; let bad = 0;
for (let n = 0; n < ROUNDS; n++) {
  const id = 7e6 + n * 100, ids = seq(16, i => id + i), mk = seq(4, i => id + 50 + i), kind = ['won', 'lost', 'off', 'corrected'][n % 4];
  sql(`delete from casino_sports_tickets where user_id = '${L}'; delete from casino_mkt_asks where user_id = '${L}'; delete from casino_mkt_tickets where user_id = '${L}'; delete from casino_ledger where user_id = '${L}'; delete from casino_cash_prices;
    update casino_wallets set balance = 100000 where user_id = '${L}'; update casino_mkt_markets set result = null, result_since = null, result_ok_at = null where id like 'r_';
    insert into casino_sports_games (id, league, day, start_at, status, home_id, away_id, home, away, home_abbr, away_abbr, home_score, away_score, read_at)
      select ${G} + i, 'nba', current_date, now() - interval '1 hour', 'in', 'h' || i, 'a' || i, 'Home', 'Away', 'H', 'A', 50, 40, now() from generate_series(0, 11) i
      on conflict (id) do update set status = 'in', home_score = 50, away_score = 40, result_since = null, result_ok_at = null;
    insert into casino_sports_tickets (id, user_id, key, stake, pays, placed_at) select ${id} + i, '${L}', gen_random_uuid(), 1000, case when i < 12 then 2000 else 4000 end, now() - interval '50 minutes' from generate_series(0, 15) i;
    insert into casino_sports_legs (ticket_id, game_id, market, pick, price, kickoff, home_id, away_id)
      select ${id} + i, ${G} + g, 'ml', 'home', 100, now() - interval '1 hour', 'h' || g, 'a' || g from generate_series(0, 15) i, lateral unnest(case when i < 12 then array[i] else array[i - 12, i - 6] end) g;
    insert into casino_mkt_tickets (id, user_id, key, event_id, market_id, side, price, mid, stake, pays, worth, placed_at, title, question, label, side_name, rule, ends, cond, token)
      select ${id} + 50 + i, '${L}', gen_random_uuid(), 'R' || i, 'r' || i, 0, 100, .5, 1000, 2000, 1000, now(), 'E', 'Q', '', 'Yes', 'r', now() + interval '40 days', 'c' || i, 't' || i from generate_series(0, 3) i;
    ${push} ${books}`);
  const list = key => JSON.stringify([...ids.map((t, i) => ({ ticket: t, amount: i < 12 ? 1100 : 1300, key: key(i), board: false })), ...mk.map((t, i) => ({ ticket: t, amount: 960, key: key(20 + i), board: true }))].sort(() => Math.random() - 0.5));
  const keys = seq(24, () => randomUUID()), same = list(i => keys[i]), other = list(() => randomUUID());
  const many = l => `begin; select set_config('request.jwt.claims', '{"sub":"${L}","role":"authenticated"}', true); set local role authenticated; select casino_cash_many('${l}'); commit;`;
  const final = { won: `status = 'final', home_score = 99`, lost: `status = 'final', home_score = 1`, off: `status = 'off'`, corrected: `status = 'final', home_score = 99` }[kind];
  const over = `update casino_sports_games set ${final}, result_since = now() - interval '5 minutes', result_ok_at = now() - interval '4 minutes' where id between ${G} and ${G + 5};`;
  const w = (s = 0.03) => `select pg_sleep(${(Math.random() * s).toFixed(4)});`;
  await Promise.all([S[0].run(`${w()} ${many(same)} ${w()} ${many(same)}`), S[1].run(`${w()} ${many(same)}`), S[2].run(`${w()} ${many(other)}`),
    S[3].run(`${w()} ${push} ${w()} ${push} ${w()} ${push} ${push}`), S[4].run(`${w()} ${books} ${w()} ${books} ${books}`),
    S[5].run(`${w(0.05)} ${over} select casino_sports_settle(); ${kind === 'corrected' ? `update casino_sports_games set home_score = 1 where id = ${G};` : ''} select casino_sports_settle();`),
    S[6].run(`${w()} select casino_sports_settle(); update casino_mkt_markets set result = ${n % 2}, result_since = now() - interval '1 hour', result_ok_at = now() where id = 'r0'; select casino_mkt_settle(); select casino_sports_settle();`)]);
  // what's still on once everybody is quiet: the last prices, then both settlers
  sql(`${push} ${books} select casino_sports_settle(); select casino_mkt_settle();`);
  const r = JSON.parse(sql(`with t as (select id::text as id, status, payout from casino_sports_tickets where user_id = '${L}' union all select 'm' || id, status, payout from casino_mkt_tickets where user_id = '${L}'),
    c as (select note->>'ticket' as id, sum(delta) as got, count(*) as n from casino_ledger where user_id = '${L}' and game = 'sportsbook' and delta > 0 group by 1)
    select json_build_object('balance', (select balance from casino_wallets where user_id = '${L}'), 'owed', (select sum(payout) from t), 'net', (select coalesce(sum(delta), 0) from casino_ledger where user_id = '${L}'),
      'off', (select count(*) from t full join c using (id) where coalesce(c.got, 0) <> coalesce(t.payout, 0) or c.n > 1), 'waiting', (select count(*) from casino_cash_asks where user_id = '${L}' and decided_at is null) + (select count(*) from casino_mkt_asks where user_id = '${L}' and decided_at is null),
      'odd', (select count(*) from casino_cash_asks a join casino_sports_tickets k on k.id = a.ticket_id where k.user_id = '${L}' and a.outcome = 'paid' and (k.status <> 'cashed' or k.payout <> a.amount)), 'st', (select json_object_agg(status, n) from (select status, count(*) as n from t group by 1) z), 'wrong', (casino_cash_health()->>'wrong')::int)`));
  const good = Number(r.balance) === 100000 + Number(r.owed) && Number(r.net) === Number(r.owed) && !r.off && !r.odd && !r.wrong && !r.waiting;
  if (!good) { bad++; console.log('FAIL', kind, JSON.stringify(r)); }
  for (const [k, c] of Object.entries(r.st)) seen[k] = (seen[k] || 0) + c;
}
S.forEach(s => s.end()); await new Promise(r => setTimeout(r, 300));
const e = S.map(s => s.errs()).join('').split('\n').filter(x => /ERROR|WARNING|deadlock/i.test(x));
console.log(`${ROUNDS} rounds of 20 tickets:`, JSON.stringify(seen), e.length ? `${e.length} errors: ${[...new Set(e)].slice(0, 4).join(' | ')}` : 'no database errors');
if (!(seen.cashed > ROUNDS && seen.sold && seen.won && seen.lost)) { bad++; console.log('FAIL not a race: too little was cashed out or settled'); }
console.log(bad || e.length ? 'FAIL' : 'PASS one payout per ticket, to the Buck'); process.exit(bad || e.length ? 1 : 0);
