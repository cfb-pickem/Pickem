// Shared blackjack rounds: random tables (solo and up to 4 seats), random bets
// and side bets, stacked shoes, random legal (and some illegal) actions, seats
// acting in turn (now and then one jumps the queue and is refused). The JS table
// engine (js/casino/blackjackLogic.js) plays them out; the SQL replays every step through casino_bj_place2 / casino_bj_move
// and must offer the same choices, raise the same errors, deal the same cards
// and pay the same chips.
import { dealTable, actSeat, allowedFor, seatActive, turnSeat } from '../../../js/casino/blackjackLogic.js';
import { shuffledShoe } from '../../../js/casino/bjRules.js';
import { rng } from '../rtp/modifier.mjs';

const ACTIONS = ['hit', 'stand', 'double', 'split', 'surrender', 'insurance', 'no_insurance', 'even_money'];
const WEIGHT = { hit: 30, stand: 30, double: 10, split: 60, surrender: 5, insurance: 30, no_insurance: 30, even_money: 30 };
const SHOE = 90;

function pick(R, opts) {
  const tot = opts.reduce((a, o) => a + WEIGHT[o], 0);
  let x = R() * tot;
  for (const o of opts) { x -= WEIGHT[o]; if (x < 0) return o; }
  return opts[opts.length - 1];
}

// Stack the deck now and then so the rare branches (ace up, pairs, blackjacks) get played.
// Deal order: seat cards 0..n-1, up n, second cards n+1..2n, hole 2n+1.
function stacked(R, n) {
  const d = shuffledShoe(R).slice(0, SHOE);
  const ten = () => 13 * Math.floor(R() * 4) + 9 + Math.floor(R() * 4);
  const k = R();
  if (k < 0.25) { d[0] = 13 * Math.floor(R() * 4); if (R() < 0.6) d[n + 1] = ten(); }          // seat 1 ace (blackjack)
  if (k >= 0.15 && k < 0.5) { d[n] = 13 * Math.floor(R() * 4); if (R() < 0.4) d[2 * n + 1] = ten(); } // ace up (dealer blackjack)
  if (k >= 0.5 && k < 0.6) { d[n] = ten(); if (R() < 0.5) d[2 * n + 1] = 13 * Math.floor(R() * 4); } // ten up, peek
  if (k >= 0.6 && k < 0.85) {                                                                           // seat 1 pair...
    d[n + 1] = (d[0] % 13) + 13 * Math.floor(R() * 4);
    if (R() < 0.6) for (let i = 2 * n + 2; i < 2 * n + 8; i++) d[i] = (d[0] % 13) + 13 * Math.floor(R() * 4); // ...more to re-split
  }
  return d;
}

export function playOut(r) {
  const t = dealTable(r.deck, r.bets.map((b, i) => ({ seat: i + 1, bet: b[0], pp: b[1], t3: b[2] })));
  const cost = r.bets.map(b => b[0] + b[1] + b[2]);
  const steps = [];
  for (const [seat, action] of r.actions) {
    const can = allowedFor(t, seat, 1e12);
    let err = null;
    try { cost[seat - 1] += actSeat(t, seat, action, 1e12).cost; } catch (e) { err = e.message; }
    steps.push({ can, err });
  }
  return {
    steps,
    phase: t.phase,
    dealer: t.dealer,
    seats: t.seats.map((s, i) => ({
      cards: s.hands.map(h => h.cards), results: s.hands.map(h => h.result), payouts: s.hands.map(h => h.payout),
      payout: s.payout, cost: cost[i], ins: s.ins, ins_payout: s.insPayout,
      pp: [s.sideRes.pp.key, s.sideRes.pp.payout], t3: [s.sideRes.t3.key, s.sideRes.t3.payout],
    })),
  };
}

