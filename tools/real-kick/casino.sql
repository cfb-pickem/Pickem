-- The casino's own database (nnbnhtixkjrhwruhnpck) keeps a copy of the picks, hidden by the same rule, so it must not
-- show Texas-Wake Forest (401874321) at the scheduled minute either. Nobody picks there; it only decides when picks show.
-- It waits for the copied score row to say the game started, 60 minutes at most.
-- Undo: create or replace function public.pick_kick_waiting(p_game_id bigint) returns boolean language sql stable as 'select false';
begin;
set local lock_timeout = '5s';
create or replace function public.pick_kick_waiting(p_game_id bigint)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from public.all_games g
     where g."GameId" = p_game_id and p_game_id = 401874321
       and coalesce(g."Status", 'scheduled') = 'scheduled' and g.winner is null
       and g."Start (CT)"::timestamp <= (now() at time zone 'America/Chicago')
       and g."Start (CT)"::timestamp + interval '60 minutes' > (now() at time zone 'America/Chicago'));
$$;
revoke all on function public.pick_kick_waiting(bigint) from public, anon, authenticated;
do $do$
declare
  def text := pg_get_functiondef('public.picks_open_for_game(bigint)'::regprocedure);
  at_ text := $a$           when g.week > 15 then
             (g."Start (CT)")::timestamp > (now() at time zone 'America/Chicago')
$a$;
begin
  if position('pick_kick_waiting' in def) > 0 then return; end if;
  if (length(def) - length(replace(def, at_, ''))) <> length(at_) then
    raise exception 'picks_open_for_game is not the version this was written for';
  end if;
  execute replace(def, at_, at_ || $a$             or public.pick_kick_waiting(g."GameId")
$a$);
end $do$;
commit;
