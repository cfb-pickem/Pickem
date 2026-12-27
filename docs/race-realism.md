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
- Since round 3 all of it is real recordings; see The sound below.

**The woods are photographs** (third round, 12-24-2026)
- Drawn trees gave the picture away at once; a real treeline doesn't. Poly Haven's panoramas are photographs with real woods in
  them. Each is projected onto a flat wall (a road's edge comes out level that way), the sky is taken out, and the ends are joined.
- One for each light, so the leaves are lit the way the sky says. Only tonight's is fetched and kept: 200 to 280 KB, at most 10 MB of graphics memory.
- Two winding walls at different depths, one mirrored and larger, and bushes cut out of the same picture in front: they slide past
  each other when the camera moves. One draw for all of it, one more for the shade on the grass.
- Seen through air: the darkest third is lifted toward the average leaf. Nothing 100 m off is black.
- When a lens is so long that the picture runs out of leaves, it goes soft on purpose, like a real background.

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
| Trees: leaf light bent round the whole crown, dark at the foot, a tint per plant | [GPU Gems 3, ch. 4 and 16](https://developer.nvidia.com/gpugems/gpugems3/) | Now photographs, see the rules above |
| A world that has a life besides you | No first-hand source found for GTA's clutter; real race photos instead | Gate crew at the horses' heads, stable hands, trucks and hay by the barns, the ambulance that follows every field ([model rule](https://rtip.arizona.edu)), a groom with the winner on a lead rope |
| Dust that glows when you look toward the sun | [Wronski, SIGGRAPH 2014](https://advances.realtimerendering.com/s2014/) | `dots` |

Not found: any first-hand source on GTA V's animals, on crowds in sports games, or on muscle simulation in RDR2's horses.

**Rules that came out of it**
- The camera has hands (`downsCam.js`): it leads, overshoots a little and breathes. It must also hold the leader's nose,
  the next two and your horse in the picture (tested).
- Anything seen small and often (pole, tractor, wreath, ambulance) needs its real size before it needs detail.
- People on foot close by (`downsFolk.js`: six gate men, the groom, the owner) are real modeled people in three poses the
  shader blends, one draw call a scene. They load after the first picture is up; until then nobody stands there and the
  lead rope isn't drawn. The groom's hand is where the rope starts (`HAND`): a new pose needs a new number there.
- The crowd is flat cards, but each card is a picture of a real modeled person (21 people, 9 poses, `crowd.webp`) with its
  own slopes to light (`crowd-n.webp`). Fine at 15 m and more; don't put the camera closer.
- `Geo.box` has no texture coordinates; glass (`MAT.glass`) on a box is therefore one whole pane.
- The wire picture is taken from high up (7 m), straight along the line, with the lens slid sideways (`side`) instead of
  turned: the far horse's nose shows over the near one, and the line stays vertical.
- Cloth baked in the racing crouch goes black in its creases when he sits up or stands; the kit shader opens them up.
- Nothing may stand on the inside rail between a camera and the field.

**Light, ground and lens, round 3** (what changed the look most, in order)

- Tone. Real race photos measure about .31 / .48 (darkest quarter / middle brightness) with modest color; round 2 measured .14 / .30 with half again as much. Getting that right did more than any model. Dirt is pale brown, not orange; shade is never black in daylight.
- Dirt (`downsGround.js`) is sculpted on the phone's own chip when racing opens: crumbs, harrow lines, old prints, real slopes
  that catch the sun. No download. Every hoof in the race leaves a print that stays until the next one. Prints must be
  shallow, ragged and uneven in size, or it looks like the moon.
- A photographed sky lights everything shiny (`env()`).
- Focus falls off behind the field like a long lens. Keep it light: the place must stay recognizable. Only what is out of focus goes into
  the blurred copy (or sharp white rails glow), and sharpening never crosses an outline (or horses get a pale line round them).
  The parade and the wire keep more of the background (`soft`): the board has to be readable and the crowd is worth seeing.
- The photo finish is a strip camera: one line filmed over time, so the ground is streaks and the horses are sharp.

**Horses and jockeys, round 3.** No new textures: folds, faces, bandages and hood patterns are worked out in the shader.

- Coat: a narrow pale streak along the hair plus a wide brown one, both broken up by hair noise, with veins and loose skin in
  the bump map. Real chestnuts are brown with dark lower legs; orange and even is what read as plastic.
- Flesh: shoulder, belly and quarters shake for a moment after each foot lands. Hooves and the nose never move with it.
- Tack from the horse's name: bandages, fleece noseband, one of three hood patterns, cups behind the eyes. It means nothing.
- Cost: 72 KB of maps, about 7 KB of script, near horse 13.4k and jockey 7.2k triangles, no added graphics memory for textures.

## Watching the real thing

Fourth round, 12-26-2026 (Charlie: make it more like the big races). Watched: the full race broadcasts of the 2025 and 2026 Kentucky Derby
and two Breeders' Cup races, as stills stepped through the public replays on nbcsports.com. **Not seen:** a post parade, the bugler, an odds
board or the roses going on; those parts come from written descriptions. Nothing was copied: no footage, broadcast sound, track name, or real
horse or jockey name, here or on the page.

| What the real ones do | What we do now |
|---|---|
| Few, long shots from high up. The last one runs from the turn to the wire without a cut | `wideShot`: break, back, turn, drive. It was about a dozen quick ones |
| Head-on still on the closed gate, and the break happens in that same shot | The gate scene holds still and the race starts in it, no cut |
| The leader is often gone early and stays there; a race has a couple of lead changes, not five | The leader at the quarter wins 38% (was 14%), about 2 lead changes (was 4.7): `WINS`, `CHANGES` |
| Fast early, slow late; the field strings out | `TIRE`, the whole field alike |
| Most races aren't close | `MARGINS`: half are won by 1.5 lengths or less, about a quarter by 3 or more, about 17% are photos |
| Turning for home they fan out, those behind go widest | `FAN` in downsTrack.js |
| Riders pull up standing in the irons, an outrider comes alongside | `tall` in downsHorse.js, the finale's first shot |
| A results board under the winner, with lengths and odds | `results()` |
| Then the stretch again from the air with the winner's name on a pin | "Watch the finish again": only on your own screen, never changes anything |
| The caller says how far, who fades, who's on the rail, and "by three lengths" at the wire | `nextCall`, `marginCue`, the second voice files |
| Before it: name, number, the favorite, post time, and the walk behind the gate | `announce()` in racing.js, `toGate` for the last 9 s of a shared table's clock |

**Honest margins.** The winning margin is drawn once from the race's seed. It doesn't know who bet or who won, so a close finish is never put on
for somebody (tested: same spread whoever wins). The order, odds and payouts are the server's, as before; no SQL changed.

- Skipping: "Post time" (or everybody ready) goes straight to the gate. Tapping a horse on the next card ends the winner's scene.
- The longest race is 61 of the server's 64 s.
- The new lines are `MORE` in raceVoice.js: `audio/downs/*-2.mp3`, about 41 KB a horse and 96 KB for the race, so some 340 KB more for a first race
  with sound on. Made with `downs_caller.py <dir> --more --pack` (it keeps clips that exist: delete a wav to say it again).
- Frame time at phone size on a laptop's built-in graphics: 1.8 to 3.3 ms (was 2.4 to 3.0).
- To go back: revert the commits e2cd2c5 ("Picky Downs, the way the big races are covered") and the one after it. There is no separate switch.

## Graded against real frames

Fifth round, 12-27-2026 (Charlie: "more realistic"). The colors were read off about 170 stills of real broadcasts and ours were measured the same way.

| | Real | Ours before | Now |
|---|---|---|---|
| Dirt, brightness 0 to 1 | .31 to .44 | .62 | .37 to .44 |
| Grass | .28 to .41 | .50 | .23 to .38 |

- Darker, duller dirt and grass is most of it; the horses' coats came down with them and the glossy shine went.
- Cameras stand lower at the break, the turn and the drive. After the wire a long lens pans with them from the infield.
- Shorter shutter (1/64, smear at most .06 of the picture): the real ones freeze the horses and streak the rail.
- Fewer, smaller, darker clods, more haze. Stands filled to 98%, more washed-out clothes. Furlong poles stand outside the outer rail so none crosses a horse.
- More gray afternoons in the winter mix. In the evening sun the gate doors (112, were 164) and the autumn trees (`WOOD_G.gold` .58) no longer glow.
- Same speed as before, old and new measured back to back: 5 to 6.6 ms a frame at phone size on the PC's built-in graphics, 1.2 to 1.8 ms on Apple's in Safari's engine.

## The sound

Third round, 12-24-2026. Code: `raceSound.js`. Until then every sound was worked out in code, and the caller said ten lines with silence
between them.

- **The caller never stops.** Real calls are a chant: a narrow band of notes that climbs all race, one phrase running into the next.
  `nextCall` looks at the running order on the screen the moment he stops for breath and says what it sees: the whole field early, the
  first three in the stretch, two names over and over at the end. So he can't be wrong, can't know the result, and picks up right for
  somebody who opens the page mid race. The winner is named only at the wire, or after the photo. He talks more than 72% of every race
  (a test runs 200).
- His voice is a stock one (Kokoro). `downs_caller.py` holds the speech melody to about half, sets the note (128 Hz at the start, 226 Hz
  in the last furlong), and adds edge as he pushes. Checked with a speech recognizer over the full mix: nearly every line came back.
- **Real hooves**, twelve of them, each booked on the footfall clock that draws the feet (they strike 4 to 15 ms after it). Under them a loop of
  a herd at a gallop fills in what twenty-four feet do. Both swell as the field comes at a camera and drop in slow motion.
- The bell is an electric school bell, which is what a gate bell is. The gate is a struck iron gate, pitched down, six times in a tenth
  of a second. In the stalls: snorts, a hoof on the boards, a clank.
- The bugler plays the call to the post while the horses are out for the parade, not over the start.
- The crowd: a murmur, a roar that climbs 24 dB from the far turn to the wire, and a close cheer when the winner gets there.
- The loudspeakers come back off the grandstand twice, 105 and 245 ms late, louder from the infield and the saddle.
- Levels: the whole mix sits near -14 dB (it was -20) under a limiter, never clipped. The caller is 5 to 8 dB over the field. Hoof sound under
  100 Hz is cut and the knock at 260 Hz to 2 kHz lifted, because that is all a phone plays.
- Cost: about 1.1 MB for a first race, about 600 KB for a new field (100 KB a horse), only with sound on. Decoded at 24 kHz: about 24 MB,
  and only the six horses in the race are kept. A file that fails is asked for again; until it comes the old worked-out sound plays.
- Hear a race without playing one: `node tools/casino/cine/downssound.mjs out.wav --from 0 --to 12` matches
  `downsframes.mjs --film car:0:12`. `--novoice` leaves him out; `--root` renders another checkout.

Still not real: he is one stock voice, and his joins between phrases can be heard if you listen for them. No saddle leather. The riders'
shouts are stock voices too. The crowd is from a concert and a football match. Nothing pans: a phone has one speaker, near enough.

## What it costs

Measured 12-24 at iPhone size (375 wide, 2x): one full frame, before and after.

| | before | after |
|---|---|---|
| This Mac (M4), GPU and CPU | 0.8 to 1.5 ms | 1.1 to 1.9 ms |
| A laptop's built-in graphics | 0.8 to 0.9 ms | 1.5 to 2.2 ms |
| Download, only when racing opens | 0 | about 2.0 MB |

The second round (evening of 12-24), against the version before it on the same Mac: 0.95 to 1.6 ms a frame (was 0.8 to 2.2), 226 to 253 thousand triangles (was 233 to 237), graphics memory 88 MB (was 87), and 18 KB more code to download, no new pictures. The scene takes as long to
build as it did (the shaders now compile side by side), and the page never stalls longer than before.

The third round, against 60eda63 on the same Mac at 402 points wide (six moments, best of seven, twice): about 8% more a frame, 1.4 to 2.2 ms
(was 1.3 to 2.1). Budgets set beforehand, because it has to run on Charlie's iPhone: a frame within about 10% of the second round
(which does), about 100 MB of graphics memory, 3 MB of pictures. Now about 97 MB at an iPhone's size and the same after six skies in a row (only one sky and
one treeline are kept; the second round kept all it had seen, 75 MB growing to 93), and about 2.7 MB of pictures and models for the first race (was 2.0).

How a phone that can't keep up is helped, fastest first:
- Before the 3D shows, ten frames are timed and the gear is picked from that (`calibrate`). The flat picture is up meanwhile.
- In the race a phone that falls behind drops a gear within half a second, two if it's far behind (`pace`). The gear is kept for the next race.
- The people on foot and the scenery arrive after the first picture. A download that fails leaves something out, never the race.

Not measured on a real iPhone.

## Still not real

Jockeys have skin, mouths and goggles but no expression, and their sleeves fold in the shader only. People on foot blend
between three poses: they breathe, turn and clap, but don't walk, and the gate men are one man six times. All the horses share one
skeleton and one body shape, and the ripple when a foot lands is small bumps, not muscle. The crowd is flat pictures up close. The
same stretch of woods comes round every 130 to 175 m, and nothing in it moves in the wind. Dust is thin; the track is never sloppy.

## Looking at it

`node tools/casino/cine/downsframes.mjs <dir>` draws the same moments every time (`--film car:0:12` for motion,
`--bench` for frame time, `--root` for another checkout, `--engine webkit`). To go back to the look before this: revert
the commit that added this file. The second round is its own commits after it (12-24 evening).

## Whose work is in it

| File in `img/downs/` | From | License |
|---|---|---|
| `horse.bin`, `horse-n.webp`, `horse-m.webp` | ["Horse running"](https://sketchfab.com/3d-models/horse-running-cd75d662c61e47be9b7eed198bbc4653) by verena stabel (Sketchfab: kling). Reduced from 2.28M triangles, boned, mane shortened, textures rebuilt; round 3 adds our own veins, ribs and loose-skin folds and softens the muscle bumps | [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). **The credit on the racing page is required: keep it.** |
| `jockey.bin`, `jockey-n.webp` | The [MakeHuman](https://github.com/makehumancommunity/makehuman) base body, posed and dressed by us. Tack, silks and cap are ours; faces are painted in the shader and match no real person | CC0 |
| `crowd.webp`, `crowd-n.webp` | [Microsoft Rocketbox avatars](https://github.com/microsoft/Microsoft-Rocketbox) (artist-made characters, not real people) and their animations: 21 people in 9 poses, rendered by us | [MIT](https://github.com/microsoft/Microsoft-Rocketbox/blob/master/LICENSE.md), Copyright (c) 2020 Microsoft |
| `near.bin`, `near.webp` | Microsoft Rocketbox avatars again (Construction_Male_08, Wood_Male_01, Male_Adult_03): thinned to 3 to 4 thousand triangles, posed, recolored and baked by us (`tools/casino/downsart/people`) | MIT, Copyright (c) 2020 Microsoft |
| `sky-*.webp` | Poly Haven: kloofendal_48d_partly_cloudy_puresky, kloppenheim_06_puresky, overcast_soil_puresky, kloofendal_overcast_puresky | CC0 |
| `grass.webp` | Poly Haven: leafy_grass | CC0 |
| `woods-*.webp` | Treelines out of Poly Haven panoramas: epping_forest_02 (day), small_rural_road_02 and gothic_manor_01 (gold), autumn_road (gray, night), snowy_forest_path_02 (snow). Made by `tools/casino/downsart/woods.py` | CC0 |

Sounds, `audio/downs/` (`field.mp3` and `crowd.mp3` are cut and mixed by `tools/casino/voice/downs_track.py`). Each page's license was
read on 12-24-2026:

| Sound | From | License |
|---|---|---|
| Hooves | Freesound [675425](https://freesound.org/s/675425/) (one horse, dirt) and [479722](https://freesound.org/s/479722/), craigsmith | CC0 |
| The field rolling | [479742](https://freesound.org/s/479742/), craigsmith, and [564626](https://freesound.org/s/564626/), D4XX | CC0 |
| Snorts, breath | [437111](https://freesound.org/s/437111/), craigsmith; [275388](https://freesound.org/s/275388/), metaepitome | CC0 |
| Crop | [80995](https://freesound.org/s/80995/), FlippantMoniker (a leather belt) | CC0 |
| Bell | [882928](https://freesound.org/s/882928/), Qvantor | CC0 |
| Gate | [406557](https://freesound.org/s/406557/), [399247](https://freesound.org/s/399247/), [399241](https://freesound.org/s/399241/), Anthousai | CC0 |
| Murmur, roar, cheer | [634880](https://freesound.org/s/634880/), brunoboselli; [130568](https://freesound.org/s/130568/), benfree; [397434](https://freesound.org/s/397434/), FoolBoyMedia | CC0 |
| Call to the post | "First Call", [U.S. Army Bands](https://commons.wikimedia.org/wiki/File:FirstCall.ogg) | Public domain |
| The caller, the riders | [Kokoro](https://github.com/hexgrad/kokoro) stock voices, through [WORLD](https://github.com/mmorise/World) | Apache 2.0; modified BSD |

Reference photos were only looked at and are not in the repo. Don't use the horse from the
three.js examples: its license forbids commercial use.
