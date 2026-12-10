-- Picky's Losers Casino: multiplayer No-Limit Texas Hold'em.
--
-- Real eliminated players at shared tables of 2 to 6 seats (core casino_tables /
-- casino_seats, game 'holdem'). Ported from bach-casino 002_shoe_poker.sql:
-- blinds, a turn timer with auto check/fold, side pots, split pots, best 5 of 7,
-- hole cards only to their owner until showdown, and lazy advancement by
-- whoever polls (no cron).
--
-- Rules: blinds 10/20, buy-in 400 to 10,000 (you can top up between hands, up to
-- 10,000 on the table). A hand starts by itself when 2+ seated players have
-- chips, 3 s after the last one ended. Button moves every hand. 25 s per turn:
-- time out and you check if you can, else fold. Two straight timeouts and you sit
-- out (skipped) until you come back with casino_holdem_act('back') or act again.
-- A seat idle 90 s between hands is cashed out and stood up.
--
-- MONEY: casino_seats.riding is everything the player owns on the felt: the
-- stack behind plus what they have put in the current pot while still live.
-- Folding gives up the chips you put in (riding drops by them right away), so
-- a folded player's riding is exactly their stack and they can stand up and cash
-- out mid-hand. When a hand ends, each live player's riding drops by what they
-- put in and every winner's riding rises by what they won, so the sum of riding
-- across a table is the same before and after every hand. The wallet only moves
-- on a buy-in (casino_seat_stake) and on standing up (casino_seat_settle).
--
-- Cards are 0..51: rank = card % 13 (0 = A .. 12 = K), suit = card / 13.
-- Deal order from the deck: one card to each player starting left of the
-- button, then a second round the same way; then burn, flop x3, burn, turn,
-- burn, river.
--
-- Additive and re-runnable: create table if not exists, create or replace.

create table if not exists public.casino_holdem_tables (
  table_id   bigint primary key references public.casino_tables(id) on delete cascade,
  button     integer not null default 0,
  sb_seat    integer,
  bb_seat    integer,
  deck       integer[] not null default '{}',
  deck_pos   integer not null default 0,          -- cards drawn so far
  board      integer[] not null default '{}',
  cur_bet    bigint not null default 0,           -- the bet to match this street
  min_raise  bigint not null default 20,          -- size of the last full raise
  to_act     integer,                             -- seat number
  last_hand  jsonb,                               -- showdown summary of the last finished hand
  updated_at timestamptz not null default now()
);

-- One row per casino_seats row that ever sat at a hold'em table (keyed by the
-- seat row id, so a seat number reused mid-hand by a new player is a new row).
create table if not exists public.casino_holdem_players (
  seat_id     bigint primary key references public.casino_seats(id) on delete cascade,
  table_id    bigint not null references public.casino_tables(id) on delete cascade,
  seat        integer not null,
  in_hand     boolean not null default false,    -- dealt into the current (or just finished) hand
  folded      boolean not null default false,
  allin       boolean not null default false,
  acted       boolean not null default false,    -- has acted since the last raise this street
  bet         bigint not null default 0 check (bet >= 0),     -- put in this street
  total       bigint not null default 0 check (total >= 0),   -- put in this hand
  timeouts    integer not null default 0,         -- straight timeouts
  sitting_out boolean not null default false,
  hole        integer[],
  shown       boolean not null default false,     -- reached a showdown: cards public
  last_action text,
  won         bigint,
  hand_name   text,
  leaving     boolean not null default false     -- stood up while all in: cash out + leave when the hand ends
);
do $$ begin
  if not exists (select 1 from information_schema.columns where table_schema = 'public'
                  and table_name = 'casino_holdem_players' and column_name = 'leaving') then
    alter table public.casino_holdem_players add column leaving boolean not null default false;
  end if;
end $$;
create index if not exists casino_holdem_players_table_idx on public.casino_holdem_players (table_id);

alter table public.casino_holdem_tables  enable row level security;
alter table public.casino_holdem_players enable row level security;
revoke all on public.casino_holdem_tables  from public, anon, authenticated;
revoke all on public.casino_holdem_players from public, anon, authenticated;


-- ------------------------------------------------------------------ evaluator
-- Score of the best 5 of up to 7 cards: category * 15^5 + tiebreak ranks in base
-- 15 (rank values 2..14, ace high; the wheel A-2-3-4-5 is a 5-high straight).
-- Higher wins, equal ties. js/casino/holdemLogic.js rank7() returns the same
-- number for the same cards.
create or replace function public.casino_holdem_straight_hi(p int[])
returns int language plpgsql immutable set search_path = public as $$
declare a int[]; x int; prev int := -1; run int := 0;
begin
  select array_agg(distinct v order by v desc) into a from unnest(p) v;
  if a is null then return 0; end if;
  if 14 = any(a) then a := a || 1; end if;
  foreach x in array a loop
    if x = prev - 1 then run := run + 1; else run := 1; end if;
    if run >= 5 then return x + 4; end if;
    prev := x;
  end loop;
  return 0;
