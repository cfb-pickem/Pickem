-- Picky's Losers Casino: "make the poker Texas golden" (Charlie, 2026-12-10).
--
-- No-limit Texas Hold'em, 2 to 6 players, with PICKY BOTS filling the seats of a
-- private solo table. This migration replaces the engine functions of
-- 20261210150500_casino_holdem.sql (same public RPCs, same view shape) and adds:
--   * bots: casino_holdem_solo(p_bots, p_buyin) opens a private table, you plus
--     1 to 5 bots. Bots are decided and acted in SQL during the table tick after
--     a short 1 to 2 s "think", from their own two cards, the board and the pot
--     only (a Monte Carlo equity guess over the cards they cannot see, pot odds,
--     a pinch of randomness). Bot stacks are house money: a bot has no wallet and
--     never touches casino_wallets / casino_ledger. Your wallet moves only through
--     casino_seat_stake (buy-in) and casino_seat_settle (cash out).
--   * the short all-in rule: an all-in raise smaller than a full raise does not
--     reopen the betting for players who already acted (they may call or fold,
--     unless what they face adds up to a full raise).
--   * the showdown names the hand ("Full House, Kings full of 4s").
--   * a 4 s pause on the showdown so the reveal can be read.
--
-- Storage: casino_seats.user_id is NOT NULL (auth.users), so bots cannot have
-- seat rows. Every player at a hold'em table, human or bot, now has a row in
-- casino_holdem_nl_players. Humans point at their casino_seats row (riding lives
-- there, as before); bots carry their own stack in bot_stack. "Riding" means the
-- same thing for both: the stack behind plus what is in the current pot.
-- The old casino_holdem_players table is left in place, unused.
--
-- Additive and re-runnable: create ... if not exists, create or replace function,
-- grants and revokes. Nothing is dropped or deleted.

create table if not exists public.casino_holdem_nl_players (
  id          bigserial primary key,
  table_id    bigint not null references public.casino_tables(id) on delete cascade,
  seat        integer not null check (seat between 1 and 6),
  seat_id     bigint unique references public.casino_seats(id) on delete cascade,   -- humans
  bot         boolean not null default false,
  bot_name    text,
  bot_stack   bigint not null default 0 check (bot_stack >= 0),   -- a bot's riding (house money)
  bot_style   numeric not null default 1,                           -- > 1 looser and pushier
  gone        boolean not null default false,                       -- bot retired
  in_hand     boolean not null default false,
  folded      boolean not null default false,
  allin       boolean not null default false,
  acted       boolean not null default false,
  locked      boolean not null default false,   -- acted, then faced a short all-in: call or fold only
  bet         bigint not null default 0 check (bet >= 0),
  total       bigint not null default 0 check (total >= 0),
  timeouts    integer not null default 0,
  sitting_out boolean not null default false,
  hole        integer[],
  shown       boolean not null default false,
  last_action text,
  won         bigint,
  hand_name   text,
  leaving     boolean not null default false,
  check (bot = (seat_id is null))
);
create index if not exists casino_holdem_nl_players_table_idx on public.casino_holdem_nl_players (table_id);
create unique index if not exists casino_holdem_nl_players_bot_seat
  on public.casino_holdem_nl_players (table_id, seat) where bot and not gone;
alter table public.casino_holdem_nl_players enable row level security;
revoke all on public.casino_holdem_nl_players from public, anon, authenticated;
revoke all on sequence public.casino_holdem_nl_players_id_seq from public, anon, authenticated;


-- ------------------------------------------------------------------ hand names
create or replace function public.casino_holdem_rank_word(p_v int, p_plural boolean)
returns text language sql immutable as $$
  select case when p_plural then
    (array['','Twos','Threes','Fours','Fives','Sixes','Sevens','Eights','Nines','Tens','Jacks','Queens','Kings','Aces'])[p_v]
  else
    (array['','Two','Three','Four','Five','Six','Seven','Eight','Nine','Ten','Jack','Queen','King','Ace'])[p_v] end
$$;

