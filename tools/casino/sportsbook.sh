#!/bin/bash
# The Sportsbook (docs/casino.md, "The Sportsbook"), on production.
#   tools/casino/sportsbook.sh status      on or off, open tickets, overdue, corrected finals, feed reads
#   tools/casino/sportsbook.sh off | on    the switch; takes effect at once, no deploy. Open tickets still settle.
#   tools/casino/sportsbook.sh live-on | live-off [nfl|cfb|nba|cbb]   in-game betting: all of it, or one league
#   tools/casino/sportsbook.sh check-on | check-off     pregame prices only while the betting market agrees (docs, "Fair prices")
#   tools/casino/sportsbook.sh cash-on | cash-off       cashing out open bets. Off: bets just go on.
# SPORTS_DB=postgres://... runs it on another database (tests).
set -euo pipefail
HOME_REF=$(jq -r .ref ~/cfb-pickem-private/casino_home.json 2> /dev/null || true)   # the casino's own database, when it lives there (home.sh)
cd "$(dirname "$0")/../.."
run() {
  if [[ -n "${SPORTS_DB:-}" ]]; then psql "$SPORTS_DB" -v ON_ERROR_STOP=1 -c "$1"; return; fi
  local f; f=$(mktemp /tmp/sports.XXXXXX); echo "$1" > "$f"
  SUPABASE_ACCESS_TOKEN=${SUPABASE_ACCESS_TOKEN:-$(security find-generic-password -s CFB_PICKEM__SUPABASE_ACCESS_TOKEN -w)} \
    supabase db query --remote${HOME_REF:+=$HOME_REF} --yes -o table -f "$f" < /dev/null
  rm -f "$f"
}
case "${1:-status}" in
  on)  run "update public.casino_sports_cfg set enabled = true where id returning enabled" ;;
  off) run "update public.casino_sports_cfg set enabled = false where id returning enabled" ;;
  live-on|live-off) v=$([[ $1 == live-on ]] && echo true || echo false)
    case "${2:-}" in
      '') run "update public.casino_sports_cfg set live_enabled = $v where id returning live_enabled" ;;
      nfl|cfb|nba|cbb) run "update public.casino_sports_leagues set live = $v where key = '$2' returning key, live" ;;
      *) echo "no such league: $2"; exit 1 ;;
    esac ;;
  check-on|check-off) run "update public.casino_sports_cfg set price_check = $([[ $1 == check-on ]] && echo true || echo false) where id returning price_check" ;;
  cash-on|cash-off) run "update public.casino_cash_cfg set enabled = $([[ $1 == cash-on ]] && echo true || echo false) where id returning enabled" ;;
  status) run "select key as what, left(value::text, 300) as value from jsonb_each(public.casino_sports_health())
      union all select 'in-game: ' || key, value::text from jsonb_each(public.casino_sports_live_health())
      union all select 'price check: ' || key, value::text from jsonb_each(public.casino_sports_price_health())
      union all select 'cash out: ' || key, value::text from jsonb_each(public.casino_cash_health())
      union all select 'games on the board, ' || league, count(*)::text from public.casino_sports_games g where public.casino_sports_open(g, now()) group by league
      union all select 'failing read ' || league || ' ' || day, error from public.casino_sports_feed where error is not null and fetched_at > now() - interval '6 hours'" ;;
  *) sed -n '2,8p' "$0"; exit 1 ;;
esac
