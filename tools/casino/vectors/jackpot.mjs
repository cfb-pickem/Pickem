// Shared progressive-jackpot cases: crown lines on every machine (Grand and
// Major, eligible and not), royal flushes in every video poker game (max coins
// at the minimum coin, one coin short, one chip short, a wild royal), all through
// the real resolve paths. The JS says what the line pays and which tier it
// claims; the SQL must pay the same, claim the same tier and take the meter
// exactly (floor(meter + this bet's slice)). The second SQL block fuzzes the
// mystery tiers: thousands of random bets, and after every one the Mini / Minor
// sit under a hidden hit point that sits under the must-hit-by cap.
import { MACHINES, MACHINE_IDS, windowFor, playSpin } from '../../../js/casino/machines.js';
import { handKey, perCoin } from '../../../js/casino/vpVariants.js';
import { rng } from '../rtp/modifier.mjs';

const wrap = (i, n) => ((i % n) + n) % n;
const MIN_BET = 100;          // casino_jp_cfg().min_bet
const VP_COIN = 1000;         // casino_jp_cfg().min_vp_coin

function crownStops(m, R, line, count) {
  for (let tries = 0; tries < 5000; tries++) {
    const stops = m.reels.map(s => Math.floor(R() * s.length));
    for (let r = 0; r < count; r++) {
      const strip = m.reels[r]; const row = m.lines[line][r];
      const opts = [];
      for (let s = 0; s < strip.length; s++) if (strip[wrap(s + row, strip.length)] === m.crown.sym) opts.push(s);
      stops[r] = opts[Math.floor(R() * opts.length)];
    }
    const win = windowFor(m, stops);
    const syms = m.lines[line].map((row, r) => win[r][row]);
    let c = 0; while (c < syms.length && syms[c] === m.crown.sym) c++;
    if (c !== count) continue;
    const p = playSpin(m, 1, [stops]);
    if (p.base.spins) continue;                      // keep free spins out of these
    return stops;
  }
  throw new Error(`no crown stops for ${m.id}`);
}

export function build(seed = 8) {
  const R = rng(seed); const out = [];
  for (const id of MACHINE_IDS) {
    const m = MACHINES[id];
    const neon = m.crown.grandLine !== undefined;
    const cases = neon
      ? [['grand', m.crown.grandLine, m.crown.grand], ['major', 1, m.crown.major], ['major', 2, m.crown.major]]
      : [['grand', 0, m.crown.grand], ['grand', 3, m.crown.grand], ['major', 1, m.crown.major], ['major', 5, m.crown.major]];
    for (const [tier, line, count] of cases) {
      const stops = crownStops(m, R, line, count);
      for (const bet of [MIN_BET - m.lineCount, MIN_BET, 2500]) {
        const p = playSpin(m, bet, [stops], { jpEligible: bet >= MIN_BET });
        out.push({ kind: 'slot', machine: id, tier, bet, stops,
          expect: { payout: p.payout, tier: p.jackpot ? p.jackpot.tier : null } });
      }
    }
  }
  const royal = [0, 9, 10, 11, 12];                  // A 10 J Q K of spades
  const wild = [1, 22, 23, 24, 25];                  // 2 of spades + 10 J Q K of hearts (deuces wild royal)
  const rest = Array.from({ length: 52 }, (_, i) => i);
  const deck = five => [...five, ...rest.filter(c => !five.includes(c))];
  for (const game of ['job', 'deuces', 'ddb']) {
    for (const [coins, coin] of [[5, VP_COIN], [5, 5000], [4, VP_COIN], [5, VP_COIN - 1], [1, 1]]) {
      const key = handKey(game, royal);
      out.push({ kind: 'vp', game, coins, coin, deck: deck(royal),
        expect: { key, pay: perCoin(game, key, coins) * coins * coin, tier: key === 'royal' && coins === 5 && coin >= VP_COIN ? 'grand' : null } });
    }
  }
  const key = handKey('deuces', wild);
  out.push({ kind: 'vp', game: 'deuces', coins: 5, coin: VP_COIN, deck: deck(wild),
    expect: { key, pay: perCoin('deuces', key, 5) * 5 * VP_COIN, tier: null } });
  return out;
}

