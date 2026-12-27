-- The story games (docs/story-games.md; Charlie, 2026-12-26): a bet, then a story you play through, choice by choice, with the bet riding.
-- 'hunt' (Fourth and Long Island) and 'caper' share everything here. Additive only. Both start switched off: tools/casino/story.sh.
--
-- FAIR ON EVERY PATH. A choice's win pays (what it's worth - what a bad break leaves) / its chance, so each one is worth exactly what the
-- player is holding. The house takes its share (`cut`, 4%) once, on the first choice. No path, plan or stopping point is better than another.
-- SAFE. One row in casino_rounds a run (so the bet counts as riding), one write a choice. Every move names the step it belongs to: a second
-- tab, a retry or a lost answer gets the outcome already drawn, never a second draw. Money moves twice: the bet, and the pay at the end.
-- The same odds for everybody: Diamond, room and club boosts don't apply.
-- WHO: hunt is for the $10 Million Club and the $100 Million Club, caper for the $100 Million Club alone. Checked when a run starts and never
-- again: a run already going always finishes. Bets follow the room (100,000 or 1,000,000 and up); MAX_BET keeps the longest shot a safe number.

create table if not exists public.casino_story_cfg (
  game    text primary key check (game in ('hunt', 'caper')),
  enabled boolean not null default false,
  testers uuid[] not null default '{}');      -- plays while it's off: the live check's throwaway player
insert into public.casino_story_cfg (game) values ('hunt'), ('caper') on conflict (game) do nothing;
-- one row a player a story, written once when a run ends: the survival board and the endings shelf
create table if not exists public.casino_story_best (
  user_id    uuid not null references auth.users(id) on delete cascade,
  game       text not null check (game in ('hunt', 'caper')),
  runs       int not null default 0,
  escapes    int not null default 0,          -- got away with chips, any way at all
  finales    int not null default 0,          -- saw it through to an ending that isn't leaving or being caught
  streak     int not null default 0,          -- got away this many times running
  best_streak int not null default 0,
  legs       int not null default 0,          -- the furthest leg reached
  x          numeric not null default 0,      -- the most a bet has been turned into, as a multiple of it
  endings    jsonb not null default '{}',     -- {ending: {n, best}}
  last       jsonb,                           -- how the latest run ended: {ending, x, at} (the wall)
  updated_at timestamptz not null default now(),
  primary key (user_id, game));
