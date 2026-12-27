-- The story games: whole runs, any choice, through the functions the page calls. Its own file so it runs beside story.test.sql.
--   what a button says is what is paid; every scene and ending turns up; wins come as often as shown; every ledger row adds up
-- In batches of 50 runs, each its own transaction: one long one drags every deferred trigger along.
create temp table tally (game text, runs int, steps int, scene text[], ending text[], got numeric, ex numeric, vr numeric);
create or replace function pg_temp.sim(p_u uuid, g text, p_runs int) returns void language plpgsql as $$
declare v jsonb; o jsonb; b0 bigint; n int; steps int := 0; seen text[] := '{}'; ends text[] := '{}'; ex numeric := 0; got numeric := 0; vr numeric := 0; p numeric;
begin
  perform casino_test.as_user(p_u);
  for n in 1 .. p_runs loop
    v := public.casino_story_bet(g, 1000);
    while v->'run' <> 'null' loop
      seen := seen || (v->'run'->>'scene');
      if (v->'run'->>'step')::int > 0 and random() < 0.04 then v := public.casino_story_leave((v->'run'->>'id')::bigint, (v->'run'->>'step')::int); exit; end if;
      o := v->'run'->'options'->floor(random() * jsonb_array_length(v->'run'->'options'))::int;
      p := (o->'out'->0->>'w')::numeric / (o->>'W')::int; ex := ex + p; vr := vr + p * (1 - p); b0 := (o->'out'->0->>'holds')::bigint;
      v := public.casino_story_act((v->'run'->>'id')::bigint, (v->'run'->>'step')::int, o->>'id', case when o ? 'spots' then floor(random() * (o->'spots'->>'n')::int)::int end);
      steps := steps + 1;
      if v->'last'->>'k' = 'win' then got := got + 1; if (v->'last'->>'after')::bigint <> b0 then raise exception 'FAIL: the button said %, got %', b0, v->'last'; end if; end if;
    end loop;
    ends := ends || (v->'done'->>'ending');
  end loop;
  insert into tally values (g, p_runs, steps, array(select distinct unnest(seen)), array(select distinct unnest(ends)), got, ex, vr);
end $$;
do $$ declare u uuid; begin
  foreach u in array array['11111111-1111-1111-1111-111111111111', '44444444-4444-4444-4444-444444444444', '22222222-2222-2222-2222-222222222222']::uuid[] loop
    perform casino_test.as_user(u); perform public.casino_enter(); end loop;
  update public.casino_story_cfg set enabled = true, testers = array['11111111-1111-1111-1111-111111111111', '44444444-4444-4444-4444-444444444444', '22222222-2222-2222-2222-222222222222']::uuid[] where game is not null;
  update public.casino_wallets set balance = 5000000 where user_id is not null;
end $$;
select format('select pg_temp.sim(%L, %L, 50)', (array['11111111-1111-1111-1111-111111111111', '44444444-4444-4444-4444-444444444444', '22222222-2222-2222-2222-222222222222'])[1 + i % 3], g)
  from generate_series(1, 18) i, jsonb_object_keys(public.casino_story_book()) g \gexec
do $$ declare t record; scenes int; begin
  for t in select x.game, sum(runs) runs, sum(steps) steps, sum(got) got, sum(ex) ex, sum(vr) vr, (select count(distinct q) from tally y, unnest(y.scene) q where y.game = x.game) scenes,
      (select count(distinct q) from tally y, unnest(y.ending) q where y.game = x.game) ends from tally x group by x.game loop
    select count(*) into scenes from jsonb_object_keys(public.casino_story_book()->t.game->'scenes');
    raise notice '%: % runs, % choices, % scenes, % endings, wins % (expected %, z %)', t.game, t.runs, t.steps, t.scenes, t.ends, t.got, round(t.ex), round((t.got - t.ex) / sqrt(t.vr), 2);
    if t.scenes <> scenes then raise exception 'FAIL: % of % scenes seen in %', t.scenes, scenes, t.game; end if;
    if abs(t.got - t.ex) > 4.5 * sqrt(t.vr) then raise exception 'FAIL: wins % expected %', t.got, t.ex; end if;
  end loop;
  if (select array_agg(distinct state->'path'->0->>0 order by state->'path'->0->>0) from public.casino_rounds where game = 'caper') <> array['countroom', 'laundry', 'meeting', 'shredder']
    or (select count(distinct state->'path'->0->>0) from public.casino_rounds where game = 'hunt') <> 1
    or exists (select 1 from (select distinct on (user_id) state->'path'->0->>0 as opened from public.casino_rounds where game = 'caper' order by user_id, id) q where q.opened <> 'countroom') then raise exception 'FAIL: openings'; end if;
  if exists (select 1 from public.casino_wallets w where w.balance <> 5000000 + (select sum(delta) from public.casino_ledger l where l.user_id = w.user_id and l.game in ('hunt', 'caper'))) then raise exception 'FAIL: a wallet and its ledger differ'; end if;
  if exists (select 1 from public.casino_rounds r where r.status = 'done' and r.game in ('hunt', 'caper') and (select count(*) from public.casino_ledger l where l.game = r.game and (l.note->>'round_id')::bigint = r.id and l.delta = r.payout) <> (r.payout > 0)::int)
    then raise exception 'FAIL: a run paid twice, or not at all'; end if;
end $$;

-- The draws themselves, the way casino_story_act makes them: 60,000 of each shape. |z| under 4.5.
do $$ declare w int; n int; k int; got int; p numeric; z numeric; m int := 60000; begin
  foreach w in array array[22, 50, 82] loop
    select count(*) into got from generate_series(1, m) where public.casino_rand_int(100) < w; p := w / 100.0; z := (got - m * p) / sqrt(m * p * (1 - p));
    raise notice '% in 100: %, z %', w, got, round(z, 2); if abs(z) > 4.5 then raise exception 'FAIL: % in 100 came up % of %', w, got, m; end if;
  end loop;
  foreach n in array array[3, 5] loop
    for k in 1 .. n - 1 loop
      continue when n = 5 and k = 4;
      select count(*) into got from generate_series(0, m - 1) i where i % n = any ((public.casino_shuffle(n))[1:k]); p := k::numeric / n; z := (got - m * p) / sqrt(m * p * (1 - p));
      raise notice '% of % places: %, z %', k, n, got, round(z, 2); if abs(z) > 4.5 then raise exception 'FAIL: % of % came up % of %', k, n, got, m; end if;
    end loop;
  end loop;
end $$;
