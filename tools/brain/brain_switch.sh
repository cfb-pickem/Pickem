#!/bin/zsh
# Picky's brain switch (12-08). One command each way; the uptime watchdog runs `gemma` by itself if MiniCPM5 stays down.
#
#   brain_switch.sh minicpm5 [--why TEXT] [--no-canary]   MiniCPM5 (llama-server :18140 via brain proxy :18141)
#   brain_switch.sh gemma    [--why TEXT] [--no-canary]   rollback: gemma4:12b-it-qat on Ollama (kept on disk)
#   brain_switch.sh status
#
# State: cfb-pickem-private/brain.json (server/brain.py reads it: every module's default model URL / name, so
# scheduled jobs follow at their next run). The KeepAlive services also get explicit env (PlistBuddy) and a reload.
# minicpm5: state -> unload Ollama models -> start com.pickem.minicpm5 + com.pickem.brain-proxy (+ brain-guard)
#           -> wait for a real completion -> env on the services -> bootout/bootstrap -> deep health + model canary.
#           Any step fails -> straight back to gemma, exit 1.
# gemma:    state -> env off -> stop MiniCPM5 + proxy (frees ~10 GB) -> bootout/bootstrap (chat.py's warmup loads
#           gemma) -> deep health + canary.
# Log: cfb-pickem/server/logs/brain-switch.log
setopt pipefail
MODE=${1:-status}; shift 2>/dev/null
WHY=""; CANARY=1
while [ $# -gt 0 ]; do
  case $1 in --why) shift; WHY=$1;; --no-canary) CANARY=0;; esac
  shift
done
PRIV=/Users/Agent/cfb-pickem-private
STATE=$PRIV/brain.json
LIVE=/Users/Agent/picky-live
LA=~/Library/LaunchAgents
U=gui/$(id -u)
PROXY=http://127.0.0.1:18141
LLAMA=http://127.0.0.1:18140
GEMMA=gemma4:12b-it-qat
SERVICES=(com.pickem.picky-group com.pickem.chat com.pickem.live-games com.pickem.close-cover)
LOG=/Users/Agent/cfb-pickem/server/logs/brain-switch.log
PB=/usr/libexec/PlistBuddy