do $$ declare t text; begin
  foreach t in array array['casino_story_cfg', 'casino_story_best'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from public, anon, authenticated', t);
    execute format('grant all on public.%I to service_role', t);
  end loop;
end $$;

-- js/casino/storyOdds.js, written here by tools/casino/gen-story.mjs
create or replace function public.casino_story_book() returns jsonb language sql immutable as $$
-- STORY-JSON
  select $story${"hunt":{"legs":6,"cut":96,"first":"shore","last":"lodge","pools":{"coast":["cliffs","cave","lagoon"],"jungle":["hide","dogs","swamp","trap"],"hills":["bridge","overlook","camp"]},"twists":{"calm":{},"fog":{"sneak":6,"climb":-6},"moon":{"sneak":-6,"climb":6},"storm":{"water":-8,"scent":8},"cold":{"sneak":6,"climb":-2},"soup":{"run":8}},"scenes":{"shore":[{"id":"trees","w":82,"tag":"run","way":"jungle"},{"id":"swim","w":70,"h":18,"keep":50,"lose":"shoe","tag":"water","way":"coast","when":["calm","moon","soup"]},{"id":"picnic","w":48,"tag":"sneak","gives":"sandwich","way":"hills","when":["calm","fog","storm"]},{"id":"sand","w":60,"tag":"sneak","way":"coast","when":["fog","moon","cold"]},{"id":"napkin","w":36,"way":"hills","when":["storm","cold","soup"]}],"cliffs":[{"id":"low","w":86,"tag":"climb","way":"jungle"},{"id":"middle","w":60,"tag":"climb","way":"coast"},{"id":"top","w":32,"tag":"climb","way":"hills"},{"id":"rope","w":93,"need":"rope","uses":"rope","way":"jungle"}],"cave":[{"id":"tunnel","spots":{"n":4,"k":1},"way":"hills"},{"id":"wait","w":88,"tag":"sneak","way":"jungle"},{"id":"idol","w":34,"way":"hills"},{"id":"roll","w":92,"need":"knife","uses":"knife","way":"hills"},{"id":"crack","rare":25,"w":90,"tag":"climb","way":"wreck"}],"lagoon":[{"id":"reed","w":78,"tag":"water","way":"jungle"},{"id":"turtle","w":68,"h":32,"keep":45,"lose":"hat","way":"coast"},{"id":"breath","w":48,"tag":"water","way":"hills"},{"id":"bottle","rare":25,"w":88,"tag":"water","way":"wreck"}],"hide":[{"id":"spot","spots":{"n":5,"k":{"fog":1,"moon":3,"else":2}},"way":"jungle"},{"id":"run","w":82,"tag":"run","way":"hills"},{"id":"statue","w":30,"tag":"sneak","way":"hills"},{"id":"decoy","w":90,"need":"dog","way":"coast"},{"id":"hatch","rare":20,"w":86,"tag":"sneak","way":"cellar"}],"dogs":[{"id":"creek","w":80,"tag":"scent","way":"coast"},{"id":"pet","w":50,"gives":"dog","way":"jungle"},{"id":"fork","spots":{"n":5,"k":3},"way":"hills"},{"id":"feed","w":94,"need":"sandwich","uses":"sandwich","gives":"dog","way":"jungle"}],"swamp":[{"id":"logs","spots":{"n":3,"k":1,"h":true},"keep":40,"lose":"pants","way":"jungle"},{"id":"around","w":86,"tag":"sneak","way":"hills"},{"id":"vine","w":56,"tag":"climb","gives":"rope","way":"hills"},{"id":"croc","w":92,"need":"sandwich","uses":"sandwich","way":"coast"},{"id":"door","rare":20,"w":86,"tag":"sneak","way":"cellar"}],"trap":[{"id":"pit","spots":{"n":3,"k":1,"want":true,"h":true},"keep":50,"way":"hills"},{"id":"net","w":66,"way":"coast"},{"id":"slip","w":85,"tag":"run","way":"jungle"},{"id":"butter","w":90,"need":"knife","uses":"knife","way":"hills"}],"bridge":[{"id":"plank","spots":{"n":4,"k":1},"way":"bridge2"},{"id":"hang","w":58,"h":24,"keep":50,"lose":"shoe","tag":"climb","way":"coast"},{"id":"wade","w":87,"tag":"water","way":"jungle"},{"id":"tied","w":80,"h":20,"keep":60,"need":"rope","uses":"rope","way":"coast"}],"bridge2":[{"id":"plank2","spots":{"n":3,"k":1},"way":"hills"},{"id":"leap","w":45,"tag":"climb","way":"jungle"},{"id":"crawl","w":82,"h":12,"keep":50,"lose":"hat","way":"coast"}],"overlook":[{"id":"past","w":88,"tag":"sneak","way":"jungle"},{"id":"lantern","w":52,"way":"coast"},{"id":"bees","w":25,"way":"hills"},{"id":"horse","rare":25,"w":72,"way":"ride"},{"id":"balloon","rare":8,"w":12,"end":"balloon"}],"camp":[{"id":"glass","spots":{"n":4,"k":1},"way":"jungle"},{"id":"cards","w":50,"gives":"iou","way":"coast"},{"id":"silver","w":64,"tag":"sneak","gives":"knife","way":"hills"},{"id":"horse","rare":25,"w":72,"way":"ride"}],"lodge":[{"id":"keys","w":76,"end":"keys"},{"id":"duel","w":50,"end":"bed"},{"id":"count","w":22,"end":"count"},{"id":"pack","w":66,"need":"dog","end":"pack"},{"id":"iou","w":40,"need":"iou","end":"iou"},{"id":"mob","w":57,"need":"guest","end":"mob"}],"wreck":[{"id":"shortcut","w":84,"tag":"run","way":"hills"},{"id":"trade","w":58,"gives":"rope","way":"jungle"},{"id":"raft","w":35,"end":"raft"}],"cellar":[{"id":"ask","spots":{"n":5,"k":2},"way":"hills"},{"id":"free","w":52,"tag":"sneak","gives":"guest","way":"jungle"},{"id":"barrel","w":87,"tag":"sneak","way":"coast"}],"ride":[{"id":"path","w":85,"tag":"run","way":"jungle"},{"id":"surf","w":60,"h":26,"keep":50,"lose":"hat","tag":"water","way":"coast"},{"id":"gorge","w":38,"way":"hills"},{"id":"charge","w":24,"way":"lodge"}]}},"caper":{"legs":5,"cut":96,"first":"countroom","starts":["countroom","shredder","meeting","laundry"],"last":"audit","pools":{"paper":["shredder","meeting","board"],"town":["laundry","airport","gala"],"island":["bank","yacht"]},"twists":{"calm":{},"dark":{"sneak":8,"paper":-6},"party":{"talk":6,"sneak":-6},"coffee":{"paper":6,"talk":-6},"early":{"run":6,"sneak":-4}},"scenes":{"countroom":[{"id":"cook","w":82,"tag":"paper","way":"paper"},{"id":"shells","spots":{"n":4,"k":1},"way":"island"},{"id":"wear","w":54,"tag":"talk","gives":"cash","way":"town","when":["calm","party","early"]},{"id":"vent","w":62,"tag":"sneak","way":"town","when":["dark","coffee"]},{"id":"blame","w":35,"way":"island","when":["coffee","early","party"]}],"shredder":[{"id":"shred","w":80,"h":14,"keep":60,"lose":"tie","way":"town"},{"id":"box","spots":{"n":5,"k":2},"way":"town"},{"id":"eat","w":42,"tag":"paper","way":"island"},{"id":"safe","rare":25,"w":88,"tag":"sneak","way":"office"}],"meeting":[{"id":"chart","w":78,"tag":"talk","way":"town"},{"id":"jargon","w":55,"tag":"talk","way":"island"},{"id":"faint","w":32,"way":"island"},{"id":"crab","w":90,"need":"crab","way":"town"}],"board":[{"id":"seat","spots":{"n":5,"k":{"party":1,"else":2}},"way":"town"},{"id":"merge","w":85,"tag":"paper","way":"paper"},{"id":"hire","w":50,"gives":"crab","way":"island"}],"laundry":[{"id":"machine","spots":{"n":5,"k":2},"way":"island"},{"id":"dry","w":84,"tag":"sneak","way":"town"},{"id":"soap","w":46,"h":20,"keep":50,"lose":"pants","way":"island"},{"id":"suit","w":92,"need":"cash","way":"island"},{"id":"dryer","rare":25,"w":85,"tag":"sneak","way":"office"}],"airport":[{"id":"line","w":80,"tag":"talk","way":"island"},{"id":"belt","w":58,"h":24,"keep":50,"lose":"hat","tag":"run","way":"island"},{"id":"pet","w":48,"gives":"dog","way":"town"},{"id":"pilot","w":28,"tag":"talk","way":"island"}],"gala":[{"id":"toast","w":82,"tag":"talk","way":"town"},{"id":"bid","w":62,"way":"island"},{"id":"tango","w":38,"tag":"run","way":"island"},{"id":"sit","rare":20,"w":86,"tag":"talk","way":"office"}],"bank":[{"id":"sign","w":86,"tag":"paper","way":"paper"},{"id":"box","spots":{"n":4,"k":1},"way":"town"},{"id":"cards","w":48,"gives":"deed","way":"paper"}],"yacht":[{"id":"rename","w":72,"h":18,"keep":50,"lose":"shoe","way":"town"},{"id":"lifeboat","w":87,"tag":"sneak","way":"paper"},{"id":"captain","w":40,"tag":"talk","way":"town"}],"audit":[{"id":"books","w":76,"tag":"paper","end":"books"},{"id":"norman","w":48,"end":"norman"},{"id":"truth","w":18,"end":"truth"},{"id":"ceo","w":64,"need":"crab","end":"ceo"},{"id":"dog","w":57,"need":"dog","end":"dog"},{"id":"deed","w":40,"need":"deed","end":"deed"},{"id":"his","w":68,"need":"ledger","end":"his"}],"office":[{"id":"copy","w":84,"tag":"sneak","way":"town"},{"id":"ledger","w":56,"tag":"sneak","gives":"ledger","way":"island"},{"id":"deal","w":30,"end":"deal"}]}}}$story$::jsonb
-- /STORY-JSON
$$;

create or replace function public.casino_story_on(p_game text, p_uid uuid) returns boolean language sql stable security definer set search_path = public as $$
  select coalesce((select enabled or p_uid = any (testers) from casino_story_cfg where game = p_game), false)
$$;
-- the rooms a story can be started in, the one it's named for first
create or replace function public.casino_story_rooms(p_game text) returns text[] language sql immutable as $$
  select case p_game when 'hunt' then array['tenm', 'club100'] else array['club100'] end $$;
create or replace function public.casino_story_in(p_game text, p_uid uuid) returns boolean language sql stable security definer set search_path = public as $$
  select casino_my_room(p_uid) = any (casino_story_rooms(p_game)) or coalesce((select p_uid = any (testers) from casino_story_cfg where game = p_game), false)
$$;

-- What can be done in this scene, with its chances and what each outcome makes of the chips held. The page shows this and the draw uses it.
-- [{id, way, end, need, uses, gives, lose, spots: {n, k, want}, W, out: [{k: win|hurt|caught, w, x}]}]
create or replace function public.casino_story_options(p_game text, p_state jsonb) returns jsonb language plpgsql stable set search_path = public as $$
declare b jsonb := public.casino_story_book()->p_game; tw text := p_state->>'twist'; o jsonb; r jsonb := '[]'; ways int; w int; h int; n int; k int; sp jsonb; kj jsonb; worth numeric; keep numeric; outs jsonb;
begin
  worth := case when (p_state->>'step')::int = 0 then (b->>'cut')::numeric / 100 else 1 end;
  for o in select x from jsonb_array_elements(b->'scenes'->(p_state->>'scene')) with ordinality q(x, i) order by i loop
    continue when o ? 'need' and not coalesce(p_state->'gear', '[]') ? (o->>'need');
    continue when o ? 'when' and not o->'when' ? tw;
    continue when o ? 'rare' and not coalesce(p_state->'signs', '[]') ? (o->>'id');
    keep := coalesce((o->>'keep')::numeric, 0) / 100; sp := null;
    if o ? 'spots' then
      kj := o->'spots'->'k'; n := (o->'spots'->>'n')::int;
      k := case when jsonb_typeof(kj) = 'object' then coalesce(kj->>tw, kj->>'else')::int else (kj#>>'{}')::int end;
      sp := jsonb_strip_nulls(jsonb_build_object('n', n, 'k', k, 'want', o->'spots'->'want'));
      ways := n; w := case when sp ? 'want' then k else n - k end; h := case when o->'spots' ? 'h' then n - w else 0 end;
    else
      ways := 100; h := coalesce((o->>'h')::int, 0);
      w := greatest(5, least(96, (o->>'w')::int + coalesce((b->'twists'->tw->>(o->>'tag'))::int, 0)));
      if w + h > 100 then h := 100 - w; end if;
    end if;
    outs := jsonb_build_array(jsonb_build_object('k', 'win', 'w', w, 'x', trunc((worth * ways - h * keep) / w, 8)));
    if h > 0 then outs := outs || jsonb_build_object('k', 'hurt', 'w', h, 'x', keep); end if;
    if ways - w - h > 0 then outs := outs || jsonb_build_object('k', 'caught', 'w', ways - w - h, 'x', 0); end if;
    r := r || jsonb_strip_nulls(jsonb_build_object('id', o->'id', 'way', o->'way', 'end', o->'end', 'need', o->'need', 'uses', o->'uses', 'gives', o->'gives', 'lose', o->'lose', 'rare', o->'rare',
      'spots', sp, 'W', ways, 'out', outs));
  end loop;
  return r;
end $$;

-- Chips for a multiple of the bet: whole Picky Bucks, rounded down (what's shown is what's paid).
create or replace function public.casino_story_chips(p_bet bigint, p_m numeric) returns bigint language sql immutable as $$ select floor(p_bet * p_m)::bigint $$;

-- The next scene: the choice names one, or a pool; never the same twice in a run, and the last leg is always the finale.
create or replace function public.casino_story_next(p_game text, p_state jsonb, p_way text) returns text language plpgsql volatile set search_path = public as $$
declare b jsonb := public.casino_story_book()->p_game; c text[];
begin
  if b->'scenes' ? p_way then return p_way; end if;
  if (p_state->>'leg')::int + 1 >= (b->>'legs')::int then return b->>'last'; end if;
  c := array(select x from jsonb_array_elements_text(b->'pools'->p_way) x where not p_state->'seen' ? x order by x);
  if cardinality(c) = 0 then
    c := array(select x from jsonb_each(b->'pools') p, jsonb_array_elements_text(p.value) x where not p_state->'seen' ? x order by x);
  end if;
  return c[1 + public.casino_rand_int(cardinality(c))];
end $$;

-- What's hidden here this time: each secret on its own roll, when you arrive.
create or replace function public.casino_story_signs(p_game text, p_scene text) returns jsonb language sql volatile set search_path = public as $$
  select coalesce(jsonb_agg(o->'id'), '[]') from jsonb_array_elements(public.casino_story_book()->p_game->'scenes'->p_scene) o where o ? 'rare' and public.casino_rand_int(100) < (o->>'rare')::int
$$;

-- A run as its player may see it. Nothing in here is a secret: every draw is made at the moment of the choice, so there is no future to leak.
create or replace function public.casino_story_view(p_r casino_rounds) returns jsonb language sql stable security definer set search_path = public as $$
  select case when p_r.id is null then null else jsonb_build_object('id', p_r.id, 'bet', p_r.bet, 'step', p_r.state->'step', 'leg', p_r.state->'leg', 'legs', casino_story_book()->p_r.game->'legs',
    'scene', p_r.state->'scene', 'twist', p_r.state->'twist', 'gear', p_r.state->'gear', 'lost', p_r.state->'lost', 'path', p_r.state->'path', 'seed', p_r.id % 1000,
    'holds', casino_story_chips(p_r.bet, (p_r.state->>'m')::numeric), 'can_leave', (p_r.state->>'step')::int > 0,
    'options', (select jsonb_agg((o - 'uses') || jsonb_build_object('out', (select jsonb_agg(x || jsonb_build_object('holds',
        casino_story_chips(p_r.bet, trunc((p_r.state->>'m')::numeric * (x->>'x')::numeric, 8))) order by j) from jsonb_array_elements(o->'out') with ordinality z(x, j))) order by i)
      from jsonb_array_elements(casino_story_options(p_r.game, p_r.state)) with ordinality q(o, i))) end
$$;

-- The endings this player has found, how often, and the best pay in each.
create or replace function public.casino_story_endings(p_uid uuid, p_game text) returns jsonb language sql stable security definer set search_path = public as $$
  select coalesce((select endings from casino_story_best where user_id = p_uid and game = p_game), '{}')
$$;
-- The survival board: the biggest escape first. Everybody can read it; only the club can get on it. Test players stay off.
create or replace function public.casino_story_board(p_game text) returns jsonb language sql stable security definer set search_path = public as $$
  select coalesce(jsonb_agg(jsonb_build_object('name', casino_name(b.user_id), 'x', round(b.x, 2), 'legs', b.legs, 'runs', b.runs, 'escapes', b.escapes, 'finales', b.finales, 'streak', b.best_streak,
    'endings', (select count(*) from jsonb_object_keys(b.endings)), 'last', b.last, 'me', b.user_id = auth.uid()) order by b.x desc, b.legs desc, b.updated_at), '[]')
  from (select * from casino_story_best z where z.game = p_game and z.runs > 0 and not exists (select 1 from casino_human h where h.user_id = z.user_id and h.how = 'test')
    and coalesce(casino_name(z.user_id), '') not ilike 'zz %' order by z.x desc, z.legs desc, z.updated_at limit 12) b
$$;

-- The run is over: pay what's held (0 when caught), log it, close the row.
create or replace function public.casino_story_finish(p_r casino_rounds, p_state jsonb, p_ending text) returns jsonb language plpgsql volatile security definer set search_path = public as $$
declare pay bigint := casino_story_chips(p_r.bet, (p_state->>'m')::numeric); fresh boolean; bal bigint; was casino_story_best; out_ int := (pay > 0)::int; mult numeric := trunc((p_state->>'m')::numeric, 4);
begin
  insert into casino_story_best (user_id, game) values (p_r.user_id, p_r.game) on conflict do nothing;
  select * into was from casino_story_best where user_id = p_r.user_id and game = p_r.game for update;
  fresh := not was.endings ? p_ending;
  update casino_story_best set runs = runs + 1, escapes = escapes + out_, finales = finales + case when out_ = 1 and p_ending <> 'left' then 1 else 0 end, streak = case when out_ = 1 then streak + 1 else 0 end,
      best_streak = greatest(best_streak, case when out_ = 1 then streak + 1 else 0 end), legs = greatest(legs, (p_state->>'leg')::int), x = greatest(x, mult),
      endings = endings || jsonb_build_object(p_ending, jsonb_build_object('n', coalesce((was.endings->p_ending->>'n')::int, 0) + 1, 'best', greatest(coalesce((was.endings->p_ending->>'best')::bigint, 0), pay))),
      last = jsonb_build_object('ending', p_ending, 'x', round(mult, 2), 'at', extract(epoch from now())::bigint), updated_at = now()
    where user_id = p_r.user_id and game = p_r.game;
  p_state := p_state || jsonb_build_object('done', jsonb_build_object('ending', p_ending, 'payout', pay, 'bet', p_r.bet, 'first', fresh, 'legs', p_state->'leg', 'x', mult, 'streak', case when out_ = 1 then was.streak + 1 else 0 end, 'record', out_ = 1 and mult > was.x and was.runs > 0));
  update casino_rounds set status = 'done', payout = pay, state = p_state, updated_at = now() where id = p_r.id;
  if pay > 0 then perform casino_apply(p_r.user_id, p_r.game, pay, jsonb_build_object('round_id', p_r.id, 'bet', p_r.bet, 'ending', p_ending)); end if;
  perform casino_result_log(p_r.user_id, p_r.game, p_state->>'twist', p_r.bet, pay, jsonb_build_object('ending', p_ending, 'legs', p_state->'leg', 'path', p_state->'path'));
  select balance into bal from casino_wallets where user_id = p_r.user_id;
  return (p_state->'done') || jsonb_build_object('balance', bal, 'endings', casino_story_endings(p_r.user_id, p_r.game));
end $$;

-- What the page gets after a move, and again if it asks for the same move twice.
create or replace function public.casino_story_answer(p_r casino_rounds) returns jsonb language sql stable security definer set search_path = public as $$
  select jsonb_build_object('last', p_r.state->'last', 'run', case when p_r.status = 'open' then casino_story_view(p_r) end,
    'done', case when p_r.status = 'done' then (p_r.state->'done') || jsonb_build_object('endings', casino_story_endings(p_r.user_id, p_r.game)) end,
    'balance', (select balance from casino_wallets where user_id = p_r.user_id))
$$;

-- One choice, on a given draw (tests pass it; the page never can). p_roll: 0 .. W-1 for a plain chance; p_drawn: the k places he picks.
create or replace function public.casino_story_resolve(p_uid uuid, p_run bigint, p_step int, p_choice text, p_pick int, p_roll int, p_drawn int[]) returns jsonb
language plpgsql volatile security definer set search_path = public as $$
declare r casino_rounds; s jsonb; o jsonb; hit jsonb; x jsonb; at_ int := 0; was numeric; m numeric; k text; nxt text; gear jsonb; lost jsonb; last_ jsonb; ending text;
begin
  select * into r from casino_rounds where id = p_run and user_id = p_uid and game in ('hunt', 'caper') for update;
  if r.id is null then raise exception 'casino: That story is not yours.' using errcode = 'P0001'; end if;
  s := r.state;
  -- the same move again (a second tab, a retry, a lost answer): what already happened, not another draw
  if r.status <> 'open' or p_step < (s->>'step')::int then return casino_story_answer(r) || '{"again": true}'; end if;
  if p_step is distinct from (s->>'step')::int then raise exception 'casino: That is not where you are. Refresh the page.' using errcode = 'P0001'; end if;
  select q into o from jsonb_array_elements(casino_story_options(r.game, s)) q where q->>'id' = p_choice;
  if o is null then raise exception 'casino: You can''t do that here.' using errcode = 'P0001'; end if;
  if o ? 'spots' then
    if p_pick is null or p_pick < 0 or p_pick >= (o->'spots'->>'n')::int then raise exception 'casino: Pick a spot first.' using errcode = 'P0001'; end if;
    if p_drawn is null or cardinality(p_drawn) <> (o->'spots'->>'k')::int then raise exception 'casino: bad draw'; end if;
    k := case when (p_pick = any (p_drawn)) = (o->'spots' ? 'want') then 'win' else o->'out'->1->>'k' end;
    select q into hit from jsonb_array_elements(o->'out') q where q->>'k' = k;
  else
    p_pick := null; p_drawn := null;
    if p_roll is null or p_roll < 0 or p_roll >= (o->>'W')::int then raise exception 'casino: bad draw'; end if;
    for x in select q from jsonb_array_elements(o->'out') with ordinality z(q, i) order by i loop
      at_ := at_ + (x->>'w')::int;
      if p_roll < at_ then hit := x; exit; end if;
    end loop;
  end if;
  k := hit->>'k'; was := (s->>'m')::numeric; m := trunc(was * (hit->>'x')::numeric, 8);
  gear := s->'gear'; lost := s->'lost';
  if o ? 'uses' then gear := gear - (o->>'uses'); end if;
  if k = 'win' and o ? 'gives' and not gear ? (o->>'gives') then gear := gear || jsonb_build_array(o->'gives'); end if;
  if k = 'hurt' and o ? 'lose' and not lost ? (o->>'lose') then lost := lost || jsonb_build_array(o->'lose'); end if;
  last_ := jsonb_strip_nulls(jsonb_build_object('step', p_step, 'scene', s->'scene', 'leg', s->'leg', 'choice', p_choice, 'k', k, 'pick', p_pick, 'drawn', to_jsonb(p_drawn), 'roll', case when o ? 'spots' then null else p_roll end,
    'before', casino_story_chips(r.bet, was), 'after', casino_story_chips(r.bet, m), 'gave', case when k = 'win' then o->'gives' end, 'lost', case when k = 'hurt' then o->'lose' end));
  s := s || jsonb_build_object('step', p_step + 1, 'm', m::text, 'gear', gear, 'lost', lost, 'last', last_, 'path', s->'path' || jsonb_build_array(jsonb_build_array(s->'scene', p_choice, k)));
  ending := case when k = 'caught' then 'x-' || (s->>'scene') || '-' || p_choice when o ? 'end' then o->>'end' end;
  if ending is not null then
    perform casino_story_finish(r, s, ending);
  else
    nxt := casino_story_next(r.game, s, o->>'way');
    s := s || jsonb_build_object('scene', nxt, 'seen', s->'seen' || to_jsonb(nxt), 'signs', casino_story_signs(r.game, nxt), 'leg', case when nxt = casino_story_book()->r.game->>'last' then (casino_story_book()->r.game->>'legs')::int
      else (s->>'leg')::int + case when casino_story_book()->r.game->'scenes' ? (o->>'way') then 0 else 1 end end);
    update casino_rounds set state = s, updated_at = now() where id = r.id;
  end if;
  select * into r from casino_rounds where id = r.id;
  return casino_story_answer(r);
end $$;

-- ---------------------------------------------------------------- the page's four
-- Where am I: what's open, the run in progress, my endings, the board. Costs nothing to ask. Outside the club: locked, with the board to envy.
create or replace function public.casino_story_state() returns jsonb language plpgsql stable security definer set search_path = public as $$
declare u uuid := public.casino_require_loser(); rm text := casino_my_room(u);
begin
  return coalesce((select jsonb_object_agg(c.game, jsonb_build_object('on', casino_story_on(c.game, u), 'in', casino_story_in(c.game, u), 'rooms', to_jsonb(casino_story_rooms(c.game)),
    'can', (select rs from unnest(casino_story_rooms(c.game)) with ordinality q(rs, i) where casino_room_ok(u, rs) order by i desc limit 1),
    'min', case rm when 'tenm' then 100000 when 'club100' then 1000000 else 100 end, 'max', 1000000000000,
    'endings', casino_story_endings(u, c.game), 'board', casino_story_board(c.game), 'name', casino_name(u), 'mine', (select to_jsonb(m) - 'user_id' - 'game' - 'endings' - 'last' - 'updated_at' from casino_story_best m where m.user_id = u and m.game = c.game),
    'run', (select casino_story_view(r) from casino_rounds r where r.user_id = u and r.game = c.game and r.status = 'open')))
    from casino_story_cfg c where casino_story_on(c.game, u) or exists (select 1 from casino_rounds r where r.user_id = u and r.game = c.game and r.status = 'open')), '{}');
end $$;

create or replace function public.casino_story_bet(p_game text, p_bet bigint) returns jsonb language plpgsql volatile security definer set search_path = public as $$
declare u uuid := public.casino_require_loser(); b jsonb := casino_story_book()->p_game; r casino_rounds; tw text[]; bal bigint; go text[]; at_ text;
begin
  if b is null then raise exception 'casino: That story is closed for now.' using errcode = 'P0001'; end if;
  perform 1 from casino_wallets where user_id = u for update;     -- two tabs at once: the second one waits here, then finds the first one's run
  select * into r from casino_rounds where user_id = u and game = p_game and status = 'open';
  if r.id is not null then return casino_story_answer(r) || '{"again": true}'; end if;
  if not casino_story_on(p_game, u) then raise exception 'casino: That story is closed for now.' using errcode = 'P0001'; end if;
  if not casino_story_in(p_game, u) then
    raise exception 'casino: This one is for the %.', case p_game when 'hunt' then '$10 Million Club' else '$100 Million Club' end using errcode = 'P0001';
  end if;
  if p_bet is null or p_bet < 100 then raise exception 'casino: This one starts at 100 Picky Bucks.' using errcode = 'P0001'; end if;
  if p_bet > 1000000000000 then raise exception 'casino: A trillion is the most the island can hold.' using errcode = 'P0001'; end if;
  bal := casino_take_bet(u, p_game, p_bet, jsonb_build_object('kind', 'bet', 'bet', p_bet));
  tw := array(select x from jsonb_object_keys(b->'twists') x order by x);
  -- where it opens: the first run ever starts at the beginning, later ones anywhere in `starts` (every opening is worth the same)
  go := case when b ? 'starts' and exists (select 1 from casino_story_best z where z.user_id = u and z.game = p_game and z.runs > 0) then array(select jsonb_array_elements_text(b->'starts')) else array[b->>'first'] end;
  at_ := go[1 + casino_rand_int(cardinality(go))];
  insert into casino_rounds (user_id, game, bet, state) values (u, p_game, p_bet, jsonb_build_object('step', 0, 'leg', 1, 'scene', at_, 'm', '1', 'gear', '[]'::jsonb, 'lost', '[]'::jsonb,
    'seen', jsonb_build_array(at_), 'signs', '[]'::jsonb, 'path', '[]'::jsonb, 'twist', tw[1 + casino_rand_int(cardinality(tw))])) returning * into r;
  return casino_story_answer(r);
end $$;

create or replace function public.casino_story_act(p_run bigint, p_step int, p_choice text, p_pick int default null) returns jsonb language plpgsql volatile security definer set search_path = public as $$
declare u uuid := public.casino_require_loser(); r casino_rounds; o jsonb; n int; roll int; drawn int[];
begin
  select * into r from casino_rounds where id = p_run and user_id = u;
  if r.status = 'open' and p_step = (r.state->>'step')::int then
    select q into o from jsonb_array_elements(casino_story_options(r.game, r.state)) q where q->>'id' = p_choice;
    if o ? 'spots' then
      n := (o->'spots'->>'n')::int;
      drawn := (casino_shuffle(n))[1:(o->'spots'->>'k')::int];
    elsif o is not null then roll := casino_rand_int((o->>'W')::int); end if;
  end if;
  return casino_story_resolve(u, p_run, p_step, p_choice, p_pick, roll, drawn);
end $$;

-- Take the money: any time after the first choice, for exactly what's held.
create or replace function public.casino_story_leave(p_run bigint, p_step int) returns jsonb language plpgsql volatile security definer set search_path = public as $$
declare u uuid := public.casino_require_loser(); r casino_rounds;
begin
  select * into r from casino_rounds where id = p_run and user_id = u and game in ('hunt', 'caper') for update;
  if r.id is null then raise exception 'casino: That story is not yours.' using errcode = 'P0001'; end if;
  if r.status <> 'open' or p_step < (r.state->>'step')::int then return casino_story_answer(r) || '{"again": true}'; end if;
  if (r.state->>'step')::int = 0 then raise exception 'casino: Too late. The boat left.' using errcode = 'P0001'; end if;
  if p_step is distinct from (r.state->>'step')::int then raise exception 'casino: That is not where you are. Refresh the page.' using errcode = 'P0001'; end if;
  perform casino_story_finish(r, r.state || jsonb_build_object('last', jsonb_build_object('step', p_step, 'choice', 'leave', 'k', 'left', 'scene', r.state->'scene', 'leg', r.state->'leg',
    'before', casino_story_chips(r.bet, (r.state->>'m')::numeric), 'after', casino_story_chips(r.bet, (r.state->>'m')::numeric))), 'left');
  select * into r from casino_rounds where id = r.id;
  return casino_story_answer(r);
end $$;

-- ---------------------------------------------------------------- the rest of the casino
-- "Won X" is what came back over the bet (feed, records, big wins). Added to the function that's there, whatever else has been added to it.
do $$ declare d text := pg_get_functiondef('public.casino_feed_net(public.casino_ledger)'::regprocedure); a text := 'case p_row.game';
begin
  if d not like '%''caper''%' then
    if position(a in d) = 0 then raise exception 'casino_feed_net looks different: add hunt and caper by hand'; end if;
    execute overlay(d placing a || E'\n    when ''hunt'' then (p_row.note->>''bet'')::bigint\n    when ''caper'' then (p_row.note->>''bet'')::bigint' from position(a in d) for length(a));
  end if;
  d := pg_get_functiondef('public.casino_feed()'::regprocedure); a := 'case when c.game in (''slots''';
  if d not like '%''caper''%' then
    if position(a in d) = 0 then raise exception 'casino_feed looks different: add hunt and caper by hand'; end if;
    execute replace(d, a, 'case when c.game in (''hunt'', ''caper'', ''slots''');
  end if;
end $$;

do $$ declare f record; begin
  for f in select p.oid::regprocedure as sig, p.proname from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname ~ '^casino_story_' loop
    execute format('revoke execute on function %s from public, anon, authenticated', f.sig);
    if f.proname in ('casino_story_state', 'casino_story_bet', 'casino_story_act', 'casino_story_leave') then
      execute format('grant execute on function %s to authenticated', f.sig);
    end if;
  end loop;
end $$;
