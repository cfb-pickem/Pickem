-- The store's Featured deck (20261231110000): what a tap does, what it can't do, and what the page hears. Run: tools/casino/run.sh store_featured
create or replace function pg_temp.check(cond boolean, what text) returns void language plpgsql as $$
begin if cond is distinct from true then raise exception 'FAIL: %', what; end if; end $$;
create or replace function pg_temp.as(u uuid, call text) returns jsonb language plpgsql as $$
declare r jsonb;
begin
  perform casino_test.as_user(u); set local role authenticated;
  begin execute 'select to_jsonb(' || call || ')' into r; exception when others then r := jsonb_build_object('err', sqlerrm); end;
  reset role; return r;
end $$;
create or replace function pg_temp.tap(u uuid, item text, kind text default 'open') returns void language plpgsql as $$
begin perform pg_temp.check(pg_temp.as(u, format('public.casino_store_tap(%L, %L)', item, kind))->'err' is null, 'a tap never fails'); end $$;
create or replace function pg_temp.heat(i text) returns numeric language sql as $$
  select round(sum(casino_store_heat(heat, at, now()))::numeric, 2) from casino_store_taps where item = i and counts $$;
create or replace function pg_temp.liked(u uuid) returns text language sql as $$ select array_to_string(array(select jsonb_array_elements_text(pg_temp.as(u, 'public.casino_store_shown()')->'liked')), ' ') $$;

do $$
declare p uuid[]; u uuid; n int; r jsonb; boss uuid := '00000000-0000-0000-0000-00000000fe01'; test_ uuid := '00000000-0000-0000-0000-00000000fe02'; peek uuid := '00000000-0000-0000-0000-00000000fe03';
begin
  for n in 1..6 loop u := ('00000000-0000-0000-0000-00000000fd0' || n)::uuid; insert into auth.users (id) values (u); insert into teams (team_id, team_name, user_id) values (7100 + n, 'Buyer ' || n, u); p := p || u; end loop;
  insert into auth.users (id) values (boss), (test_), (peek);
  insert into teams (team_id, team_name, user_id, commissioner) values (7110, 'The Boss', boss, true), (7111, 'zz Casino Test 1', test_, false), (7112, 'Peeker', peek, false);
  insert into casino_lounge_passes (user_id, kind) values (peek, 'preview');
  perform casino_store_put((select jsonb_agg(jsonb_build_object('id', x, 'sort', 1, 'name', x, 'blurb', 'x', 'price', '$1', 'url', 'https://x.test/', 'img', 'https://x.test/')) from unnest(array['mug', 'hat', 'rug', 'tee']) x), false);

  -- hidden: a player hears nothing and leaves nothing, a preview is written down and never counts
  perform pg_temp.tap(p[1], 'mug'); perform pg_temp.check(pg_temp.as(p[1], 'public.casino_store_shown()') is null and not exists (select 1 from casino_store_taps), 'hidden from a player');
  perform pg_temp.tap(peek, 'mug'); perform pg_temp.check((select count(*) = 1 and not bool_or(counts) from casino_store_taps) and pg_temp.liked(peek) = '', 'a preview: recorded, not counted');
  update casino_lounge_cfg set store = true;
  perform pg_temp.tap(peek, 'mug'); perform pg_temp.tap(boss, 'mug'); perform pg_temp.tap(test_, 'mug');
  perform pg_temp.check((select count(*) = 3 and not bool_or(counts) from casino_store_taps) and pg_temp.liked(p[1]) = '', 'open: the boss, his preview and a test player still don''t count');
  r := pg_temp.as(p[1], 'public.casino_store_shown()'); perform pg_temp.check(r = '{"liked": [], "popular": [], "pins": [], "hide": []}', 'nobody yet: ' || r::text);

  -- interest moves it up; one person can't take over
  perform pg_temp.tap(p[1], 'hat', 'look'); perform pg_temp.check(pg_temp.liked(p[1]) = '', 'one closer look isn''t enough');
  for n in 1..50 loop perform pg_temp.tap(p[1], 'mug'); end loop;
  perform pg_temp.check(pg_temp.heat('mug') = 4 and pg_temp.liked(p[2]) = 'mug', 'fifty taps by one: 4, no more');
  perform pg_temp.tap(p[2], 'hat'); perform pg_temp.tap(p[3], 'hat');
  perform pg_temp.check(pg_temp.heat('hat') = 7 and pg_temp.liked(p[1]) = 'hat mug', 'two people who tapped once beat him');
  perform pg_temp.check(pg_temp.as(p[1], 'public.casino_store_shown()')->'popular' = '["hat"]', 'three people: popular. One, however keen: not');
  perform pg_temp.tap(p[4], 'rug', 'deck'); perform pg_temp.check(pg_temp.heat('rug') = 2, 'from the deck counts for less');

  -- it fades: half a week later by half, and new interest passes old
  update casino_store_taps set at = at - interval '7 days'; perform pg_temp.check(pg_temp.heat('hat') = 3.5 and pg_temp.heat('mug') = 2, 'half after a week');
  perform pg_temp.check(pg_temp.as(p[1], 'public.casino_store_shown()')->'popular' = '["hat"]' is not true, 'and not popular any more');
  perform pg_temp.tap(p[5], 'tee'); perform pg_temp.tap(p[6], 'tee'); perform pg_temp.check(pg_temp.liked(p[1]) = 'tee hat mug', 'this week''s passes last week''s: ' || pg_temp.liked(p[1]));
  update casino_store_taps set at = at - interval '40 days'; perform pg_temp.check(pg_temp.liked(p[1]) = '', 'and all of it goes in the end');
  perform pg_temp.tap(p[1], 'mug'); perform pg_temp.check(pg_temp.heat('mug') between 3 and 3.1, 'a tap starts from what''s left');

  -- nonsense, outsiders, and nothing that says who
  select count(*) into n from casino_store_taps; perform pg_temp.tap(p[1], 'nope'); perform pg_temp.tap(p[1], 'rug', 'buy'); perform pg_temp.tap(null, 'rug'); perform pg_temp.tap('00000000-0000-0000-0000-00000000dead', 'rug');
  perform pg_temp.check((select count(*) = n from casino_store_taps), 'nothing written for those');
  perform pg_temp.check((select count(distinct who) = count(*) from casino_store_taps) and not exists (select 1 from casino_store_taps t, teams m where t.who like '%' || m.user_id || '%'), 'no two rows look like the same person, and no row names one');
  perform pg_temp.check((select string_agg(k, ' ' order by k) from jsonb_object_keys(pg_temp.as(p[1], 'public.casino_store_shown()')) k) = 'hide liked pins popular', 'the page gets an order, not numbers');

  -- off, pins, and when an item came in
  update casino_store_show set learn = false, pins = '{rug}', hide = '{tee}'; perform pg_temp.tap(p[2], 'mug');
  perform pg_temp.check((select count(*) = n from casino_store_taps) and pg_temp.as(p[1], 'public.casino_store_shown()') = '{"liked": [], "popular": [], "pins": ["rug"], "hide": ["tee"]}', 'learning off: pins still work');
  perform pg_temp.check((select bool_and(since is not null) from casino_store_items), 'new items are dated');
  update casino_store_items set since = '2026-01-01' where id = 'mug';
  perform casino_store_put((select jsonb_agg(to_jsonb(i) - 'since') from casino_store_items i), false); perform pg_temp.check((select since = '2026-01-01' from casino_store_items where id = 'mug'), 'and keep their date when the store is updated');
  perform pg_temp.check(pg_temp.as(p[1], 'public.casino_store()')->'items'->0 ? 'since', 'the page can see it');
