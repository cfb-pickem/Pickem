#!/bin/zsh
# Build one holiday video end to end:  make.sh nye|nyd <tts_dir> <work_dir> <out.mp4>
#   compose (Mac, light: numpy) -> scene project -> frames rendered ON THE WINDOWS PC (ssh pc, Playwright) ->
#   frames back -> ffmpeg encode on the Mac (H.264 720x1280 30 fps + AAC, -16 LUFS) -> out.mp4 + out.m4a
set -e
setopt pipefail
S=$1; TTS=${2:A}; WORK=${3:A}; OUT=${4:A}
HERE=${0:A:h}
HP=/Users/Agent/higgs-voice/venv/bin/python3
FF=/Users/Agent/picky-video/bin/ffmpeg
HF=/Users/Agent/picky-hyperframes
PROJ=$WORK/proj_$S
rm -rf $PROJ; mkdir -p $PROJ/assets
cp $HF/bin/gsap.min.js $PROJ/assets/; cp $HF/fonts/Oswald-wght.ttf $PROJ/assets/oswald.ttf
cp $HERE/scene.html $PROJ/
$HP -I $HERE/compose.py $S $TTS $PROJ
DUR=$($HP -I -c "import json,re;print(json.loads(open('$PROJ/timing.js').read().split('=',1)[1].rstrip().rstrip(';'))['dur'])")
echo "dur $DUR"
ssh pc "if exist C:\\nyvid\\proj_$S rmdir /s /q C:\\nyvid\\proj_$S & if exist C:\\nyvid\\frames_$S rmdir /s /q C:\\nyvid\\frames_$S & if not exist C:\\nyvid mkdir C:\\nyvid"
scp -q -r $PROJ $HERE/render_pc.mjs pc:C:/nyvid/
ssh pc "cd /d C:\\nyvid && node render_pc.mjs proj_$S\\scene.html frames_$S 30 $DUR 6 && tar -cf frames_$S.tar frames_$S"
rm -rf $WORK/frames_$S $WORK/frames_$S.tar
scp -q pc:C:/nyvid/frames_$S.tar $WORK/ && tar -xf $WORK/frames_$S.tar -C $WORK
$FF -v error -y -framerate 30 -i $WORK/frames_$S/f%05d.jpg -i $PROJ/mix.wav -map 0:v -map 1:a \
  -c:v libx264 -preset slow -crf 22 -maxrate 1300k -bufsize 2600k -pix_fmt yuv420p -profile:v high -movflags +faststart \
  -af loudnorm=I=-16:TP=-1.5:LRA=11 -c:a aac -b:a 160k -ar 44100 -shortest $OUT
$FF -v error -y -i $OUT -vn -c:a aac -b:a 128k ${OUT:r}.m4a
ls -la $OUT ${OUT:r}.m4a
