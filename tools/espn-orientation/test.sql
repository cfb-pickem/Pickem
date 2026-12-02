-- UCLA @ Indiana, Big Ten title game, Dec 5 2026, Lucas Oil Stadium (neutral).
-- Our row's names come from CFBD: Away UCLA, Home Indiana. Indiana is favoured
-- by 13.5. Until ~16:25 CT Tue Dec 1, ESPN listed the game the other way round
-- (home UCLA, spread +13.5, predictor homeTeam = UCLA); after that it swapped to
-- home Indiana. Fixtures are ESPN's real payloads for event 401869534, trimmed,
-- with the pre-swap pair carrying the orientation and spread market.sqlite
-- recorded before the swap.
--
-- Run with -v pre_sb, post_sb, pre_pred, post_pred bound to the fixture JSON.

\set ON_ERROR_STOP 1
set client_min_messages = notice;

delete from extensions.fake_http;
insert into extensions.fake_http values ('scoreboard', :'pre_sb'), ('predictor', :'pre_pred');

create temp table checks (name text, ok boolean, got text);

-- 1. ESPN's pre-swap payload (UCLA home) onto our UCLA @ Indiana row.
delete from all_games where "GameId" = 401869534;
insert into all_games ("GameId","Start (CT)","Away","Home")
values (401869534, ((now() at time zone 'America/Chicago') + interval '2 days')::text, 'UCLA', 'Indiana');
select public.sync_espn_lines(0, 0);
select public.sync_espn_fpi();
insert into checks select 'pre-swap: Indiana -13.5', line = -13.5, line::text from all_games where "GameId" = 401869534;
insert into checks select 'pre-swap: FPI Indiana +13.7', fpi_margin = 13.732, fpi_margin::text from all_games where "GameId" = 401869534;
insert into checks select 'pre-swap: FPI win prob is Indiana''s', fpi_win_prob = 83.36, fpi_win_prob::text from all_games where "GameId" = 401869534;

-- 2. ESPN's current payload (Indiana home) onto a fresh row: unchanged behaviour.
delete from all_games where "GameId" = 401869534;
insert into all_games ("GameId","Start (CT)","Away","Home")
values (401869534, ((now() at time zone 'America/Chicago') + interval '2 days')::text, 'UCLA', 'Indiana');
update extensions.fake_http set content = :'post_sb'   where kind = 'scoreboard';
update extensions.fake_http set content = :'post_pred' where kind = 'predictor';
select public.sync_espn_lines(0, 0);
select public.sync_espn_fpi();
insert into checks select 'post-swap: Indiana -14', line = -14, line::text from all_games where "GameId" = 401869534;
insert into checks select 'post-swap: FPI Indiana +13.7', fpi_margin = 13.732, fpi_margin::text from all_games where "GameId" = 401869534;

-- 3. Names that match neither ESPN team: keep ESPN's own home sign, as before.
delete from all_games where "GameId" = 401869534;
insert into all_games ("GameId","Start (CT)","Away","Home")
values (401869534, ((now() at time zone 'America/Chicago') + interval '2 days')::text, 'Team X', 'Team Y');
update extensions.fake_http set content = :'pre_sb'   where kind = 'scoreboard';
update extensions.fake_http set content = :'pre_pred' where kind = 'predictor';
select public.sync_espn_lines(0, 0);
select public.sync_espn_fpi();
insert into checks select 'unmatched names: ESPN sign kept', line = 13.5, line::text from all_games where "GameId" = 401869534;
insert into checks select 'unmatched names: ESPN FPI kept', fpi_margin = -13.732, fpi_margin::text from all_games where "GameId" = 401869534;

select case when ok then 'PASS ' else 'FAIL ' end || name || ' (got ' || coalesce(got, 'null') || ')' from checks;
select count(*) filter (where ok) || '/' || count(*) || ' passed' from checks;
