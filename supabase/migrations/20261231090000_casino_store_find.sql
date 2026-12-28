-- Picky's Store: words a buyer may type to find an item (docs/casino.md, "Picky's Store"). casino_store() hands them over with the rest of the row.
alter table public.casino_store_items add column if not exists find text;
create or replace function public.casino_store_put(p_items jsonb, p_open boolean) returns int language plpgsql security definer set search_path = public as $$
begin
  if jsonb_array_length(p_items) = 0 then raise exception 'casino_store: nothing to sell'; end if;
  delete from casino_store_items where id not in (select i->>'id' from jsonb_array_elements(p_items) i);
  insert into casino_store_items select * from jsonb_populate_recordset(null::casino_store_items, p_items)
    on conflict (id) do update set sort = excluded.sort, name = excluded.name, blurb = excluded.blurb, price = excluded.price, url = excluded.url, img = excluded.img, find = excluded.find;
  if p_open then update casino_lounge_cfg set store = true, open = true where id; end if;
  return jsonb_array_length(p_items);
end $$;
