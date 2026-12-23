-- The door: retry Cloudflare (12-22, minutes after go-live: one check in two died on http's 1 s connect timeout,
-- "SSL connection timeout"). Only casino_human_verify changes.
create or replace function public.casino_human_verify(p_token text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare u uuid := auth.uid(); c public.casino_door_cfg; ua text := public.casino_door_agent(); sec text; j jsonb;
        idem text := gen_random_uuid()::text;
begin
  if not public.casino_allowed(public.casino_standing(u)) then
    raise exception 'casino: league members only' using errcode = 'P0001';
  end if;
  select * into c from public.casino_door_cfg where id;
  if ua = '' or ua ~* c.bad_agents then
    raise exception 'casino: No bots on the floor. Picky checks IDs at the door.' using errcode = 'P0001', hint = 'bot';
  end if;
  if coalesce(p_token, '') = '' or length(p_token) > 2048 then
    raise exception 'casino: That check didn''t finish. Try again.' using errcode = 'P0001';
  end if;
  begin
    select decrypted_secret into strict sec from vault.decrypted_secrets where name = 'casino_turnstile_secret';
    perform extensions.http_set_curlopt('CURLOPT_CONNECTTIMEOUT_MS', '1800');
    perform extensions.http_set_curlopt('CURLOPT_TIMEOUT_MS', '2400');
    -- Three tries inside the 8 s a request gets. The idempotency key makes a retry the same check to Cloudflare.
    for i in 1..3 loop
      begin
        select content::jsonb into strict j from extensions.http_post(
          'https://challenges.cloudflare.com/turnstile/v0/siteverify',
          'secret=' || extensions.urlencode(sec::varchar) || '&response=' || extensions.urlencode(p_token::varchar)
            || '&idempotency_key=' || idem,
          'application/x-www-form-urlencoded');
        exit;
      exception when others then
        raise warning 'casino_human_verify try %: %', i, sqlerrm;
        if i = 3 then raise; end if;
      end;
    end loop;
  exception when others then
    raise warning 'casino_human_verify: %', sqlerrm;
    raise exception 'casino: The ID scanner is down. Try again in a minute.' using errcode = 'P0001';
  end;
  if not coalesce((j->>'success')::boolean, false)
     or (c.hosts is not null and not (coalesce(j->>'hostname', '') = any (c.hosts))) then
    raise exception 'casino: Picky isn''t convinced you''re human. Try again.'
      using errcode = 'P0001', detail = coalesce(j->>'error-codes', '');
  end if;
  perform public.casino_human_grant(u, public.casino_door_session(), ua);
  return jsonb_build_object('ok', true);
end $$;
revoke execute on function public.casino_human_verify(text) from public, anon;
grant execute on function public.casino_human_verify(text) to authenticated;
