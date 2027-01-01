-- Read-only. Run on both databases with --read-only: every "copy" line must read the same on both (a live game: run again if a score landed between).
-- On the casino's side also compare money, open_tickets and sportsbook before and after a change; they move only when somebody plays.
select json_build_object(
  'copy', json_build_object(
    'picks',             (select count(*) || ' ' || coalesce(md5(string_agg(to_jsonb(x)::text, '' order by to_jsonb(x)::text)), '') from public.picks x),
    'all_games',         (select count(*) || ' ' || coalesce(md5(string_agg(to_jsonb(x)::text, '' order by to_jsonb(x)::text)), '') from public.all_games x),
    'playoffs',          (select count(*) || ' ' || coalesce(md5(string_agg(to_jsonb(x)::text, '' order by to_jsonb(x)::text)), '') from public.playoffs x),
    'playoff_autopilot', (select count(*) || ' ' || coalesce(md5(string_agg(to_jsonb(x)::text, '' order by to_jsonb(x)::text)), '') from public.playoff_autopilot x),
    'reveal_overrides',  (select count(*) || ' ' || coalesce(md5(string_agg(to_jsonb(x)::text, '' order by to_jsonb(x)::text)), '') from public.reveal_overrides x),
    'teams',             (select count(*) || ' ' || coalesce(md5(string_agg(to_jsonb(x)::text, '' order by to_jsonb(x)::text)), '') from public.teams x),
    'bowlmania_games',   (select count(*) || ' ' || coalesce(md5(string_agg(to_jsonb(x)::text, '' order by to_jsonb(x)::text)), '') from public.bowlmania_games x)),
  'money',        (select json_build_object('wallets', count(*), 'chips', sum(balance)) from public.casino_wallets),
  'open_tickets', (select json_build_object('n', count(*), 'stakes', sum(stake), 'pays', sum(pays)) from public.casino_sports_tickets where status = 'open'),
  'sportsbook',   (select json_agg(json_build_object('status', s.status, 'games', s.n, 'fresh_lines', s.o)) from (select g.status, count(*) n,
                     count(*) filter (where g.status = 'pre' and g.start_ok and g.start_at > now() and g.lines_at > now() - interval '15 minutes') o from public.casino_sports_games g group by 1 order by 1) s),
  'bets_on_started_games', (select count(*) from public.casino_sports_legs l join public.casino_sports_tickets t on t.id = l.ticket_id where t.placed_at >= l.kickoff)) as check;
