-- What apply_espn_scoreboard() reads/writes beyond setup.sql's columns, and the
-- prod grading trigger (set_winner_on_final, unchanged since 2025) so a backwards
-- score shows up as a backwards winner.
alter table public.all_games
  add column "Status" text, add column status_name text, add column "Period" int, add column "Clock" text,
  add column "HomePts" bigint, add column "AwayPts" bigint, add column "Network" text, add column espn_url text,
  add column possession text, add column is_red_zone boolean, add column network_logo text,
  add column "SourceUpdatedAt" timestamptz, add column winner text;

create or replace function public.set_winner_on_final() returns trigger language plpgsql as $function$begin
  if new."picked" = true or new."tiebreaker" = true then
    if new."Status" = 'final' and new."winner" is null then
      if new."HomePts" is not null and new."AwayPts" is not null and new."line" is not null then
        if (new."HomePts" + new."line") > new."AwayPts" then new."winner" := new."Home";
        else new."winner" := new."Away"; end if;
      end if;
    end if;
  end if;
  return new;
end;$function$;
create trigger trg_set_winner_on_final before update of "Status", "HomePts", "AwayPts", line
  on public.all_games for each row execute function set_winner_on_final();
