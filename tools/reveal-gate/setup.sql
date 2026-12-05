-- What mirror.sql leaves out that picky_player() reads, as prod has it
-- (20261114180000_picky_the_player.sql), plus the old picky_player so the
-- "before" run reproduces the leak.
create table if not exists public.picky_pick_blurbs (
  team_id bigint not null, game_id bigint not null, method text, reason text, blurb text,
  primary key (team_id, game_id));
grant select on public.picky_pick_blurbs to anon, authenticated;
create or replace function public.picky_player(p_season integer)
returns jsonb language sql stable security definer set search_path = public as $$
  select jsonb_build_object('team_id', t.team_id, 'picks', coalesce((
      select jsonb_agg(jsonb_build_object('game_id', p.game_id, 'pick', p.pick) order by p.game_id)
        from public.picks p join public.all_games g on g."GameId" = p.game_id
       where p.team_id = t.team_id and g.cfb_season = p_season
         and (public.is_commissioner() or not public.picks_open_for_game(p.game_id))), '[]'::jsonb))
  from public.teams t where t.is_exhibition order by t.team_id limit 1;
$$;
grant execute on function public.picky_player(integer) to anon, authenticated;
