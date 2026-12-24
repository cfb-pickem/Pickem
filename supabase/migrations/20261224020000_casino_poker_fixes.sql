-- Hold'em and video poker fixes from the 2026-12-23 bug hunt (POKER-4, 7, 8, 11, 13, 15, 16). Every body is the live
-- one with only these changes:
--   finish      chips a player who stood up put in over everybody else's bets are shared by the winners of the last pot
--               (the first of them got all of it); an all-in player who asked to stand keeps the seat until the show is
--               over, and is cashed out by stand_idle on the next tick
--   start_hand  three players down to two: the last big blind gets the button, so nobody posts it twice in a row
--   stand       standing up out of turn when nobody is left with a decision runs the board out at once
--   view, bot   no bet or raise is offered (or made by a bot) when everybody else is all in: nobody could call it
--   buyin       between hands the chips go in before the clock is looked at, so a late tap tops up instead of
--               dealing a hand and refusing
--   vpx_collect answers with the balance after the win, not before it
-- No payout or odds change.


create or replace function public.casino_holdem_finish(p_table bigint, p_show boolean)
returns void language plpgsql set search_path = public as $$
declare btn int; v_board int[]; hn int; mx bigint; mx2 bigint; nmx int; lv bigint; prev bigint := 0; amt bigint;
        best bigint; wins bigint[]; share bigint; rem bigint; i int; pots jsonb := '[]'; rest bigint; top bigint;
        r record;
begin
  select h.button, h.board into btn, v_board from public.casino_holdem_tables h where h.table_id = p_table;
  select t.hand_no into hn from public.casino_tables t where t.id = p_table;

  select max(total) into mx from public.casino_holdem_nl_players where table_id = p_table and in_hand;
  select count(*) into nmx from public.casino_holdem_nl_players where table_id = p_table and in_hand and total = mx;
  if nmx = 1 then
    select coalesce(max(total), 0) into mx2 from public.casino_holdem_nl_players
     where table_id = p_table and in_hand and total < mx;
    update public.casino_holdem_nl_players set total = mx2, bet = greatest(bet - (mx - mx2), 0)
     where table_id = p_table and in_hand and total = mx and not folded;
  end if;

  update public.casino_holdem_nl_players set won = 0 where table_id = p_table and in_hand;
  if p_show then
    update public.casino_holdem_nl_players
       set shown = true, hand_name = public.casino_holdem_hand_desc(public.casino_holdem_rank7(hole || v_board))
     where table_id = p_table and in_hand and not folded;
  else
    select array_agg(id) into wins from public.casino_holdem_nl_players
     where table_id = p_table and in_hand and not folded;
    select coalesce(sum(total), 0) into amt from public.casino_holdem_nl_players where table_id = p_table and in_hand;
    if wins is not null then
      update public.casino_holdem_nl_players set won = amt where id = wins[1];
      pots := jsonb_build_array(jsonb_build_object('amount', amt,
        'eligible', (select jsonb_agg(seat) from public.casino_holdem_nl_players where id = wins[1]),
        'winners', (select jsonb_agg(seat) from public.casino_holdem_nl_players where id = wins[1])));
    end if;
    prev := coalesce((select max(total) from public.casino_holdem_nl_players where table_id = p_table and in_hand), 0);
  end if;

  -- folded chips above everybody still in belong to the last pot
  select coalesce(max(total), 0) into top from public.casino_holdem_nl_players where table_id = p_table and in_hand and not folded;
  select coalesce(sum(greatest(total - top, 0)), 0) into rest from public.casino_holdem_nl_players where table_id = p_table and in_hand;
  for lv in select distinct total from public.casino_holdem_nl_players
             where p_show and table_id = p_table and in_hand and not folded and total > 0 order by total loop
    select coalesce(sum(least(total, lv) - least(total, prev)), 0) into amt
      from public.casino_holdem_nl_players where table_id = p_table and in_hand;
    if lv = top then amt := amt + rest; end if;
    if amt > 0 then
      select max(public.casino_holdem_rank7(hole || v_board)) into best from public.casino_holdem_nl_players
       where table_id = p_table and in_hand and not folded and total >= lv;
      select array_agg(id order by (seat <= btn), seat) into wins from public.casino_holdem_nl_players
       where table_id = p_table and in_hand and not folded and total >= lv
         and public.casino_holdem_rank7(hole || v_board) = best;
      share := amt / cardinality(wins); rem := amt - share * cardinality(wins);
      for i in 1..cardinality(wins) loop
        update public.casino_holdem_nl_players
           set won = won + share + case when i = 1 then rem else 0 end
         where id = wins[i];
      end loop;
      pots := pots || jsonb_build_array(jsonb_build_object(
        'amount', amt,
        'eligible', (select jsonb_agg(seat order by seat) from public.casino_holdem_nl_players
                      where table_id = p_table and in_hand and not folded and total >= lv),
        'winners', (select jsonb_agg(p.seat order by (p.seat <= btn), p.seat) from public.casino_holdem_nl_players p
                     where p.id = any(wins))));
    end if;
    prev := lv;
  end loop;

  -- felt bookkeeping: live players pay in what they put in; winners collect
  for r in select id, folded, total, won from public.casino_holdem_nl_players where table_id = p_table and in_hand loop
    perform public.casino_holdem_add(r.id, r.won - case when r.folded then 0 else r.total end);
  end loop;

  update public.casino_holdem_tables h set
    last_hand = jsonb_build_object(
      'hand_no', hn, 'shown', p_show, 'board', to_jsonb(v_board), 'pots', pots,
      'winners', coalesce((select jsonb_agg(jsonb_build_object('seat', x.seat, 'name', x.name, 'amount', x.won,
                                   'hand_name', case when p_show then x.hand_name end)
                                   order by x.won desc, (x.seat <= btn), x.seat)
                             from (select p.seat, p.won, p.hand_name,
                                          case when p.bot then p.bot_name else s.name end as name
                                     from public.casino_holdem_nl_players p
                                     left join public.casino_seats s on s.id = p.seat_id
                                    where p.table_id = p_table and p.in_hand and p.won > 0) x), '[]')),
    to_act = null, cur_bet = 0, updated_at = now()
   where h.table_id = p_table;
  update public.casino_holdem_nl_players set bet = 0, total = 0, locked = false where table_id = p_table;
  update public.casino_tables set phase = 'showdown', phase_at = now() + interval '4 seconds', updated_at = now()
   where id = p_table;
