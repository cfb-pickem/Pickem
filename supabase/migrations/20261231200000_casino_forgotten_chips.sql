-- Forgotten chips no longer hold up a Players Club reload (Charlie, 2026-12-28). The 1,000 comes at exactly 0 with nothing
-- riding, and a solo table has no clock: bets left on it stayed "riding" for good, so a member who had walked away from a
-- craps table, gone broke elsewhere and come back never got his reload (DaddyFreeman, 158 from 12-22; Rettino, 411 since 12-15).
-- Now, once a minute: a club member at 0 whose chips haven't been touched for half an hour (as in casino_tax_take: that isn't
-- a hand anymore) has them settled with the game's own buttons, as if he had pressed them. What can come down comes back to
-- his wallet; what can't is played out: craps line bets are rolled, a blackjack hand stands, a video poker hand is held.
-- Nothing is ever handed back that he couldn't take back himself. The reload rule is untouched: chips back means he plays
-- those first. Open sports, market and title bets aren't touched and still count as riding.
-- Additive: two new internal functions and one more step in the casino's minute. No data changes.

create or replace function public.casino_forgotten_settle(p_uid uuid)
returns int language plpgsql security definer set search_path = public as $$
declare cut timestamptz := now() - interval '30 minutes'; n int := 0; i int; r casino_rounds; s casino_seats; t casino_tables; b jsonb; id_ bigint;
begin
  perform set_config('request.jwt.claim.sub', p_uid::text, true);   -- the players' own functions below, as him
  for id_ in select id from casino_rounds where user_id = p_uid and status = 'open' and bet > 0 and updated_at < cut order by id loop
    begin
      perform 1 from casino_wallets where user_id = p_uid for update;   -- the wallet first, like a bet
      select * into r from casino_rounds where id = id_ and status = 'open' and updated_at < cut for update;
      continue when not found;   -- he's back
      if r.game = 'craps' then
        for b in select x from jsonb_array_elements(r.state->'bets') x loop
          if b->>'k' in ('place', 'hard') then perform casino_craps_take_down(b->>'k', (b->>'n')::int);
          elsif coalesce((b->>'o')::bigint, 0) > 0 then perform casino_craps_take_down((b->>'k') || '_odds', (b->>'n')::int); end if;
        end loop;
        for i in 1 .. 1000 loop
          exit when not exists (select 1 from casino_rounds where id = r.id and status = 'open' and bet > 0);
          perform casino_craps_roll('[]');
        end loop;
      elsif r.game = 'poker' then
        if coalesce(r.state->>'phase', 'deal') = 'deal' then perform casino_vpx_draw('{0,1,2,3,4}');
        elsif r.state->>'phase' = 'double' then perform casino_vpx_pick(casino_rand_int(4)); end if;
        if exists (select 1 from casino_rounds where id = r.id and status = 'open') then perform casino_vpx_collect(); end if;
      elsif r.game = 'rocket' then
        perform casino_rocket_sweep(p_uid);
      elsif r.game in ('hunt', 'caper') then   -- nobody can leave before the first move: the first one on the list, then out
        if (r.state->>'step')::int = 0 then
          b := casino_story_options(r.game, r.state)->0;
          perform casino_story_act(r.id, 0, b->>'id', case when b ? 'spots' then casino_rand_int((b->'spots'->>'n')::int) end);
        end if;
        select * into r from casino_rounds where id = r.id;
        if r.status = 'open' then perform casino_story_leave(r.id, (r.state->>'step')::int); end if;
      end if;
      n := n + 1;
    exception when others then raise warning 'casino_forgotten round %: %', id_, sqlerrm;
    end;
  end loop;
  for id_ in select id from casino_seats where user_id = p_uid and left_at is null and riding > 0 and last_seen < cut order by id loop
    begin
      select x.* into t from casino_tables x join casino_seats y on y.table_id = x.id where y.id = id_ for update of x;   -- the table first, like a move
      select * into s from casino_seats where id = id_ and left_at is null and riding > 0 and last_seen < cut;
      continue when not found;
      if s.game = 'holdem' then
        perform casino_holdem_stand();     -- all in: he leaves when the hand is over
      elsif s.game = 'blackjack' then
        perform casino_bj_tick(t.id);
        for i in 1 .. 20 loop
          select * into t from casino_tables where id = t.id;
          select * into s from casino_seats where id = id_;
          if t.phase = 'insurance' and s.state->'ins' = 'null'::jsonb then perform casino_bj_act('no_insurance');
          elsif t.phase = 'playing' and (casino_bj_turn(t.id, t.hand_no)).id = id_ then perform casino_bj_act('stand');
          else exit; end if;
        end loop;
      elsif s.game = 'race' then
        t := casino_race_tick(t.id);       -- a race already run pays
        for i in 1 .. 10 loop
          exit when t.phase <> 'betting' or not exists (select 1 from casino_seats where id = id_ and riding > 0);
          perform casino_race_cancel(0);
        end loop;
      end if;
      -- he wasn't here: a hand still going (others at the table, or all in) is looked at again next minute
      update casino_seats set last_seen = cut - interval '1 second' where id = id_ and left_at is null;
      n := n + 1;
    exception when others then raise warning 'casino_forgotten seat %: %', id_, sqlerrm;
    end;
  end loop;
  perform set_config('request.jwt.claim.sub', '', true);
  return n;
