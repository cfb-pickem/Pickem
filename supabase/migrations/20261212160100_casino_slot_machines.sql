-- Picky's Losers Casino, real-casino depth (2 of 6): video slot machines.
--
-- Three original machines next to Picky's Classic (the 3-reel game in
-- 20261210150200, unchanged):
--   tailgate  Tailgate Inferno   5x3, 20 lines, Grill Master wilds, cooler scatters
--                                -> 10 free spins at 2x            RTP 94.34%
--   goldrush  Prospector's Gold  5x3, 25 lines, dynamite wilds double the win,
--                                money bag scatters -> 8 free spins at 3x   RTP 95.03%
--   neon      Neon 7s            3x3, 5 lines, 2X / 3X wilds multiply,
--                                any-bar and cherry pays           RTP 94.24%
-- (exact RTPs from the strips: tools/casino/rtp/slots-exact.mjs; the Monte
-- Carlo in tools/casino/rtp/run.mjs checks them and every odds modifier.)
--
-- Honest reels: every reel is a fixed strip and a spin picks one stop per reel
-- uniformly (casino_rand_int). Free spins use the same strips; the whole
-- free-spin round is played out inside the one spin call, so a spin is one
-- debit and at most one credit (plus any jackpot), all in one transaction.
-- Pays are line credits: a spin of total bet B pays floor(B * credits / lines).
--
-- Crowns: Major / Grand progressive (see 20261212160000) when the bet is at
-- least casino_jp_cfg().min_bet; then that line's fixed crown pay is replaced
-- by the jackpot. Every machine's bet (Classic too, through casino_slot_spin)
-- feeds the progressive.
--
-- The configs below are written by tools/casino/gen-machines.mjs from
-- js/casino/machines.js; tools/casino/machines.test.mjs fails if they differ,
-- and tools/casino/sql/machines.test.sql replays JS-scored spins here.
--
-- Public: casino_slot_spin(machine, bet), casino_slot_machines_view().
-- Internal: everything else (tests call casino_slot_resolve with stacked stops).
-- Additive only.

