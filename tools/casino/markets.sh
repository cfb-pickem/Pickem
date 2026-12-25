#!/bin/bash
# The big board (docs/casino.md, "The big board"), on production.
#   tools/casino/markets.sh status               on or off, how many questions, open tickets, problems, last reads
#   tools/casino/markets.sh off | on             the switch; takes effect at once, no deploy. Open tickets still settle and cash out.
#   tools/casino/markets.sh find <words>         event and question numbers for hide
#   tools/casino/markets.sh hide | show <what>   a shelf (crypto, politics...), event:<number> or question:<number>
# SPORTS_DB=postgres://... runs it on another database (tests).
set -euo pipefail
HOME_REF=$(jq -r .ref ~/cfb-pickem-private/casino_home.json 2> /dev/null || true)   # the casino's own database, when it lives there (home.sh)
cd "$(dirname "$0")/../.."
run() {
  if [[ -n "${SPORTS_DB:-}" ]]; then psql "$SPORTS_DB" -v ON_ERROR_STOP=1 -c "$1"; return; fi
  local f; f=$(mktemp /tmp/markets.XXXXXX); echo "$1" > "$f"
  SUPABASE_ACCESS_TOKEN=${SUPABASE_ACCESS_TOKEN:-$(security find-generic-password -s CFB_PICKEM__SUPABASE_ACCESS_TOKEN -w)} \
    supabase db query --remote${HOME_REF:+=$HOME_REF} --yes -o table -f "$f" < /dev/null
  rm -f "$f"
}
word() { [[ "$1" =~ ^[A-Za-z0-9\ .-]+$ ]] || { echo "letters, digits and spaces only"; exit 1; }; }
case "${1:-status}" in
  on)  run "update public.casino_mkt_cfg set enabled = true where id returning enabled" ;;
  off) run "update public.casino_mkt_cfg set enabled = false where id returning enabled" ;;
  find) word "${2:?what?}"; run "select 'event:' || e.id as event, e.title, e.cat, e.off, count(*) as questions, min('question:' || m.id || ' ' || m.question) as one_of_them from public.casino_mkt_events e
      join public.casino_mkt_markets m on m.event_id = e.id where (e.title || ' ' || m.question) ilike '%${2}%' and m.ends > now() group by e.id order by e.rank desc limit 20" ;;
  hide|show) v=$([[ $1 == hide ]] && echo true || echo false); what=${2:?a shelf, event:<number> or question:<number>}; word "${what/:/ }"
    case "$what" in
      event:*)    run "update public.casino_mkt_events set off = $v where id = '${what#event:}' returning title, off" ;;
      question:*) run "update public.casino_mkt_markets set off = $v where id = '${what#question:}' returning question, off" ;;
      *)          run "update public.casino_mkt_cats set active = not $v where key = '$what' returning label, active" ;;
    esac ;;
  status) run "select key as what, left(value::text, 300) as value from jsonb_each(public.casino_mkt_health())
      union all select 'shelf ' || k.key || case when k.active then '' else ' (hidden)' end, count(l.market_id) || ' questions' from public.casino_mkt_cats k left join public.casino_mkt_live(now()) l on l.cat = k.key group by k.key, k.active
      union all select 'last read of ' || part, to_char(at at time zone 'America/Chicago', 'Mon DD HH24:MI:SS') || coalesce(', ' || note, '') from public.casino_mkt_beat" ;;
  *) sed -n '2,8p' "$0"; exit 1 ;;
esac
