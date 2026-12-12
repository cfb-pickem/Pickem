-- Picky's Losers Casino, real-casino depth: every outcome on secure randomness.
--
-- The new games (slots machines, video poker variants, roulette, craps, the
-- blackjack shoe, the progressive) already draw only through casino_rand_int /
-- casino_shuffle (gen_random_uuid, i.e. pg_strong_random). This moves the older
-- outcome draws off random() too:
--   * casino_slots_spin (the classic 3-reel machine): stops via casino_rand_int.
--   * casino_race_draw (the finishing order): casino_rand_float.
--   * casino_holdem_tick: the deck for a new hand via casino_shuffle(52).
-- Same bodies otherwise (casino_holdem_tick is copied from
-- 20261210170700_casino_holdem_nl.sql with that one line changed). Bot "thinking"
-- delays and bot decisions keep random(): they aren't outcomes.
-- Additive only: create or replace. No DROP / DELETE / TRUNCATE.

-- Uniform on [0, 1) with 60 random bits.
create or replace function public.casino_rand_float()
returns float8 language sql volatile set search_path = public as $$
  select (public.casino_rand_int(1073741824)::float8 * 1073741824 + public.casino_rand_int(1073741824)::float8) / 1152921504606846976::float8
$$;
revoke execute on function public.casino_rand_float() from public, anon, authenticated;

create or replace function public.casino_slots_spin(p_bet bigint)
returns jsonb
language plpgsql security definer set search_path = public
as $$
declare u uuid; stops int[] := '{}'; r int;
begin
  u := public.casino_require_loser();
  for r in 0..2 loop
    stops := stops || public.casino_rand_int(array_length(public.casino_slots_strip(r), 1));
  end loop;
  return public.casino_slots_resolve(u, p_bet, stops);
end $$;
revoke execute on function public.casino_slots_spin(bigint) from public, anon;
grant execute on function public.casino_slots_spin(bigint) to authenticated;

create or replace function public.casino_race_draw(p_horses jsonb)
returns int[]
language plpgsql volatile security definer set search_path = public
as $$
declare
  ns int[]; ws float8[]; tot float8; r float8; k int; ord int[] := '{}';
begin
  select array_agg((h->>'n')::int order by (h->>'n')::int),
         array_agg((h->>'den')::float8 / ((h->>'num')::float8 + (h->>'den')::float8) order by (h->>'n')::int)
    into ns, ws
    from jsonb_array_elements(p_horses) h;
  while coalesce(array_length(ns, 1), 0) > 0 loop
    tot := 0;
    for k in 1..array_length(ns, 1) loop tot := tot + ws[k]; end loop;
    r := public.casino_rand_float() * tot;
    k := 1;
    while k < array_length(ns, 1) loop
      r := r - ws[k];
      exit when r <= 0;
      k := k + 1;
    end loop;
    ord := ord || ns[k];
    ns := ns[1:k-1] || ns[k+1:];
    ws := ws[1:k-1] || ws[k+1:];
  end loop;
  return ord;
end $$;
revoke execute on function public.casino_race_draw(jsonb) from public, anon, authenticated;

create or replace function public.casino_holdem_tick(p_table bigint)
returns void language plpgsql set search_path = public as $$
declare t public.casino_tables; h public.casino_holdem_tables; p public.casino_holdem_nl_players; i int; n int; nh int;
begin
  perform public.casino_holdem_sync(p_table);
  for i in 1..80 loop
    select * into t from public.casino_tables where id = p_table;
    if t.phase in ('preflop', 'flop', 'turn', 'river') then
      if not exists (select 1 from public.casino_holdem_nl_players where table_id = p_table and in_hand) then
        -- a hand from before this engine: chips never left riding, so just reset
        update public.casino_holdem_tables set to_act = null, cur_bet = 0, board = '{}' where table_id = p_table;
        update public.casino_tables set phase = 'waiting', phase_at = now(), updated_at = now() where id = p_table;
        continue;
      end if;
      select * into h from public.casino_holdem_tables where table_id = p_table;
      p := null;
      select * into p from public.casino_holdem_nl_players
       where table_id = p_table and in_hand and not folded and seat = h.to_act limit 1;
      if p.id is null or p.allin then
        perform public.casino_holdem_after(p_table, coalesce(h.to_act, h.button));
      elsif p.bot then
        if now() >= t.phase_at then perform public.casino_holdem_bot_act(p_table, p.id); else exit; end if;
      elsif now() > t.phase_at or p.sitting_out then
        if p.bet >= h.cur_bet then
          update public.casino_holdem_nl_players
             set acted = true, last_action = 'Check (time)',
                 timeouts = timeouts + 1, sitting_out = sitting_out or timeouts + 1 >= 2
           where id = p.id;
        else
          update public.casino_holdem_nl_players
             set acted = true, folded = true, last_action = 'Fold (time)',
                 timeouts = timeouts + 1, sitting_out = sitting_out or timeouts + 1 >= 2
           where id = p.id;
          perform public.casino_holdem_add(p.id, -p.total);
        end if;
        perform public.casino_holdem_after(p_table, p.seat);
      else
        exit;
      end if;
    else
      if t.phase = 'showdown' and now() < t.phase_at then exit; end if;
      perform public.casino_holdem_stand_idle(p_table);
      perform public.casino_holdem_bots_upkeep(p_table);
      select count(*), count(*) filter (where not ro.bot) into n, nh
        from public.casino_holdem_roster(p_table) ro join public.casino_holdem_nl_players p2 on p2.id = ro.pid
       where ro.riding > 0 and not p2.sitting_out;
      -- a bot table only deals while its human is in
      if n >= 2 and nh >= 1 then
        perform public.casino_holdem_start_hand(p_table, (select array_agg(x + 0) from unnest(public.casino_shuffle(52)) x));
      else
        if t.phase <> 'waiting' then
          update public.casino_tables set phase = 'waiting', phase_at = now(), updated_at = now() where id = p_table;
        end if;
        exit;
      end if;
    end if;
  end loop;
end $$;
revoke execute on function public.casino_holdem_tick(bigint) from public, anon, authenticated;
