# Casino cinematic art: credits and licenses

## Painted scenes and cut-out sprites (img/cine/*.webp)

- Model: FLUX.1 [schnell] by Black Forest Labs, Apache License 2.0
  (https://huggingface.co/black-forest-labs/FLUX.1-schnell). Apache-2.0 allows
  commercial and web use of the outputs.
- Rendered once (December 2026) through Cloudflare Workers AI
  (`@cf/black-forest-labs/flux-1-schnell`) and the public Hugging Face Space for
  FLUX.1-schnell. Free tiers only; nothing was billed.
- Edits by hand: chroma-key cutouts, crops, horizontal flips (the jet, car and
  helicopter all face their direction of travel), a blurred car badge, circle mask
  on the gold vault door, WebP export sized for phones.
- Every prompt asked for original, unbranded places. No real casino, hotel,
  brand, logo or game is depicted. Signs read only generic words ("CASINO",
  "RESORT").

## Hand-built SVG (js/casino/cineArt.js, js/casino/vegas.js, js/casino/tenm.js)

Picky, Evil Picky (a recolor of Picky), neon pun signs, the impersonator, crowd,
slots, sleeper, donut, lasers, money bags, cash, bats, skull chandelier, cellmate,
tally marks, the diamond dealer, confetti, sparkles and rain are original SVG
drawn for this repo. Same license as the rest of the repo.

## The rendered cutscenes (img/cine/v/*.mp4, *.jpg, *.json)

Every story cutscene is pre-rendered by tools/casino/cinema (see its README) from
the painted plates and sprites above, Picky and the props drawn in canvas, and
particles. Two free models prepared the art, run locally:

- Real-ESRGAN (realesrgan-ncnn-vulkan, anime x4 model), BSD 3-Clause
  (https://github.com/xinntao/Real-ESRGAN): upscaled each plate and sprite to 2048 px.
- Depth Anything V2 Small, Apache License 2.0
  (https://huggingface.co/depth-anything/Depth-Anything-V2-Small): a depth map per
  plate, so the camera can move through the painting in 3D.

Encoded with FFmpeg (libx264). Fonts drawn into the clips: Oswald, Bangers (SIL Open
Font License, Google Fonts). Nothing was bought or billed.
