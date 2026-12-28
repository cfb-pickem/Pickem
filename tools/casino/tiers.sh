#!/bin/bash
# Picky Tower and the prize windows (docs/casino.md), on production. At once, no deploy.
#   tools/casino/tiers.sh status                    what's on, who's on which floor, the windows, who has what
#   tools/casino/tiers.sh on | off tax|prizes|tower|ladder|bonus     off prizes = nothing can be won, windows closed; wins are kept
#                                                   off tower = no people in the picture, no name plates. Both off = no picture
#                                                   off tax = nobody is billed, nothing pops up. on tax = everybody in a club now gets the pop-up
#                                                   first, and nobody is billed until a day after they've seen it
#                                                   off ladder = every blackjack table plays the main floor's rules (from the next hand)
#   tools/casino/tiers.sh on | off share           on = half of each bill goes to everybody under 10,000,000, in bonus bets. off = all of it leaves the game,
#                                                   and nothing from then is handed out later. off tax = no bills, so nothing to share either.
#                                                   Either way a bonus somebody already has is theirs to bet until it runs out
#   tools/casino/tiers.sh on | off bonus           off = no bonus bet can be placed, nobody sees theirs, and nothing is shared out (it's how shares are
#                                                   paid). Their 5 AM clock keeps going
#   tools/casino/tiers.sh tax-start                 bill everybody in a club right now for today, no free day, then every 5 AM. Never twice a day
#   tools/casino/tiers.sh tax-show "TEAM NAME"      show the tax pop-up once to somebody who may be under the line
# TIERS_DB=postgres://... runs it on another database (tests).
set -euo pipefail
HOME_REF=$(jq -r .ref ~/cfb-pickem-private/casino_home.json 2> /dev/null || true)   # the casino's own database, when it lives there (home.sh)
here=$(cd "$(dirname "$0")" && pwd)
run() {
  if [[ -n "${TIERS_DB:-}" ]]; then psql "$TIERS_DB" -v ON_ERROR_STOP=1 -c "$1"; return; fi
  local f; f=$(mktemp /tmp/tiers.XXXXXX); echo "$1" > "$f"
  (cd "$here/../.." && SUPABASE_ACCESS_TOKEN=${SUPABASE_ACCESS_TOKEN:-$(security find-generic-password -s CFB_PICKEM__SUPABASE_ACCESS_TOKEN -w)} \
    supabase db query --remote${HOME_REF:+=$HOME_REF} --yes -o table -f "$f" < /dev/null)
  rm -f "$f"
}
case "${1:-status}" in
  on|off) [[ "${2:-}" =~ ^(tax|prizes|tower|ladder|share|bonus)$ ]] || { sed -n '2,18p' "$0"; exit 1; }
    run "update public.casino_tier_cfg set enabled = $([[ $1 == on ]] && echo true || echo false) where part = '$2' returning part, enabled"
    [[ "$1 $2" != 'on tax' ]] || run "insert into public.casino_tax_notices (user_id, tier, show_once) select w.user_id, public.casino_tax_tier(public.casino_total(w.user_id)), true from public.casino_wallets w where public.casino_total(w.user_id) >= public.casino_tax_line('tenm') on conflict do nothing returning public.casino_name(user_id) as gets_the_pop_up" ;;
  tax-start) run "select public.casino_tax_start()" ;;
  tax-show) [[ "${2:-}" =~ ^[A-Za-z0-9\ .\'-]+$ ]] || { sed -n '2,18p' "$0"; exit 1; }
    run "insert into public.casino_tax_notices (user_id, tier, show_once) select w.user_id, 'tenm', true from public.casino_wallets w where public.casino_name(w.user_id) = '${2//\'/\'\'}' on conflict (user_id, tier) do nothing returning public.casino_name(user_id) as gets_the_pop_up" ;;
  status) run "select 'switch' as what, part as name, case when enabled then 'on' else 'off' end as value from public.casino_tier_cfg
      union all select 'floor ' || public.casino_floor_of(w.user_id), public.casino_name(w.user_id), public.casino_total(w.user_id)::text from public.casino_wallets w where public.casino_floor_of(w.user_id) <> 'main'
      union all select 'window ' || win, item, to_char(since at time zone 'America/Chicago', 'Mon DD HH24:MI') from public.casino_prize_windows
      union all select 'tax ' || t.day || ' ' || t.state, public.casino_name(t.user_id), t.amount::text from public.casino_tax t where t.day > current_date - 7
      union all select 'tax ' || s.day || ' share', public.casino_name(s.user_id), sum(s.amount)::text from public.casino_tax_shares s where s.day > current_date - 7 group by s.day, s.user_id
      union all select 'tax ' || t.day || ' Picky''s cut', 'Picky', sum(t.amount - coalesce((select sum(s.amount) from public.casino_tax_shares s where s.payer = t.user_id and s.day = t.day), 0))::text from public.casino_tax t where t.day > current_date - 7 and t.split_at is not null group by t.day
      union all select 'bonus until ' || to_char(b.expires_at at time zone 'America/Chicago', 'Mon DD HH24:MI'), public.casino_name(b.user_id), b.remaining || ' of ' || b.granted from public.casino_bonus b
      union all select 'tax pop-up ' || n.tier, public.casino_name(n.user_id), coalesce(to_char(n.seen_at at time zone 'America/Chicago', 'Mon DD HH24:MI'), 'not seen yet') from public.casino_tax_notices n
      union all (select distinct on (item) 'owner of ' || item, public.casino_name(user_id), to_char(at at time zone 'America/Chicago', 'Mon DD HH24:MI') from public.casino_prize_wins order by item, id desc) order by 1, 2" ;;
  *) sed -n '2,18p' "$0"; exit 1 ;;
esac