create or replace function public.casino_slot_machines()
returns jsonb language sql stable as $$
-- MACHINES-JSON
  select $machines${"tailgate":{"id":"tailgate","rows":3,"reels":[["pretzel","soda","corn","burger","hotdog","soda","pretzel","corn","soda","pretzel","ribs","corn","hotdog","soda","burger","pretzel","corn","crown","soda","pretzel","hotdog","soda","corn","pretzel","burger","ribs","soda","corn","pretzel","hotdog","soda","cooler","corn","pretzel","soda","burger","hotdog","corn","pretzel","ribs","crown","soda"],["pretzel","soda","corn","hotdog","burger","soda","pretzel","corn","ribs","crown","soda","pretzel","hotdog","corn","burger","soda","pretzel","grill","cooler","corn","soda","hotdog","pretzel","corn","ribs","soda","burger","pretzel","corn","soda","hotdog","crown","pretzel","corn","soda","burger","pretzel","hotdog","grill","ribs","soda","cooler","corn"],["pretzel","soda","corn","ribs","hotdog","burger","soda","pretzel","corn","grill","cooler","soda","pretzel","corn","hotdog","soda","burger","pretzel","corn","ribs","soda","hotdog","pretzel","corn","soda","burger","pretzel","crown","corn","soda","hotdog","grill","cooler","ribs","pretzel","corn","soda","burger","pretzel","hotdog","soda","corn"],["corn","hotdog","pretzel","soda","corn","ribs","soda","burger","pretzel","hotdog","corn","soda","grill","pretzel","cooler","soda","corn","burger","pretzel","hotdog","ribs","soda","corn","pretzel","soda","corn","hotdog","burger","pretzel","soda","corn","grill","crown","pretzel","cooler","ribs","soda","hotdog","corn","burger","pretzel","soda"],["pretzel","soda","corn","burger","hotdog","soda","pretzel","corn","soda","pretzel","ribs","corn","hotdog","soda","burger","pretzel","corn","soda","crown","pretzel","hotdog","soda","corn","pretzel","burger","ribs","soda","corn","pretzel","hotdog","soda","corn","cooler","pretzel","soda","burger","pretzel","corn","hotdog","soda","ribs"]],"lines":[[1,1,1,1,1],[0,0,0,0,0],[2,2,2,2,2],[0,1,2,1,0],[2,1,0,1,2],[0,0,1,2,2],[2,2,1,0,0],[1,0,0,0,1],[1,2,2,2,1],[0,1,1,1,0],[2,1,1,1,2],[1,0,1,2,1],[1,2,1,0,1],[0,1,0,1,0],[2,1,2,1,2],[1,1,0,1,1],[1,1,2,1,1],[0,2,0,2,0],[2,0,2,0,2],[0,2,2,2,0]],"pays":{"grill":{"3":50,"4":200,"5":1000},"crown":{"3":40,"4":150,"5":600},"ribs":{"3":30,"4":120,"5":500},"burger":{"3":20,"4":75,"5":250},"hotdog":{"3":15,"4":50,"5":175},"corn":{"3":8,"4":25,"5":100},"pretzel":{"3":7,"4":20,"5":80},"soda":{"3":7,"4":20,"5":70}},"groups":{},"wilds":{"grill":1},"wild_any":1,"wild_sym":"grill","wild_top":null,"scatter_sym":"cooler","scatter":{"sym":"cooler","pays":{"3":2,"4":10,"5":50},"spins":{"3":10,"4":10,"5":10},"mult":2},"crown":{"sym":"crown","major":4,"grand":5},"fs_cap":50},"goldrush":{"id":"goldrush","rows":3,"reels":[["horseshoe","cactus","boot","pickaxe","horseshoe","lantern","cactus","boot","nugget","horseshoe","cactus","boot","horseshoe","lantern","pickaxe","cactus","horseshoe","crown","boot","bag","cactus","horseshoe","nugget","lantern","boot","cactus","pickaxe","horseshoe","boot","cactus","horseshoe","dynamite","lantern","cactus","boot","horseshoe","pickaxe","nugget","horseshoe","cactus","crown","boot","lantern"],["horseshoe","cactus","lantern","boot","pickaxe","horseshoe","cactus","boot","nugget","crown","horseshoe","lantern","bag","cactus","boot","horseshoe","pickaxe","dynamite","cactus","boot","lantern","horseshoe","cactus","nugget","boot","horseshoe","pickaxe","lantern","cactus","boot","horseshoe","crown","bag","cactus","horseshoe","boot","lantern","pickaxe","dynamite","nugget","horseshoe","cactus","boot"],["boot","horseshoe","cactus","lantern","nugget","boot","pickaxe","horseshoe","cactus","dynamite","horseshoe","boot","lantern","cactus","bag","horseshoe","boot","pickaxe","cactus","nugget","lantern","horseshoe","boot","cactus","horseshoe","boot","pickaxe","crown","lantern","cactus","horseshoe","dynamite","boot","nugget","cactus","horseshoe","bag","lantern","boot","pickaxe","horseshoe","cactus"],["horseshoe","cactus","boot","lantern","horseshoe","cactus","nugget","boot","pickaxe","horseshoe","cactus","dynamite","boot","lantern","horseshoe","cactus","bag","boot","pickaxe","horseshoe","nugget","lantern","cactus","boot","horseshoe","cactus","boot","horseshoe","pickaxe","lantern","cactus","horseshoe","dynamite","boot","crown","nugget","cactus","horseshoe","bag","lantern","boot","pickaxe"],["horseshoe","cactus","boot","pickaxe","horseshoe","cactus","lantern","boot","nugget","horseshoe","cactus","boot","horseshoe","lantern","pickaxe","cactus","horseshoe","boot","crown","cactus","bag","horseshoe","lantern","nugget","boot","cactus","pickaxe","horseshoe","boot","cactus","horseshoe","lantern","dynamite","cactus","boot","horseshoe","pickaxe","nugget","horseshoe","cactus","boot","lantern"]],"lines":[[1,1,1,1,1],[0,0,0,0,0],[2,2,2,2,2],[0,1,2,1,0],[2,1,0,1,2],[0,0,1,2,2],[2,2,1,0,0],[1,0,0,0,1],[1,2,2,2,1],[0,1,1,1,0],[2,1,1,1,2],[1,0,1,2,1],[1,2,1,0,1],[0,1,0,1,0],[2,1,2,1,2],[1,1,0,1,1],[1,1,2,1,1],[0,2,0,2,0],[2,0,2,0,2],[0,2,2,2,0],[2,0,0,0,2],[1,0,2,0,1],[1,2,0,2,1],[0,0,2,0,0],[2,2,0,2,2]],"pays":{"dynamite":{"3":40,"4":150,"5":750},"crown":{"3":40,"4":150,"5":600},"nugget":{"3":25,"4":100,"5":400},"pickaxe":{"3":15,"4":60,"5":200},"lantern":{"3":10,"4":40,"5":150},"boot":{"3":4,"4":12,"5":50},"cactus":{"3":3,"4":10,"5":40},"horseshoe":{"3":3,"4":8,"5":25}},"groups":{},"wilds":{"dynamite":1},"wild_any":2,"wild_sym":"dynamite","wild_top":null,"scatter_sym":"bag","scatter":{"sym":"bag","pays":{"3":3,"4":15,"5":75},"spins":{"3":8,"4":8,"5":8},"mult":3},"crown":{"sym":"crown","major":4,"grand":5},"fs_cap":50},"neon":{"id":"neon","rows":3,"reels":[["blank","blank","bar1","blank","blank","bar3","bar2","blank","cherry","blank","bar1","blank","blank","blank","blank","seven","bar2","bar1","blank","bar3","blank","cherry","x2","blank","blank","bar1","blank","bar2","blank","blank","bar3","blank","cherry","blank","bar1","blank","crown","blank","seven","bar2","blank","blank","bar1","blank","bar3","blank","cherry","blank","blank","bar2","bar1","blank","blank","x2","blank","blank","bar3","bar1","blank","cherry","seven","bar2","blank","blank"],["blank","blank","blank","bar1","blank","blank","bar3","bar2","blank","seven","blank","bar1","blank","cherry","blank","blank","blank","bar2","bar1","blank","bar3","blank","blank","blank","blank","bar1","cherry","blank","bar2","blank","seven","blank","bar3","blank","bar1","blank","blank","blank","bar2","blank","x3","blank","bar1","crown","cherry","blank","bar3","blank","blank","blank","bar2","bar1","blank","x2","seven","blank","blank","blank","bar3","bar1","blank","cherry","blank","bar2"],["blank","blank","blank","bar1","bar2","cherry","blank","blank","blank","bar3","blank","bar1","seven","blank","x2","blank","bar2","blank","cherry","blank","blank","bar1","blank","bar3","blank","bar2","blank","blank","bar1","blank","cherry","blank","blank","seven","bar3","blank","bar1","bar2","blank","blank","blank","blank","cherry","bar1","blank","x2","blank","bar2","bar3","blank","blank","blank","bar1","crown","blank","seven","blank","cherry","bar2","blank","blank","bar1","bar3","blank"]],"lines":[[1,1,1],[0,0,0],[2,2,2],[0,1,2],[2,1,0]],"pays":{"crown":{"3":1000},"seven":{"3":100},"bar3":{"3":50},"bar2":{"3":30},"bar1":{"3":15},"anybar":{"3":5},"cherry":{"1":2,"2":5,"3":20}},"groups":{"anybar":["bar1","bar2","bar3"]},"wilds":{"x3":3,"x2":2},"wild_any":1,"wild_sym":null,"wild_top":"seven","scatter_sym":null,"scatter":null,"crown":{"sym":"crown","major":3,"grand":3,"grandLine":0},"fs_cap":50}}$machines$::jsonb
