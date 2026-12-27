-- The story games (20261231020000). Run: tools/casino/run.sh story
--   1. off = nothing goes in; a tester may; only the page's four functions are callable
--   2. EVERY choice in EVERY scene, night and set of gear is worth exactly what's held (96% of it on the first one), to the seventh decimal
--   3. a bet: the club's door and its limits, 100 and up, one run at a time, it rides, no bonus for anybody
--   4. each outcome on a set draw: chips, gear, lost clothes, the next scene, the ending
--   5. the same move twice, an old step, a step ahead, somebody else's run, a made-up choice or pick
--   6. leaving pays what's held, once; not before the first choice
--   7. (story_runs.test.sql) thousands of whole runs through the real functions: every ledger row adds up, every scene and ending turns up, the draws are as advertised
create extension if not exists dblink;
create or replace function pg_temp.check(cond boolean, what text) returns void language plpgsql as $$
begin if cond is distinct from true then raise exception 'FAIL: %', what; end if; end $$;
create or replace function pg_temp.as(u uuid, call text) returns jsonb language plpgsql as $$
declare r jsonb; begin
  perform casino_test.as_user(u); set local role authenticated;
  execute 'select ' || call into r; reset role; return r;
exception when others then reset role; raise; end $$;
create or replace function pg_temp.aserr(u uuid, call text) returns text language plpgsql as $$
begin perform pg_temp.as(u, call); return null; exception when others then return sqlerrm; end $$;
-- one choice on a set outcome: win | hurt | caught
create or replace function pg_temp.force(u uuid, p_run bigint, p_choice text, p_k text) returns jsonb language plpgsql as $$
declare r public.casino_rounds; o jsonb; x jsonb; at_ int := 0; n int; k int; want boolean; hit boolean; begin
  select * into r from public.casino_rounds where id = p_run;
  select q into o from jsonb_array_elements(public.casino_story_options(r.game, r.state)) q where q->>'id' = p_choice;
  if o is null then raise exception 'no such choice % in %', p_choice, r.state->>'scene'; end if;
  if o ? 'spots' then
    n := (o->'spots'->>'n')::int; k := (o->'spots'->>'k')::int; want := o->'spots' ? 'want'; hit := (p_k = 'win') = want;
    return public.casino_story_resolve(u, p_run, (r.state->>'step')::int, p_choice, case when hit then 0 else n - 1 end, null, array(select generate_series(0, k - 1)));
  end if;
  for x in select q from jsonb_array_elements(o->'out') with ordinality z(q, i) order by i loop
    if x->>'k' = p_k then return public.casino_story_resolve(u, p_run, (r.state->>'step')::int, p_choice, null, at_, null); end if;
    at_ := at_ + (x->>'w')::int;
  end loop;
  raise exception 'no outcome % for %', p_k, p_choice;
end $$;

-- 2: every state there can be
do $$
declare g text; b jsonb; sc text; tw text; gears jsonb; o jsonb; x jsonb; ev numeric; want numeric; n int := 0; st int; ways int; bad int := 0; hi numeric := 0;
begin
  for g in select jsonb_object_keys(public.casino_story_book()) loop
    b := public.casino_story_book()->g;
    for sc in select jsonb_object_keys(b->'scenes') loop
      for tw in select jsonb_object_keys(b->'twists') loop
        for gears in select '[]'::jsonb union all select (select jsonb_agg(distinct q->'need') from jsonb_each(b->'scenes') s, jsonb_array_elements(s.value) q where q ? 'need') loop
          for st in 0 .. 1 loop
            continue when st = 0 and not coalesce(b->'starts', jsonb_build_array(b->'first')) ? sc;
            want := case when st = 0 then (b->>'cut')::numeric / 100 else 1 end;
            perform pg_temp.check(jsonb_array_length(public.casino_story_options(g, jsonb_build_object('step', st, 'scene', sc, 'twist', tw, 'gear', gears, 'signs', case when st = 0 then '[]' else '["crack", "bottle", "hatch", "door", "horse", "balloon", "safe", "dryer", "sit"]' end::jsonb))) >= 3, 'three choices at least in ' || sc);
            for o in select q from jsonb_array_elements(public.casino_story_options(g, jsonb_build_object('step', st, 'scene', sc, 'twist', tw, 'gear', gears, 'signs', case when st = 0 then '[]' else '["crack", "bottle", "hatch", "door", "horse", "balloon", "safe", "dryer", "sit"]' end::jsonb))) q loop
              ev := 0; ways := 0;
              for x in select q from jsonb_array_elements(o->'out') q loop
                ev := ev + (x->>'w')::int * (x->>'x')::numeric; ways := ways + (x->>'w')::int;
                perform pg_temp.check((x->>'w')::int > 0, 'no empty outcome');
              end loop;
              ev := ev / ways;
              perform pg_temp.check(ways = (o->>'W')::int and ev <= want and ev > want - 0.0000001, format('%s %s %s %s is worth %s, not %s', g, sc, tw, o->>'id', ev, want));
              perform pg_temp.check((o->'out'->0->>'x')::numeric > 1.04, format('%s: a win pays (%s)', o->>'id', o->'out'->0->>'x'));
              n := n + 1;
            end loop;
          end loop;
        end loop;
      end loop;
    end loop;
  end loop;
  raise notice '% choices checked, all worth what is held', n;
