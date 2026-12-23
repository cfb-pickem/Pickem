-- The old video poker draw can't touch a hand dealt by today's machine (12-23: it paid the wrong
-- table, redrew a drawn hand, and backed out of a double up with the win).
do $$
declare u uuid := '11111111-1111-1111-1111-111111111111'; ph text; b0 bigint; st jsonb;
  deck int[] := array[12,25,2,6,8, 22,35,48,1,3] || array(select c from generate_series(0,51) c where c not in (12,25,2,6,8,22,35,48,1,3));
begin
  perform casino_test.as_user(u);
  perform public.casino_enter();
  perform public.casino_vpx_start(u, 'job', 5, 20, deck);
  foreach ph in array array['deal', 'won', 'double'] loop
    if ph = 'won' then perform public.casino_vpx_draw('{0,1}'); end if;
    if ph = 'double' then perform public.casino_vpx_double(); end if;
    select balance into b0 from casino_wallets where user_id = u;
    select state into st from casino_rounds where user_id = u and game = 'poker' and status = 'open';
    begin
      perform public.casino_vp_draw('{0,1}');
      raise exception 'FAIL: the old draw finished a new hand (%)', ph;
    exception when sqlstate 'P0001' then
      if sqlerrm like 'FAIL%' then raise; end if;
    end;
    if (select balance from casino_wallets where user_id = u) <> b0
       or (select state from casino_rounds where user_id = u and game = 'poker' and status = 'open') is distinct from st then
      raise exception 'FAIL: the refused draw changed something (%)', ph;
    end if;
  end loop;
end $$;
-- a hand from the old deal still finishes, by either call
do $$
declare u uuid := '44444444-4444-4444-4444-444444444444'; w jsonb;
begin
  perform casino_test.as_user(u);
  perform public.casino_enter();
  perform public.casino_vp_deal(10);
  w := public.casino_vp_draw('{0,1,2,3,4}');
  if w->>'balance' is null then raise exception 'FAIL: old hand, old draw'; end if;
  perform public.casino_vp_deal(10);
  w := public.casino_vpx_draw('{0,1,2,3,4}');
  if (w->>'legacy')::boolean is not true then raise exception 'FAIL: old hand, new draw'; end if;
end $$;
