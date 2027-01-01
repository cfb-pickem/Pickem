-- Undoes supabase/migrations/20270101010000_casino_mirror_light.sql: casino_mirror_tick() exactly as in 20261225210000.
-- casino_mirror_tables() keeps logos on purpose: without them the casino turns every new pick away.
create or replace function public.casino_mirror_tick() returns text
language plpgsql security definer set search_path = public as $$
declare h casino_home; t text; pk text; now_sums jsonb; was jsonb; ch jsonb; gone jsonb; msg jsonb := '{}'; last text;
begin
  select * into h from casino_home;
  if h.part <> 'football' or h.here or h.link_url is null then return 'off'; end if;
  if not pg_try_advisory_xact_lock(hashtext('casino_mirror')) then return 'busy'; end if;
  last := casino_link_last();
  if last = 'waiting' then return last; end if;
  if last = 'lost' then update casino_mirror_state set sums = '{}' where true; end if;
  foreach t in array casino_mirror_tables() loop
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
    update casino_mirror_state set sums = now_sums where tbl = t;
  end loop;
  if msg = '{}' then return 'same'; end if;
  perform casino_link_send('casino_mirror_put', msg);
  return 'sent ' || (select string_agg(e.key || ' ' || jsonb_array_length(e.value->'rows'), ', ') from jsonb_each(msg) e);
end $$;
