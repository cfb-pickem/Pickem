-- Picky's Losers Casino: slots.
--
-- Three reels, one center payline. Each reel is a fixed 23-stop strip; a spin
-- picks one stop per reel uniformly at random, HERE, and the page only animates
-- what this function already decided. The strips and the paytable are mirrored
-- in js/casino/slotsLogic.js (tools/casino/slots.test.mjs parses the strips out
-- of this file and fails if the two ever differ).
--
-- Exact return over all 23^3 = 12,167 stop combinations: the multipliers sum to
-- 11,645, so RTP = 11645 / 12167 = 95.71%, and 3,407 combos pay (28.0%).
--
-- A spin is atomic, so there is no casino_rounds row: casino_slots_resolve
-- debits the bet and credits the win in one transaction. The stops go in the
-- ledger note of both rows.
--
-- Additive only: functions. Safe to re-run.

-- One reel's strip, reels 0..2. Symbol ids match slotsLogic.js SYMBOLS.
create or replace function public.casino_slots_strip(p_reel int)
returns text[]
language sql immutable security definer set search_path = public
as $$
  select case p_reel
    -- STRIP 0
    when 0 then array['hotdog','helmet','goalpost','trophy','football','hotdog','finger','trophy','football','finger','helmet','picky','goalpost','finger','goalpost','helmet','finger','goalpost','football','finger','goalpost','football','finger']
    -- STRIP 1
    when 1 then array['goalpost','hotdog','finger','picky','finger','football','goalpost','helmet','trophy','helmet','hotdog','football','finger','football','goalpost','football','helmet','finger','goalpost','finger','goalpost','trophy','finger']
    -- STRIP 2
    when 2 then array['trophy','football','finger','trophy','hotdog','helmet','finger','football','helmet','goalpost','helmet','finger','hotdog','picky','goalpost','finger','goalpost','football','goalpost','finger','goalpost','football','finger']
  end::text[];
$$;

-- What a payline pays: null, or {"name", "multiplier"} (total returned per unit
-- bet). One row per spin: three of a kind, else two Pickys, else two Hot Dogs,
-- else one Hot Dog.
create or replace function public.casino_slots_pay(p_line text[])
returns jsonb
language plpgsql immutable security definer set search_path = public
as $$
declare
  a text := p_line[1]; b text := p_line[2]; c text := p_line[3];
  picky int; hotdog int;
begin
  if a = b and b = c then
    return case a
      when 'picky'    then jsonb_build_object('name', 'Picky Jackpot',      'multiplier', 250)
      when 'trophy'   then jsonb_build_object('name', 'Three Trophies',     'multiplier', 50)
      when 'helmet'   then jsonb_build_object('name', 'Three Helmets',      'multiplier', 25)
      when 'football' then jsonb_build_object('name', 'Three Footballs',    'multiplier', 15)
      when 'hotdog'   then jsonb_build_object('name', 'Three Hot Dogs',     'multiplier', 10)
      when 'goalpost' then jsonb_build_object('name', 'Three Goalposts',    'multiplier', 8)
      when 'finger'   then jsonb_build_object('name', 'Three Foam Fingers', 'multiplier', 5)
    end;
  end if;
  picky  := (a = 'picky')::int  + (b = 'picky')::int  + (c = 'picky')::int;
  hotdog := (a = 'hotdog')::int + (b = 'hotdog')::int + (c = 'hotdog')::int;
  if picky = 2  then return jsonb_build_object('name', 'Two Pickys',   'multiplier', 10); end if;
  if hotdog = 2 then return jsonb_build_object('name', 'Two Hot Dogs', 'multiplier', 5); end if;
  if hotdog = 1 then return jsonb_build_object('name', 'Hot Dog',      'multiplier', 2); end if;
  return null;
end $$;

-- Settle one spin with the given stops (0-based, one per reel). Internal: the
-- public wrapper draws the stops; SQL tests call this directly as postgres.
create or replace function public.casino_slots_resolve(p_uid uuid, p_bet bigint, p_stops int[])
returns jsonb
language plpgsql security definer set search_path = public
as $$
declare
  strip text[]; n int; r int; s int;
  grid jsonb := '[]'::jsonb; line text[] := '{}';
  win jsonb; pay bigint := 0; bal bigint;
begin
  if p_stops is null or array_length(p_stops, 1) is distinct from 3 then
    raise exception 'casino: bad stops' using errcode = 'P0001';
  end if;
  for r in 0..2 loop
    strip := public.casino_slots_strip(r);
    n := array_length(strip, 1);
    s := p_stops[r + 1];
    if s is null or s < 0 or s >= n then
      raise exception 'casino: bad stops' using errcode = 'P0001';
    end if;
    -- arrays are 1-based: strip[s + 1] is the payline, wrapping above/below.
    grid := grid || jsonb_build_array(jsonb_build_array(
      strip[((s - 1 + n) % n) + 1], strip[s + 1], strip[((s + 1) % n) + 1]));
    line := line || strip[s + 1];
  end loop;

  bal := public.casino_take_bet(p_uid, 'slots', p_bet,
           jsonb_build_object('stops', to_jsonb(p_stops), 'bet', p_bet));
  win := public.casino_slots_pay(line);
  if win is not null then
    pay := floor(p_bet * (win->>'multiplier')::numeric)::bigint;
  end if;
  if pay > 0 then
    bal := public.casino_apply(p_uid, 'slots', pay,
             jsonb_build_object('stops', to_jsonb(p_stops), 'bet', p_bet,
                                'win', win->>'name', 'multiplier', (win->>'multiplier')::numeric));
  end if;

  return jsonb_build_object(
    'stops', to_jsonb(p_stops), 'grid', grid, 'line', to_jsonb(line),
    'win', win, 'payout', pay, 'balance', bal);
end $$;

-- The button. Gate, draw three stops uniformly, settle.
create or replace function public.casino_slots_spin(p_bet bigint)
returns jsonb
language plpgsql security definer set search_path = public
as $$
declare u uuid; stops int[] := '{}'; r int;
begin
  u := public.casino_require_loser();
  for r in 0..2 loop
    stops := stops || floor(random() * array_length(public.casino_slots_strip(r), 1))::int;
  end loop;
  return public.casino_slots_resolve(u, p_bet, stops);
end $$;

revoke execute on function public.casino_slots_strip(int) from public, anon, authenticated;
revoke execute on function public.casino_slots_pay(text[]) from public, anon, authenticated;
revoke execute on function public.casino_slots_resolve(uuid, bigint, int[]) from public, anon, authenticated;
revoke execute on function public.casino_slots_spin(bigint) from public, anon;
grant execute on function public.casino_slots_spin(bigint) to authenticated;
