"""Picky Tower: the casino as an open-fronted building, one floor a tier (docs/casino.md, "Picky Tower"). Run on the PC like models.py:

  python tower.py OUT [--size 1080] [--samples 96] [--lit 1]      --lit 1: the $100 Million floor with its lights on

Writes OUT/tower.png (or tower-lit.png) and OUT/tower.json: where each floor, the two prize stands and the elevator are, in fractions of the picture.
"""
from models import *
import json
from bpy_extras.object_utils import world_to_camera_view
LIT = opt('--lit', 0); W = opt('--size', 1080)
FL = {'evil': (-1.3, -.12), 'main': (0, 2.75), 'vegas': (2.9, 4.3), 'tenm': (4.45, 6.25), 'club100': (6.4, 7.8)}   # floor and ceiling of each
H = 7.94                                            # the roof; the walls and the shaft run to it
X0, X1, SH, YB, YF = -3.9, 3.05, 3.9, 1.5, -1.35    # inside left, inside right, outside of the elevator shaft, back wall, front edge

bpy.ops.wm.read_factory_settings(use_empty=True); S = bpy.context.scene
def lamp(p, power, col, size=.5, to=None, kind='AREA', sy=None):
    l = bpy.data.lights.new('l', kind); l.energy = power; l.color = col
    if kind == 'AREA': l.size = size; l.shape = 'RECTANGLE'; l.size_y = sy or size
    elif kind == 'SPOT': l.spot_size = size; l.spot_blend = .5; l.shadow_soft_size = .1
    else: l.shadow_soft_size = size
    o = bpy.data.objects.new('l', l); S.collection.objects.link(o); o.location = p; o.visible_camera = False
    if to: o.rotation_euler = (Vector(to) - o.location).to_track_quat('-Z', 'Y').to_euler()
    return o
g, dg = gold(.16), gold(.38); black = mat('black', '#14141a', 0, .25, coat=.6); white = mat('white', '#f2efe8', 0, .35, coat=.3); chrome = mat('chrome', '#d8dce2', 1, .14)
slab = mat('slab', '#3a3530', 0, .6); trim = mat('trim', '#b98a34', 1, .3); glass = mat('glass', '#cfe6ff', 0, .02, 1, 1.05); bulb = mat('bulb', '#ffe2a6', 0, .4, emit=9); red = mat('red', '#a3131c', 0, .45, coat=.3)
wood = mat('wood', '#4a2712', 0, .35, coat=.5); green = mat('felt', '#12633d', 0, .9); purple = mat('purple', '#4b2391', 0, .8); marble = mat('marble', '#e9e6ee', 0, .18, coat=.6)

def room(k, wall, floor, side=None):
    a, b = FL[k]; cx = (X0 + X1) / 2; w = X1 - X0
    box((cx, YB + .06, (a + b) / 2), (w + .1, .12, b - a), wall, .004); box((cx, 0, a + .015), (w, 2.8, .03), floor, .004)
    box((X0 - .05, .05, (a + b) / 2), (.1, 2.8, b - a), side or wall, .004); box((cx, .05, b - .01), (w, 2.8, .02), mat('ceil', '#d9cdb6', 0, .8), .002)
def table(x, y, z, top, r=.42, base=None, s=1):
    cyl((x, y, z + .22 * s), .1 * s, .44 * s, base or wood); cyl((x, y, z + .46 * s), r * s, .07 * s, base or wood, bevel=.02); cyl((x, y, z + .5 * s), (r - .05) * s, .03 * s, top, bevel=.004)
    for k in range(5): t = math.pi * (1.1 + .2 * k); cyl((x + (r - .13) * s * math.cos(t), y + (r - .13) * s * math.sin(t), z + (.53 + .015 * (k % 3)) * s), .035 * s, (.04 + .03 * (k % 3)) * s, [red, white, black, g][k % 4], bevel=.002, seg=20)
def slot(x, z, c, y=1.2):
    box((x, y, z + .4), (.34, .34, .8), c, .05); box((x, y - .175, z + .52), (.25, .02, .2), mat('scr', '#ffe9c2', 0, .3, emit=2.4), .01); box((x, y - .2, z + .3), (.28, .1, .06), chrome, .01); box((x, y, z + .86), (.3, .26, .13), mat('top', '#ffbe55', 0, .3, emit=3), .03)
    for k in (-1, 0, 1): box((x + k * .08, y - .19, z + .52), (.05, .012, .12), [red, g, black][k], .005)
    curve([(x + .19, y - .05, z + .4), (x + .25, y - .05, z + .55), (x + .25, y - .05, z + .7)], .012, chrome); ball((x + .25, y - .05, z + .72), .03, red)
