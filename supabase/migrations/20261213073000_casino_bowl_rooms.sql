-- Picky's casino goes bowl-themed while bowl games are live (Charlie, 2026-12-12).
--
-- LIVE BOWLS come from the same feed the site uses: public.bowlmania_games (Bowl Mania's
-- bowl list, both kinds: 'bowl' and 'cfp') joined to public.all_games, which
-- sync_espn_scores keeps current ("Status" = 'in_progress' while a game is on).
--
-- ROOMS. Every live bowl is its own room. A player picks one with casino_bowl_enter(game_id)
-- (null = the main floor). The main floor follows the FEATURED bowl: the closest score,
-- ties to the later kickoff. A player's effective room is their pick while that bowl is
-- live, otherwise the featured bowl. Bonuses come only from the effective room.
--
-- BONUSES (casino_bowl_bonuses, one row per bowl, matched on the bowl's ESPN name; a
-- 'default' row for the rest). On a winning payout of slots / video poker / blackjack /
-- racing / roulette / craps (ledger trigger, after the game has settled), the room's bonus
-- fires with chance_pct% and pays pct% of the NET win, rounded down, at least 1, capped by
--   the bonus's cap per win, bowl_player_cap per player per bowl game (casino_giveaway_cfg),
--   and the house-wide giveaway budget (casino_giveaway_left).
-- RTP: a bonus adds at most chance_pct% x pct% x E[net win per chip bet] to a game. E[net
-- win] is under 1 chip per chip bet for every game here (the most: a roulette straight up,
-- 35/37 = 0.946), so the boost is at most chance_pct x pct / 10000. The CHECK below holds
-- that product to <= 100, i.e. never more than +1.0% (the shipped rows are 0.75%-1.0%,
-- ~0.4% on even-money games), and the caps cut it further. Hold'em is left out (player vs
-- player). Logged as ledger game 'bowl' with the bowl, bonus and the payout row it answers.
-- The draw is casino_rand_int (secure). casino_bowl_pay takes the roll as an argument so
-- the SQL tests can force it (EXECUTE revoked from the API roles).
--
-- Additive only.

create table if not exists public.casino_bowl_bonuses (
  key        text primary key,
  match      text,                                 -- case-insensitive regex on the ESPN bowl name; null = default
  prio       integer not null default 100,         -- lower wins when two match
  name       text not null,
  line       text not null,                        -- what the page and Picky say it does
  hit        text not null,                        -- the line when it pays
  chance_pct integer not null check (chance_pct between 1 and 50),
  pct        integer not null check (pct between 1 and 10),
  cap        bigint not null check (cap between 1 and 2000),
  check (chance_pct * pct <= 100)                  -- RTP boost <= +1.0% (see header)
);
alter table public.casino_bowl_bonuses enable row level security;
revoke all on public.casino_bowl_bonuses from anon, authenticated;

