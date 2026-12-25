#!/bin/bash
# Player bug reports (docs/casino.md, "Report a bug"), on production.
#   tools/casino/bugs.sh status          on or off, what's waiting, what was paid, the last reports and bugs
#   tools/casino/bugs.sh off | on        the whole feature: no new reports, checks, rewards or fixes
#   tools/casino/bugs.sh fix-off | fix-on     automatic fixes only. Off: bugs are still checked and paid, and wait.
#   tools/casino/bugs.sh known "title" area   a bug we already know about: reports of it don't pay
# The switches take effect at once, no deploy; a fix already being worked on stops before it ships.
# BUGS_DB=postgres://... runs it on another database (tests).
set -euo pipefail
HOME_REF=$(jq -r .ref ~/cfb-pickem-private/casino_home.json 2> /dev/null || true)   # the casino's own database, when it lives there (home.sh)
cd "$(dirname "$0")/../.."
run() {
  if [[ -n "${BUGS_DB:-}" ]]; then psql "$BUGS_DB" -v ON_ERROR_STOP=1 -c "$1"; return; fi
  local f; f=$(mktemp /tmp/bugs.XXXXXX); echo "$1" > "$f"
  SUPABASE_ACCESS_TOKEN=${SUPABASE_ACCESS_TOKEN:-$(security find-generic-password -s CFB_PICKEM__SUPABASE_ACCESS_TOKEN -w)} \
    supabase db query --remote${HOME_REF:+=$HOME_REF} --yes -o table -f "$f" < /dev/null
  rm -f "$f"
}
quote() { printf "'%s'" "${1//\'/\'\'}"; }
case "${1:-status}" in
  on|off) run "update public.casino_bug_cfg set enabled = $([[ $1 == on ]] && echo true || echo false) where id returning enabled, autofix" ;;
  fix-on|fix-off) run "update public.casino_bug_cfg set autofix = $([[ $1 == fix-on ]] && echo true || echo false) where id returning enabled, autofix" ;;
  known) run "select public.casino_bug_known($(quote "${2:?title}"), $(quote "${3:?area}")) as id" ;;
  status) run "select key as what, value::text as value from jsonb_each(public.casino_bug_health())
      union all (select 'report ' || id, concat_ws(', ', status, reason, 'bug ' || bug_id) from public.casino_bug_reports order by id desc limit 8)
      union all (select 'bug ' || id, concat_ws(', ', state, area, title, left(commit, 7)) from public.casino_bugs order by id desc limit 8)" ;;
  *) sed -n '2,8p' "$0"; exit 1 ;;
esac
