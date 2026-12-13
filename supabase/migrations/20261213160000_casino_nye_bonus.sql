-- Picky's casino: the "Midnight in Aruba" New Year's Eve bonus.
-- Charlie 2026-12-13: Picky rings in 2027 on a beach in Aruba (UTC-4), where midnight is
-- 10:00 PM Central, and "the casino party mode should be playable around it, e.g. a NYE
-- countdown bonus/event at the casino, within the existing promo spending caps".
--
-- One claim per player per year, only between 22:00 and 22:30 America/Chicago on Dec 31
-- of casino_giveaway_cfg 'nye_year' (2026). Pays casino_giveaway_cfg 'nye_bonus' (2,027)
-- through casino_apply as ledger game 'promo' with note.kind = 'nye', so the house giveaway
-- budget (20261213071500: casino_giveaway_left + the casino_giveaway_guard BEFORE INSERT
-- trigger, day / week / player caps) covers it like every other free chip: it is never
-- exempt (no offer, not an apology). When the budget can't cover it the claim is refused
-- with the casino's usual "Picky's tapped out" line and nothing is used up.
-- casino_require_loser() gates it (casino_allowed(): league members + the commissioner).
-- No game's odds change. casino_feed() gains a 'kind' field ('nye' on these rows only) so
-- the floor feed can say what happened.
--
-- Additive only: create table if not exists, create or replace, insert ... on conflict.

insert into public.casino_giveaway_cfg (key, value, note) values
  ('nye_year',  2026, 'Midnight in Aruba bonus: the Dec 31 it runs on (10:00-10:30 PM Central)'),
  ('nye_bonus', 2027, 'Midnight in Aruba bonus: chips per player, once (counts against the giveaway budget)')
on conflict (key) do nothing;

create table if not exists public.casino_nye_claims (
  user_id    uuid not null references auth.users(id) on delete cascade,
  year       integer not null,                    -- the Dec 31 it was claimed on
  amount     bigint not null check (amount > 0),
  claimed_at timestamptz not null default now(),
  primary key (user_id, year)
);
alter table public.casino_nye_claims enable row level security;
revoke all on public.casino_nye_claims from anon, authenticated;

-- The window: 22:00 to 22:30 Chicago wall time on Dec 31 of nye_year (midnight in Aruba).
-- STABLE: reads the config.
create or replace function public.casino_nye_window()
returns table (yr integer, opens_at timestamptz, closes_at timestamptz)
language sql stable security definer set search_path = public as $$
  select y, make_timestamp(y, 12, 31, 22, 0, 0) at time zone 'America/Chicago',
            make_timestamp(y, 12, 31, 22, 30, 0) at time zone 'America/Chicago'
    from (select public.casino_giveaway_cfg('nye_year')::integer as y) c
$$;

create or replace function public.casino_nye_view(p_uid uuid, p_at timestamptz)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare w record; c public.casino_nye_claims;
begin
  select * into w from public.casino_nye_window();
  select * into c from public.casino_nye_claims where user_id = p_uid and year = w.yr;
  return jsonb_build_object(
    'year', w.yr,
    'opens_at', w.opens_at,
    'closes_at', w.closes_at,
    'now', p_at,
    'open', p_at >= w.opens_at and p_at < w.closes_at,
    'claimed', c.user_id is not null,
    'paid', c.amount,
    'amount', public.casino_giveaway_cfg('nye_bonus'));
end $$;

-- Public: the window and whether this member has claimed (the page shows the button).
create or replace function public.casino_nye()
returns jsonb language plpgsql security definer set search_path = public as $$
begin
  return public.casino_nye_view(public.casino_require_loser(), now());
end $$;