def stool(x, y, z, m): cyl((x, y, z + .14), .02, .28, chrome); cyl((x, y, z + .3), .1, .05, m)
def palm(x, y, z):
    cyl((x, y, z + .12), .11, .24, g, r2=.14); leaf = mat('leaf', '#1f7a3c', 0, .5)
    for k in range(7): t = math.tau * k / 7 + .3; curve([(x, y, z + .3), (x + .13 * math.cos(t), y + .13 * math.sin(t), z + .66), (x + .3 * math.cos(t), y + .3 * math.sin(t), z + .58)], .022, leaf)
def stand(x, z, m, h=.34, r=.72):    # where a prize goes (drawn by the page)
    cyl((x, -.35, z + h / 2), r, h, m, bevel=.03); ring((x, -.35, z + h), r - .01, .025, g); return (x, -.35, z + h)
def column(x, y, a, b, m, r=.09): cyl((x, y, (a + b) / 2), r, b - a, m); box((x, y, a + .06), (r * 3, r * 3, .1), m, .02); box((x, y, b - .06), (r * 3, r * 3, .1), m, .02)
def drape(x, y, a, b, w, m):    # hanging cloth in folds
    n = 26; loft([[(x - w / 2 + w * k / n, y + .05 * math.sin(k * 1.6) - (0 if j < 2 else 0), z) for k in range(n + 1)] + [(x + w / 2 - w * k / n, y + .09 + .05 * math.sin((n - k) * 1.6), z) for k in range(n + 1)] for j, z in enumerate((a, (a + b) / 2, b))], m, sub=1)

# ---- the shell: slabs, corner posts, the glass elevator shaft, bulbs along every ledge
edges = [-1.36, -.06, 2.82, 4.375, 6.325, 7.88]
for z in edges[1:]: box(((X0 + SH) / 2, .05, z), (SH - X0 + .3, 3.1, .13), slab, .02); box(((X0 + SH) / 2, YF - .16, z), (SH - X0 + .36, .05, .16), trim, .015)
for z in edges[2:]:
    for k in range(33): ball((X0 - .05 + k * (SH - X0 + .1) / 32, YF - .2, z), .03, bulb)
box((X1 + .06, .05, H / 2 - .65), (.1, 2.8, H + 1.3), slab, .01); box((SH + .06, .05, H / 2), (.1, 2.9, H), slab, .01); box(((X1 + SH) / 2, YB, H / 2 - .65), (SH - X1, .1, H + 1.3), mat('shaft', '#22242c', 0, .5), .01)
box(((X1 + SH) / 2, YF + .02, H / 2), (SH - X1 - .1, .02, H - .1), glass, .002)
for x in (X1 + .12, SH - .02): cyl((x, YF, H / 2), .03, H, chrome, bevel=0)
box((X0 - .16, .05, H / 2), (.14, 3.0, H), slab, .02)
for z in (0, 1.4, 2.9, 4.45, 6.4): lamp(((X1 + SH) / 2, -.6, z + 1.2), 26, (1, .85, .6), .3, ((X1 + SH) / 2, 1, z + .6))

# ---- Evil Picky's, under the street
earth = mat('earth', '#2b1d14', 0, 1)
box((-4.75, .3, -.72), (1.4, 2.6, 1.3), earth, .06); box((4.72, .3, -.72), (1.4, 2.6, 1.3), earth, .06); box((0, .3, -1.48), (10.8, 2.6, .24), earth, .06)
random.seed(4)
for k in range(26): sx = random.choice((-1, 1)); ball((sx * random.uniform(4.15, 5.2), YF + .35 - .02, random.uniform(-1.3, -.2)), random.uniform(.04, .1), mat('rock', '#5a4a3c', 0, .9))
a = FL['evil'][0]; brick = mat('brick', '#4a1511', 0, .85); room('evil', brick, mat('cellar', '#241210', 0, .6))
for j in range(5):
    for k in range(18): box((X0 + .2 + k * .4 + (.2 if j % 2 else 0), YB - .01, a + .14 + j * .22), (.36, .03, .18), brick if (j + k) % 3 else mat('brick2', '#5d1d16', 0, .85), .01)
