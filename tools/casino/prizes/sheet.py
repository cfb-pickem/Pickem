"""Packs a prize's turn into the pictures the page uses. sheet.py OUT_DIR FRAMES_DIR [FRAMES_DIR_2: the frames in between]
  <item>.webp    72 frames, 9 across, up close        <item>-t.webp  the same turn, small, for the lobby's windows
  <item>-s.webp  one still, for the shelf and beside a name
Every frame is cut to the same square: as big as the prize gets in a full turn, standing on the bottom edge."""
import sys, glob, os
from PIL import Image
out, a = sys.argv[1:3]; b = sys.argv[3] if len(sys.argv) > 3 else None
os.makedirs(out, exist_ok=True)
for it in sorted({os.path.basename(f).rsplit('_', 1)[0] for f in glob.glob(f'{a}/*.png')}):
    fr = [Image.open(f).convert('RGBA') for f in sorted(glob.glob(f'{a}/{it}_*.png'))]
    mid = [Image.open(f).convert('RGBA') for f in sorted(glob.glob(f'{b}/{it}_*.png'))] if b else fr
    fr = [x for p in zip(fr, mid) for x in p]; w = fr[0].width; bb = [f.point(lambda v: v if v > 12 else 0).getchannel('A').getbbox() for f in fr]
    half = max(max(w / 2 - x[0], x[2] - w / 2) for x in bb); top, bot = min(x[1] for x in bb), max(x[3] for x in bb); s = int(max(2 * half, bot - top)) + 2; L = int(w / 2 - s / 2)
    fr = [f.crop((L, bot - s, L + s, bot)) for f in fr]
    for name, px, q in ((it, 320, 66), (f'{it}-t', 176, 62)):
        sh = Image.new('RGBA', (px * 9, px * 8))
        for i, f in enumerate(fr): sh.paste(f.resize((px, px), Image.LANCZOS), (px * (i % 9), px * (i // 9)))
        sh.save(f'{out}/{name}.webp', quality=q, alpha_quality=70, method=6)
    fr[2].resize((112, 112), Image.LANCZOS).save(f'{out}/{it}-s.webp', quality=80, method=6)
    print(it, *(f'{os.path.getsize(f"{out}/{it}{x}.webp") // 1024} KB' for x in ('', '-t', '-s')))
