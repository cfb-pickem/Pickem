-- Bowl Mania's tiebreak is the casino balance. The casino can live in its own database (20261225210000), so both functions
-- ask casino_balance_of(): the wallet, or football's copy of it. Nothing else in them changed.
CREATE OR REPLACE FUNCTION public.bowlmania_board(p_season integer DEFAULT NULL::integer)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  with s as (select coalesce(p_season, public.bowlmania_season()) as season),
  res as (select r.* from public.bowlmania_results r, s where r.season = s.season),
  allg as (select x.* from s, public.bowlmania_slate(s.season) x),
  gs as (select * from allg where kind = 'bowl'),
  me as (select public.bowlmania_my_team() as team_id, public.is_commissioner() as commish),
  ent as (
    select e.*, t.team_name, t.user_id
      from public.bowlmania_entries e join public.teams t on t.team_id = e.team_id, s
     where e.season = s.season),
  pk as (
    select p.team_id, p.game_id, p.pick, g.revealed, g.is_final, g.winner, g.void
      from public.bowlmania_picks p join gs g on g.game_id = p.game_id
      join ent on ent.team_id = p.team_id),
  tally as (
    select ent.team_id,
           count(*) filter (where p.is_final and not p.void and p.pick = p.winner) as wins,
           count(p.*) filter (where not p.void) as picked
      from ent left join pk p on p.team_id = ent.team_id
     group by ent.team_id),
  totals as (
    select count(*) filter (where not void) as games,
           count(*) filter (where not void and is_final) as done,
           count(*) filter (where not void and not is_final) as remaining
      from gs),
  rows as (
    select ent.team_id, ent.team_name, ent.joined_at, ent.coin,
           coalesce(ta.wins, 0) as wins, coalesce(ta.picked, 0) as picked,
           tot.done - coalesce(ta.wins, 0) as losses,
           -- Max possible: covers so far + every ungraded game still winnable: one you
           -- picked, or one that hasn't kicked off (you can still pick it).
           coalesce(ta.wins, 0) + (select count(*) from gs g
                                    where not g.void and not g.is_final
                                      and (not g.started or exists (select 1 from pk where pk.team_id = ent.team_id and pk.game_id = g.game_id))) as max_wins,
           case when exists (select 1 from res) then coalesce(ent.final_balance, 0)
                else coalesce(public.casino_balance_of(ent.user_id), 0) end as balance
      from ent left join tally ta on ta.team_id = ent.team_id, totals tot),
  ranked as (
    select r.*,
           rank() over (order by r.wins desc, r.balance desc) as rank_pre,
           row_number() over (order by r.wins desc, r.balance desc, r.coin asc nulls last, r.team_id) as rank_final
      from rows r)
  select jsonb_build_object(
    'season', (select season from s),
    'now_ct', (now() at time zone 'America/Chicago'),
    'ats', true,
    'final', (select to_jsonb(res) from res),
    'totals', (select to_jsonb(totals) from totals),
    'games', coalesce((select jsonb_agg(jsonb_build_object(
        'game_id', g.game_id, 'bowl', g.bowl, 'kind', g.kind, 'kickoff', g.kickoff,
        'away', g.away, 'home', g.home, 'away_pts', g.away_pts, 'home_pts', g.home_pts,
        'status', g.status, 'final', g.is_final, 'winner', g.winner, 'locked', g.locked,
        'revealed', g.revealed, 'started', g.started,
        'line', g.line, 'line_locked', g.line_locked, 'line_lock_at', g.line_lock_at,
        'pickable', g.pickable, 'void', g.void) order by g.kickoff nulls last, g.game_id) from gs g), '[]'::jsonb),
    -- "Meanwhile in the Playoff": CFP games, shown for fun, never picked or graded.
    'playoff', coalesce((select jsonb_agg(jsonb_build_object(
        'game_id', g.game_id, 'bowl', g.bowl, 'kickoff', g.kickoff, 'away', g.away, 'home', g.home,
        'away_pts', g.away_pts, 'home_pts', g.home_pts, 'status', g.status, 'final', g.is_final,
        'winner', g.winner) order by g.kickoff nulls last, g.game_id) from allg g where g.kind = 'cfp'), '[]'::jsonb),
    'entries', coalesce((select jsonb_agg(jsonb_build_object(
        'team_id', r.team_id, 'name', r.team_name, 'wins', r.wins, 'losses', r.losses, 'picked', r.picked,
        'max_wins', r.max_wins, 'balance', r.balance,
        'rank', case when exists (select 1 from res) then r.rank_final else r.rank_pre end,
        'coin', r.coin,
        'is_me', r.team_id = (select team_id from me),
        'picks', coalesce((select jsonb_object_agg(pk.game_id::text, pk.pick) from pk
                            where pk.team_id = r.team_id and (pk.revealed or r.team_id = (select team_id from me))), '{}'::jsonb)
      ) order by case when exists (select 1 from res) then r.rank_final else r.rank_pre end, r.team_name) from ranked r), '[]'::jsonb),
    'me', jsonb_build_object(
        'signed_in', auth.uid() is not null,
        'team_id', (select team_id from me),
        'standing', public.casino_standing(auth.uid()),
        'entered', exists (select 1 from ent where ent.team_id = (select team_id from me)),
        'commissioner', (select commish from me))
  );
$function$;

CREATE OR REPLACE FUNCTION public.bowlmania_finalize(p_season integer DEFAULT NULL::integer)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  s integer := coalesce(p_season, public.bowlmania_season());
  last record;
  v_seed text;
begin
  perform public.bowlmania_lock_lines();
  if exists (select 1 from public.bowlmania_results r where r.season = s) then
    return (select jsonb_build_object('season', r.season, 'seed', r.seed, 'finalized_at', r.finalized_at, 'already', true)
              from public.bowlmania_results r where r.season = s);
  end if;
  if not exists (select 1 from public.bowlmania_slate(s) x where x.kind = 'bowl' and not x.void) then return null; end if;
  if exists (select 1 from public.bowlmania_slate(s) x where x.kind = 'bowl' and not x.void and not x.is_final) then return null; end if;
  select x.game_id, x.away_pts, x.home_pts into last
    from public.bowlmania_slate(s) x where x.kind = 'bowl' and not x.void order by x.kickoff desc, x.game_id desc limit 1;
  v_seed := 'bowlmania:' || s || ':' || last.game_id || ':' || last.away_pts::bigint || '-' || last.home_pts::bigint;
  insert into public.bowlmania_results (season, seed) values (s, v_seed) on conflict do nothing;
  if not found then return jsonb_build_object('season', s, 'already', true); end if;
  update public.bowlmania_entries e
     set final_balance = coalesce((select public.casino_balance_of(t.user_id) from public.teams t where t.team_id = e.team_id), 0),
         coin = public.bowlmania_coin(v_seed, e.team_id)
   where e.season = s;
  return jsonb_build_object('season', s, 'seed', v_seed, 'finalized', true);
end $function$;