end $$;

create or replace function public.casino_holdem_rank7(p_cards int[])
returns bigint language plpgsql immutable set search_path = public as $$
declare r int[] := '{}'; s int[] := '{}'; cnt int[] := array_fill(0, array[15]); c int; v int; fs int; fr int[]; hi int;
        quads int[] := '{}'; trips int[] := '{}'; pairs int[] := '{}'; singles int[] := '{}'; k int;
        B4 constant bigint := 759375; B3 constant bigint := 50625; B2 constant bigint := 3375;
        B1 constant bigint := 225; B0 constant bigint := 15;
begin
  if p_cards is null or cardinality(p_cards) = 0 then return 0; end if;
  foreach c in array p_cards loop
    if c is null or c < 0 or c > 51 then raise exception 'casino: bad card %', c using errcode = 'P0001'; end if;
    v := case when c % 13 = 0 then 14 else c % 13 + 1 end;
    r := r || v; s := s || (c / 13); cnt[v] := cnt[v] + 1;
  end loop;
  select x into fs from unnest(s) x group by x having count(*) >= 5;
  if fs is not null then
    select array_agg(rv order by rv desc) into fr from unnest(r, s) as u(rv, sv) where sv = fs;
    hi := public.casino_holdem_straight_hi(fr);
    if hi > 0 then return 8 * B4 + hi * B3; end if;
  end if;
  for v in reverse 14..2 loop
    if cnt[v] = 4 then quads := quads || v; elsif cnt[v] = 3 then trips := trips || v;
    elsif cnt[v] = 2 then pairs := pairs || v; elsif cnt[v] = 1 then singles := singles || v; end if;
  end loop;
  if cardinality(quads) > 0 then
    select max(x) into k from unnest(r) x where x <> quads[1];
    return 7 * B4 + quads[1] * B3 + coalesce(k, 0) * B2;
  end if;
  if cardinality(trips) > 0 and (cardinality(trips) > 1 or cardinality(pairs) > 0) then
    return 6 * B4 + trips[1] * B3 + greatest(coalesce(trips[2], 0), coalesce(pairs[1], 0)) * B2;
  end if;
  if fs is not null then
    return 5 * B4 + fr[1] * B3 + fr[2] * B2 + fr[3] * B1 + fr[4] * B0 + fr[5];
  end if;
  hi := public.casino_holdem_straight_hi(r);
  if hi > 0 then return 4 * B4 + hi * B3; end if;
  if cardinality(trips) > 0 then
    return 3 * B4 + trips[1] * B3 + coalesce(singles[1], 0) * B2 + coalesce(singles[2], 0) * B1;
  end if;
  if cardinality(pairs) >= 2 then
    return 2 * B4 + pairs[1] * B3 + pairs[2] * B2 + greatest(coalesce(pairs[3], 0), coalesce(singles[1], 0)) * B1;
  end if;
  if cardinality(pairs) = 1 then
    return 1 * B4 + pairs[1] * B3 + coalesce(singles[1], 0) * B2 + coalesce(singles[2], 0) * B1 + coalesce(singles[3], 0) * B0;
  end if;
  return coalesce(singles[1], 0) * B3 + coalesce(singles[2], 0) * B2 + coalesce(singles[3], 0) * B1
       + coalesce(singles[4], 0) * B0 + coalesce(singles[5], 0);
end $$;

create or replace function public.casino_holdem_hand_name(p_score bigint)
returns text language sql immutable as $$
  select case p_score / 759375
    when 8 then case when (p_score % 759375) / 50625 = 14 then 'Royal Flush' else 'Straight Flush' end
    when 7 then 'Four of a Kind' when 6 then 'Full House' when 5 then 'Flush' when 4 then 'Straight'
    when 3 then 'Three of a Kind' when 2 then 'Two Pair' when 1 then 'Pair' else 'High Card' end
$$;


-- ------------------------------------------------------------------ engine (internal)
-- Make sure the table has its hold'em row and every live seat has a player row.
create or replace function public.casino_holdem_sync(p_table bigint)
returns void language sql set search_path = public as $$
  insert into public.casino_holdem_tables (table_id) values (p_table) on conflict do nothing;
  insert into public.casino_holdem_players (seat_id, table_id, seat)
  select s.id, s.table_id, s.seat from public.casino_seats s
   where s.table_id = p_table and s.left_at is null
  on conflict do nothing;
$$;

create or replace function public.casino_holdem_draw(p_table bigint)
returns int language sql set search_path = public as $$
  update public.casino_holdem_tables set deck_pos = deck_pos + 1 where table_id = p_table
  returning deck[deck_pos];
$$;

