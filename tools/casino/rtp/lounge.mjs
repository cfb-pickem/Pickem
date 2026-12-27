// tools/casino/rtp/lounge.mjs: what The Drop and Moonshot really give back, against what the page says. LOCAL ONLY, about a minute.
//   source /tmp/czlite/PORT/env.sh; node tools/casino/rtp/lounge.mjs
// Plays with the database's own functions and its own random numbers, twice over: many draws through the pay tables, and whole
// rounds with real bets, where the wallet is what's counted. Everything is rolled back. Fails if anything is more than 4 standard
// errors from the page's number, or if the page's tables and the database's differ.
import { spawn } from 'node:child_process';
import * as D from '../../../js/casino/dropLogic.js';
import * as R from '../../../js/casino/rocketLogic.js';
const PG = process.env.CASINO_PG; if (!/127\.0\.0\.1/.test(PG)) throw new Error('local only');
const sql = q => new Promise((ok, no) => { const c = spawn('psql', [PG, '-qAt', '-v', 'ON_ERROR_STOP=1']); let t = '', e = ''; c.stdout.on('data', x => { t += x; }); c.stderr.on('data', x => { e += x; });
  c.on('close', code => (code ? no(new Error(e)) : ok(t.trim().split('\n').filter(Boolean)))); c.stdin.end(q); });
const pct = x => `${(100 * x).toFixed(2)}%`;
let bad = 0;
const row = (what, n, mean, sd, want) => { const se = sd / Math.sqrt(n), off = Math.abs(mean - want) > 4 * se + 0.0002; if (off) bad++;
  console.log(`${off ? 'FAIL' : 'PASS'} ${what.padEnd(52)} gave back ${pct(mean).padStart(7)} (+-${pct(se)})  the page says ${pct(want)}  over ${Number(n).toLocaleString('en-US')}`); };
const same = (a, b, what) => { const ok = JSON.stringify(a) === JSON.stringify(b); if (!ok) bad++; console.log(ok ? 'PASS' : 'FAIL', what); };

// the same tables and the same clock on both sides
same((await sql("select array_to_json(casino_plinko_pays(r)) from unnest(array['low', 'medium', 'high']) r")).map(x => JSON.parse(x)), ['low', 'medium', 'high'].map(r => D.PAYS[r]), 'the page and the database pay the same slots');
const secs = Array.from({ length: 4300 }, (_, i) => i / 100);
same((await sql('select casino_rocket_height(i / 100.0) from generate_series(0, 4299) i')).map(Number), secs.map(R.height), 'and the rocket is at the same height at the same second, all the way up');

const DRAWS = 700_000, ROUNDS = 600, OUTS = [101, 150, 200, 500, 2500];
const player = "'a0000000-0000-0000-0000-000000000008'::uuid";
const fund = `insert into casino_wallets (user_id, balance) values (${player}, 0) on conflict do nothing; select setval('casino_ledger_id_seq', (select last_value from casino_ledger_id_seq)) where false; do $f$ begin perform casino_apply(${player}, 'test', 100000000000, null); end $f$;`;
await Promise.all([
  ...['low', 'medium', 'high'].map(async risk => {
    const [r] = await sql(`select count(*), avg(x), stddev(x) from (select (casino_plinko_pays('${risk}'))[abs(length(replace(p::bit(12)::text, '0', '')) - 6) + 1] / 100.0 as x from (select casino_rand_int(4096) as p from generate_series(1, ${DRAWS})) q) z`);
    row(`The Drop, ${risk}, one ball at a time`, ...r.split('|').map(Number), D.rtp(risk));
  }),
  (async () => {
    const r = await sql(`create temp table d as select casino_rocket_crash(casino_rand_int(10000000)) as c from generate_series(1, ${DRAWS}); ${OUTS.concat(R.MOON).map(x => `select ${x}, count(*), avg(case when c >= ${x} then ${x / 100} else 0 end), stddev(case when c >= ${x} then ${x / 100} else 0 end) from d;`).join('')}`);
    for (const l of r) { const [x, ...a] = l.split('|').map(Number); row(`Moonshot, out at ${R.xText(x)}`, ...a, R.reach(x) * x / 100); }
  })(),
]);
// whole rounds, counted in the wallet
const [w] = await sql(`begin; ${fund}
  create temp table t (k text, bet numeric, paid numeric);
  do $$ declare r jsonb; g casino_rounds; b0 bigint; i int; k text; x int; begin
    foreach k in array array['low', 'medium', 'high'] loop for i in 1..${ROUNDS} loop
      select balance into b0 from casino_wallets where user_id = ${player};
      r := casino_plinko_resolve(${player}, 100, k, array(select casino_rand_int(4096) from generate_series(1, 10)));
      insert into t select 'drop ' || k, 1000, balance - b0 + 1000 from casino_wallets where user_id = ${player};
    end loop; end loop;
    foreach x in array array[150, 200, 1000] loop for i in 1..${ROUNDS} loop
      select balance into b0 from casino_wallets where user_id = ${player};
      -- odd flights get out by themselves at x, even ones by a tap that arrives as the rocket gets there
      g := casino_rocket_start(${player}, 100, case when i % 2 = 1 then x end, casino_rand_int(10000000));
      g := casino_rocket_settle(g, (g.state->>'lift')::timestamptz + make_interval(secs => casino_rocket_secs(x) + 0.0005), i % 2 = 0);
      if g.status = 'open' then raise exception 'still flying at %', x; end if;
      insert into t select 'rocket ' || x, 100, balance - b0 + 100 from casino_wallets where user_id = ${player};
    end loop; end loop;
  end $$;
  select json_agg(json_build_array(k, n, m, s)) from (select k, count(*) as n, avg(paid / bet) as m, stddev(paid / bet) as s from t group by k order by k) q; rollback;`);
for (const [k, n, m, s] of JSON.parse(w)) row(`whole rounds, ${k.replace('rocket', 'Moonshot out at').replace(/(\d+)$/, x => R.xText(x))}`, n, m, s, k.startsWith('drop') ? D.rtp(k.slice(5)) : 0.96);
console.log(bad ? `${bad} FAILED` : 'lounge odds: all as shown'); process.exit(bad ? 1 : 0);
