// Shared roulette vectors: legal bets of every kind on both wheels, settled on
// chosen pockets by the JS; the SQL settles the same spins. Plus illegal bets
// that both sides must refuse.
import { WHEELS, PAYS, settle, coverage, DZ } from '../../../js/casino/rouletteLogic.js';
import { rng } from '../rtp/modifier.mjs';

const LEGAL = {
  european: [
    { kind: 'straight', nums: [0] }, { kind: 'straight', nums: [17] }, { kind: 'split', nums: [0, 2] },
    { kind: 'split', nums: [14, 17] }, { kind: 'split', nums: [20, 21] }, { kind: 'street', nums: [31, 32, 33] },
    { kind: 'trio', nums: [0, 2, 3] }, { kind: 'corner', nums: [8, 9, 11, 12] }, { kind: 'first_four' },
    { kind: 'sixline', nums: [13, 14, 15, 16, 17, 18] }, { kind: 'dozen', n: 3 }, { kind: 'column', n: 2 },
    { kind: 'red' }, { kind: 'black' }, { kind: 'odd' }, { kind: 'even' }, { kind: 'low' }, { kind: 'high' },
  ],
  american: [
    { kind: 'straight', nums: [DZ] }, { kind: 'straight', nums: [36] }, { kind: 'split', nums: [0, DZ] },
    { kind: 'split', nums: [DZ, 3] }, { kind: 'split', nums: [1, 4] }, { kind: 'street', nums: [1, 2, 3] },
    { kind: 'trio', nums: [0, DZ, 2] }, { kind: 'corner', nums: [1, 2, 4, 5] }, { kind: 'basket' },
    { kind: 'sixline', nums: [31, 32, 33, 34, 35, 36] }, { kind: 'dozen', n: 1 }, { kind: 'column', n: 3 },
    { kind: 'red' }, { kind: 'black' }, { kind: 'odd' }, { kind: 'even' }, { kind: 'low' }, { kind: 'high' },
  ],
};
export const ILLEGAL = [
  ['european', { kind: 'straight', nums: [DZ], amount: 5 }],
  ['european', { kind: 'split', nums: [3, 4], amount: 5 }],
  ['european', { kind: 'split', nums: [1, 5], amount: 5 }],
  ['european', { kind: 'corner', nums: [3, 4, 6, 7], amount: 5 }],
  ['european', { kind: 'street', nums: [2, 3, 4], amount: 5 }],
  ['european', { kind: 'basket', amount: 5 }],
  ['american', { kind: 'first_four', amount: 5 }],
  ['american', { kind: 'sixline', nums: [2, 3, 4, 5, 6, 7], amount: 5 }],
  ['american', { kind: 'dozen', n: 4, amount: 5 }],
  ['american', { kind: 'straight', nums: [38], amount: 5 }],
  ['american', { kind: 'red', amount: 0 }],
  ['american', { kind: 'red', amount: -5 }],
  ['american', { kind: 'red', amount: 2.5 }],
  ['american', { kind: 'magic', amount: 5 }],
  ['american', { kind: 'split', nums: [1, 1], amount: 5 }],
  ['european', { kind: 'red', amount: 5, pocket: 1 }],                // the page can't pick the pocket
  ['european', { kind: 'red', amount: 5, payout: 500 }],
];

export function rescore(v) {
  return settle(v.wheel, v.bets, v.pocket);
}

export function build(seed = 5) {
  const R = rng(seed); const out = [];
  for (const wheel of Object.keys(WHEELS)) {
    for (const b of LEGAL[wheel]) {
      const cov = coverage(wheel, b);
      // one pocket inside, one outside
      const inside = cov[Math.floor(R() * cov.length)];
      let outside = 0; do { outside = Math.floor(R() * WHEELS[wheel].pockets); } while (cov.includes(outside));
      for (const pocket of [inside, outside]) {
        const v = { wheel, pocket, bets: [{ ...b, amount: 7 }] };
        out.push({ ...v, ...rescore(v) });
      }
    }
    for (let i = 0; i < 40; i++) {
      const k = 1 + Math.floor(R() * 8);
      const bets = Array.from({ length: k }, () => ({ ...LEGAL[wheel][Math.floor(R() * LEGAL[wheel].length)], amount: 1 + Math.floor(R() * 500) }));
      const v = { wheel, pocket: Math.floor(R() * WHEELS[wheel].pockets), bets };
      out.push({ ...v, ...rescore(v) });
    }
  }
  return out;
}

export const sql = json => `
insert into public.casino_wallets (user_id, balance) values ('44444444-4444-4444-4444-444444444444', 0);
select public.casino_apply('44444444-4444-4444-4444-444444444444', 'test', 10000000000, null);
do $$
declare v jsonb; r jsonb; i int := 0; uid uuid := '44444444-4444-4444-4444-444444444444'; b0 bigint; b1 bigint;
begin
  for v in select x from jsonb_array_elements($vectors$${json}$vectors$::jsonb) x loop
    i := i + 1;
    select balance into b0 from public.casino_wallets where user_id = uid;
    r := public.casino_roulette_resolve(uid, v->>'wheel', v->'bets', (v->>'pocket')::int);
    perform pg_temp.check((r->>'total')::bigint = (v->>'total')::bigint, format('#%s total', i));
    perform pg_temp.check((r->>'payout')::bigint = (v->>'payout')::bigint, format('#%s payout sql %s js %s', i, r->>'payout', v->>'payout'));
    perform pg_temp.check(jsonb_array_length(r->'wins') = jsonb_array_length(v->'wins'), format('#%s wins', i));
    select balance into b1 from public.casino_wallets where user_id = uid;
    perform pg_temp.check(b1 - b0 = (v->>'payout')::bigint - (v->>'total')::bigint, format('#%s wallet', i));
  end loop;
  perform pg_temp.check(i > 100, 'vectors present');
end $$;
-- illegal bets: refused, nothing moves
do $$
declare v jsonb; uid uuid := '44444444-4444-4444-4444-444444444444'; b0 bigint; n0 bigint; ok boolean;
begin
  select balance into b0 from public.casino_wallets where user_id = uid;
  select count(*) into n0 from public.casino_ledger where user_id = uid;
  for v in select x from jsonb_array_elements($illegal$${JSON.stringify(ILLEGAL)}$illegal$::jsonb) x loop
    ok := false;
    begin
      perform public.casino_roulette_resolve(uid, v->>0, jsonb_build_array(v->1), 0);
    exception when others then ok := sqlerrm like 'casino:%';
    end;
    perform pg_temp.check(ok, format('refused %s', v));
  end loop;
  perform pg_temp.check((select balance from public.casino_wallets where user_id = uid) = b0, 'nothing moved');
  perform pg_temp.check((select count(*) from public.casino_ledger where user_id = uid) = n0, 'no ledger rows');
end $$;
`;
