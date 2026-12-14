#!/bin/zsh
# Build the Go brain proxy from this directory and install it at the stable path the LaunchAgent runs
# (/Users/Agent/picky-brain-proxy/brain-proxy: outside the picky-live worktree, so a Picky release never swaps it).
#   tools/brain/brainproxy/install.sh [--restart]     --restart = kickstart com.pickem.brain-proxy afterwards
# Tests first (go test); the old binary stays as brain-proxy.prev.
setopt pipefail errexit
HERE=${0:A:h}
DEST=${PICKY_BRAIN_PROXY_DIR:-/Users/Agent/picky-brain-proxy}
GO=${GO:-/opt/homebrew/bin/go}
cd $HERE
$GO vet ./...
$GO test -count=1 ./...
mkdir -p $DEST
$GO build -trimpath -ldflags "-s -w" -o $DEST/brain-proxy.new .
[ -f $DEST/brain-proxy ] && cp -p $DEST/brain-proxy $DEST/brain-proxy.prev
mv -f $DEST/brain-proxy.new $DEST/brain-proxy
cp -p rollback.sh $DEST/rollback.sh
cp -p ../com.pickem.brain-proxy.python.plist $DEST/com.pickem.brain-proxy.python.plist
print "installed $DEST/brain-proxy ($(git -C $HERE rev-parse --short HEAD 2>/dev/null))"
if [ "$1" = "--restart" ]; then
  launchctl kickstart -k gui/$(id -u)/com.pickem.brain-proxy
  sleep 1
  curl -s -m 5 -w ' %{http_code}\n' http://127.0.0.1:18141/health
fi
