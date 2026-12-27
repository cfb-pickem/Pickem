-- casino_lounge_claim (20261228000000) goes through casino_require_loser() like every game (the attack review, 12-26).
create or replace function public.casino_lounge_claim(p_code text, p_email text) returns jsonb language plpgsql security definer set search_path = public as $$
declare u uuid; o casino_merch_orders; why text;
begin
  u := casino_require_loser();   -- the same door as every game: a login it takes for a robot claims nothing
  if not (select here from casino_home) then raise exception 'casino: Picky''s casino moved. Refresh the page.' using errcode = 'P0001', hint = 'casino_moved'; end if;
  if not casino_lounge_open() then raise exception 'casino: no such game' using errcode = 'P0001'; end if;
  perform pg_advisory_xact_lock(hashtext('casino_lounge_claim:' || u::text));
  if (select count(*) from casino_lounge_tries where user_id = u and at > now() - interval '1 day') >= 10 then
    return '{"ok": false, "why": "That''s enough tries for today."}'; end if;
  insert into casino_lounge_tries (user_id) values (u);
  for i in 1..2 loop
    select * into o from casino_merch_orders where casino_merch_code(p_code) = any (codes)
      -- an order the store named no buyer for: its long number has to do, and nobody guesses 24 characters
      and (email_sum = casino_merch_sum(p_email) or (email_sum is null and length(casino_merch_code(p_code)) >= 24)) order by (status = 'paid') desc, id desc limit 1 for update;
    exit when o.id is not null or i = 2 or not casino_merch_sync();   -- a message that never came: ask the store, once
  end loop;
  why := case when o.id is null then 'No order with that number and email yet. It gets here once the shop starts making it.'
    when o.status <> 'paid' then 'That order was ' || o.status || '.'
    when o.claimed_at is not null and o.user_id is distinct from u then 'That order already let somebody in.' end;
  if why is not null then return jsonb_build_object('ok', false, 'why', why); end if;
  perform casino_merch_give(o.id, u);
  return jsonb_build_object('ok', true, 'lounge', casino_lounge_view(u));
end $$;