box((-2.6, 1.0, a + .42), (1.1, .8, .84), mat('iron', '#191414', .7, .5), .05); box((-2.6, .59, a + .36), (.62, .03, .42), mat('fire', '#ff5a12', 0, .5, emit=14), .06)
for k in range(5): box((-2.82 + k * .11, .56, a + .36), (.03, .03, .44), black, .005)
curve([(-2.6, 1.1, a + .8), (-2.6, 1.1, a + 1.02), (-1.6, 1.2, a + 1.02), (3, 1.2, a + 1.02)], .06, mat('pipe', '#6d3b24', .8, .4))
table(.1, -.1, a, mat('bloodfelt', '#6d0d12', 0, .9), .52, black); 
for x in (1.7, 2.15, 2.6): cyl((x, .9, a + .3), .2, .6, wood); ring((x, .9, a + .42), .2, .015, black); ring((x, .9, a + .16), .2, .015, black)
lamp((-2.6, -.1, a + .4), 60, (1, .36, .1), .4, kind='POINT'); lamp((.3, -.3, a + .95), 40, (1, .18, .1), .3, kind='POINT'); lamp((2.2, -.4, a + .9), 26, (1, .25, .1), .3, kind='POINT')

# ---- the main floor and the street window
a, b = FL['main']; room('main', mat('mainwall', '#17402f', 0, .7), mat('carpet', '#6b1a1e', 0, .95))
for k in range(4): slot(-3.45 + k * .5, a, [mat('s1', '#8f1720', .2, .3, coat=.6), mat('s2', '#1c4f8a', .2, .3, coat=.6)][k % 2])
for k in range(4): stool(-3.45 + k * .5, .72, a, red)
table(-2.7, -.35, a, green, .55); table(-1.15, .1, a, green, .55)
for x in (-1.6, -.05): column(x, 1.3, a, b, dg, .07)
palm(-.2, -.85, a)
box((.12, -.1, (a + b) / 2), (.07, 2.5, b - a), trim, .01)                                            # the window's side wall
box((1.6, YB - .06, (a + b) / 2), (2.9, .1, b - a), mat('velvet', '#3a0b12', 0, .9), .01); drape(.5, 1.0, a, b, .7, red); drape(2.7, 1.0, a, b, .7, red); drape(1.6, 1.3, a, b, 2.0, mat('velvet2', '#5e0f18', 0, .85))
spots = {'street': stand(1.6, a, black, .26, .98)}
box((1.6, YF - .05, b - .17), (2.95, .06, .34), black, .02); text('WIN ME', (1.6, YF - .09, b - .18), .3, mat('sign', '#ffe7b3', 0, .4, emit=5), ext=.008)
for x in (-3.0, -1.1): lamp((x, -.3, b - .1), 80, (1, .85, .62), .7, (x, 0, a))
lamp((1.6, -.8, b - .3), 95, (1, .93, .8), .5, (1.6, .1, a)); lamp((.5, -1.0, b - .4), 34, (1, .8, .5), .2, (1.6, .8, a + 1.2)); lamp((2.7, -1.0, b - .4), 34, (1, .8, .5), .2, (1.6, .8, a + 1.2))

# ---- Vegas
a, b = FL['vegas']; room('vegas', mat('vegaswall', '#5a1140', 0, .6), mat('vegasfloor', '#8c1537', 0, .9))
for k in range(5): slot(-3.4 + k * .46, a, [mat('v1', '#c9982f', .9, .25), mat('v2', '#7a1c6b', .2, .3, coat=.6)][k % 2]) 
for x in (-1.05, .45, 1.95): ring((x, YB - .02, a + .75), .52, .035, trim, (rad(90), 0, 0)); box((x, YB - .01, a + .75), (.72, .02, .72), mat('mir', '#c793b8', 1, .15), .3)
table(-.35, -.2, a, mat('vfelt', '#1b2f86', 0, .9), .6); cyl((1.6, -.05, a + .5), .5, .16, wood); cyl((1.6, -.05, a + .59), .44, .04, dg); cyl((1.6, -.05, a + .25), .14, .5, wood)
for k in range(24): t = math.tau * k / 24; box((1.6 + .37 * math.cos(t), -.05 + .37 * math.sin(t), a + .615), (.09, .06, .012), red if k % 2 else black, .002, (0, 0, t))
ball((1.6, -.05, a + .64), .07, g); table(-2.4, -.3, a, mat('vfelt2', '#7a1030', 0, .9), .5); palm(2.72, -.6, a)
for x in (-2.7, -.4, 1.7): lamp((x, -.4, b - .1), 32, (1, .72, .62), .7, (x, 0, a))