-- Next seat clockwise after p_from that matches p_mode: dealt (in the hand),
-- live (not folded), act (can still bet), pending (can bet and still owes an
-- action this street).
create or replace function public.casino_holdem_next(p_table bigint, p_from int, p_mode text)
returns int language sql stable set search_path = public as $$
  select p.seat from public.casino_holdem_players p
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

-- Pots built from what each player has put in. p_collected: only chips from
-- finished streets (the pots in the middle while a street is being bet).
-- Same algorithm as holdemLogic.buildPots: one layer per distinct amount among
-- live players; folded chips count toward the layers they reach; anything above
-- the top live layer joins the last pot.
create or replace function public.casino_holdem_pots(p_table bigint, p_collected boolean)
returns jsonb language plpgsql stable set search_path = public as $$
declare lv bigint; prev bigint := 0; amt bigint; pots jsonb := '[]'; elig jsonb; rest bigint;
begin
  for lv in select distinct (p.total - case when p_collected then p.bet else 0 end) a
              from public.casino_holdem_players p
             where p.table_id = p_table and p.in_hand and not p.folded
               and p.total - case when p_collected then p.bet else 0 end > 0
             order by a loop
    select coalesce(sum(least(x.a, lv) - least(x.a, prev)), 0) into amt
      from (select p.total - case when p_collected then p.bet else 0 end a
              from public.casino_holdem_players p where p.table_id = p_table and p.in_hand) x;
    select coalesce(jsonb_agg(p.seat order by p.seat), '[]') into elig
      from public.casino_holdem_players p
     where p.table_id = p_table and p.in_hand and not p.folded
       and p.total - case when p_collected then p.bet else 0 end >= lv;
    if amt > 0 then pots := pots || jsonb_build_array(jsonb_build_object('amount', amt, 'eligible', elig)); end if;
    prev := lv;
  end loop;
  select coalesce(sum(greatest(x.a - prev, 0)), 0) into rest
    from (select p.total - case when p_collected then p.bet else 0 end a
            from public.casino_holdem_players p where p.table_id = p_table and p.in_hand) x;
  if rest > 0 and jsonb_array_length(pots) > 0 then
    pots := jsonb_set(pots, array[(jsonb_array_length(pots) - 1)::text, 'amount'],
                      to_jsonb((pots->(jsonb_array_length(pots) - 1)->>'amount')::bigint + rest));
  end if;
  return pots;
end $$;

-- End the hand: hand back an uncalled bet, award every pot (split pots: odd
-- chips to the first winner left of the button), move the chips between seats'
-- riding, write the showdown summary.
create or replace function public.casino_holdem_finish(p_table bigint, p_show boolean)
returns void language plpgsql set search_path = public as $$
declare btn int; v_board int[]; hn int; mx bigint; mx2 bigint; nmx int; lv bigint; prev bigint := 0; amt bigint;
        best bigint; wins bigint[]; share bigint; rem bigint; i int; pots jsonb := '[]'; rest bigint;
        lv_seat public.casino_seats;
