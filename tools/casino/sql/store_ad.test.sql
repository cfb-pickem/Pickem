-- The ad for Picky's Store where the Punishment was (20261231120000). Run: tools/casino/run.sh store_ad
--   1. store closed: the wife version's own rules, no ad, and no play is counted for later
--   2. the store opens: everybody from zero. 30 minutes in all, over two visits and another day; idle time doesn't count
--   3. once whichever tab asks, again after 30 more, and it waits for a hand
--   4. the sixth refill still brings one, starts the clock over, and never comes on top of another (nor the other way round)
--   5. a preview pass gets it before that; off ad: the wife version is back
--   6. what was shown is remembered, latest first; only for things on sale; no chips move; who may call what
create or replace function pg_temp.check(cond boolean, what text) returns void language plpgsql as $$
begin if cond is distinct from true then raise exception 'FAIL: %', what; end if; end $$;
create or replace function pg_temp.as(u uuid, call text) returns jsonb language plpgsql as $$
declare r jsonb; begin
  perform casino_test.as_user(u); set local role authenticated;
  execute 'select to_jsonb(' || call || ')' into r; reset role; return r;
exception when others then reset role; raise; end $$;
create or replace function pg_temp.due(u uuid) returns boolean language sql as $$ select (pg_temp.as(u, 'public.casino_status()')->'diamond'->>'punish')::boolean $$;
create or replace function pg_temp.take(u uuid) returns text language sql as $$ select pg_temp.as(u, 'public.casino_punish_take()') #>> '{}' $$;
create or replace function pg_temp.bet(u uuid) returns void language sql as $$
  insert into public.casino_ledger (user_id, game, delta, balance_after, note, created_at) values (u, 'slots', -1, 100, '{"bet": 1}', now()) $$;
-- time goes by for this player: everything the clock has is that much older
create or replace function pg_temp.later(u uuid, m numeric) returns void language sql as $$
  update public.casino_play_streaks set started_at = started_at - m * interval '1 minute', last_at = last_at - m * interval '1 minute', ad_at = ad_at - m * interval '1 minute', shown_at = shown_at - m * interval '1 minute' where user_id = u $$;
-- a bet now, then one every minute for m minutes
create or replace function pg_temp.play(u uuid, m int) returns void language plpgsql as $$
begin perform pg_temp.bet(u); for i in 1 .. m loop perform pg_temp.later(u, 1); perform pg_temp.bet(u); end loop; end $$;
create or replace function pg_temp.mins(u uuid) returns numeric language sql as $$ select round((ad_secs / 60)::numeric, 1) from public.casino_play_streaks where user_id = u $$;