function oneRound(R, n) {
  for (;;) {
    const seats = R() < 0.4 ? 1 : 1 + Math.floor(R() * 4);
    const solo = seats === 1 && R() < 0.7;
    const bets = Array.from({ length: seats }, () => {
      const b = [1, 2, 3, 25, 100, 101, 250, 1000][Math.floor(R() * 8)];
      const side = () => (R() < 0.35 ? Math.max(1, Math.floor(b * [1, 0.5, 0.1][Math.floor(R() * 3)])) : 0);
      return [b, side(), side()];
    });
    const deck = stacked(R, seats);
    let t;
    try { t = dealTable(deck, bets.map((b, i) => ({ seat: i + 1, bet: b[0], pp: b[1], t3: b[2] }))); } catch { continue; }
    const actions = [];
    try {
      let guard = 0;
      while (t.phase !== 'done' && guard++ < 60) {
        // insurance: anyone still to answer; playing: the seat whose turn it is,
        // and now and then someone else trying to jump the queue (refused)
        const live = t.seats.filter(s => (t.phase === 'insurance' ? s.ins === null
          : seatActive(s) !== null && (s.seat === turnSeat(t) || R() < 0.08)));
        const s = live[Math.floor(R() * live.length)];
        const can = allowedFor(t, s.seat, 1e12);
        let a;
        if (R() < 0.12) {
          a = ACTIONS[Math.floor(R() * ACTIONS.length)];              // anything, legal or not
          if (R() < 0.3) a = 'fold';
        } else {
          a = pick(R, ACTIONS.filter(x => can[x]));
        }
        actions.push([s.seat, a]);
        try { actSeat(t, s.seat, a, 1e12); } catch (e) { if (/shoe ran out/.test(e.message)) throw e; }
      }
      if (t.phase !== 'done') continue;
    } catch { continue; }
    const r = { n, solo, bets, deck, actions };
    r.expect = playOut(r);
    return r;
  }
}

export function build(seed = 21) {
  const R = rng(seed);
  return Array.from({ length: 150 }, (_, i) => oneRound(R, i + 1));
}

export const rescore = v => playOut(v);