end $$;

-- Between hands only: whoever stopped looking, and whoever asked to stand up while all in.
create or replace function public.casino_holdem_stand_idle(p_table bigint)
returns void language plpgsql set search_path = public as $$
declare s public.casino_seats;
begin
  for s in select * from public.casino_seats
            where table_id = p_table and left_at is null
              and (last_seen < now() - interval '90 seconds'
                   or exists (select 1 from public.casino_holdem_nl_players p where p.seat_id = casino_seats.id and p.leaving))
            for update loop
    if s.riding > 0 then
      perform public.casino_seat_settle(s.id, s.riding, s.riding,
        jsonb_build_object('what', 'holdem cash out', 'why',
          case when s.last_seen < now() - interval '90 seconds' then 'idle' else 'left after the hand' end, 'table', p_table));
    end if;
    update public.casino_seats set left_at = now() where id = s.id;
  end loop;
end $$;

create or replace function public.casino_holdem_start_hand(p_table bigint, p_deck int[])
returns void language plpgsql set search_path = public as $$
declare t public.casino_tables; h public.casino_holdem_tables; d int[]; n int; r record; pass int;
        v_btn int; v_sb int; v_bb int;
begin
  perform public.casino_holdem_sync(p_table);
  select * into t from public.casino_tables where id = p_table and game = 'holdem' for update;
  if t.id is null then raise exception 'casino: no such table' using errcode = 'P0001'; end if;
  if t.phase in ('preflop', 'flop', 'turn', 'river') then
    raise exception 'casino: a hand is already being played' using errcode = 'P0001';
  end if;
  p_deck := coalesce(p_deck, '{}');
  if exists (select 1 from unnest(p_deck) c where c is null or c < 0 or c > 51)
     or (select count(distinct c) from unnest(p_deck) c) <> cardinality(p_deck) then
    raise exception 'casino: bad deck' using errcode = 'P0001';
  end if;
  d := p_deck || array(select c from generate_series(0, 51) c where c <> all(p_deck) order by c);
  select * into h from public.casino_holdem_tables where table_id = p_table;

  update public.casino_holdem_nl_players
     set in_hand = false, folded = false, allin = false, acted = false, locked = false, bet = 0, total = 0,
         hole = null, shown = false, last_action = null, won = null, hand_name = null, leaving = false
   where table_id = p_table;
  update public.casino_holdem_nl_players p set in_hand = true
    from public.casino_holdem_roster(p_table) ro
   where ro.pid = p.id and ro.riding > 0 and not p.sitting_out;
  select count(*) into n from public.casino_holdem_nl_players where table_id = p_table and in_hand;
  if n < 2 then raise exception 'casino: need two players with chips' using errcode = 'P0001'; end if;

  v_btn := public.casino_holdem_next(p_table, h.button, 'dealt');
  -- three down to two: the last big blind takes the button (the small one now), never the big blind again
  if n = 2 and h.bb_seat = public.casino_holdem_next(p_table, v_btn, 'dealt') then v_btn := h.bb_seat; end if;
  update public.casino_holdem_tables
     set deck = d, deck_pos = 0, board = '{}', button = v_btn, cur_bet = 20, min_raise = 20, to_act = null,
         updated_at = now()
   where table_id = p_table;
  update public.casino_tables set hand_no = hand_no + 1, phase = 'preflop', phase_at = now(), updated_at = now()
   where id = p_table;
  for pass in 1..2 loop
    for r in select id from public.casino_holdem_nl_players
              where table_id = p_table and in_hand order by (seat <= v_btn), seat loop
      update public.casino_holdem_nl_players set hole = coalesce(hole, '{}') || public.casino_holdem_draw(p_table)
       where id = r.id;
    end loop;
  end loop;

  -- heads-up: the button posts the small blind (and acts first preflop, last after)
  if n = 2 then v_sb := v_btn; else v_sb := public.casino_holdem_next(p_table, v_btn, 'dealt'); end if;
  v_bb := public.casino_holdem_next(p_table, v_sb, 'dealt');
  update public.casino_holdem_nl_players p set bet = least(public.casino_holdem_riding(p.id), 10),
         total = least(public.casino_holdem_riding(p.id), 10), last_action = 'SB'
   where p.table_id = p_table and p.in_hand and p.seat = v_sb;
  update public.casino_holdem_nl_players p set bet = least(public.casino_holdem_riding(p.id), 20),
         total = least(public.casino_holdem_riding(p.id), 20), last_action = 'BB'
   where p.table_id = p_table and p.in_hand and p.seat = v_bb;
  update public.casino_holdem_nl_players p set allin = true
   where p.table_id = p_table and p.in_hand and public.casino_holdem_riding(p.id) = p.total;
  -- heads-up with a big blind all in for less than 20: the bet to match is what was posted
  update public.casino_holdem_tables set sb_seat = v_sb, bb_seat = v_bb, to_act = v_bb,
         cur_bet = case when n = 2 then greatest((select max(bet) from public.casino_holdem_nl_players
                                                   where table_id = p_table and in_hand), 1) else 20 end
   where table_id = p_table;
  perform public.casino_holdem_after(p_table, v_bb);
