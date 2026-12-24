-- Bowl Night scores you can read at a glance (Charlie, 2026-12-23): who has the ball, the
-- down, the last play, what's on next and what just finished, and how old the score is.
--
-- The ten-second feed (supabase/functions/live-scores) already downloads all of this and threw
-- it away. After it has applied the scores it now also calls casino_bowl_now_put with the game
-- situation; that lands in its own small table, so nothing here can touch the scores, the
-- pick'em or the money. casino_bowls_view (copied from 20261213073000) gets more to show.
-- The rooms, the bonuses and which bowl is live are unchanged. Additive only.

create table if not exists public.casino_bowl_now (
  game_id   bigint primary key references public.bowlmania_games(game_id) on delete cascade,
  away_abbr text,
  home_abbr text,
  down      text,                                  -- "3rd & 7 at LIB 38"; null between plays
  last_play text,
  seen_at   timestamptz not null default now()     -- the feed looked, whether or not anything changed
) with (fillfactor = 50);
alter table public.casino_bowl_now enable row level security;
revoke all on public.casino_bowl_now from anon, authenticated;

-- The feed: [{ id, home: {id, abbr}, away: {id, abbr}, down, play }], ESPN's own home and away.
-- Our home team can be ESPN's away team at a neutral site (20261205040000): home_espn_id decides.
create or replace function public.casino_bowl_now_put(p jsonb)
returns integer language plpgsql security definer set search_path = public as $$
declare n integer;
begin
  insert into public.casino_bowl_now (game_id, away_abbr, home_abbr, down, last_play, seen_at)
  select b.game_id,
         case when f.flip then e #>> '{home,abbr}' else e #>> '{away,abbr}' end,
         case when f.flip then e #>> '{away,abbr}' else e #>> '{home,abbr}' end,
         left(nullif(btrim(e->>'down'), ''), 60), left(nullif(btrim(e->>'play'), ''), 300), clock_timestamp()
    from jsonb_array_elements(case when jsonb_typeof(p) = 'array' then p else '[]'::jsonb end) e
    join public.bowlmania_games b on b.game_id::text = e->>'id'
    join public.all_games a on a."GameId" = b.game_id
    cross join lateral (select coalesce(a.home_espn_id::text = e #>> '{away,id}', false) as flip) f
  on conflict (game_id) do update set away_abbr = excluded.away_abbr, home_abbr = excluded.home_abbr,
    down = excluded.down, last_play = excluded.last_play, seen_at = excluded.seen_at;
  get diagnostics n = row_count;
  return n;
end $$;
revoke execute on function public.casino_bowl_now_put(jsonb) from public, anon, authenticated;
grant execute on function public.casino_bowl_now_put(jsonb) to service_role;

create or replace function public.casino_bowls_view(p_uid uuid)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare cur bigint := public.casino_bowl_room_of(p_uid); pick bigint; pcap bigint := public.casino_giveaway_cfg('bowl_player_cap');
  now_ct timestamp := now() at time zone 'America/Chicago';
begin
  select r.game_id into pick from public.casino_bowl_rooms r where r.user_id = p_uid;
  return jsonb_build_object(
    'live', coalesce((select jsonb_agg(jsonb_build_object(
        'game_id', l.game_id, 'bowl', l.bowl, 'kind', l.kind, 'away', l.away, 'home', l.home,
        'away_pts', l.away_pts, 'home_pts', l.home_pts, 'period', l.period, 'clock', l.clock, 'featured', l.featured,
        'status', 'in_progress', 'status_name', a.status_name, 'possession', a.possession, 'red_zone', a.is_red_zone,
        'away_abbr', n.away_abbr, 'home_abbr', n.home_abbr, 'down', n.down, 'last_play', n.last_play,
        -- seconds since the feed last looked at this game (the minute sync only stamps a change)
        'age', floor(extract(epoch from clock_timestamp() - greatest(n.seen_at, a."SourceUpdatedAt")))::integer,
        'bonus', jsonb_build_object('key', b.key, 'name', b.name, 'line', b.line, 'hit', b.hit,
                                    'chance_pct', b.chance_pct, 'pct', b.pct, 'cap', b.cap),
        'mine', (select coalesce(sum(x.delta), 0) from public.casino_ledger x
                  where x.user_id = p_uid and x.game = 'bowl' and x.note->>'bowl_game' = l.game_id::text),
        'player_cap', pcap)
        order by l.featured desc, abs(l.away_pts - l.home_pts), l.kickoff desc nulls last, l.game_id)
      from public.casino_bowls_live() l
      join public.all_games a on a."GameId" = l.game_id
      left join public.casino_bowl_now n on n.game_id = l.game_id
      cross join lateral public.casino_bowl_bonus(l.bowl) b), '[]'::jsonb),
    -- the next few kickoffs (18 hours ahead; a late one stays up two hours)
    'next', coalesce((select jsonb_agg(jsonb_build_object(
        'game_id', g.game_id, 'bowl', g.bowl, 'kind', g.kind, 'away', g.away, 'home', g.home,
        'status', 'scheduled', 'kickoff', to_char(g.ko, 'YYYY-MM-DD"T"HH24:MI')) order by g.ko, g.game_id)
      from (select b.game_id, b.bowl, b.kind, coalesce(nullif(a."Away", ''), b.away) as away,
                   coalesce(nullif(a."Home", ''), b.home) as home, coalesce(a."Start (CT)"::timestamp, b.start_ct) as ko
              from public.bowlmania_games b join public.all_games a on a."GameId" = b.game_id
             where coalesce(a."Status", 'scheduled') = 'scheduled' and not b.void
               and coalesce(a."Start (CT)"::timestamp, b.start_ct) between now_ct - interval '2 hours' and now_ct + interval '18 hours'
             order by 6, 1 limit 4) g), '[]'::jsonb),
    -- finals from the last three hours
    'final', coalesce((select jsonb_agg(jsonb_build_object(
        'game_id', g.game_id, 'bowl', g.bowl, 'kind', g.kind, 'away', g.away, 'home', g.home, 'period', g.period,
        'away_pts', g.away_pts, 'home_pts', g.home_pts, 'status', 'final') order by g.done desc, g.game_id)
      from (select b.game_id, b.bowl, b.kind, coalesce(nullif(a."Away", ''), b.away) as away,
                   coalesce(nullif(a."Home", ''), b.home) as home, a."Period" as period,
                   a."AwayPts" as away_pts, a."HomePts" as home_pts, a."SourceUpdatedAt" as done
              from public.bowlmania_games b join public.all_games a on a."GameId" = b.game_id
             where a."Status" = 'final' and not b.void and a."SourceUpdatedAt" > now() - interval '3 hours'
               and coalesce(a."Start (CT)"::timestamp, b.start_ct) > now_ct - interval '12 hours'
             order by 9 desc, 1 limit 4) g), '[]'::jsonb),
    'room', pick,
    'current', cur,
    'recent', coalesce((select jsonb_agg(jsonb_build_object('id', x.id, 'amount', x.delta, 'bonus', x.note->>'bonus',
                          'name', x.note->>'name', 'game_id', (x.note->>'bowl_game')::bigint, 'at', x.created_at) order by x.id desc)
                          from (select * from public.casino_ledger x
                                 where x.user_id = p_uid and x.game = 'bowl' order by x.id desc limit 5) x), '[]'::jsonb));
end $$;