-- "Pair of Aces", "Two Pair, Kings and 7s"... js/casino/holdemLogic.js handDesc()
-- returns the same text for the same score.
create or replace function public.casino_holdem_hand_desc(p_score bigint)
returns text language sql immutable set search_path = public as $$
  select case p_score / 759375
    when 8 then case when r1 = 14 then 'Royal Flush' else 'Straight Flush, ' || public.casino_holdem_rank_word(r1, false) || ' high' end
    when 7 then 'Four of a Kind, ' || public.casino_holdem_rank_word(r1, true)
    when 6 then 'Full House, ' || public.casino_holdem_rank_word(r1, true) || ' full of ' || public.casino_holdem_rank_word(r2, true)
    when 5 then 'Flush, ' || public.casino_holdem_rank_word(r1, false) || ' high'
    when 4 then 'Straight, ' || public.casino_holdem_rank_word(r1, false) || ' high'
    when 3 then 'Three of a Kind, ' || public.casino_holdem_rank_word(r1, true)
    when 2 then 'Two Pair, ' || public.casino_holdem_rank_word(r1, true) || ' and ' || public.casino_holdem_rank_word(r2, true)
    when 1 then 'Pair of ' || public.casino_holdem_rank_word(r1, true)
    else 'High Card, ' || public.casino_holdem_rank_word(r1, false) end
  from (select ((p_score % 759375) / 50625)::int r1, ((p_score % 50625) / 3375)::int r2) x
$$;


-- ------------------------------------------------------------------ players
-- Live players at a table (humans still seated, bots not retired) with riding.
create or replace function public.casino_holdem_roster(p_table bigint)
returns table (pid bigint, seat int, riding bigint, name text, user_id uuid, bot boolean, last_seen timestamptz, seat_id bigint)
language sql stable set search_path = public as $$
  select p.id, p.seat, case when p.bot then p.bot_stack else s.riding end,
         case when p.bot then p.bot_name else s.name end, s.user_id, p.bot, s.last_seen, p.seat_id
    from public.casino_holdem_nl_players p left join public.casino_seats s on s.id = p.seat_id
   where p.table_id = p_table and case when p.bot then not p.gone else s.left_at is null end
$$;

create or replace function public.casino_holdem_riding(p_pid bigint)
returns bigint language sql stable set search_path = public as $$
  select case when p.bot then p.bot_stack else s.riding end
    from public.casino_holdem_nl_players p left join public.casino_seats s on s.id = p.seat_id
   where p.id = p_pid
$$;

-- Move chips on the felt (never the wallet): bot_stack for bots, riding for humans.
create or replace function public.casino_holdem_add(p_pid bigint, p_delta bigint)
returns void language plpgsql set search_path = public as $$
begin
  if p_delta = 0 then return; end if;
  update public.casino_holdem_nl_players set bot_stack = bot_stack + p_delta where id = p_pid and bot;
  update public.casino_seats s set riding = s.riding + p_delta
    from public.casino_holdem_nl_players p
   where p.id = p_pid and not p.bot and s.id = p.seat_id;
end $$;

create or replace function public.casino_holdem_is_bot_table(p_table bigint)
returns boolean language sql stable set search_path = public as $$
  select coalesce((select t.private and t.state ? 'bot_buyin' from public.casino_tables t where t.id = p_table), false)
$$;


-- ------------------------------------------------------------------ engine (internal)
create or replace function public.casino_holdem_sync(p_table bigint)
returns void language sql set search_path = public as $$
  insert into public.casino_holdem_tables (table_id) values (p_table) on conflict do nothing;
  insert into public.casino_holdem_nl_players (table_id, seat, seat_id)
  select s.table_id, s.seat, s.id from public.casino_seats s
   where s.table_id = p_table and s.left_at is null
  on conflict (seat_id) do nothing;
$$;

-- Next seat clockwise after p_from: dealt | live | act | pending.
create or replace function public.casino_holdem_next(p_table bigint, p_from int, p_mode text)
returns int language sql stable set search_path = public as $$
  select p.seat from public.casino_holdem_nl_players p
   where p.table_id = p_table and p.in_hand and
     case p_mode when 'dealt' then true
                 when 'live' then not p.folded
                 when 'act' then not p.folded and not p.allin
                 when 'pending' then not p.folded and not p.allin and
                   (not p.acted or p.bet < (select h.cur_bet from public.casino_holdem_tables h where h.table_id = p_table))
                 else false end
   order by (p.seat <= coalesce(p_from, 0)), p.seat
   limit 1
$$;

-- Give the turn to a seat: 25 s for a human, a 0.9 to 1.8 s "think" for a bot.
create or replace function public.casino_holdem_turn(p_table bigint, p_seat int)
returns void language plpgsql set search_path = public as $$
declare isbot boolean;
begin
  select p.bot into isbot from public.casino_holdem_nl_players p
   where p.table_id = p_table and p.in_hand and not p.folded and p.seat = p_seat limit 1;
  update public.casino_holdem_tables set to_act = p_seat, updated_at = now() where table_id = p_table;
  update public.casino_tables
     set phase_at = now() + case when coalesce(isbot, false) then make_interval(secs => 0.9 + random() * 0.9)
                                 else interval '25 seconds' end,
         updated_at = now()
   where id = p_table;
