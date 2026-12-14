# Casino cutscenes (pre-rendered)

Every story cutscene in the Losers Casino (the Vegas trip, the heist, getting kicked
out, Evil Picky's, the $10 Million Club, and the rooms behind the coronation and the
Diamond reveals) is a short H.264 clip in `img/cine/v/`, rendered here and played by
`js/casino/vegas.js` (`cinematic()`, `backdropClip()`). Captions, bubbles and the
player's name stay live HTML on top; the name rides each clip's anchor track
(`<id>.json`: x, y, scale, roll, alpha per video frame).

## How it renders

`engine.js` is a small WebGL2 renderer that runs in Chromium:

- each painted plate (img/cine/*.webp, upscaled to 2048 px) becomes a 3D mesh pushed
  back by its depth map, so a moving camera gets real parallax;
- sprites (people, props, Picky from `picky.js`) are billboards standing in that space,
  with tint, rim light, bend and squash;
- particles are stateless (`emit()`), so any frame renders the same on its own and
  hold scenes loop cleanly;
- 8 sub-frames per frame for motion blur, depth of field, bloom, ACES tone mapping,
  grade, vignette and grain.

Scenes live in `scenes/*.js` (one file per story). Each is `{ id, dur, plate, camera,
lens, grade, layers(t, S), anchors? , loop? }` in the old 360 x 520 stage units.

## Rendering (on the Windows PC: `ssh pc`)

One-time prep lives in `C:\cinema` (ffmpeg, Real-ESRGAN, depth.onnx, `prep.py`), with
the upscaled art and depth maps in `C:\cinema\web\art`. Then from the Mac:

    tools/casino/cinema/build.sh tarmac,cabin       # or: all
    tools/casino/cinema/sync.sh                     # just copy the scene code over

`render.mjs` (on the PC) screenshots every frame from `stage.html` in Playwright
Chromium on the GPU and encodes 720 x 1280, 60 fps, CRF 23. `--only-frames 1,2.5`
renders stills for a quick look.
