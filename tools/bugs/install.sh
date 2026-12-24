#!/bin/zsh
# Install or update the bug desk (docs/casino.md, "Report a bug") from this checkout, and (re)start it.
#   tools/bugs/install.sh            copy the program and its packages to ~/bug-desk, start com.pickem.bug-desk
#   tools/bugs/install.sh --files    only copy (nothing starts)
# The program runs from its own copy: a fix it ships never changes the desk itself.
set -euo pipefail
here=${0:A:h}; root=${here:h:h}; desk=${BUG_DESK:-$HOME/bug-desk}; label=com.pickem.bug-desk; plist=~/Library/LaunchAgents/$label.plist
umask 077; mkdir -p $desk/{app/prompts,state,deps/bin,deps/tools/casino/e2e}
cp $here/{desk,box,guard}.py $here/safari.mjs $desk/app/; cp $here/prompts/*.md $desk/app/prompts/
# packages the boxes read: the repo's own, installed from its lock files
cp $root/package.json $root/package-lock.json $desk/deps/
cp $root/tools/casino/package.json $root/tools/casino/package-lock.json $desk/deps/tools/casino/
cp $root/tools/casino/e2e/{package.json,lib.mjs} $here/live.mjs $desk/deps/tools/casino/e2e/
[[ -d $desk/deps/node_modules ]] || (cd $desk/deps && npm ci --silent)
[[ -d $desk/deps/tools/casino/node_modules ]] || (cd $desk/deps/tools/casino && npm ci --silent)
[[ -d $desk/deps/tools/casino/e2e/node_modules ]] || (cd $desk/deps/tools/casino/e2e && npm install --no-package-lock --silent)
[[ -x $desk/deps/bin/postgrest ]] || cp ${POSTGREST:-/tmp/czlite/bin/postgrest} $desk/deps/bin/postgrest
if [[ ! -e $desk/repo ]]; then
  git -C $HOME/cfb-pickem fetch -q origin main
  git -C $HOME/cfb-pickem worktree add --detach $desk/repo origin/main
fi
[[ -d $desk/repo/supabase/.temp ]] || cp -R $HOME/cfb-pickem/supabase/.temp $desk/repo/supabase/.temp
echo "files are in $desk"
[[ ${1:-} == --files ]] && exit 0
cat > $plist <<P
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
  <key>Label</key><string>$label</string>
  <key>ProgramArguments</key><array><string>$HOME/drake-3.0/venv/bin/python3</string><string>-I</string><string>-B</string><string>$desk/app/desk.py</string><string>run</string></array>
  <key>EnvironmentVariables</key><dict><key>PATH</key><string>/opt/homebrew/bin:/usr/bin:/bin:/usr/sbin:/sbin</string><key>LANG</key><string>en_US.UTF-8</string></dict>
  <key>WorkingDirectory</key><string>$desk</string>
  <key>RunAtLoad</key><true/><key>KeepAlive</key><true/><key>ThrottleInterval</key><integer>60</integer>
  <key>ProcessType</key><string>Background</string><key>LowPriorityIO</key><true/><key>Nice</key><integer>5</integer>
  <key>StandardOutPath</key><string>$desk/run.log</string><key>StandardErrorPath</key><string>$desk/run.log</string>
</dict></plist>
P
launchctl bootout gui/$UID/$label 2>/dev/null && sleep 2 || true
launchctl bootstrap gui/$UID $plist
sleep 4; launchctl print gui/$UID/$label | grep -E '^\s(state|pid)'; tail -2 $desk/run.log