say() { print -r -- "$(date '+%F %T') brain: $*" | tee -a $LOG; }
cur() { /usr/bin/python3 -I -c 'import json;print(json.load(open("'$STATE'")).get("brain","gemma"))' 2>/dev/null || echo gemma; }
write_state() {
  /usr/bin/python3 -I -c 'import json,sys,time;json.dump({"brain":sys.argv[1],"ts":int(time.time()),"why":sys.argv[2]},open(sys.argv[3]+".tmp","w"))' "$1" "$WHY" $STATE \
    && mv $STATE.tmp $STATE
}
loaded() { launchctl print $U/$1 >/dev/null 2>&1; }
reload() {
  local L=$1 P=$LA/$1.plist
  launchctl bootout $U/$L 2>/dev/null; sleep 2
  launchctl bootstrap $U $P 2>/dev/null || { sleep 3; launchctl bootstrap $U $P 2>/dev/null; } || { sleep 5; launchctl bootstrap $U $P; }
}
setenv() {  # setenv <plist> <key> <value>
  $PB -c "Set :EnvironmentVariables:$2 $3" $1 2>/dev/null || $PB -c "Add :EnvironmentVariables:$2 string $3" $1
}
delenv() { $PB -c "Delete :EnvironmentVariables:$2" $1 2>/dev/null; true; }
unload_ollama() {
  local m i
  for i in {1..6}; do
    m=$(curl -s -m 5 http://127.0.0.1:11434/api/ps | /usr/bin/python3 -I -c 'import json,sys;print(" ".join(x["name"] for x in json.load(sys.stdin).get("models",[])))' 2>/dev/null)
    [ -z "$m" ] && return 0
    for x in ${=m}; do curl -s -m 30 http://127.0.0.1:11434/api/generate -d "{\"model\":\"$x\",\"keep_alive\":0}" >/dev/null; done
    sleep 2
  done
  say "WARNING: Ollama still has: $m"
}
completion_ok() {  # a real 1-token answer through the proxy (what Picky calls)
  curl -s -m ${1:-60} $PROXY/api/chat -d '{"model":"minicpm5","stream":false,"messages":[{"role":"user","content":"Say OK."}],"options":{"num_predict":4}}' \
    | /usr/bin/python3 -I -c 'import json,sys;d=json.load(sys.stdin);sys.exit(0 if d.get("done") else 1)' 2>/dev/null
}
health_canary() {
  local i
  for i in {1..50}; do
    curl -fs -m 3 http://127.0.0.1:8768/health >/dev/null && curl -fs -m 3 http://127.0.0.1:8766/health >/dev/null && break
    sleep 3
  done
  curl -fs -m 120 "http://127.0.0.1:8768/health?deep=1" >/dev/null || { say "deep health FAILED"; return 1; }
  [ $CANARY = 0 ] && return 0
  /usr/bin/python3 -I $LIVE/server/canary.py --model >> $LOG 2>&1 || { say "canary FAILED"; return 1; }
}

case $MODE in
  status)
    print "brain=$(cur)  minicpm5: $(curl -s -o /dev/null -w '%{http_code}' -m 3 $LLAMA/health)  proxy: $(curl -s -o /dev/null -w '%{http_code}' -m 3 $PROXY/health)  ollama ps: $(curl -s -m 3 http://127.0.0.1:11434/api/ps | tr -d '\n' | cut -c1-120)"
    for L in $SERVICES; do print "  $L OLLAMA_URL=$($PB -c 'Print :EnvironmentVariables:OLLAMA_URL' $LA/$L.plist 2>/dev/null || echo -)"; done
    ;;
  minicpm5)
    say "-> minicpm5 ($WHY)"
    write_state minicpm5
    unload_ollama
    for L in com.pickem.minicpm5 com.pickem.brain-proxy com.pickem.brain-guard; do
      if loaded $L; then launchctl kickstart -k $U/$L; else launchctl bootstrap $U $LA/$L.plist; fi
    done
    ok=0
    for i in {1..60}; do completion_ok 20 && { ok=1; break; }; sleep 3; done
    if [ $ok = 0 ]; then say "MiniCPM5 never answered through the proxy -> back to gemma"; $0 gemma --why "minicpm5 start failed"; exit 1; fi
    for L in $SERVICES; do
      P=$LA/$L.plist
      setenv $P OLLAMA_URL $PROXY; setenv $P PICKY_TOOLS_OLLAMA $PROXY
      setenv $P PICKEM_CHAT_MODEL minicpm5-12b; setenv $P PICKY_TOOLS_MODEL minicpm5
    done
    for L in $SERVICES; do reload $L; done
    unload_ollama
    if ! health_canary; then say "health/canary failed on minicpm5 -> back to gemma"; $0 gemma --why "minicpm5 canary failed"; exit 1; fi
    say "minicpm5 LIVE"
    ;;
  gemma)
    say "-> gemma ($WHY)"
    write_state gemma
    for L in $SERVICES; do
      P=$LA/$L.plist
      delenv $P OLLAMA_URL; delenv $P PICKY_TOOLS_OLLAMA; delenv $P PICKY_TOOLS_MODEL
      if [ $L = com.pickem.chat ]; then setenv $P PICKEM_CHAT_MODEL $GEMMA; else delenv $P PICKEM_CHAT_MODEL; fi
    done
    for L in com.pickem.minicpm5 com.pickem.brain-proxy; do launchctl bootout $U/$L 2>/dev/null; done
    sleep 3
    for L in $SERVICES; do reload $L; done
    curl -s -m 180 http://127.0.0.1:11434/api/chat -d "{\"model\":\"$GEMMA\",\"stream\":false,\"keep_alive\":\"24h\",\"options\":{\"num_ctx\":16384,\"num_predict\":1},\"messages\":[{\"role\":\"user\",\"content\":\"ready?\"}]}" >/dev/null
    if ! health_canary; then say "health/canary failed on gemma"; exit 1; fi
    say "gemma LIVE"
    ;;
  *) print "usage: brain_switch.sh minicpm5|gemma|status [--why TEXT] [--no-canary]"; exit 2;;
esac
