-- With nobody on the Sports tab the live prices go out every 30 seconds instead of 10 (docs/casino.md, "What a call costs"),
-- so the health check has to know that a 25 second old price is fine then. Bets still need one under live_fresh.
CREATE OR REPLACE FUNCTION public.casino_sports_live_health(p_now timestamp with time zone DEFAULT clock_timestamp())
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  select jsonb_build_object('on', c.enabled and c.live_enabled,
      'beat_minutes', (select round(extract(epoch from p_now - b.at) / 60, 1) from public.casino_sports_beat b where b.part = 'live'),
      'note', (select b.note from public.casino_sports_beat b where b.part = 'live'),
      'playing', count(g.id), 'priced', count(g.id) filter (where public.casino_sports_live_shut(g, v, z.seen) is null),
      'fresh', count(g.id) filter (where v.at > z.seen - make_interval(secs => c.live_fresh)),
      'waiting', (select count(*) from public.casino_sports_asks a where a.decided_at is null and a.asked_at < p_now - interval '45 seconds'))
    from public.casino_sports_cfg c
    left join (public.casino_sports_games g join public.casino_sports_leagues l on l.key = g.league and l.active and l.live)
      on g.status = 'in' and not g.live_off and g.start_at between p_now - interval '5 hours' and p_now
    left join public.casino_sports_live v on v.game_id = g.id
    -- nobody on the Sports tab: the reader sends prices every 30 seconds, and one from the last 45 is judged as of when it came
    left join lateral (select case when v.at > p_now - interval '45 seconds' and not exists (select 1 from public.casino_sports_beat b where b.part = 'page' and b.at > p_now - interval '2 minutes')
      then v.at else p_now end as seen) z on true
   where c.id group by c.enabled, c.live_enabled;
$function$;
