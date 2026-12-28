-- Merch gives nothing in the casino (Charlie, 2026-12-27: "Don't do anything that'll get us banned from the site. I just want to sell
-- merch."). docs/casino.md, "The Members' Lounge and Picky's Store". Until now a paid order became a lounge pass (20261228000000).
-- Nobody had bought anything, so no pass is taken from anybody. Additive: no table, row or function is dropped. Gifts and previews
-- (tools/casino/lounge.sh) work as before; they are the only passes left.

-- whatever calls it, now or later: an order can't be a reason for a pass
alter table public.casino_lounge_passes add constraint casino_lounge_passes_not_for_orders check (kind <> 'order' and order_id is null) not valid;

-- the four ways an order used to come in. create or replace keeps who may call them.
create or replace function public.casino_merch_give(p_order bigint, p_uid uuid) returns void language plpgsql security definer set search_path = public as $$ begin end $$;
create or replace function public.casino_merch_order(p_store text, p_ref text, p_codes text[], p_email text, p_status text) returns text
language sql security definer set search_path = public as $$ select 'ignored'::text $$;
create or replace function public.casino_merch_hook(p_body text, p_sig text) returns text language sql security definer set search_path = public as $$ select 'ignored'::text $$;
create or replace function public.casino_lounge_claim(p_code text, p_email text) returns jsonb language plpgsql security definer set search_path = public as $$
begin raise exception 'casino: no such game' using errcode = 'P0001'; end $$;
revoke execute on function public.casino_lounge_claim(text, text) from public, anon, authenticated;

-- the lounge's door doesn't point at the store, and the store doesn't mention the lounge
create or replace function public.casino_lounge_view(p_uid uuid) returns jsonb language sql stable security definer set search_path = public as $$
  select case when casino_lounge_pass(p_uid) then jsonb_build_object('in', true, 'plinko', c.plinko, 'rocket', c.rocket, 'preview', not c.open)
              when c.open then jsonb_build_object('in', false) end
    from casino_lounge_cfg c where c.id
$$;
create or replace function public.casino_store() returns jsonb language sql stable security definer set search_path = public as $$
  select jsonb_build_object('preview', not c.store,
      'items', (select jsonb_agg(to_jsonb(i) - 'sort' order by i.sort, i.id) from casino_store_items i))
    from casino_lounge_cfg c where c.id and casino_allowed(casino_standing(auth.uid())) and casino_store_on(auth.uid())
$$;
-- opening the store opens the store, not the lounge too
create or replace function public.casino_store_put(p_items jsonb, p_open boolean) returns int language plpgsql security definer set search_path = public as $$
begin
  if jsonb_array_length(p_items) = 0 then raise exception 'casino_store: nothing to sell'; end if;
  delete from casino_store_items where id not in (select i->>'id' from jsonb_array_elements(p_items) i);
  insert into casino_store_items select * from jsonb_populate_recordset(null::casino_store_items, p_items)
    on conflict (id) do update set sort = excluded.sort, name = excluded.name, blurb = excluded.blurb, price = excluded.price, url = excluded.url, img = excluded.img, find = excluded.find;
  if p_open then update casino_lounge_cfg set store = true where id; end if;
  return jsonb_array_length(p_items);
end $$;
