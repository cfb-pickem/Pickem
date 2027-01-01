#!/bin/zsh
# The Rose Bowl's lock follows the real kickoff (supabase/migrations/20270101210000_rose_bowl_locks_at_real_kick.sql),
# on a throwaway local Postgres with production's pick policies and score feed function. Never touches production.
#   tools/real-kick/run.sh
set -e
export LC_ALL=${LC_ALL:-en_US.UTF-8}
here=${0:A:h}; root=${here:h:h}; mig=$root/supabase/migrations
PGBIN=${PGBIN:-/opt/homebrew/opt/postgresql@17/bin}
data=$(mktemp -d /tmp/real-kick-pg.XXXXXX)
$PGBIN/initdb -D $data -U postgres --auth=trust -E UTF8 >/dev/null
$PGBIN/pg_ctl -D $data -o "-p 54339 -k $data -c listen_addresses=''" -l $data/log start >/dev/null
trap "$PGBIN/pg_ctl -D $data stop -m fast >/dev/null; rm -rf $data" EXIT
sleep 1
P=($PGBIN/psql -h $data -p 54339 -U postgres -d postgres -v ON_ERROR_STOP=1 -q -tA)
$P -f $root/tools/playoff-picks/mirror.sql >/dev/null
$P -f $mig/20261201120000_tiebreakers_lock_at_their_own_kickoff.sql >/dev/null
$P -f $mig/20261204233000_commissioner_reveal_now.sql >/dev/null
$P -f $root/tools/reveal-gate/setup.sql >/dev/null
$P -f $mig/20261205020000_picks_hidden_until_site_reveal.sql >/dev/null
$P -c 'create schema if not exists extensions; alter table all_games add if not exists status_name text, add if not exists "Period" int,
  add if not exists "Clock" text, add if not exists "Network" text, add if not exists espn_url text, add if not exists possession text,
  add if not exists is_red_zone boolean, add if not exists network_logo text, add if not exists "SourceUpdatedAt" timestamptz,
  add if not exists home_espn_id int;' >/dev/null
# the live espn_team_is, espn_clean_clock and apply_espn_scoreboard, lifted out of their migrations
/usr/bin/python3 -I - $mig > $data/feed.sql <<'PY'
import re, sys
for f, name in (('20261202190000_orient_espn_numbers_to_our_home', 'espn_team_is'), ('20261030230000_ten_second_scores', 'espn_clean_clock'),
                ('20261205040000_orient_espn_scores_to_our_home', 'apply_espn_scoreboard')):
    s = open(f'{sys.argv[1]}/{f}.sql').read(); a = s.index('create or replace function public.' + name)
    tag = re.search(r'\$\w*\$', s[a:]).group(0); b = s.index(tag, s.index(tag, a) + len(tag)) + len(tag)
    print(s[a:b].rstrip(';') + ';\n')
PY
$P -f $data/feed.sql >/dev/null
$P -f $mig/20270101210000_rose_bowl_locks_at_real_kick.sql >/dev/null
out=$($P -f $here/test.sql 2>&1 | grep -E "PASS|FAIL|ERROR" | sed 's/^.*NOTICE:  //'); echo $out
[[ $out != *FAIL* && $out != *ERROR* && $out == *PASS* ]]
