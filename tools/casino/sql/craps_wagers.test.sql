-- A craps wager the page never sends: every one is refused, or plays as the plain bet it is.
-- 12-23: a wager with no amount made the whole roll's debit NULL (free chips of any size),
-- and a Don't Come with a "num" went down already sitting on that number.
set role authenticated;
select casino_test.as_user('11111111-1111-1111-1111-111111111111');
select public.casino_enter();
do $$
declare w jsonb; b0 bigint := (public.casino_status()->>'balance')::bigint; msg text; n int := 0;
begin
  foreach w in array array[
    '[{"kind":"field","amount":1000000},{"kind":"yo"}]', '[{"kind":"field"}]',
    '[{"kind":"field","amount":100},{"kind":"yo","amount":null}]', '[{"kind":"field","amount":100},{"kind":"yo","amount":"5"}]',
    '[{"kind":"field","amount":-5}]', '[{"kind":"field","amount":1.5}]', '[{"kind":"field","amount":0}]',
    '[{"kind":"field","amount":[1]}]', '[{"kind":"field","amount":1e3}, {"kind":"yo","amount":true}]',
    '[{"amount":5}]', '[{"kind":null,"amount":5}]', '[null]', '[[]]', '["field"]', '{"kind":"field","amount":5}'
  ]::jsonb[] loop
    begin
      perform public.casino_craps_roll(w); msg := 'accepted';
    exception when sqlstate 'P0001' then msg := sqlerrm; end;
    if msg = 'accepted' then raise exception 'craps took %', w; end if;
    if (public.casino_status()->>'balance')::bigint <> b0 then raise exception 'balance moved on %', w; end if;
    n := n + 1;
  end loop;
  if n <> 15 then raise exception 'ran % of 15', n; end if;
end $$;
reset role;
-- The line and come bets have no number of their own until the dice give them one.
do $$
declare s jsonb; k text;
begin
  foreach k in array array['come', 'dcome'] loop
    s := public.casino_craps_add('{"point": 6, "bets": []}', jsonb_build_object('kind', k, 'amount', 50, 'num', 4));
    if s->'bets'->0->'n' <> 'null'::jsonb then raise exception '% went down on a number: %', k, s; end if;
    s := public.casino_craps_add(s, jsonb_build_object('kind', k, 'amount', 25));
    if jsonb_array_length(s->'bets') <> 1 or s->'bets'->0->>'a' <> '75' then raise exception '% did not stack: %', k, s; end if;
  end loop;
  foreach k in array array['pass', 'dont'] loop
    s := public.casino_craps_add('{"point": null, "bets": []}', jsonb_build_object('kind', k, 'amount', 50, 'num', 4));
    if s->'bets'->0->'n' <> 'null'::jsonb then raise exception '% went down on a number: %', k, s; end if;
  end loop;
end $$;
