-- Picky's Ten (20261227000000). Run: tools/casino/run.sh ten
--   1. off = nothing: the page hears on:false, no bet goes in
--   2. everybody gets the same cards; what I do never changes the dealer's
--   3. one try a day, bets inside the limits, one hand at a time, only legal moves
--   4. points add up on every path, and no wallet or ledger row ever moves
--   5. nobody sees the others, the hole card or a card to come before their own ten are done
--   6. the board: places, ties, yesterday's winner; an unfinished run doesn't count
--   7. two taps at once count once (dblink); only the page's three functions are callable
create extension if not exists dblink;
create or replace function pg_temp.check(cond boolean, what text) returns void language plpgsql as $$
begin if cond is distinct from true then raise exception 'FAIL: %', what; end if; end $$;
create or replace function pg_temp.err(call text) returns text language plpgsql as $$
begin execute 'select ' || call; return null; exception when others then return sqlerrm; end $$;
create or replace function pg_temp.as(u uuid, call text) returns jsonb language plpgsql as $$
declare r jsonb; begin
  perform casino_test.as_user(u); set local role authenticated;
  execute 'select ' || call into r; reset role; return r;
exception when others then reset role; raise; end $$;
create or replace function pg_temp.aserr(u uuid, call text) returns text language plpgsql as $$
begin perform pg_temp.as(u, call); return null; exception when others then return sqlerrm; end $$;
-- Play the hand in front of u: hit under p_to, else stand.
create or replace function pg_temp.play(u uuid, p_to int) returns jsonb language plpgsql as $$
declare v jsonb := pg_temp.as(u, 'public.casino_wall()')->'ten'; begin
  while v->'me'->'live' <> 'null'::jsonb loop
    v := pg_temp.as(u, format('public.casino_ten_act(%L)', case when (v->'me'->'live'->'hands'->(v->'me'->'live'->>'active')::int->>'total')::int < p_to then 'hit' else 'stand' end));
  end loop; return v; end $$;


do $$
declare L uuid := '11111111-1111-1111-1111-111111111111'; L2 uuid := '44444444-4444-4444-4444-444444444444'; P uuid := '22222222-2222-2222-2222-222222222222';
        NT uuid := '33333333-3333-3333-3333-333333333333'; v jsonb; w jsonb; b0 bigint; n0 bigint; i int; h jsonb; s jsonb; k int; tot bigint; d date;
