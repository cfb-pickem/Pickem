#!/bin/zsh
# Copy the site to /tmp/casino-site pointed at the LOCAL Supabase stack
# (supabase start in /tmp/casino-local), for the playoff / commissioner E2E
# cases that can't be staged on production without touching the real seeds.
#   tools/casino/e2e/local-site.sh <api_url> <anon_key> [dest, default /tmp/casino-site]
set -e
root=${0:A:h:h:h:h}
api=$1; anon=$2; dest=${3:-/tmp/casino-site}
rm -rf $dest && mkdir -p $dest
rsync -a --exclude .git --exclude node_modules --exclude server --exclude tools --exclude reports --exclude docs "$root/" $dest/
cd $dest
python3 - "$api" "$anon" <<'PY'
import sys, re, glob
api, anon = sys.argv[1], sys.argv[2]
p = 'js/supabaseClient.js'
s = open(p).read()
s = re.sub(r"'https://vopdioszofwdkwnujtiq\.supabase\.co'", repr(api), s)
s = re.sub(r"'eyJ[^']+'", repr(anon), s)
open(p, 'w').write(s)
for h in glob.glob('*.html'):
    t = open(h).read().replace('https://vopdioszofwdkwnujtiq.supabase.co', api + ' https://vopdioszofwdkwnujtiq.supabase.co')
    # the Realtime socket (live tables) too
    t = t.replace('wss://vopdioszofwdkwnujtiq.supabase.co', api.replace('http', 'ws', 1) + ' wss://vopdioszofwdkwnujtiq.supabase.co')
    open(h, 'w').write(t)
PY
echo "site at $dest -> $api"
