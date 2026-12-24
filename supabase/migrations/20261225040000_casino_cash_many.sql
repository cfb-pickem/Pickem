-- Several cash outs at once (Charlie, 2026-12-24: "Also let people cash out multiple bets at once"). docs/casino.md "Cash out".
--   * casino_cash_many() takes a list of tickets with the amount and a key of its own for each, and hands every one to the
--     function that cashes it out alone (casino_cash_out, or casino_mkt_sell for the big board). It decides nothing itself:
--     each keeps its own price, wait, slack and pauses, and one that is refused stops none of the others.
--   * All of them are asked in one go: there is no choosing the next after seeing how the last one went, and no cancelling.
--   * Off with the same switch as cashing out: tools/casino/sportsbook.sh cash-off.
-- Changed in what was there (no data is touched):
--   * casino_cash_out: takes its hold on the ticket without waiting. Settling locks ticket then wallet, this locks wallet then
--     ticket, so writing down an ask while that ticket was being paid was a deadlock (one of the two failed and tried again).
--   * casino_mkt_sell: one waiting cash-out per ticket, where it was one waiting anything per player. Bets on the board stay one
--     at a time, and none while a cash-out waits or the other way round.

-- Copied from 20261225000000; new: the two lines marked below.
create or replace function public.casino_cash_out(p_ticket bigint, p_amount bigint, p_key uuid)
returns jsonb language plpgsql security definer set search_path = public as $$
declare u uuid := public.casino_require_loser(); t timestamptz; a public.casino_cash_asks; k public.casino_sports_tickets; v record;
  slack_ numeric; future_ boolean;
begin
  if p_ticket is null or p_amount is null or p_amount < 1 or p_key is null then
    raise exception 'casino: that cash out is missing something' using errcode = 'P0001';
  end if;
  perform 1 from public.casino_wallets where user_id = u for update;     -- one at a time per player; everything below is read after it
  t := clock_timestamp();
  select * into a from public.casino_cash_asks where user_id = u and key = p_key;
  if a.id is not null then
    return jsonb_build_object('ok', true, 'ask', public.casino_cash_ask_view(a), 'balance', (select balance from public.casino_wallets where user_id = u));
  end if;
  select * into k from public.casino_sports_tickets where id = p_ticket and user_id = u;
  if k.id is null then raise exception 'casino: no such bet' using errcode = 'P0001'; end if;
  if k.status <> 'open' then return jsonb_build_object('ok', false, 'offer', null, 'why', 'settled'); end if;
  -- new: being settled at this very moment. Never wait for a ticket while holding the wallet.
  perform 1 from public.casino_sports_tickets where id = k.id and status = 'open' for key share skip locked;
  if not found then return jsonb_build_object('ok', false, 'offer', null, 'why', 'settled'); end if;
  update public.casino_cash_asks set decided_at = t, outcome = 'late' where ticket_id = k.id and decided_at is null and asked_at < t - interval '45 seconds';
  select * into a from public.casino_cash_asks where ticket_id = k.id and decided_at is null;
  if a.id is not null then return jsonb_build_object('ok', true, 'ask', public.casino_cash_ask_view(a)); end if;

  select * into v from public.casino_cash_value(k.id, t);
  if v.offer is null then return jsonb_build_object('ok', false, 'offer', null, 'why', v.why, 'game', v.game); end if;
  future_ := exists (select 1 from public.casino_future_bets where ticket_id = k.id);
  slack_ := case when future_ then 0 else (select slack from public.casino_cash_cfg where id) end;
  if p_amount > v.offer + slack_ * (v.worth - v.offer) then return jsonb_build_object('ok', false, 'offer', v.offer, 'why', 'moved'); end if;
  -- it went up since the page last looked: the player gets the better one
  insert into public.casino_cash_asks (user_id, key, ticket_id, amount, scores, asked_at)
  values (u, p_key, k.id, greatest(p_amount, v.offer), v.scores, t) returning * into a;
  if future_ then
    if not public.casino_cash_pay(u, k.id, a.amount) then return jsonb_build_object('ok', false, 'offer', null, 'why', 'settled'); end if;
    update public.casino_cash_asks set decided_at = clock_timestamp(), outcome = 'paid', worth = v.worth where id = a.id returning * into a;
  end if;
  return jsonb_build_object('ok', true, 'ask', public.casino_cash_ask_view(a), 'balance', (select balance from public.casino_wallets where user_id = u));
