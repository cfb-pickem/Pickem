// tools/casino/cashout-race.mjs: a cash out racing everything else that can close a ticket, with real sessions side by side.
// LOCAL ONLY, on a throwaway stack: source /tmp/czlite/<port>/env.sh; node tools/casino/cashout-race.mjs [rounds]
// Every round: tickets waiting to be cashed out, then at once: the program's pushes, the settler (the bet won, lost, was
// called off, or its result was corrected), and both phones asking again. One payout per ticket, to the Buck.
import { spawn, execFileSync } from 'node:child_process';
const url = process.env.CASINO_PG_URL || ''; if (!/127\.0\.0\.1:18\d\d\d\//.test(url)) { console.error('local lite stack only'); process.exit(2); }
const ROUNDS = Number(process.argv[2] || 30), T = 8, L = '11111111-1111-1111-1111-111111111111', G = 990001;
const args = [url, '-v', 'ON_ERROR_STOP=0', '-q', '-tA'], sql = q => execFileSync('psql', [...args, '-c', q], { encoding: 'utf8' }).trim();
// long-lived sessions: a race needs everybody already connected
const session = () => { const p = spawn('psql', args); let buf = '', errs = ''; const waits = []; p.stderr.on('data', d => { errs += d; });
  p.stdout.on('data', d => { buf += d; let i; while ((i = buf.indexOf('~done~\n')) >= 0) { waits.shift()?.(buf.slice(0, i)); buf = buf.slice(i + 7); } });
  return { run: q => new Promise(r => { waits.push(r); p.stdin.write(`${q}\n\\echo ~done~\n`); }), end: () => p.stdin.end(), errs: () => errs }; };
const S = Array.from({ length: 6 }, session);
sql(`insert into auth.users (id) values ('${L}') on conflict do nothing; insert into casino_wallets (user_id, balance) values ('${L}', 0) on conflict do nothing;
  update casino_sports_cfg set enabled = true, live_enabled = true, live_delay = 8; update casino_cash_cfg set enabled = true`);
const push = p => `select casino_cash_push('{"rows": [{"g": "${G}", "m": "ml", "p": "home", "l": null, "age": 0, "win": ${p}, "safe": ${p}, "home_id": "hh", "home": 50, "away": 40}]}');`;
const seen = {}; let bad = 0;
for (let n = 0; n < ROUNDS; n++) {
  const kind = ['won', 'lost', 'off', 'corrected'][n % 4], ids = Array.from({ length: T }, (_, i) => 5e6 + n * 100 + i);
  sql(`delete from casino_sports_tickets where user_id = '${L}'; delete from casino_ledger where user_id = '${L}'; delete from casino_cash_prices; update casino_wallets set balance = 100000 where user_id = '${L}';
    insert into casino_sports_games (id, league, day, start_at, status, home_id, away_id, home, away, home_abbr, away_abbr, home_score, away_score, read_at)
      values (${G}, 'nba', current_date, now() - interval '1 hour', 'in', 'hh', 'aa', 'Home', 'Away', 'H', 'A', 50, 40, now())
      on conflict (id) do update set status = 'in', home_score = 50, away_score = 40, result_since = null, result_ok_at = null;
    insert into casino_sports_tickets (id, user_id, key, stake, pays, placed_at) select i, '${L}', gen_random_uuid(), 1000, 2000, now() - interval '50 minutes' from unnest(array[${ids}]) i;
    insert into casino_sports_legs (ticket_id, game_id, market, pick, price, kickoff, home_id, away_id) select i, ${G}, 'ml', 'home', 100, now() - interval '1 hour', 'hh', 'aa' from unnest(array[${ids}]) i;
    ${push(0.6)}
    insert into casino_cash_asks (user_id, key, ticket_id, amount, scores, asked_at) select '${L}', gen_random_uuid(), i, 1160, '{}', now() - interval '9 seconds' from unnest(array[${ids}]) i`);
  const final = { won: `status = 'final', home_score = 99`, lost: `status = 'final', home_score = 1`, off: `status = 'off'`, corrected: `status = 'final', home_score = 99` }[kind];
  // the game is over and confirmed at the very moment the waits end; the last good price is still fresh
  const over = `update casino_sports_games set ${final}, result_since = now() - interval '5 minutes', result_ok_at = now() - interval '4 minutes' where id = ${G};`;
  const fix = kind === 'corrected' ? `update casino_sports_games set home_score = 1 where id = ${G};` : '';
  const phone = Array.from({ length: 4 }, (_, i) => `begin; select set_config('request.jwt.claims', '{"sub":"${L}","role":"authenticated"}', true); set local role authenticated; select casino_cash_out(${ids[(i * 3 + n) % T]}, 1160, gen_random_uuid()); commit;`).join(' ');
  const w = (s = 0.02) => `select pg_sleep(${(Math.random() * s).toFixed(4)});`;
  await Promise.all([S[0].run(`${w()} ${push(0.6)} ${push(0.6)} ${push(0.6)}`), S[1].run(`${w(0.05)} ${over} select casino_sports_settle(); ${fix} select casino_sports_settle();`), S[2].run(`${w()} select casino_sports_settle(); select casino_sports_settle();`),
    S[3].run(`${w()} ${phone}`), S[4].run(`${w()} ${phone}`), S[5].run(`${w()} select casino_cash_decide(); ${push(0.6)} select casino_cash_decide();`)]);
  sql('select casino_sports_settle()');
  const [r] = JSON.parse(sql(`select json_agg(x) from (select w.balance, (select sum(delta) from casino_ledger where user_id = '${L}' and game = 'sportsbook') as net, (select count(*) from casino_ledger where user_id = '${L}' and game = 'sportsbook' and delta > 0) as credits,
    (select sum(payout) from casino_sports_tickets where user_id = '${L}') as owed, (select count(*) from casino_sports_tickets where user_id = '${L}' and payout > 0) as paying,
    (select json_object_agg(status, c) from (select status, count(*) c from casino_sports_tickets where user_id = '${L}' group by 1) z) as st,
    (select count(*) from casino_cash_asks a join casino_sports_tickets t on t.id = a.ticket_id where t.user_id = '${L}' and (a.outcome = 'paid') <> (t.status = 'cashed') and not (t.status = 'cashed' and a.outcome <> 'paid')) as odd,
    (casino_cash_health()->>'wrong')::int as wrong from casino_wallets w where w.user_id = '${L}') x`));
  const good = Number(r.balance) === 100000 + Number(r.owed) && Number(r.net || 0) === Number(r.owed) && Number(r.credits) === Number(r.paying) && !r.st.open && !r.odd && !r.wrong;
  if (!good) { bad++; console.log('FAIL', kind, JSON.stringify(r)); }
  for (const [k, c] of Object.entries(r.st)) seen[`${kind}: ${k}`] = (seen[`${kind}: ${k}`] || 0) + c;
}
S.forEach(s => s.end()); const e = S.map(s => s.errs()).join('').split('\n').filter(x => /ERROR|deadlock/i.test(x)); 
console.log(`${ROUNDS} rounds of ${T} tickets:`, JSON.stringify(seen), e.length ? `errors: ${[...new Set(e)].slice(0, 4).join(' | ')}` : 'no database errors');
console.log(bad || e.some(x => /deadlock/i.test(x)) ? 'FAIL' : 'PASS one payout per ticket, to the Buck'); process.exit(bad ? 1 : 0);
