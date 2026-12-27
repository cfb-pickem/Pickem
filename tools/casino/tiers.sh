#!/bin/bash
# Picky Tower and the prize windows (docs/casino.md), on production. At once, no deploy.
#   tools/casino/tiers.sh status                    what's on, who's on which floor, the windows, who has what
#   tools/casino/tiers.sh on | off prizes|tower     off prizes = nothing can be won, windows closed; wins are kept
#                                                   off tower = no people in the picture, no name plates. Both off = no picture
# TIERS_DB=postgres://... runs it on another database (tests).
set -euo pipefail
HOME_REF=$(jq -r .ref ~/cfb-pickem-private/casino_home.json 2> /dev/null || true)   # the casino's own database, when it lives there (home.sh)
here=$(cd "$(dirname "$0")" && pwd)
run() {
  if [[ -n "${TIERS_DB:-}" ]]; then psql "$TIERS_DB" -v ON_ERROR_STOP=1 -c "$1"; return; fi
  local f; f=$(mktemp /tmp/tiers.XXXXXX); echo "$1" > "$f"
  (cd "$here/../.." && SUPABASE_ACCESS_TOKEN=${SUPABASE_ACCESS_TOKEN:-$(security find-generic-password -s CFB_PICKEM__SUPABASE_ACCESS_TOKEN -w)} \
    supabase db query --remote${HOME_REF:+=$HOME_REF} --yes -o table -f "$f" < /dev/null)
  rm -f "$f"
}
case "${1:-status}" in
  on|off) [[ "${2:-}" =~ ^(prizes|tower)$ ]] || { sed -n '2,6p' "$0"; exit 1; }
    run "update public.casino_tier_cfg set enabled = $([[ $1 == on ]] && echo true || echo false) where part = '$2' returning part, enabled" ;;
  status) run "select 'switch' as what, part as name, case when enabled then 'on' else 'off' end as value from public.casino_tier_cfg
      union all select 'floor ' || public.casino_floor_of(w.user_id), public.casino_name(w.user_id), public.casino_total(w.user_id)::text from public.casino_wallets w where public.casino_floor_of(w.user_id) <> 'main'
      union all select 'window ' || win, item, to_char(since at time zone 'America/Chicago', 'Mon DD HH24:MI') from public.casino_prize_windows
      union all (select distinct on (item) 'owner of ' || item, public.casino_name(user_id), to_char(at at time zone 'America/Chicago', 'Mon DD HH24:MI') from public.casino_prize_wins order by item, id desc) order by 1, 2" ;;
  *) sed -n '2,6p' "$0"; exit 1 ;;
esac