end $$;

create or replace function public.casino_holdem_stand()
returns jsonb language plpgsql security definer set search_path = public as $$
declare u uuid; me public.casino_seats; t public.casino_tables; h public.casino_holdem_tables;
        p public.casino_holdem_nl_players; b bigint; tid bigint;
begin
  u := public.casino_require_loser();
  me := public.casino_holdem_enter(u);
  if me.id is null then
    return jsonb_build_object('table', null, 'balance', (select balance from public.casino_wallets where user_id = u));
  end if;
  tid := me.table_id;
  select * into t from public.casino_tables where id = tid;
  select * into h from public.casino_holdem_tables where table_id = tid;
  select * into p from public.casino_holdem_nl_players where seat_id = me.id;
  if t.phase in ('preflop', 'flop', 'turn', 'river') and p.in_hand and not p.folded then
    if p.allin then
      update public.casino_holdem_nl_players set leaving = true where id = p.id;
      return public.casino_holdem_view(tid, u);
    end if;
    update public.casino_holdem_nl_players set folded = true, acted = true, last_action = 'Left' where id = p.id;
    perform public.casino_holdem_add(p.id, -p.total);
    select * into me from public.casino_seats where id = me.id;
    if (select count(*) from public.casino_holdem_nl_players
         where table_id = tid and in_hand and not folded) <= 1 then
      perform public.casino_holdem_finish(tid, false);
    elsif h.to_act = p.seat
       or (select count(*) <= 1 and coalesce(max(bet), h.cur_bet) >= h.cur_bet from public.casino_holdem_nl_players
            where table_id = tid and in_hand and not folded and not allin) then   -- nobody left with a decision
      perform public.casino_holdem_after(tid, p.seat);
    end if;
  end if;
  if me.riding > 0 then
    perform public.casino_seat_settle(me.id, me.riding, me.riding,
      jsonb_build_object('what', 'holdem cash out', 'table', tid));
  end if;
  perform public.casino_leave('holdem');
  perform public.casino_holdem_bots_upkeep(tid);
  select balance into b from public.casino_wallets where user_id = u;
  return jsonb_build_object('table', null, 'cashed_out', me.riding, 'balance', b);
