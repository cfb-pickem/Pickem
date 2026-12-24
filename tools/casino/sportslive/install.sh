#!/bin/bash
# Put the in-game feed on this Mac: copies run.mjs, logic.mjs and pregame.mjs to ~/sportslive and (re)starts com.pickem.sports-live.
# Run it again after any change to those files. Off: tools/casino/sportsbook.sh live-off (the program then only reads scores).
set -euo pipefail
here=$(cd "$(dirname "$0")" && pwd); to=$HOME/sportslive; label=com.pickem.sports-live; plist=$HOME/Library/LaunchAgents/$label.plist
mkdir -p "$to"
node --check "$here/run.mjs"
cp "$here/run.mjs" "$here/logic.mjs" "$here/pregame.mjs" "$to/"
cat > "$plist" <<EOF
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
<key>Label</key><string>$label</string>
<key>ProgramArguments</key><array><string>/opt/homebrew/bin/node</string><string>$to/run.mjs</string></array>
<key>EnvironmentVariables</key><dict><key>SPORTS_LIVE_SHADOW</key><string>${SPORTS_LIVE_SHADOW:-}</string></dict>
<key>WorkingDirectory</key><string>$to</string>
<key>RunAtLoad</key><true/><key>KeepAlive</key><true/><key>ThrottleInterval</key><integer>15</integer>
<key>StandardOutPath</key><string>$to/run.log</string><key>StandardErrorPath</key><string>$to/run.log</string>
</dict></plist>
EOF
plutil -lint "$plist" > /dev/null
launchctl bootout "gui/$(id -u)/$label" 2> /dev/null || true
for i in 1 2 3 4 5; do launchctl bootstrap "gui/$(id -u)" "$plist" 2> /dev/null && break; sleep 1; done
launchctl print "gui/$(id -u)/$label" | grep -E "state|pid"
