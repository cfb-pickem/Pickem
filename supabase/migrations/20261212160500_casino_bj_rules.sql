-- Picky's Losers Casino, real-casino depth (6 of 6): blackjack with real rules.
--
-- Same shared tables, seats, phases and public RPCs as 20261210150100 (solo =
-- a private one-seat table, multiplayer tables of up to 6). What changes:
--   THE SHOE. A real 6-deck shoe that lives on the table across hands: shuffled
--     with casino_shuffle(312), one burn card, a cut card placed 60 to 80 cards
--     from the end. When a hand starts past the cut card the dealer shuffles a
--     new shoe. The page sees the shoe and the discard tray (cards left, cards
--     used, shoe number), never the order.
--   DEALER. Stands on soft 17 (casino_bj_rules().s17; false = hits soft 17).
--     Peeks under an ace (after insurance) or a ten.
--   INSURANCE / EVEN MONEY. Dealer shows an ace: the table goes to an
--     'insurance' phase (10 s on shared tables, no clock solo). Insurance costs
--     half the bet (rounded down) and pays 2:1; a blackjack may take even money
--     (paid 1:1, hand over).
--   SURRENDER. Late surrender on the first two cards of an unsplit hand: half the
--     bet back (rounded down).
--   SPLITS. Same RANK only (Charlie's rule), re-split to 4 hands, double after
--     split. Split aces get one card each, no re-split, no double. A split draws
--     the second card for the first hand, then for the new hand, straight away.
--   SIDE BETS (with the main bet, each at most the main bet): Perfect Pairs
--     (mixed 6:1, colored 12:1, perfect 25:1) and 21+3 (flush 5:1, straight
--     10:1, trips 30:1, straight flush 40:1, suited trips 100:1). They are
--     decided on the deal and paid with the hand, so a hand is still ONE stake
--     and ONE settlement (the odds modifier sees the whole hand's net).
-- js/casino/bjRules.js plays the same rules for one seat; the shared vectors in
-- tools/casino/sql/bj_vectors.test.sql replay its rounds here.
-- Additive only: create or replace + new helpers. Old signatures still work.

create or replace function public.casino_bj_rules()
returns jsonb language sql stable as $$
  select '{"decks": 6, "s17": true, "das": true, "max_hands": 4, "resplit_aces": false,
           "surrender": true, "insurance": true, "cut_min": 60, "cut_spread": 20, "burn": 1,
           "insurance_secs": 10,
           "pp": {"mixed": 6, "colored": 12, "perfect": 25},
           "t3": {"flush": 5, "straight": 10, "trips": 30, "straight_flush": 40, "suited_trips": 100}}'::jsonb
$$;

-- ---------- side bets
create or replace function public.casino_bj_pp(p_a int, p_b int)
returns text language sql immutable as $$
  select case when p_a % 13 <> p_b % 13 then null
              when (p_a / 13) % 4 = (p_b / 13) % 4 then 'perfect'
              when ((p_a / 13) % 4 in (1, 2)) = ((p_b / 13) % 4 in (1, 2)) then 'colored'
              else 'mixed' end
$$;

create or replace function public.casino_bj_t3(p_a int, p_b int, p_up int)
returns text language plpgsql immutable as $$
declare r int[]; flush boolean; trips boolean; straight boolean;
begin
  r := array(select x from unnest(array[p_a % 13, p_b % 13, p_up % 13]) x order by x);
  flush := (p_a / 13) % 4 = (p_b / 13) % 4 and (p_b / 13) % 4 = (p_up / 13) % 4;
  trips := r[1] = r[3];
  straight := r[1] <> r[2] and r[2] <> r[3] and (r[3] - r[1] = 2 or (r[1] = 0 and r[2] = 11 and r[3] = 12));
  return case when trips and flush then 'suited_trips' when straight and flush then 'straight_flush'
              when trips then 'trips' when straight then 'straight' when flush then 'flush' end;
end $$;

-- ---------- the shoe
-- Next card. Past the end (a very long hand at a full table) the dealer brings
-- out a fresh shoe instead of failing.
create or replace function public.casino_bj_draw(inout st jsonb, out card int)
language plpgsql volatile set search_path = public as $$
declare pos int := (st->>'pos')::int;
begin
  if pos >= jsonb_array_length(st->'deck') then
    st := jsonb_set(st, '{deck}', (st->'deck') || to_jsonb(public.casino_shuffle(312)));
    st := st || jsonb_build_object('cut', jsonb_array_length(st->'deck'), 'extended', true);
  end if;
  card := (st->'deck'->>pos)::int % 52;
  st := jsonb_set(st, '{pos}', to_jsonb(pos + 1));
end $$;

-- A shoe ready for the next hand: the same one if the cut card hasn't come out,
-- a new one if it has (or none yet). p_shoe (tests) is used as-is, no burn.
create or replace function public.casino_bj_shoe(p_state jsonb, p_shoe int[])
returns jsonb language plpgsql volatile set search_path = public as $$
declare st jsonb := coalesce(p_state, '{}'::jsonb); r jsonb := public.casino_bj_rules(); n int;
begin
  if p_shoe is not null then
    return st || jsonb_build_object('deck', to_jsonb(p_shoe), 'pos', 0, 'cut', cardinality(p_shoe),
      'shoe_no', coalesce((st->>'shoe_no')::int, 0) + 1, 'new_shoe', true, 'extended', false);
  end if;
  if st->>'cut' is null or (st->>'pos')::int >= (st->>'cut')::int or coalesce((st->>'extended')::boolean, false) then
    n := 52 * (r->>'decks')::int;
    return st || jsonb_build_object('deck', to_jsonb(public.casino_shuffle(n)), 'pos', (r->>'burn')::int,
      'cut', n - (r->>'cut_min')::int - public.casino_rand_int((r->>'cut_spread')::int + 1),
      'shoe_no', coalesce((st->>'shoe_no')::int, 0) + 1, 'new_shoe', true, 'extended', false);
  end if;
  return st || jsonb_build_object('new_shoe', false);
end $$;

-- ---------- hands
-- Can this hand split right now (same rank, room for another hand, not split aces)?
create or replace function public.casino_bj_can_split2(p_hand jsonb, p_nhands int)
returns boolean language sql stable set search_path = public as $$
  select jsonb_array_length(p_hand->'cards') = 2
     and (p_hand->'cards'->>0)::int % 13 = (p_hand->'cards'->>1)::int % 13
     and p_nhands < (public.casino_bj_rules()->>'max_hands')::int
     and not (coalesce((p_hand->>'split_aces')::boolean, false) and not (public.casino_bj_rules()->>'resplit_aces')::boolean)
$$;

-- Live: the dealer has to play against it (not bust, not a blackjack, not
-- surrendered, not paid even money).
create or replace function public.casino_bj_hand_live(p_hand jsonb)
returns boolean language sql immutable set search_path = public as $$
  select public.casino_bj_total(public.casino_bj_ints(p_hand->'cards')) <= 21
     and not coalesce((p_hand->>'surrendered')::boolean, false)
     and not coalesce((p_hand->>'even_money')::boolean, false)
     and not (not coalesce((p_hand->>'split')::boolean, false) and public.casino_bj_natural(public.casino_bj_ints(p_hand->'cards')))
$$;

create or replace function public.casino_bj_hand_view(p_hand jsonb)
returns jsonb language sql immutable set search_path = public as $$
  select jsonb_build_object(
    'cards', p_hand->'cards',
    'bet', (p_hand->>'bet')::bigint,
    'total', public.casino_bj_total(public.casino_bj_ints(p_hand->'cards')),
    'soft', public.casino_bj_soft(public.casino_bj_ints(p_hand->'cards')),
    'done', (p_hand->>'done')::boolean,
    'doubled', coalesce((p_hand->>'doubled')::boolean, false),
    'split', coalesce((p_hand->>'split')::boolean, false),
    'surrendered', coalesce((p_hand->>'surrendered')::boolean, false),
    'even_money', coalesce((p_hand->>'even_money')::boolean, false),
    'result', coalesce(p_hand->'result', 'null'::jsonb),
    'payout', coalesce(p_hand->'payout', 'null'::jsonb))
$$;

-- One hand against the final dealer hand: {result, payout}.
create or replace function public.casino_bj_settle2(p_hand jsonb, p_dealer int[])
returns jsonb language plpgsql immutable set search_path = public as $$
declare cards int[] := public.casino_bj_ints(p_hand->'cards'); bet bigint := (p_hand->>'bet')::bigint;
        p int := public.casino_bj_total(cards); d int := public.casino_bj_total(p_dealer);
        pbj boolean := not coalesce((p_hand->>'split')::boolean, false) and public.casino_bj_natural(cards);
        dbj boolean := public.casino_bj_natural(p_dealer);
begin
  if coalesce((p_hand->>'even_money')::boolean, false) then return jsonb_build_object('result', 'even_money', 'payout', 2 * bet); end if;
  if coalesce((p_hand->>'surrendered')::boolean, false) then return jsonb_build_object('result', 'surrender', 'payout', bet / 2); end if;
  if p > 21 then return jsonb_build_object('result', 'bust', 'payout', 0); end if;
  if pbj and dbj then return jsonb_build_object('result', 'push', 'payout', bet); end if;
  if dbj then return jsonb_build_object('result', 'lose', 'payout', 0); end if;
  if pbj then return jsonb_build_object('result', 'blackjack', 'payout', bet + (bet * 3) / 2); end if;
  if d > 21 or p > d then return jsonb_build_object('result', 'win', 'payout', bet * 2); end if;
  if p = d then return jsonb_build_object('result', 'push', 'payout', bet); end if;
  return jsonb_build_object('result', 'lose', 'payout', 0);
end $$;

-- ---------- the table engine (internal)

-- Dealer plays (if anything is live, and no blackjack was peeked) and every seat
-- in the hand settles: hands + insurance + side bets in one settlement.
create or replace function public.casino_bj_finish_table(p_table bigint)
returns void
language plpgsql security definer set search_path = public
as $$
declare t public.casino_tables; st jsonb; dealer int[]; c int; s public.casino_seats; hands jsonb; h jsonb; r jsonb;
        i int; total bigint; rel bigint; ins bigint; insp bigint; sp bigint; s17 boolean := (public.casino_bj_rules()->>'s17')::boolean;
        dbj boolean; summary jsonb;
begin
  select * into t from public.casino_tables where id = p_table for update;
  if t.phase not in ('playing', 'insurance') then return; end if;
  st := t.state;
  dealer := public.casino_bj_ints(st->'dealer');
  dbj := public.casino_bj_natural(dealer);
  if not dbj and exists (select 1 from public.casino_seats s2, jsonb_array_elements(s2.state->'hands') x
              where s2.table_id = t.id and (s2.state->>'hand')::int = t.hand_no and public.casino_bj_hand_live(x)) then
    while public.casino_bj_total(dealer) < 17
          or (not s17 and public.casino_bj_total(dealer) = 17 and public.casino_bj_soft(dealer)) loop
      select d.st, d.card into st, c from public.casino_bj_draw(st) d;
      dealer := dealer || c;
    end loop;
    st := jsonb_set(st, '{dealer}', to_jsonb(dealer));
  end if;
  for s in select * from public.casino_seats
            where table_id = t.id and (state->>'hand')::int = t.hand_no
              and jsonb_array_length(coalesce(state->'hands', '[]'::jsonb)) > 0
            order by seat, id loop
    hands := s.state->'hands'; total := 0; rel := 0;
    for i in 0 .. jsonb_array_length(hands) - 1 loop
      h := hands->i;
      r := public.casino_bj_settle2(h, dealer);
      hands := jsonb_set(hands, array[i::text], h || r || '{"done": true}');
      total := total + (r->>'payout')::bigint;
      rel := rel + (h->>'bet')::bigint;
    end loop;
    ins := coalesce((s.state->>'ins')::bigint, 0);
    insp := case when ins > 0 and dbj then ins * 3 else 0 end;
    sp := coalesce((s.state->'side_res'->'pp'->>'payout')::bigint, 0) + coalesce((s.state->'side_res'->'t3'->>'payout')::bigint, 0);
    rel := rel + ins + coalesce((s.state->'side'->>'pp')::bigint, 0) + coalesce((s.state->'side'->>'t3')::bigint, 0);
    total := total + insp + sp;
    update public.casino_seats
       set state = state || jsonb_build_object('hands', hands, 'payout', total, 'ins_payout', insp)
     where id = s.id;
    perform public.casino_seat_settle(s.id, rel, total,
      jsonb_build_object('table', t.id, 'hand', t.hand_no, 'kind', 'payout'));
    summary := jsonb_build_object('dealer', to_jsonb(dealer), 'dealer_total', public.casino_bj_total(dealer),
      'hands', (select jsonb_agg(jsonb_build_object('cards', x->'cards', 'result', x->'result', 'bet', x->'bet') order by n)
                  from jsonb_array_elements(hands) with ordinality q(x, n)),
      'insurance', ins, 'side', s.state->'side_res', 'solo', t.private);
    perform public.casino_result_log(s.user_id, 'blackjack', 'hand', rel, total, summary);
  end loop;
  update public.casino_tables
     set state = st, phase = case when t.private then 'betting' else 'done' end, phase_at = now(), updated_at = now()
   where id = t.id;
end $$;

-- After the insurance phase: peek. Blackjack ends the hand; otherwise play on.
create or replace function public.casino_bj_after_insurance(p_table bigint)
returns void language plpgsql security definer set search_path = public as $$
declare t public.casino_tables;
begin
  select * into t from public.casino_tables where id = p_table for update;
  if t.phase <> 'insurance' then return; end if;
  if public.casino_bj_natural(public.casino_bj_ints(t.state->'dealer')) then
    perform public.casino_bj_finish_table(t.id);
    return;
  end if;
  update public.casino_tables set phase = 'playing', phase_at = now(), updated_at = now() where id = t.id;
  if not exists (select 1 from public.casino_seats where table_id = t.id and (state->>'hand')::int = t.hand_no
                  and public.casino_bj_seat_active(state) is not null) then
    perform public.casino_bj_finish_table(t.id);
  end if;
end $$;

-- Deal hand_no + 1 to every live seat that bet into it.
create or replace function public.casino_bj_deal_internal(p_table bigint, p_shoe int[])
returns void
language plpgsql security definer set search_path = public
as $$
declare t public.casino_tables; st jsonb; ids bigint[]; bets bigint[]; sides jsonb[]; c1 int[] := '{}'; c2 int[] := '{}';
        up int; hole int; c int; i int; n int; dbj boolean; ace_up boolean; rules jsonb := public.casino_bj_rules();
        sr jsonb; pk text; tk text; ppa bigint; t3a bigint;
begin
  select * into t from public.casino_tables where id = p_table for update;
  if t.id is null or t.game <> 'blackjack' then raise exception 'casino: no such table' using errcode = 'P0001'; end if;
  if t.phase not in ('betting', 'waiting') then raise exception 'casino: bets are closed' using errcode = 'P0001'; end if;
  select array_agg(id order by seat), array_agg((state->>'bet')::bigint order by seat),
         array_agg(coalesce(state->'side', '{}'::jsonb) order by seat) into ids, bets, sides
    from public.casino_seats
   where table_id = t.id and left_at is null and (state->>'hand')::int = t.hand_no + 1;
  n := coalesce(cardinality(ids), 0);
  if n = 0 then raise exception 'casino: no bets on the table' using errcode = 'P0001'; end if;

  st := public.casino_bj_shoe(t.state - 'dealer', p_shoe);
  st := st || jsonb_build_object('hand_pos', (st->>'pos')::int);
  for i in 1 .. n loop select d.st, d.card into st, c from public.casino_bj_draw(st) d; c1 := c1 || c; end loop;
  select d.st, d.card into st, up from public.casino_bj_draw(st) d;
  for i in 1 .. n loop select d.st, d.card into st, c from public.casino_bj_draw(st) d; c2 := c2 || c; end loop;
  select d.st, d.card into st, hole from public.casino_bj_draw(st) d;
  dbj := public.casino_bj_natural(array[up, hole]);
  ace_up := up % 13 = 0 and (rules->>'insurance')::boolean;

  for i in 1 .. n loop
    ppa := coalesce((sides[i]->>'pp')::bigint, 0); t3a := coalesce((sides[i]->>'t3')::bigint, 0);
    pk := case when ppa > 0 then public.casino_bj_pp(c1[i], c2[i]) end;
    tk := case when t3a > 0 then public.casino_bj_t3(c1[i], c2[i], up) end;
    sr := jsonb_build_object(
      'pp', jsonb_build_object('amount', ppa, 'key', pk, 'payout', case when pk is null then 0 else ppa * ((rules->'pp'->>pk)::int + 1) end),
      't3', jsonb_build_object('amount', t3a, 'key', tk, 'payout', case when tk is null then 0 else t3a * ((rules->'t3'->>tk)::int + 1) end));
    update public.casino_seats
       set state = state || jsonb_build_object(
             'hands', jsonb_build_array(jsonb_build_object(
               'cards', jsonb_build_array(c1[i], c2[i]), 'bet', bets[i],
               -- an ace up waits for insurance; a ten up with a blackjack under it ends the hand now
               'done', (dbj and not ace_up) or public.casino_bj_total(array[c1[i], c2[i]]) >= 21,
               'doubled', false, 'split', false, 'split_aces', false, 'surrendered', false, 'even_money', false,
               'result', null, 'payout', null)),
             'payout', null, 'acted_at', null, 'side_res', sr,
             'ins', case when ace_up then null else 0 end, 'ins_payout', null)
     where id = ids[i];
  end loop;
  update public.casino_tables
     set hand_no = t.hand_no + 1, phase = case when ace_up then 'insurance' else 'playing' end,
         phase_at = now(), updated_at = now(),
         state = st || jsonb_build_object('dealer', jsonb_build_array(up, hole))
   where id = t.id;
  if ace_up then return; end if;
  if dbj or not exists (select 1 from public.casino_seats
                  where table_id = t.id and (state->>'hand')::int = t.hand_no + 1
                    and public.casino_bj_seat_active(state) is not null) then
    perform public.casino_bj_finish_table(t.id);
  end if;
end $$;

-- Advance whatever the clock says is due. Locks the table row. p_shoe stacks the
-- next deal (tests); null uses the table's shoe.
create or replace function public.casino_bj_tick(p_table bigint, p_shoe int[] default null)
returns void
language plpgsql security definer set search_path = public
as $$
declare t public.casino_tables; nb int; ns int; k int; secs int := (public.casino_bj_rules()->>'insurance_secs')::int;
begin
  for k in 1 .. 5 loop
    select * into t from public.casino_tables where id = p_table for update;
    if t.id is null then return; end if;
    if k = 1 then
      update public.casino_seats set left_at = now()
       where table_id = t.id and left_at is null and riding = 0 and last_seen < now() - interval '90 seconds';
    end if;
    if t.phase in ('betting', 'waiting') then
      select count(*) filter (where (state->>'hand')::int = t.hand_no + 1), count(*) into nb, ns
        from public.casino_seats where table_id = t.id and left_at is null;
      if nb > 0 and (nb >= ns or now() >= t.phase_at + interval '12 seconds') then
        perform public.casino_bj_deal_internal(t.id, p_shoe);
        continue;
      end if;
      return;
    elsif t.phase = 'insurance' then
      if not t.private and now() >= t.phase_at + make_interval(secs => secs) then
        update public.casino_seats set state = state || '{"ins": 0}'
         where table_id = t.id and (state->>'hand')::int = t.hand_no and state->'ins' = 'null'::jsonb;
      end if;
      if not exists (select 1 from public.casino_seats where table_id = t.id and (state->>'hand')::int = t.hand_no
                       and state->'ins' = 'null'::jsonb) then
        perform public.casino_bj_after_insurance(t.id);
        continue;
      end if;
      return;
    elsif t.phase = 'playing' then
      if not t.private then
        update public.casino_seats
           set state = jsonb_set(state, '{hands}',
                 (select jsonb_agg(x || '{"done": true}' order by n)
                    from jsonb_array_elements(state->'hands') with ordinality q(x, n)))
         where table_id = t.id and (state->>'hand')::int = t.hand_no
           and public.casino_bj_seat_active(state) is not null
           and greatest(t.phase_at, (state->>'acted_at')::timestamptz) + interval '20 seconds' <= now();
      end if;
      if not exists (select 1 from public.casino_seats
                      where table_id = t.id and (state->>'hand')::int = t.hand_no
                        and public.casino_bj_seat_active(state) is not null) then
        perform public.casino_bj_finish_table(t.id);
        continue;
      end if;
      return;
    elsif t.phase = 'done' then
      if now() >= t.phase_at + interval '4 seconds' then
        update public.casino_tables set phase = 'betting', phase_at = now(), updated_at = now() where id = t.id;
        continue;
      end if;
      return;
    else
      return;
    end if;
  end loop;
end $$;

-- What p_uid may see: every seat's cards (public in blackjack), the shoe's
-- counts, never the shoe's order, never the hole card before the dealer plays.
create or replace function public.casino_bj_view(p_table bigint, p_uid uuid)
returns jsonb
language plpgsql stable security definer set search_path = public
as $$
declare t public.casino_tables; me public.casino_seats; bal bigint; phase text; dealer int[]; rules jsonb := public.casino_bj_rules();
        nb int; ends timestamptz; a int; h jsonb; cards int[]; mine boolean; nh int; st jsonb; len int; pos int;
        can jsonb := jsonb_build_object('bet', false, 'hit', false, 'stand', false, 'double', false, 'split', false,
                                        'surrender', false, 'insurance', false, 'no_insurance', false, 'even_money', false);
begin
  select * into t from public.casino_tables where id = p_table;
  select * into me from public.casino_seats where table_id = t.id and user_id = p_uid and left_at is null;
  select balance into bal from public.casino_wallets where user_id = p_uid;
  phase := case when t.phase = 'waiting' then 'betting' else t.phase end;
  dealer := public.casino_bj_ints(t.state->'dealer');
  mine := me.id is not null and (me.state->>'hand')::int = t.hand_no and t.hand_no > 0;
  st := t.state;
  if phase = 'betting' then
    select count(*) into nb from public.casino_seats
     where table_id = t.id and left_at is null and (state->>'hand')::int = t.hand_no + 1;
    if nb > 0 and not t.private then ends := t.phase_at + interval '12 seconds'; end if;
    if me.id is not null and (me.state->>'hand')::int is distinct from t.hand_no + 1 and bal >= 1 then
      can := can || '{"bet": true}';
    end if;
  elsif phase = 'insurance' then
    if not t.private then ends := t.phase_at + make_interval(secs => (rules->>'insurance_secs')::int); end if;
    if mine and me.state->'ins' = 'null'::jsonb then
      h := me.state->'hands'->0;
      cards := public.casino_bj_ints(h->'cards');
      can := can || jsonb_build_object('no_insurance', true,
        'insurance', bal >= (h->>'bet')::bigint / 2 and (h->>'bet')::bigint / 2 >= 1 and not public.casino_bj_natural(cards),
        'even_money', public.casino_bj_natural(cards));
    end if;
  elsif phase = 'playing' then
    a := case when mine then public.casino_bj_seat_active(me.state) end;
    if not t.private then
      select min(greatest(t.phase_at, (s.state->>'acted_at')::timestamptz) + interval '20 seconds') into ends
        from public.casino_seats s
       where s.table_id = t.id and (s.state->>'hand')::int = t.hand_no
         and public.casino_bj_seat_active(s.state) is not null
         and (a is null or s.id = me.id);
    end if;
    if a is not null then
      h := me.state->'hands'->a;
      cards := public.casino_bj_ints(h->'cards');
      nh := jsonb_array_length(me.state->'hands');
      can := can || jsonb_build_object(
        'hit', true,
        'stand', true,
        'double', cardinality(cards) = 2 and not coalesce((h->>'split_aces')::boolean, false)
                  and (not coalesce((h->>'split')::boolean, false) or (rules->>'das')::boolean)
                  and bal >= (h->>'bet')::bigint,
        'split', public.casino_bj_can_split2(h, nh) and bal >= (h->>'bet')::bigint,
        'surrender', (rules->>'surrender')::boolean and cardinality(cards) = 2 and nh = 1
                     and not coalesce((h->>'split')::boolean, false));
    end if;
  elsif phase = 'done' then
    ends := t.phase_at + interval '4 seconds';
  end if;
  len := coalesce(jsonb_array_length(st->'deck'), 0);
  pos := coalesce((st->>'pos')::int, 0);

  return jsonb_build_object(
    'table_id', t.id,
    'solo', t.private,
    'phase', phase,
    'phase_ends_at', ends,
    'hand_no', t.hand_no,
    'rules', rules - 'pp' - 't3' || jsonb_build_object('pp', rules->'pp', 't3', rules->'t3'),
    'shoe', jsonb_build_object('decks', (rules->>'decks')::int, 'total', len, 'left', greatest(len - pos, 0),
              'dealt', pos, 'cut', st->'cut', 'shoe_no', coalesce((st->>'shoe_no')::int, 0),
              'past_cut', st->>'cut' is not null and pos >= (st->>'cut')::int,
              'new_shoe', coalesce((st->>'new_shoe')::boolean, false),
              'discards', case when phase in ('playing', 'insurance') then coalesce((st->>'hand_pos')::int, 0) else pos end),
    'dealer', case
      when t.hand_no = 0 or cardinality(dealer) = 0 then jsonb_build_object('cards', '[]'::jsonb, 'total', 0)
      when phase in ('playing', 'insurance') then jsonb_build_object('cards', jsonb_build_array(dealer[1], null), 'total', public.casino_bj_total(dealer[1:1]))
      else jsonb_build_object('cards', to_jsonb(dealer), 'total', public.casino_bj_total(dealer),
                              'blackjack', public.casino_bj_natural(dealer)) end,
    'seats', coalesce((
      select jsonb_agg(jsonb_build_object(
        'seat', s.seat,
        'name', s.name,
        'me', s.user_id = p_uid,
        'bet', case when (s.state->>'hand')::int in (t.hand_no, t.hand_no + 1)
                    then coalesce((s.state->>'bet')::bigint, 0) else 0 end,
        'side', case when (s.state->>'hand')::int in (t.hand_no, t.hand_no + 1) then coalesce(s.state->'side', '{}'::jsonb) else '{}'::jsonb end,
        'side_res', case when (s.state->>'hand')::int = t.hand_no and t.hand_no > 0 then s.state->'side_res' else null end,
        'insurance', case when (s.state->>'hand')::int = t.hand_no and t.hand_no > 0 then s.state->'ins' else null end,
        'ins_payout', case when (s.state->>'hand')::int = t.hand_no and t.hand_no > 0 then s.state->'ins_payout' else null end,
        'hands', case when (s.state->>'hand')::int = t.hand_no and t.hand_no > 0
                      then coalesce((select jsonb_agg(public.casino_bj_hand_view(x) order by n)
                                       from jsonb_array_elements(s.state->'hands') with ordinality q(x, n)), '[]'::jsonb)
                      else '[]'::jsonb end,
        'active', case when phase = 'playing' and (s.state->>'hand')::int = t.hand_no
                       then public.casino_bj_seat_active(s.state) end,
        'payout', case when (s.state->>'hand')::int = t.hand_no and t.hand_no > 0
                       then coalesce(s.state->'payout', 'null'::jsonb) else 'null'::jsonb end)
        order by s.seat)
        from public.casino_seats s where s.table_id = t.id and s.left_at is null), '[]'::jsonb),
    'can', can,
    'balance', bal);
end $$;

-- Place a bet (and side bets) for the next hand.
create or replace function public.casino_bj_place2(p_uid uuid, p_bet bigint, p_pp bigint, p_t3 bigint, p_shoe int[] default null)
returns jsonb
language plpgsql security definer set search_path = public
as $$
declare me public.casino_seats; t public.casino_tables; pp bigint := coalesce(p_pp, 0); t3 bigint := coalesce(p_t3, 0);
begin
  if pp < 0 or t3 < 0 or pp > p_bet or t3 > p_bet then
    raise exception 'casino: a side bet is 0 up to your main bet' using errcode = 'P0001';
  end if;
  me := public.casino_my_seat(p_uid, 'blackjack');
  if me.id is null then raise exception 'casino: sit down first' using errcode = 'P0001'; end if;
  perform 1 from public.casino_tables where id = me.table_id for update;
  update public.casino_seats set last_seen = now() where id = me.id;
  perform public.casino_bj_tick(me.table_id, p_shoe);
  select * into t from public.casino_tables where id = me.table_id;
  select * into me from public.casino_seats where id = me.id;
  if me.left_at is not null then raise exception 'casino: sit down first' using errcode = 'P0001'; end if;
  if t.phase not in ('betting', 'waiting') then raise exception 'casino: bets are closed' using errcode = 'P0001'; end if;
  if (me.state->>'hand')::int = t.hand_no + 1 then raise exception 'casino: you already bet' using errcode = 'P0001'; end if;
  if not exists (select 1 from public.casino_seats
                  where table_id = t.id and left_at is null and (state->>'hand')::int = t.hand_no + 1) then
    update public.casino_tables set phase = 'betting', phase_at = now(), updated_at = now() where id = t.id;
  end if;
  -- the main bet goes through the room's limits by itself, then the side bets
  perform public.casino_seat_stake(me.id, coalesce(p_bet, 0), jsonb_build_object('table', t.id, 'hand', t.hand_no + 1, 'kind', 'bet'));
  if pp + t3 > 0 then
    perform public.casino_seat_stake(me.id, pp + t3, jsonb_build_object('table', t.id, 'hand', t.hand_no + 1, 'kind', 'side',
      'pp', pp, 't3', t3));
  end if;
  update public.casino_seats
     set state = jsonb_build_object('hand', t.hand_no + 1, 'bet', p_bet, 'side', jsonb_build_object('pp', pp, 't3', t3),
                                    'hands', '[]'::jsonb, 'payout', null, 'acted_at', null)
   where id = me.id;
  perform public.casino_bj_tick(t.id, p_shoe);
  return public.casino_bj_view(t.id, p_uid);
end $$;

create or replace function public.casino_bj_place(p_uid uuid, p_bet bigint, p_shoe int[] default null)
returns jsonb language plpgsql security definer set search_path = public as $$
begin return public.casino_bj_place2(p_uid, p_bet, 0, 0, p_shoe); end $$;

-- Every action on the caller's seat: insurance / no_insurance / even_money in the
-- insurance phase; hit / stand / double / split / surrender while playing.
create or replace function public.casino_bj_move(p_uid uuid, p_action text)
returns jsonb
language plpgsql security definer set search_path = public
as $$
declare me public.casino_seats; t public.casino_tables; st jsonb; hands jsonb; a int; h jsonb; h2 jsonb; rules jsonb := public.casino_bj_rules();
        cards int[]; c int; bet bigint; aces boolean; k text; note jsonb; nh int; ins bigint; 
begin
  me := public.casino_my_seat(p_uid, 'blackjack');
  if me.id is null then raise exception 'casino: no hand in play' using errcode = 'P0001'; end if;
  perform 1 from public.casino_tables where id = me.table_id for update;
  update public.casino_seats set last_seen = now() where id = me.id;
  perform public.casino_bj_tick(me.table_id);
  select * into t from public.casino_tables where id = me.table_id;
  select * into me from public.casino_seats where id = me.id for update;
  if (me.state->>'hand')::int is distinct from t.hand_no or t.phase not in ('playing', 'insurance') then
    raise exception 'casino: no hand in play' using errcode = 'P0001';
  end if;
  note := jsonb_build_object('table', t.id, 'hand', t.hand_no, 'kind', p_action);
  hands := me.state->'hands';

  if t.phase = 'insurance' then
    if me.state->'ins' <> 'null'::jsonb then raise exception 'casino: you already answered' using errcode = 'P0001'; end if;
    h := hands->0;
    cards := public.casino_bj_ints(h->'cards');
    bet := (h->>'bet')::bigint;
    if p_action = 'insurance' then
      ins := bet / 2;
      if ins < 1 then raise exception 'casino: bet at least 2 to insure' using errcode = 'P0001'; end if;
      if public.casino_bj_natural(cards) then raise exception 'casino: take even money instead' using errcode = 'P0001'; end if;
      perform public.casino_seat_stake(me.id, ins, note);
      update public.casino_seats set state = state || jsonb_build_object('ins', ins, 'acted_at', now()) where id = me.id;
    elsif p_action = 'no_insurance' then
      update public.casino_seats set state = state || jsonb_build_object('ins', 0, 'acted_at', now()) where id = me.id;
    elsif p_action = 'even_money' then
      if not public.casino_bj_natural(cards) then raise exception 'casino: even money is for a blackjack' using errcode = 'P0001'; end if;
      update public.casino_seats
         set state = state || jsonb_build_object('ins', 0, 'acted_at', now(),
               'hands', jsonb_set(hands, '{0}', h || '{"even_money": true, "done": true}'))
       where id = me.id;
    else
      raise exception 'casino: insurance first: take it or not' using errcode = 'P0001';
    end if;
    perform public.casino_bj_tick(t.id);
    return public.casino_bj_view(t.id, p_uid);
  end if;

  a := public.casino_bj_seat_active(me.state);
  if a is null then raise exception 'casino: no hand in play' using errcode = 'P0001'; end if;
  st := t.state;
  nh := jsonb_array_length(hands);
  h := hands->a;
  cards := public.casino_bj_ints(h->'cards');
  bet := (h->>'bet')::bigint;

  if p_action = 'hit' then
    select d.st, d.card into st, c from public.casino_bj_draw(st) d;
    cards := cards || c;
    hands := jsonb_set(hands, array[a::text],
      h || jsonb_build_object('cards', to_jsonb(cards), 'done', public.casino_bj_total(cards) >= 21));
  elsif p_action = 'stand' then
    hands := jsonb_set(hands, array[a::text], h || '{"done": true}');
  elsif p_action = 'double' then
    if cardinality(cards) <> 2 or coalesce((h->>'split_aces')::boolean, false)
       or (coalesce((h->>'split')::boolean, false) and not (rules->>'das')::boolean) then
      raise exception 'casino: can''t double now' using errcode = 'P0001';
    end if;
    perform public.casino_seat_stake(me.id, bet, note);
    select d.st, d.card into st, c from public.casino_bj_draw(st) d;
    hands := jsonb_set(hands, array[a::text],
      h || jsonb_build_object('cards', to_jsonb(cards || c), 'bet', bet * 2, 'doubled', true, 'done', true));
  elsif p_action = 'surrender' then
    if not (rules->>'surrender')::boolean or cardinality(cards) <> 2 or nh <> 1 or coalesce((h->>'split')::boolean, false) then
      raise exception 'casino: can''t surrender now' using errcode = 'P0001';
    end if;
    hands := jsonb_set(hands, array[a::text], h || '{"surrendered": true, "done": true}');
  elsif p_action = 'split' then
    if not public.casino_bj_can_split2(h, nh) then
      raise exception 'casino: can''t split now' using errcode = 'P0001';
    end if;
    perform public.casino_seat_stake(me.id, bet, note);
    aces := cards[1] % 13 = 0;
    -- hand 1 draws its second card, then the new hand, straight away (dealing order)
    select d.st, d.card into st, c from public.casino_bj_draw(st) d;
    h := h || jsonb_build_object('cards', jsonb_build_array(cards[1], c), 'split', true, 'split_aces', aces,
                                 'done', aces or public.casino_bj_total(array[cards[1], c]) >= 21);
    select d.st, d.card into st, c from public.casino_bj_draw(st) d;
    h2 := h || jsonb_build_object('cards', jsonb_build_array(cards[2], c),
                                  'done', aces or public.casino_bj_total(array[cards[2], c]) >= 21);
    hands := (select coalesce(jsonb_agg(x order by n), '[]'::jsonb) from jsonb_array_elements(hands) with ordinality q(x, n) where n - 1 < a)
             || jsonb_build_array(h, h2)
             || (select coalesce(jsonb_agg(x order by n), '[]'::jsonb) from jsonb_array_elements(hands) with ordinality q(x, n) where n - 1 > a);
  else
    k := case when p_action ~ '^[a-z_]{1,14}$' then replace(p_action, '_', ' ') else 'do that' end;
    raise exception 'casino: can''t % now', k using errcode = 'P0001';
  end if;

  update public.casino_seats
     set state = state || jsonb_build_object('hands', hands, 'acted_at', now())
   where id = me.id;
  update public.casino_tables set state = st, updated_at = now() where id = t.id;
  perform public.casino_bj_tick(t.id);
  return public.casino_bj_view(t.id, p_uid);
end $$;

-- Public: bet with side bets.
create or replace function public.casino_bj_bet2(p_bet bigint, p_pp bigint default 0, p_t3 bigint default 0)
returns jsonb language plpgsql security definer set search_path = public as $$
begin
  return public.casino_bj_place2(public.casino_require_loser(), p_bet, p_pp, p_t3, null);
end $$;

-- (casino_bj_bet / casino_bj_act / casino_bj_state keep their 20261210150100 bodies:
-- they call casino_bj_place / casino_bj_move / casino_bj_tick / casino_bj_view above.)

revoke execute on function public.casino_bj_rules() from public, anon, authenticated;
revoke execute on function public.casino_bj_pp(int, int) from public, anon, authenticated;
revoke execute on function public.casino_bj_t3(int, int, int) from public, anon, authenticated;
revoke execute on function public.casino_bj_draw(jsonb) from public, anon, authenticated;
revoke execute on function public.casino_bj_shoe(jsonb, int[]) from public, anon, authenticated;
revoke execute on function public.casino_bj_can_split2(jsonb, int) from public, anon, authenticated;
revoke execute on function public.casino_bj_hand_live(jsonb) from public, anon, authenticated;
revoke execute on function public.casino_bj_hand_view(jsonb) from public, anon, authenticated;
revoke execute on function public.casino_bj_settle2(jsonb, int[]) from public, anon, authenticated;
revoke execute on function public.casino_bj_finish_table(bigint) from public, anon, authenticated;
revoke execute on function public.casino_bj_after_insurance(bigint) from public, anon, authenticated;
revoke execute on function public.casino_bj_deal_internal(bigint, int[]) from public, anon, authenticated;
revoke execute on function public.casino_bj_tick(bigint, int[]) from public, anon, authenticated;
revoke execute on function public.casino_bj_view(bigint, uuid) from public, anon, authenticated;
revoke execute on function public.casino_bj_place2(uuid, bigint, bigint, bigint, int[]) from public, anon, authenticated;
revoke execute on function public.casino_bj_place(uuid, bigint, int[]) from public, anon, authenticated;
revoke execute on function public.casino_bj_move(uuid, text) from public, anon, authenticated;
revoke execute on function public.casino_bj_bet2(bigint, bigint, bigint) from public, anon;
grant execute on function public.casino_bj_bet2(bigint, bigint, bigint) to authenticated;
