-- Football -> casino, lighter (12-31: Supabase warned that football's database is running out of disk allowance).
-- Every live score read (each 10 s in a game) compared every row of 8 tables, all season's picks included, and rewrote the
-- stored fingerprints even when nothing had changed: 0.4 s a call and 81% of everything the database logged to disk.
-- Now a score read compares the games and the bowl line only, the minute tick still compares everything, and
-- fingerprints are written only when they changed. Scores reach the casino as fast as before.
-- Undo: run both functions again from 20261225210000_casino_own_database.sql.

create or replace function public.casino_mirror_tick() returns text
language plpgsql security definer set search_path = public as $$
declare h casino_home; t text; pk text; now_sums jsonb; was jsonb; ch jsonb; gone jsonb; msg jsonb := '{}'; last text; tables text[] := casino_mirror_tables();
begin
  select * into h from casino_home;
  if h.part <> 'football' or h.here or h.link_url is null then return 'off'; end if;
  if not pg_try_advisory_xact_lock(hashtext('casino_mirror')) then return 'busy'; end if;
  last := casino_link_last();
  if last = 'waiting' then return last; end if;
  -- right after a score: only what a score read changes. Everything else goes with the minute tick.
  if last = 'ok' and current_setting('casino.after_score', true) = '1' then tables := array['all_games', 'casino_bowl_now']; end if;
  if last = 'lost' then update casino_mirror_state set sums = '{}' where true; end if;
  foreach t in array tables loop
    continue when casino_mirror_pk(t) is null;
    select string_agg(format('x.%I', c), ', ') into pk from unnest(casino_mirror_pk(t)) c;
    insert into casino_mirror_state (tbl) values (t) on conflict do nothing;
    select sums into was from casino_mirror_state where tbl = t;
    execute format('select coalesce(jsonb_object_agg(k, s), ''{}''), coalesce(jsonb_agg(r) filter (where ($1->>k) is distinct from s), ''[]'')
      from (select jsonb_build_array(%s)::text as k, md5(to_jsonb(x)::text) as s, to_jsonb(x) as r from public.%I x) q', pk, t) into now_sums, ch using was;
    select coalesce(jsonb_agg(k::jsonb), '[]') into gone from jsonb_object_keys(was) k where not now_sums ? k;
    if last in ('lost', 'none') then   -- the other side may hold rows we never told it about: send the full list of keys too
      msg := msg || jsonb_build_object(t, jsonb_build_object('rows', ch, 'all', (select coalesce(jsonb_agg(k::jsonb), '[]') from jsonb_object_keys(now_sums) k)));
    elsif ch <> '[]' or gone <> '[]' then
      msg := msg || jsonb_build_object(t, jsonb_build_object('rows', ch, 'gone', gone));
    end if;
    update casino_mirror_state set sums = now_sums where tbl = t and sums is distinct from now_sums;
  end loop;
  if msg = '{}' then return 'same'; end if;
  perform casino_link_send('casino_mirror_put', msg);
  return 'sent ' || (select string_agg(e.key || ' ' || jsonb_array_length(e.value->'rows'), ', ') from jsonb_each(msg) e);
end $$;

create or replace function public.casino_bowl_now_put(p jsonb) returns integer
language plpgsql security definer set search_path = public as $$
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
  begin perform set_config('casino.after_score', '1', true); perform public.casino_mirror_tick(); exception when others then raise warning 'casino mirror: %', sqlerrm; end;
  return n;
end $$;
