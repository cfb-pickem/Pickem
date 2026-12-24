#!/bin/zsh
# Run one bug's reproduction and say what it shows. Used inside the box (tools/bugs/box.py) by the checker, the fixer and the desk.
#   tools/bugs/repro.sh tools/casino/sql/bug_new.test.sql     SQL, on a fresh local Postgres
#   tools/bugs/repro.sh tools/casino/bug_new.test.mjs         node --test, page logic only
#   tools/bugs/repro.sh tools/casino/e2e/bug_new.mjs          a browser script against a fresh private casino ($BASE)
# A reproduction fails with a message that starts "BUG:" while the bug is there and passes once it's fixed.
# Last line: RESULT: bug | clean | broken (it failed some other way, or never ran).
f=${1:?which file}; port=${BOX_PORT:-8990}; out=$(mktemp ${TMPDIR:-/tmp}/repro.XXXXXX)
[[ -f $f ]] || { echo "no such file: $f"; echo "RESULT: broken"; exit 2; }
stack() { tools/bugs/stack.sh $port || { echo "RESULT: broken"; exit 2; }; source ${CZLITE_HOME:-/tmp/czlite}/$port/env.sh; }
case $f in
  tools/casino/sql/*.test.sql) tools/casino/run.sh ${${f:t}%.test.sql} > $out 2>&1; code=$? ;;
  tools/casino/e2e/*.mjs) stack; perl -e 'alarm 240; exec @ARGV' node $f local --base $BASE > $out 2>&1; code=$? ;;
  tools/casino/*.test.mjs) perl -e 'alarm 120; exec @ARGV' node --test $f > $out 2>&1; code=$? ;;
  *) echo "a reproduction can't live there"; echo "RESULT: broken"; exit 2 ;;
esac
tail -c 6000 $out; echo
if [[ $code == 0 ]]; then echo "RESULT: clean"; exit 0; fi
if grep -qE '(^|[^A-Za-z])BUG: ' $out; then echo "RESULT: bug"; exit 1; fi
echo "RESULT: broken"; exit 2