begin
  select h.button, h.board into btn, v_board from public.casino_holdem_tables h where h.table_id = p_table;
  select t.hand_no into hn from public.casino_tables t where t.id = p_table;

  -- uncalled part of the biggest bet goes back behind (riding already holds it)
  select max(total) into mx from public.casino_holdem_players where table_id = p_table and in_hand;
  select count(*) into nmx from public.casino_holdem_players where table_id = p_table and in_hand and total = mx;
  if nmx = 1 then
    select coalesce(max(total), 0) into mx2 from public.casino_holdem_players
     where table_id = p_table and in_hand and total < mx;
    update public.casino_holdem_players set total = mx2, bet = greatest(bet - (mx - mx2), 0)
     where table_id = p_table and in_hand and total = mx and not folded;
  end if;

  update public.casino_holdem_players set won = 0 where table_id = p_table and in_hand;
  if p_show then
    update public.casino_holdem_players
       set shown = true, hand_name = public.casino_holdem_hand_name(public.casino_holdem_rank7(hole || v_board))
     where table_id = p_table and in_hand and not folded;
  end if;

  if not p_show then
    -- everyone else folded: the last live player takes it all, no cards shown
    select array_agg(seat_id) into wins from public.casino_holdem_players
     where table_id = p_table and in_hand and not folded;
    select coalesce(sum(total), 0) into amt from public.casino_holdem_players where table_id = p_table and in_hand;
    update public.casino_holdem_players set won = amt where seat_id = wins[1];
    pots := jsonb_build_array(jsonb_build_object('amount', amt,
      'eligible', (select jsonb_agg(seat) from public.casino_holdem_players where seat_id = wins[1]),
      'winners', (select jsonb_agg(seat) from public.casino_holdem_players where seat_id = wins[1])));
    prev := (select max(total) from public.casino_holdem_players where table_id = p_table and in_hand);
  end if;

  for lv in select distinct total from public.casino_holdem_players
             where p_show and table_id = p_table and in_hand and not folded and total > 0 order by total loop
    select coalesce(sum(least(total, lv) - least(total, prev)), 0) into amt
      from public.casino_holdem_players where table_id = p_table and in_hand;
    if amt > 0 then
      select max(public.casino_holdem_rank7(hole || v_board)) into best from public.casino_holdem_players
       where table_id = p_table and in_hand and not folded and total >= lv;
      select array_agg(seat_id order by (seat <= btn), seat) into wins from public.casino_holdem_players
       where table_id = p_table and in_hand and not folded and total >= lv
         and public.casino_holdem_rank7(hole || v_board) = best;
      share := amt / cardinality(wins); rem := amt - share * cardinality(wins);
      for i in 1..cardinality(wins) loop
        update public.casino_holdem_players
           set won = won + share + case when i = 1 then rem else 0 end
         where seat_id = wins[i];
      end loop;
      pots := pots || jsonb_build_array(jsonb_build_object(
        'amount', amt,
        'eligible', (select jsonb_agg(seat order by seat) from public.casino_holdem_players
                      where table_id = p_table and in_hand and not folded and total >= lv),
        'winners', (select jsonb_agg(p.seat order by (p.seat <= btn), p.seat) from public.casino_holdem_players p
                     where p.seat_id = any(wins))));
    end if;
    prev := lv;
  end loop;
  -- chips above the top live layer (folded money only) go with the last pot
  select coalesce(sum(greatest(total - prev, 0)), 0) into rest
    from public.casino_holdem_players where table_id = p_table and in_hand;
  if rest > 0 and wins is not null then
    update public.casino_holdem_players set won = won + rest where seat_id = wins[1];
    pots := jsonb_set(pots, array[(jsonb_array_length(pots) - 1)::text, 'amount'],
                      to_jsonb((pots->(jsonb_array_length(pots) - 1)->>'amount')::bigint + rest));
  end if;

  -- felt bookkeeping: live players pay in what they put in; winners collect
  update public.casino_seats s
     set riding = s.riding - case when p.folded then 0 else p.total end + p.won
    from public.casino_holdem_players p
   where p.seat_id = s.id and p.table_id = p_table and p.in_hand;

  update public.casino_holdem_tables h set
    last_hand = jsonb_build_object(
      'hand_no', hn, 'shown', p_show, 'board', to_jsonb(v_board), 'pots', pots,
      'winners', coalesce((select jsonb_agg(jsonb_build_object('seat', p.seat, 'name', s.name, 'amount', p.won,
                                   'hand_name', case when p_show then p.hand_name end)
                                   order by p.won desc, (p.seat <= btn), p.seat)
                             from public.casino_holdem_players p join public.casino_seats s on s.id = p.seat_id
                            where p.table_id = p_table and p.in_hand and p.won > 0), '[]')),
    to_act = null, cur_bet = 0, updated_at = now()
   where h.table_id = p_table;
  update public.casino_holdem_players set bet = 0, total = 0 where table_id = p_table;
  update public.casino_tables set phase = 'showdown', phase_at = now() + interval '3 seconds', updated_at = now()
   where id = p_table;
  -- players who stood up while all in: their stake is out of play now, cash out and free the seat
  for lv_seat in select s.* from public.casino_holdem_players p join public.casino_seats s on s.id = p.seat_id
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
    update public.casino_holdem_players set bet = 0, acted = false where table_id = p_table and in_hand;
    update public.casino_holdem_players set last_action = null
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
    if (select count(*) from public.casino_holdem_players
         where table_id = p_table and in_hand and not folded and not allin) >= 2 then
      update public.casino_holdem_tables set to_act = public.casino_holdem_next(p_table, btn, 'act'), updated_at = now()
       where table_id = p_table;
      update public.casino_tables set phase_at = now() + interval '25 seconds', updated_at = now() where id = p_table;
      return;
    end if;
  end loop;
end $$;

-- After a seat acts: end the hand, pass the turn, or close the street.
create or replace function public.casino_holdem_after(p_table bigint, p_from int)
returns void language plpgsql set search_path = public as $$
declare nxt int; n_act int; top_bet bigint; cur bigint;
begin
  if (select count(*) from public.casino_holdem_players
       where table_id = p_table and in_hand and not folded) <= 1 then
    perform public.casino_holdem_finish(p_table, false);
    return;
  end if;
  select count(*), max(bet) into n_act, top_bet from public.casino_holdem_players
   where table_id = p_table and in_hand and not folded and not allin;
  select cur_bet into cur from public.casino_holdem_tables where table_id = p_table;
  -- one player left who can bet and nothing to call: nobody to bet against
  if n_act = 0 or (n_act = 1 and top_bet >= cur) then
    perform public.casino_holdem_street(p_table);
    return;
  end if;
  nxt := public.casino_holdem_next(p_table, p_from, 'pending');
  if nxt is not null then
    update public.casino_holdem_tables set to_act = nxt, updated_at = now() where table_id = p_table;
    update public.casino_tables set phase_at = now() + interval '25 seconds', updated_at = now() where id = p_table;
  else
    perform public.casino_holdem_street(p_table);
  end if;
