#!/bin/bash
# Picky's security desk (docs/casino.md), on production. At once, no deploy.
#   tools/casino/security.sh status                  the switches, when the desk last looked, the last cases
#   tools/casino/security.sh show <case>             what set it off
#   tools/casino/security.sh yes | no <case>         a case that waits for Charlie: do what it says, or drop it (that rule never acts by itself again)
#   tools/casino/security.sh undo <case>             the time-out and the badge end now, and any chips it took come back
#   tools/casino/security.sh detect-on | detect-off  looking for cheats at all
#   tools/casino/security.sh punish-on | punish-off  punishing by itself. Off: cases are only written down, and every time-out and badge ends at once
#   tools/casino/security.sh doubling-on | doubling-off  the warning and the time-out for doubling the bet after every loss. Off: both end at once.
#                                                    On again after an undo: it acts by itself again
#   tools/casino/security.sh bouncers-on | bouncers-off  Tiny and Moose at the table of whoever is doubling (or counting cards): only what they see counts.
#                                                    Off: they leave at once, and doubling gets the plain warning and time-out again
# SECURITY_DB=postgres://... runs it on another database (tests).
set -euo pipefail
HOME_REF=$(jq -r .ref ~/cfb-pickem-private/casino_home.json 2> /dev/null || true)   # the casino's own database, when it lives there (home.sh)
cd "$(dirname "$0")/../.."
run() {
  if [[ -n "${SECURITY_DB:-}" ]]; then psql "$SECURITY_DB" -v ON_ERROR_STOP=1 -c "$1"; return; fi
  local f; f=$(mktemp /tmp/security.XXXXXX); echo "$1" > "$f"
  SUPABASE_ACCESS_TOKEN=${SUPABASE_ACCESS_TOKEN:-$(security find-generic-password -s CFB_PICKEM__SUPABASE_ACCESS_TOKEN -w)} \
    supabase db query --remote${HOME_REF:+=$HOME_REF} --yes -o table -f "$f" < /dev/null
  rm -f "$f"
}
num() { [[ "${1:-}" =~ ^[0-9]+$ ]] || { sed -n '2,13p' "$0"; exit 1; }; }
cfg() { run "update public.casino_security_cfg set $1, updated_at = now() where id returning detect, punish, punish_since"; }
case "${1:-status}" in
  yes) num "${2:-}"; run "select public.casino_case_decide($2, true)" ;;
  no) num "${2:-}"; run "select public.casino_case_decide($2, false)" ;;
  undo) num "${2:-}"; run "select public.casino_case_undo($2)" ;;
  show) num "${2:-}"; run "select id, name, rule, status, happened_at at time zone 'America/Chicago' as happened, minutes, take, taken, evidence from public.casino_cases where id = $2" ;;
  detect-on) cfg "detect = true" ;;
  detect-off) cfg "detect = false" ;;
  # only for what happens from now on: nobody is ever punished for something from before
  punish-on) cfg "punish_since = case when punish then punish_since else now() end, punish = true" ;;
  # only play from now on counts
  doubling-on) run "update public.casino_security_cfg set doubling = true, doubling_since = now(), updated_at = now() where id returning detect, punish, doubling, doubling_since" ;;
  doubling-off) run "update public.casino_security_cfg set doubling = false, updated_at = now() where id returning detect, punish, doubling" ;;
  bouncers-on) run "update public.casino_security_cfg set bouncers = true, bouncers_since = now(), updated_at = now() where id returning detect, punish, doubling, bouncers, bouncers_since" ;;
  bouncers-off) run "update public.casino_security_cfg set bouncers = false, updated_at = now() where id returning detect, punish, doubling, bouncers" ;;
  punish-off) cfg "punish = false" ;;
  status) run "select detect, punish, punish_since at time zone 'America/Chicago' as punish_since, doubling, doubling_since at time zone 'America/Chicago' as doubling_since, bouncers, bouncers_since at time zone 'America/Chicago' as bouncers_since from public.casino_security_cfg"
    run "select id, name, rule, status, to_char(created_at at time zone 'America/Chicago', 'Mon DD HH12:MI AM') as at, minutes, take, taken from public.casino_cases order by id desc limit 20"
    run "select casino_name(user_id) as bouncers_with, reason, to_char(started_at at time zone 'America/Chicago', 'Mon DD HH12:MI AM') as came, shown_at is not null as shown, seen, snuck, ended_at is null and until > now() as there from public.casino_watch order by id desc limit 10"
    [[ -n "${SECURITY_DB:-}" ]] || python3 -I -c "import os,time; print('the desk last looked', round((time.time() - os.path.getmtime(os.path.expanduser('~/cfb-pickem-private/casino-security/state/state.json'))) / 60), 'min ago')" 2> /dev/null || echo "the desk has not looked yet" ;;
  *) sed -n '2,13p' "$0"; exit 1 ;;
esac
