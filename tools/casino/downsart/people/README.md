# The people at Picky Downs

How `img/downs/crowd*.webp` and `img/downs/near.*` were made, from Microsoft Rocketbox avatars (MIT, license row in
docs/race-realism.md). Needs Blender's Python module (`bpy` 5.2) and about 300 MB; the paths say `C:\d3folk`.

1. `tree.json`: the file list of github.com/microsoft/Microsoft-Rocketbox (`gh api 'repos/microsoft/Microsoft-Rocketbox/git/trees/master?recursive=1'`). `get.py` downloads the avatars and animations named in it.
2. `atlas.py` renders the crowd (21 people, the poses in `frames.json`); `pack_crowd.py <img dir> <quality> <quality>` makes the two pictures.
3. `near.py crew`, `near.py groom`, `near.py owner`, one at a time: thins, poses and bakes; `pack_near.py <img dir> <quality> <nr dir>` makes `near.bin` and `near.webp` and prints where the groom's hand is (`HAND` in downsFolk.js).
