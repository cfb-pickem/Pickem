#!/bin/zsh
# Every casino test in one command (CI style: exits non-zero on the first failing stage).
#   tools/casino/test-all.sh          # fast suite: node unit/property/parity tests, SQL tests, Picky casino tests
#   tools/casino/test-all.sh --long   # plus the Monte Carlo RTP run (several minutes; writes tools/casino/rtp/REPORT.md)
# The Playwright runs need a local Supabase + site and stay separate (tools/casino/e2e/*.mjs).
set -e; setopt pipefail
here=${0:A:h}; root=${here:h:h}
cd $here
[[ -d node_modules/fast-check ]] || npm ci --silent
echo "== node tests"
node --test $here/*.test.mjs
echo "== SQL tests"
zsh $here/run.sh
echo "== Picky casino tests"
py=python3
for c in $PICKY_PY $root/server/.venv/bin/python ~/cfb-pickem/server/.venv/bin/python; do
  [[ -x $c ]] && { py=$c; break; }
done
(cd $root/server && $py test_casino.py | tail -1)
if [[ $1 == --long ]]; then
  echo "== Monte Carlo RTP (long)"
  node $here/rtp/run.mjs
fi
echo "ALL CASINO TESTS PASSED"
