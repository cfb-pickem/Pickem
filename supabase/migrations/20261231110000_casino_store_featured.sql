-- Picky's Store: what goes in the Featured deck at the top (Charlie, 2026-12-27: "have it learn based on how much each item is
-- interacted with"). docs/casino.md, "The Featured deck". Additive only.
--
-- One row per person per item: how interested they are, as one number that halves every week. Not what they did or when, and not
-- who: `who` is a scramble that's different for every item, so the rows can't be read as one person's list.
create table if not exists public.casino_store_taps (
  item   text not null,
  who    text not null,
  heat   real not null,
  at     timestamptz not null default now(),    -- when heat was last right: it fades from here
  counts boolean not null,                      -- false: Charlie, a preview or a test player. Kept, so it can be checked, and never added up
  primary key (item, who));
create table if not exists public.casino_store_show (
  id    boolean primary key default true check (id),
  learn boolean not null default true,          -- false: nothing is counted or used, the page shows its own starters
  pins  text[] not null default '{}',           -- always first, in this order
  hide  text[] not null default '{}',           -- never in the deck (still in the store)
  salt  text not null default gen_random_uuid()::text);
insert into public.casino_store_show (id) values (true) on conflict (id) do nothing;
do $$ declare t text; begin
  foreach t in array array['casino_store_taps', 'casino_store_show'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from public, anon, authenticated', t);
    execute format('grant all on public.%I to service_role', t);
  end loop;
end $$;

-- When an item came in, for its "New" and its turn in the deck. Null: here from the start. casino_store_put() never sends it, and an update leaves it alone.
alter table public.casino_store_items add column if not exists since timestamptz;
create or replace function public.casino_store_since() returns trigger language plpgsql set search_path = public as $$
begin new.since := coalesce(new.since, now()); return new; end $$;
create or replace trigger casino_store_since before insert on public.casino_store_items for each row execute function public.casino_store_since();

create or replace function public.casino_store_heat(p_heat real, p_at timestamptz, p_now timestamptz) returns real language sql immutable as $$
  select (p_heat * 0.5 ^ (greatest(extract(epoch from p_now - p_at), 0) / 604800))::real $$;
create or replace function public.casino_store_who(p_uid uuid, p_item text) returns text language sql stable security definer set search_path = public as $$
  select encode(sha256(convert_to(salt || p_uid || p_item, 'UTF8')), 'hex') from casino_store_show where id $$;

-- Somebody did something with an item. 'open': went to buy it (3). 'deck': the same from the deck, where everybody sees it first (2).
-- 'look': tapped its picture for a closer look, or searched and it was one of three or fewer left (1). One person tops out at 4 an item.
-- It never says no: a page that can't count still sells.
create or replace function public.casino_store_tap(p_item text, p_kind text) returns void language plpgsql security definer set search_path = public as $$
declare u uuid := auth.uid(); s text; n real := case p_kind when 'open' then 3 when 'deck' then 2 when 'look' then 1 end;
begin
  if not (select here from casino_home) then raise exception 'casino: Picky''s casino moved. Refresh the page.' using errcode = 'P0001', hint = 'casino_moved'; end if;
  s := casino_standing(u);
  if n is null or not casino_allowed(s) or not casino_store_on(u) or not (select learn from casino_store_show where id)
     or not exists (select 1 from casino_store_items where id = p_item) then return; end if;
  insert into casino_store_taps as t (item, who, heat, counts) values (p_item, casino_store_who(u, p_item), n,
      s <> 'commissioner' and not casino_is_test(u) and not exists (select 1 from casino_lounge_passes where user_id = u and kind = 'preview' and ended_at is null))
    on conflict (item, who) do update set heat = least(4, casino_store_heat(t.heat, t.at, now()) + excluded.heat), at = now(), counts = excluded.counts;
end $$;

-- What the page needs to fill the deck, and no numbers: the best liked items, best first, and the ones three or more people went for lately.
create or replace function public.casino_store_shown() returns jsonb language plpgsql stable security definer set search_path = public as $$
declare c casino_store_show; r jsonb;
begin
  if not (select here from casino_home) then raise exception 'casino: Picky''s casino moved. Refresh the page.' using errcode = 'P0001', hint = 'casino_moved'; end if;
  if not casino_allowed(casino_standing(auth.uid())) or not casino_store_on(auth.uid()) then return null; end if;
  select * into c from casino_store_show where id;
  if c.learn then
    with t as (select item, casino_store_heat(heat, at, now()) h from casino_store_taps where counts),
         l as (select item, sum(h) h, count(*) filter (where h >= 1) n from t group by item having sum(h) >= 1.5)
    select jsonb_build_object('liked', coalesce(jsonb_agg(item order by h desc, item), '[]'), 'popular', coalesce(jsonb_agg(item order by item) filter (where n >= 3), '[]')) into r from l;
  end if;
  return coalesce(r, '{"liked": [], "popular": []}') || jsonb_build_object('pins', c.pins, 'hide', c.hide);
end $$;

-- Only the page's two calls, and only where the casino lives now (casino_home_set() hands the rest over when it moves)
do $$ declare f record; page text[] := array['casino_store_tap', 'casino_store_shown']; here_ boolean := (select here from public.casino_home); begin
  for f in select p.oid::regprocedure as sig, p.proname from pg_proc p where p.pronamespace = 'public'::regnamespace
      and p.proname in ('casino_store_since', 'casino_store_heat', 'casino_store_who', 'casino_store_tap', 'casino_store_shown') loop
    execute format('revoke execute on function %s from public, anon, authenticated, service_role', f.sig);
    continue when not f.proname = any(page);
    if here_ then execute format('grant execute on function %s to authenticated', f.sig);
    else update public.casino_home set grants = coalesce(grants, '[]') || jsonb_build_object('f', f.sig::text, 'r', 'authenticated')
      where id and not coalesce(grants, '[]') @> jsonb_build_array(jsonb_build_object('f', f.sig::text, 'r', 'authenticated')); end if;
  end loop;
end $$;
