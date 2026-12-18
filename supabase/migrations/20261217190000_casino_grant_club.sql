-- Players Club membership granted by Picky (Charlie, 2026-12-17: Brian's "go broke 10 times
-- tonight" challenge). Additive and re-runnable: create or replace only. No DROP / DELETE / TRUNCATE.
--
-- casino_grant_club(uid) makes a player a Players Club member for life: the same
-- casino_vip.club_at that casino_vip_accept sets, WITHOUT the 50,000 Vegas gift, the
-- invitation or the Vegas room (status, invite_no, paid_invite untouched). Then a
-- casino_vip_sync, so a member already sitting at 0 with nothing riding gets the club's
-- 1,000 right away. Already a member: nothing changes. Internal (service key only).

create or replace function public.casino_grant_club(p_uid uuid)
returns jsonb language plpgsql security definer set search_path = public as $$
declare v public.casino_vip; was timestamptz;
begin
  if not exists (select 1 from public.casino_wallets where user_id = p_uid) then
    raise exception 'casino: no wallet yet' using errcode = 'P0001';
  end if;
  select club_at into was from public.casino_vip where user_id = p_uid;
  insert into public.casino_vip (user_id, club_at) values (p_uid, now())
  on conflict (user_id) do update set club_at = coalesce(public.casino_vip.club_at, now()), updated_at = now()
  returning * into v;
  perform public.casino_vip_sync(p_uid);   -- a member at 0 gets the club's 1,000 now, not at commit
  return jsonb_build_object('ok', true, 'club_at', v.club_at, 'already', was is not null, 'status', v.status);
end $$;

revoke execute on function public.casino_grant_club(uuid) from public, anon, authenticated;