end $$;

-- ---------------------------------------------------------------- the big board: one waiting cash-out per ticket

create unique index if not exists casino_mkt_asks_one_buy on public.casino_mkt_asks (user_id) where decided_at is null and kind = 'buy';
create unique index if not exists casino_mkt_asks_one_sell on public.casino_mkt_asks (ticket_id) where decided_at is null and kind = 'sell';
drop index if exists public.casino_mkt_asks_one;      -- the two above take its place

-- Copied from 20261224200000; new: what counts as already waiting.
create or replace function public.casino_mkt_sell(p_ticket bigint, p_value bigint, p_key uuid)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  u uuid := public.casino_require_loser(); c public.casino_mkt_cfg; t timestamptz; k public.casino_mkt_tickets; v bigint; why_ text;
  m public.casino_mkt_markets; p public.casino_mkt_prices; a public.casino_mkt_asks;
begin
  if p_key is null or p_ticket is null or p_value is null or p_value < 1 then raise exception 'casino: that cash-out is missing something' using errcode = 'P0001'; end if;
  perform 1 from public.casino_wallets where user_id = u for update;
  t := clock_timestamp();
  perform public.casino_mkt_late(u);
  select * into a from public.casino_mkt_asks where user_id = u and key = p_key;
  if a.id is not null then return jsonb_build_object('ok', true, 'ask', public.casino_mkt_ask_view(a)); end if;
  -- this ticket is waiting already (the other phone was first): that one's answer counts
  select * into a from public.casino_mkt_asks where user_id = u and kind = 'sell' and ticket_id = p_ticket and decided_at is null;
  if a.id is not null then return jsonb_build_object('ok', true, 'ask', public.casino_mkt_ask_view(a)); end if;
  if exists (select 1 from public.casino_mkt_asks where user_id = u and decided_at is null and kind = 'buy') then
    raise exception 'casino: One at a time. The last one is still going in.' using errcode = 'P0001';
  end if;
  select * into k from public.casino_mkt_tickets where id = p_ticket and user_id = u and status = 'open';
  if k.id is null then raise exception 'casino: that ticket isn''t open' using errcode = 'P0001'; end if;
  select * into c from public.casino_mkt_cfg where id;
  select * into m from public.casino_mkt_markets where id = k.market_id;
  select * into p from public.casino_mkt_prices where market_id = k.market_id;
  why_ := public.casino_mkt_shut(m, p, t, c.quote_fresh, true);
  v := public.casino_mkt_cash(k, p);
  if why_ is not null or v is null then return jsonb_build_object('ok', false, 'reason', 'changed', 'shut', coalesce(why_, 'price')); end if;
  if abs(v - p_value) > c.slack * k.pays then return jsonb_build_object('ok', false, 'reason', 'changed', 'value', v); end if;
  insert into public.casino_mkt_asks (user_id, key, kind, market_id, side, value, ticket_no, ticket_id, asked_at) values (u, p_key, 'sell', k.market_id, k.side, p_value, k.id, k.id, t) returning * into a;
  return jsonb_build_object('ok', true, 'ask', public.casino_mkt_ask_view(a));
end $$;

-- ---------------------------------------------------------------- several at once

