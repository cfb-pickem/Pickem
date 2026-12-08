#!/bin/zsh
# com.pickem.minicpm5 (KeepAlive, SuccessfulExit=false): Picky's brain, MiniCPM5-15B-A2.5B on llama.cpp b13023 Metal.
# Same flags as the PC run that won eval-v2 on 12-08 (-ngl 99 -fa on -np 1 -cram 2048 --jinja), context MINICPM5_CTX.
# brain = gemma (cfb-pickem-private/brain.json, tools/brain/brain_switch.sh) -> exit 0 and launchd leaves it down,
# so a reboot never loads MiniCPM5 next to gemma. A crash (non-zero exit / signal) -> launchd restarts it.
BRAIN=$(/usr/bin/python3 -I -c 'import json;print(json.load(open("/Users/Agent/cfb-pickem-private/brain.json")).get("brain","gemma"))' 2>/dev/null)
if [ "$BRAIN" != "minicpm5" ]; then echo "$(date '+%F %T') brain=${BRAIN:-gemma}: not starting"; exit 0; fi
exec ${MINICPM5_BIN:-/Users/Agent/llama.cpp/b13023/llama-server} \
  -m ${MINICPM5_GGUF:-/Users/Agent/models/MiniCPM5-15B-A2.5B-IQ4_XS.gguf} \
  --host 127.0.0.1 --port ${MINICPM5_PORT:-18140} \
  -ngl 99 -fa on -c ${MINICPM5_CTX:-32768} -np 1 -cram ${MINICPM5_CRAM:-2048} --jinja
