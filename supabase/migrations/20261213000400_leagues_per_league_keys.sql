-- Multi-league, part 5 of 6: playoffs, the casino, slots and blackjack keyed per league.
--
-- Charlie, 2026-12-12: new leagues work exactly like league 1, with their own playoffs and their own casino
-- wallets. Until now those tables were keyed for one league: one wallet per user, one seed 1 per season, one
-- slots jackpot meter, one blackjack week, one Lord. Each key gets league_id in front:
--
--   teams               unique (user_id)               -> unique (league_id, user_id)   one team per league
--   casino_wallets      pk (user_id)                   -> pk (league_id, user_id)       a wallet per league
--   casino_presence     pk (user_id)                   -> pk (league_id, user_id)
--   casino_vip          pk (user_id)                   -> pk (league_id, user_id)
--   casino_cheat_grants pk (user_id)                   -> pk (league_id, user_id)
--   casino_lord         pk (id = true, one row)        -> pk (league_id, id)            a Lord per league
--   slots_jackpot       pk (id = 1, one row)           -> pk (league_id, id)            a meter per league
--   blackjack_weeks     pk (cfb_season, week)          -> pk (league_id, cfb_season, week)
--   blackjack_hole      pk (cfb_season, week)          -> pk (league_id, cfb_season, week)
--   reveal_overrides    pk (cfb_season, week)          -> pk (league_id, cfb_season, week)
--   playoff_autopilot   pk (season)                    -> pk (league_id, season)
--   playoffs            unique (season, seed)          -> unique (league_id, season, seed)
--                       unique (season, team_id)       -> unique (league_id, season, team_id)
--   casino_rounds / casino_seats / casino_join_requests "one open per user" -> one open per user per league
--
-- Safe order for every key: build the new unique index first (all of today's rows are league 1, so it can't
-- fail), then remove the old key, then (for primary keys) promote the new index. No row is touched, no column or
-- table is dropped. Every function whose INSERT ... ON CONFLICT names an old key gets the new one
-- (league_patch_conflicts(), which saves the old body first). Then every league_id column defaults to
-- current_league(): the league the request is for, league 1 without a header.
--
-- Rollback: tools/leagues/rollback.sql (puts the old keys back while league 1 is the only league with rows).

-- ---------------------------------------------------------------------------------------------------------------
-- keys
-- ---------------------------------------------------------------------------------------------------------------
create or replace function public.leagues_swap_pkey(p_table text, p_cols text)
returns void
language plpgsql
set search_path = public
as $$
declare
  v_pk  text := (select c.conname from pg_constraint c
                  where c.conrelid = ('public.' || p_table)::regclass and c.contype = 'p');
  v_new text := p_table || '_league_pkey';
begin
  if v_pk is null then
    raise exception 'leagues: % has no primary key', p_table;
  end if;
  if pg_get_constraintdef((select c.oid from pg_constraint c where c.conrelid = ('public.' || p_table)::regclass
                             and c.contype = 'p')) like 'PRIMARY KEY (league_id,%' then
    return;   -- already per league
  end if;
  execute format('create unique index if not exists %I on public.%I (league_id, %s)', v_new, p_table, p_cols);
  execute format('alter table public.%I drop constraint %I', p_table, v_pk);
  execute format('alter table public.%I add constraint %I primary key using index %I', p_table, v_pk, v_new);
end;
$$;
revoke execute on function public.leagues_swap_pkey(text, text) from public, anon, authenticated;

select public.leagues_swap_pkey('casino_wallets', 'user_id');
select public.leagues_swap_pkey('casino_presence', 'user_id');
select public.leagues_swap_pkey('casino_vip', 'user_id');
select public.leagues_swap_pkey('casino_cheat_grants', 'user_id');
select public.leagues_swap_pkey('casino_lord', 'id');
select public.leagues_swap_pkey('slots_jackpot', 'id');
select public.leagues_swap_pkey('blackjack_weeks', 'cfb_season, week');
select public.leagues_swap_pkey('blackjack_hole', 'cfb_season, week');
select public.leagues_swap_pkey('reveal_overrides', 'cfb_season, week');
select public.leagues_swap_pkey('playoff_autopilot', 'season');