-- Internal: the claim at instant p_at (tests pass the time; the API passes now()).
create or replace function public.casino_nye_claim_core(p_uid uuid, p_at timestamptz)
returns jsonb language plpgsql security definer set search_path = public as $$
declare w record; amt bigint := public.casino_giveaway_cfg('nye_bonus'); b bigint; ins integer; budget bigint;
begin
  select * into w from public.casino_nye_window();
  if p_at < w.opens_at or p_at >= w.closes_at then
    select balance into b from public.casino_wallets where user_id = p_uid;
    return public.casino_nye_view(p_uid, p_at) || jsonb_build_object('ok', false, 'balance', b,
             'reason', case when p_at < w.opens_at then 'early' else 'late' end,
             'message', case when p_at < w.opens_at
               then 'The bubbly pops at midnight in Aruba: 10:00 PM Central on New Year''s Eve.'
               else 'Missed it. The bubbly went flat at 10:30. Happy New Year anyway.' end);
  end if;
  -- Ask the budget first: casino_giveaway_left takes the budget lock until commit (like the
  -- daily chest), so a second tap racing this one waits here and then sees the claim below.
  budget := public.casino_giveaway_left(p_uid);
  if exists (select 1 from public.casino_nye_claims where user_id = p_uid and year = w.yr) then
    select balance into b from public.casino_wallets where user_id = p_uid;
    return public.casino_nye_view(p_uid, p_at) || jsonb_build_object('ok', true, 'already', true, 'balance', b,
             'message', 'You already popped yours. One pop per loser.');
  end if;
  -- Over the budget: refused, nothing used up. The ledger guard is the hard backstop.
  if amt <= 0 or amt > budget then
    select balance into b from public.casino_wallets where user_id = p_uid;
    return public.casino_nye_view(p_uid, p_at) || jsonb_build_object('ok', false, 'reason', 'tapped_out', 'balance', b,
             'message', 'Picky''s tapped out on free chips today. They''re back tomorrow.');
  end if;
  insert into public.casino_nye_claims (user_id, year, amount) values (p_uid, w.yr, amt)
  on conflict (user_id, year) do nothing;
  get diagnostics ins = row_count;
  if ins = 0 then
    -- a second tap that raced the first: same answer, nothing paid
    select balance into b from public.casino_wallets where user_id = p_uid;
    return public.casino_nye_view(p_uid, p_at) || jsonb_build_object('ok', true, 'already', true, 'balance', b,
             'message', 'You already popped yours. One pop per loser.');
  end if;
  b := public.casino_apply(p_uid, 'promo', amt, jsonb_build_object('kind', 'nye', 'what', 'Midnight in Aruba', 'year', w.yr));
  return public.casino_nye_view(p_uid, p_at) || jsonb_build_object('ok', true, 'already', false, 'paid', amt, 'balance', b,
           'message', 'Happy New Year from Aruba! ' || to_char(amt, 'FM999,999') || ' Picky Bucks. Don''t spend it all in one hand.');
end $$;

create or replace function public.casino_nye_claim()
returns jsonb language plpgsql security definer set search_path = public as $$
begin
  return public.casino_nye_claim_core(public.casino_require_loser(), now());
end $$;

-- The floor feed, as 20261210170100, plus 'kind': 'nye' on a Midnight in Aruba row
-- (null on everything else, so no other promo's kind is shown to the floor).
create or replace function public.casino_feed()
returns jsonb
language plpgsql stable security definer set search_path = public
as $$
begin
  perform public.casino_require_loser();
  return coalesce((
    select jsonb_agg(jsonb_build_object('name', public.casino_name(l.user_id), 'game', l.game,
                                        'delta', l.delta, 'at', l.created_at,
                                        'kind', case when l.game = 'promo' and l.note->>'kind' = 'nye' then 'nye' end)
                     order by l.id desc)
      from (select * from public.casino_ledger c
             where c.game in ('welcome', 'broke')
                -- a big payout (stake included) that actually won something. Hold'em
                -- credits are cash-outs of a stack, not wins, so they stay off the
                -- feed; refunds (a changed race bet) and pushes are not wins either.
                or (c.delta >= 1000 and c.game <> 'holdem'
                    and not coalesce(c.note->>'refund' = 'true', false)
                    and public.casino_feed_net(c) > 0)
             order by c.id desc limit 15) l), '[]'::jsonb);
end $$;

-- Supabase hands EXECUTE on every new function to the API roles. Internals: take it back.
revoke execute on function public.casino_nye_window() from public, anon, authenticated;
revoke execute on function public.casino_nye_view(uuid, timestamptz) from public, anon, authenticated;
revoke execute on function public.casino_nye_claim_core(uuid, timestamptz) from public, anon, authenticated;
revoke execute on function public.casino_nye() from public, anon;
revoke execute on function public.casino_nye_claim() from public, anon;
grant execute on function public.casino_nye() to authenticated;
grant execute on function public.casino_nye_claim() to authenticated;
