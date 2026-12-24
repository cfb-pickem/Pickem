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

## What the big games do, and our phone-sized version

Second study, evening of 12-24-2026: how GTA V, Red Dead Redemption 2 and others get there, from developer talks, frame
breakdowns and articles. Only techniques were learned; no model, texture or sound of theirs is here or was looked at in
a game's files. Where no first-hand source exists it says so.

| What they do | Where it is written down | What we do |
|---|---|---|
| RDR2's horses: 23 ways of moving, breeds that differ in more than looks; slowing down is its own pose (gathered, head up), not a gallop played slower | [Rockstar's GDC 2021 slides](https://gta.com.ua/img/news/making-horses-rdr2-gdc2021.pdf) | `bodyOf`: height, barrel, belly, crest, head, neck carriage, knee lift and gloss come from the horse's name, inside what [real thoroughbreds measure](https://pmc.ncbi.nlm.nih.gov/articles/PMC5048357). Past the wire the stride shortens and the head comes up |
| Hair is thin strips with strands cut into them, darker at the root; never strands one by one | [Scheuermann, SIGGRAPH 2004](https://history.siggraph.org/wp-content/uploads/2022/12/2004-Talks-Scheuermann_Practical-Real-Time-Hair-Rendering-and-Shading.pdf); hair that doesn't vanish far off: [Wyman 2017](https://research.nvidia.com/sites/default/files/pubs/2017-02_Hashed-Alpha-Testing/Wyman2017Hashed.pdf) | `hair()` builds about 160 strips when the race opens (nothing to download); strands stay about 3 pixels wide at any distance; soft edges come free from the antialiasing (alpha to coverage) |
| Separate layers for contact: shadow maps, small-gap shade, a map of the mud for hoofprints | [RDR2 frame study](https://imgeself.github.io/posts/2020-06-19-graphics-study-rdr2) | The ground needs no shadow bias (it isn't in the shadow map), so a shadow starts at the hoof and not 13 cm away. Hooves also block the sun by formula. Prints are part of the dirt's own pattern |
| Night is lit lamp by lamp, dark colors drift to blue, and the rest goes black | [GTA V frame study](http://www.adriancourreges.com/blog/2015/11/02/gta-v-graphics-study/), [Ghost of Tsushima, SIGGRAPH 2021](https://advances.realtimerendering.com/s2021/jpatry_advances2021.pdf) | Four lamps light the pack, each with its own shadow, handing over from mast to mast. Warm lamps over the barns |
| A film curve with a toe (true blacks) as well as a shoulder | GTA V study above; [Hable](http://filmicworlds.com/blog/filmic-tonemapping-with-piecewise-power-curves/) | `tv()` |
| Trees: leaf light bent round the whole crown, dark at the foot, a tint per plant | [GPU Gems 3, ch. 4 and 16](https://developer.nvidia.com/gpugems/gpugems3/) | Same three, still on flat cards |
| A world that has a life besides you | No first-hand source found for GTA's clutter; real race photos instead | Gate crew at the horses' heads, stable hands, trucks and hay by the barns, the ambulance that follows every field ([model rule](https://rtip.arizona.edu)), a groom with the winner on a lead rope |
| Dust that glows when you look toward the sun | [Wronski, SIGGRAPH 2014](https://advances.realtimerendering.com/s2014/) | `dots` |

Not found: any first-hand source on GTA V's animals, on crowds in sports games, or on muscle simulation in RDR2's horses.

**Rules that came out of it**
- The camera has hands (`downsCam.js`): it leads, overshoots a little and breathes. It must also hold the leader's nose,
  the next two and your horse in the picture (tested).
- Anything seen small and often (pole, tractor, wreath, ambulance) needs its real size before it needs detail.
- People on foot are the jockey's mesh in other clothes (`man()`, `stand()` in the shader). Keep them behind or beside a
  horse: up close they are plain.
- `Geo.box` has no texture coordinates; glass (`MAT.glass`) on a box is therefore one whole pane.
- The wire picture is taken from high up (7 m), straight along the line, with the lens slid sideways (`side`) instead of
  turned: the far horse's nose shows over the near one, and the line stays vertical.
- Cloth baked in the racing crouch goes black in its creases when he sits up or stands; the kit shader opens them up.
- Nothing may stand on the inside rail between a camera and the field.

## What it costs

Measured 12-24 at iPhone size (375 wide, 2x): one full frame, before and after.

| | before | after |
|---|---|---|
| This Mac (M4), GPU and CPU | 0.8 to 1.5 ms | 1.1 to 1.9 ms |
| A laptop's built-in graphics | 0.8 to 0.9 ms | 1.5 to 2.2 ms |
| Download, only when racing opens | 0 | about 2.0 MB |

The second round (evening of 12-24), against the version before it on the same Mac: 0.95 to 1.6 ms a frame (was 0.8 to 2.2), 226 to 253 thousand triangles (was 233 to 237), graphics memory 88 MB (was 87), and 18 KB more code to download, no new pictures. The scene takes as long to
build as it did (the shaders now compile side by side), and the page never stalls longer than before.

Not measured on a real iPhone.

## Still not real

Faces and hands up close. The people on foot are plain and barely move. Trees are flat cards that turn with you. All the
horses share one skeleton and one set of muscles: no flesh ripples when a foot lands. No fresh hoofprint is left behind.

## Looking at it

`node tools/casino/cine/downsframes.mjs <dir>` draws the same moments every time (`--film car:0:12` for motion,
`--bench` for frame time, `--root` for another checkout, `--engine webkit`). To go back to the look before this: revert
the commit that added this file. The second round is its own commits after it (12-24 evening).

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
