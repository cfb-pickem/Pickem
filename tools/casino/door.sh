#!/bin/bash
# The casino door (docs/casino.md, "The door"), on production.
#   tools/casino/door.sh status            is the human check on, who passed it lately, arrests
#   tools/casino/door.sh off | on          the switch; takes effect on the next bet, no deploy
#   tools/casino/door.sh undo <key>        undo a seizure: gives back exactly what was taken, takes the scene down
# DOOR_DB=postgres://... runs it on another database (tests).
set -euo pipefail
cd "$(dirname "$0")/../.."
run() {
  if [[ -n "${DOOR_DB:-}" ]]; then psql "$DOOR_DB" -v ON_ERROR_STOP=1 -c "$1"; return; fi
  local f; f=$(mktemp /tmp/door.XXXXXX); echo "$1" > "$f"
  SUPABASE_ACCESS_TOKEN=${SUPABASE_ACCESS_TOKEN:-$(security find-generic-password -s CFB_PICKEM__SUPABASE_ACCESS_TOKEN -w)} \
    supabase db query --remote --yes -o table -f "$f" < /dev/null
  rm -f "$f"
}
case "${1:-status}" in
  on)  run "update public.casino_door_cfg set enabled = true, updated_at = now() where id returning enabled" ;;
  off) run "update public.casino_door_cfg set enabled = false, updated_at = now() where id returning enabled" ;;
  undo) [[ "${2:-}" =~ ^[A-Za-z0-9_-]+$ ]] || { echo "usage: door.sh undo <key>   (door.sh status lists the keys)"; exit 1; }
    run "select public.casino_arrest_undo('$2')" ;;
  status) run "select 'human check' as what, case when enabled then 'ON' else 'off' end as value from public.casino_door_cfg
      union all select 'passes in the last day', count(*)::text from public.casino_human where verified_at > now() - interval '1 day'
      union all select 'arrest ' || key, name || ': ' || seized || case when undone_at is null then ' seized' else ' given back' end from public.casino_arrests" ;;
  *) sed -n '2,6p' "$0"; exit 1 ;;
esac
