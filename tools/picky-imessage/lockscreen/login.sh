#!/bin/zsh
# Open picky's GUI session from Agent's locked console via fast user switching, unattended.
# MUST run inside Terminal.app (watchdog.py lock_login opens it there): Terminal holds Agent's Accessibility
# grant, so its children may press lock-screen buttons (AX) and post key events (CGEvent).
# Flow (found 2026-12-05): wake the lock screen -> AX-press "show all users" -> AX-press "User: Picky" ->
# a new root `loginwindow console` appears with picky's password field focused -> type the keychain password
# + Return. Never prints the password. Exit 0 = picky owns a console session afterwards.
set -u
here=${0:A:h}
bin=$HOME/Library/Caches/picky-lockscreen
mkdir -p $bin
for t in ax ev; do
  [[ -x $bin/$t && $bin/$t -nt $here/$t.swift ]] || /usr/bin/swiftc -O $here/$t.swift -o $bin/$t || exit 10
done
has_session() { who | grep -q '^picky .*console'; }
has_session && { echo "picky already has a session"; exit 0; }
lw=$(pgrep -u Agent -x loginwindow | head -1)
[[ -n $lw ]] || { echo "no Agent loginwindow"; exit 11; }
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