# ---- the $10 Million Club
a, b = FL['tenm']; room('tenm', mat('gwall', '#b98b3b', .55, .38), mat('gfloor', '#1b1611', 0, .1, coat=1))
sky = mat('sky', '#1a2c5c', 0, .5, emit=.5)
for x in (-3.2, -1.95, -.05, 1.9):                                                                       # tall windows with the city in them
    box((x, YB - .02, a + .85), (.72, .04, 1.25), sky, .02); box((x, YB - .05, a + .85), (.04, .03, 1.25), g, .005); box((x, YB - .05, a + .9), (.72, .03, .04), g, .005)
    for s in (-1, 1): box((x + s * .39, YB - .05, a + .85), (.06, .08, 1.36), g, .01)
    for k in range(5): h = .2 + .09 * ((k * 7 + int(x * 3)) % 5); box((x - .28 + k * .14, YB - .045, a + .23 + h / 2), (.12, .01, h), black, .002); box((x - .28 + k * .14, YB - .055, a + .18 + h * .6), (.03, .01, .03), bulb, .001)
for x in (-2.58, -1.0, .72): column(x, 1.25, a, b, g, .07)
def chandelier(x, y, z, s, m):
    cyl((x, y, z + .3 * s), .012, .5 * s, g, bevel=0); crystal = mat('crystal', '#ffffff', 0, .02, .85, 1.6)
    for R, dz, n in ((.42, 0, 18), (.3, -.13, 13), (.17, -.25, 8)):
        ring((x, y, z + dz * s), R * s, .014 * s, g)
        for k in range(n): t = math.tau * k / n; ball((x + R * s * math.cos(t), y + R * s * math.sin(t), z + (dz - .075) * s), (.026 * s, .026 * s, .06 * s), m if k % 2 else crystal)
    ball((x, y, z - .38 * s), .05 * s, crystal)
chandelier(-1.45, -.35, b - .3, 1.25, bulb)
table(-2.75, -.3, a, mat('gfelt', '#6b5012', 0, .85), .55, black); table(-.35, .1, a, mat('gfelt', '#6b5012', 0, .85), .62, black)
for r, n in enumerate((4, 3, 2, 1)):                                                                     # a champagne tower
    for k in range(n): cx = -1.55 + (k - (n - 1) / 2) * .13; cyl((cx, .75, a + .56 + r * .15), .02, .1, chrome, bevel=0, seg=16); cyl((cx, .75, a + .63 + r * .15), .035, .06, mat('champ', '#ffd77a', 0, .05, .5, 1.3), r2=.06, bevel=0, seg=24)