end $$;

create or replace function public.casino_holdem_pots(p_table bigint, p_collected boolean)
returns jsonb language plpgsql stable set search_path = public as $$
declare lv bigint; prev bigint := 0; amt bigint; pots jsonb := '[]'; elig jsonb; rest bigint;
begin
  for lv in select distinct (p.total - case when p_collected then p.bet else 0 end) a
              from public.casino_holdem_nl_players p
             where p.table_id = p_table and p.in_hand and not p.folded
               and p.total - case when p_collected then p.bet else 0 end > 0
             order by a loop
    select coalesce(sum(least(x.a, lv) - least(x.a, prev)), 0) into amt
      from (select p.total - case when p_collected then p.bet else 0 end a
              from public.casino_holdem_nl_players p where p.table_id = p_table and p.in_hand) x;
    select coalesce(jsonb_agg(p.seat order by p.seat), '[]') into elig
      from public.casino_holdem_nl_players p
     where p.table_id = p_table and p.in_hand and not p.folded
       and p.total - case when p_collected then p.bet else 0 end >= lv;
    if amt > 0 then pots := pots || jsonb_build_array(jsonb_build_object('amount', amt, 'eligible', elig)); end if;
    prev := lv;
  end loop;
  select coalesce(sum(greatest(x.a - prev, 0)), 0) into rest
    from (select p.total - case when p_collected then p.bet else 0 end a
            from public.casino_holdem_nl_players p where p.table_id = p_table and p.in_hand) x;
  if rest > 0 and jsonb_array_length(pots) > 0 then
    pots := jsonb_set(pots, array[(jsonb_array_length(pots) - 1)::text, 'amount'],
                      to_jsonb((pots->(jsonb_array_length(pots) - 1)->>'amount')::bigint + rest));
  end if;
  return pots;
end $$;

-- End the hand: hand back an uncalled bet, award every pot (split pots: odd chips
-- to the first winner left of the button), move chips on the felt, write the
-- showdown summary with each shown hand named.
create or replace function public.casino_holdem_finish(p_table bigint, p_show boolean)
returns void language plpgsql set search_path = public as $$
declare btn int; v_board int[]; hn int; mx bigint; mx2 bigint; nmx int; lv bigint; prev bigint := 0; amt bigint;
        best bigint; wins bigint[]; share bigint; rem bigint; i int; pots jsonb := '[]'; rest bigint;
        r record; lv_seat public.casino_seats;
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

  for lv in select distinct total from public.casino_holdem_nl_players
             where p_show and table_id = p_table and in_hand and not folded and total > 0 order by total loop
    select coalesce(sum(least(total, lv) - least(total, prev)), 0) into amt
      from public.casino_holdem_nl_players where table_id = p_table and in_hand;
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
  select coalesce(sum(greatest(total - prev, 0)), 0) into rest
    from public.casino_holdem_nl_players where table_id = p_table and in_hand;
  if rest > 0 and wins is not null and p_show then
    update public.casino_holdem_nl_players set won = won + rest where id = wins[1];
    pots := jsonb_set(pots, array[(jsonb_array_length(pots) - 1)::text, 'amount'],
                      to_jsonb((pots->(jsonb_array_length(pots) - 1)->>'amount')::bigint + rest));
  end if;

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
  for lv_seat in select s.* from public.casino_holdem_nl_players p join public.casino_seats s on s.id = p.seat_id
                  where p.table_id = p_table and p.leaving and s.left_at is null loop
    if lv_seat.riding > 0 then
      perform public.casino_seat_settle(lv_seat.id, lv_seat.riding, lv_seat.riding,
        jsonb_build_object('what', 'holdem cash out', 'why', 'left after the hand', 'table', p_table));
    end if;
    update public.casino_seats set left_at = now() where id = lv_seat.id;
  end loop;
end $$;