begin
  perform pg_temp.as(x, 'public.casino_enter()') from unnest(array[L, L2, P]) x;
  -- 1
  perform pg_temp.check(pg_temp.as(L, 'public.casino_wall()')->'ten' = '{"on": false}', 'off: the page hears so');
  perform pg_temp.check(pg_temp.aserr(L, 'public.casino_ten_bet(100)') like '%off for now%', 'off: no bet');
  update public.casino_fun_cfg set enabled = true where part = 'ten';
  perform pg_temp.check(pg_temp.aserr(NT, 'public.casino_ten_bet(100)') like '%league members only%', 'the usual door');
  select balance into b0 from public.casino_wallets where user_id = L; select count(*) into n0 from public.casino_ledger;
  d := public.casino_ten_day();
  -- stacked: hand 1 = 8,8 v 6 (hole 10); my pile 3,10,10,2...  dealer's pile next 10 (busts)
  perform public.casino_ten_shoes(d);
  update public.casino_ten_days set shoes = jsonb_set(shoes, '{0}', '{"p": [7, 20, 2, 9, 9, 10, 1, 1, 1, 1], "d": [5, 9, 22, 1, 1]}') where day = d;
  update public.casino_ten_days set shoes = jsonb_set(shoes, '{1}', '{"p": [0, 9, 2, 9, 9], "d": [5, 9, 22, 1, 1]}') where day = d;         -- my blackjack
  update public.casino_ten_days set shoes = jsonb_set(shoes, '{2}', '{"p": [9, 9, 2, 9, 9], "d": [0, 9, 22, 1, 1]}') where day = d;         -- dealer's blackjack
  update public.casino_ten_days set shoes = jsonb_set(shoes, '{3}', '{"p": [4, 5, 9, 9, 9], "d": [9, 9, 22, 1, 1]}') where day = d;         -- 11 v 20: double to 21
  -- 3
  perform pg_temp.check(pg_temp.aserr(L, 'public.casino_ten_bet(49)') like '%Bet 50 to 500%', 'under the minimum');
  perform pg_temp.check(pg_temp.aserr(L, 'public.casino_ten_bet(501)') like '%Bet 50 to 500%', 'over the maximum');
  perform pg_temp.check(pg_temp.aserr(L, 'public.casino_ten_bet(null)') like '%Bet 50 to 500%', 'no bet');
  perform pg_temp.check(pg_temp.aserr(L, 'public.casino_ten_act(''hit'')') like '%No hand%', 'no hand yet');
  v := pg_temp.as(L, 'public.casino_ten_bet(200)');
  perform pg_temp.check((v->'me'->>'stack')::int = 800 and (v->'me'->>'hand_no')::int = 1, 'stake out');
  -- 5: only the upcard, no piles, no board
  perform pg_temp.check(v->'me'->'live'->'dealer' = '[5]' and position('shoes' in v::text) = 0 and not v ? 'board', 'hole card hidden: ' || v::text);
  perform pg_temp.check(pg_temp.aserr(L, 'public.casino_ten_bet(100)') like '%Finish this hand%', 'one hand at a time');
  perform pg_temp.check(pg_temp.aserr(L, 'public.casino_ten_act(''surrender'')') like '%can''t do that%' and pg_temp.aserr(L, 'public.casino_ten_act(null)') like '%can''t do that%', 'only the moves on the table');
  v := pg_temp.as(L, 'public.casino_ten_act(''split'')');
  perform pg_temp.check(v->'me'->'live'->'hands'->0->'cards' = '[7, 2]' and v->'me'->'live'->'hands'->1->'cards' = '[20, 9]' and (v->'me'->>'stack')::int = 600, 'split draws: ' || (v->'me')::text);
  v := pg_temp.as(L, 'public.casino_ten_act(''double'')');                            -- 11 doubled: 21
  perform pg_temp.check((v->'me'->>'stack')::int = 400 and (v->'me'->'live'->>'active')::int = 1, 'double after split');
  v := pg_temp.as(L, 'public.casino_ten_act(''stand'')');                             -- dealer 6+10+10 busts: 800 + 400 back
  perform pg_temp.check((v->'me'->>'stack')::int = 1600 and (v->'me'->'log'->0->>'net')::int = 600 and v->'me'->'live' = 'null', 'split hand paid: ' || (v->'me')::text);
  v := pg_temp.as(L, 'public.casino_ten_bet(101)');
  perform pg_temp.check((v->'me'->>'stack')::int = 1600 + 151 and v->'me'->'log'->1->'hands'->0->>'result' = 'blackjack', 'blackjack pays 3 to 2, on the spot');
  v := pg_temp.as(L, 'public.casino_ten_bet(500)');
  perform pg_temp.check((v->'me'->>'stack')::int = 1251 and v->'me'->'log'->2->'hands'->0->>'result' = 'lose', 'dealer''s blackjack ends it on the deal');
  perform pg_temp.as(L, 'public.casino_ten_bet(500)');
  v := pg_temp.as(L, 'public.casino_ten_act(''double'')');
  perform pg_temp.check((v->'me'->>'stack')::int = 2251 and (v->'me'->'log'->3->'hands'->0->>'total')::int = 21, 'double');
  for i in 5 .. 10 loop perform pg_temp.as(L, 'public.casino_ten_bet(50)'); v := pg_temp.play(L, 17); end loop;
  perform pg_temp.check((v->'me'->>'done')::boolean and jsonb_array_length(v->'me'->'log') = 10 and jsonb_array_length(v->'board') = 1, 'ten hands and done');
  perform pg_temp.check(pg_temp.aserr(L, 'public.casino_ten_bet(50)') like '%You played today%', 'one try a day');
  -- 2 + 4: another player hits like mad: same first cards, same upcard, and the dealer's cards agree as far as both were dealt
  for i in 1 .. 10 loop
    exit when (pg_temp.as(L2, 'public.casino_wall()')#>>'{ten,me,done}')::boolean;
    perform pg_temp.as(L2, 'public.casino_ten_bet(50)'); w := pg_temp.play(L2, 21);
    perform pg_temp.check(i = 10 or (w->'me'->>'done')::boolean or not w ? 'board', 'the others stay hidden until I''m done');
  end loop;
  for i in 0 .. jsonb_array_length(w->'me'->'log') - 1 loop
    select jsonb_array_length(least(v->'me'->'log'->i->'dealer', w->'me'->'log'->i->'dealer')) into k;
    k := least(jsonb_array_length(v->'me'->'log'->i->'dealer'), jsonb_array_length(w->'me'->'log'->i->'dealer'));
    perform pg_temp.check((select jsonb_agg(x order by n) from jsonb_array_elements(v->'me'->'log'->i->'dealer') with ordinality q(x, n) where n <= k)
      = (select jsonb_agg(x order by n) from jsonb_array_elements(w->'me'->'log'->i->'dealer') with ordinality q(x, n) where n <= k), 'same dealer cards, hand ' || i + 1);
  end loop;
  perform pg_temp.check((select bool_and((r.stack) = 1000 + (select sum((x->>'net')::bigint) from jsonb_array_elements(r.log) x)) from public.casino_ten_runs r), 'points add up');
  perform pg_temp.check((select count(*) from public.casino_ledger) = n0 and (select balance from public.casino_wallets where user_id = L) = b0, 'no chips moved');
  -- 6: P plays three hands and leaves
  for i in 1 .. 3 loop perform pg_temp.as(P, 'public.casino_ten_bet(50)'); perform pg_temp.play(P, 12); end loop;
  update public.casino_ten_runs set stack = 5000 where user_id = P;
  v := pg_temp.as(L, 'public.casino_wall()')->'ten';
  perform pg_temp.check((v->>'finished')::int = 2 and jsonb_array_length(v->'board') = 2 and v->'board'->0->>'name' = public.casino_name(L), 'unfinished stays off the board: ' || (v->'board')::text);
  update public.casino_ten_days set day = day where day = d;
  insert into public.casino_ten_days (day, shoes) select d - 1, shoes from public.casino_ten_days where day = d;
  update public.casino_ten_runs set day = d - 1, stack = 1234 where day = d and finished_at is not null;
  v := pg_temp.as(L2, 'public.casino_wall()')->'ten';
  perform pg_temp.check(jsonb_array_length(v->'last'->'winners') = 2 and (v->'last'->>'yesterday')::boolean and (v->'last'->>'score')::int = 1234 and (v->'last'->>'my_place')::int = 1 and not v ? 'me', 'a tie: two names');
end $$;

-- the odds are an ordinary shoe's: every card as likely in both piles (chi-square on 60 days of piles, 51 degrees of freedom, 99.99% = 98)
do $$ declare x numeric; i int; begin
  for i in 1 .. 60 loop perform public.casino_ten_shoes(date '2030-01-01' + i); end loop;
  with c as (select e::int as card, count(*) n from public.casino_ten_days t, jsonb_array_elements(t.shoes) s, jsonb_array_elements_text((s->'p') || (s->'d')) e where t.day > '2030-01-01' group by 1),
       m as (select avg(n) a from c) select sum((n - a) ^ 2 / a) into x from c, m;
  perform pg_temp.check((select count(distinct e) from public.casino_ten_days t, jsonb_array_elements(t.shoes) s, jsonb_array_elements_text(s->'d') e where t.day > '2030-01-01') = 52 and x < 98, 'even cards: ' || x);
end $$;

-- 7
do $$ declare a text; b text; c text := format('host=%s port=%s dbname=%s user=postgres', split_part(current_setting('unix_socket_directories'), ',', 1), current_setting('port'), current_database()); begin
  perform dblink_connect('a', c); perform dblink_connect('b', c);
  perform dblink_exec(x, 'set request.jwt.claim.sub = ''11111111-1111-1111-1111-111111111111''') from unnest(array['a', 'b']) x;
  perform dblink_send_query('a', 'select public.casino_ten_bet(50)::text'); perform dblink_send_query('b', 'select public.casino_ten_bet(50)::text');
  begin select * into a from dblink_get_result('a') q(r text); exception when others then a := sqlerrm; end;
  begin select * into b from dblink_get_result('b') q(r text); exception when others then b := sqlerrm; end;
end $$;
select pg_temp.check((select stack + coalesce((live->'hands'->0->>'bet')::int, 0) = 1000 + coalesce((log->0->>'net')::int, 0) + coalesce((log->1->>'net')::int, 0) and hand_no = jsonb_array_length(log) + (live is not null)::int
  from public.casino_ten_runs where day = public.casino_ten_day() and user_id = '11111111-1111-1111-1111-111111111111'), 'a double tap is one bet');
select pg_temp.check((select array_agg(p.proname::text order by p.proname) from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname ~ '^casino_(ten_.*|wall|records_.*|record_.*|fun_on|week)$'
  and (has_function_privilege('authenticated', p.oid, 'execute') or has_function_privilege('anon', p.oid, 'execute'))) = array['casino_ten_act', 'casino_ten_bet', 'casino_wall'], 'only the page''s three');
select pg_temp.check(not has_function_privilege('anon', 'public.casino_wall()', 'execute') and not has_table_privilege('authenticated', 'public.casino_ten_days', 'select'), 'signed out: nothing; the cards: nobody');