box((-1.55, .75, a + .25), (.7, .4, .5), black, .03); box((-1.55, .54, a + .47), (.72, .02, .05), g, .005)
for k in range(9): box((.9 - (k % 3) * .19 - .02, .9, a + .05 + (k // 3) * .08), (.17, .3, .07), g, .015)      # gold bars
spots['club'] = stand(1.95, a, black, .22, .7); ring((1.95, -.35, a + .04), .74, .03, g)
for x in (-2.9, -.7, 1.9): lamp((x, -.4, b - .08), 42, (1, .83, .52), .8, (x, 0, a))
lamp((1.95, -1.0, b - .12), 42, (1, .95, .85), .35, (1.95, -.3, a + .5)); lamp((-1.45, -.5, b - .75), 10, (1, .85, .55), .3, kind='POINT')

# ---- the $100 Million Club: white marble and purple, dark until somebody's been
a, b = FL['club100']; room('club100', marble, mat('mfloor', '#d9d3e6', 0, .08, coat=1))
for x in (-3.4, -2.2, -1.0, 1.0, 2.2): column(x, 1.1, a, b, white, .1)
for x in (-2.8, -1.6, 1.6): drape(x, 1.38, a, b, .8, purple)
box((0, .55, a + .06), (1.7, 1.3, .12), purple, .02); box((0, .6, a + .16), (1.2, .9, .1), marble, .02); box((0, .75, a + .42), (.62, .5, .42), purple, .05); box((0, .97, a + .72), (.66, .12, .95), purple, .06); box((0, 1.0, a + .74), (.76, .1, 1.06), g, .06)
for s in (-1, 1): box((s * .34, .62, a + .56), (.1, .52, .2), g, .03); ball((s * .34, 1.0, a + 1.3), .06, g)
for k in range(5): t = rad(-50 + 25 * k); curve([(0, .98, a + 1.2), (.17 * math.sin(t), .98, a + 1.22 + .15 * math.cos(t))], .02, g)
table(-2.4, -.35, a, mat('pfelt', '#3c1c78', 0, .9), .55, marble); table(2.2, -.35, a, mat('pfelt', '#3c1c78', 0, .9), .55, marble)
if LIT:
    chandelier(-1.35, -.4, b - .22, .9, mat('coldbulb', '#eef2ff', 0, .4, emit=10)); chandelier(1.35, -.4, b - .22, .9, mat('coldbulb', '#eef2ff', 0, .4, emit=10))
    for x in (-2.6, 0, 2.2): lamp((x, -.4, b - .08), 44, (.96, .95, 1), .8, (x, 0, a))
else:
    lamp((-3, -2.4, b), 5, (.45, .58, 1), 1, (0, .6, a + .4)); lamp((0, .1, a + 1.15), 1.5, (.8, .8, 1), .1, kind='POINT')

# ---- the roof: the sign, the Lord's flagpole, a water tower
z = H
box(((X0 + SH) / 2, YF - .02, z + .1), (SH - X0 + .2, .1, .22), slab, .02); box(((X0 + SH) / 2, YF - .08, z + .2), (SH - X0 + .3, .06, .05), trim, .01)
sg = mat('letters', '#ffc861', .4, .3, emit=1.1); t = text('PICKY TOWER', (-.55, -.9, z + .62), .74, sg, ext=.07)
for x in (-3.1, -1.4, .3, 2.0): curve([(x, -.75, z), (x, -.75, z + .85)], .025, black); curve([(x, .1, z), (x, -.72, z + .75)], .02, black)
box((-.55, -.76, z + .32), (5.8, .04, .04), black, .005); box((-.55, -.76, z + .82), (5.8, .04, .04), black, .005)
curve([(3.1, -.2, z), (3.1, -.2, z + 1.75)], .035, chrome); ball((3.1, -.2, z + 1.78), .07, g)

# ---- outside: the street, a red carpet, moonlight
box((0, YF - .3, -.1), (12, .6, .08), mat('pave', '#5a5760', 0, .5), .01)
box((-.35, YF - .3, -.05), (.95, .6, .02), red, .004)
for x in (-.95, .25): cyl((x, YF - .42, .2), .025, .5, g); ball((x, YF - .42, .47), .045, g); cyl((x, YF - .42, -.03), .08, .03, g)
for x in (-4.45, 4.45): cyl((x, YF - .42, .6), .03, 1.3, black); ball((x, YF - .42, 1.32), .13, bulb)
lamp((-7, -9, 10), 520, (.55, .66, 1), 4, (0, 0, 4)); lamp((7, -10, 3), 130, (1, .8, .6), 4, (0, 0, 3)); lamp((-3, -7, 10.4), 90, (1, .9, .7), 2, (-.5, -.8, H + .6))

cam = bpy.data.cameras.new('c'); cam.lens = 85; co = bpy.data.objects.new('cam', cam); S.collection.objects.link(co); S.camera = co
TOP, BOT, HALF = 9.72, -1.45, 4.72; mid = (TOP + BOT) / 2; dist = 26; cam.sensor_fit = 'HORIZONTAL'
co.location = (0, -dist, mid + .9); co.rotation_euler = (rad(90), 0, 0); cam.shift_y = -.9 / (2 * HALF); cam.sensor_width = 36; cam.lens = 36 * (dist + YF) / (2 * HALF)
w = bpy.data.worlds.new('w'); S.world = w; w.use_nodes = True; w.node_tree.nodes['Background'].inputs[0].default_value = (.03, .04, .09, 1); w.node_tree.nodes['Background'].inputs[1].default_value = 1
R = S.render; R.engine = 'CYCLES'; R.film_transparent = True; R.resolution_x = W; R.resolution_y = round(W * (TOP - BOT) / (2 * HALF)); R.image_settings.file_format = 'PNG'; R.image_settings.color_mode = 'RGBA'
C = S.cycles; C.samples = SAMPLES; C.use_denoising = True; C.max_bounces = 6; S.view_settings.view_transform = 'AgX'; S.view_settings.look = 'AgX - Punchy'; S.view_settings.exposure = .55
bpy.context.view_layer.update()
def at(x, y, z): v = world_to_camera_view(S, co, Vector((x, y, z))); return [round(v.x, 4), round(1 - v.y, 4)]
os.makedirs(OUT, exist_ok=True)
json.dump({'w': R.resolution_x, 'h': R.resolution_y, 'floors': {k: {'tl': at(X0, YF, b), 'br': at(X1, YF, a)} for k, (a, b) in FL.items()}, 'stands': {k: at(*v) for k, v in spots.items()},
           'shaft': {'x0': at(X1 + .1, YF, 0)[0], 'x1': at(SH, YF, 0)[0]}, 'pole': at(3.1, -.2, z + 1.7), 'poleBase': at(3.1, -.2, z)}, open(os.path.join(OUT, 'tower.json'), 'w'), indent=1)
R.filepath = os.path.join(OUT, 'tower-lit.png' if LIT else 'tower.png'); bpy.ops.render.render(write_still=True); print('done tower', flush=True)
