#!/bin/bash
# The Featured deck at the top of Picky's Store (docs/casino.md, "The Featured deck"), on production. At once, no deploy.
#   tools/casino/featured.sh status            what's pinned or hidden, and how liked each item is (no names: it doesn't know any)
#   tools/casino/featured.sh pin ID...         these first, in this order ("pin" alone: no pins)
#   tools/casino/featured.sh hide | show ID    never in the deck (still for sale), or allowed again
#   tools/casino/featured.sh learn on | off    off: nothing counted or used, the deck is the hand-picked starters
#   tools/casino/featured.sh forget TEAM       that team's own taps, gone (our tests)
# IDs are the ones in items.json (turf, tax-shirt, cap-30). FEATURED_DB=postgres://... runs it on another database (tests).
set -euo pipefail
HOME_REF=$(jq -r .ref ~/cfb-pickem-private/casino_home.json 2> /dev/null || true)
here=$(cd "$(dirname "$0")" && pwd)
run() {
  if [[ -n "${FEATURED_DB:-}" ]]; then psql "$FEATURED_DB" -v ON_ERROR_STOP=1 -c "$1"; return; fi
  local f; f=$(mktemp /tmp/featured.XXXXXX); echo "$1" > "$f"
  (cd "$here/../.." && SUPABASE_ACCESS_TOKEN=${SUPABASE_ACCESS_TOKEN:-$(security find-generic-password -s CFB_PICKEM__SUPABASE_ACCESS_TOKEN -w)} \
    supabase db query --remote${HOME_REF:+=$HOME_REF} --yes -o table -f "$f" < /dev/null)
  rm -f "$f"
}
usage() { sed -n '2,8p' "$0"; exit 1; }
ids() { for i in "$@"; do [[ $i =~ ^[a-z0-9-]+$ ]] || { echo "not an item's id: $i"; exit 1; }; done; }
known() { echo "(select coalesce(array_agg(x order by n), '{}') from unnest(array[$(printf "'%s'," "$@" | sed 's/,$//')]::text[]) with ordinality u(x, n) where exists (select 1 from public.casino_store_items where id = x))"; }
case "${1:-status}" in
  pin) shift; ids "$@"
    if (( $# )); then run "update public.casino_store_show set pins = $(known "$@") where id returning pins"; else run "update public.casino_store_show set pins = '{}' where id returning pins"; fi ;;
  hide) [[ $# == 2 ]] || usage; ids "$2"; run "update public.casino_store_show set hide = array_remove(hide, '$2') || $(known "$2"), pins = array_remove(pins, '$2') where id returning pins, hide" ;;
  show) [[ $# == 2 ]] || usage; ids "$2"; run "update public.casino_store_show set hide = array_remove(hide, '$2') where id returning hide" ;;
  learn) [[ "${2:-}" =~ ^(on|off)$ ]] || usage; run "update public.casino_store_show set learn = $([[ $2 == on ]] && echo true || echo false) where id returning learn" ;;
  forget) [[ -n "${2:-}" ]] || usage; t=${2//\'/\'\'}
    run "with gone as (delete from public.casino_store_taps t using public.teams m where lower(m.team_name) = lower('$t') and m.user_id is not null and t.who = public.casino_store_who(m.user_id, t.item) returning 1) select count(*) as forgotten from gone" ;;
  status) run "select 'learning' as what, case when learn then 'on' else 'off' end as item, null as liked, null as people from public.casino_store_show
      union all select 'pinned', x, null, null from public.casino_store_show, unnest(pins) x
      union all select 'hidden', x, null, null from public.casino_store_show, unnest(hide) x
      union all (select case when counts then 'liked' else 'not counted (Charlie, tests)' end, item, round(sum(public.casino_store_heat(heat, at, now()))::numeric, 1)::text, count(*)::text
        from public.casino_store_taps group by counts, item order by counts desc, sum(public.casino_store_heat(heat, at, now())) desc)" ;;
  *) usage ;;
esac
