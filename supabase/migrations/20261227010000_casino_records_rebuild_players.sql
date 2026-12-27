-- The rebuild of 20261227000000 stopped on rounds whose player is gone (casino_results keeps the rows of removed test players).
-- The wall from everything played so far (fun.sh rebuild). Safe to run again: it only ever raises a mark.
create or replace function public.casino_records_rebuild() returns int language plpgsql volatile security definer set search_path = public as $$
declare n int;
begin
  perform pg_advisory_xact_lock(hashtext('casino_records'));
  create temp table if not exists casino_rec_runs (id bigint primary key, user_id uuid, streak int) on commit drop;
  insert into casino_rec_runs
    select id, user_id, (count(*) filter (where payout > bet) over (partition by user_id, grp order by id))::int from (
      select r.id, r.user_id, r.payout, r.bet, count(*) filter (where r.payout < r.bet) over (partition by r.user_id order by r.id) as grp
        from casino_results r where r.game = 'blackjack' and r.bet >= 100 and exists (select 1 from casino_wallets w where w.user_id = r.user_id)) x on conflict (id) do nothing;
  insert into casino_streaks (user_id, bj) select distinct on (user_id) user_id, streak from casino_rec_runs order by user_id, id desc
    on conflict (user_id) do update set bj = excluded.bj;
  insert into casino_records as rec (period, key, user_id, value, detail, at)
    select distinct on (p.per, m.key) p.per, m.key, r.user_id, m.value, m.detail, r.created_at
      from casino_results r left join casino_rec_runs s on s.id = r.id
      cross join lateral casino_record_marks(r, coalesce(s.streak, 0)) m
      cross join lateral (values ('all'), (casino_week(r.created_at))) p(per)
     where r.bet >= 100 and exists (select 1 from casino_wallets w where w.user_id = r.user_id) and not exists (select 1 from casino_human x where x.user_id = r.user_id and x.how = 'test')
     order by p.per, m.key, m.value desc, r.id
    on conflict (period, key) do update set user_id = excluded.user_id, value = excluded.value, detail = excluded.detail, at = excluded.at where rec.value < excluded.value;
  get diagnostics n = row_count;
  return n;
end $$;