-- /MACHINES-JSON
$$;

-- The visible window for one spin's stops: [[row0, row1, row2] per reel].
create or replace function public.casino_slot_window(p_cfg jsonb, p_stops int[])
returns jsonb language plpgsql stable set search_path = public as $$
declare nreels int := jsonb_array_length(p_cfg->'reels'); rows int := (p_cfg->>'rows')::int;
        w jsonb := '[]'::jsonb; col jsonb; strip jsonb; n int; s int; r int; k int;
begin
  if p_stops is null or cardinality(p_stops) <> nreels then
    raise exception 'casino: bad stops' using errcode = 'P0001';
  end if;
  for r in 0 .. nreels - 1 loop
    strip := p_cfg->'reels'->r;
    n := jsonb_array_length(strip);
    s := p_stops[r + 1];
    if s is null or s < 0 or s >= n then raise exception 'casino: bad stops' using errcode = 'P0001'; end if;
    col := '[]'::jsonb;
    for k in 0 .. rows - 1 loop col := col || jsonb_build_array(strip->((s + k) % n)); end loop;
    w := w || jsonb_build_array(col);
  end loop;
  return w;
end $$;

-- Best pay on one line (same rules and tie order as lineWin() in machines.js):
-- {credits, sym, count, mult} or null.
create or replace function public.casino_slot_line_win(p_cfg jsonb, p_syms text[])
returns jsonb language plpgsql stable set search_path = public as $$
declare n int := cardinality(p_syms); wilds jsonb := p_cfg->'wilds'; pays jsonb := p_cfg->'pays';
        crown text := p_cfg->'crown'->>'sym'; scat text := p_cfg->>'scatter_sym';
        wild_any int := coalesce((p_cfg->>'wild_any')::int, 1);
        best jsonb; bc bigint := 0; lead text; c int; k int; w int; mult bigint; am int; p bigint;
        cand text; members text[]; g text; i int;
