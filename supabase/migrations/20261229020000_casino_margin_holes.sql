-- Margin Call and Too Big to Fail, the holes an attack review found the same night (docs/casino.md, "Going broke, going big"):
--   * casino_vip_sync waits for the wallet before it reads it: a second tab could act on the balance from before a hand landed
--   * a prediction ticket marked at zero still pays, so anybody holding one isn't broke
--   * after a margin win the next one takes a million won at the tables, not one chip
--   * hold'em is friends' money: what came across that table doesn't count as a climb, and a million lost there is no margin call
--   * an arrest ends a hand that's still on the felt
--   * the bailout is instead of the robbery, not on top of it
-- What this player is up at hold'em since their run started (or since their last margin win).
create or replace function public.casino_run_holdem(p_uid uuid) returns bigint language sql stable security definer set search_path = public as $$
  select coalesce(sum(delta), 0)::bigint from casino_ledger where user_id = p_uid and game = 'holdem' and id > coalesce(
    (select max(id) from casino_ledger where user_id = p_uid and (game in ('welcome', 'broke', 'bailout', 'margin') or (game = 'seizure' and delta < 0))), 0)
$$;
create or replace function public.casino_really_broke(p_uid uuid) returns boolean language sql stable security definer set search_path = public as $$
  select not exists (select 1 from casino_mkt_tickets where user_id = p_uid and status = 'open') and casino_run_holdem(p_uid) > -1000000
$$;
create or replace function public.casino_runs_mark(p_uid uuid, p_total bigint) returns void language plpgsql security definer set search_path = public as $$
declare q casino_runs; at_ bigint := (casino_vip_cfg()->>'tenm_at')::bigint; tot bigint; up boolean;
begin
  if p_total < at_ then return; end if;
  select * into q from casino_runs where user_id = p_uid;
  if q.ten and (q.hundred or p_total < 10 * at_) then return; end if;
  tot := p_total - greatest(0, casino_run_holdem(p_uid));
  if tot < at_ then return; end if;
  up := q.after is null or (tot > at_ and exists (   -- a million ahead of the margin win, by playing
    select 1 from (select sum(l.delta) over (order by l.id) as net from casino_ledger l where l.user_id = p_uid and l.id > q.after
      and l.game in ('blackjack', 'slots', 'poker', 'race', 'roulette', 'craps', 'sportsbook', 'jackpot', 'plinko', 'rocket')) x where x.net >= 1000000));
  insert into casino_runs as c (user_id, ten, hundred) values (p_uid, up, tot >= 10 * at_)
    on conflict (user_id) do update set ten = c.ten or up, hundred = c.hundred or excluded.hundred, after = case when up then null else c.after end
    where (c.ten or up, c.hundred or excluded.hundred) is distinct from (c.ten, c.hundred);
end $$;
create or replace function public.casino_margin_offer(p_uid uuid) returns bigint language plpgsql stable security definer set search_path = public as $$
begin
  if not casino_extra_on('margin') or coalesce((select balance from casino_wallets where user_id = p_uid), -1) <> 0
     or not coalesce((select ten from casino_runs where user_id = p_uid), false) then return null; end if;
  if casino_riding(p_uid) <> 0 or casino_in_custody(p_uid) or casino_taxed_out(p_uid) or not casino_really_broke(p_uid) then return null; end if;
  return (casino_vip_cfg()->>'tenm_at')::bigint;
end $$;
create or replace function public.casino_bailout_offer(p_uid uuid) returns boolean language sql stable security definer set search_path = public as $$
  select casino_bailout_run(p_uid) and coalesce((select balance = 0 from casino_wallets where user_id = p_uid), false)
     and casino_riding(p_uid) = 0 and not casino_in_custody(p_uid) and not casino_margin_waits(p_uid) and not casino_taxed_out(p_uid)
     and casino_really_broke(p_uid)
$$;
create or replace function public.casino_bailout_take(p_uid uuid, p_pick text, p_won boolean default null) returns jsonb language plpgsql security definer set search_path = public as $$
declare w boolean; i bigint; amt bigint := (casino_club100_cfg()->>'bail')::bigint;
begin
  if p_pick is null or p_pick not in ('president', 'cfo', 'merger', 'yacht', 'tv', 'passed') then raise exception 'casino: pick one' using errcode = 'P0001'; end if;
  perform 1 from casino_wallets where user_id = p_uid for update;   -- one at a time, whichever tab or phone
  if casino_bailout_offer(p_uid) then
    update casino_runs set hundred = false where user_id = p_uid;   -- used, whatever happens next
    update casino_vip set robbed_kick = kick_no where user_id = p_uid and status = 'out';   -- this instead of the robbery, not and
    w := p_pick <> 'passed' and coalesce(p_won, casino_bailout_roll());
    insert into casino_bailouts (user_id, pick, won, seen_at) values (p_uid, p_pick, w, case when p_pick = 'passed' then now() end) returning id into i;
    if w then perform casino_apply(p_uid, 'bailout', amt - casino_total(p_uid), jsonb_build_object('bailout', i, 'pick', p_pick));
    else perform casino_vip_sync(p_uid); end if;   -- the Players Clubs' own reload waited for this
  end if;
  return casino_bailout_view(p_uid);