-- Close the street: deal the next one, or run the board out when fewer than two
-- players can still bet.
create or replace function public.casino_holdem_street(p_table bigint)
returns void language plpgsql set search_path = public as $$
declare ph text; btn int; c1 int; c2 int; c3 int;
begin
  loop
    update public.casino_holdem_nl_players set bet = 0, acted = false, locked = false where table_id = p_table and in_hand;
    update public.casino_holdem_nl_players set last_action = null
     where table_id = p_table and in_hand and not folded and not allin;
    select t.phase into ph from public.casino_tables t where t.id = p_table;
    select h.button into btn from public.casino_holdem_tables h where h.table_id = p_table;
    if ph = 'river' then perform public.casino_holdem_finish(p_table, true); return; end if;
    perform public.casino_holdem_draw(p_table);   -- burn
    if ph = 'preflop' then
      c1 := public.casino_holdem_draw(p_table); c2 := public.casino_holdem_draw(p_table); c3 := public.casino_holdem_draw(p_table);
      update public.casino_holdem_tables set board = array[c1, c2, c3], cur_bet = 0, min_raise = 20, to_act = null
       where table_id = p_table;
      update public.casino_tables set phase = 'flop' where id = p_table;
    else
      c1 := public.casino_holdem_draw(p_table);
      update public.casino_holdem_tables set board = board || c1, cur_bet = 0, min_raise = 20, to_act = null
       where table_id = p_table;
      update public.casino_tables set phase = case ph when 'flop' then 'turn' else 'river' end where id = p_table;
    end if;
    if (select count(*) from public.casino_holdem_nl_players
         where table_id = p_table and in_hand and not folded and not allin) >= 2 then
      perform public.casino_holdem_turn(p_table, public.casino_holdem_next(p_table, btn, 'act'));
      return;
    end if;
  end loop;
end $$;

-- After a seat acts: end the hand, pass the turn, or close the street.
create or replace function public.casino_holdem_after(p_table bigint, p_from int)
returns void language plpgsql set search_path = public as $$
declare nxt int; n_act int; top_bet bigint; cur bigint;
begin
  if (select count(*) from public.casino_holdem_nl_players
       where table_id = p_table and in_hand and not folded) <= 1 then
    perform public.casino_holdem_finish(p_table, false);
    return;
  end if;
  select count(*), max(bet) into n_act, top_bet from public.casino_holdem_nl_players
   where table_id = p_table and in_hand and not folded and not allin;
  select cur_bet into cur from public.casino_holdem_tables where table_id = p_table;
  if n_act = 0 or (n_act = 1 and top_bet >= cur) then
    perform public.casino_holdem_street(p_table);
    return;
  end if;
  nxt := public.casino_holdem_next(p_table, p_from, 'pending');
  if nxt is not null then
    perform public.casino_holdem_turn(p_table, nxt);
  else
    perform public.casino_holdem_street(p_table);
  end if;
end $$;

-- Start a hand with this deck (padded with the unused cards in order). The tick
-- passes a shuffled deck; SQL tests pass a stacked one (EXECUTE revoked).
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

-- Cash out and stand up every human seat idle 90 s. Only called between hands.
create or replace function public.casino_holdem_stand_idle(p_table bigint)
returns void language plpgsql set search_path = public as $$
declare s public.casino_seats;
begin
  for s in select * from public.casino_seats
            where table_id = p_table and left_at is null and last_seen < now() - interval '90 seconds' for update loop
    if s.riding > 0 then
      perform public.casino_seat_settle(s.id, s.riding, s.riding,
        jsonb_build_object('what', 'holdem cash out', 'why', 'idle', 'table', p_table));
    end if;
    update public.casino_seats set left_at = now() where id = s.id;
  end loop;
end $$;


-- ------------------------------------------------------------------ actions
-- What a player may do right now. Amounts for bet/raise are "raise to" totals.
-- p_locked: this player already acted and only faces a short all-in since, so
-- the betting is not reopened for them (no raise unless it adds up to a full one).
create or replace function public.casino_holdem_can(p_stack bigint, p_bet bigint, p_cur bigint, p_min_raise bigint, p_locked boolean)
returns jsonb language sql immutable as $$
  select jsonb_build_object(
    'fold', true,
    'check', p_cur - p_bet <= 0,
    'call', p_cur - p_bet > 0 and p_stack > 0,
    'call_amount', least(greatest(p_cur - p_bet, 0), p_stack),
    'bet', p_cur = 0 and p_stack > 0,
    'raise', p_cur > 0 and p_stack > p_cur - p_bet and (not p_locked or p_cur - p_bet >= p_min_raise),
    'min', least(p_cur + p_min_raise, p_bet + p_stack),
    'max', p_bet + p_stack)
$$;
create or replace function public.casino_holdem_can(p_stack bigint, p_bet bigint, p_cur bigint, p_min_raise bigint)
returns jsonb language sql immutable as $$
  select public.casino_holdem_can(p_stack, p_bet, p_cur, p_min_raise, false)
$$;

