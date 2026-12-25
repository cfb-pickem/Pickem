-- The history read goes out beside the status read after every round: one call for both (docs/casino.md, "What a call costs").
create or replace function public.casino_pulse(p jsonb)
returns jsonb language plpgsql set search_path = public as $$
declare out_ jsonb := '{}'; v jsonb; f text; path_ text := coalesce(current_setting('request.path', true), '');
  m text; d text; h text; c text;
begin
  -- the ones that write go last, so their locks are held the shortest
  foreach f in array array['casino_status', 'casino_history', 'casino_jackpots_view', 'casino_feed', 'casino_table_diamonds', 'casino_bowls', 'casino_offers', 'casino_here'] loop
    continue when not coalesce(p, '{}') ? f;
    begin
      if path_ <> '' then perform set_config('request.path', '/rpc/' || f, true); end if;   -- casino_door() goes by the name
      v := case f when 'casino_status' then public.casino_status() when 'casino_history' then public.casino_history(p #>> '{casino_history,p_game}')
        when 'casino_jackpots_view' then public.casino_jackpots_view()
        when 'casino_feed' then public.casino_feed() when 'casino_table_diamonds' then public.casino_table_diamonds()
        when 'casino_bowls' then public.casino_bowls() when 'casino_offers' then public.casino_offers()
        when 'casino_here' then public.casino_here(coalesce(p #>> '{casino_here,p_game}', 'lobby')) end;
      out_ := out_ || jsonb_build_object(f, jsonb_build_object('data', v));
    exception when others then
      get stacked diagnostics m = message_text, d = pg_exception_detail, h = pg_exception_hint, c = returned_sqlstate;
      out_ := out_ || jsonb_build_object(f, jsonb_build_object('error', jsonb_build_object('message', m, 'details', d, 'hint', h, 'code', c)));
    end;
  end loop;
  if path_ <> '' then perform set_config('request.path', path_, true); end if;
  return out_;
end $$;
revoke all on function public.casino_pulse(jsonb) from public, anon;
grant execute on function public.casino_pulse(jsonb) to authenticated;
