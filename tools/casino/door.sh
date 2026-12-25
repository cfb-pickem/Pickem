#!/bin/bash
# The casino door (docs/casino.md, "The door"), on production.
#   tools/casino/door.sh status            is the human check on, who passed it lately, arrests
#   tools/casino/door.sh off | on          the switch; takes effect on the next bet, no deploy
#   tools/casino/door.sh undo <key>        undo a seizure: gives back exactly what was taken, takes the scene down
#   tools/casino/door.sh escape-on <key>   the daily escape spin (red or black, a hit ends "Evil Picky only"); escape-off
#   tools/casino/door.sh back <key>        undo an escape: Evil Picky's room and Evil Picky's texts again
# DOOR_DB=postgres://... runs it on another database (tests).
set -euo pipefail
HOME_REF=$(jq -r .ref ~/cfb-pickem-private/casino_home.json 2> /dev/null || true)   # the casino's own database, when it lives there (home.sh)
cd "$(dirname "$0")/../.."
run() {
  if [[ -n "${DOOR_DB:-}" ]]; then psql "$DOOR_DB" -v ON_ERROR_STOP=1 -c "$1"; return; fi
  local f; f=$(mktemp /tmp/door.XXXXXX); echo "$1" > "$f"
  SUPABASE_ACCESS_TOKEN=${SUPABASE_ACCESS_TOKEN:-$(security find-generic-password -s CFB_PICKEM__SUPABASE_ACCESS_TOKEN -w)} \
    supabase db query --remote${HOME_REF:+=$HOME_REF} --yes -o table -f "$f" < /dev/null
  rm -f "$f"
}
case "${1:-status}" in
  on)  run "update public.casino_door_cfg set enabled = true, updated_at = now() where id returning enabled" ;;
  off) run "update public.casino_door_cfg set enabled = false, updated_at = now() where id returning enabled" ;;
  undo) [[ "${2:-}" =~ ^[A-Za-z0-9_-]+$ ]] || { echo "usage: door.sh undo <key>   (door.sh status lists the keys)"; exit 1; }
    run "select public.casino_arrest_undo('$2')" ;;
  escape-on|escape-off|back) [[ "${2:-}" =~ ^[A-Za-z0-9_-]+$ ]] || { echo "usage: door.sh $1 <key>   (door.sh status lists the keys)"; exit 1; }
    if [[ $1 = back ]]; then
      run "select public.casino_escape_back('$2')"
      echo "Now his texts: tools/picky_evil.py on \"<team>\""
    else run "update public.casino_arrests set escape_on = $([[ $1 = escape-on ]] && echo true || echo false) where key = '$2' and undone_at is null returning name, escape_on"; fi ;;
  status) run "select 'human check' as what, case when enabled then 'ON' else 'off' end as value from public.casino_door_cfg
      union all select 'passes in the last day', count(*)::text from public.casino_human where verified_at > now() - interval '1 day'
      union all select 'arrest ' || key, name || ': ' || seized || case when undone_at is null then ' seized' else ' given back' end
        || case when undone_at is not null then '' when freed_at is not null then ', escaped' when escape_on then ', daily escape spin on' else '' end
        from public.casino_arrests" ;;
  *) sed -n '2,8p' "$0"; exit 1 ;;
esac