end $$;

-- Who's stuck: almost always nobody. It reads the wallets at 0 and their open bets, and writes nothing.
create or replace function public.casino_forgotten()
returns int language plpgsql security definer set search_path = public as $$
declare u uuid; n int := 0; cut timestamptz := now() - interval '30 minutes'; was text := current_setting('lock_timeout');
begin
  perform set_config('lock_timeout', '500ms', true);   -- in somebody's way: this gives up, not the player, and looks again next minute
  for u in select w.user_id from casino_wallets w join casino_vip v on v.user_id = w.user_id
            where w.balance = 0 and (v.club_at is not null or v.evil_club_at is not null)
              and (exists (select 1 from casino_rounds r where r.user_id = w.user_id and r.status = 'open' and r.bet > 0 and r.updated_at < cut)
                or exists (select 1 from casino_seats s where s.user_id = w.user_id and s.left_at is null and s.riding > 0 and s.last_seen < cut))
              and not casino_in_custody(w.user_id) loop
    n := n + casino_forgotten_settle(u);
  end loop;
  perform set_config('lock_timeout', was, true);
  return n;
end $$;
revoke execute on function public.casino_forgotten_settle(uuid) from public, anon, authenticated;
revoke execute on function public.casino_forgotten() from public, anon, authenticated;

-- As 20261225210000, plus the forgotten chips.
create or replace procedure public.casino_minute_tick() language plpgsql as $$
declare step text; cmd text; errs text[] := '{}';
begin
  if not (select here from public.casino_home) then return; end if;
  foreach step in array array['casino-promo-wager-settle', 'casino-sports-settle', 'casino-title', 'casino-sports-feed', 'casino-forgotten', 'casino-balances'] loop
    continue when step = 'casino-balances' and extract(minute from now())::int % 5 <> 0;
    cmd := null;
    if step = 'casino-balances' then cmd := 'select public.casino_balances_tick()';
    elsif step = 'casino-forgotten' then cmd := 'select public.casino_forgotten()';
    else select j.command into cmd from cron.job j where j.jobname = step and not j.active; end if;
    continue when cmd is null;
    begin execute cmd; exception when others then errs := errs || (step || ': ' || sqlerrm); end;
    commit;
  end loop;
  if cardinality(errs) > 0 then raise exception 'casino-minute-tick: %', array_to_string(errs, ' | '); end if;
end $$;
revoke all on procedure public.casino_minute_tick() from public, anon, authenticated;
