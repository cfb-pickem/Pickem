#!/bin/bash
# The Members' Lounge and Picky's Store (docs/casino.md), on production. At once, no deploy. Tells nobody.
#   tools/casino/lounge.sh status                      what's open, what's for sale, who holds a pass, the orders
#   tools/casino/lounge.sh open | close                the lounge: closed = nobody sees it or can call its games (previews still can)
#   tools/casino/lounge.sh on | off plinko|rocket      one game
#   tools/casino/lounge.sh store on | off              the store's page and its links (store.mjs go opens it the first time)
#   tools/casino/lounge.sh preview | gift | end TEAM   a look while it's hidden, a pass for free, or no more pass
# LOUNGE_DB=postgres://... runs it on another database (tests).
set -euo pipefail
HOME_REF=$(jq -r .ref ~/cfb-pickem-private/casino_home.json 2> /dev/null || true)   # the casino's own database, when it lives there (home.sh)
here=$(cd "$(dirname "$0")" && pwd)
run() {
  if [[ -n "${LOUNGE_DB:-}" ]]; then psql "$LOUNGE_DB" -v ON_ERROR_STOP=1 -c "$1"; return; fi
  local f; f=$(mktemp /tmp/lounge.XXXXXX); echo "$1" > "$f"
  (cd "$here/../.." && SUPABASE_ACCESS_TOKEN=${SUPABASE_ACCESS_TOKEN:-$(security find-generic-password -s CFB_PICKEM__SUPABASE_ACCESS_TOKEN -w)} \
    supabase db query --remote${HOME_REF:+=$HOME_REF} --yes -o table -f "$f" < /dev/null)
  rm -f "$f"
}
usage() { sed -n '2,7p' "$0"; exit 1; }
onoff() { [[ $1 == on ]] && echo true || { [[ $1 == off ]] && echo false; } || usage; }
case "${1:-status}" in
  open|close) run "update public.casino_lounge_cfg set open = $([[ $1 == open ]] && echo true || echo false) where id returning open" ;;
  on|off) [[ "${2:-}" =~ ^(plinko|rocket)$ ]] || usage
    run "update public.casino_lounge_cfg set $2 = $(onoff "$1") where id returning plinko, rocket" ;;
  store) v=$(onoff "${2:-}")
    run "update public.casino_lounge_cfg set store = $v where id and (not $v or exists (select 1 from public.casino_store_items)) returning store" ;;
  preview|gift|end) [[ -n "${2:-}" ]] || usage
    t=${2//\'/\'\'}; run "select public.casino_lounge_set('$t', '$1') as done" ;;
  status) run "select 'switch' as what, x.k as name, case when x.v then 'on' else 'off' end as value from public.casino_lounge_cfg c, lateral (values ('lounge', c.open), ('The Drop', c.plinko), ('Moonshot', c.rocket), ('store', c.store)) x(k, v)
      union all select 'shop', coalesce(shop_id, 'none connected'), coalesce('last heard ' || (heard_at at time zone 'America/Chicago')::timestamp(0), 'never heard') from public.casino_lounge_cfg
      union all select 'for sale', name, price from public.casino_store_items
      union all select 'pass', public.casino_name(user_id), kind || coalesce(', ended: ' || ended_why, '') from public.casino_lounge_passes
      union all select 'order', store || ' ' || left(ref, 8), status || case when claimed_at is null then ', not claimed' else ', ' || coalesce(public.casino_name(user_id), 'gone') end from public.casino_merch_orders order by 1 desc, 2" ;;
  *) usage ;;
esac
