-- No max bet in Picky's Casino Las Vegas or Evil Picky's Casino (Charlie,
-- 2026-12-12: "The Vegas casinos shouldn't have limits."). Every game takes its
-- bet through casino_take_bet, so the 50,000 cap now skips 'vegas' and 'evil'
-- like the High Roller Room and the $10 Million Club; the 5,000 table minimum
-- stays. The main floor keeps its 50,000 cap. The diamond view's max_bet is null
-- (no max) in those rooms, so the page's bet boxes and Max button go to the
-- whole wallet. Additive and re-runnable: create or replace only.

create or replace function public.casino_take_bet(p_uid uuid, p_game text, p_bet bigint, p_note jsonb default null)
returns bigint
language plpgsql security definer set search_path = public
as $$
declare rm text := public.casino_my_room(p_uid); mn bigint; stake bigint;
begin
  if p_bet is null or p_bet < 1
     or (p_bet > public.casino_bet_cap() and rm not in ('high', 'tenm', 'vegas', 'evil')) then
    raise exception 'casino: bets are 1 to 50,000 Picky Bucks (no max in the High Roller Room or Vegas)' using errcode = 'P0001';
  end if;
  if rm = 'tenm' and p_bet < (public.casino_vip_cfg()->>'tenm_min')::bigint then
    raise exception 'casino: the $10 Million Club''s smallest bet is a diamond (100,000)' using errcode = 'P0001';
  end if;
  -- Vegas and Evil Picky's: 5,000 minimum per hand / spin / ticket. What counts is
  -- the stake that opens the round; a blackjack double, split, insurance or side
  -- bet rides on a hand that already met it. Craps and hold'em count what is
  -- already on the felt / at the table plus the new chips. Nobody gets stuck: the
  -- room needs 100,000, so 5,000 is always there.
  if rm in ('vegas', 'evil') then
    mn := (public.casino_vip_cfg()->>'vip_min')::bigint;
    stake := case
      when p_game = 'blackjack' then case when coalesce(p_note->>'kind', 'bet') = 'bet' then p_bet end
      when p_game = 'craps' then p_bet + coalesce((select r.bet from public.casino_rounds r
                                   where r.user_id = p_uid and r.game = 'craps' and r.status = 'open'), 0)
      when p_game = 'holdem' then p_bet + coalesce((select sum(s.riding) from public.casino_seats s
                                   where s.user_id = p_uid and s.game = 'holdem' and s.left_at is null), 0)
      else p_bet end;
    if stake is not null and stake < mn then
      raise exception 'casino: Table minimum in % is %', case rm when 'vegas' then 'Vegas' else 'Evil Picky''s Casino' end,
        to_char(mn, 'FM999,999,999') using errcode = 'P0001';
    end if;
  end if;
  return public.casino_apply(p_uid, p_game, -p_bet, p_note);
end $$;

create or replace function public.casino_diamond_view(p_uid uuid)
returns jsonb
language plpgsql stable security definer set search_path = public
as $$
declare w public.casino_wallets; t jsonb; rm text;
begin
  select * into w from public.casino_wallets where user_id = p_uid;
  if w.user_id is null then return null; end if;
  t := public.casino_tier(p_uid);
  rm := public.casino_my_room(p_uid);
  return jsonb_build_object(
    'unlocked', t is not null,
    'tier', t->>'key',
    'name', t->>'name',
    'pct', (t->>'pct')::int,
    'seen', case t->>'key' when 'black' then w.black_seen_at is not null else w.diamond_seen_at is not null end,
    'reloads', w.broke_grants,
    'granted', public.casino_diamond_granted(p_uid),
    'at', public.casino_diamond_at(),
    'black_at', public.casino_black_at(),
    'tiers', public.casino_tiers(),
    'room', rm,
    'room_pct', public.casino_room_pct(rm),
    'high_ok', public.casino_high_ok(p_uid),
    'max_bet', case when rm in ('high', 'tenm', 'vegas', 'evil') then null else public.casino_bet_cap() end,
    'min_bet', case when rm = 'tenm' then (public.casino_vip_cfg()->>'tenm_min')::bigint
                    when rm in ('vegas', 'evil') then (public.casino_vip_cfg()->>'vip_min')::bigint else 1 end,
    'vip', public.casino_vip_view(p_uid),
    'last_bonus', case when t is not null then (
      select jsonb_build_object('id', c.id, 'amount', (c.note->>'diamond_bonus')::bigint, 'game', c.game)
        from public.casino_ledger c
       where c.user_id = w.user_id and c.note ? 'diamond_bonus'
       order by c.id desc limit 1) end);
end $$;

revoke execute on function public.casino_take_bet(uuid, text, bigint, jsonb) from public, anon, authenticated;
revoke execute on function public.casino_diamond_view(uuid) from public, anon, authenticated;