begin
  -- crowns: no substitution
  if crown is not null then
    c := 0;
    while c < n and p_syms[c + 1] = crown loop c := c + 1; end loop;
    p := (pays->crown->>c::text)::bigint;
    if p > 0 then bc := p; best := jsonb_build_object('credits', p, 'sym', crown, 'count', c, 'mult', 1); end if;
  end if;
  -- the lead symbol: first one that isn't wild
  lead := null;
  for i in 1 .. n loop
    if not (wilds ? p_syms[i]) then lead := p_syms[i]; exit; end if;
  end loop;
  if lead is not null then
    -- candidates in order: the lead symbol itself, then any group holding it
    for cand, members in
      select x.k, x.m from (
        select 0 as o, lead as k, array[lead] as m
         where lead is distinct from scat and lead is distinct from crown and pays ? lead
        union all
        select 1, gk, array(select jsonb_array_elements_text(gv))
          from jsonb_each(coalesce(p_cfg->'groups', '{}'::jsonb)) as gg(gk, gv)
         where gv ? lead) x order by x.o, x.k
    loop
      c := 0; mult := 1; w := 0;
      while c < n and (p_syms[c + 1] = any(members) or wilds ? p_syms[c + 1]) loop
        if wilds ? p_syms[c + 1] then w := w + 1; mult := mult * (wilds->>p_syms[c + 1])::int; end if;
        c := c + 1;
      end loop;
      continue when w = c;
      am := case when wild_any > 1 and w > 0 then wild_any else 1 end;
      for k in reverse c .. 1 loop
        p := (pays->cand->>k::text)::bigint;
        if p is not null then
          if p * mult * am > bc then
            bc := p * mult * am;
            best := jsonb_build_object('credits', bc, 'sym', cand, 'count', k, 'mult', mult * am);
          end if;
          exit;
        end if;
      end loop;
    end loop;
  end if;
  -- wilds on their own
  w := 0; mult := 1;
  while w < n and wilds ? p_syms[w + 1] loop mult := mult * (wilds->>p_syms[w + 1])::int; w := w + 1; end loop;
  if w > 0 then
    if p_cfg->>'wild_sym' is not null and pays ? (p_cfg->>'wild_sym') then
      for k in reverse w .. 1 loop
        p := (pays->(p_cfg->>'wild_sym')->>k::text)::bigint;
        if p is not null then
          if p > bc then bc := p; best := jsonb_build_object('credits', p, 'sym', p_cfg->>'wild_sym', 'count', k, 'mult', 1); end if;
          exit;
        end if;
      end loop;
    elsif w = n and p_cfg->>'wild_top' is not null then
      p := (pays->(p_cfg->>'wild_top')->>n::text)::bigint * mult;
      if p > bc then bc := p; best := jsonb_build_object('credits', p, 'sym', p_cfg->>'wild_top', 'count', w, 'mult', mult); end if;
    end if;
  end if;
  return best;