end $$;
create or replace function public.casino_vip_sync(p_uid uuid)
returns void
language plpgsql security definer set search_path = public as $$
declare c jsonb := public.casino_vip_cfg(); v public.casino_vip; tot bigint; bal bigint; rid bigint;
        at_ bigint := (c->>'at')::bigint; which text;
begin
  select balance into bal from public.casino_wallets where user_id = p_uid for update;   -- wait for a bet or a margin hand still landing, then read
  if bal is null then return; end if;
  rid := public.casino_riding(p_uid);
  tot := bal + rid;
  select * into v from public.casino_vip where user_id = p_uid for update;
  if v.user_id is null then
    if tot < at_ then return; end if;   -- nothing to track yet
    insert into public.casino_vip (user_id) values (p_uid) on conflict (user_id) do nothing;
    select * into v from public.casino_vip where user_id = p_uid for update;
  end if;
  perform public.casino_runs_mark(p_uid, tot);
  -- under 10M the room is the main floor again (the total here is final: deferred trigger)
  if tot < (c->>'tenm_at')::bigint then
    update public.casino_wallets set room = 'main' where user_id = p_uid and room = 'tenm';
  end if;
  if tot < (public.casino_club100_cfg()->>'at')::bigint then   -- out of the big room: one floor down if there's enough left for it
    update public.casino_wallets set room = case when tot >= (c->>'tenm_at')::bigint then 'tenm' else 'main' end where user_id = p_uid and room = 'club100';
  end if;
  if tot >= at_ then
    if v.status in ('none', 'out') then
      update public.casino_vip set status = 'invited', invite_no = invite_no + 1, updated_at = now() where user_id = p_uid;
    end if;
  else
    if v.status = 'invited' then
      update public.casino_vip set status = 'none', updated_at = now() where user_id = p_uid;
    elsif v.status in ('vegas', 'evil') then
      update public.casino_vip
         set status = 'out', kick_no = kick_no + 1, kick_from = v.status, kicked_at = now(), updated_at = now()
       where user_id = p_uid;
      -- off the VIP floor: the room is the main floor again (a seat at a table is his to keep)
      update public.casino_wallets set room = 'main' where user_id = p_uid and room in ('vegas', 'evil');
    end if;
    -- the Players Clubs: broke (0, nothing riding) -> 1,000 by itself, counted as a reload
    if bal = 0 and rid = 0 and (v.club_at is not null or v.evil_club_at is not null)
       and not public.casino_in_custody(p_uid) and not public.casino_margin_waits(p_uid) and not public.casino_bailout_offer(p_uid) then
      which := case when v.club_at is not null and not public.casino_evil_only(p_uid) then 'players' else 'evil' end;
      perform public.casino_apply(p_uid, 'broke', greatest((c->>'club_reload')::bigint, public.casino_refill(p_uid)),
        jsonb_build_object('auto', 'players club auto-reload', 'club', which));
      update public.casino_wallets set broke_grants = broke_grants + 1 where user_id = p_uid;
    end if;
  end if;
exception when others then
  raise warning 'casino_vip_sync(%): %', p_uid, sqlerrm;
end $$;
create or replace function public.casino_arrest_margin_trg() returns trigger language plpgsql security definer set search_path = public as $$
begin
  update casino_margin set status = 'passed', done_at = now(), seen_at = now() where user_id = new.user_id and status = 'playing';
  update casino_runs set ten = false, hundred = false, after = null where user_id = new.user_id;
  return null;
end $$;
do $$ declare f record; begin
  if not exists (select 1 from pg_trigger where tgname = 'casino_arrest_margin' and tgrelid = 'public.casino_arrests'::regclass) then
    create trigger casino_arrest_margin after insert on public.casino_arrests for each row execute function public.casino_arrest_margin_trg();
  end if;
  for f in select p.oid::regprocedure as sig from pg_proc p where p.pronamespace = 'public'::regnamespace
      and p.proname in ('casino_run_holdem', 'casino_really_broke', 'casino_runs_mark', 'casino_margin_offer', 'casino_bailout_offer', 'casino_bailout_take', 'casino_vip_sync', 'casino_arrest_margin_trg') loop
    execute format('revoke execute on function %s from public, anon, authenticated', f.sig);
  end loop;
end $$;
