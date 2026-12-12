// Shared slot vectors: JS scores them, the SQL test replays the same stops.
//   node tools/casino/vectors/machines.mjs > tools/casino/vectors/machines.json
import { MACHINES, playSpin, randomStops } from '../../../js/casino/machines.js';
import { rng } from '../rtp/modifier.mjs';

export function build(seed = 42) {
  const R = rng(seed); const out = [];
  for (const m of Object.values(MACHINES)) {
    const want = { plain: 40, trig: 6, crownMajor: 3, crownGrand: 2 };
    const take = (stops, bet, kind) => {
      const list = [stops];
      for (let i = 0; i < 400; i++) list.push(randomStops(m, R));
      for (const elig of [true, false]) {
        const r = playSpin(m, bet, list, { jpEligible: elig });
        out.push({ machine: m.id, kind, bet, eligible: elig, stops: list.slice(0, r.used).flat(),
          credits: r.credits, payout: r.payout, used: r.used, jackpot: r.jackpot ? r.jackpot.tier : null,
          base_credits: r.base.credits, lines: r.base.lines.map(l => [l.line, l.credits]) });
        if (kind === 'plain' || kind === 'trig') break;
      }
    };
    let n = 0;
    while (n < want.plain) { take(randomStops(m, R), [1, 7, 20, 100, 2500][n % 5], 'plain'); n++; }
    // free-spin triggers: search base stops that trigger
    n = 0;
    for (let guard = 0; n < want.trig && guard < 1e6; guard++) {
      const s = randomStops(m, R);
      if (m.scatter) {
        const r = playSpin(m, 1, [s, ...Array.from({ length: 300 }, () => randomStops(m, R))]);
        if (r.base.spins) { take(s, 40, 'trig'); n++; }
      } else break;
    }
    // crown lines: put crowns on the middle row of the first k reels
    const crownStop = (r) => { const st = m.reels[r]; const i = st.indexOf(m.crown.sym); return (i - 1 + st.length) % st.length; };
    for (const k of [m.crown.major, m.reels.length]) {
      for (let t = 0; t < 2; t++) {
        const s = randomStops(m, R);
        for (let r = 0; r < k; r++) s[r] = crownStop(r);
        take(s, 100, k === m.reels.length ? 'crownGrand' : 'crownMajor');
      }
    }
  }
  return out;
}
export const sql = json => `
-- Slot machines: every JS-scored spin replayed through casino_slot_play.
do $$
declare v jsonb; r jsonb; cfg jsonb; i int := 0; lw jsonb;
begin
  for v in select x from jsonb_array_elements($vectors$${json}$vectors$::jsonb) x loop
    i := i + 1;
    cfg := public.casino_slot_machines()->(v->>'machine');
    r := public.casino_slot_play(cfg, (v->>'bet')::bigint,
           array(select jsonb_array_elements_text(v->'stops')::int), (v->>'eligible')::boolean, false);
    perform pg_temp.check((r->>'credits')::bigint = (v->>'credits')::bigint,
      format('#%s %s credits sql %s js %s', i, v->>'machine', r->>'credits', v->>'credits'));
    perform pg_temp.check((r->>'payout')::bigint = (v->>'payout')::bigint, format('#%s payout', i));
    perform pg_temp.check((r->>'used')::int = (v->>'used')::int, format('#%s used', i));
    perform pg_temp.check(coalesce(r->'jackpot'->>'tier', '-') = coalesce(v->>'jackpot', '-'), format('#%s jackpot %s', i, r->'jackpot'));
    perform pg_temp.check((r->'base'->>'credits')::bigint = (v->>'base_credits')::bigint, format('#%s base credits', i));
    perform pg_temp.check(jsonb_array_length(r->'base'->'lines') = jsonb_array_length(v->'lines'), format('#%s line count', i));
    for lw in select x from jsonb_array_elements(v->'lines') x loop
      perform pg_temp.check(exists (select 1 from jsonb_array_elements(r->'base'->'lines') y
        where (y->>'line')::int = (lw->>0)::int and (y->>'credits')::bigint = (lw->>1)::bigint), format('#%s line %s', i, lw));
    end loop;
  end loop;
  perform pg_temp.check(i > 100, 'vectors present');
end $$;
`;

// JS side of the same check (tools/casino/vectors.test.mjs).
export function rescore(v) {
  const m = MACHINES[v.machine];
  const R = m.reels.length;
  const list = [];
  for (let i = 0; i < v.stops.length; i += R) list.push(v.stops.slice(i, i + R));
  const r = playSpin(m, v.bet, list, { jpEligible: v.eligible });
  return { credits: r.credits, payout: r.payout, used: r.used, jackpot: r.jackpot ? r.jackpot.tier : null,
    base_credits: r.base.credits, lines: r.base.lines.map(l => [l.line, l.credits]) };
}

if (import.meta.url === `file://${process.argv[1]}`) process.stdout.write(JSON.stringify(build()));