end $$;

-- Start a hand with this deck (padded with the unused cards in order). The tick
-- passes a shuffled deck; SQL tests pass a stacked one (EXECUTE revoked from the
-- API roles).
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

  update public.casino_holdem_players
     set in_hand = false, folded = false, allin = false, acted = false, bet = 0, total = 0,
         hole = null, shown = false, last_action = null, won = null, hand_name = null, leaving = false
   where table_id = p_table;
  update public.casino_holdem_players p set in_hand = true
    from public.casino_seats s
   where s.id = p.seat_id and p.table_id = p_table and s.left_at is null and s.riding > 0 and not p.sitting_out;
  select count(*) into n from public.casino_holdem_players where table_id = p_table and in_hand;
  if n < 2 then raise exception 'casino: need two players with chips' using errcode = 'P0001'; end if;

  v_btn := public.casino_holdem_next(p_table, h.button, 'dealt');
  update public.casino_holdem_tables
     set deck = d, deck_pos = 0, board = '{}', button = v_btn, cur_bet = 20, min_raise = 20, to_act = null,
         updated_at = now()
   where table_id = p_table;
  update public.casino_tables set hand_no = hand_no + 1, phase = 'preflop', phase_at = now(), updated_at = now()
   where id = p_table;
  for pass in 1..2 loop
    for r in select seat_id from public.casino_holdem_players
              where table_id = p_table and in_hand order by (seat <= v_btn), seat loop
      update public.casino_holdem_players set hole = coalesce(hole, '{}') || public.casino_holdem_draw(p_table)
       where seat_id = r.seat_id;
    end loop;
  end loop;

  if n = 2 then v_sb := v_btn; else v_sb := public.casino_holdem_next(p_table, v_btn, 'dealt'); end if;  -- heads-up: button posts the small blind
  v_bb := public.casino_holdem_next(p_table, v_sb, 'dealt');
  update public.casino_holdem_players p set bet = least(s.riding, 10), total = least(s.riding, 10), last_action = 'SB'
    from public.casino_seats s where s.id = p.seat_id and p.table_id = p_table and p.in_hand and p.seat = v_sb;
  update public.casino_holdem_players p set bet = least(s.riding, 20), total = least(s.riding, 20), last_action = 'BB'
    from public.casino_seats s where s.id = p.seat_id and p.table_id = p_table and p.in_hand and p.seat = v_bb;
  update public.casino_holdem_players p set allin = true
    from public.casino_seats s where s.id = p.seat_id and p.table_id = p_table and p.in_hand and s.riding = p.total;
  update public.casino_holdem_tables set sb_seat = v_sb, bb_seat = v_bb, to_act = v_bb where table_id = p_table;
  perform public.casino_holdem_after(p_table, v_bb);
end $$;

-- Cash out and stand up every seat idle 90 s. Only called between hands.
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

-- The lazy tick. Caller holds the table row lock. Runs every transition that is
-- due: auto check/fold an expired (or sitting-out) turn, start the next hand.
create or replace function public.casino_holdem_tick(p_table bigint)
returns void language plpgsql set search_path = public as $$
declare t public.casino_tables; h public.casino_holdem_tables; p public.casino_holdem_players; i int; n int;
begin
  perform public.casino_holdem_sync(p_table);
  for i in 1..80 loop
    select * into t from public.casino_tables where id = p_table;
    if t.phase in ('preflop', 'flop', 'turn', 'river') then
      select * into h from public.casino_holdem_tables where table_id = p_table;
      select * into p from public.casino_holdem_players
       where table_id = p_table and in_hand and not folded and seat = h.to_act limit 1;
      if p.seat_id is null or p.allin then
        perform public.casino_holdem_after(p_table, coalesce(h.to_act, h.button));
      elsif now() > t.phase_at or p.sitting_out then
        if p.bet >= h.cur_bet then
          update public.casino_holdem_players
             set acted = true, last_action = 'Check (time)',
                 timeouts = timeouts + 1, sitting_out = sitting_out or timeouts + 1 >= 2
           where seat_id = p.seat_id;
        else
          update public.casino_holdem_players
             set acted = true, folded = true, last_action = 'Fold (time)',
                 timeouts = timeouts + 1, sitting_out = sitting_out or timeouts + 1 >= 2
           where seat_id = p.seat_id;
          update public.casino_seats set riding = riding - p.total where id = p.seat_id;
        end if;
        perform public.casino_holdem_after(p_table, p.seat);
      else
        exit;
      end if;
    else
      if t.phase = 'showdown' and now() < t.phase_at then exit; end if;
      perform public.casino_holdem_stand_idle(p_table);
      select count(*) into n from public.casino_holdem_players p2 join public.casino_seats s on s.id = p2.seat_id
       where p2.table_id = p_table and s.left_at is null and s.riding > 0 and not p2.sitting_out;
      if n >= 2 then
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

