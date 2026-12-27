#!/bin/bash
# Picky's Ten and the House Records (docs/casino.md), on production. At once, no deploy.
#   tools/casino/fun.sh status                  what's on, who played today's Ten, the records
#   tools/casino/fun.sh on | off ten|records    off = gone from the lobby; scores and records are kept
#   tools/casino/fun.sh rebuild                 the records from every round played so far (only ever raises one)
# FUN_DB=postgres://... runs it on another database (tests).
set -euo pipefail
HOME_REF=$(jq -r .ref ~/cfb-pickem-private/casino_home.json 2> /dev/null || true)   # the casino's own database, when it lives there (home.sh)
here=$(cd "$(dirname "$0")" && pwd)
run() {
  if [[ -n "${FUN_DB:-}" ]]; then psql "$FUN_DB" -v ON_ERROR_STOP=1 -c "$1"; return; fi
  local f; f=$(mktemp /tmp/fun.XXXXXX); echo "$1" > "$f"
  (cd "$here/../.." && SUPABASE_ACCESS_TOKEN=${SUPABASE_ACCESS_TOKEN:-$(security find-generic-password -s CFB_PICKEM__SUPABASE_ACCESS_TOKEN -w)} \
    supabase db query --remote${HOME_REF:+=$HOME_REF} --yes -o table -f "$f" < /dev/null)
  rm -f "$f"
}
case "${1:-status}" in
  on|off) [[ "${2:-}" =~ ^(ten|records)$ ]] || { sed -n '2,6p' "$0"; exit 1; }
    run "update public.casino_fun_cfg set enabled = $([[ $1 == on ]] && echo true || echo false) where part = '$2' returning part, enabled" ;;
  rebuild) run "select public.casino_records_rebuild() as marks_raised" ;;
  status) run "select 'switch' as what, part as name, case when enabled then 'on' else 'off' end as value from public.casino_fun_cfg
      union all select 'today''s Ten', public.casino_name(user_id), stack || ' points, ' || case when finished_at is null then 'hand ' || hand_no else 'done' end from public.casino_ten_runs where day = public.casino_ten_day()
      union all select 'record ' || period, key || ' ' || public.casino_name(user_id), value::text from public.casino_records where period in ('all', public.casino_week()) order by 1, 2" ;;
  *) sed -n '2,6p' "$0"; exit 1 ;;
esac
