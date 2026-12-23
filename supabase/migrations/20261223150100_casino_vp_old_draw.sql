-- Video poker: the old draw call could finish a hand dealt by today's machine (found 2026-12-23).
-- That paid Double Double and Deuces on the Jacks table, redrew a hand after its cards were
-- shown, and backed out of a double up after the dealer's card. The page never does this, but
-- anyone could with the API. Hands dealt by the old call still finish. Same function as
-- 20261210150300 otherwise. No data changes.

create or replace function public.casino_vp_finish(p_uid uuid, p_holds int[])
returns jsonb
language plpgsql security definer set search_path = public
as $$
declare
  r public.casino_rounds; deck int[]; cards int[]; holds int[]; nxt int := 6;
  k int; m int; pay bigint;
begin
  select * into r from public.casino_rounds
   where user_id = p_uid and game = 'poker' and status = 'open'
   for update;
  if not found then
    raise exception 'casino: no hand in play' using errcode = 'P0001';
  end if;
  if r.state ? 'variant' then
    raise exception 'casino: that hand is on the new machine, reload the page' using errcode = 'P0001';
  end if;
  if exists (select 1 from unnest(coalesce(p_holds, '{}')) h where h is null or h < 0 or h > 4) then
    raise exception 'casino: holds are card positions 0 to 4' using errcode = 'P0001';
  end if;
  holds := coalesce(array(select distinct h from unnest(p_holds) h order by h), '{}');
  deck := array(select jsonb_array_elements_text(r.state->'deck')::int);
  cards := deck[1:5];
  for i in 1..5 loop
    if not ((i - 1) = any(holds)) then
      cards[i] := deck[nxt];
      nxt := nxt + 1;
    end if;
  end loop;
  k := public.casino_vp_rank(cards);
  m := public.casino_vp_multiplier(k);
  pay := r.bet * m;
  if pay > 0 then
    perform public.casino_apply(p_uid, 'poker', pay,
      jsonb_build_object('round_id', r.id, 'what', 'win', 'hand', k));
  end if;
  update public.casino_rounds
     set status = 'done', payout = pay, updated_at = now(),
         state = state || jsonb_build_object(
           'final', to_jsonb(cards), 'held', to_jsonb(holds), 'rank', k, 'multiplier', m,
           'hand_name', coalesce(public.casino_vp_label(cards), 'No win'))
   where id = r.id
  returning * into r;
  return public.casino_vp_view(r);
end $$;
