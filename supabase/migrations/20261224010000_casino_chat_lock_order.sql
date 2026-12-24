-- Table chat: sending a line while your own table refreshed could deadlock (2026-12-23).
-- casino_chat_send locked the seat and then, through the line's foreign key, the table;
-- casino_bj_state and every other table call lock the table and then the seat. Each clash
-- held the table up for a second and failed one of the two calls. Same order now.
-- casino_chat_send is otherwise the 20261213070000 body.
create or replace function public.casino_chat_send(p_table bigint, p_body text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare u uuid := auth.uid(); s public.casino_seats; b text; m public.casino_table_chat;
begin
  -- the table first, then the seat: the order every table refresh locks in (the new line points at the table)
  perform 1 from public.casino_tables where id = p_table for key share;
  -- one send at a time per player: the seat row is the lock
  select * into s from public.casino_seats
   where table_id = p_table and user_id = u and left_at is null for update;
  if s.id is null or public.casino_chat_since(p_table, u) is null then
    raise exception 'casino: not at that table' using errcode = 'P0001';
  end if;
  b := btrim(regexp_replace(coalesce(p_body, ''), '[[:space:][:cntrl:]]+', ' ', 'g'));
  if b = '' then raise exception 'casino: say something' using errcode = 'P0001'; end if;
  if char_length(b) > 140 then raise exception 'casino: 140 characters max' using errcode = 'P0001'; end if;
  if exists (select 1 from public.casino_table_chat
              where user_id = u and created_at > now() - interval '2 seconds')
     or (select count(*) from public.casino_table_chat
          where user_id = u and created_at > now() - interval '1 minute') >= 20 then
    raise exception 'casino: slow down' using errcode = 'P0001';
  end if;
  insert into public.casino_table_chat (table_id, user_id, name, body)
  values (p_table, u, public.casino_name(u), b) returning * into m;
  delete from public.casino_table_chat c
   where c.table_id = p_table and c.created_at < now() - interval '2 minutes'
     and c.id < (select x.id from public.casino_table_chat x where x.table_id = p_table
                  order by x.id desc offset 49 limit 1);
  return jsonb_build_object('id', m.id, 'name', m.name, 'body', m.body, 'at', m.created_at, 'me', true, 'picky', false);
end $$;
