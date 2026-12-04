-- Commissioner "reveal now" for a regular week's pool picks.
--
-- Charlie (commissioner), 2026-12-04: week 14 locked at 5:00 PM (Liberty-JSU,
-- a tiebreaker, kicked first) but the leaderboard only reveals at the first
-- POOL game's kickoff (7:00 PM). Picks can't change after the lock, so showing
-- them early is fair, and he wanted them up with Picky's preview video.
--
-- HOW IT WORKS
--   One row per (season, week). The leaderboard reads it as anon; once
--   reveal_at has passed AND the week has locked in the database (any picked or
--   tiebreaker game kicked off), the board shows that week's pool picks and
--   drops the countdown. The client never reveals before the DB lock, so a row
--   can't expose picks that are still editable.
--
-- WHY NO RLS CHANGE
--   picks_hidden_until_lock already opens pool picks at the week's DB lock
--   (picks_open_for_game, 20261201120000). The 7 PM wait was client-only. And
--   tiebreaker picks keep their own per-game gate in that same function, so
--   they stay hidden until each game's kickoff whatever this table says.
--
-- USE (commissioner, or the service/management path):
--   insert into public.reveal_overrides (cfb_season, week, note)
--   values (2026, 14, 'reveal with the preview video')
--   on conflict (cfb_season, week) do update set reveal_at = now();
--
-- Non-destructive: one new table, two policies, grants.

create table if not exists public.reveal_overrides (
  cfb_season integer     not null,
  week       integer     not null,
  reveal_at  timestamptz not null default now(),
  note       text,
  created_at timestamptz not null default now(),
  primary key (cfb_season, week)
);

alter table public.reveal_overrides enable row level security;

create policy reveal_overrides_read on public.reveal_overrides
  for select to anon, authenticated using (true);

create policy reveal_overrides_commissioner_ins on public.reveal_overrides
  for insert to authenticated with check (public.is_commissioner());

create policy reveal_overrides_commissioner_upd on public.reveal_overrides
  for update to authenticated using (public.is_commissioner()) with check (public.is_commissioner());

grant select on public.reveal_overrides to anon, authenticated;
grant insert, update on public.reveal_overrides to authenticated;
