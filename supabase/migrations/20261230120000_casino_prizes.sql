-- The prize windows and Picky Tower (Charlie, 2026-12-26: "his prizes and shit make people watch", "the upper tiers really need to feel
-- special"). docs/casino.md, "The prize windows" and "Picky Tower". Additive only. Both start switched off: tools/casino/tiers.sh.
--
-- THE PRIZES: ridiculous things, one of each in the whole casino. One stands in the street window and one in the $10 Million Club's.
-- Every round of 100 or more (a hand, a spin, a roll: whatever casino_result_log writes) is a 1 in 1,500 shot at the one in the window of the
-- floor you're on. The same shot for everybody, whatever they bet. Win it and it's yours until somebody else wins it. No chips, no odds, no
-- resale: a picture next to a name. One a player a Chicago day, so nobody clears out both windows in a night.
-- THE TOWER: which floor everybody's balance puts them on. Balances are public already (casino_leaderboard).

create table if not exists public.casino_tier_cfg (part text primary key check (part in ('prizes', 'tower')), enabled boolean not null default false);
insert into public.casino_tier_cfg (part) values ('prizes'), ('tower') on conflict (part) do nothing;
create table if not exists public.casino_prize_items (
  item  text primary key,
  win   text not null check (win in ('street', 'club')),   -- which window it goes in
  name  text not null,                                     -- "the solid gold toilet"
  sort  int not null);
insert into public.casino_prize_items (item, win, name, sort) values
  ('toilet', 'street', 'the solid gold toilet', 1),
  ('duck', 'street', 'the 40-foot rubber duck', 2),
  ('truck', 'street', 'the monster truck', 3),
  ('disco', 'street', 'the disco ball the size of a house', 4),
  ('statue', 'street', 'the solid gold Picky', 5),
  ('diamond', 'club', 'the diamond as big as a fridge', 1),
  ('island', 'club', 'the private island', 2),
  ('yacht', 'club', 'the superyacht', 3)
  on conflict (item) do nothing;
create table if not exists public.casino_prize_windows (win text primary key check (win in ('street', 'club')), item text not null references public.casino_prize_items(item), since timestamptz not null default now());
insert into public.casino_prize_windows (win, item) values ('street', 'toilet'), ('club', 'diamond') on conflict (win) do nothing;
create table if not exists public.casino_prize_wins (
  id        bigint generated always as identity primary key,
  item      text not null references public.casino_prize_items(item),
  user_id   uuid not null references auth.users(id) on delete cascade,
  from_user uuid references auth.users(id) on delete set null,   -- who had it until then
  game      text,
  at        timestamptz not null default now(),
  seen_at   timestamptz);
create index if not exists casino_prize_wins_item on public.casino_prize_wins (item, id desc);
do $$ declare t text; begin
  foreach t in array array['casino_tier_cfg', 'casino_prize_items', 'casino_prize_windows', 'casino_prize_wins'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from public, anon, authenticated', t);
    execute format('grant all on public.%I to service_role', t);
  end loop;
end $$;

create or replace function public.casino_tier_on(p_part text) returns boolean language sql stable security definer set search_path = public as $$
  select coalesce((select enabled from casino_tier_cfg where part = p_part), false)
$$;
-- The rules in one place. STABLE, not IMMUTABLE (see casino_giveaway_cfg).
create or replace function public.casino_prize_cfg() returns jsonb language sql stable as $$ select '{"odds": 1500, "min": 100}'::jsonb $$;

-- Whose floor is it: by the money (wallet + felt), and Evil Picky's is downstairs.
create or replace function public.casino_floor_of(p_uid uuid) returns text language sql stable security definer set search_path = public as $$
  select case when t >= 100000000 then 'club100' when t >= (casino_vip_cfg()->>'tenm_at')::bigint then 'tenm'
              when exists (select 1 from casino_vip v where v.user_id = p_uid and v.status = 'evil') then 'evil'
              when t >= (casino_vip_cfg()->>'at')::bigint then 'vegas' else 'main' end
    from (select casino_total(p_uid) as t) x
$$;

-- The hand-over: the item in this window goes to p_uid and the next one takes its place (never won first, then the one held longest).
create or replace function public.casino_prize_give(p_uid uuid, p_win text, p_game text) returns bigint language plpgsql volatile security definer set search_path = public as $$
declare it text; had uuid; nid bigint; nxt text;
begin
  select item into it from casino_prize_windows where win = p_win for update;
  select user_id into had from casino_prize_wins where item = it order by id desc limit 1;
  insert into casino_prize_wins (item, user_id, from_user, game) values (it, p_uid, nullif(had, p_uid), p_game) returning id into nid;
  select i.item into nxt from casino_prize_items i where i.win = p_win and i.item <> it
   order by (select max(w.id) from casino_prize_wins w where w.item = i.item) nulls first, i.sort limit 1;
  if nxt is not null then update casino_prize_windows set item = nxt, since = now() where win = p_win; end if;
  return nid;
end $$;

-- One draw a round, after the round is settled. It can't break or hold up a payout: nothing but a hit takes a lock, and errors stay here.
create or replace function public.casino_prize_trg() returns trigger language plpgsql security definer set search_path = public as $$
declare c jsonb := casino_prize_cfg(); w text; nid bigint;
begin
  begin
    if new.bet < (c->>'min')::bigint or not casino_tier_on('prizes') then return null; end if;
    if casino_rand_int((c->>'odds')::int) <> 0 then return null; end if;
    if exists (select 1 from casino_human x where x.user_id = new.user_id and x.how = 'test')
       or exists (select 1 from casino_prize_wins p where p.user_id = new.user_id and (p.at at time zone 'America/Chicago')::date = casino_chicago_day()) then return null; end if;
    w := case when casino_my_room(new.user_id) in ('tenm', 'club100') then 'club' else 'street' end;
    nid := casino_prize_give(new.user_id, w, new.game);
    -- everybody on the floor hears it at once (the page asks casino_prizes() before it believes a word of this)
    begin perform realtime.send(jsonb_build_object('id', nid), 'prize', 'casino-floor', false); exception when others then null; end;
  exception when others then raise warning 'casino_prize_trg: %', sqlerrm;
  end;
  return null;
end $$;
do $$ begin
  if not exists (select 1 from pg_trigger where tgname = 'casino_prize' and tgrelid = 'public.casino_results'::regclass) then
    create trigger casino_prize after insert on public.casino_results for each row execute function public.casino_prize_trg();
  end if;
end $$;

-- What the page draws: the tower's floors, both windows, who has what, and a prize of mine I haven't been shown yet.
create or replace function public.casino_prizes() returns jsonb language plpgsql volatile security definer set search_path = public as $$
declare u uuid := casino_require_loser(); c jsonb := casino_prize_cfg(); pz boolean := casino_tier_on('prizes'); tw boolean := casino_tier_on('tower');
begin
  if not pz and not tw then return '{"tower": false, "prizes": false}'; end if;
  return jsonb_build_object('tower', tw, 'prizes', pz, 'total', casino_total(u), 'odds', (c->>'odds')::int, 'min', (c->>'min')::int,
    'people', (select coalesce(jsonb_agg(jsonb_build_object('name', casino_name(w.user_id), 'floor', casino_floor_of(w.user_id), 'me', w.user_id = u,
                 'lord', exists (select 1 from casino_lord l where l.user_id = w.user_id and l.active)) order by casino_total(w.user_id) desc, w.user_id), '[]')
                 from casino_wallets w where exists (select 1 from teams t where t.user_id = w.user_id and not coalesce(t.is_exhibition, false))
                  and not exists (select 1 from casino_human x where x.user_id = w.user_id and x.how = 'test' and w.user_id <> u)),
    'windows', case when pz then (select jsonb_object_agg(w.win, w.item) from casino_prize_windows w) end,
    'shelf', case when pz then (select coalesce(jsonb_agg(jsonb_build_object('item', i.item, 'win', i.win, 'name', i.name, 'owner', case when p.user_id is not null then casino_name(p.user_id) end, 'me', coalesce(p.user_id = u, false), 'at', p.at,
                 'was', case when p.from_user is not null then casino_name(p.from_user) end, 'id', p.id) order by i.win, i.sort), '[]')
                 from casino_prize_items i left join lateral (select * from casino_prize_wins x where x.item = i.item order by x.id desc limit 1) p on true) end,
    'today', pz and exists (select 1 from casino_prize_wins p where p.user_id = u and (p.at at time zone 'America/Chicago')::date = casino_chicago_day()),
    'mine', case when pz then (select jsonb_build_object('id', p.id, 'item', p.item, 'game', p.game, 'was', case when p.from_user is not null then casino_name(p.from_user) end,
                 'again', p.from_user is null and exists (select 1 from casino_prize_wins o where o.item = p.item and o.id < p.id))
                 from casino_prize_wins p where p.user_id = u and p.seen_at is null order by p.id limit 1) end);
end $$;
create or replace function public.casino_prize_seen(p_id bigint) returns void language plpgsql volatile security definer set search_path = public as $$
declare u uuid := casino_require_loser();
begin update casino_prize_wins set seen_at = now() where id = p_id and user_id = u and seen_at is null; end $$;

revoke all on function public.casino_tier_on(text), public.casino_prize_cfg(), public.casino_floor_of(uuid), public.casino_prize_give(uuid, text, text), public.casino_prize_trg(),
  public.casino_prizes(), public.casino_prize_seen(bigint) from public, anon, authenticated;
grant execute on function public.casino_prizes(), public.casino_prize_seen(bigint) to authenticated;
grant execute on function public.casino_tier_on(text), public.casino_prize_cfg(), public.casino_floor_of(uuid), public.casino_prize_give(uuid, text, text), public.casino_prizes(), public.casino_prize_seen(bigint) to service_role;
