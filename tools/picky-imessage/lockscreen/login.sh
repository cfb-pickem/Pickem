#!/bin/zsh
# Open picky's GUI session from Agent's console via fast user switching, unattended.
#   login.sh            do it
#   login.sh --dry-run  say what it would do from the screen's state right now; touches nothing, needs no Terminal
# MUST run inside Terminal.app (watchdog.py lock_login opens it there): Terminal holds Agent's Accessibility
# grant, so its children may press lock-screen buttons (AX) and post key events (CGEvent).
# An unlocked screen (a restart can leave it that way, 2026-12-30: rc=12 twice) is locked first, unless someone used
# the mouse or keyboard (Chrome Remote Desktop counts) in the last IDLE_MIN seconds: then exit 17, try again later.
# Flow (found 2026-12-05): wake the lock screen -> AX-press "show all users" -> AX-press "User: Picky" ->
# a new root `loginwindow console` appears with picky's password field focused -> type the keychain password
# + Return. Never prints the password. Exit 0 = picky owns a console session afterwards.
set -u
IDLE_MIN=300
dry=0; [[ ${1:-} == --dry-run ]] && dry=1
here=${0:A:h}
bin=$HOME/Library/Caches/picky-lockscreen
has_session() { who | grep -q '^picky .*console'; }
has_session && { echo "picky already has a session"; exit 0; }
# unlocked = Agent's own desktop is on the screen; anything else goes straight to the lock-screen steps
screen_unlocked() {
  local root="$(ioreg -n Root -d1)"
  [[ $root != *'"IOConsoleLocked" = Yes'* && "$(stat -f %Su /dev/console)" == Agent ]]
}
idle_seconds() { ioreg -c IOHIDSystem -d 4 | awk '/"HIDIdleTime"/ {print int($NF / 1000000000); exit}' }
lock_first=0
if screen_unlocked; then
  idle=$(idle_seconds)
  (( ${idle:-0} >= IDLE_MIN )) || { echo "someone is using the Mac (last touched ${idle:-?}s ago), leaving the screen alone"; exit 17; }
  lock_first=1
fi
if (( dry )); then
  (( lock_first )) && echo "would lock the unlocked screen (idle ${idle}s), then log picky in" || echo "would log picky in from the lock screen"
  exit 0
fi
mkdir -p $bin
for t in ax ev lock; do
  [[ -x $bin/$t && $bin/$t -nt $here/$t.swift ]] || /usr/bin/swiftc -O $here/$t.swift -o $bin/$t || exit 10
done
lw=$(pgrep -u Agent -x loginwindow | head -1)
[[ -n $lw ]] || { echo "no Agent loginwindow"; exit 11; }
if (( lock_first )); then
  $bin/lock || { echo "couldn't lock the screen"; exit 18; }
  for i in {1..10}; do screen_unlocked || break; sleep 1; done
  screen_unlocked && { echo "asked for the lock screen but it never came"; exit 18; }
  sleep 2
fi
$bin/ev key 56 sleep 1.5                                      # shift: wake the lock screen UI
$bin/ax $lw press "show all users" || { echo "no 'show all users' (screen not locked?)"; exit 12; }
sleep 2
$bin/ax $lw press "user: picky" || { echo "Picky not in the user list"; exit 13; }
for i in {1..10}; do pgrep -f 'loginwindow console' >/dev/null && break; sleep 1; done
pgrep -f 'loginwindow console' >/dev/null || { echo "no login window for picky appeared"; exit 14; }
sleep 2
pw=$(/usr/bin/security find-generic-password -s CFB_PICKEM__PICKY_MAC_USER_PASSWORD -a drake -w) || exit 15
$bin/ev type "$pw" sleep 0.3 key 36
unset pw
for i in {1..30}; do has_session && { echo "picky session up"; exit 0; }; sleep 1; done
echo "typed password but no picky console session"; exit 16
