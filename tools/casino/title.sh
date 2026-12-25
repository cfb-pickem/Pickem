#!/bin/bash
# Bets on who wins our own pick'em playoffs (docs/casino.md, "Who wins the pick'em playoffs"), on production.
#   tools/casino/title.sh status               the odds, open bets, anything stuck
#   tools/casino/title.sh off | on             the switch; takes effect at once, no deploy. Open bets still settle.
#   tools/casino/title.sh champion <team_id>   the commissioner's word when a tie has no tiebreaker left (only Charlie)
# SPORTS_DB=postgres://... runs it on another database (tests).
set -euo pipefail
HOME_REF=$(jq -r .ref ~/cfb-pickem-private/casino_home.json 2> /dev/null || true)   # the casino's own database, when it lives there (home.sh)
cd "$(dirname "$0")/../.."
run() {
  if [[ -n "${SPORTS_DB:-}" ]]; then psql "$SPORTS_DB" -v ON_ERROR_STOP=1 -c "$1"; return; fi
  local f; f=$(mktemp /tmp/title.XXXXXX); echo "$1" > "$f"
  SUPABASE_ACCESS_TOKEN=${SUPABASE_ACCESS_TOKEN:-$(security find-generic-password -s CFB_PICKEM__SUPABASE_ACCESS_TOKEN -w)} \
    supabase db query --remote${HOME_REF:+=$HOME_REF} --yes -o table -f "$f" < /dev/null
  rm -f "$f"
}
case "${1:-status}" in
  on)  run "update public.casino_title_cfg set enabled = true where id returning enabled" ;;
  off) run "update public.casino_title_cfg set enabled = false where id returning enabled" ;;
  champion) [[ "${2:-}" =~ ^[0-9]+$ ]] || { sed -n '2,6p' "$0"; exit 1; }
    run "update public.casino_title set call_team = $2 where season = public.casino_title_season() and paid_at is null
      and exists (select 1 from public.playoffs p where p.season = casino_title.season and p.team_id = $2) returning season, call_team" ;;
  status) run "with x as (select public.casino_title_season() as yr, public.casino_title_input(public.casino_title_season()) as i),
      o as (select x.*, public.casino_title_odds(i) as o from x)
      select t->>'name' as what, round(100 * (o->'p'->>(t->>'id'))::numeric, 1) || '%, ' || coalesce(public.casino_title_price((o->'p'->>(t->>'id'))::float8)::text, 'no price')
             || ', ' || (t->>'pts') || ' points, ' || (select count(*) || ' open bets for ' || coalesce(sum(k.stake), 0) from public.casino_future_bets b join public.casino_sports_tickets k on k.id = b.ticket_id
                  where b.source = 'title' and b.result is null and b.pick = t->>'id') as value from o, jsonb_array_elements(i->'teams') t
      union all select 'betting', coalesce('shut: ' || public.casino_title_shut(yr, i, o), 'open') from o
      union all select 'games left', (i->>'coins') || ' hidden or not on the board, ' || jsonb_array_length(i->'games') || ' on now' from o
      union all select 'problems', array_to_string(public.casino_title_problems(), '; ')
      union all select 'last minute tick', tick_at::text from public.casino_title" ;;
  *) sed -n '2,6p' "$0"; exit 1 ;;
esac
