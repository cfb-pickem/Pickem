#!/bin/zsh
# Render cutscenes on the PC and bring the clips home to img/cine/v/.
#   tools/casino/cinema/build.sh <id,id,...|all> [render.mjs flags]
# Needs `ssh pc` (the Windows PC: Playwright in C:\casino-anim-pw, ffmpeg in C:\cinema\ffmpeg,
# upscaled plates + depth maps in C:\cinema\web\art; see README.md for the one-time prep).
set -e
here=${0:A:h}; root=${here:h:h:h}; ids=$1; shift
$here/sync.sh
ssh pc "cd C:\\cinema\\web\\tools\\casino\\cinema && node render.mjs C:/cinema/web C:/cinema/out $ids $*"
mkdir -p $root/img/cine/v
list=($(ssh pc "cd C:\\cinema\\web\\tools\\casino\\cinema && node -e \"import('./scenes/index.js').then(m=>console.log(('$ids'==='all'?Object.keys(m.SCENES):'$ids'.split(',')).join(' ')))\""))
for id in $list; do
  scp -q pc:C:/cinema/out/$id.mp4 pc:C:/cinema/out/$id.jpg $root/img/cine/v/
  ssh pc "if exist C:\\cinema\\out\\$id.json (exit 0) else (exit 1)" && scp -q pc:C:/cinema/out/$id.json $root/img/cine/v/ || true
done
ls -la $root/img/cine/v | tail -n +2