-- One move by one player (human or bot). The caller checked it is their turn.
create or replace function public.casino_holdem_play(p_table bigint, p_pid bigint, p_action text, p_amount bigint)
returns void language plpgsql set search_path = public as $$
declare h public.casino_holdem_tables; p public.casino_holdem_nl_players; v_stack bigint; tocall bigint;
        x bigint; amt bigint; full_raise boolean; may_raise boolean;
begin
  select * into h from public.casino_holdem_tables where table_id = p_table;
  select * into p from public.casino_holdem_nl_players where id = p_pid;
  v_stack := public.casino_holdem_riding(p_pid) - p.total;
  tocall := h.cur_bet - p.bet;

  if p_action = 'fold' then
    update public.casino_holdem_nl_players set folded = true, last_action = 'Fold' where id = p_pid;
    perform public.casino_holdem_add(p_pid, -p.total);
  elsif p_action = 'check' or (p_action = 'call' and tocall <= 0) then
    if tocall > 0 then
      raise exception 'casino: it''s % to call', tocall using errcode = 'P0001';
    end if;
    update public.casino_holdem_nl_players set last_action = 'Check' where id = p_pid;
  elsif p_action = 'call' then
    amt := least(tocall, v_stack);
    update public.casino_holdem_nl_players
       set bet = bet + amt, total = total + amt, allin = (amt = v_stack),
           last_action = case when amt = v_stack then 'All in' else 'Call ' || amt end
     where id = p_pid;
  elsif p_action in ('bet', 'raise', 'allin') then
    may_raise := not p.locked or tocall >= h.min_raise;
    if p_action = 'allin' then
      x := p.bet + v_stack;
    else
      x := p_amount;
      if x is null or x <= h.cur_bet then
        raise exception 'casino: raise to more than %', h.cur_bet using errcode = 'P0001';
      end if;
      if x > p.bet + v_stack then
        raise exception 'casino: you only have %', v_stack using errcode = 'P0001';
      end if;
    end if;
    if x <= h.cur_bet then
      -- all in for no more than the current bet: a call
      update public.casino_holdem_nl_players
         set bet = bet + v_stack, total = total + v_stack, allin = true, last_action = 'All in'
       where id = p_pid;
    else
      if not may_raise then
        raise exception 'casino: a short all in does not reopen the betting: call or fold' using errcode = 'P0001';
      end if;
      full_raise := x - h.cur_bet >= h.min_raise;
      if not full_raise and x < p.bet + v_stack then
        raise exception 'casino: the minimum is %', h.cur_bet + h.min_raise using errcode = 'P0001';
      end if;
      amt := x - p.bet;
      update public.casino_holdem_nl_players
         set bet = x, total = total + amt, allin = (amt = v_stack),
             last_action = case when amt = v_stack then 'All in ' || x
                                when h.cur_bet = 0 then 'Bet ' || x else 'Raise to ' || x end
       where id = p_pid;
      update public.casino_holdem_tables
         set cur_bet = x, min_raise = case when full_raise then x - h.cur_bet else min_raise end
       where table_id = p_table;
      if full_raise then
        update public.casino_holdem_nl_players set acted = false, locked = false
         where table_id = p_table and in_hand and not folded and not allin and id <> p_pid;
      else
        -- short all-in: whoever already acted must answer it but may not re-raise
        update public.casino_holdem_nl_players set locked = locked or acted, acted = false
         where table_id = p_table and in_hand and not folded and not allin and id <> p_pid;
      end if;
    end if;
  else
    raise exception 'casino: no such move' using errcode = 'P0001';
  end if;
  update public.casino_holdem_nl_players set acted = true, locked = false, timeouts = 0, sitting_out = false
   where id = p_pid;
  perform public.casino_holdem_after(p_table, p.seat);
end $$;


