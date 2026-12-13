-- Picky's Losers Casino: table chat (Charlie 2026-12-12, "add an easy chat too
-- when you're sitting at the table with someone").
--
-- Any shared table (blackjack, hold'em, racing) gets a chat:
--   WHO. Only players seated at that table right now (left_at is null) can read
--     or write its chat, and they only see what was said since they sat down
--     (the current session). Solo tables have no chat.
--   WRITES. Only through casino_chat_send: the author is auth.uid(), the name is
--     their casino name, the time is the server's. No insert/update/delete grant.
--   RATE LIMIT. One message per 2 seconds and 20 per minute per player, checked
--     on the server ('casino: slow down').
--   HISTORY. casino_chat returns the last 50 messages; older rows for a table
--     are pruned on send (kept at least 2 minutes so the rate limit still counts).
--   PICKY. A big blackjack or race payout (20,000+) at a shared table may get one
--     canned line from Picky the dealer: 1 in 3, at most once per table every 5
--     minutes. Pure SQL, no LLM. casino_chat_picky_odds() = 0 turns it off.
-- Realtime: the page pokes the table's existing broadcast channel after a send
-- and everyone pulls through casino_chat (RLS-safe: a poke carries no text).
-- Additive only.

create table if not exists public.casino_table_chat (
  id         bigserial primary key,
  table_id   bigint not null references public.casino_tables(id) on delete cascade,
  user_id    uuid references auth.users(id) on delete cascade,      -- null = Picky
  name       text not null,
  body       text not null check (char_length(body) between 1 and 140),
  created_at timestamptz not null default now()
);
create index if not exists casino_table_chat_table_idx on public.casino_table_chat (table_id, id desc);
create index if not exists casino_table_chat_user_idx on public.casino_table_chat (user_id, created_at desc);

alter table public.casino_table_chat enable row level security;
revoke all on public.casino_table_chat from public, anon, authenticated;
revoke all on sequence public.casino_table_chat_id_seq from public, anon, authenticated;

-- When did p_uid sit down at p_table (their live seat)? null = not seated there.
create or replace function public.casino_chat_since(p_table bigint, p_uid uuid)
returns timestamptz language sql stable security definer set search_path = public as $$
  select s.joined_at from public.casino_seats s
    join public.casino_tables t on t.id = s.table_id and not t.private
   where s.table_id = p_table and s.user_id = p_uid and s.left_at is null
   limit 1
$$;
revoke execute on function public.casino_chat_since(bigint, uuid) from public, anon, authenticated;

-- RLS check: seated at that table, and the message was said since you sat down.
create or replace function public.casino_chat_visible(p_table bigint, p_at timestamptz)
returns boolean language sql stable security definer set search_path = public as $$
  select coalesce(p_at >= public.casino_chat_since(p_table, auth.uid()), false)
$$;
revoke execute on function public.casino_chat_visible(bigint, timestamptz) from public, anon;
grant execute on function public.casino_chat_visible(bigint, timestamptz) to authenticated;

do $$ begin
  if not exists (select 1 from pg_policies where schemaname = 'public'
                  and tablename = 'casino_table_chat' and policyname = 'casino_table_chat_read_seated') then
    create policy casino_table_chat_read_seated on public.casino_table_chat
      for select to authenticated using (public.casino_chat_visible(table_id, created_at));
  end if;
end $$;
-- read-only, and never the author's user id
grant select (id, table_id, name, body, created_at) on public.casino_table_chat to authenticated;

-- The chat as p_uid sees it: the last 50 messages since they sat down, after p_after.
create or replace function public.casino_chat_view(p_table bigint, p_uid uuid, p_after bigint default 0)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare since timestamptz := public.casino_chat_since(p_table, p_uid);
begin
  if since is null then raise exception 'casino: not at that table' using errcode = 'P0001'; end if;
  return coalesce((
    select jsonb_agg(jsonb_build_object('id', m.id, 'name', m.name, 'body', m.body, 'at', m.created_at,
                                        'me', m.user_id is not distinct from p_uid,
                                        'picky', m.user_id is null) order by m.id)
      from (select * from public.casino_table_chat c
             where c.table_id = p_table and c.created_at >= since and c.id > coalesce(p_after, 0)
             order by c.id desc limit 50) m), '[]'::jsonb);
end $$;
revoke execute on function public.casino_chat_view(bigint, uuid, bigint) from public, anon, authenticated;

create or replace function public.casino_chat(p_table bigint, p_after bigint default 0)
returns jsonb language sql stable security definer set search_path = public as $$
  select public.casino_chat_view(p_table, auth.uid(), p_after)
$$;
revoke execute on function public.casino_chat(bigint, bigint) from public, anon;
grant execute on function public.casino_chat(bigint, bigint) to authenticated;

create or replace function public.casino_chat_send(p_table bigint, p_body text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare u uuid := auth.uid(); s public.casino_seats; b text; m public.casino_table_chat;
begin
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
revoke execute on function public.casino_chat_send(bigint, text) from public, anon;
grant execute on function public.casino_chat_send(bigint, text) to authenticated;

-- Picky on a big win. 0 = off.
create or replace function public.casino_chat_picky_odds()
returns numeric language sql immutable as $$ select 0.34 $$;

create or replace function public.casino_chat_picky_line(p_name text, p_amount bigint, p_pick double precision)
returns text language sql immutable as $$
  select replace(replace((array[
    '{n} just took {a} off me. Enjoy it. It''s coming back.',
    'Somebody check {n}''s sleeves.',
    '{a} to {n}. The pit boss is not smiling.',
    'Fine, {n}. Have your {a}. I''ll get it back by Tuesday.',
    'Nice hand, {n}. Don''t get used to it.',
    '{n} is hot. Tip your dealer.'
  ])[1 + floor(p_pick * 6)::int], '{n}', p_name), '{a}', to_char(p_amount, 'FM999,999,999,999'))
$$;
revoke execute on function public.casino_chat_picky_line(text, bigint, double precision) from public, anon, authenticated;

create or replace function public.casino_chat_on_payout()
returns trigger language plpgsql security definer set search_path = public as $$
declare t bigint;
begin
  begin
    if public.casino_rand_float() >= public.casino_chat_picky_odds() then return null; end if;
    select s.table_id into t from public.casino_seats s
      join public.casino_tables tb on tb.id = s.table_id and not tb.private
     where s.user_id = new.user_id and s.game = new.game and s.left_at is null
       and (select count(*) from public.casino_seats o where o.table_id = s.table_id and o.left_at is null) >= 2
     limit 1;
    if t is null then return null; end if;
    if exists (select 1 from public.casino_table_chat
                where table_id = t and user_id is null and created_at > now() - interval '5 minutes') then
      return null;
    end if;
    insert into public.casino_table_chat (table_id, user_id, name, body)
    values (t, null, 'Picky', public.casino_chat_picky_line(public.casino_name(new.user_id), new.delta, public.casino_rand_float()));
  exception when others then
    null;  -- chat never gets in the way of a payout
  end;
  return null;
end $$;
revoke execute on function public.casino_chat_on_payout() from public, anon, authenticated;

do $$ begin
  if not exists (select 1 from pg_trigger where tgname = 'casino_chat_big_win'
                  and tgrelid = 'public.casino_ledger'::regclass) then
    create trigger casino_chat_big_win after insert on public.casino_ledger
      for each row when (new.delta >= 20000 and new.game in ('blackjack', 'race'))
      execute function public.casino_chat_on_payout();
  end if;
end $$;
