-- Racing prices in line with the rest of the casino (Charlie, 2026-12-24).
--
-- The draw was checked first and is fair: 540,000 races through casino_race_draw, every post and
-- every price wins as often as its odds say. The PRICES were the problem:
--   * the races kept 10 to 15% of every bet, the other games keep about 1 to 6%;
--   * the 5,000x cap left some long-shot trifectas paying back under 40% of what they should.
-- Now every ticket is priced at 94% of its true chance (win: 93 to 95%, it keeps the round
-- fractional odds), and a card is never dealt if one of its trifectas would hit the cap.
-- The odds menu is a real tote's: 6-5, 7-5, 8-5, 9-5, 7-2, 9-2, 6-1, 12-1 and 30-1 are new.
--
-- Open bets: a card carries its prices (state.odds) from the moment it is dealt and resolve pays
-- those, so a card already on the board settles as shown. New prices start with the next card.
--
-- Mirrors js/casino/racingLogic.js (ODDS_MENU, OVERROUND_*, TAKE, validCard).
-- Additive and re-runnable: create or replace only.

create or replace function public.casino_race_price(p float8)
returns int
language sql immutable security definer set search_path = public
as $$ select least(500000, greatest(105, floor(94.0::float8 / p)::int)) $$;

create or replace function public.casino_race_new_card()
returns jsonb
language plpgsql volatile security definer set search_path = public
as $$
declare
  -- ODDS_MENU. idx 1..6 can be the favorite, idx 14..19 (8-1 and longer) are long shots.
  m_num int[] := array[1, 6, 7, 8, 9, 2, 5, 3, 7, 4, 9, 5, 6, 8, 10, 12, 15, 20, 30];
  m_den int[] := array[1, 5, 5, 5, 5, 1, 2, 1, 2, 1, 2, 1, 1, 1, 1, 1, 1, 1, 1];
  -- NAMES (racingLogic.js has the same list; racing.test.mjs compares them)
  names text[] := array[
    'Hook ''Em Hustle', 'Roll Tide Rocket', 'Pick Six Pete', 'Hail Mary Hooves',
    'Fourth and Long Shot', 'Flea Flicker', 'Targeting Review', 'Transfer Portal',
    'Red Zone Runner', 'Coffin Corner', 'Bowl Eligible', 'Muffed Punt',
    'Pylon Cam', 'Garbage Time Glory', 'Two Minute Drill', 'Sack Lunch',
    'Onside Surprise', 'Rivalry Week', 'Fake Punt Frank', 'Bye Week Blues'];
  -- SILKS
  silks text[] := array[
    '#e53935', '#1e88e5', '#fdd835', '#43a047', '#8e24aa',
    '#ff7a00', '#ffffff', '#ec407a', '#00bcd4', '#6d4c41'];
  idx int[]; fav int; s numeric; p numeric[]; tries int := 0;
  pick_names text[]; pick_silks text[]; horses jsonb := '[]'::jsonb; k int;
begin
  loop
    tries := tries + 1;
    fav := 1 + floor(random() * 6)::int;
    idx := array[fav];
    for k in 1..5 loop
      idx := idx || (fav + 1 + floor(random() * (19 - fav))::int);
    end loop;
    s := 0;
    for k in 1..6 loop s := s + m_den[idx[k]]::numeric / (m_num[idx[k]] + m_den[idx[k]]); end loop;
    if s >= 1 / 0.95 and s <= 1 / 0.93
       and (select count(*) from unnest(idx[2:6]) i where i < 14) >= 2
       and (select count(*) from unnest(idx[2:6]) i where i >= 14) >= 1 then
      -- the three longest prices, longest first: the hardest trifecta on the card
      select array_agg(w / s order by w) into p
        from (select m_den[i]::numeric / (m_num[i] + m_den[i]) w from unnest(idx) i order by w limit 3) q;
      exit when p[1] * p[2] / (1 - p[1]) * p[3] / (1 - p[1] - p[2]) > 0.94 / 5000;
    end if;
    if tries >= 5000 then
      idx := array[6, 8, 12, 13, 14, 17];  -- 2-1, 3-1, 5-1, 6-1, 8-1, 15-1: overround ~1.066
      exit;
    end if;
  end loop;
  select array_agg(i order by random()) into idx from unnest(idx) i;
  select array_agg(x) into pick_names from (select x from unnest(names) x order by random() limit 6) q;
  select array_agg(x) into pick_silks from (select x from unnest(silks) x order by random() limit 6) q;
  for k in 1..6 loop
    horses := horses || jsonb_build_array(jsonb_build_object(
      'n', k, 'name', pick_names[k], 'num', m_num[idx[k]], 'den', m_den[idx[k]], 'color', pick_silks[k]));
  end loop;
  return horses;
end $$;

revoke execute on function public.casino_race_price(float8) from public, anon, authenticated;
revoke execute on function public.casino_race_new_card() from public, anon, authenticated;
