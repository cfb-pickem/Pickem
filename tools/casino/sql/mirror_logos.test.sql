-- 12-30: a pick of a school the casino's copy of logos didn't have made it turn away every message. Logos go first now.
\set ON_ERROR_STOP 1
create schema if not exists vault; create table if not exists vault.decrypted_secrets (name text, decrypted_secret text);
insert into vault.decrypted_secrets values ('casino_link_token', repeat('k', 64));
insert into teams (team_id, team_name) values (901, 'One');
insert into all_games ("GameId", cfb_season, week, "Home", "Away") values (9010, 2026, 16, 'A', 'B');
insert into picks (team_id, game_id, week, pick) values (901, 9010, 16, 'A');
create table if not exists logos ("Team" text primary key, "Abbrev" text, "Mascot" text, "LogoURL" text);
alter table picks add constraint zz_pick_fk foreign key (pick) references logos ("Team") not valid;
update casino_home set part = 'casino' where id;
do $$
declare m jsonb := '{"logos": {"rows": [{"Team": "Zz State"}]}, "picks": {"rows": [{"team_id": 901, "game_id": 9010, "week": 16, "pick": "Zz State"}]}}';
begin
  begin perform casino_mirror_put(repeat('k', 64), m - 'logos'); assert false, 'the failure of 12-30 should show without logos';
  exception when foreign_key_violation then null; end;
  perform casino_mirror_put(repeat('k', 64), m);
  assert (select pick from picks where team_id = 901) = 'Zz State', 'the pick is in';
end $$;
