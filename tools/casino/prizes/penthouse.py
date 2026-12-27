"""The $10 Million Club from the inside: what a member sees on walking in (docs/casino.md, "Picky Tower"). Run on the PC like models.py:
  python penthouse.py OUT [--size 1170] [--samples 160]      writes OUT/penthouse.png and OUT/penthouse.json (where the name plate is)
The brass plate on the table is blank: tenm.js writes the member's name on it."""
from models import *
import json
from bpy_extras.object_utils import world_to_camera_view
W = opt('--size', 1170)
bpy.ops.wm.read_factory_settings(use_empty=True); S = bpy.context.scene; random.seed(7)
g, dg = gold(.14), gold(.32); black = mat('black', '#0c0c10', 0, .12, coat=1); chrome = mat('chrome', '#e2e6ec', 1, .08); glass = mat('glass', '#ffffff', 0, 0, 1, 1.45)
bulb = mat('bulb', '#ffdca0', 0, .4, emit=22); crystal = mat('crystal', '#ffffff', 0, 0, .9, 1.7); wall = mat('wall', '#20180f', 0, .4, coat=.4); champ = mat('champ', '#ffcf6a', 0, .02, .55, 1.33); velvet = mat('velvet', '#4a0a14', 0, .85)
def lamp(p, power, col, size=.5, to=None, kind='AREA', sy=None):
    l = bpy.data.lights.new('l', kind); l.energy = power; l.color = col
    if kind == 'AREA': l.size = size; l.shape = 'RECTANGLE'; l.size_y = sy or size
    else: l.shadow_soft_size = size
    o = bpy.data.objects.new('l', l); S.collection.objects.link(o); o.location = p; o.visible_camera = False
    if to: o.rotation_euler = (Vector(to) - o.location).to_track_quat('-Z', 'Y').to_euler()
def merged(ps, m):    # many boxes as one mesh: (x, y, z, sx, sy, sz)
    v, f = [], []
    for x, y, z, a, b, c in ps:
        n = len(v); v += [(x + i * a / 2, y + j * b / 2, z + k * c / 2) for i in (-1, 1) for j in (-1, 1) for k in (-1, 1)]
        f += [tuple(n + q for q in t) for t in ((0, 1, 3, 2), (4, 6, 7, 5), (0, 4, 5, 1), (2, 3, 7, 6), (0, 2, 6, 4), (1, 5, 7, 3))]
    me = bpy.data.meshes.new('m'); me.from_pydata(v, [], f); o = bpy.data.objects.new('m', me); S.collection.objects.link(o); me.materials.append(m)

# the city, a long way down
tw, lit, lit2 = [], [], []
for k in range(120):
    x = random.uniform(-34, 34); y = random.uniform(16, 46); h = random.uniform(5, 13) * (1.25 if y > 30 else 1); w = random.uniform(1.4, 3.4); top = -9 + h + random.uniform(0, 3.5); tw.append((x, y, top - 10, w, w, 20))
    for i in range(int(w / .19)):
        for j in range(56):
            if random.random() < .3: (lit if random.random() < .75 else lit2).append((x - w / 2 + .18 + i * .19, y - w / 2 - .02, top - .4 - j * .22, .075, .02, .11))
merged(tw, mat('tower', '#0a1022', 0, .6)); merged(lit, mat('win1', '#ffd792', 0, .5, emit=3.2)); merged(lit2, mat('win2', '#bcd6ff', 0, .5, emit=2.4))
ball((9.5, 52, 15.5), 1.5, mat('moon', '#fff6df', 0, .8, emit=2.2))
# the room
box((0, 2.6, -.05), (12, 9, .1), mat('marble', '#0b0b0e', 0, .06, coat=1), .001); merged([(-6 + i * 1.5, 2.6, .002, .02, 9, .004) for i in range(9)] + [(0, -1.8 + j * 1.5, .002, 12, .02, .004) for j in range(7)], g)
box((0, 2.6, 4.05), (12, 9, .1), wall, .001)
for i in range(5): box((0, -.6 + i * 1.6, 3.96), (12, .12, .1), dg, .02)
for i in range(7): box((-5.4 + i * 1.8, 2.6, 3.97), (.1, 9, .08), dg, .02)
for x in (-5.7, -3.42, -1.14, 1.14, 3.42, 5.7): cyl((x, 6.4, 2), .13, 4, g, bevel=0); cyl((x, 6.4, .12), .24, .24, g); cyl((x, 6.4, 3.86), .24, .24, g)
for z in (.35, 3.55): box((0, 6.45, z), (12, .07, .07), g, .01)
for sx in (-1, 1):
    n = 60; loft([[(sx * (4.75 + 1.2 * k / n), 6.1 + .09 * math.sin(k * .9), z) for k in range(n + 1)] + [(sx * (5.95 - 1.2 * k / n), 6.25 + .09 * math.sin((n - k) * .9), z) for k in range(n + 1)] for z in (0, 2, 4)], velvet, sub=1)
