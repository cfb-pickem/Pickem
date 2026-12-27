-- The ladder (Charlie, 2026-12-26: "slightly harder as you get more money. Like a good video game that gets more difficult as you level up").
-- docs/casino.md, "The ladder". Starts off: tools/casino/tiers.sh on ladder.
--
-- One tougher rule a club at your own blackjack table, the same for everybody who plays there:
--   $10 Million Club   the dealer hits soft 17                       house edge 0.54%  (main floor 0.34%)
--   $100 Million Club  ... and there's no surrender                  house edge 0.63%  (tools/casino/ladder_odds.py)
-- It's by the room the bet was made in, written down with the deal and settled by that, so walking to another room, a switch thrown
-- mid-hand or a second tab changes nothing. A shared table has all kinds at it and plays the main floor's rules. Cards, reels, wheels,
-- horses, Margin Call and Too Big to Fail stay as they are.
create or replace function public.casino_ladder_rules(p_room text) returns jsonb language sql stable security definer set search_path = public as $$
  select case when not casino_tier_on('ladder') then '{}'::jsonb when p_room = 'tenm' then '{"s17": false}'::jsonb when p_room = 'club100' then '{"s17": false, "surrender": false}'::jsonb else '{}'::jsonb end
$$;
revoke all on function public.casino_ladder_rules(text) from public, anon, authenticated;
grant execute on function public.casino_ladder_rules(text) to service_role;

-- The table's functions as they stand, with the hand's own rules in place of the house's. Run again: nothing left to change.
do $$
declare e text[]; src text;
begin
  foreach e slice 1 in array array[
    -- the deal writes the rules of this hand down (the room the bet came from; bet_room is stamped with the bet)
    ['casino_bj_deal_internal(bigint, integer[])', 'st := st || jsonb_build_object(''hand_pos'', (st->>''pos'')::int);',
     'st := st || jsonb_build_object(''hand_pos'', (st->>''pos'')::int, ''rules'', case when t.private then public.casino_ladder_rules((select s.bet_room from public.casino_seats s where s.id = ids[1])) else ''{}''::jsonb end);'],
    ['casino_bj_finish_table(bigint)', '  st := t.state;' || chr(10), '  st := t.state; s17 := (public.casino_bj_rules() || coalesce(st->''rules'', ''{}''))->>''s17'' = ''true'';' || chr(10)],
    ['casino_bj_move(uuid, text)', '  note := jsonb_build_object(''table'', t.id, ''hand'', t.hand_no, ''kind'', p_action);', '  rules := rules || coalesce(t.state->''rules'', ''{}'');' || chr(10) || '  note := jsonb_build_object(''table'', t.id, ''hand'', t.hand_no, ''kind'', p_action);'],
    -- the page: this hand's rules while it's on, the next one's before the bet
    ['casino_bj_view(bigint, uuid)', '  mine := me.id is not null and', '  rules := rules || case when phase <> ''betting'' then coalesce(t.state->''rules'', ''{}'') when t.private then public.casino_ladder_rules(public.casino_my_room(p_uid)) else ''{}''::jsonb end;' || chr(10) || '  mine := me.id is not null and']]
  loop
    src := pg_get_functiondef(('public.' || e[1])::regprocedure);
    if position(e[3] in src) > 0 then continue; end if;
    if (length(src) - length(replace(src, e[2], ''))) / length(e[2]) <> 1 then raise exception 'casino_ladder: % is not what this was written for', e[1]; end if;
    execute replace(src, e[2], e[3]);
  end loop;
end $$;