end $$;

create or replace function public.casino_holdem_view(p_table bigint, p_uid uuid)
returns jsonb language plpgsql stable set search_path = public as $$
declare t public.casino_tables; h public.casino_holdem_tables; me public.casino_seats; mp public.casino_holdem_nl_players;
        betting boolean; showing boolean; v_stack bigint; can jsonb; bal bigint;
begin
  select * into t from public.casino_tables where id = p_table;
  select * into h from public.casino_holdem_tables where table_id = p_table;
  select * into me from public.casino_seats where table_id = p_table and user_id = p_uid and left_at is null;
  select * into mp from public.casino_holdem_nl_players where seat_id = me.id;
  select balance into bal from public.casino_wallets where user_id = p_uid;
  betting := t.phase in ('preflop', 'flop', 'turn', 'river');
  showing := t.phase in ('showdown', 'waiting');
  v_stack := me.riding - case when mp.in_hand and not mp.folded then mp.total else 0 end;
  if betting and h.to_act = mp.seat and mp.in_hand and not mp.folded and not mp.allin then
    can := public.casino_holdem_can(v_stack, mp.bet, h.cur_bet, h.min_raise, mp.locked);
    if (can->>'bet')::boolean or (can->>'raise')::boolean then
      if not exists (select 1 from public.casino_holdem_nl_players o where o.table_id = p_table and o.in_hand
                      and not o.folded and not o.allin and o.id <> mp.id) then
        can := can || '{"bet": false, "raise": false}'::jsonb;   -- everybody else is all in: nobody could call it
      end if;
    end if;
  else
    can := jsonb_build_object('fold', false, 'check', false, 'call', false, 'call_amount', 0,
                              'bet', false, 'raise', false, 'min', null, 'max', null);
  end if;
  return jsonb_build_object(
    'table_id', t.id, 'phase', t.phase, 'hand_no', t.hand_no,
    'solo', public.casino_holdem_is_bot_table(p_table),
    'button', case when t.hand_no > 0 then h.button end, 'sb_seat', h.sb_seat, 'bb_seat', h.bb_seat,
    'blinds', jsonb_build_array(10, 20),
    'board', to_jsonb(coalesce(h.board, '{}')),
    'pots', case when betting then public.casino_holdem_pots(p_table, true)
                 else coalesce((select jsonb_agg(jsonb_build_object('amount', x->'amount', 'eligible', x->'eligible'))
                                  from jsonb_array_elements(h.last_hand->'pots') x), '[]') end,
    'pot_total', case when betting then (select coalesce(sum(total), 0) from public.casino_holdem_nl_players
                                          where table_id = p_table and in_hand)
                      else coalesce((select sum((x->>'amount')::bigint) from jsonb_array_elements(h.last_hand->'pots') x), 0) end,
    'to_act', case when betting then h.to_act end,
    'turn_ends_at', case when betting then t.phase_at end,
    'next_hand_at', case when t.phase = 'showdown' then t.phase_at end,
    'server_now', now(),
    'cur_bet', coalesce(h.cur_bet, 0),
    'min_raise', coalesce(h.min_raise, 20),
    'seats', coalesce((select jsonb_agg(jsonb_build_object(
        'seat', ro.seat, 'name', ro.name, 'me', coalesce(ro.user_id = p_uid, false), 'bot', ro.bot,
        'stack', ro.riding - case when p.in_hand and not p.folded then p.total else 0 end,
        'bet', case when betting and p.in_hand then p.bet else 0 end,
        'in_hand', p.in_hand, 'folded', p.folded, 'allin', p.allin, 'sitting_out', p.sitting_out,
        'cards', case when p.in_hand and p.hole is not null
                       and (coalesce(ro.user_id = p_uid, false) or (showing and p.shown)) then to_jsonb(p.hole) end,
        'last_action', p.last_action,
        'won', case when showing then p.won end,
        'hand_name', case when showing and p.shown then p.hand_name end) order by ro.seat)
      from public.casino_holdem_roster(p_table) ro join public.casino_holdem_nl_players p on p.id = ro.pid), '[]'),
    'me', case when me.id is not null then jsonb_build_object(
        'seat', me.seat, 'stack', v_stack, 'riding', me.riding, 'in_hand', coalesce(mp.in_hand, false),
        'folded', coalesce(mp.folded, false), 'sitting_out', coalesce(mp.sitting_out, false),
        'allin', coalesce(mp.allin, false), 'leaving', coalesce(mp.leaving, false), 'can', can) end,
    'last_hand', case when h.last_hand is not null then h.last_hand - 'board' end,
    'buyin', jsonb_build_object('min', 400, 'max', 10000, 'default', 2000),
    'balance', bal);