-- What a player may do right now (mirrors holdemLogic.legalActions). Amounts for
-- bet/raise are "raise to" totals for this street.
create or replace function public.casino_holdem_can(p_stack bigint, p_bet bigint, p_cur bigint, p_min_raise bigint)
returns jsonb language sql immutable as $$
  select jsonb_build_object(
    'fold', true,
    'check', p_cur - p_bet <= 0,
    'call', p_cur - p_bet > 0 and p_stack > 0,
    'call_amount', least(greatest(p_cur - p_bet, 0), p_stack),
    'bet', p_cur = 0 and p_stack > 0,
    'raise', p_cur > 0 and p_stack > p_cur - p_bet,
    'min', least(p_cur + p_min_raise, p_bet + p_stack),
    'max', p_bet + p_stack)
$$;

-- The table as this user may see it: never the deck, never anyone else's hole
-- cards before they reach a showdown.
create or replace function public.casino_holdem_view(p_table bigint, p_uid uuid)
returns jsonb language plpgsql stable set search_path = public as $$
declare t public.casino_tables; h public.casino_holdem_tables; me public.casino_seats; mp public.casino_holdem_players;
        betting boolean; showing boolean; v_stack bigint; can jsonb; bal bigint;
begin
  select * into t from public.casino_tables where id = p_table;
  select * into h from public.casino_holdem_tables where table_id = p_table;
  select * into me from public.casino_seats where table_id = p_table and user_id = p_uid and left_at is null;
  select * into mp from public.casino_holdem_players where seat_id = me.id;
  select balance into bal from public.casino_wallets where user_id = p_uid;
  betting := t.phase in ('preflop', 'flop', 'turn', 'river');
  showing := t.phase in ('showdown', 'waiting');
  v_stack := me.riding - case when mp.in_hand and not mp.folded then mp.total else 0 end;
  if betting and h.to_act = mp.seat and mp.in_hand and not mp.folded and not mp.allin then
    can := public.casino_holdem_can(v_stack, mp.bet, h.cur_bet, h.min_raise);
  else
    can := jsonb_build_object('fold', false, 'check', false, 'call', false, 'call_amount', 0,
                              'bet', false, 'raise', false, 'min', null, 'max', null);
  end if;
  return jsonb_build_object(
    'table_id', t.id, 'phase', t.phase, 'hand_no', t.hand_no,
    'button', case when t.hand_no > 0 then h.button end, 'sb_seat', h.sb_seat, 'bb_seat', h.bb_seat,
    'blinds', jsonb_build_array(10, 20),
    'board', to_jsonb(coalesce(h.board, '{}')),
    'pots', case when betting then public.casino_holdem_pots(p_table, true)
                 else coalesce((select jsonb_agg(jsonb_build_object('amount', x->'amount', 'eligible', x->'eligible'))
                                  from jsonb_array_elements(h.last_hand->'pots') x), '[]') end,
    'pot_total', case when betting then (select coalesce(sum(total), 0) from public.casino_holdem_players
                                          where table_id = p_table and in_hand)
                      else coalesce((select sum((x->>'amount')::bigint) from jsonb_array_elements(h.last_hand->'pots') x), 0) end,
    'to_act', case when betting then h.to_act end,
    'turn_ends_at', case when betting then t.phase_at end,
    'next_hand_at', case when t.phase = 'showdown' then t.phase_at end,
    'server_now', now(),
    'cur_bet', coalesce(h.cur_bet, 0),
    'min_raise', coalesce(h.min_raise, 20),
    'seats', coalesce((select jsonb_agg(jsonb_build_object(
        'seat', s.seat, 'name', s.name, 'me', s.user_id = p_uid,
        'stack', s.riding - case when p.in_hand and not p.folded then p.total else 0 end,
        'bet', case when betting and p.in_hand then p.bet else 0 end,
        'in_hand', p.in_hand, 'folded', p.folded, 'allin', p.allin, 'sitting_out', p.sitting_out,
        'cards', case when p.in_hand and p.hole is not null
                       and (s.user_id = p_uid or (showing and p.shown)) then to_jsonb(p.hole) end,
        'last_action', p.last_action,
        'won', case when showing then p.won end,
        'hand_name', case when showing and p.shown then p.hand_name end) order by s.seat)
      from public.casino_seats s join public.casino_holdem_players p on p.seat_id = s.id
     where s.table_id = p_table and s.left_at is null), '[]'),
    'me', case when me.id is not null then jsonb_build_object(
        'seat', me.seat, 'stack', v_stack, 'riding', me.riding, 'in_hand', coalesce(mp.in_hand, false),
        'folded', coalesce(mp.folded, false), 'sitting_out', coalesce(mp.sitting_out, false),
        'allin', coalesce(mp.allin, false), 'leaving', coalesce(mp.leaving, false), 'can', can) end,
    'last_hand', case when h.last_hand is not null then h.last_hand - 'board' end,
    'buyin', jsonb_build_object('min', 400, 'max', 10000, 'default', 2000),
    'balance', bal);
