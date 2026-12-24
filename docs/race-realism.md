# What makes a race look real

A study done on 12-24-2026 for Picky Downs (nine questions, several researchers in parallel, real race photos and
published gait numbers next to our own frames), and what we did with it. Read it before changing how a race looks or
sounds. Code: `js/casino/downs*.js`, `raceSound.js`. How the race runs is in `docs/casino.md`.

## What gave the old race away, worst first

1. Horses made of tubes. People judge the horse before anything else.
2. No real light: flat shade, a grey blob for a shadow, nothing dark where a foot meets the ground.
3. Empty picture. 42% of a frame was blank sky, grass or dirt. In real race photos it is about 12%.
4. A game camera: wide lens, close by, horizon in the middle. TV stands far back on a long lens.
5. Everything perfectly clean, evenly spaced and equally sharp.
6. A crowd of pegs, trees like lollipops, sound that didn't match the feet.

## The rules

**Light and shadow**
- Real proportions: at noon the sun is about 4 times the whole sky. Shade is not grey, it is lit by the sky (blue) from
  above and by the dirt (warm) from below. Light it in linear numbers, then draw the curve a camera draws.
- Three shadows, not one: the sun's (a depth map that follows the pack), the closed-form ones for things that never move
  (roof, rails), and *contact*: the sky a belly and four hooves take away from the ground right under them. Without
  the third, everything floats.
- Air: far things lose contrast and take the sky's color, so distance reads even on a small screen.
- Night is lamps, not a dark day: softer shadows from several banks, and black past the outside rail.

**The horse**
- A body is a real mesh (sculpted, 15k triangles near, 5k far) bent by 40 flat bones. Half-angle blending keeps a bent
  joint thick. Fine shape is in a normal map.
- A coat is not plastic: two soft highlights stretched along the lie of the hair, sky on the topline, darker points,
  socks, sweat late, and dirt on everybody but the leader. The mane is pulled short.
- The gallop is measured: hinds then fores (0, .15, .34, .545 of a stride), then the air; a foot is down about a fifth
  of the stride. **A planted hoof never slides** (a test holds it to 2 cm). The back barely bends. The neck is the
  counterweight. Strides start short at the gate and open up. No two horses are in step.
- The jockey's feet and hands belong to the horse, his hips and head to the world: that is what "quiet" riding is.

**The camera**
- Long lens from well back: the background gets big and slides fast, and the pack stacks up.
- Feet on the lower quarter line, a rail in front, something behind every horse. Aim for under 20% blank.
- Shutter of 1/110 s: a pan streaks the rail and the crowd, never the horse being followed.
- Then lens things, all small: focus falloff, a little glow, vignette, grain, a touch of sharpening.

**Filling the world**
- Break every repeat: harrow lines, hoofprints, damp patches, a pale strip by the rail, mowing bands that follow the
  course, patchy grass, scrub under the trees, half doors on the barns.
- People come in clumps with gaps, mostly dark clothes with a few loud ones, mostly seated until the stretch.
- Dirt leaves in bursts: 5 to 10 clods as a hind foot digs out, a puff where a foot lands. Not a steady spray.

**Sound**
- Every hoof that lands is one thud, booked on the same clock that draws it (about 60 a second for six horses).
- Each camera has its own mix (`MIX`): close hooves and breath on the jockey cam, a far rumble from the roof.
- The crowd climbs in decibels down the stretch and still has 6 dB left for the wire. The caller ducks the rest a little.

**Cheap on a phone**
- One pass for the scene, one for the lens. Opaque first, then the sky, then blended things. Throw the depth away before
  the resolve. 16-bit shadow depth. Light meshes for the shadow and for small horses.
- When a phone can't keep up (`pace`, `GEARS`): focus falloff and half the antialiasing go first, then pixels, then glow.
  Never a horse. A phone held to 30 by Low Power Mode is not a slow phone, so a step that changes nothing is undone.

## What it costs

Measured 12-24 at iPhone size (375 wide, 2x): one full frame, before and after.

| | before | after |
|---|---|---|
| This Mac (M4), GPU and CPU | 0.8 to 1.5 ms | 1.1 to 1.9 ms |
| A laptop's built-in graphics | 0.8 to 0.9 ms | 1.5 to 2.2 ms |
| Download, only when racing opens | 0 | about 2.0 MB |

Not measured on a real iPhone.

## Still not real

Faces and hands up close, manes and tails (solid locks, not hair), trees are flat cards, the gate has no moving crew, and
every horse is the same animal in a different coat.

## Looking at it

`node tools/casino/cine/downsframes.mjs <dir>` draws the same moments every time (`--film car:0:12` for motion,
`--bench` for frame time, `--root` for another checkout, `--engine webkit`). To go back to the look before this: revert
the commit that added this file.

## Whose work is in it

| File in `img/downs/` | From | License |
|---|---|---|
| `horse.bin`, `horse-n.webp`, `horse-m.webp` | ["Horse running"](https://sketchfab.com/3d-models/horse-running-cd75d662c61e47be9b7eed198bbc4653) by verena stabel (Sketchfab: kling). Reduced from 2.28M triangles, boned, mane shortened, textures rebuilt | [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). **The credit on the racing page is required: keep it.** |
| `jockey.bin`, `jockey-n.webp`, `people.webp` | The [MakeHuman](https://github.com/makehumancommunity/makehuman) base body, posed and dressed by us. Tack, silks and cap are ours | CC0 |
| `sky-*.webp` | Poly Haven: kloofendal_48d_partly_cloudy_puresky, kloppenheim_06_puresky, overcast_soil_puresky, kloofendal_overcast_puresky | CC0 |
| `dirt.webp`, `grass.webp` | Poly Haven: dry_mud_field_001, leafy_grass | CC0 |
| `trees.webp` | Poly Haven: tree_small_02, jacaranda_tree, island_tree_01, island_tree_02, fir_tree_01, fir_sapling_medium, pine_tree_01, searsia_lucida | CC0 |

Sounds are synthesized here. Reference photos were only looked at and are not in the repo. Don't use the horse from the
three.js examples: its license forbids commercial use.
