-- Football -> casino, lighter (12-31: Supabase warned that football's database is running out of disk allowance).
-- Every live score read (each 10 s in a game) rebuilt and rewrote the stored fingerprints of 8 tables, all season's picks
-- included, even when nothing had changed: 0.45 s a call and 80% of everything the database logged to disk.
-- Now one checksum per table says whether anything changed, and only a changed table is compared and written.
-- Same tables, same moments: nothing reaches the casino later than before.
-- And the schools' names and logos go along, before the picks: a pick has to name a school in logos, the casino's copy of it
-- was empty, and from 12-30 7:03 PM CT it turned away every message because of one new pick. Football sent everything again each time.
-- Run on BOTH databases, the casino's first.
-- Undo: tools/casino/mirror-undo.sql (the function as it was; the extra column stays, unused).

begin;
set local lock_timeout = '5s';
alter table public.casino_mirror_state add column if not exists digest text;
update public.casino_mirror_state set digest = null where digest is not null;

create or replace function public.casino_mirror_tables() returns text[] language sql immutable as
$$ select array['logos', 'teams', 'all_games', 'playoffs', 'playoff_autopilot', 'reveal_overrides', 'bowlmania_games', 'casino_bowl_now', 'picks'] $$;

create or replace function public.casino_mirror_tick() returns text
language plpgsql security definer set search_path = public as $$
declare h casino_home; t text; pk text; now_sums jsonb; was jsonb; ch jsonb; gone jsonb; msg jsonb := '{}'; last text; d text; was_d text;
begin
  select * into h from casino_home;
  if h.part <> 'football' or h.here or h.link_url is null then return 'off'; end if;
  if not pg_try_advisory_xact_lock(hashtext('casino_mirror')) then return 'busy'; end if;
  last := casino_link_last();
  if last = 'waiting' then return last; end if;
  if last = 'lost' then update casino_mirror_state set sums = '{}', digest = null where true; end if;
  foreach t in array casino_mirror_tables() loop
    continue when casino_mirror_pk(t) is null;
    select string_agg(format('x.%I', c), ', ') into pk from unnest(casino_mirror_pk(t)) c;
    insert into casino_mirror_state (tbl) values (t) on conflict do nothing;
    -- nothing changed in this table since the last look: done with it. Read before the rows, so a change in between shows next time.
    execute format('select md5(coalesce(string_agg(x::text, chr(10) order by %s), '''')) from public.%I x', pk, t) into d;
    select sums, digest into was, was_d from casino_mirror_state where tbl = t;
    continue when last = 'ok' and d = was_d;
    execute format('select coalesce(jsonb_object_agg(k, s), ''{}''), coalesce(jsonb_agg(r) filter (where ($1->>k) is distinct from s), ''[]'')
      from (select jsonb_build_array(%s)::text as k, md5(to_jsonb(x)::text) as s, to_jsonb(x) as r from public.%I x) q', pk, t) into now_sums, ch using was;
    select coalesce(jsonb_agg(k::jsonb), '[]') into gone from jsonb_object_keys(was) k where not now_sums ? k;
    if last in ('lost', 'none') then   -- the other side may hold rows we never told it about: send the full list of keys too
      msg := msg || jsonb_build_object(t, jsonb_build_object('rows', ch, 'all', (select coalesce(jsonb_agg(k::jsonb), '[]') from jsonb_object_keys(now_sums) k)));
    elsif ch <> '[]' or gone <> '[]' then
      msg := msg || jsonb_build_object(t, jsonb_build_object('rows', ch, 'gone', gone));
    end if;
    update casino_mirror_state set sums = now_sums, digest = d where tbl = t;
  end loop;
  if msg = '{}' then return 'same'; end if;
  perform casino_link_send('casino_mirror_put', msg);
  return 'sent ' || (select string_agg(e.key || ' ' || jsonb_array_length(e.value->'rows'), ', ') from jsonb_each(msg) e);
end $$;

commit;
