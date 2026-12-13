-- Join in one tap (Charlie, 2026-12-13: "tapping Join must immediately switch his
-- screen to that player's table and seat him"). The "who's playing" list now says
-- WHICH table each friend is at, whether it's their own solo table, and how full it
-- is, so the page can sit you straight down at a shared table (casino_sit with the
-- table id) instead of asking. Solo tables still go through the Let in / No thanks
-- request. Same function as 20261212110000_casino_join.sql plus four fields; no
-- table or data changes. casino_here (which returns this) now runs every 20 s
-- instead of every 4 s, so the extra seat lookup costs less than before.
create or replace function public.casino_join_view(p_uid uuid)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare playing jsonb; incoming jsonb; outgoing jsonb;
begin
  select coalesce(jsonb_agg(x order by x->>'name'), '[]'::jsonb) into playing from (
    select jsonb_build_object('id', p.id, 'name', public.casino_name(p.user_id), 'game', p.game,
             'room', public.casino_my_room(p.user_id), 'me', p.user_id = p_uid,
             'why_not', w.why, 'joinable', p.user_id <> p_uid and w.why is null,
             'table', t.id, 'solo', t.private,
             'seats', case when t.id is null then null
                           else (select count(*) from public.casino_seats s where s.table_id = t.id and s.left_at is null) end,
             'max', t.max_seats) x
      from public.casino_presence p
      join public.casino_wallets wl on wl.user_id = p.user_id
      cross join lateral (select public.casino_join_why_not(p_uid, p.user_id, p.game) why) w
      left join lateral (select ct.* from public.casino_seats hs join public.casino_tables ct on ct.id = hs.table_id
                          where hs.user_id = p.user_id and hs.game = p.game and hs.left_at is null
                            and p.game in ('blackjack', 'race', 'holdem') limit 1) t on true
     where p.seen_at > now() - make_interval(secs => (public.casino_join_cfg()->>'presence_s')::int)
       and p.game in ('blackjack', 'race', 'holdem', 'slots', 'poker')) q;
  select coalesce(jsonb_agg(jsonb_build_object('id', r.id, 'name', public.casino_name(r.requester), 'game', r.game,
           'expires_in', greatest(0, (public.casino_join_cfg()->>'ttl_s')::int
                                     - extract(epoch from now() - r.created_at)::int)) order by r.id), '[]'::jsonb)
    into incoming
    from public.casino_join_requests r where r.host = p_uid and r.status = 'pending';
  select jsonb_build_object('id', r.id, 'status', r.status, 'host', public.casino_name(r.host), 'game', r.game,
           'note', r.note)
    into outgoing
    from public.casino_join_requests r
   where r.requester = p_uid and r.created_at > now() - interval '5 minutes'
   order by r.id desc limit 1;
  return jsonb_build_object('playing', playing, 'incoming', incoming, 'outgoing', outgoing);
end $$;
revoke execute on function public.casino_join_view(uuid) from public, anon, authenticated;
