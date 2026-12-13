# On the Windows PC (C:\xmas): voice + score -> premix -> -16 LUFS; HyperFrames render (silent); mux + encode.
#   powershell -NoProfile -ExecutionPolicy Bypass -File C:\xmas\final.ps1 [-Crf 26]
param([string]$Crf = "26")
$ErrorActionPreference = "Stop"
Set-Location C:\xmas
python -I C:\xmas\music.py C:\xmas\music.wav
python -I C:\xmas\mix.py C:\xmas\voice.wav C:\xmas\music.wav C:\xmas\premix.wav
& C:\xmas\bin\ffmpeg.exe -v error -y -i C:\xmas\premix.wav -af "loudnorm=I=-16:TP=-1.5:LRA=11" -ar 44100 C:\xmas\final_audio.wav
powershell -NoProfile -ExecutionPolicy Bypass -File C:\xmas\render.ps1 -Out C:\xmas\out\video.mp4 -Fps 30 -Extra "--quality high"
& C:\xmas\bin\ffmpeg.exe -v error -y -i C:\xmas\out\video.mp4 -i C:\xmas\final_audio.wav -map 0:v:0 -map 1:a:0 `
  -c:v libx264 -preset slow -crf $Crf -pix_fmt yuv420p -profile:v high -level 4.0 -r 30 `
  -c:a aac -b:a 128k -ar 44100 -shortest -movflags +faststart C:\xmas\out\santa-picky-2026.mp4
& C:\xmas\bin\ffmpeg.exe -v error -y -ss 31.0 -i C:\xmas\out\santa-picky-2026.mp4 -frames:v 1 -q:v 3 C:\xmas\out\santa-picky-2026.jpg
Get-Item C:\xmas\out\santa-picky-2026.mp4, C:\xmas\out\santa-picky-2026.jpg | Select Name, Length