# the chandelier
cx, cy, cz = 0, 3.1, 2.78
cyl((cx, cy, 3.7), .025, .7, g, bevel=0); cyl((cx, cy, 3.96), .3, .06, g)
for R, dz, n in ((1.5, .3, 64), (1.18, .02, 52), (.86, -.24, 40), (.54, -.48, 26), (.24, -.7, 12)):
    ring((cx, cy, cz + dz + .1), R, .03, g)
    for k in range(n):
        t = math.tau * k / n; x, y = cx + R * math.cos(t), cy + R * math.sin(t); bpy.ops.mesh.primitive_cone_add(vertices=6, radius1=.034, radius2=.012, depth=.09, location=(x, y, cz + dz + .03)); fin(bpy.context.object, crystal, smooth=False)
        bpy.ops.mesh.primitive_cone_add(vertices=6, radius1=.0, radius2=.036, depth=.2, location=(x, y, cz + dz - .13)); fin(bpy.context.object, crystal, smooth=False)
        if k % 3 == 0: ball((x, y, cz + dz + .17), (.026, .026, .05), bulb)
bpy.ops.mesh.primitive_ico_sphere_add(subdivisions=2, radius=.13, location=(cx, cy, cz - .95)); fin(bpy.context.object, crystal, smooth=False)
lamp((cx, cy, cz - .2), 260, (1, .82, .52), .5, kind='POINT'); lamp((cx, cy, cz + .75), 60, (1, .8, .5), .6, kind='POINT')
# a champagne tower on black marble, gold bars, a case of diamonds
bx, by = 2.75, 3.3; box((bx, by, .45), (1.5, .9, .9), black, .03); box((bx, by - .46, .86), (1.52, .03, .07), g, .01); box((bx, by - .46, .06), (1.52, .03, .07), g, .01)
for r in range(5):
    m = 5 - r
    for i in range(m):
        for j in range(max(1, m - 2)):
            x, y, z = bx + (i - (m - 1) / 2) * .2, by + (j - (max(1, m - 2) - 1) / 2) * .2, .9 + r * .22; cyl((x, y, z + .01), .05, .012, glass, bevel=0, seg=24); cyl((x, y, z + .07), .008, .11, glass, bevel=0, seg=12)
            cyl((x, y, z + .155), .02, .06, champ, r2=.075, bevel=0, seg=28); cyl((x, y, z + .18), .024, .08, glass, r2=.092, bevel=0, seg=28)
gx, gy = -2.85, 3.2; box((gx, gy, .28), (1.6, 1.0, .56), black, .03); box((gx, gy - .51, .52), (1.62, .03, .06), g, .01)
for l in range(5):
    for i in range(5 - l):
        for j in range(2): loft([[(gx + (i - (4 - l) / 2) * .29 + sx * wd, gy + (j - .5) * .46 + sy * ln, .57 + l * .125 + z) for sx, sy in ((-1, -1), (1, -1), (1, 1), (-1, 1))] for z, wd, ln in ((0, .13, .21), (.115, .1, .18))], g, sub=0, smooth=False, bevel=.008)
# your table
ty = -.35; cyl((0, ty, .82), 1.72, .1, mat('rim', '#2a1408', 0, .22, coat=1), bevel=.045); ring((0, ty, .872), 1.6, .018, g); cyl((0, ty, .872), 1.5, .02, mat('leaf', '#7b5a14', .35, .62), bevel=.002)
px, py = 0, ty - .72; loft([[(px + sx * .5, py + dy + .11 * (z > .9), z) for sx, dy in ((-1, 0), (1, 0), (1, .07), (-1, .07))] for z in (.885, 1.14)], g, sub=0, smooth=False, bevel=.012)
for x, y, n in ((-1.02, ty - .28, 5), (-.78, ty - .42, 3), (1.0, ty - .3, 4)):
    for k in range(n): cyl((x, y, .895 + k * .03), .085, .028, [black, g][k % 2], bevel=.006, seg=40)