end $$;

do $$
declare P1 uuid := '11111111-1111-1111-1111-111111111111'; P2 uuid := '44444444-4444-4444-4444-444444444444'; P3 uuid := '33333333-3333-3333-3333-333333333333';
        v jsonb; w jsonb; id bigint; b0 bigint; b1 bigint; n0 bigint; i int;
begin
  perform pg_temp.as(x, 'public.casino_enter()') from unnest(array[P1, P2]) x;
  -- 1
  perform pg_temp.check(pg_temp.as(P1, 'public.casino_story_state()') = '{}', 'off: the page hears nothing');
  perform pg_temp.check(pg_temp.aserr(P1, 'public.casino_story_bet(''hunt'', 100)') like '%closed for now%', 'off: no bet');
  update public.casino_story_cfg set testers = array[P2] where game = 'hunt';
  perform pg_temp.check(pg_temp.as(P2, 'public.casino_story_state()')->'hunt'->>'on' = 'true' and pg_temp.as(P1, 'public.casino_story_state()') = '{}', 'a tester sees it, nobody else');
  update public.casino_story_cfg set enabled = true where game = 'hunt';
  -- the club's door: not from the main floor, not with ten million on the main floor, yes in the room
  v := pg_temp.as(P1, 'public.casino_story_state()')->'hunt';
  perform pg_temp.check(v->>'in' = 'false' and v->'can' = 'null' and v->'rooms' = '["tenm", "club100"]' and v->'board' = '[]', 'locked, and it says so: ' || v::text);
  perform pg_temp.check(pg_temp.aserr(P1, 'public.casino_story_bet(''hunt'', 1000)') like '%$10 Million Club%', 'not from the main floor');
  update public.casino_wallets set balance = 30000000 where user_id = P1;
  perform pg_temp.check(pg_temp.aserr(P1, 'public.casino_story_bet(''hunt'', 1000)') like '%$10 Million Club%' and pg_temp.as(P1, 'public.casino_story_state()')->'hunt'->>'can' = 'tenm', 'rich, but still outside: the page offers the door');
  perform pg_temp.as(P1, 'public.casino_room(''tenm'')');
  perform pg_temp.check(pg_temp.as(P1, 'public.casino_story_state()')->'hunt'->>'in' = 'true' and pg_temp.as(P1, 'public.casino_story_state()')->'hunt'->>'min' = '100000', 'in');
  perform pg_temp.check(pg_temp.aserr(P1, 'public.casino_story_bet(''hunt'', 99999)') like '%100,000%', 'the club''s smallest bet');
  perform pg_temp.check(pg_temp.aserr(P1, 'public.casino_story_bet(''hunt'', 1000000000001)') like '%trillion%', 'the most');
  perform pg_temp.check(pg_temp.aserr(P1, 'public.casino_story_bet(''hunt'', 30000001)') like '%not enough%', 'more than there is');
  v := pg_temp.as(P1, 'public.casino_story_bet(''hunt'', 25000000)'); id := (v->'run'->>'id')::bigint;
  -- dropping out of the club in the middle: the run goes on to its end, the next one doesn't start
  update public.casino_wallets set room = 'main' where user_id = P1;
  v := pg_temp.force(P1, id, 'trees', 'win');
  perform pg_temp.check(v->'last'->>'k' = 'win' and (v->'run'->>'holds')::bigint > 25000000, 'still running, outside the club');
  v := pg_temp.as(P1, format('public.casino_story_leave(%s, 1)', id));
  perform pg_temp.check((v->'done'->>'payout')::bigint > 25000000 and pg_temp.aserr(P1, 'public.casino_story_bet(''hunt'', 100000)') like '%$10 Million Club%', 'paid; and no new one from out here');
  -- the longest shot on the biggest bet is still a safe number, for Postgres and for the page (2^53)
  perform pg_temp.check(public.casino_story_chips(1000000000000, 9000) < 9007199254740992, 'no overflow');
  delete from public.casino_ledger where user_id = P1 and game = 'hunt'; delete from public.casino_results where user_id = P1; delete from public.casino_story_best where user_id = P1; delete from public.casino_rounds where casino_rounds.id = (v->'last'->>'none')::bigint or user_id = P1;
  update public.casino_wallets set balance = 10000 where user_id = P1;
  update public.casino_story_cfg set testers = array[P1, P2] where game = 'hunt';     -- the rest is about the story: small bets, no door
  perform pg_temp.check(pg_temp.aserr(P3, 'public.casino_story_bet(''hunt'', 100)') like '%league members only%', 'the usual door');
  perform pg_temp.check((select count(*) = 4 from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname like 'casino_story_%' and has_function_privilege('authenticated', p.oid, 'execute')), 'four callable, no more');
  perform pg_temp.check((select count(*) = 0 from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname like 'casino_story_%' and has_function_privilege('anon', p.oid, 'execute')), 'none for anon');
  -- 3
  select balance into b0 from public.casino_wallets where user_id = P1;
  perform pg_temp.check(pg_temp.aserr(P1, 'public.casino_story_bet(''hunt'', 99)') like '%starts at 100%' and pg_temp.aserr(P1, 'public.casino_story_bet(''hunt'', null)') like '%starts at 100%'
    and pg_temp.aserr(P1, 'public.casino_story_bet(''hunt'', -500)') like '%starts at 100%', 'too small');
  perform pg_temp.check(pg_temp.aserr(P1, 'public.casino_story_bet(''hunt'', 50001)') like '%1 to 50,000%', 'the room''s cap');
  perform pg_temp.check(pg_temp.aserr(P1, 'public.casino_story_bet(''hunt'', 10001)') like '%not enough%', 'more than there is');
  perform pg_temp.check(pg_temp.aserr(P1, 'public.casino_story_bet(''golf'', 100)') like '%closed%' and pg_temp.aserr(P1, 'public.casino_story_bet(null, 100)') like '%closed%', 'no such story');
  v := pg_temp.as(P1, 'public.casino_story_bet(''hunt'', 1000)'); id := (v->'run'->>'id')::bigint;
  perform pg_temp.check(v->'run'->>'scene' = 'shore' and v->'run'->>'holds' = '1000' and v->'run'->>'can_leave' = 'false' and (v->>'balance')::bigint = b0 - 1000 and public.casino_riding(P1) = 1000, 'in: ' || v::text);
  w := pg_temp.as(P1, 'public.casino_story_bet(''hunt'', 5000)');
  perform pg_temp.check((w->'run'->>'id')::bigint = id and (w->>'balance')::bigint = b0 - 1000 and w->>'again' = 'true', 'a second bet is the same run, no chips move');
  -- 6: no leaving before the first choice
  perform pg_temp.check(pg_temp.aserr(P1, format('public.casino_story_leave(%s, 0)', id)) like '%boat left%', 'no leaving yet');
  -- 5
  perform pg_temp.check(pg_temp.aserr(P1, format('public.casino_story_act(%s, 1, ''trees'')', id)) like '%not where you are%', 'a step ahead');
  perform pg_temp.check(pg_temp.aserr(P1, format('public.casino_story_act(%s, 0, ''duel'')', id)) like '%can''t do that%' and pg_temp.aserr(P1, format('public.casino_story_act(%s, 0, null)', id)) like '%can''t do that%', 'not in this scene');
  perform pg_temp.check(pg_temp.aserr(P2, format('public.casino_story_act(%s, 0, ''trees'')', id)) like '%not yours%' and pg_temp.aserr(P2, format('public.casino_story_leave(%s, 0)', id)) like '%not yours%', 'somebody else''s');
  perform pg_temp.check(pg_temp.aserr(P1, format('public.casino_story_resolve(%L, %s, 0, ''trees'', null, 0, null)', P1, id)) like '%permission denied%', 'nobody picks a draw');
  -- 4: a bad break: half of it and a shoe, the story goes on
  update public.casino_rounds set state = state || '{"twist": "calm"}' where casino_rounds.id = (v->'run'->>'id')::bigint;
  v := pg_temp.force(P1, id, 'swim', 'hurt');
  perform pg_temp.check(v->'last'->>'k' = 'hurt' and v->'run'->>'holds' = '500' and v->'run'->'lost' = '["shoe"]' and (v->'run'->>'leg')::int = 2 and v->'run'->>'scene' in ('cliffs', 'cave', 'lagoon'), 'a crab has a shoe: ' || v::text);
  w := pg_temp.as(P1, format('public.casino_story_act(%s, 0, ''trees'')', id));
  perform pg_temp.check(w->'last' = v->'last' and w->'run' = v->'run' and w->>'again' = 'true', 'the same step again, even with another choice: what already happened');
  -- the bridge's two halves are one leg; a win multiplies
  update public.casino_rounds set state = state || '{"scene": "bridge", "gear": ["rope", "dog"]}' where casino_rounds.id = (v->'run'->>'id')::bigint;
  perform pg_temp.check(pg_temp.aserr(P1, format('public.casino_story_act(%s, 1, ''plank'')', id)) like '%Pick a spot%' and pg_temp.aserr(P1, format('public.casino_story_act(%s, 1, ''plank'', 4)', id)) like '%Pick a spot%'
    and pg_temp.aserr(P1, format('public.casino_story_act(%s, 1, ''plank'', -1)', id)) like '%Pick a spot%', 'a plank that is there');
  v := pg_temp.force(P1, id, 'plank', 'win');
  perform pg_temp.check(v->'run'->>'scene' = 'bridge2' and v->'run'->>'leg' = '2' and v->'run'->>'holds' = '666' and v->'last'->'drawn' = '[0]' and v->'last'->>'pick' = '3', 'half way over: ' || v::text);
  v := pg_temp.force(P1, id, 'leap', 'win');
  perform pg_temp.check(v->'run'->>'leg' = '3' and v->'run'->>'holds' = '1481' and v->'run'->>'scene' in ('hide', 'dogs', 'swamp', 'trap'), 'and across: ' || v::text);
  -- gear: used up, picked up
  update public.casino_rounds set state = state || '{"scene": "cliffs"}' where casino_rounds.id = (v->'run'->>'id')::bigint;
  v := pg_temp.force(P1, id, 'rope', 'win');
  perform pg_temp.check(v->'run'->'gear' = '["dog"]', 'the rope is gone');
  update public.casino_rounds set state = state || '{"scene": "camp"}' where casino_rounds.id = (v->'run'->>'id')::bigint;
  v := pg_temp.force(P1, id, 'silver', 'win');
  perform pg_temp.check(v->'run'->'gear' = '["dog", "knife"]' and v->'run'->>'leg' = '5', 'a butter knife');
  -- the last leg is the lodge, and a win there ends it
  update public.casino_rounds set state = state || '{"scene": "overlook"}' where casino_rounds.id = (v->'run'->>'id')::bigint;
  v := pg_temp.force(P1, id, 'past', 'win');
  perform pg_temp.check(v->'run'->>'scene' = 'lodge' and v->'run'->>'leg' = '6' and jsonb_array_length(v->'run'->'options') = 4 and v->'run'->'options'->3->>'id' = 'pack', 'the lodge, with the dog');
  b1 := (v->'run'->'options'->3->'out'->0->>'holds')::bigint;
  v := pg_temp.force(P1, id, 'pack', 'win');
  perform pg_temp.check(v->'run' = 'null' and v->'done'->>'ending' = 'pack' and (v->'done'->>'payout')::bigint = b1 and (v->>'balance')::bigint = b0 - 1000 + b1 and public.casino_riding(P1) = 0
    and v->'done'->>'first' = 'true' and v->'done'->'endings'->'pack'->>'n' = '1', 'paid what the button said: ' || v::text);
  w := pg_temp.as(P1, format('public.casino_story_act(%s, %s, ''pack'')', id, v->'last'->>'step'));
  perform pg_temp.check(w->'done'->'payout' = v->'done'->'payout' and w->'balance' = v->'balance' and w->>'again' = 'true', 'asked again: the same end, paid once');
  w := pg_temp.as(P1, format('public.casino_story_leave(%s, %s)', id, 99));
  perform pg_temp.check(w->'balance' = v->'balance' and w->>'again' = 'true', 'and no leaving with it a second time');
  perform pg_temp.check((select count(*) from public.casino_ledger l where l.user_id = P1 and l.game = 'hunt') = 2, 'two rows: the bet and the pay');
  -- caught: nothing comes back
  v := pg_temp.as(P1, 'public.casino_story_bet(''hunt'', 100)'); id := (v->'run'->>'id')::bigint; b1 := (v->>'balance')::bigint;
  update public.casino_rounds set state = state || '{"twist": "calm"}' where casino_rounds.id = (v->'run'->>'id')::bigint;
  v := pg_temp.force(P1, id, 'picnic', 'caught');
  perform pg_temp.check(v->'done'->>'ending' = 'x-shore-picnic' and v->'done'->>'payout' = '0' and (v->>'balance')::bigint = b1 and v->'done'->'endings' ? 'x-shore-picnic', 'caught: ' || v::text);
  -- 6: leaving
  v := pg_temp.as(P1, 'public.casino_story_bet(''hunt'', 1000)'); id := (v->'run'->>'id')::bigint; b1 := (v->>'balance')::bigint;
  update public.casino_rounds set state = state || '{"twist": "calm"}' where casino_rounds.id = (v->'run'->>'id')::bigint;
  v := pg_temp.force(P1, id, 'picnic', 'win');
  perform pg_temp.check(v->'run'->'gear' = '["sandwich"]' and v->'run'->>'can_leave' = 'true', 'a sandwich');
  n0 := (v->'run'->>'holds')::bigint;
  perform pg_temp.check(pg_temp.aserr(P1, format('public.casino_story_leave(%s, 2)', id)) like '%not where you are%', 'leave: a step ahead');
  v := pg_temp.as(P1, format('public.casino_story_leave(%s, 1)', id));
  perform pg_temp.check(v->'done'->>'ending' = 'left' and (v->'done'->>'payout')::bigint = n0 and (v->>'balance')::bigint = b1 + n0, 'the boat pays what was held');
  v := pg_temp.as(P1, format('public.casino_story_leave(%s, 1)', id));
  perform pg_temp.check((v->>'balance')::bigint = b1 + n0, 'once');
  perform pg_temp.check(jsonb_path_exists(pg_temp.as(P1, 'public.casino_feed()'), '$[*] ? (@.game == "hunt" && @.net > 0)'), 'the feed says what was won over the bet');
  -- a choice for some nights only
  perform pg_temp.check((select count(*) = 1 and not bool_or(q->>'id' = 'picnic') from (select q from jsonb_array_elements(public.casino_story_options('hunt', '{"step": 0, "scene": "shore", "twist": "moon"}')) q where q->>'id' in ('sand', 'picnic')) z(q)), 'sand under a full moon, no picnic');
  -- the board and the shelf
  v := pg_temp.as(P1, 'public.casino_story_state()')->'hunt';
  perform pg_temp.check(jsonb_array_length(v->'board') = 1 and v->'board'->0->>'me' = 'true' and v->'board'->0->'last'->>'ending' = 'left' and v->>'name' is not null and v->'mine'->>'runs' = '3' and v->'mine'->>'escapes' = '2' and v->'mine'->>'finales' = '1' and v->'mine'->>'streak' = '1' and v->'mine'->>'best_streak' = '1'
    and v->'mine'->>'legs' = '6' and (select count(*) from jsonb_object_keys(v->'endings')) = 3, 'three runs, two of them out alive: ' || (v - 'run')::text);
  -- secrets: only there when the server says so
  v := pg_temp.as(P1, 'public.casino_story_bet(''hunt'', 100)'); id := (v->'run'->>'id')::bigint;
  update public.casino_rounds set state = state || '{"scene": "overlook", "signs": [], "step": 3, "leg": 3}' where casino_rounds.id = (v->'run'->>'id')::bigint;
  perform pg_temp.check(pg_temp.aserr(P1, format('public.casino_story_act(%s, 3, ''horse'')', id)) like '%can''t do that%', 'no horse today');
  update public.casino_rounds set state = state || '{"signs": ["horse"]}' where casino_rounds.id = (v->'run'->>'id')::bigint;
  v := pg_temp.force(P1, id, 'horse', 'win');
  perform pg_temp.check(v->'run'->>'scene' = 'ride' and v->'run'->>'leg' = '3', 'in the saddle, the same leg');
  v := pg_temp.force(P1, id, 'charge', 'win');
  perform pg_temp.check(v->'run'->>'scene' = 'lodge' and v->'run'->>'leg' = '6', 'straight to the last leg');
  v := pg_temp.force(P1, id, 'keys', 'caught');
  perform pg_temp.check((select count(*) from generate_series(1, 3000) where public.casino_story_signs('hunt', 'overlook') ? 'horse') between 630 and 870, 'a quarter of the time');
  -- off in the middle: finish it, no new one
  v := pg_temp.as(P1, 'public.casino_story_bet(''hunt'', 100)'); id := (v->'run'->>'id')::bigint;
  update public.casino_story_cfg set enabled = false, testers = '{}' where game = 'hunt';
  perform pg_temp.check((pg_temp.as(P1, 'public.casino_story_state()')->'hunt'->'run'->>'id')::bigint = id, 'off: a run in progress is still there');
  v := pg_temp.force(P1, id, 'trees', 'win'); v := pg_temp.as(P1, format('public.casino_story_leave(%s, 1)', id));
  perform pg_temp.check(v->'done'->>'ending' = 'left' and pg_temp.aserr(P1, 'public.casino_story_bet(''hunt'', 100)') like '%closed for now%', 'and can be finished');
  -- no boosts: a Diamond in Vegas gets the same pay
  update public.casino_story_cfg set enabled = true, testers = array[P1, P2] where game = 'hunt';
  perform pg_temp.check(public.casino_diamond_bonus(P1, 'hunt', 100000, '{"bet": 100}') = 0, 'no per-player odds');