end $$;

-- who may call what, and the other house
do $$
declare s text; r text;
begin
  foreach s in array array['casino_store_heat(real,timestamptz,timestamptz)', 'casino_store_who(uuid,text)', 'casino_store_since()', 'casino_store_tap(text,text)', 'casino_store_shown()'] loop
    foreach r in array array['anon', 'authenticated', 'service_role'] loop
      perform pg_temp.check(has_function_privilege(r, 'public.' || s, 'execute') = (r = 'authenticated' and s ~ '_(tap|shown)'), r || ': ' || s);
    end loop;
  end loop;
  foreach s in array array['casino_store_taps', 'casino_store_show'] loop
    perform pg_temp.check((select relrowsecurity from pg_class where oid = ('public.' || s)::regclass) and not has_table_privilege('anon', 'public.' || s, 'select,insert,update,delete') and not has_table_privilege('authenticated', 'public.' || s, 'select,insert,update,delete'), 'closed: ' || s);
  end loop;
  update casino_home set here = false;
  perform pg_temp.check(pg_temp.as('00000000-0000-0000-0000-00000000fd01', 'public.casino_store_shown()')->>'err' ~ 'moved' and pg_temp.as('00000000-0000-0000-0000-00000000fd01', 'public.casino_store_tap(''mug'', ''open'')')->>'err' ~ 'moved', 'moved: the page asks the other side');
end $$;
select 'store_featured: all passed';