insert into public.casino_bowl_bonuses (key, match, prio, name, line, hit, chance_pct, pct, cap) values
  ('mayo',      'mayo',                  10, 'Mayo Dunk',      'Win and the dealer might get dunked in mayo (1 in 5 wins, +4%).',          'Dealer got dunked in mayo.',       20, 4, 500),
  ('pop-tarts', 'pop-?tarts',            10, 'Toaster Pop',    'Wins can pop bonus chips out of the toaster (1 in 4 wins, +3%).',          'The toaster popped.',              25, 3, 400),
  ('potato',    'potato',                10, 'Hot Potato',     'The hot potato lands on a winner now and then (1 in 6 wins, +5%).',        'Hot potato! It landed on you.',    16, 5, 500),
  ('las-vegas', 'las vegas',             10, 'Elvis Tip',      'Picky-Elvis tips a winner sometimes (1 in 5 wins, +4%).',                  'Thank you very much.',             20, 4, 500),
  ('gator',     'gator',                 10, 'Gator Chomp',    'The gator chomps a bonus off the house (1 in 5 wins, +4%).',               'Chomp.',                           20, 4, 500),
  ('holiday',   'holiday',               10, 'Onion Tears',    'Picky the onion cries chips on a winner (1 in 5 wins, +4%).',              'Tears of joy (onions).',           20, 4, 500),
  ('peach',     'peach',                 10, 'Peach Pit',      'Some winners find a bonus in the pit (1 in 5 wins, +4%).',                 'Found it in the pit.',             20, 4, 500),
  ('orange',    'orange bowl',           10, 'Orange Squeeze', 'Picky squeezes the house for a winner (1 in 5 wins, +4%).',                'Fresh squeezed.',                  20, 4, 500),
  ('rose',      'rose bowl',             10, 'Rose Toss',      'Picky tosses a rose and some chips to a winner (1 in 5 wins, +4%).',       'A rose and some chips.',           20, 4, 500),
  ('sugar',     'sugar bowl',            10, 'Sugar Rush',     'Sugar cubes rain on a winner (1 in 4 wins, +3%).',                         'Sugar rush.',                      25, 3, 400),
  ('cotton',    'cotton bowl',           10, 'Cotton Candy',   'A winner gets a stick of cotton candy chips (1 in 4 wins, +3%).',          'Sticky fingers.',                  25, 3, 400),
  ('fiesta',    'fiesta bowl',           10, 'Piñata Smash',   'Somebody hits the piñata on a win (1 in 6 wins, +5%).',                    'Piñata smashed.',                  16, 5, 500),
  ('title',     'national championship',  5, 'Trophy Polish',  'Title night: winners polish the trophy (1 in 5 wins, +5%).',               'Shiny.',                           20, 5, 750),
  ('default',   null,                   999, 'Bowl Bonus',     'Wins in a live bowl room can pay a little extra (1 in 5 wins, +4%).',     'Bowl bonus.',                      20, 4, 500)
on conflict (key) do nothing;

insert into public.casino_giveaway_cfg (key, value, note) values
  ('bowl_player_cap', 2500, 'bowl room bonuses one player can get per bowl game')
on conflict (key) do nothing;

create table if not exists public.casino_bowl_rooms (
  user_id    uuid primary key references auth.users(id) on delete cascade,
  game_id    bigint,                               -- null = the main floor (follows the featured bowl)
  updated_at timestamptz not null default now()
);
alter table public.casino_bowl_rooms enable row level security;
revoke all on public.casino_bowl_rooms from anon, authenticated;

create index if not exists casino_ledger_bowl_idx on public.casino_ledger (user_id, ((note->>'bowl_game')))
  where game = 'bowl';

-- The bonus row for a bowl name.
create or replace function public.casino_bowl_bonus(p_bowl text)
returns public.casino_bowl_bonuses language sql stable security definer set search_path = public as $$
  select b.* from public.casino_bowl_bonuses b
   where b.match is null or coalesce(p_bowl, '') ~* b.match
   order by (b.match is null), b.prio, b.key
   limit 1
$$;

-- Live bowls, featured first (closest score, then the later kickoff).
create or replace function public.casino_bowls_live()
returns table (game_id bigint, bowl text, kind text, away text, home text, away_pts numeric, home_pts numeric,
               period integer, clock text, kickoff timestamp, featured boolean)
language plpgsql stable security definer set search_path = public as $$
begin
  return query
  with g as (
    select b.game_id, b.bowl, b.kind,
           coalesce(nullif(a."Away", ''), b.away) as away, coalesce(nullif(a."Home", ''), b.home) as home,
           coalesce(a."AwayPts"::numeric, 0) as away_pts, coalesce(a."HomePts"::numeric, 0) as home_pts,
           a."Period"::integer as period, a."Clock"::text as clock,
           coalesce(a."Start (CT)"::timestamp, b.start_ct) as kickoff
      from public.bowlmania_games b
      join public.all_games a on a."GameId" = b.game_id
     where a."Status" = 'in_progress' and not b.void)
  select g.game_id, g.bowl, g.kind, g.away, g.home, g.away_pts, g.home_pts, g.period, g.clock, g.kickoff,
         row_number() over (order by abs(g.away_pts - g.home_pts), g.kickoff desc nulls last, g.game_id) = 1
    from g
   order by abs(g.away_pts - g.home_pts), g.kickoff desc nulls last, g.game_id;
