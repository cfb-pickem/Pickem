"""Packs turntable frames into one webp a prize (6 across) plus a still for the shelf. sheet.py FRAMES_DIR OUT_DIR [item,item]"""
import sys, glob, os
from PIL import Image
src, out = sys.argv[1:3]; only = sys.argv[3].split(',') if len(sys.argv) > 3 else None
os.makedirs(out, exist_ok=True)
for it in sorted({os.path.basename(f).rsplit('_', 1)[0] for f in glob.glob(f'{src}/*.png')}):
    if only and it not in only: continue
    fr = [Image.open(f).convert('RGBA') for f in sorted(glob.glob(f'{src}/{it}_*.png'))]; w = fr[0].width; rows = -(-len(fr) // 6)
    s = Image.new('RGBA', (w * 6, w * rows))
    for i, f in enumerate(fr): s.paste(f, (w * (i % 6), w * (i // 6)))
    s.save(f'{out}/{it}.webp', quality=72, alpha_quality=80, method=6)
    a = fr[3 % len(fr)]; a.resize((160, 160), Image.LANCZOS).save(f'{out}/{it}-s.webp', quality=78, method=6)
    print(it, len(fr), os.path.getsize(f'{out}/{it}.webp') // 1024, 'KB', os.path.getsize(f'{out}/{it}-s.webp') // 1024, 'KB')
