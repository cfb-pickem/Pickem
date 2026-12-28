#!/bin/bash
# Picky Punishment, Margin Call, the $100 Million Club, Too Big to Fail and Grudge Match (docs/casino.md), on production. At once, no deploy.
#   tools/casino/friends.sh status                                        what's on, and how much each has been used
#   tools/casino/friends.sh on | off punish|margin|club100|bailout|grudge|ad off = the page never mentions it; nothing anybody has is touched
#   off ad: Picky Punishment (the wife version) comes back where the ad for Picky's Store was. The ad needs punish on, and the store open
#   (off club100 while somebody is inside: they're on the $10 Million Club floor at the next read)
# FRIENDS_DB=postgres://... runs it on another database (tests).
set -euo pipefail
HOME_REF=$(jq -r .ref ~/cfb-pickem-private/casino_home.json 2> /dev/null || true)   # the casino's own database, when it lives there (home.sh)
here=$(cd "$(dirname "$0")" && pwd)
run() {
  if [[ -n "${FRIENDS_DB:-}" ]]; then psql "$FRIENDS_DB" -v ON_ERROR_STOP=1 -c "$1"; return; fi
  local f; f=$(mktemp /tmp/friends.XXXXXX); echo "$1" > "$f"
  (cd "$here/../.." && SUPABASE_ACCESS_TOKEN=${SUPABASE_ACCESS_TOKEN:-$(security find-generic-password -s CFB_PICKEM__SUPABASE_ACCESS_TOKEN -w)} \
    supabase db query --remote${HOME_REF:+=$HOME_REF} --yes -o table -f "$f" < /dev/null)
  rm -f "$f"
}
case "${1:-status}" in
  on|off) [[ "${2:-}" =~ ^(punish|margin|club100|bailout|grudge|ad)$ ]] || { sed -n '2,7p' "$0"; exit 1; }
    run "update public.casino_extras_cfg set enabled = $([[ $1 == on ]] && echo true || echo false) where part = '$2' returning part, enabled" ;;
  status) run "select 'switch' as what, part as name, case when enabled then 'on' else 'off' end as value from public.casino_extras_cfg
      union all select 'margin calls', status, count(*)::text from public.casino_margin group by status
      union all select 'bailouts', pick, count(*) || ' tried, ' || count(*) filter (where won) || ' worked' from public.casino_bailouts group by pick
      union all select 'grudge matches', coalesce(how, case when off_at is not null then 'called off' when ends_at < now() then 'ran out' else 'open' end), count(*) || ', ' || count(b) || ' taken' from public.casino_grudges group by 2
      union all select 'member', 'No. ' || no, public.casino_name(user_id) from public.casino_club100 where no is not null
      union all select 'punishments', 'six refills', count(shown_at)::text from public.casino_broke_nights
      union all select 'ads', name || ', last shown to', count(*)::text from public.casino_play_streaks join public.casino_store_items on id = ad_seen[1] group by name
      union all select 'punishments', 'half an hour straight', coalesce(sum(shown), 0)::text from public.casino_play_streaks order by 1, 2" ;;
  *) sed -n '2,7p' "$0"; exit 1 ;;
esac