end $$;

-- 8: two taps at the same moment (dblink): one bet, one draw, one pay
do $$
declare c text := format('dbname=%s port=%s host=%s user=postgres', current_database(), current_setting('port'), split_part(current_setting('unix_socket_directories'), ',', 1));
        a jsonb; b jsonb; i int; n int; id bigint; st int; calls text[]; q text;
begin
  perform dblink_connect('a', c); perform dblink_connect('b', c);
  perform dblink_exec(x, 'set request.jwt.claim.sub = ''44444444-4444-4444-4444-444444444444''') from unnest(array['a', 'b']) x;
  for i in 1 .. 25 loop
    calls := array['select public.casino_story_bet(''hunt'', 100)::text'];
    for n in 1 .. 12 loop
      q := calls[1];
      perform dblink_send_query('a', q); perform dblink_send_query('b', q);
      select r::jsonb into a from dblink_get_result('a') t(r text); select r::jsonb into b from dblink_get_result('b') t(r text);
      perform * from dblink_get_result('a') t(r text); perform * from dblink_get_result('b') t(r text);
      if (a - 'again') is distinct from (b - 'again') or (a ? 'again') = (b ? 'again') then raise exception 'FAIL: two taps, two stories: % / %', a, b; end if;
      exit when a->'run' = 'null';
      id := (a->'run'->>'id')::bigint; st := (a->'run'->>'step')::int;
      calls := array[case when st >= 3 then format('select public.casino_story_leave(%s, %s)::text', id, st) else format('select public.casino_story_act(%s, %s, %L, 0)::text', id, st, a->'run'->'options'->0->>'id') end];
    end loop;
  end loop;
  perform dblink_disconnect('a'); perform dblink_disconnect('b');
end $$;
do $$ declare u uuid := '44444444-4444-4444-4444-444444444444'; begin
  perform pg_temp.check((select count(*) from public.casino_ledger where user_id = u and game = 'hunt' and delta < 0) = 25, 'one bet each');
  perform pg_temp.check((select 10000 + sum(delta) from public.casino_ledger where user_id = u and game = 'hunt') = (select balance from public.casino_wallets where user_id = u), 'and it adds up');
  perform pg_temp.check((select count(*) from public.casino_results where user_id = u and game = 'hunt') = 25, 'one ending each');
end $$;