end $$;

-- One spin of the reels, no free-spin round: lines, scatters, crowns.
create or replace function public.casino_slot_eval(p_cfg jsonb, p_stops int[], p_free boolean default false)
returns jsonb language plpgsql stable set search_path = public as $$
declare win jsonb := public.casino_slot_window(p_cfg, p_stops);
        nlines int := jsonb_array_length(p_cfg->'lines'); nreels int := jsonb_array_length(p_cfg->'reels');
        crown text := p_cfg->'crown'->>'sym'; scat text := p_cfg->>'scatter_sym';
        lines jsonb := '[]'::jsonb; credits bigint := 0; jp jsonb; li int; r int; syms text[]; lw jsonb;
        c int; tier text; sc int := 0; topk int; k int; scred bigint := 0; spins int := 0; gl int;
begin
  for li in 0 .. nlines - 1 loop
    syms := '{}';
    for r in 0 .. nreels - 1 loop
      syms := syms || (win->r->>((p_cfg->'lines'->li->>r)::int));
    end loop;
    if crown is not null and not p_free then
      c := 0;
      while c < nreels and syms[c + 1] = crown loop c := c + 1; end loop;
      gl := (p_cfg->'crown'->>'grandLine')::int;
      tier := case when c >= (p_cfg->'crown'->>'grand')::int and (gl is null or gl = li) then 'grand'
                   when c >= (p_cfg->'crown'->>'major')::int then 'major' end;
      if tier is not null and (jp is null or tier = 'grand') then
        jp := jsonb_build_object('tier', tier, 'line', li);
      end if;
    end if;
    lw := public.casino_slot_line_win(p_cfg, syms);
    if lw is not null then
      lines := lines || (jsonb_build_object('line', li) || lw);
      credits := credits + (lw->>'credits')::bigint;
    end if;
  end loop;
  if scat is not null then
    select count(*) into sc from jsonb_array_elements(win) col, jsonb_array_elements_text(col) s where s = scat;
    select max(x::int) into topk from jsonb_object_keys(p_cfg->'scatter'->'pays') x;
    k := least(sc, topk);
    if p_cfg->'scatter'->'pays' ? k::text then
      scred := (p_cfg->'scatter'->'pays'->>k::text)::bigint * nlines;
      spins := coalesce((p_cfg->'scatter'->'spins'->>k::text)::int, 0);
    end if;
  end if;
  return jsonb_build_object('window', win, 'lines', lines, 'credits', credits + scred, 'line_credits', credits,
    'scatters', sc, 'scatter_credits', scred, 'spins', spins, 'jackpot', jp);
end $$;

