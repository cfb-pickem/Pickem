# Santa Picky's Christmas video (2026)

Charlie's idea (2026-12-13): Picky is Santa, flies the world, the reindeer can't climb the hills of Italy, so he
swaps in a donkey: "Dominick will help me climb the hills!" Original art (art.py, inline SVG), original score
(music.py, synthesized), Picky's live Higgs voice (tts.py). No outside song, lyrics, logo or character.

Build (heavy steps on the Windows PC, `ssh pc`, C:\xmas):
1. `tts.py <dir>` on the Mac (Higgs is MLX-only) -> one wav per line + lines.json
2. `make.py <tts_dir> <out>` -> voice.wav + timing.json (line placement, mouth, captions)
3. `scene.py <proj> timing.json` -> HyperFrames project (720x1280, 30 fps)
4. on the PC: `final.ps1` = music.py -> mix.py (ducked) -> loudnorm -16 LUFS -> HyperFrames render -> mux/encode

Ships to:
- the league group, Christmas morning 2026-12-25 08:00 CT: LaunchAgent `com.pickem.xmas-2026` runs the installed
  copy `cfb-pickem-private/xmas-2026/post_xmas.py run` every minute, queues once through group_outbox, unloads itself.
  Check: `post_xmas.py status`; log `cfb-pickem-private/xmas-2026/post.log`.
- the site: media/santa-picky-2026.mp4 in a card under the nav on the leaderboard and the casino, Dec 23-25
  (js/holidayVideo.js, date-gated; `?holiday` previews it any day).

Voice: Higgs Audio by Boson AI (https://www.boson.ai/higgs-audio), Expresso reference voice (CC BY-NC 4.0).
