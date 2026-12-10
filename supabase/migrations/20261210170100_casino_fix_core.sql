-- Picky's Losers Casino: core fixes from the money + security bug hunt (2026-12-10).
--
-- 1. The feed called refunds and pushes "big wins". casino_feed() listed every
--    ledger credit of 1,000+, so changing your horse (the old ticket comes back
--    as a refund credit) or pushing a 1,000 blackjack hand (stake returned) showed
--    as "<team> cashed 1,000 at Racing". Now a game credit only makes the feed
--    when it pays back more than was staked on that spin / hand / race.
-- 2. The broke phrase was refused for an extra space between words or a period
--    at the end (an iPhone adds "." on a double space). Runs of whitespace now
--    count as one space and trailing . or ! are ignored. Everything else about
--    the refill is unchanged (only at exactly 0, nothing riding).
-- 3. casino_leave(p_game) took any game name, so a player could call
--    casino_leave('holdem_bot2') and stand Picky's hold'em bots up in the middle
--    of a hand (their seats belong to the player who opened the solo table). The
--    bots vanished from the view but kept betting as ghosts. Leaving now only
--    works for the real table games, like casino_sit.
--
-- Additive only: create or replace + grants. No DROP / DELETE / TRUNCATE. Re-runnable.

-- What a ledger credit won on top of its stake (internal). Stakes are found the
-- way each game writes its notes:
--   slots      note.bet
--   poker      the video poker round's bet (note.round_id)
--   blackjack  -sum of this user's earlier blackjack rows for the same table + hand
--   race       -sum of this user's earlier race rows for the same table + race
--              (stakes are negative, refunds positive, so this is the net stake)
create or replace function public.casino_feed_net(p_row public.casino_ledger)
returns bigint
language sql stable security definer set search_path = public
as $$
  select p_row.delta - coalesce(case p_row.game
    when 'slots' then (p_row.note->>'bet')::bigint
    when 'poker' then (select r.bet from public.casino_rounds r
                        where p_row.note ? 'round_id' and r.id = (p_row.note->>'round_id')::bigint)
    when 'blackjack' then (select -sum(x.delta) from public.casino_ledger x
                            where x.user_id = p_row.user_id and x.game = 'blackjack' and x.id < p_row.id
                              and x.note->>'table' = p_row.note->>'table' and x.note->>'hand' = p_row.note->>'hand')
    when 'race' then (select -sum(x.delta) from public.casino_ledger x
                       where x.user_id = p_row.user_id and x.game = 'race' and x.id < p_row.id
                         and x.note->>'table_id' = p_row.note->>'table_id' and x.note->>'race_no' = p_row.note->>'race_no')
  end, 0)
$$;

create or replace function public.casino_feed()
returns jsonb
language plpgsql stable security definer set search_path = public
as $$
begin
  perform public.casino_require_loser();
  return coalesce((
    select jsonb_agg(jsonb_build_object('name', public.casino_name(l.user_id), 'game', l.game,
                                        'delta', l.delta, 'at', l.created_at) order by l.id desc)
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

-- Broke: type the phrase, get 1,000. Only at exactly zero, and not while a bet
-- is still riding on an open hand.
create or replace function public.casino_broke(p_phrase text)
returns jsonb
language plpgsql security definer set search_path = public
as $$
declare u uuid; b bigint; said text;
begin
  u := public.casino_require_loser();
  select balance into b from public.casino_wallets where user_id = u for update;
  said := lower(regexp_replace(replace(coalesce(p_phrase, ''), E' ', ' '), '\s+', ' ', 'g'));
  said := regexp_replace(btrim(said), '[.!]+$', '');
  if btrim(said) <> 'chuck p is the smartest cfb genius i have ever met' then
    return jsonb_build_object('ok', false, 'reason', 'phrase', 'balance', b);
  end if;
  if b <> 0 then
    return jsonb_build_object('ok', false, 'reason', 'not_broke', 'balance', b);
  end if;
  if public.casino_riding(u) > 0 then
    return jsonb_build_object('ok', false, 'reason', 'open_hand', 'balance', b);
  end if;
  b := public.casino_apply(u, 'broke', 1000, null);
  update public.casino_wallets set broke_grants = broke_grants + 1 where user_id = u;
  return jsonb_build_object('ok', true, 'balance', b);
end $$;

-- Stand up. Refused while money is still on the felt; each game settles or
-- cashes out its own seat first. Only the table games a player sits at.
create or replace function public.casino_leave(p_game text)
returns jsonb
language plpgsql security definer set search_path = public
as $$
declare u uuid; me public.casino_seats;
begin
  u := public.casino_require_loser();
  if p_game is null or p_game not in ('blackjack', 'holdem', 'race') then
    raise exception 'casino: no such table game' using errcode = 'P0001';
  end if;
  select * into me from public.casino_seats where user_id = u and game = p_game and left_at is null for update;
  if me.id is null then return jsonb_build_object('ok', true); end if;
  if me.riding > 0 then
    raise exception 'casino: finish your hand first' using errcode = 'P0001';
  end if;
  update public.casino_seats set left_at = now() where id = me.id;
  return jsonb_build_object('ok', true);
end $$;

revoke execute on function public.casino_feed_net(public.casino_ledger) from public, anon, authenticated;
revoke execute on function public.casino_feed() from public, anon;
grant execute on function public.casino_feed() to authenticated;
revoke execute on function public.casino_leave(text) from public, anon;
grant execute on function public.casino_leave(text) to authenticated;
revoke execute on function public.casino_broke(text) from public, anon;
grant execute on function public.casino_broke(text) to authenticated;
