#!/bin/zsh
# A fresh private casino on this port (tools/casino/e2e/lite-stack.mjs), with the migrations as they are now.
# Then: source $CZLITE_HOME/<port>/env.sh     (the stack clears its own old folder when it starts)
port=${1:-${BOX_PORT:-8990}}; home=${CZLITE_HOME:-/tmp/czlite}; log=$home/$port.log
old=$(cat $home/$port.pid 2>/dev/null) && [[ -n $old ]] && kill $old 2>/dev/null && sleep 1
: > $log
node tools/casino/e2e/lite-stack.mjs --port $port --root $PWD > $log 2>&1 < /dev/null &!
echo $! > $home/$port.pid
for i in {1..240}; do
  grep -q ready $log && exit 0
  kill -0 $(cat $home/$port.pid) 2>/dev/null || break
  sleep 0.25
done
echo "the casino didn't start:"; tail -20 $log; exit 1