-- teams: one team per user per league (league 1's claim flow still allows one)
create unique index if not exists teams_league_user_unique on public.teams (league_id, user_id);
drop index if exists public.teams_user_id_unique;

-- playoffs: seeds and teams unique within a league's season
alter table public.playoffs add constraint playoffs_unique_seed_per_league_season unique (league_id, season, seed);
alter table public.playoffs add constraint playoffs_unique_team_per_league_season unique (league_id, season, team_id);
alter table public.playoffs drop constraint playoffs_unique_seed_per_season;
alter table public.playoffs drop constraint playoffs_unique_team_per_season;

-- "one open at a time" rules: per league
create unique index if not exists casino_rounds_one_open_per_league
  on public.casino_rounds (league_id, user_id, game) where (status = 'open');
drop index if exists public.casino_rounds_one_open;
create unique index if not exists casino_seats_one_per_game_per_league
  on public.casino_seats (league_id, user_id, game) where (left_at is null);
drop index if exists public.casino_seats_one_per_game;
create unique index if not exists casino_join_one_open_per_league
  on public.casino_join_requests (league_id, requester) where (status = any (array['pending', 'accepted']));
drop index if exists public.casino_join_one_open;

-- ---------------------------------------------------------------------------------------------------------------
-- ON CONFLICT targets that named an old key: add league_id (the inserted row's league_id comes from its default),
-- and row(...)::<league table> casts written before the table had league_id get the request's league
-- ---------------------------------------------------------------------------------------------------------------
create or replace function public.league_conflict_keys()
returns table(tbl text, old_cols text, new_cols text)
language sql immutable
as $$
  values ('casino_wallets', 'user_id', 'league_id, user_id'),
         ('casino_presence', 'user_id', 'league_id, user_id'),
         ('casino_vip', 'user_id', 'league_id, user_id'),
         ('casino_cheat_grants', 'user_id', 'league_id, user_id'),
         ('casino_lord', 'id', 'league_id, id'),
         ('slots_jackpot', 'id', 'league_id, id'),
         ('blackjack_weeks', 'cfb_season, week', 'league_id, cfb_season, week'),
         ('blackjack_hole', 'cfb_season, week', 'league_id, cfb_season, week'),
         ('reveal_overrides', 'cfb_season, week', 'league_id, cfb_season, week'),
         ('playoff_autopilot', 'season', 'league_id, season'),
         ('playoffs', 'season, seed', 'league_id, season, seed'),
         ('playoffs', 'season, team_id', 'league_id, season, team_id');
$$;

-- the regex for "INSERT INTO <tbl> ... ON CONFLICT (<old cols>)" inside one statement
create or replace function public.league_conflict_re(p_tbl text, p_cols text)
returns text
language sql immutable
as $$
  select '(insert\s+into\s+(?:public\.)?' || p_tbl || '\M[^;]*?on\s+conflict\s*)\(\s*'
         || array_to_string(string_to_array(replace(p_cols, ' ', ''), ','), '\s*,\s*') || '\s*\)';
$$;

-- the regex for "row(...)::public.<tbl>" built for the table before it had league_id (league_id is its last
-- column, so the fix is one more value: the request's league). Skips a row that already ends with it.
create or replace function public.league_rowcast_re(p_tbl text)
returns text
language sql immutable
as $$
  select '(row\((?:[^();]|\([^();]*\))*?)(?<!public\.current_league\(\))\)(::(?:public\.)?' || p_tbl || ')\M';
$$;

-- league tables whose last column is league_id (the only ones a row(...) cast can be fixed for)
create or replace function public.league_rowcast_tables()
returns setof text
language sql stable
as $$
  select t from public.league_tables() t
   where (select a.attname from pg_attribute a
           where a.attrelid = ('public.' || t)::regclass and a.attnum > 0 and not a.attisdropped
           order by a.attnum desc limit 1) = 'league_id';
$$;

create or replace function public.league_patch_conflicts()
returns integer
language plpgsql
set search_path = public
as $$
declare
  f   record;
  k   record;
  def text;
  n   integer := 0;
begin
  for f in select p.oid, p.oid::regprocedure as sig
             from pg_proc p join pg_namespace ns on ns.oid = p.pronamespace
            where ns.nspname = 'public' and p.prokind = 'f' and (p.prosrc ~* 'on\s+conflict' or p.prosrc ~ '\)::')
  loop
    def := pg_get_functiondef(f.oid);
    for k in select * from public.league_conflict_keys() loop
      def := regexp_replace(def, public.league_conflict_re(k.tbl, k.old_cols), '\1(' || k.new_cols || ')', 'gi');
    end loop;
    -- e.g. casino_diamond_bonus: casino_feed_net(row(..., now())::public.casino_ledger)
    for k in select t as tbl from public.league_rowcast_tables() t loop
      def := regexp_replace(def, public.league_rowcast_re(k.tbl), '\1, public.current_league())\2', 'gi');
    end loop;
    if def <> pg_get_functiondef(f.oid) then
      perform public.leagues_save_fn(f.sig);
      execute def;
      n := n + 1;
    end if;
  end loop;
  return n;
end;
$$;
revoke execute on function public.league_patch_conflicts() from public, anon, authenticated;

select public.league_patch_conflicts();

-- ---------------------------------------------------------------------------------------------------------------
-- a new row belongs to the league the request is for (league 1 without a header; teams' rows still follow their
-- team through league_from_team)
-- ---------------------------------------------------------------------------------------------------------------
do $$
declare t text;
begin
  for t in select * from public.league_tables() loop
    execute format('alter table public.%I alter column league_id set default public.current_league()', t);
  end loop;
end $$;