end $$;

-- The bowl room p_uid is playing in right now (null when no bowl is live).
create or replace function public.casino_bowl_room_of(p_uid uuid)
returns bigint language plpgsql stable security definer set search_path = public as $$
declare pick bigint; live bigint; feat bigint;
begin
  select game_id into feat from public.casino_bowls_live() where featured;
  if feat is null then return null; end if;
  select r.game_id into pick from public.casino_bowl_rooms r where r.user_id = p_uid;
  if pick is not null then
    select l.game_id into live from public.casino_bowls_live() l where l.game_id = pick;
    if live is not null then return live; end if;
  end if;
  return feat;
end $$;

-- Pay (or not) the bowl bonus for one winning ledger row. p_roll in [0, 100): fires when
-- p_roll < chance_pct. Returns what it paid. Internal.
create or replace function public.casino_bowl_pay(p_row public.casino_ledger, p_roll integer)
returns bigint language plpgsql security definer set search_path = public as $$
declare gid bigint; bowl text; b public.casino_bowl_bonuses; net bigint; amt bigint; got bigint;
begin
  if p_row.game not in ('slots', 'poker', 'blackjack', 'race', 'roulette', 'craps') or p_row.delta <= 0
     or coalesce(p_row.note->>'refund' = 'true', false) then
    return 0;
  end if;
  gid := public.casino_bowl_room_of(p_row.user_id);
  if gid is null then return 0; end if;
  select g.bowl into bowl from public.bowlmania_games g where g.game_id = gid;
  b := public.casino_bowl_bonus(bowl);
  if b.key is null or p_roll >= b.chance_pct then return 0; end if;
  net := public.casino_feed_net(p_row);
  if net is null or net <= 0 then return 0; end if;
  amt := greatest(1, floor(net * b.pct / 100.0)::bigint);
  select coalesce(sum(l.delta), 0) into got from public.casino_ledger l
   where l.user_id = p_row.user_id and l.game = 'bowl' and l.note->>'bowl_game' = gid::text;
  amt := least(amt, b.cap, public.casino_giveaway_cfg('bowl_player_cap') - got);
  if amt <= 0 then return 0; end if;
  amt := least(amt, public.casino_giveaway_left(p_row.user_id));
  if amt <= 0 then return 0; end if;
  perform public.casino_apply(p_row.user_id, 'bowl', amt,
    jsonb_build_object('bowl_game', gid::text, 'bowl', bowl, 'bonus', b.key, 'name', b.name,
                       'ledger', p_row.id, 'won_game', p_row.game, 'net', net));
  return amt;
end $$;

create or replace function public.casino_bowl_ledger_trg()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  begin
    perform public.casino_bowl_pay(new, public.casino_rand_int(100));
  exception when others then
    raise warning 'casino bowl bonus failed: %', sqlerrm;   -- a bonus hiccup never breaks a payout
  end;
  return null;
end $$;

do $$ begin
  if not exists (select 1 from pg_trigger where tgname = 'casino_bowl_ledger') then
    create trigger casino_bowl_ledger after insert on public.casino_ledger
      for each row when (new.game in ('slots', 'poker', 'blackjack', 'race', 'roulette', 'craps') and new.delta > 0)
      execute function public.casino_bowl_ledger_trg();
  end if;
end $$;

