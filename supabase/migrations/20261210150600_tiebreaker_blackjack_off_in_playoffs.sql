-- The tiebreaker blackjack pit is off during the playoffs (Charlie, 2026-12-10).
--
-- Chips are the third REGULAR-SEASON tiebreaker, and once the playoff field is
-- set the regular season is over, so the weekly table has nothing left to
-- decide. Picky's Losers Casino (casino.html) has its own blackjack for the
-- eliminated; this one goes dark while public.playoffs has seeds for the season.
--
-- A flag, not a deletion: every bj_* function, table and the pit's code stay as
-- they are. To bring the pit back during the playoffs, flip the flag:
--   update public.site_flags set enabled = true where name = 'tiebreaker_blackjack_in_playoffs';
--
-- The switch is bj_week_open(), the one predicate every path already goes
-- through: bj_live_week() (so bj_deal/bj_hit/bj_stand/bj_double refuse), the
-- cron's bj_open_week() (no new playoff-week tables) and bj_settle_week() (a
-- week that closes this way settles like any closed week). Additive only.

create table if not exists public.site_flags (
  name       text primary key,
  enabled    boolean not null,
  note       text,
  updated_at timestamptz not null default now()
);
alter table public.site_flags enable row level security;
do $$ begin
  if not exists (select 1 from pg_policies where schemaname = 'public'
                  and tablename = 'site_flags' and policyname = 'site_flags_read') then
    create policy site_flags_read on public.site_flags for select to anon, authenticated using (true);
  end if;
end $$;
revoke all on public.site_flags from public, anon, authenticated;
grant select on public.site_flags to anon, authenticated;

insert into public.site_flags (name, enabled, note)
values ('tiebreaker_blackjack_in_playoffs', false,
        'Tiebreaker blackjack pit during the playoffs. Off: the pit closes once playoff seeds exist.')
on conflict (name) do nothing;

-- Is the tiebreaker pit on for this season? Always during the regular season;
-- during the playoffs only if the flag says so.
create or replace function public.bj_enabled_for(p_season integer)
returns boolean language sql stable security definer set search_path = public as $$
  select coalesce((select enabled from public.site_flags where name = 'tiebreaker_blackjack_in_playoffs'), false)
      or not exists (select 1 from public.playoffs p where p.season = p_season);
$$;

-- Same, for the current season, for the pages (hide the felt and the nudge).
create or replace function public.bj_enabled()
returns boolean language sql stable security definer set search_path = public as $$
  select public.bj_enabled_for((select max(cfb_season) from public.all_games));
$$;

-- Unchanged from 20260924120000 except the last line.
create or replace function public.bj_week_open(p_season integer, p_week integer)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (
           select 1 from public.all_games x
            where x.cfb_season = p_season and x.week = p_week
              and (coalesce(x.picked, false) or coalesce(x.tiebreaker, false))
              and x."Start (CT)" is not null
         )
     and not exists (
           select 1 from public.all_games x
            where x.cfb_season = p_season and x.week = p_week
              and (coalesce(x.picked, false) or coalesce(x.tiebreaker, false))
              and x."Start (CT)" is not null
              and (x."Start (CT)")::timestamp <= (now() at time zone 'America/Chicago')
         )
     and public.bj_enabled_for(p_season);
$$;

revoke execute on function public.bj_enabled_for(integer) from public;
revoke execute on function public.bj_enabled() from public;
grant execute on function public.bj_enabled_for(integer) to anon, authenticated;
grant execute on function public.bj_enabled() to anon, authenticated;
revoke execute on function public.bj_week_open(integer, integer) from public;
grant execute on function public.bj_week_open(integer, integer) to anon, authenticated;
