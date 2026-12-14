#!/bin/zsh
# Mirror what stage.html needs onto the PC (C:\cinema\web). Art (upscaled plates + depth) already lives in C:\cinema\web\art.
set -e
here=${0:A:h}; root=${here:h:h:h}
ssh pc "if not exist C:\\cinema\\web\\tools\\casino\\cinema\\scenes mkdir C:\\cinema\\web\\tools\\casino\\cinema\\scenes & if not exist C:\\cinema\\web\\js\\casino mkdir C:\\cinema\\web\\js\\casino" >/dev/null
scp -q $here/*.js $here/*.html $here/*.mjs pc:C:/cinema/web/tools/casino/cinema/
scp -q $here/scenes/*.js pc:C:/cinema/web/tools/casino/cinema/scenes/
scp -q $root/js/casino/cineArt.js $root/js/casino/tenmItems.js pc:C:/cinema/web/js/casino/