export const sql = json => `
create or replace function pg_temp.u(i int) returns uuid language sql as $$
  select case i when 1 then '11111111-1111-1111-1111-111111111111'::uuid
                when 2 then '44444444-4444-4444-4444-444444444444'::uuid
                else ('a0000000-0000-0000-0000-00000000000' || to_hex(i + 4))::uuid end
$$;
do $$ begin
  for i in 1 .. 4 loop
    perform casino_test.as_user(pg_temp.u(i)); perform public.casino_enter();
    perform public.casino_apply(pg_temp.u(i), 'test', 1000000000, null);
  end loop;
end $$;
do $$
declare r jsonb; e jsonb; k int; i int; j int; tid bigint; v jsonb; s jsonb; a jsonb; st jsonb; uid uuid; err text;
        b0 bigint[]; can jsonb; nr int := 0; nerr int := 0; nsteps int := 0;
begin
  for r in select x from jsonb_array_elements($vectors$${json}$vectors$::jsonb) x loop
    nr := nr + 1; e := r->'expect'; k := jsonb_array_length(r->'bets');
    tid := null;
    if not (r->>'solo')::boolean then
      insert into public.casino_tables (game, private, max_seats) values ('blackjack', false, 6) returning id into tid;
    end if;
    b0 := '{}';
    for i in 1 .. k loop
      perform casino_test.as_user(pg_temp.u(i));
      tid := (public.casino_sit('blackjack', (r->>'solo')::boolean, tid)->>'table_id')::bigint;
      b0 := b0 || (select balance from public.casino_wallets where user_id = pg_temp.u(i));
    end loop;
    for i in 1 .. k loop
      v := public.casino_bj_place2(pg_temp.u(i), (r->'bets'->(i - 1)->>0)::bigint, (r->'bets'->(i - 1)->>1)::bigint,
                                   (r->'bets'->(i - 1)->>2)::bigint, public.casino_bj_ints(r->'deck'));
    end loop;
    j := 0;
    for a in select x from jsonb_array_elements(r->'actions') x loop
      j := j + 1; nsteps := nsteps + 1;
      st := e->'steps'->(j - 1);
      uid := pg_temp.u((a->>0)::int);
      v := public.casino_bj_view(tid, uid);
      can := (v->'can') - 'bet';
      perform pg_temp.check(can = st->'can', format('r%s step %s %s: can sql %s js %s', r->>'n', j, a, can, st->'can'));
      err := null;
      begin
        perform public.casino_bj_move(uid, a->>1);
      exception when raise_exception then err := sqlerrm;
      end;
      if err is not null then nerr := nerr + 1; end if;
      perform pg_temp.check(err is not distinct from st->>'err', format('r%s step %s %s: error sql %s js %s', r->>'n', j, a, err, st->>'err'));
    end loop;
    v := public.casino_bj_view(tid, pg_temp.u(1));
    perform pg_temp.check(v->>'phase' = case when (r->>'solo')::boolean then 'betting' else 'done' end, format('r%s phase %s', r->>'n', v->>'phase'));
    perform pg_temp.check(v->'dealer'->'cards' = e->'dealer', format('r%s dealer sql %s js %s', r->>'n', v->'dealer'->'cards', e->'dealer'));
    for i in 1 .. k loop
      select x into s from jsonb_array_elements(v->'seats') x where (x->>'seat')::int = i;
      st := e->'seats'->(i - 1);
      uid := pg_temp.u(i);
      perform pg_temp.check((select jsonb_agg(h->'cards') from jsonb_array_elements(s->'hands') h) = st->'cards',
        format('r%s seat %s cards sql %s js %s', r->>'n', i, (select jsonb_agg(h->'cards') from jsonb_array_elements(s->'hands') h), st->'cards'));
      perform pg_temp.check((select jsonb_agg(h->'result') from jsonb_array_elements(s->'hands') h) = st->'results',
        format('r%s seat %s results sql %s js %s', r->>'n', i, (select jsonb_agg(h->'result') from jsonb_array_elements(s->'hands') h), st->'results'));
      perform pg_temp.check((select jsonb_agg(h->'payout') from jsonb_array_elements(s->'hands') h) = st->'payouts', format('r%s seat %s payouts', r->>'n', i));
      perform pg_temp.check(s->'payout' = st->'payout', format('r%s seat %s payout sql %s js %s', r->>'n', i, s->'payout', st->'payout'));
      perform pg_temp.check(s->'insurance' = st->'ins' and s->'ins_payout' = st->'ins_payout', format('r%s seat %s insurance', r->>'n', i));
      perform pg_temp.check(jsonb_build_array(s->'side_res'->'pp'->'key', s->'side_res'->'pp'->'payout') = st->'pp'
        and jsonb_build_array(s->'side_res'->'t3'->'key', s->'side_res'->'t3'->'payout') = st->'t3',
        format('r%s seat %s sides sql %s js %s %s', r->>'n', i, s->'side_res', st->'pp', st->'t3'));
      perform pg_temp.check((select balance from public.casino_wallets where user_id = uid) = b0[i] - (st->>'cost')::bigint + (st->>'payout')::bigint,
        format('r%s seat %s wallet', r->>'n', i));
      perform pg_temp.check(public.casino_riding(uid) = 0, format('r%s seat %s nothing riding', r->>'n', i));
      perform pg_temp.check((select count(*) from public.casino_ledger where user_id = uid and (note->>'table')::bigint = tid
                               and (note->>'hand')::int = (v->>'hand_no')::int and note->>'kind' = 'payout') <= 1,
        format('r%s seat %s settled once', r->>'n', i));
    end loop;
    for i in 1 .. k loop perform casino_test.as_user(pg_temp.u(i)); perform public.casino_leave('blackjack'); end loop;
  end loop;
  perform pg_temp.check(nr >= 100 and nerr > 10 and nsteps > 300, format('coverage rounds %s errors %s steps %s', nr, nerr, nsteps));
  raise notice 'bj vectors: % rounds, % steps, % refused', nr, nsteps, nerr;
end $$;
select pg_temp.check(not exists (
  select 1 from public.casino_wallets w
   where w.balance <> (select coalesce(sum(delta), 0) from public.casino_ledger l where l.user_id = w.user_id)), 'wallets = ledger sums');
select pg_temp.check((select count(*) from public.casino_results where game = 'blackjack') > 100, 'hands logged to history');
`;
