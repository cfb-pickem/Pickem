// Shared craps sessions: random legal wagers and stacked dice; the JS plays
// them out, the SQL replays every step through casino_craps_resolve and must
// return the same chips, move the same point and leave the same felt.
import { newTable, addBet, roll, riding, POINTS } from '../../../js/casino/crapsLogic.js';
import { rng } from '../rtp/modifier.mjs';

const KINDS = ['pass', 'dont', 'come', 'dcome', 'place', 'field', 'hard', 'any7', 'anycraps', 'yo', 'aces', 'boxcars', 'acedeuce', 'odds'];

function randomWager(t, R) {
  const k = KINDS[Math.floor(R() * KINDS.length)];
  const amt = [5, 6, 10, 12, 30, 60][Math.floor(R() * 6)];
  if (k === 'place') return { kind: k, num: POINTS[Math.floor(R() * 6)], amount: amt };
  if (k === 'hard') return { kind: k, num: [4, 6, 8, 10][Math.floor(R() * 4)], amount: amt };
  if (k === 'odds') {
    const flats = t.bets.filter(b => ['pass', 'dont', 'come', 'dcome'].includes(b.k) && (b.k === 'pass' || b.k === 'dont' ? t.point != null : b.n != null));
    if (!flats.length) return null;
    const b = flats[Math.floor(R() * flats.length)];
    return { kind: 'odds', target: b.k, num: b.n ?? undefined, amount: amt };
  }
  return { kind: k, amount: amt };
}

export function replay(steps) {
  let t = newTable(); const out = [];
  for (const s of steps) {
    for (const w of s.bets) t = addBet(t, w);
    const r = roll(t, s.dice[0], s.dice[1]);
    t = r.table;
    out.push({ stake: r.stake, ret: r.ret, point: t.point, riding: riding(t), resolved: r.results.length });
  }
  return out;
}

export function build(seed = 3) {
  const R = rng(seed); const sessions = [];
  for (let sIdx = 0; sIdx < 60; sIdx++) {
    let t = newTable(); const steps = [];
    for (let i = 0; i < 25; i++) {
      const bets = [];
      const tries = 1 + Math.floor(R() * 4);
      for (let k = 0; k < tries; k++) {
        const w = randomWager(t, R);
        if (!w) continue;
        try { t = addBet(t, w); bets.push(w); } catch { /* illegal here: skip */ }
      }
      if (riding(t) === 0) { const w = { kind: 'pass', amount: 10 }; try { t = addBet(t, w); bets.push(w); } catch { t = addBet(t, { kind: 'field', amount: 5 }); bets.push({ kind: 'field', amount: 5 }); } }
      const dice = [1 + Math.floor(R() * 6), 1 + Math.floor(R() * 6)];
      t = roll(t, dice[0], dice[1]).table;
      steps.push({ bets, dice });
    }
    sessions.push({ steps, expect: replay(steps) });
  }
  return sessions;
}

export const ILLEGAL = [
  [[], { kind: 'come', amount: 5 }],                                  // no point
  [[], { kind: 'odds', target: 'pass', amount: 5 }],                  // no point
  [[], { kind: 'place', num: 7, amount: 5 }],
  [[], { kind: 'place', num: 6, amount: 5 }],                         // 6 places in sixes
  [[], { kind: 'hard', num: 5, amount: 5 }],
  [[], { kind: 'field', amount: 0 }],
  [[], { kind: 'field', amount: 1.5 }],
  [[], { kind: 'magic', amount: 5 }],
  [[], { kind: 'field', amount: 5, dice: [6, 6] }],                   // the page can't roll its own dice
  [[], { kind: 'field', amount: 5, payout: 500 }],
];

export const sql = json => `
insert into public.casino_wallets (user_id, balance) values ('44444444-4444-4444-4444-444444444444', 0);
select public.casino_apply('44444444-4444-4444-4444-444444444444', 'test', 1000000000, null);
do $$
declare s jsonb; st jsonb; e jsonb; r jsonb; i int := 0; j int; uid uuid := '44444444-4444-4444-4444-444444444444';
        b0 bigint; b1 bigint; newm bigint;
begin
  for s in select x from jsonb_array_elements($vectors$${json}$vectors$::jsonb) x loop
    i := i + 1; j := 0;
    for st, e in select a.x, b.y from jsonb_array_elements(s->'steps') with ordinality a(x, n)
                   join jsonb_array_elements(s->'expect') with ordinality b(y, n) using (n) order by n loop
      j := j + 1;
      select balance into b0 from public.casino_wallets where user_id = uid;
      select coalesce(sum((w->>'amount')::bigint), 0) into newm from jsonb_array_elements(st->'bets') w;
      r := public.casino_craps_resolve(uid, st->'bets', (st->'dice'->>0)::int, (st->'dice'->>1)::int);
      perform pg_temp.check((r->'last'->>'ret')::bigint = (e->>'ret')::bigint, format('s%s/%s ret sql %s js %s', i, j, r->'last'->>'ret', e->>'ret'));
      perform pg_temp.check((r->'last'->>'stake')::bigint = (e->>'stake')::bigint, format('s%s/%s stake', i, j));
      perform pg_temp.check(coalesce(r->>'point', '-') = coalesce(e->>'point', '-'), format('s%s/%s point %s vs %s', i, j, r->>'point', e->>'point'));
      perform pg_temp.check((r->>'riding')::bigint = (e->>'riding')::bigint, format('s%s/%s riding %s vs %s', i, j, r->>'riding', e->>'riding'));
      select balance into b1 from public.casino_wallets where user_id = uid;
      perform pg_temp.check(b1 - b0 = (e->>'ret')::bigint - newm, format('s%s/%s wallet', i, j));
      perform pg_temp.check(public.casino_riding(uid) = (e->>'riding')::bigint, format('s%s/%s casino_riding', i, j));
    end loop;
    -- clear the felt for the next session (take everything down that can come down, then roll it out)
    for e in select x from jsonb_array_elements((select state->'bets' from public.casino_rounds
                where user_id = uid and game = 'craps' and status = 'open')) x loop
      if e->>'k' in ('place', 'hard') then perform public.casino_craps_down(uid, e->>'k', (e->>'n')::int); end if;
    end loop;
    while exists (select 1 from public.casino_rounds where user_id = uid and game = 'craps' and status = 'open') loop
      perform public.casino_craps_resolve(uid, '[{"kind": "field", "amount": 5}]'::jsonb, 3, 4);
    end loop;
  end loop;
  perform pg_temp.check(i >= 50, 'sessions present');
end $$;
do $$
declare v jsonb; uid uuid := '44444444-4444-4444-4444-444444444444'; b0 bigint; ok boolean;
begin
  select balance into b0 from public.casino_wallets where user_id = uid;
  for v in select x from jsonb_array_elements($illegal$${JSON.stringify(ILLEGAL)}$illegal$::jsonb) x loop
    ok := false;
    begin perform public.casino_craps_resolve(uid, jsonb_build_array(v->1), 3, 3);
    exception when others then ok := sqlerrm like 'casino:%'; end;
    perform pg_temp.check(ok, format('refused %s', v));
  end loop;
  perform pg_temp.check((select balance from public.casino_wallets where user_id = uid) = b0, 'nothing moved');
end $$;
`;