-- ------------------------------------------------------------------ bots
-- Chance that p_hole beats p_opps random hands by the river, from what a player
-- at the table can know: own cards and the board. Unknown cards are sampled from
-- the 52 minus those (never the real deck, never anyone's hole cards).
create or replace function public.casino_holdem_equity(p_hole int[], p_board int[], p_opps int, p_iters int)
returns numeric language plpgsql volatile set search_path = public as $$
declare unk int[]; n int; need int; b int[]; nb int; my bigint; best bigint; s bigint; o int; i int; j int; r int; tmp int;
        score numeric := 0;
begin
  p_board := coalesce(p_board, '{}');
  p_opps := least(greatest(coalesce(p_opps, 1), 1), 4);
  nb := 5 - cardinality(p_board);
  need := nb + 2 * p_opps;
  unk := array(select c from generate_series(0, 51) c where c <> all(p_hole || p_board));
  n := cardinality(unk);
  for i in 1..p_iters loop
    -- partial Fisher-Yates: unk[1..need] become a fresh random draw
    for j in 1..need loop
      r := j + floor(random() * (n - j + 1))::int;
      tmp := unk[j]; unk[j] := unk[r]; unk[r] := tmp;
    end loop;
    b := p_board || unk[1:nb];
    my := public.casino_holdem_rank7(p_hole || b);
    best := 0;
    for o in 1..p_opps loop
      s := public.casino_holdem_rank7(unk[nb + 2 * o - 1:nb + 2 * o] || b);
      if s > best then best := s; end if;
    end loop;
    if my > best then score := score + 1; elsif my = best then score := score + 0.5; end if;
  end loop;
  return score / p_iters;
end $$;

-- A bot's move: {"action": ..., "amount": raise-to or null}. Hand strength vs the
-- live opponents, pot odds, a little randomness and the bot's style.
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

create or replace function public.casino_holdem_bot_act(p_table bigint, p_pid bigint)
returns void language plpgsql set search_path = public as $$
declare m jsonb; p public.casino_holdem_nl_players; h public.casino_holdem_tables;
begin
  m := public.casino_holdem_bot_move(p_pid);
  begin
    perform public.casino_holdem_play(p_table, p_pid, m->>'action', (m->>'amount')::bigint);
  exception when others then
    -- never let a bot stall the table: check if free, else fold
    select * into p from public.casino_holdem_nl_players where id = p_pid;
    select * into h from public.casino_holdem_tables where table_id = p_table;
    perform public.casino_holdem_play(p_table, p_pid, case when p.bet >= h.cur_bet then 'check' else 'fold' end, null);
  end;
end $$;

-- Picky's bot names: smug, original, nobody real.
create or replace function public.casino_holdem_bot_names()
returns text[] language sql immutable as $$
  select array['Bracket Buster 3000', 'Fourth and Fold', 'Garbage Time', 'Pick Six', 'The Backdoor Cover',
               'Lock of the Week', 'Moral Victory', 'Strength of Schedule', 'Recruiting Bust', 'Mr. Fair Catch',
               'The Bye Week', 'Upset Alert', 'Clock Killer', 'Waiver Wire', 'Commissioner''s Pet',
               'Two Point Try', 'Ref Show Me Replay', 'Trap Game', 'Hot Seat', 'Prevent Defense']
$$;

create or replace function public.casino_holdem_add_bot(p_table bigint, p_seat int, p_stack bigint)
returns void language plpgsql set search_path = public as $$
declare nm text;
begin
  select n into nm from unnest(public.casino_holdem_bot_names()) n
   where n not in (select coalesce(bot_name, '') from public.casino_holdem_nl_players where table_id = p_table and bot)
   order by random() limit 1;
  if nm is null then
    select n || ' II' into nm from unnest(public.casino_holdem_bot_names()) n order by random() limit 1;
  end if;
  insert into public.casino_holdem_nl_players (table_id, seat, bot, bot_name, bot_stack, bot_style)
  values (p_table, p_seat, true, nm, p_stack, round((0.8 + random() * 0.45)::numeric, 2));
end $$;

-- Between hands at a bot table: busted bots get replaced (fresh house money);
-- with no human left, the bots go home.
create or replace function public.casino_holdem_bots_upkeep(p_table bigint)
returns void language plpgsql set search_path = public as $$
declare r record; v_buy bigint;
begin
  if not public.casino_holdem_is_bot_table(p_table) then return; end if;
  if not exists (select 1 from public.casino_seats s where s.table_id = p_table and s.left_at is null) then
    update public.casino_holdem_nl_players set gone = true where table_id = p_table and bot and not gone;
    return;
  end if;
  v_buy := coalesce((select (state->>'bot_buyin')::bigint from public.casino_tables where id = p_table), 2000);
  for r in select id, seat from public.casino_holdem_nl_players
            where table_id = p_table and bot and not gone and bot_stack = 0 loop
    update public.casino_holdem_nl_players set gone = true where id = r.id;
    perform public.casino_holdem_add_bot(p_table, r.seat, v_buy);
  end loop;
end $$;


-- ------------------------------------------------------------------ tick
-- The lazy tick. Caller holds the table row lock. Runs every transition that is
-- due: a bot's move once its think time is up, auto check/fold an expired (or
-- sitting-out) human turn, start the next hand.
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
        perform public.casino_holdem_start_hand(p_table, (select array_agg(c order by random()) from generate_series(0, 51) c));
      else
        if t.phase <> 'waiting' then
          update public.casino_tables set phase = 'waiting', phase_at = now(), updated_at = now() where id = p_table;
        end if;
        exit;
      end if;
    end if;
  end loop;