end $$;

-- Common prologue of every public RPC: lock the caller's table row, mark them
-- seen, run the tick. Returns the caller's live seat (null id when not seated).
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
-- Poll (about every 1.2 s while seated): tick + view. {"table": null} if not seated.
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

-- Buy in or top up (wallet -> stack). Between hands, or while not in the hand.
-- The stack after must be 400 to 10,000.
create or replace function public.casino_holdem_buyin(p_amount bigint)
returns jsonb language plpgsql security definer set search_path = public as $$
declare u uuid; me public.casino_seats; t public.casino_tables; p public.casino_holdem_players;
begin
  u := public.casino_require_loser();
  me := public.casino_holdem_enter(u);
  if me.id is null then raise exception 'casino: sit down at a table first' using errcode = 'P0001'; end if;
  select * into t from public.casino_tables where id = me.table_id;
  select * into p from public.casino_holdem_players where seat_id = me.id;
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
  update public.casino_holdem_players set sitting_out = false, timeouts = 0 where seat_id = me.id;
  return public.casino_holdem_view(me.table_id, u);
end $$;

-- Act on your turn: fold | check | call | bet | raise | allin (p_amount = the
-- "raise to" total for this street, for bet/raise). Also 'back': stop sitting out.
create or replace function public.casino_holdem_act(p_action text, p_amount bigint default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare u uuid; me public.casino_seats; t public.casino_tables; h public.casino_holdem_tables;
        p public.casino_holdem_players; v_stack bigint; tocall bigint; x bigint; amt bigint; full_raise boolean;
begin
  u := public.casino_require_loser();
  me := public.casino_holdem_enter(u);
  if me.id is null then raise exception 'casino: sit down at a table first' using errcode = 'P0001'; end if;
  select * into p from public.casino_holdem_players where seat_id = me.id;
  if p_action = 'back' then
    update public.casino_holdem_players set sitting_out = false, timeouts = 0 where seat_id = me.id;
    return public.casino_holdem_view(me.table_id, u);
  end if;
  select * into t from public.casino_tables where id = me.table_id;
  select * into h from public.casino_holdem_tables where table_id = me.table_id;
  if t.phase not in ('preflop', 'flop', 'turn', 'river') or h.to_act is distinct from p.seat
     or not p.in_hand or p.folded or p.allin then
    raise exception 'casino: not your turn' using errcode = 'P0001';
  end if;
  v_stack := me.riding - p.total;
  tocall := h.cur_bet - p.bet;

  if p_action = 'fold' then
    update public.casino_holdem_players set folded = true, last_action = 'Fold' where seat_id = me.id;
    update public.casino_seats set riding = riding - p.total where id = me.id;
  elsif p_action = 'check' or (p_action = 'call' and tocall <= 0) then
    if tocall > 0 then
      raise exception 'casino: it''s % to call', tocall using errcode = 'P0001';
    end if;
    update public.casino_holdem_players set last_action = 'Check' where seat_id = me.id;
  elsif p_action = 'call' then
    amt := least(tocall, v_stack);
    update public.casino_holdem_players
       set bet = bet + amt, total = total + amt, allin = (amt = v_stack),
           last_action = case when amt = v_stack then 'All in' else 'Call ' || amt end
     where seat_id = me.id;
  elsif p_action in ('bet', 'raise', 'allin') then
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
      update public.casino_holdem_players
         set bet = bet + v_stack, total = total + v_stack, allin = true, last_action = 'All in'
       where seat_id = me.id;
    else
      full_raise := x - h.cur_bet >= h.min_raise;
      if not full_raise and x < p.bet + v_stack then
        raise exception 'casino: the minimum is %', h.cur_bet + h.min_raise using errcode = 'P0001';
      end if;
      amt := x - p.bet;
      update public.casino_holdem_players
         set bet = x, total = total + amt, allin = (amt = v_stack),
             last_action = case when amt = v_stack then 'All in ' || x
                                when h.cur_bet = 0 then 'Bet ' || x else 'Raise to ' || x end
       where seat_id = me.id;
      update public.casino_holdem_tables
         set cur_bet = x, min_raise = case when full_raise then x - h.cur_bet else min_raise end
       where table_id = me.table_id;
      update public.casino_holdem_players set acted = false
       where table_id = me.table_id and in_hand and not folded and not allin and seat_id <> me.id;
    end if;
  else
    raise exception 'casino: no such move' using errcode = 'P0001';
  end if;
  update public.casino_holdem_players set acted = true, timeouts = 0, sitting_out = false where seat_id = me.id;
  perform public.casino_holdem_after(me.table_id, p.seat);
  return public.casino_holdem_view(me.table_id, u);
end $$;

-- Stand up. Always works:
--   between hands, not in the hand, or already folded: cash out and leave now;
--   still live in the hand: fold (the chips already in the pot stay there), then
--     cash out the stack and leave now;
--   all in: can't take back chips that are in play, so mark leaving; the hand's
--     finish cashes out whatever is left and frees the seat (within one hand).
create or replace function public.casino_holdem_stand()
returns jsonb language plpgsql security definer set search_path = public as $$
declare u uuid; me public.casino_seats; t public.casino_tables; h public.casino_holdem_tables;
        p public.casino_holdem_players; b bigint;
begin
  u := public.casino_require_loser();
  me := public.casino_holdem_enter(u);
  if me.id is null then
    return jsonb_build_object('table', null, 'balance', (select balance from public.casino_wallets where user_id = u));
  end if;
  select * into t from public.casino_tables where id = me.table_id;
  select * into h from public.casino_holdem_tables where table_id = me.table_id;
  select * into p from public.casino_holdem_players where seat_id = me.id;
  if t.phase in ('preflop', 'flop', 'turn', 'river') and p.in_hand and not p.folded then
    if p.allin then
      update public.casino_holdem_players set leaving = true where seat_id = me.id;
      return public.casino_holdem_view(me.table_id, u);
    end if;
    update public.casino_holdem_players set folded = true, acted = true, last_action = 'Left' where seat_id = me.id;
    update public.casino_seats set riding = riding - p.total where id = me.id returning * into me;
    if (select count(*) from public.casino_holdem_players
         where table_id = me.table_id and in_hand and not folded) <= 1 then
      perform public.casino_holdem_finish(me.table_id, false);
    elsif h.to_act = p.seat then
      perform public.casino_holdem_after(me.table_id, p.seat);
    end if;
  end if;
  if me.riding > 0 then
    perform public.casino_seat_settle(me.id, me.riding, me.riding,
      jsonb_build_object('what', 'holdem cash out', 'table', me.table_id));
  end if;
  perform public.casino_leave('holdem');
  select balance into b from public.casino_wallets where user_id = u;
  return jsonb_build_object('table', null, 'cashed_out', me.riding, 'balance', b);
end $$;


-- Internals are not callable from the browser (Supabase grants EXECUTE on new
-- functions to the API roles by default).
revoke execute on function public.casino_holdem_straight_hi(int[]) from public, anon, authenticated;
revoke execute on function public.casino_holdem_rank7(int[]) from public, anon, authenticated;
revoke execute on function public.casino_holdem_hand_name(bigint) from public, anon, authenticated;
revoke execute on function public.casino_holdem_sync(bigint) from public, anon, authenticated;
revoke execute on function public.casino_holdem_draw(bigint) from public, anon, authenticated;
revoke execute on function public.casino_holdem_next(bigint, int, text) from public, anon, authenticated;
revoke execute on function public.casino_holdem_pots(bigint, boolean) from public, anon, authenticated;
revoke execute on function public.casino_holdem_finish(bigint, boolean) from public, anon, authenticated;
revoke execute on function public.casino_holdem_street(bigint) from public, anon, authenticated;
revoke execute on function public.casino_holdem_after(bigint, int) from public, anon, authenticated;
revoke execute on function public.casino_holdem_start_hand(bigint, int[]) from public, anon, authenticated;
revoke execute on function public.casino_holdem_stand_idle(bigint) from public, anon, authenticated;
revoke execute on function public.casino_holdem_tick(bigint) from public, anon, authenticated;
revoke execute on function public.casino_holdem_can(bigint, bigint, bigint, bigint) from public, anon, authenticated;
revoke execute on function public.casino_holdem_view(bigint, uuid) from public, anon, authenticated;
revoke execute on function public.casino_holdem_enter(uuid) from public, anon, authenticated;
revoke execute on function public.casino_holdem_state() from public, anon;
revoke execute on function public.casino_holdem_buyin(bigint) from public, anon;
revoke execute on function public.casino_holdem_act(text, bigint) from public, anon;
revoke execute on function public.casino_holdem_stand() from public, anon;
grant execute on function public.casino_holdem_state() to authenticated;
grant execute on function public.casino_holdem_buyin(bigint) to authenticated;
grant execute on function public.casino_holdem_act(text, bigint) to authenticated;
grant execute on function public.casino_holdem_stand() to authenticated;