-- A whole spin: base + free-spin round. p_stops is a flat list of stop vectors
-- (base first). When it runs out mid-round: p_fill draws more (live spins),
-- otherwise it is an error (tests must stack enough).
create or replace function public.casino_slot_play(p_cfg jsonb, p_bet bigint, p_stops int[], p_eligible boolean, p_fill boolean)
returns jsonb language plpgsql volatile set search_path = public as $$
declare nreels int := jsonb_array_length(p_cfg->'reels'); nlines int := jsonb_array_length(p_cfg->'lines');
        stops int[] := coalesce(p_stops, '{}'); base jsonb; credits bigint; jp jsonb; lw jsonb;
        free jsonb := '[]'::jsonb; fs jsonb; left_ int; used int := 1; total bigint := 0; c bigint; r int;
        cap int := (p_cfg->>'fs_cap')::int; fmult int := coalesce((p_cfg->'scatter'->>'mult')::int, 1);
begin
  if cardinality(stops) < nreels then
    if not p_fill then raise exception 'casino: bad stops' using errcode = 'P0001'; end if;
    for r in 0 .. nreels - 1 loop stops := stops || public.casino_rand_int(jsonb_array_length(p_cfg->'reels'->r)); end loop;
  end if;
  base := public.casino_slot_eval(p_cfg, stops[1:nreels], false);
  credits := (base->>'credits')::bigint;
  if base->'jackpot' <> 'null'::jsonb and p_eligible then
    jp := base->'jackpot';
    select x into lw from jsonb_array_elements(base->'lines') x where (x->>'line')::int = (jp->>'line')::int;
    if lw is not null and lw->>'sym' = p_cfg->'crown'->>'sym' then credits := credits - (lw->>'credits')::bigint; end if;
  end if;
  left_ := (base->>'spins')::int;
  while left_ > 0 and jsonb_array_length(free) < cap loop
    if cardinality(stops) < (used + 1) * nreels then
      if not p_fill then raise exception 'casino: need more stops' using errcode = 'P0001'; end if;
      for r in 0 .. nreels - 1 loop stops := stops || public.casino_rand_int(jsonb_array_length(p_cfg->'reels'->r)); end loop;
    end if;
    fs := public.casino_slot_eval(p_cfg, stops[used * nreels + 1 : (used + 1) * nreels], true);
    used := used + 1;
    left_ := left_ - 1;
    c := (fs->>'credits')::bigint * fmult;
    free := free || jsonb_build_array(jsonb_build_object('window', fs->'window', 'lines', fs->'lines',
              'scatters', fs->'scatters', 'spins', fs->'spins', 'credits', c));
    total := total + c;
    left_ := left_ + (fs->>'spins')::int;
  end loop;
  credits := credits + total;
  return jsonb_build_object('base', base, 'free', free, 'free_mult', fmult, 'credits', credits, 'used', used,
    'jackpot', jp, 'payout', (p_bet * credits) / nlines, 'stops', to_jsonb(stops[1 : used * nreels]));
end $$;

-- Internal: settle one spin of a video machine for p_uid with these stops.
create or replace function public.casino_slot_resolve(p_uid uuid, p_machine text, p_bet bigint, p_stops int[], p_fill boolean default false)
returns jsonb language plpgsql security definer set search_path = public as $$
declare cfg jsonb := public.casino_slot_machines()->p_machine; play jsonb; wins jsonb; pay bigint; bal bigint;
        b0 bigint; jpamt bigint;