create or replace function public.casino_bowls_view(p_uid uuid)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare cur bigint := public.casino_bowl_room_of(p_uid); pick bigint; pcap bigint := public.casino_giveaway_cfg('bowl_player_cap');
begin
  select r.game_id into pick from public.casino_bowl_rooms r where r.user_id = p_uid;
  return jsonb_build_object(
    'live', coalesce((select jsonb_agg(jsonb_build_object(
        'game_id', l.game_id, 'bowl', l.bowl, 'kind', l.kind, 'away', l.away, 'home', l.home,
        'away_pts', l.away_pts, 'home_pts', l.home_pts, 'period', l.period, 'clock', l.clock, 'featured', l.featured,
        'bonus', jsonb_build_object('key', b.key, 'name', b.name, 'line', b.line, 'hit', b.hit,
                                    'chance_pct', b.chance_pct, 'pct', b.pct, 'cap', b.cap),
        'mine', (select coalesce(sum(x.delta), 0) from public.casino_ledger x
                  where x.user_id = p_uid and x.game = 'bowl' and x.note->>'bowl_game' = l.game_id::text),
        'player_cap', pcap)
        order by l.featured desc, abs(l.away_pts - l.home_pts), l.kickoff desc nulls last, l.game_id)
      from public.casino_bowls_live() l
      cross join lateral public.casino_bowl_bonus(l.bowl) b), '[]'::jsonb),
    'room', pick,
    'current', cur,
    'recent', coalesce((select jsonb_agg(jsonb_build_object('id', x.id, 'amount', x.delta, 'bonus', x.note->>'bonus',
                          'name', x.note->>'name', 'game_id', (x.note->>'bowl_game')::bigint, 'at', x.created_at) order by x.id desc)
                          from (select * from public.casino_ledger x
                                 where x.user_id = p_uid and x.game = 'bowl' order by x.id desc limit 5) x), '[]'::jsonb));
end $$;

-- Public: live bowls with scores, my room, my latest bowl bonuses.
create or replace function public.casino_bowls()
returns jsonb language plpgsql security definer set search_path = public as $$
begin
  return public.casino_bowls_view(public.casino_require_loser());
end $$;

-- Public: pick a bowl room (null = the main floor). Only a live bowl.
create or replace function public.casino_bowl_enter(p_game_id bigint)
returns jsonb language plpgsql security definer set search_path = public as $$
declare u uuid := public.casino_require_loser();
begin
  if p_game_id is not null and not exists (select 1 from public.casino_bowls_live() l where l.game_id = p_game_id) then
    raise exception 'casino: that bowl isn''t live' using errcode = 'P0001';
  end if;
  insert into public.casino_bowl_rooms (user_id, game_id, updated_at) values (u, p_game_id, now())
  on conflict (user_id) do update set game_id = excluded.game_id, updated_at = now();
  return public.casino_bowls_view(u);
end $$;

-- For Picky (server/casino.py, service role): live rooms and their bonuses.
create or replace function public.casino_bowls_public()
returns jsonb language sql stable security definer set search_path = public as $$
  select coalesce(jsonb_agg(jsonb_build_object('bowl', l.bowl, 'away', l.away, 'home', l.home,
           'away_pts', l.away_pts, 'home_pts', l.home_pts, 'period', l.period, 'featured', l.featured,
           'bonus', b.name, 'line', b.line)), '[]'::jsonb)
    from public.casino_bowls_live() l cross join lateral public.casino_bowl_bonus(l.bowl) b
$$;

revoke execute on function public.casino_bowl_bonus(text) from public, anon, authenticated;
revoke execute on function public.casino_bowls_live() from public, anon, authenticated;
revoke execute on function public.casino_bowl_room_of(uuid) from public, anon, authenticated;
revoke execute on function public.casino_bowl_pay(public.casino_ledger, integer) from public, anon, authenticated;
revoke execute on function public.casino_bowl_ledger_trg() from public, anon, authenticated;
revoke execute on function public.casino_bowls_view(uuid) from public, anon, authenticated;
revoke execute on function public.casino_bowls_public() from public, anon, authenticated;
revoke execute on function public.casino_bowls() from public, anon;
revoke execute on function public.casino_bowl_enter(bigint) from public, anon;
grant execute on function public.casino_bowls() to authenticated;
grant execute on function public.casino_bowl_enter(bigint) to authenticated;
grant execute on function public.casino_bowls_public() to service_role;