export const rescore = v => (v.kind === 'slot'
  ? (p => ({ payout: p.payout, tier: p.jackpot ? p.jackpot.tier : null }))(playSpin(MACHINES[v.machine], v.bet, [v.stops], { jpEligible: v.bet >= MIN_BET }))
  : (k => ({ key: k, pay: perCoin(v.game, k, v.coins) * v.coins * v.coin, tier: k === 'royal' && v.coins === 5 && v.coin >= VP_COIN ? 'grand' : null }))(handKey(v.game, v.deck.slice(0, 5))));

export const sql = json => `
create or replace function pg_temp.books() returns void language plpgsql as $$
begin
  perform pg_temp.check(not exists (
    select 1 from public.casino_wallets w
     where w.balance < 0 or w.balance <> (select coalesce(sum(delta), 0) from public.casino_ledger l where l.user_id = w.user_id)),
    'wallets = ledger sums');
  perform pg_temp.check(not exists (select 1 from public.casino_jackpots where amount <> seeded + contributed - paid), 'meters = seeded + contributed - paid');
  perform pg_temp.check((select coalesce(sum(delta), 0) from public.casino_ledger where game = 'jackpot')
    = (select coalesce(sum(amount), 0) from public.casino_jackpot_wins), 'jackpot ledger = wins');
end $$;
select pg_temp.check(public.casino_jp_cfg() = '{"min_bet": 100, "min_vp_coin": 1000, "vp_coins": 5}', 'jp cfg matches the vectors');
insert into public.casino_wallets (user_id, balance) values ('11111111-1111-1111-1111-111111111111', 0);
select public.casino_apply('11111111-1111-1111-1111-111111111111', 'test', 100000000, null);
do $$
declare v jsonb; e jsonb; r jsonb; uid uuid := '11111111-1111-1111-1111-111111111111'; m0 numeric; rate numeric; want bigint;
        b0 bigint; b1 bigint; got jsonb; id0 bigint; n int := 0; ngrand int := 0; nmajor int := 0; bet bigint;
begin
  for v in select x from jsonb_array_elements($vectors$${json}$vectors$::jsonb) x loop
    n := n + 1; e := v->'expect';
    -- keep the mystery tiers out of the way (they're fuzzed below)
    update public.casino_jackpots set hit_at = must_hit_by where must_hit_by is not null;
    select balance into b0 from public.casino_wallets where user_id = uid;
    select coalesce(max(id), 0) into id0 from public.casino_jackpot_wins;
    if v->>'kind' = 'slot' then
      bet := (v->>'bet')::bigint;
      if e->>'tier' is not null then select amount, j.rate into m0, rate from public.casino_jackpots j where tier = e->>'tier'; end if;
      r := public.casino_slot_resolve(uid, v->>'machine', bet, public.casino_vpx_ints(v->'stops'), false);
      perform pg_temp.check((r->>'payout')::bigint = (e->>'payout')::bigint,
        format('#%s %s %s bet %s: line pay sql %s js %s', n, v->>'machine', v->>'tier', bet, r->>'payout', e->>'payout'));
      perform pg_temp.check(coalesce(r->'jackpot_line'->>'tier', '-') = coalesce(e->>'tier', '-'), format('#%s tier', n));
      select x into got from jsonb_array_elements(r->'jackpots') x where x->>'how' = 'crowns';
      if e->>'tier' is null then
        perform pg_temp.check(got is null, format('#%s no symbol jackpot under the minimum bet', n));
      else
        want := floor(m0 + bet * rate);
        perform pg_temp.check(got->>'tier' = e->>'tier' and (got->>'amount')::bigint = want,
          format('#%s took %s, meter said %s', n, got, want));
        if e->>'tier' = 'grand' then ngrand := ngrand + 1; else nmajor := nmajor + 1; end if;
      end if;
      select balance into b1 from public.casino_wallets where user_id = uid;
      perform pg_temp.check(b1 - b0 = (e->>'payout')::bigint - bet + coalesce((got->>'amount')::bigint, 0), format('#%s wallet', n));
    else
      bet := (v->>'coins')::bigint * (v->>'coin')::bigint;
      select amount into m0 from public.casino_jackpots where tier = 'grand';
      perform public.casino_vpx_start(uid, v->>'game', (v->>'coins')::int, (v->>'coin')::bigint, public.casino_vpx_ints(v->'deck'));
      r := public.casino_vpx_finish(uid, '{0,1,2,3,4}');
      perform pg_temp.check(r->>'hand' = e->>'key' or r::text like '%' || (e->>'key') || '%', format('#%s vp hand %s', n, r));
      if (e->>'pay')::bigint > 0 then r := public.casino_vpx_collect_internal(uid); end if;
      select balance into b1 from public.casino_wallets where user_id = uid;
      select (amount)::bigint into want from public.casino_jackpot_wins where id > id0 and tier = 'grand' and how = 'royal';
      if e->>'tier' = 'grand' then
        -- the deal's slice went in first, then the royal took the meter
        perform pg_temp.check(want = floor(m0 + bet * (select j.rate from public.casino_jackpots j where j.tier = 'grand')),
          format('#%s royal took %s from %s', n, want, m0));
        ngrand := ngrand + 1;
      else
        perform pg_temp.check(want is null, format('#%s no grand for %s coins x %s', n, v->>'coins', v->>'coin'));
      end if;
      perform pg_temp.check(b1 - b0 = (e->>'pay')::bigint - bet + coalesce(want, 0),
        format('#%s vp wallet %s vs %s', n, b1 - b0, (e->>'pay')::bigint - bet + coalesce(want, 0)));
    end if;
    perform pg_temp.books();
  end loop;
  perform pg_temp.check(n > 40 and ngrand >= 12 and nmajor >= 8, format('coverage %s cases, %s grand, %s major', n, ngrand, nmajor));
end $$;

-- ---------- mystery tiers under fire: 4,000 random bets ----------
-- Re-arm with real hidden points first (the block above pinned them at the cap).
update public.casino_jackpots set hit_at = amount + 1 + public.casino_rand_int((must_hit_by - floor(amount))::int - 1)
 where must_hit_by is not null;
do $$
declare uid uuid := '11111111-1111-1111-1111-111111111111'; bet bigint; w jsonb; i int; x jsonb; mini int := 0; minor int := 0;
begin
  for i in 1 .. 4000 loop
    bet := (array[5, 100, 1000, 1000, 10000, 10000, 100000, 100000])[1 + public.casino_rand_int(8)];
    w := public.casino_jp_contribute(uid, case when i % 2 = 0 then 'slots' else 'poker' end, bet);
    for x in select y from jsonb_array_elements(w) y loop
      perform pg_temp.check(x->>'how' = 'mystery' and x->>'tier' in ('mini', 'minor'), 'only mystery tiers fire on a plain bet');
      -- never past the cap: the rest of this bet's slice starts the next meter
      perform pg_temp.check((x->>'amount')::bigint <= (select j.must_hit_by * public.casino_jp_scale(bet) from public.casino_jackpots j where j.tier = x->>'tier'),
        format('%s paid %s, past must-hit-by', x->>'tier', x->>'amount'));
      if x->>'tier' = 'mini' then mini := mini + 1; else minor := minor + 1; end if;
    end loop;
    perform pg_temp.check(not exists (select 1 from public.casino_jackpots where must_hit_by is not null
                            and not (amount < hit_at and hit_at <= must_hit_by and hit_at > seed))
      and not exists (select 1 from public.casino_jackpots_big where not (amount < hit_at and hit_at <= must_hit_by and hit_at > seed)),
      format('bet %s: a mystery meter is past its hit point', i));
  end loop;
  perform pg_temp.check(mini >= 5, format('minis hit: %s', mini));
  perform pg_temp.books();
  -- the hidden points never leave the server
  perform pg_temp.check(public.casino_jackpots_view()::text not like '%hit_at%', 'view hides hit points');
  raise notice 'mystery fuzz: % minis, % minors', mini, minor;
end $$;
`;
