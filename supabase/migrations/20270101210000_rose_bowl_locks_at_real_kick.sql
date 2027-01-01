-- Texas-Wake Forest (Rose Bowl, 401874321) locks when it really kicks off, not at its scheduled minute.
-- Charlie, 2027-01-01 2:46 PM: "make sure that it doesn't lock till the actual kick of that game".
--
-- Every playoff game locks, and shows everybody's picks, at "Start (CT)". For the games in pick_kick_watch the
-- lock waits past that minute while ESPN still says the game hasn't started. It closes at the first of:
--   * ESPN says it started (the live score feed looks every 10 seconds);
--   * ESPN hasn't been heard from for 2 minutes, so a dead feed can't leave picks open;
--   * 60 minutes past the scheduled start, unless ESPN calls it a delay.
-- Once closed it stays closed (closed_at): by then the picks are showing. A new, later "Start (CT)" opens it again,
-- as for any game. Picks show when the lock closes (picks_revealed_for_game is "not open"), never before.
-- Every other game: unchanged.
-- Undo: tools/real-kick/undo.sql. The casino's own database: tools/real-kick/casino.sql.

begin;
set local lock_timeout = '5s';

create table if not exists public.pick_kick_watch (
  game_id   bigint primary key,
  seen_at   timestamptz,                       -- the last time ESPN told us about this game
  delayed   boolean not null default false,
  closed_at timestamptz
);
alter table public.pick_kick_watch enable row level security;      -- no policies: nobody reads it from a page
revoke all on public.pick_kick_watch from anon, authenticated;
insert into public.pick_kick_watch (game_id) values (401874321) on conflict do nothing;

-- Called by the score feed each time ESPN lists a watched game.
create or replace function public.pick_kick_seen(p_game_id bigint, p_state text, p_name text, p_period int)
returns void language sql security definer set search_path = public as $$
  update public.pick_kick_watch w
     set closed_at = coalesce(w.closed_at, case
           when g."Start (CT)"::timestamp > (now() at time zone 'America/Chicago') then null
           when p_state <> 'pre' and not (d.delayed and coalesce(p_period, 0) = 0) then now()
           when w.seen_at is null or w.seen_at < now() - interval '2 minutes' then now()
           when not d.delayed
                and g."Start (CT)"::timestamp + interval '60 minutes' <= (now() at time zone 'America/Chicago') then now()
         end),
         seen_at = now(),
         delayed = d.delayed
    from public.all_games g, (select coalesce(p_name, '') like '%DELAY%' as delayed) d
   where w.game_id = p_game_id and g."GameId" = p_game_id;
$$;
revoke all on function public.pick_kick_seen(bigint, text, text, int) from public, anon, authenticated;

-- Past its scheduled start, is this game still waiting to kick off?
create or replace function public.pick_kick_waiting(p_game_id bigint)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (
    select 1
      from public.pick_kick_watch w
      join public.all_games g on g."GameId" = w.game_id
     where w.game_id = p_game_id
       and w.closed_at is null
       and w.seen_at >= now() - interval '2 minutes'
       and g."Start (CT)"::timestamp <= (now() at time zone 'America/Chicago')
       and (w.delayed or g."Start (CT)"::timestamp + interval '60 minutes' > (now() at time zone 'America/Chicago'))
       and coalesce(g."Status", '') <> 'final' and g.winner is null);
$$;
revoke all on function public.pick_kick_waiting(bigint) from public, anon, authenticated;

create or replace function public.picks_open_for_game(p_game_id bigint)
 returns boolean
 language sql
 stable security definer
 set search_path to 'public'
as $function$
  select case
           when g.week is null or g."Start (CT)" is null then false   -- unknown: closed
           when g.week > 15 then
             (g."Start (CT)")::timestamp > (now() at time zone 'America/Chicago')
             or public.pick_kick_waiting(g."GameId")                  -- only the games in pick_kick_watch
           -- a regular-season tiebreaker: its own kickoff, like a playoff game
           when coalesce(g.tiebreaker, false) then
             (g."Start (CT)")::timestamp > (now() at time zone 'America/Chicago')
           else not exists (
             select 1
               from public.all_games x
              where x.cfb_season = g.cfb_season
                and x.week = g.week
                and (coalesce(x.picked,false) or coalesce(x.tiebreaker,false))
                and x."Start (CT)" is not null
                and (x."Start (CT)")::timestamp <= (now() at time zone 'America/Chicago')
           )
         end
    from public.all_games g
   where g."GameId" = p_game_id;
$function$;

-- The score feed notes each sighting. One added step in apply_espn_scoreboard (20261205040000), nothing else in it
-- changes, and a failure in the step can't cost a score.
do $do$
declare
  def text := pg_get_functiondef('public.apply_espn_scoreboard(jsonb)'::regprocedure);
  at_ text := $a$    clk := public.espn_clean_clock(ev #>> '{status,displayClock}');
$a$;
  add_ text := $a$    if gid in (select w.game_id from public.pick_kick_watch w) then
      begin perform public.pick_kick_seen(gid, st, sname, per); exception when others then null; end;
    end if;
$a$;
begin
  if position('pick_kick_seen' in def) > 0 then return; end if;
  if (length(def) - length(replace(def, at_, ''))) <> length(at_) then
    raise exception 'apply_espn_scoreboard is not the version this was written for';
  end if;
  execute replace(def, at_, at_ || add_);
end $do$;

commit;