end $$;


-- ------------------------------------------------------------------ view
-- The table as this user may see it: never the deck, never anyone else's hole
-- cards before they reach a showdown.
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

create or replace function public.casino_holdem_enter(p_uid uuid)
returns public.casino_seats language plpgsql set search_path = public as $$
declare me public.casino_seats;
begin
  me := public.casino_my_seat(p_uid, 'holdem');
  if me.id is null then return me; end if;
  perform 1 from public.casino_tables where id = me.table_id for update;
  update public.casino_seats set last_seen = now() where id = me.id and left_at is null;
  perform public.casino_holdem_tick(me.table_id);
  return public.casino_my_seat(p_uid, 'holdem');
end $$;


-- ------------------------------------------------------------------ public RPCs
create or replace function public.casino_holdem_state()
returns jsonb language plpgsql security definer set search_path = public as $$
declare u uuid; me public.casino_seats;
begin
  u := public.casino_require_loser();
  me := public.casino_holdem_enter(u);
  if me.id is null then
    return jsonb_build_object('table', null, 'balance', (select balance from public.casino_wallets where user_id = u));
  end if;
  return public.casino_holdem_view(me.table_id, u);
end $$;

create or replace function public.casino_holdem_buyin(p_amount bigint)
returns jsonb language plpgsql security definer set search_path = public as $$
declare u uuid; me public.casino_seats; t public.casino_tables; p public.casino_holdem_nl_players;
begin
  u := public.casino_require_loser();
  me := public.casino_holdem_enter(u);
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
  update public.casino_holdem_nl_players set sitting_out = false, timeouts = 0 where seat_id = me.id;
  -- a bot table that was waiting on your chips deals right away
  perform public.casino_holdem_tick(me.table_id);
  return public.casino_holdem_view(me.table_id, u);
end $$;

