-- A pass for the casino's own database (docs/casino.md, "Its own database"). That project can't check football's logins (it
-- refuses their old-style key id), so football's database checks them and signs a pass: the same player, the same login
-- session, over at the same minute. The key is made for this alone (Vault 'casino_pass_key', "<key id>.<hex>"): it signs
-- nothing for football. No key, no pass. On the casino's own database nobody may call this.
create or replace function public.login_pass() returns text
language plpgsql stable security definer set search_path = '' as $$
declare c jsonb := nullif(current_setting('request.jwt.claims', true), '')::jsonb; k text; b text;
begin
  if auth.uid() is null or c->>'role' is distinct from 'authenticated' or c->>'exp' is null then return null; end if;
  execute 'select decrypted_secret from vault.decrypted_secrets where name = ''casino_pass_key''' into k;
  if k is null then return null; end if;
  select string_agg(translate(encode(convert_to(x::text, 'UTF8'), 'base64'), E'+/=\n', '-_'), '.' order by n) into b
    from (values (1, jsonb_build_object('alg', 'HS256', 'typ', 'JWT', 'kid', split_part(k, '.', 1))),
                 (2, jsonb_build_object('iss', 'pickem-login-pass', 'aud', 'authenticated', 'role', 'authenticated', 'sub', auth.uid(),
                      'session_id', c->>'session_id', 'aal', c->>'aal', 'iat', floor(extract(epoch from now()))::bigint, 'exp', (c->>'exp')::bigint))) v(n, x);
  return b || '.' || translate(encode(extensions.hmac(convert_to(b, 'UTF8'), decode(split_part(k, '.', 2), 'hex'), 'sha256'), 'base64'), E'+/=\n', '-_');
end $$;
revoke all on function public.login_pass() from public, anon, authenticated, service_role;
do $$ begin
  if (select part from public.casino_home) = 'football' then grant execute on function public.login_pass() to authenticated; end if;
end $$;