-- p: [{ticket, amount, key, board}], board: a ticket from the big board. The answer has one row for each, in order:
--   {key, ok: true, ask}       asked (or, for a key already used, what became of it), the same ask as alone
--   {key, ok: false, ...}      what the one it was handed to said, or {error} when it refused in words; that bet stays on
-- Everything is written in one transaction: when no answer comes back, sending the same list again can't pay anything twice.
create or replace function public.casino_cash_many(p jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
declare u uuid := public.casino_require_loser(); e jsonb; r jsonb; rows_ jsonb := '[]'; on_ boolean;
begin
  if jsonb_typeof(p) is distinct from 'array' then raise exception 'casino: that cash out is missing something' using errcode = 'P0001'; end if;
  if jsonb_array_length(p) not between 1 and 60 then raise exception 'casino: pick 1 to 60 bets' using errcode = 'P0001'; end if;
  perform 1 from public.casino_wallets where user_id = u for update;     -- one at a time per player: two phones, one after the other
  on_ := (select c.enabled and s.enabled from public.casino_cash_cfg c, public.casino_sports_cfg s where c.id and s.id);
  for e in select * from jsonb_array_elements(p) loop
    begin
      if not on_ and not exists (select 1 from public.casino_cash_asks where user_id = u and key = (e->>'key')::uuid)
                 and not exists (select 1 from public.casino_mkt_asks where user_id = u and key = (e->>'key')::uuid) then r := jsonb_build_object('ok', false, 'why', 'off');
      elsif (e->>'board')::boolean then r := public.casino_mkt_sell((e->>'ticket')::bigint, (e->>'amount')::bigint, (e->>'key')::uuid);
      else r := public.casino_cash_out((e->>'ticket')::bigint, (e->>'amount')::bigint, (e->>'key')::uuid);
      end if;
    exception
      when deadlock_detected or lock_not_available or serialization_failure then raise;      -- all of it, again
      when others then r := jsonb_build_object('ok', false, 'error', left(regexp_replace(sqlerrm, '^casino: ', ''), 200));   -- this one's own work rolled back
    end;
    rows_ := rows_ || jsonb_build_array((r - 'balance') || jsonb_build_object('key', e->>'key'));
  end loop;
  return jsonb_build_object('rows', rows_, 'balance', (select balance from public.casino_wallets where user_id = u));
end $$;

-- What became of these keys. p_look: my tickets on the big board that I may cash out next, so the program reads their prices every
-- few seconds, as it does for the one ticket whose cash-out was tapped.
create or replace function public.casino_cash_many_state(p_keys uuid[], p_look bigint[] default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare u uuid := public.casino_require_loser(); m text;
begin
  for m in select distinct k.market_id from public.casino_mkt_tickets k where k.user_id = u and k.status = 'open' and k.id = any(p_look) loop
    perform public.casino_mkt_look('m:' || m);
  end loop;
  return jsonb_build_object('balance', (select balance from public.casino_wallets where user_id = u),
    'asks', coalesce((select jsonb_agg(z.v) from (
        select public.casino_cash_ask_view(a) as v from public.casino_cash_asks a where a.user_id = u and a.key = any(p_keys)
        union all select public.casino_mkt_ask_view(q) from public.casino_mkt_asks q where q.user_id = u and q.key = any(p_keys) and q.kind = 'sell') z), '[]'::jsonb));
end $$;

revoke execute on function public.casino_cash_out(bigint, bigint, uuid) from public, anon;
revoke execute on function public.casino_mkt_sell(bigint, bigint, uuid) from public, anon;
revoke execute on function public.casino_cash_many(jsonb) from public, anon;
revoke execute on function public.casino_cash_many_state(uuid[], bigint[]) from public, anon;
grant execute on function public.casino_cash_out(bigint, bigint, uuid) to authenticated;
grant execute on function public.casino_mkt_sell(bigint, bigint, uuid) to authenticated;
grant execute on function public.casino_cash_many(jsonb) to authenticated;
grant execute on function public.casino_cash_many_state(uuid[], bigint[]) to authenticated;
