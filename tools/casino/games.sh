#!/bin/bash
# Casino games closed for now (docs/casino.md, "Switches for each part"), on production. At once, no deploy.
#   tools/casino/games.sh status                      what's closed, and who still has chips at a closed table
#   tools/casino/games.sh close | open <holdem|race|blackjack|floor>   new seats only: whoever is sitting finishes and takes their chips.
#                                                     floor = playing together: shared tables, who's here, joining a friend, table chat
#   tools/casino/games.sh close | open house          the whole casino: one line on the page, no new bets. A hand or a table in play is finished first; offers and
#                                                     daily streaks pick up where they were. Also stops and starts the two programs that text people offers.
#   tools/casino/games.sh sports-off                  the whole Sports tab: the sportsbook, in-game betting, cash out, the big board, the playoffs bet, and their two programs on this Mac
#   tools/casino/games.sh sports-on                   all of it back
# SPORTS_DB=postgres://... runs the database part on another database (tests).
set -euo pipefail
HOME_REF=$(jq -r .ref ~/cfb-pickem-private/casino_home.json 2> /dev/null || true)   # the casino's own database, when it lives there (home.sh)
here=$(cd "$(dirname "$0")" && pwd)
run() {
  if [[ -n "${SPORTS_DB:-}" ]]; then psql "$SPORTS_DB" -v ON_ERROR_STOP=1 -c "$1"; return; fi
  local f; f=$(mktemp /tmp/games.XXXXXX); echo "$1" > "$f"
  (cd "$here/../.." && SUPABASE_ACCESS_TOKEN=${SUPABASE_ACCESS_TOKEN:-$(security find-generic-password -s CFB_PICKEM__SUPABASE_ACCESS_TOKEN -w)} \
    supabase db query --remote${HOME_REF:+=$HOME_REF} --yes -o table -f "$f" < /dev/null)
  rm -f "$f"
}
switches() { run "with a as (update public.casino_sports_cfg set enabled = $1, live_enabled = $1 where id), b as (update public.casino_cash_cfg set enabled = $1 where id),
  c as (update public.casino_mkt_cfg set enabled = $1 where id) update public.casino_title_cfg set enabled = $1 where id returning enabled as sports_tab_open"; }
case "${1:-status}" in
  close|open) [[ "${2:-}" == house ]] && {
      run "select public.casino_house($([[ $1 == close ]] && echo true || echo false))"
      for l in com.pickem.casino-promos com.pickem.casino-bigloss; do
        if [[ $1 == close ]]; then launchctl disable "gui/$UID/$l"; launchctl bootout "gui/$UID/$l" 2> /dev/null || true
        else launchctl enable "gui/$UID/$l"; launchctl bootstrap "gui/$UID" ~/Library/LaunchAgents/$l.plist; fi
      done; exit 0; }
    [[ "${2:-}" =~ ^(holdem|race|blackjack|floor)$ ]] || { sed -n '2,11p' "$0"; exit 1; }
    run "update public.casino_games_cfg set closed = $([[ $1 == close ]] && echo true || echo false) where game = '$2' returning game, closed"
    # chairs left empty at shared tables: the same as the tables' own 90 second sweep, so nobody comes back to one
    [[ "$1 $2" == 'close floor' ]] && run "update public.casino_seats s set left_at = now() from public.casino_tables t where t.id = s.table_id and not t.private and s.left_at is null and s.riding = 0 and s.last_seen < now() - interval '90 seconds' returning s.game, s.id"
    exit 0 ;;
  sports-off)
    # open bets need the programs to settle and cash out: they stay on until the last one is done
    switches false
    open=$(run "select 'open=' || ((select count(*) from public.casino_sports_tickets where status = 'open') + (select count(*) from public.casino_mkt_tickets where status = 'open')) as n" | grep -o 'open=[0-9]*')
    [[ "$open" == open=0 ]] || { echo "$open bets: the programs stay on for them. Run this again when they're settled."; exit 0; }
    for l in com.pickem.sports-live com.pickem.markets; do launchctl disable "gui/$UID/$l"; launchctl bootout "gui/$UID/$l" 2> /dev/null || true; done
    echo "off, both programs stopped (they stay off after a restart)" ;;
  sports-on)
    for l in com.pickem.sports-live com.pickem.markets; do launchctl enable "gui/$UID/$l"; done
    "$here/sportslive/install.sh"; "$here/markets/install.sh"; switches true ;;
  status) run "select game, closed::text, (select count(*) || ' seats, ' || coalesce(sum(s.riding), 0) || ' chips' from public.casino_seats s where s.game = c.game and s.left_at is null) as still_there from public.casino_games_cfg c where game <> 'house'
      union all select 'THE WHOLE CASINO', closed::text, 'since ' || coalesce((closed_at at time zone 'America/Chicago')::text, '-') from public.casino_games_cfg where game = 'house'
      union all select 'sportsbook', (not enabled)::text, (select count(*) || ' open bets' from public.casino_sports_tickets where status = 'open') from public.casino_sports_cfg where id
      union all select 'big board', (not enabled)::text, (select count(*) || ' open bets' from public.casino_mkt_tickets where status = 'open') from public.casino_mkt_cfg where id
      union all select 'playoffs bet', (not enabled)::text, '' from public.casino_title_cfg where id"
    launchctl list | grep -E 'com.pickem.(sports-live|markets)' || echo "the two price programs are stopped" ;;
  *) sed -n '2,11p' "$0"; exit 1 ;;
esac