end $$;

create or replace function public.casino_holdem_bot_move(p_pid bigint)
returns jsonb language plpgsql volatile set search_path = public as $$
declare p public.casino_holdem_nl_players; h public.casino_holdem_tables; stack bigint; tocall bigint; pot bigint;
        opps int; e numeric; q numeric; odds numeric; rnd numeric := random(); can jsonb; x bigint; mn bigint; mx bigint; v_commit numeric;
begin
  select * into p from public.casino_holdem_nl_players where id = p_pid;
  select * into h from public.casino_holdem_tables where table_id = p.table_id;
  stack := public.casino_holdem_riding(p_pid) - p.total;
  tocall := least(greatest(h.cur_bet - p.bet, 0), stack);
  select coalesce(sum(total), 0) into pot from public.casino_holdem_nl_players where table_id = p.table_id and in_hand;
  select count(*) into opps from public.casino_holdem_nl_players
   where table_id = p.table_id and in_hand and not folded and id <> p_pid;
  can := public.casino_holdem_can(stack, p.bet, h.cur_bet, h.min_raise, p.locked);
  if (can->>'bet')::boolean or (can->>'raise')::boolean then
    if not exists (select 1 from public.casino_holdem_nl_players o where o.table_id = p.table_id and o.in_hand
                    and not o.folded and not o.allin and o.id <> p_pid) then
      can := can || '{"bet": false, "raise": false}'::jsonb;   -- everybody else is all in: nobody could call it
    end if;
  end if;
  e := public.casino_holdem_equity(p.hole, h.board, opps, 60);
  e := least(0.99, greatest(0.01, e + (random() - 0.5) * 0.12 + (p.bot_style - 1) * 0.06));
  q := e * (opps + 1);                       -- 1.0 = an average hand against this many players
  odds := tocall::numeric / greatest(pot + tocall, 1);
  mn := (can->>'min')::bigint; mx := (can->>'max')::bigint;
  v_commit := tocall::numeric / greatest(stack, 1);
  -- raise to: half to most of the pot (after calling)
  x := h.cur_bet + round((pot + tocall) * (0.5 + random() * 0.3));
  x := least(greatest(x, mn), mx);
  -- shoving most of the stack needs a monster
  if x * 2 > p.bet + stack and q < 2.4 then x := null; end if;

  if tocall <= 0 then
    if x is not null and ((can->>'bet')::boolean or (can->>'raise')::boolean) then
      if q > 1.5 and rnd < 0.75 * p.bot_style
         or q > 1.15 and rnd < 0.25 * p.bot_style
         or rnd < 0.05 * p.bot_style then
        return jsonb_build_object('action', case when x >= mx then 'allin' when (can->>'bet')::boolean then 'bet' else 'raise' end,
                                  'amount', x);
      end if;
    end if;
    return jsonb_build_object('action', 'check', 'amount', null);
  end if;
  -- re-raising a big bet takes more
  if x is not null and (can->>'raise')::boolean
     and q > 2.0 + (case when h.cur_bet > 160 then 0.6 else 0 end) and rnd < 0.5 * p.bot_style then
    return jsonb_build_object('action', case when x >= mx then 'allin' else 'raise' end, 'amount', x);
  end if;
  -- the more of the stack a call costs, the better the hand has to be
  if (e >= odds + 0.03 + v_commit * 0.35 and (v_commit < 0.35 or q > 1.5))
     or (tocall <= 20 and q > 0.8) or (rnd < 0.03 and v_commit < 0.1) then
    return jsonb_build_object('action', 'call', 'amount', null);
  end if;
  return jsonb_build_object('action', 'fold', 'amount', null);
