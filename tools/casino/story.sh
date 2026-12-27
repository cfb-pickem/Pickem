#!/bin/bash
# The story games (docs/story-games.md), on production. At once, no deploy.
#   tools/casino/story.sh status                    what's on, who has played, the best escapes
#   tools/casino/story.sh on | off hunt|caper       off = the card is gone and no new runs; a run already going still finishes
# STORY_DB=postgres://... runs it on another database (tests).
set -euo pipefail
HOME_REF=$(jq -r .ref ~/cfb-pickem-private/casino_home.json 2> /dev/null || true)   # the casino's own database, when it lives there (home.sh)
here=$(cd "$(dirname "$0")" && pwd)
run() {
  if [[ -n "${STORY_DB:-}" ]]; then psql "$STORY_DB" -v ON_ERROR_STOP=1 -c "$1"; return; fi
  local f; f=$(mktemp /tmp/story.XXXXXX); echo "$1" > "$f"
  (cd "$here/../.." && SUPABASE_ACCESS_TOKEN=${SUPABASE_ACCESS_TOKEN:-$(security find-generic-password -s CFB_PICKEM__SUPABASE_ACCESS_TOKEN -w)} \
    supabase db query --remote${HOME_REF:+=$HOME_REF} --yes -o table -f "$f" < /dev/null)
  rm -f "$f"
}
case "${1:-status}" in
  on|off) [[ "${2:-}" =~ ^(hunt|caper)$ ]] || { sed -n '2,5p' "$0"; exit 1; }
    run "update public.casino_story_cfg set enabled = $([[ $1 == on ]] && echo true || echo false) where game = '$2' returning game, enabled" ;;
  status) run "select 'switch' as what, game, case when enabled then 'on' else 'off' end as value from public.casino_story_cfg
      union all select 'runs going', game, count(*)::text from public.casino_rounds where game in ('hunt', 'caper') and status = 'open' group by game
      union all select 'played', game, public.casino_name(user_id) || ': ' || runs || ' runs, out ' || escapes || ', best ' || round(x, 2) || 'x' from public.casino_story_best where runs > 0 order by 1, 2, 3" ;;
  *) sed -n '2,5p' "$0"; exit 1 ;;
esac
