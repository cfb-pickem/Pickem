"""tools/casino/cine/flatsheet.py <dir>: the pictures of flatsheet.mjs packed for the flat race.
img/downs/flat.webp    the cut-out horse and rider in plain colors, 5 to a row: 12 of the gallop, 7 of the walk, 1 standing
img/downs/flat-m.webp  what gets a color of its own, same places: red coat, green legs and hair, blue silks; below that red sleeves, green cap, blue cloth
img/downs/flat-woods.webp  the gray day's tree line, small
Prints the numbers downs2d.js needs (SHEET)."""
import json, sys, numpy as np
from PIL import Image
d, PPM, COLS = sys.argv[1], 84, 5
I = json.load(open(f'{d}/info.json')); I['ax'] -= 220; I['ay'] -= 130; N = I['cells']; k = PPM / I['ppm']
L = lambda i, n: np.asarray(Image.open(f'{d}/{i:02d}-{n}.png').convert('RGB'), 'float32')[130:700, 220:1020] / 255
cells = []
for i in range(N):
    b, w = L(i, 'b'), L(i, 'w'); a = np.clip(1 - (w - b).mean(2) / w[2, 2].mean(), 0, 1); a[a < .03] = 0; y = b.mean(2)
    m = [np.clip((y - L(i, n).mean(2)) / np.maximum(y, .02) / .8, 0, 1) * (a > 0) for n in ['body', 'hair', 'silk', 'sleeve', 'cap', 'cloth']]
    cells.append((b, a, m))
ys, xs = np.where(np.max([c[1] for c in cells], 0) > .1); x0, x1, y0, y1 = xs.min() - 4, xs.max() + 5, ys.min() - 4, ys.max() + 5
cw, ch = round((x1 - x0) * k), round((y1 - y0) * k); rows = -(-N // COLS)
S, M, at = np.zeros((rows * ch, COLS * cw, 4)), np.zeros((rows * ch * 2, COLS * cw, 3)), []
sm = lambda z: np.asarray(Image.fromarray(z[y0:y1, x0:x1].astype('float32')).resize((cw, ch), Image.BOX if k > .9 else Image.LANCZOS))
for i, (b, a, m) in enumerate(cells):
    r, c = divmod(i, COLS); s = np.s_[r * ch:r * ch + ch, c * cw:c * cw + cw]; A = np.clip(sm(a), 0, 1)
    for j in range(3): S[s][..., j] = np.clip(sm(b[..., j]) / np.maximum(A, .04), 0, 1)
    S[s][..., 3] = A
    for j, z in enumerate(m):
        z = np.clip(sm(z * a) / np.maximum(A, .04), 0, 1); M[(r + rows * (j // 3)) * ch:(r + rows * (j // 3) + 1) * ch, c * cw:c * cw + cw, j % 3] = np.round(z * 4) / 4 * (A > .04)
    q = m[5][y0:y1, x0:x1] > .5; Y, X = np.where(q); at.append([round(float(np.percentile(X, 40)) * k, 1), round(float(np.median(Y)) * k, 1)])
Image.fromarray((S * 255).round().astype('uint8'), 'RGBA').save('img/downs/flat.webp', quality=80, alpha_quality=70, method=4)
Image.fromarray((M * 255).round().astype('uint8')).save('img/downs/flat-m.webp', lossless=True, method=4)
w = Image.open('img/downs/woods-gray.webp').convert('RGBA'); w.resize((1248, 192), Image.LANCZOS).save('img/downs/flat-woods.webp', quality=50, alpha_quality=50, method=4)
print(json.dumps(dict(cw=cw, ch=ch, ax=round((I['ax'] - x0) * k, 1), ay=round((I['ay'] - y0) * k, 1), ppm=PPM, rows=rows, cloth=at)))
