# Picky's New Year's videos (2026-12-13)

Charlie's idea: Picky goes wild on New Year's Eve, then is hungover on New Year's Day.

- **NYE** (`nye`, ~38 s, 720x1280): Picky's beach party in **Aruba**, where it's midnight at 10 PM Central
  ("I picked the one island where you old guys can party with me and still be in bed by 10:30"). He's the
  "Aruba ball drop" on top of a palm, jumps at three (FALSE START flag, 5 yards, redo the countdown), drops on time,
  football-shaped fireworks over the water, the bubbly's cork bonks him, shades down "for tomorrow".
  Posted 2026-12-31 22:00 CT.
- **NYD** (`nyd`, ~27 s): the morning after on the same beach: shades + ice pack on a lounger, "why is the sun so loud?",
  the ref's whistle in his ear, Picky throws a flag ON THE REF (unnecessary noise, 15 yards), bowl games all day on a tiny
  TV, watched with his eyes closed. Posted 2027-01-01 09:00 CT.

All art is drawn in `scene.html` (inline SVG + canvas, the site's Picky football + party gear); the music (an
original steel-drum groove) and every sound effect are synthesized in `compose.py`. Voice = Picky's live Higgs voice.

## Build
1. `tts_lines.py` (Mac, MLX Higgs; run it under `guard.py`, which pauses it for live member texts and low memory):
   `guard.py -- /Users/Agent/higgs-voice/venv/bin/python3 -I tts_lines.py script.json tts_dir`
   Scripts: `script_nye.json` / `script_nyd.json` here.
2. `make.sh nye|nyd <tts_dir> <work_dir> <out.mp4>`: compose (timing + mix) -> frames rendered on the **Windows PC**
   (`ssh pc`, Playwright in C:\casino-anim-pw, `render_pc.mjs`, ~20 s) -> H.264 encode on the Mac -> `.mp4` + `.m4a`.
3. Copy both files to `cfb-pickem-private/holiday/nye-2026.{mp4,m4a}` / `nyd-2027.{mp4,m4a}`.

## Posting
`server/holiday_posts.py` + LaunchAgent `com.pickem.holiday-posts` (server/com.pickem.holiday-posts.plist): calendar
run at the minute before each post + a 5-minute backstop, once-only keys `holiday:nye:2026` / `holiday:nyd:2027`, kind
`holiday` (no coach rewrite, outside the daily cap; the Christmas job's `post_xmas.py` uses the same kind). Self-unloads
after New Year's Day. `holiday_posts.py status` shows what's waiting.

## The hangover
`server/hangover.py`: Jan 1 05:00-24:00 CT every reply and post gets a groggy opener/closer + calmer punctuation, after
the line rail; the reply's facts are untouched. `cfb-pickem-private/PICKY_HANGOVER` = `off` kills it, `on` forces it.
