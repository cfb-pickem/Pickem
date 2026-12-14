#!/bin/zsh
# One command back to the Python brain proxy (server/brain_proxy.py), same label com.pickem.brain-proxy:
#   /Users/Agent/picky-brain-proxy/rollback.sh            [--dry-run]
# Puts the Python plist (kept in ~/Library/LaunchAgents/disabled/ at cutover, copy next to this script) back in
# ~/Library/LaunchAgents, keeps the Go one as disabled/com.pickem.brain-proxy.go.plist, bootout + bootstrap, then waits
# for the proxy to answer. Never touches llama-server (com.pickem.minicpm5).
# Test overrides: LA=<LaunchAgents dir> L=<label> PORT=<port> PYPLIST=<python plist>
setopt pipefail
DRY=0; [ "$1" = "--dry-run" ] && DRY=1
HERE=${0:A:h}
LA=${LA:-$HOME/Library/LaunchAgents}
L=${L:-com.pickem.brain-proxy}
PORT=${PORT:-18141}
U=gui/$(id -u)
PYPLIST=${PYPLIST:-$LA/disabled/$L.plist}
[ -f $PYPLIST ] || PYPLIST=$HERE/$L.python.plist
say() { print -r -- "$(date '+%F %T') brain-proxy rollback: $*"; }
run() { if [ $DRY = 1 ]; then say "[dry-run] $*"; else "$@"; fi; }
[ -f $PYPLIST ] || { say "no Python plist found ($LA/disabled/$L.plist, $HERE/$L.python.plist)"; exit 1; }
grep -q brain_proxy.py $PYPLIST || { say "$PYPLIST doesn't run brain_proxy.py"; exit 1; }
plutil -lint -s $PYPLIST || exit 1
say "-> Python ($PYPLIST)"
if [ -f $LA/$L.plist ] && ! grep -q brain_proxy.py $LA/$L.plist; then  # the Go one: keep it
  run mkdir -p $LA/disabled
  run cp -p $LA/$L.plist $LA/disabled/$L.go.plist
fi
run cp -p $PYPLIST $LA/$L.plist
run launchctl bootout $U/$L 2>/dev/null; [ $DRY = 1 ] || sleep 2
if [ $DRY = 0 ]; then
  launchctl bootstrap $U $LA/$L.plist 2>/dev/null || { sleep 3; launchctl bootstrap $U $LA/$L.plist 2>/dev/null; } \
    || { sleep 5; launchctl bootstrap $U $LA/$L.plist; } || { say "bootstrap FAILED"; exit 1; }
  for i in {1..40}; do
    code=$(curl -s -o /dev/null -w '%{http_code}' -m 2 http://127.0.0.1:$PORT/api/version)
    [ "$code" = 200 ] && break
    sleep 0.5
  done
  pid=$(launchctl print $U/$L 2>/dev/null | awk '/^\tpid =/{print $3}')
  cmd=$(ps -o command= -p ${pid:-0} 2>/dev/null)
  if [ "$code" = 200 ] && [[ $cmd = *brain_proxy.py* ]]; then
    say "Python proxy up (pid $pid), /health $(curl -s -o /dev/null -w '%{http_code}' -m 3 http://127.0.0.1:$PORT/health)"
  else
    say "FAILED: /api/version $code, pid ${pid:-none} ${cmd:0:120}"; exit 1
  fi
else
  say "[dry-run] bootstrap $U $LA/$L.plist, wait for :$PORT/api/version"
fi