begin
  if cfg is null then raise exception 'casino: no such machine' using errcode = 'P0001'; end if;
  -- a video slot bets so much a line on every line: whole steps of the line count, so no win rounds away
  if p_bet is not null and p_bet % jsonb_array_length(cfg->'lines') <> 0 then
    raise exception 'casino: this machine bets in steps of % (1 a line)', jsonb_array_length(cfg->'lines') using errcode = 'P0001';
  end if;
  b0 := public.casino_take_bet(p_uid, 'slots', p_bet, jsonb_build_object('bet', p_bet, 'machine', p_machine, 'what', 'spin'));
  play := public.casino_slot_play(cfg, p_bet, p_stops, p_bet >= (public.casino_jp_cfg()->>'min_bet')::bigint, p_fill);
  wins := public.casino_jp_contribute(p_uid, 'slots', p_bet, play->'jackpot'->>'tier', 'crowns', p_machine);
  pay := (play->>'payout')::bigint;
  if pay > 0 then
    perform public.casino_apply(p_uid, 'slots', pay, jsonb_build_object('bet', p_bet, 'machine', p_machine,
      'credits', (play->>'credits')::bigint, 'free_spins', jsonb_array_length(play->'free')));
  end if;
  select balance into bal from public.casino_wallets where user_id = p_uid;
  select coalesce(sum((x->>'amount')::bigint), 0) into jpamt from jsonb_array_elements(wins) x;
  perform public.casino_result_log(p_uid, 'slots', p_machine, p_bet, bal - b0,
    jsonb_build_object('machine', p_machine, 'pay', pay, 'credits', (play->>'credits')::bigint,
      'free_spins', jsonb_array_length(play->'free'), 'jackpot', jpamt, 'scatters', play->'base'->'scatters'));
  return jsonb_build_object('machine', p_machine, 'bet', p_bet, 'stops', play->'stops',
    'window', play->'base'->'window', 'lines', play->'base'->'lines', 'scatters', play->'base'->'scatters',
    'free', play->'free', 'free_mult', play->'free_mult', 'credits', play->'credits',
    'payout', pay, 'paid', bal - b0, 'jackpot_line', play->'jackpot', 'jackpots', wins, 'balance', bal);
end $$;

-- Public: spin a machine. 'classic' is Picky's Classic (its own strips and
-- paytable, 20261210150200), now feeding the progressive like the rest.
create or replace function public.casino_slot_spin(p_machine text, p_bet bigint)
returns jsonb language plpgsql security definer set search_path = public as $$
declare u uuid; r jsonb; wins jsonb; b0 bigint; bal bigint; stops int[] := '{}'; i int;
begin
  u := public.casino_require_loser();
  if p_machine = 'classic' then
    select balance into b0 from public.casino_wallets where user_id = u;
    for i in 0 .. 2 loop
      stops := stops || public.casino_rand_int(array_length(public.casino_slots_strip(i), 1));
    end loop;
    r := public.casino_slots_resolve(u, p_bet, stops);
    wins := public.casino_jp_contribute(u, 'slots', p_bet, null, null, 'classic');
    select balance into bal from public.casino_wallets where user_id = u;
    perform public.casino_result_log(u, 'slots', 'classic', p_bet, bal - b0 + p_bet,
      jsonb_build_object('machine', 'classic', 'pay', (r->>'payout')::bigint, 'win', r->'win'->>'name'));
    return r || jsonb_build_object('machine', 'classic', 'jackpots', wins, 'balance', bal, 'paid', bal - b0 + p_bet);
  end if;
  return public.casino_slot_resolve(u, p_machine, p_bet, null, true);
end $$;

-- Public: the machines (strips, lines, paytables) for the page's reels and
-- paytable screen. Nothing secret: honest reels are public knowledge.
create or replace function public.casino_slot_machines_view()
returns jsonb language sql stable security definer set search_path = public as $$
  select jsonb_build_object('machines', public.casino_slot_machines(), 'jackpot', public.casino_jp_cfg())
$$;

revoke execute on function public.casino_slot_machines() from public, anon, authenticated;
revoke execute on function public.casino_slot_window(jsonb, int[]) from public, anon, authenticated;
revoke execute on function public.casino_slot_line_win(jsonb, text[]) from public, anon, authenticated;
revoke execute on function public.casino_slot_eval(jsonb, int[], boolean) from public, anon, authenticated;
revoke execute on function public.casino_slot_play(jsonb, bigint, int[], boolean, boolean) from public, anon, authenticated;
revoke execute on function public.casino_slot_resolve(uuid, text, bigint, int[], boolean) from public, anon, authenticated;
revoke execute on function public.casino_slot_spin(text, bigint) from public, anon;
grant execute on function public.casino_slot_spin(text, bigint) to authenticated;
revoke execute on function public.casino_slot_machines_view() from public, anon;
grant execute on function public.casino_slot_machines_view() to authenticated;