create or replace function public.casino_holdem_act(p_action text, p_amount bigint default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare u uuid; me public.casino_seats; t public.casino_tables; h public.casino_holdem_tables;
        p public.casino_holdem_nl_players;
begin
  u := public.casino_require_loser();
  me := public.casino_holdem_enter(u);
  if me.id is null then raise exception 'casino: sit down at a table first' using errcode = 'P0001'; end if;
  select * into p from public.casino_holdem_nl_players where seat_id = me.id;
  if p_action = 'back' then
    update public.casino_holdem_nl_players set sitting_out = false, timeouts = 0 where seat_id = me.id;
    perform public.casino_holdem_tick(me.table_id);
    return public.casino_holdem_view(me.table_id, u);
  end if;
  select * into t from public.casino_tables where id = me.table_id;
  select * into h from public.casino_holdem_tables where table_id = me.table_id;
  if t.phase not in ('preflop', 'flop', 'turn', 'river') or h.to_act is distinct from p.seat
     or not p.in_hand or p.folded or p.allin then
    raise exception 'casino: not your turn' using errcode = 'P0001';
  end if;
  perform public.casino_holdem_play(me.table_id, p.id, p_action, p_amount);
  return public.casino_holdem_view(me.table_id, u);
end $$;

-- Stand up. Always works (see 20261210150500_casino_holdem.sql). At a bot table
-- the bots go home with you.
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
    elsif h.to_act = p.seat then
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

-- Solo: a private table, you plus p_bots Picky bots (1 to 5, default 3). Your
-- buy-in comes out of your wallet like any table; each bot gets the same stack
-- of house money. Already at a bot table: you go back to it.
create or replace function public.casino_holdem_solo(p_bots int default 3, p_buyin bigint default 2000)
returns jsonb language plpgsql security definer set search_path = public as $$
declare u uuid; me public.casino_seats; t public.casino_tables; sid bigint; i int;
begin
  u := public.casino_require_loser();
  perform pg_advisory_xact_lock(hashtext('casino_sit:holdem'));
  me := public.casino_my_seat(u, 'holdem');
  if me.id is not null then
    if public.casino_holdem_is_bot_table(me.table_id) then
      perform public.casino_holdem_enter(u);
      return public.casino_holdem_view(me.table_id, u);
    end if;
    raise exception 'casino: leave your table first' using errcode = 'P0001';
  end if;
  p_bots := coalesce(p_bots, 3);
  if p_bots < 1 or p_bots > 5 then
    raise exception 'casino: pick 1 to 5 bots' using errcode = 'P0001';
  end if;
  if p_buyin is null or p_buyin < 400 or p_buyin > 10000 then
    raise exception 'casino: the buy-in is 400 to 10,000' using errcode = 'P0001';
  end if;
  insert into public.casino_tables (game, private, max_seats, state)
  values ('holdem', true, p_bots + 1, jsonb_build_object('bots', p_bots, 'bot_buyin', p_buyin))
  returning * into t;
  insert into public.casino_seats (table_id, seat, game, user_id, name)
  values (t.id, 1, 'holdem', u, public.casino_name(u)) returning id into sid;
  perform public.casino_holdem_sync(t.id);
  perform public.casino_seat_stake(sid, p_buyin, jsonb_build_object('what', 'holdem buy-in', 'table', t.id, 'solo', true));
  for i in 1..p_bots loop
    perform public.casino_holdem_add_bot(t.id, i + 1, p_buyin);
  end loop;
  perform 1 from public.casino_tables where id = t.id for update;
  perform public.casino_holdem_tick(t.id);
  return public.casino_holdem_view(t.id, u);
end $$;


-- Internals are not callable from the browser (Supabase grants EXECUTE on new
-- functions to the API roles by default).
revoke execute on function public.casino_holdem_rank_word(int, boolean) from public, anon, authenticated;
revoke execute on function public.casino_holdem_hand_desc(bigint) from public, anon, authenticated;
revoke execute on function public.casino_holdem_roster(bigint) from public, anon, authenticated;
revoke execute on function public.casino_holdem_riding(bigint) from public, anon, authenticated;
revoke execute on function public.casino_holdem_add(bigint, bigint) from public, anon, authenticated;
revoke execute on function public.casino_holdem_is_bot_table(bigint) from public, anon, authenticated;
revoke execute on function public.casino_holdem_sync(bigint) from public, anon, authenticated;
revoke execute on function public.casino_holdem_next(bigint, int, text) from public, anon, authenticated;
revoke execute on function public.casino_holdem_turn(bigint, int) from public, anon, authenticated;
revoke execute on function public.casino_holdem_pots(bigint, boolean) from public, anon, authenticated;
revoke execute on function public.casino_holdem_finish(bigint, boolean) from public, anon, authenticated;
revoke execute on function public.casino_holdem_street(bigint) from public, anon, authenticated;
revoke execute on function public.casino_holdem_after(bigint, int) from public, anon, authenticated;
revoke execute on function public.casino_holdem_start_hand(bigint, int[]) from public, anon, authenticated;
revoke execute on function public.casino_holdem_stand_idle(bigint) from public, anon, authenticated;
revoke execute on function public.casino_holdem_can(bigint, bigint, bigint, bigint, boolean) from public, anon, authenticated;
revoke execute on function public.casino_holdem_can(bigint, bigint, bigint, bigint) from public, anon, authenticated;
revoke execute on function public.casino_holdem_play(bigint, bigint, text, bigint) from public, anon, authenticated;
revoke execute on function public.casino_holdem_equity(int[], int[], int, int) from public, anon, authenticated;
revoke execute on function public.casino_holdem_bot_move(bigint) from public, anon, authenticated;
revoke execute on function public.casino_holdem_bot_act(bigint, bigint) from public, anon, authenticated;
revoke execute on function public.casino_holdem_bot_names() from public, anon, authenticated;
revoke execute on function public.casino_holdem_add_bot(bigint, int, bigint) from public, anon, authenticated;
revoke execute on function public.casino_holdem_bots_upkeep(bigint) from public, anon, authenticated;
revoke execute on function public.casino_holdem_tick(bigint) from public, anon, authenticated;
revoke execute on function public.casino_holdem_view(bigint, uuid) from public, anon, authenticated;
revoke execute on function public.casino_holdem_enter(uuid) from public, anon, authenticated;
revoke execute on function public.casino_holdem_state() from public, anon;
revoke execute on function public.casino_holdem_buyin(bigint) from public, anon;
revoke execute on function public.casino_holdem_act(text, bigint) from public, anon;
revoke execute on function public.casino_holdem_stand() from public, anon;
revoke execute on function public.casino_holdem_solo(int, bigint) from public, anon;
grant execute on function public.casino_holdem_state() to authenticated;
grant execute on function public.casino_holdem_buyin(bigint) to authenticated;
grant execute on function public.casino_holdem_act(text, bigint) to authenticated;
grant execute on function public.casino_holdem_stand() to authenticated;
grant execute on function public.casino_holdem_solo(int, bigint) to authenticated;
