-- Minimal stand-in for prod so the real line/FPI sync migrations load on a
-- throwaway Postgres: the roles they revoke from, a cron stub they schedule
-- against, the all_games columns they read, and an http_get that serves the
-- fixture payloads in extensions.fake_http instead of calling ESPN.
create role anon;
create role authenticated;

create schema cron;
create table cron.job (jobname text);
create function cron.schedule(text, text, text) returns bigint language sql as 'select 1::bigint';
create function cron.unschedule(text) returns boolean language sql as 'select true';

create schema extensions;
create table extensions.fake_http (kind text primary key, content text);   -- kind: 'scoreboard' | 'predictor'
create function extensions.http_get(url text) returns table(content text)
language sql as $$
  select f.content from extensions.fake_http f where position(f.kind in url) > 0
$$;

create table public.all_games (
  "GameId"     bigint primary key,
  "Start (CT)" text,
  "Away"       text,
  "Home"       text,
  line         numeric,
  line_open    numeric,
  picked       boolean default true,
  tiebreaker   boolean default false
);
