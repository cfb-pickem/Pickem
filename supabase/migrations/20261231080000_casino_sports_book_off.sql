-- A whole day of lines taken down is not a broken page (Charlie, 2026-12-27: the watchdog's "every line vanished at once", "Fix it").
-- At noon, with the Sunday games starting, the sportsbook behind ESPN's page marked every NFL game of the next week OFF. The guard for a changed
-- page took that for one: it put the pulled lines back on the board until they were 45 minutes old, called the day unreadable, and
-- Charlie got a text. Now a market whose price says OFF is hidden at once and never put back, and the read counts as good. Lines that
-- go without an OFF are still a changed page. No lines close to the start is still a problem (casino_sports_health()).
-- casino_sports_apply_board is 20261225110000's with those three lines added. Nothing is dropped or deleted.

create or replace function public.casino_sports_apply_board(p_league text, p_day date, p_body jsonb, p_now timestamptz default now())
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  c public.casino_sports_cfg; ev jsonb; comp jsonb; h jsonb; a jsonb; o jsonb; g public.casino_sports_games;
  n int := 0; bad int := 0; lined int := 0; lost jsonb := '[]'; newer boolean; gid bigint; st text; nm text; sc_h int; sc_a int; t timestamptz; swap boolean;
  sp numeric; sp2 numeric; sp_h int; sp_a int; tot numeric; tot2 numeric; px_o int; px_u int; ml_h int; ml_a int; x int;
begin
  select * into c from public.casino_sports_cfg where id;
  for ev in select * from jsonb_array_elements(p_body->'events') loop
    begin
      gid := (ev->>'id')::bigint; t := (ev->>'date')::timestamptz; comp := ev #> '{competitions,0}';
      h := null; a := null;
      select s into h from jsonb_array_elements(comp->'competitors') s where s->>'homeAway' = 'home' limit 1;
      select s into a from jsonb_array_elements(comp->'competitors') s where s->>'homeAway' = 'away' limit 1;
      if gid is null or t is null or h #>> '{team,id}' is null or a #>> '{team,id}' is null then bad := bad + 1; continue; end if;

      nm := upper(coalesce(ev #>> '{status,type,name}', ''));
      sc_h := case when h->>'score' ~ '^\d{1,3}$' then (h->>'score')::int end;
      sc_a := case when a->>'score' ~ '^\d{1,3}$' then (a->>'score')::int end;
      st := case
        when nm in ('STATUS_POSTPONED', 'STATUS_CANCELED', 'STATUS_CANCELLED') then 'off'
        when nm like 'STATUS_FINAL%' and coalesce((ev #>> '{status,type,completed}')::boolean, false)
             and sc_h is not null and sc_a is not null then 'final'
        when ev #>> '{status,type,state}' = 'pre' then 'pre'
        else 'in' end;                                   -- started, or something we won't take bets on or pay

      -- Lines, only before the game. Both sides of a market have to agree with each other or it isn't offered.
      sp := null; sp_h := null; sp_a := null; tot := null; px_o := null; px_u := null; ml_h := null; ml_a := null;
      o := comp #> '{odds,0}';
      if st = 'pre' and jsonb_typeof(o) = 'object' then
        if o #>> '{pointSpread,home,close,line}' is not null or o #>> '{pointSpread,away,close,line}' is not null then
          sp  := public.casino_sports_num(o #>> '{pointSpread,home,close,line}');
          sp2 := public.casino_sports_num(o #>> '{pointSpread,away,close,line}');
          if sp is distinct from -sp2 then sp := null; end if;
        else
          sp := public.casino_sports_num(o->>'spread');  -- the home side's number, no prices with it
        end if;
        sp_h := public.casino_sports_price(o #>> '{pointSpread,home,close,odds}', -110);
        sp_a := public.casino_sports_price(o #>> '{pointSpread,away,close,odds}', -110);
        if o #>> '{total,over,close,line}' is not null or o #>> '{total,under,close,line}' is not null then
          tot  := public.casino_sports_num(o #>> '{total,over,close,line}');
          tot2 := public.casino_sports_num(o #>> '{total,under,close,line}');
          if tot is distinct from tot2 then tot := null; end if;
        else
          tot := public.casino_sports_num(o->>'overUnder');
        end if;
        px_o := public.casino_sports_price(o #>> '{total,over,close,odds}', -110);
        px_u := public.casino_sports_price(o #>> '{total,under,close,odds}', -110);
        ml_h := public.casino_sports_price(o #>> '{moneyline,home,close,odds}', null);
        ml_a := public.casino_sports_price(o #>> '{moneyline,away,close,odds}', null);
      end if;
      if sp is null or sp * 2 <> trunc(sp * 2) or sp_h is null or sp_a is null then sp := null; sp_h := null; sp_a := null; end if;
      if tot is null or tot <= 0 or tot * 2 <> trunc(tot * 2) or px_o is null or px_u is null then tot := null; px_o := null; px_u := null; end if;
      if ml_h is null or ml_a is null then ml_h := null; ml_a := null; end if;
      -- Two prices that would let someone bet both sides and always win are a typo, not an offer.
      if public.casino_sports_chance(sp_h) + public.casino_sports_chance(sp_a) < 1 then sp := null; sp_h := null; sp_a := null; end if;
      if public.casino_sports_chance(px_o) + public.casino_sports_chance(px_u) < 1 then tot := null; px_o := null; px_u := null; end if;
      if public.casino_sports_chance(ml_h) + public.casino_sports_chance(ml_a) < 1 then ml_h := null; ml_a := null; end if;

      select * into g from public.casino_sports_games where id = gid for no key update;   -- a bet's foreign key check never waits on this

      -- ESPN sometimes swaps home and away at a neutral site. Our first read decides who is "home" for good.
      swap := g.id is not null and g.home_id = a #>> '{team,id}' and g.away_id = h #>> '{team,id}';
      if swap then
        ev := jsonb_build_object('h', a, 'a', h); h := ev->'h'; a := ev->'a';
        x := sc_h; sc_h := sc_a; sc_a := x;
        sp := -sp; x := sp_h; sp_h := sp_a; sp_a := x;
        x := ml_h; ml_h := ml_a; ml_a := x;
      end if;

      -- a price that says OFF was taken down by the book, the page is fine: forget that market's last line, it must not come back below
      if 'OFF' in (upper(trim(o #>> '{pointSpread,home,close,odds}')), upper(trim(o #>> '{pointSpread,away,close,odds}'))) then g.spread_home := null; g.spread_home_px := null; g.spread_away_px := null; end if;
      if 'OFF' in (upper(trim(o #>> '{total,over,close,odds}')), upper(trim(o #>> '{total,under,close,odds}'))) then g.total := null; g.over_px := null; g.under_px := null; end if;
      if 'OFF' in (upper(trim(o #>> '{moneyline,home,close,odds}')), upper(trim(o #>> '{moneyline,away,close,odds}'))) then g.ml_home := null; g.ml_away := null; end if;
      if st = 'pre' and (sp is not null or tot is not null or ml_h is not null) then lined := lined + 1;
      elsif st = 'pre' and g.lines_at is not null and (g.spread_home is not null or g.total is not null or g.ml_home is not null) then
        lost := lost || to_jsonb(g);
      end if;
      -- the program on the Mac reads the score every few seconds and stamps live_at at least every 20: while it does, the score and
      -- the clock are its business. This page can be up to 10 seconds old and would put the score back for a moment.
      newer := g.status = 'in' and st = 'in' and g.live_at > p_now - interval '35 seconds';

      if g.id is null then
        insert into public.casino_sports_games (id, league, day, start_at, home_id, away_id, home, away, read_at)
        values (gid, p_league, p_day, t, h #>> '{team,id}', a #>> '{team,id}', '', '', p_now) returning * into g;
      elsif g.result_ok_at is not null then
        if g.status = 'final' then
          -- Paid on this one already. A different final is flagged for a person; nothing is taken back.
          if st = 'off' or (st = 'final' and (sc_h, sc_a) is distinct from (g.home_score, g.away_score)) then
            update public.casino_sports_games
               set corrected = jsonb_build_object('status', st, 'home', sc_h, 'away', sc_a),
                   corrected_at = coalesce(corrected_at, p_now), read_at = p_now where id = gid;
          elsif st = 'final' then
            update public.casino_sports_games set corrected = null, corrected_at = null, read_at = p_now where id = gid;
          end if;
          n := n + 1; continue;
        elsif st = 'off' then
          update public.casino_sports_games set read_at = p_now where id = gid;
          n := n + 1; continue;
        end if;                                          -- called off, now rescheduled: an ordinary game again
      end if;

      update public.casino_sports_games set
        league = p_league, day = p_day, start_at = t,
        start_ok = coalesce((comp->>'timeValid')::boolean, true) and coalesce((ev->>'timeValid')::boolean, true),
        status = st, detail = case when newer then g.detail else left(comp #>> '{status,type,shortDetail}', 60) end,
        title = left(nullif(comp #>> '{notes,0,headline}', ''), 90),
        home_id = h #>> '{team,id}', away_id = a #>> '{team,id}',
        home = left(coalesce(h #>> '{team,shortDisplayName}', h #>> '{team,displayName}', 'Home'), 40),
        away = left(coalesce(a #>> '{team,shortDisplayName}', a #>> '{team,displayName}', 'Away'), 40),
        home_abbr = left(h #>> '{team,abbreviation}', 6), away_abbr = left(a #>> '{team,abbreviation}', 6),
        home_score = case when newer then g.home_score when st in ('in', 'final') then sc_h end,
        away_score = case when newer then g.away_score when st in ('in', 'final') then sc_a end,
        score_at = case when newer or st not in ('in', 'final') or (g.home_score, g.away_score) is not distinct from (sc_h, sc_a) then g.score_at else p_now end,
        lines_at = case when st = 'pre' then p_now else g.lines_at end,
        spread_home = sp, spread_home_px = sp_h, spread_away_px = sp_a, total = tot, over_px = px_o, under_px = px_u,
        ml_home = ml_h, ml_away = ml_a, read_at = p_now,
        result_since = case when st not in ('final', 'off') then null
                            when g.result_since is not null and g.status = st
                                 and (st = 'off' or (g.home_score, g.away_score) is not distinct from (sc_h, sc_a)) then g.result_since
                            else p_now end,
        result_ok_at = case when st in ('final', 'off') and g.result_since is not null and g.status = st
                                 and (st = 'off' or (g.home_score, g.away_score) is not distinct from (sc_h, sc_a))
                                 and p_now >= g.result_since + make_interval(mins => c.confirm_minutes) then p_now end,
        corrected = null, corrected_at = null
       where id = gid;
      n := n + 1;
    exception when others then
      bad := bad + 1;
      raise warning 'casino_sports_apply(% %): %', p_league, ev->>'id', sqlerrm;   -- one bad event never stops the board
    end;
  end loop;
  -- Lines the book marked OFF are news and hidden at once, a whole day of them too. Three or more that went without a word and not one left
  -- is ESPN changing the page: put the last good lines back with their own age, so they run out like any old line.
  if jsonb_array_length(lost) >= 3 and lined = 0 then
    update public.casino_sports_games t set spread_home = o.spread_home, spread_home_px = o.spread_home_px, spread_away_px = o.spread_away_px,
        total = o.total, over_px = o.over_px, under_px = o.under_px, ml_home = o.ml_home, ml_away = o.ml_away, lines_at = o.lines_at
      from jsonb_populate_recordset(null::public.casino_sports_games, lost) o where t.id = o.id and t.status = 'pre';
    return jsonb_build_object('n', n, 'bad', bad, 'lined', 0, 'why', 'every line vanished at once');
  end if;
  return jsonb_build_object('n', n, 'bad', bad, 'lined', lined);
end $$;