end $$;

create or replace function public.casino_holdem_buyin(p_amount bigint)
returns jsonb language plpgsql security definer set search_path = public as $$
declare u uuid; me public.casino_seats; t public.casino_tables; p public.casino_holdem_nl_players;
begin
  u := public.casino_require_loser();
  me := public.casino_my_seat(u, 'holdem');
  if me.id is null then raise exception 'casino: sit down at a table first' using errcode = 'P0001'; end if;
  perform 1 from public.casino_tables where id = me.table_id for update;
  select * into t from public.casino_tables where id = me.table_id;
  if t.phase in ('preflop', 'flop', 'turn', 'river') then
    me := public.casino_holdem_enter(u);   -- brings the hand up to date
  else
    -- between hands: the chips go in first, the next hand is dealt after (casino_holdem_enter would deal it now)
    update public.casino_seats set last_seen = now() where id = me.id and left_at is null returning * into me;
    perform public.casino_holdem_sync(t.id);
  end if;
  if me.id is null then raise exception 'casino: sit down at a table first' using errcode = 'P0001'; end if;
  select * into t from public.casino_tables where id = me.table_id;
  select * into p from public.casino_holdem_nl_players where seat_id = me.id;
  if t.phase in ('preflop', 'flop', 'turn', 'river') and p.in_hand then
    raise exception 'casino: top up between hands' using errcode = 'P0001';
  end if;
  if p_amount is null or p_amount < 1 or me.riding + p_amount > 10000 then
    raise exception 'casino: you can have 400 to 10,000 on the table (you have %)', me.riding using errcode = 'P0001';
  end if;
  if me.riding + p_amount < 400 then
    raise exception 'casino: the buy-in is at least 400' using errcode = 'P0001';
  end if;
  perform public.casino_seat_stake(me.id, p_amount,
    jsonb_build_object('what', 'holdem buy-in', 'table', me.table_id));
  update public.casino_holdem_nl_players set sitting_out = false, timeouts = 0, leaving = false where seat_id = me.id;
  -- a bot table that was waiting on your chips deals right away
  perform public.casino_holdem_tick(me.table_id);
  return public.casino_holdem_view(me.table_id, u);
end $$;

create or replace function public.casino_vpx_collect_internal(p_uid uuid)
returns jsonb language plpgsql security definer set search_path = public as $$
declare r public.casino_rounds;
begin
  select * into r from public.casino_rounds where user_id = p_uid and game = 'poker' and status = 'open' for update;
  if r.id is null or r.state->>'phase' <> 'won' then raise exception 'casino: nothing to collect' using errcode = 'P0001'; end if;
  r := public.casino_vpx_settle(r.id);
  return public.casino_vpx_view(r);   -- on its own line: the view reads the wallet after the win went in
end $$;
