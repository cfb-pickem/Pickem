#!/bin/bash
# Lock a player in Evil Picky's Casino for a while (docs/casino.md, "Locked in Evil Picky's"), on production. At once, no deploy.
#   tools/casino/evil-lock.sh status                     who's locked in and until when
#   tools/casino/evil-lock.sh free "<team>"              let him out now (or call it off before it happens)
#   tools/casino/evil-lock.sh arm "<team>" <key> [hours] security comes for him the next time he tries to play (24 hours from then; the same key again changes nothing)
#   tools/casino/evil-lock.sh on "<team>" <key> [hours]  the same, right now and without the scene
#   tools/casino/evil-lock.sh offer "<team>"            he can get out by kidnapping Mrs. Picky, once he's been caught (kidnap.js)
# WHY and SAY (environment) are the two lines on his card. It ends by itself. LOCK_DB=postgres://... runs it on another database (tests).
set -euo pipefail
HOME_REF=$(jq -r .ref ~/cfb-pickem-private/casino_home.json 2> /dev/null || true)   # the casino's own database, when it lives there (home.sh)
cd "$(dirname "$0")/../.."
run() {
  if [[ -n "${LOCK_DB:-}" ]]; then psql "$LOCK_DB" -v ON_ERROR_STOP=1 -c "$1"; return; fi
  local f; f=$(mktemp /tmp/evil-lock.XXXXXX); echo "$1" > "$f"
  SUPABASE_ACCESS_TOKEN=${SUPABASE_ACCESS_TOKEN:-$(security find-generic-password -s CFB_PICKEM__SUPABASE_ACCESS_TOKEN -w)} \
    supabase db query --remote${HOME_REF:+=$HOME_REF} --yes -o table -f "$f" < /dev/null; local rc=$?
  rm -f "$f"; return $rc
}
q() { local a="'"; printf "'%s'" "${1//$a/$a$a}"; }
team() { echo "(select t.user_id from public.teams t where t.team_name = $(q "$1") and not coalesce(t.is_exhibition, false))"; }
case "${1:-status}" in
  status) run "select name, key, hours, to_char(locked_at at time zone 'America/Chicago', 'Mon DD HH12:MI AM') as since, to_char(until at time zone 'America/Chicago', 'Mon DD HH12:MI AM') as until,
      case when kidnap_at is not null then 'kidnapped Mrs. Picky' when freed_at is not null then 'let out' when locked_at is null then 'armed' when until <= now() then 'over' else 'LOCKED IN' end as now, seen_at is not null as saw_the_card, offer, public.casino_my_room(user_id) as room
      from public.casino_evil_locks order by id desc limit 20" ;;
  free) [[ -n "${2:-}" ]] || { sed -n '2,8p' "$0"; exit 1; }
    run "select public.casino_evil_free($(team "$2"))" ;;
  offer) [[ -n "${2:-}" ]] || { sed -n '2,8p' "$0"; exit 1; }
    run "update public.casino_evil_locks set offer = true where user_id = $(team "$2") and freed_at is null and (until > now() or locked_at is null) returning name, offer" ;;
  arm|on) [[ -n "${2:-}" && "${3:-}" =~ ^[A-Za-z0-9_-]+$ && "${4:-24}" =~ ^[0-9.]+$ ]] || { sed -n '2,8p' "$0"; exit 1; }
    run "select public.casino_evil_lock($(q "$3"), $(team "$2"), ${4:-24}, $(q "${WHY:-}"), $(q "${SAY:-}"), $([[ $1 = on ]] && echo true || echo false))" ;;
  *) sed -n '2,8p' "$0"; exit 1 ;;
esac