for x, y, a in ((.68, ty - .5, .3), (.84, ty - .62, 1.2), (.62, ty - .68, 2.2), (.8, ty - .42, .9)):
    n = 8; v = [(0, 0, -.06)] + [(.075 * math.cos(math.tau * k / n), .075 * math.sin(math.tau * k / n), .015) for k in range(n)] + [(.045 * math.cos(math.tau * (k + .5) / n), .045 * math.sin(math.tau * (k + .5) / n), .045) for k in range(n)]
    f = [(0, 1 + (k + 1) % n, 1 + k) for k in range(n)] + [t for k in range(n) for t in ((1 + k, 1 + (k + 1) % n, 1 + n + k), (1 + (k + 1) % n, 1 + n + (k + 1) % n, 1 + n + k))] + [tuple(1 + n + k for k in range(n))]
    me = bpy.data.meshes.new('d'); me.from_pydata(v, [], f); o = bpy.data.objects.new('d', me); S.collection.objects.link(o); me.materials.append(mat('ice', '#e6f4ff', 0, 0, 1, 2.2)); o.location = (x, y, .945); o.rotation_euler = (.5, .2, a)
for k, (x, a) in enumerate(((-.36, .16), (-.22, .02))): box((x, ty - .12, .887 + k * .004), (.17, .25, .004), mat('card', '#fffdf6', 0, .4), .008, (0, 0, a))
lamp((0, -2.4, 3.6), 70, (1, .88, .68), 1.2, (0, -.6, .9)); lamp((-3.6, .2, 3.4), 90, (1, .8, .5), 1, (-2.8, 3.2, .7)); lamp((3.6, .2, 3.4), 90, (1, .8, .5), 1, (2.8, 3.2, 1.1)); lamp((0, 8, 6), 160, (.5, .65, 1), 6, (0, 3, 0)); lamp((0, -3.4, 2.3), 55, (1, .92, .76), 1.6, (px, py, 1.0)); lamp((-4.6, 1.5, 2.6), 60, (1, .75, .55), .8, (-5.3, 6, 2)); lamp((4.6, 1.5, 2.6), 60, (1, .75, .55), .8, (5.3, 6, 2))

cam = bpy.data.cameras.new('c'); cam.lens = 27; co = bpy.data.objects.new('cam', cam); S.collection.objects.link(co); S.camera = co; co.location = (0, -3.75, 1.72); co.rotation_euler = (Vector((0, 3, 1.72)) - co.location).to_track_quat('-Z', 'Y').to_euler()
cam.dof.use_dof = True; cam.dof.focus_distance = 5.2; cam.dof.aperture_fstop = 5
w = bpy.data.worlds.new('w'); S.world = w; w.use_nodes = True; w.node_tree.nodes['Background'].inputs[0].default_value = (.012, .02, .06, 1)
R = S.render; R.engine = 'CYCLES'; R.resolution_x = W; R.resolution_y = round(W * .6); R.image_settings.file_format = 'PNG'
C = S.cycles; C.samples = SAMPLES; C.use_denoising = True; C.max_bounces = 10; C.transmission_bounces = 8; C.sample_clamp_indirect = 6; S.view_settings.view_transform = 'AgX'; S.view_settings.look = 'AgX - Punchy'; S.view_settings.exposure = .5
bpy.context.view_layer.update()
def at(x, y, z): v = world_to_camera_view(S, co, Vector((x, y, z))); return [round(v.x, 4), round(1 - v.y, 4)]
os.makedirs(OUT, exist_ok=True); json.dump({'w': R.resolution_x, 'h': R.resolution_y, 'plate': {'tl': at(px - .5, py + .11, 1.14), 'br': at(px + .5, py, .885)}}, open(os.path.join(OUT, 'penthouse.json'), 'w'))
R.filepath = os.path.join(OUT, 'penthouse.png'); bpy.ops.render.render(write_still=True); print('done penthouse', flush=True)