do $$
declare A uuid := '11111111-1111-1111-1111-111111111111'; B uuid := '44444444-4444-4444-4444-444444444444'; r jsonb; t bigint; s bigint; bal bigint;
begin
  perform pg_temp.as(x, 'public.casino_enter()') from unnest(array[A, B]) x;
  perform casino_store_put((select jsonb_agg(jsonb_build_object('id', x, 'sort', 1, 'name', x, 'blurb', 'x', 'price', '$1', 'url', 'https://x.test/', 'img', 'https://x.test/')) from unnest(array['zip', 'mug', 'tee']) x), false);
  update public.casino_extras_cfg set enabled = (part in ('punish', 'ad'));
  select balance into bal from public.casino_wallets where user_id = A;
  -- 1
  perform pg_temp.play(A, 29); perform pg_temp.check(not pg_temp.due(A), '1: 29 straight: nothing');
  perform pg_temp.play(A, 1); perform pg_temp.check(pg_temp.due(A) and pg_temp.as(A, 'public.casino_pitch()') is null, '1: closed, half an hour straight: due, and no ad');
  perform pg_temp.check(pg_temp.take(A) = 'long' and pg_temp.mins(A) = 0, '1: the wife version, and nothing counted for later');
  perform pg_temp.play(A, 45); perform pg_temp.check(not pg_temp.due(A) and pg_temp.mins(A) = 0, '1: once a day, as before');
  -- 2. somebody in the middle of a visit when it opens
  perform pg_temp.play(B, 20); update public.casino_play_streaks set ad_secs = 1700 where user_id = B;
  update public.casino_lounge_cfg set store = true;
  perform pg_temp.check((select bool_and(ad_secs = 0 and last_at is null and started_at is null) from public.casino_play_streaks), '2: everybody from zero');
  update public.casino_lounge_cfg set store = true; 
  perform pg_temp.play(A, 1); perform pg_temp.check(pg_temp.mins(A) = 1 and not pg_temp.due(A), '2: no backlog');
  perform pg_temp.play(A, 17); perform pg_temp.check(pg_temp.mins(A) = 18, '2: the first visit: 18');
  perform pg_temp.later(A, 5.1); perform pg_temp.bet(A); perform pg_temp.check(pg_temp.mins(A) = 18, '2: a break is not play');
  perform pg_temp.later(A, 1500); perform pg_temp.play(A, 11); perform pg_temp.check(pg_temp.mins(A) = 29 and not pg_temp.due(A) and pg_temp.take(A) is null, '2: the next day: 29 in all, not yet');
  update public.casino_lounge_cfg set store = true; perform pg_temp.check(pg_temp.mins(A) = 29, '2: open stays open: nobody starts over');
  perform pg_temp.play(A, 1); perform pg_temp.check(pg_temp.due(A), '2: 30 in all, over two visits');
  perform pg_temp.later(A, 6); perform pg_temp.check(not pg_temp.due(A), '2: not while they aren''t playing'); perform pg_temp.bet(A); perform pg_temp.check(pg_temp.due(A), '2: at the next bet');
  -- 3
  insert into public.casino_tables (game, private, max_seats) values ('blackjack', true, 1) returning id into t;
  insert into public.casino_seats (table_id, seat, game, user_id, name, riding) values (t, 1, 'blackjack', A, 'A', 100) returning id into s;
  perform pg_temp.check(not pg_temp.due(A) and pg_temp.take(A) is null, '3: a hand is open');
  update public.casino_seats set left_at = now(), riding = 0 where id = s;
  perform pg_temp.check(pg_temp.take(A) = 'total' and pg_temp.take(A) is null and not pg_temp.due(A) and pg_temp.mins(A) = 0, '3: once');
  perform pg_temp.play(A, 29); perform pg_temp.check(not pg_temp.due(A), '3: 59 in all: quiet'); perform pg_temp.play(A, 1);
  perform pg_temp.check(pg_temp.take(A) = 'total', '3: 60: again, the same day');
  -- 4
  insert into public.casino_broke_nights (user_id, night, refills) values (A, public.casino_night(), 6);
  perform pg_temp.check(not pg_temp.due(A) and pg_temp.take(A) is null, '4: broke right after an ad: not on top of it');
  perform pg_temp.play(A, 9); perform pg_temp.check(not pg_temp.due(A), '4: nor nine minutes later'); perform pg_temp.play(A, 2);
  update public.casino_play_streaks set ad_secs = 1790 where user_id = A;
  perform pg_temp.check(pg_temp.take(A) = 'broke' and pg_temp.take(A) is null and pg_temp.mins(A) = 0, '4: then once, and the half hour starts over');
  perform pg_temp.play(A, 29); perform pg_temp.check(not pg_temp.due(A), '4: nothing right after a broke one'); perform pg_temp.play(A, 1); perform pg_temp.check(pg_temp.take(A) = 'total', '4: 30 minutes after it');
  insert into public.casino_broke_nights (user_id, night, refills) values (B, public.casino_night(), 6);
  perform pg_temp.check(pg_temp.take(B) = 'broke', '4: somebody else''s sixth'); perform pg_temp.check((select ad_at is not null from public.casino_play_streaks where user_id = B), '4: the sixth refill, somebody else');
  -- 6
  perform pg_temp.as(A, 'public.casino_pitch_seen(''zip'')'); perform pg_temp.as(A, 'public.casino_pitch_seen(''mug'')'); perform pg_temp.as(A, 'public.casino_pitch_seen(''zip'')'); perform pg_temp.as(A, 'public.casino_pitch_seen(''nope'')');
  r := pg_temp.as(A, 'public.casino_pitch()');
  perform pg_temp.check(r->'seen' = '["zip", "mug"]' and jsonb_array_length(r->'items') = 3 and r->'shown'->'liked' = '[]' and not (r->>'preview')::boolean, '6: ' || r::text);
  perform pg_temp.check(pg_temp.as(B, 'public.casino_pitch()')->'seen' = '[]', '6: nobody else''s');
  perform pg_temp.check((select balance = bal from public.casino_wallets where user_id = A), '6: no chips moved');
  -- 5
  update public.casino_lounge_cfg set store = false; insert into public.casino_lounge_passes (user_id, kind) values (B, 'preview');
  update public.casino_play_streaks set ad_at = null, shown_at = null, started_at = null, last_at = null, ad_secs = 0;
  perform pg_temp.play(A, 31); perform pg_temp.play(B, 31);
  perform pg_temp.check(pg_temp.take(A) = 'long' and pg_temp.as(A, 'public.casino_pitch()') is null, '5: closed again: the wife version');
  perform pg_temp.check((pg_temp.as(B, 'public.casino_pitch()')->>'preview')::boolean and pg_temp.take(B) = 'total', '5: a preview gets the ad');
  update public.casino_extras_cfg set enabled = false where part = 'ad'; update public.casino_play_streaks set started_at = now() - interval '31 minutes', last_at = now() where user_id = B;
  perform pg_temp.check(pg_temp.take(B) = 'long' and pg_temp.as(B, 'public.casino_pitch()') is null, '5: off ad: the wife version, in the store''s place too');
  update public.casino_extras_cfg set enabled = (part = 'ad'); update public.casino_play_streaks set ad_secs = 9999, last_at = now(), ad_at = null where user_id = B;
  perform pg_temp.check(not pg_temp.due(B), '5: off punish: neither');
  perform pg_temp.check((select array_agg(p.proname::text order by p.proname::text) from pg_proc p where p.proname in ('casino_ad_on', 'casino_ad_every', 'casino_ad_gap', 'casino_ad_zero_trg', 'casino_play_mark', 'casino_punish_why', 'casino_punish_take', 'casino_pitch', 'casino_pitch_seen')
      and has_function_privilege('authenticated', p.oid, 'execute')) = '{casino_pitch,casino_pitch_seen,casino_punish_take}' and not has_function_privilege('anon', 'public.casino_pitch()', 'execute'), '6: grants');
end $$;
