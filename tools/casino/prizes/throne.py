"""The $100 Million Club from the inside (docs/casino.md, "The clubs from the inside"). Run on the PC like models.py:
  python throne.py OUT [--size 1170] [--samples 160]      writes OUT/throne.png and OUT/throne.json (where the name plate is)
A marble hall, a throne, the moon filling the window (they bet moons in there). The silver plate in front is blank: palace.js writes the name on it."""
from models import *
import json
from bpy_extras.object_utils import world_to_camera_view
W = opt('--size', 1170)
bpy.ops.wm.read_factory_settings(use_empty=True); S = bpy.context.scene; random.seed(3)
def marble(name, base, vein, rough=.12, scale=1.1):    # polished stone with veins
    m = mat(name, base, 0, rough, coat=.8); t = m.node_tree; b = t.nodes['Principled BSDF']
    co = t.nodes.new('ShaderNodeTexCoord'); no = t.nodes.new('ShaderNodeTexNoise'); no.inputs['Scale'].default_value = scale; no.inputs['Detail'].default_value = 9; no.inputs['Distortion'].default_value = 2.2
    r = t.nodes.new('ShaderNodeValToRGB'); hx = lambda h: tuple((int(h[k:k + 2], 16) / 255) ** 2.2 for k in (1, 3, 5)) + (1,)
    e = r.color_ramp.elements; e[0].position = .43; e[0].color = hx(base); e[1].position = .57; e[1].color = hx(base); v = r.color_ramp.elements.new(.5); v.color = hx(vein)
    t.links.new(co.outputs['Object'], no.inputs['Vector']); t.links.new(no.outputs['Fac'], r.inputs['Fac']); t.links.new(r.outputs['Color'], b.inputs['Base Color']); return m
white, floor, dark = marble('white', '#efebf4', '#c0b9cf'), marble('floor', '#e6e1ee', '#aaa2bd', .05, .8), marble('dark', '#241a3c', '#6d5a99', .1)
g = gold(.13); plat = mat('plat', '#e6e8f0', 1, .1); velvet = mat('velvet', '#4c1c92', 0, .75); velvet2 = mat('velvet2', '#371069', 0, .85); crystal = mat('crystal', '#ffffff', 0, 0, .9, 1.7); bulb = mat('bulb', '#ffe2ae', 0, .4, emit=24); ruby = mat('gem', '#7a2bd6', 0, 0, .7, 1.76)
def lamp(p, power, col, size=.5, to=None, kind='AREA', sy=None):
    l = bpy.data.lights.new('l', kind); l.energy = power; l.color = col
    if kind == 'AREA': l.size = size; l.shape = 'RECTANGLE'; l.size_y = sy or size
    else: l.shadow_soft_size = size
    o = bpy.data.objects.new('l', l); S.collection.objects.link(o); o.location = p; o.visible_camera = False
    if to: o.rotation_euler = (Vector(to) - o.location).to_track_quat('-Z', 'Y').to_euler()

# the hall
box((0, 5, -.05), (14, 20, .1), floor, .001)
for x in (-1.12, 1.12): box((x, 4, .012), (.09, 14, .012), g, .002)
box((0, 4, .008), (2.16, 14, .012), velvet, .002)
def column(x, y):
    n = 24; pts = lambda z, r: [(x + r * (1 - .07 * (k % 2)) * math.cos(math.tau * k / (2 * n)), y + r * (1 - .07 * (k % 2)) * math.sin(math.tau * k / (2 * n)), z) for k in range(2 * n)]
    loft([pts(.42, .37), pts(2.3, .36), pts(4.5, .31)], white, sub=0, smooth=False)
    box((x, y, .1), (1.02, 1.02, .2), white, .02); cyl((x, y, .27), .46, .14, white); ring((x, y, .37), .4, .05, g); ring((x, y, 4.5), .34, .045, g); cyl((x, y, 4.62), .34, .2, white, r2=.5); box((x, y, 4.78), (1.06, 1.06, .14), white, .02)
for y in (.9, 3.5, 6.1, 8.7):
    for s in (-1, 1): column(s * 3.05, y)
for s in (-1, 1):
    box((s * 3.05, 5, 5.0), (1.0, 11, .32), white, .02); box((s * 2.56, 5, 5.0), (.04, 11, .09), g, .005); box((s * 5.6, 5, 2.6), (.2, 20, 6), dark, .01)
    for y in (2.2, 4.8, 7.4):       # banners between the columns
        loft([[(s * 4.6, y - .55 + 1.1 * k / 20, z + (.25 * abs(k - 10) / 10 if z < 1 else 0)) for k in range(21)] + [(s * 4.56, y + .55 - 1.1 * k / 20, z + (.25 * abs(k - 10) / 10 if z < 1 else 0)) for k in range(21)] for z in (.7, 4.5)], velvet, sub=0); ball((s * 4.5, y, 3.1), (.05, .26, .26), g)
box((0, 5, 5.9), (14, 20, .1), dark, .001)
for y in (-.5, 2.2, 4.8, 7.4, 9.6): box((0, y, 5.75), (7, .26, .24), white, .03); box((0, y - .14, 5.75), (7, .03, .06), g, .004)
# the end wall, with an arch cut out of it, and the moon right outside
R0, zc, yw = 2.0, 2.75, 10.2
arc = [(R0 * math.cos(math.pi * k / 40), zc + R0 * math.sin(math.pi * k / 40)) for k in range(41)]
prof = [(-R0, 0)] + arc[::-1] + [(R0, 0), (7, 0), (7, 7), (-7, 7), (-7, 0)]
me = bpy.data.meshes.new('w'); me.from_pydata([(x, yw, z) for x, z in prof] + [(x, yw + .5, z) for x, z in prof], [], [(k, (k + 1) % len(prof), (k + 1) % len(prof) + len(prof), k + len(prof)) for k in range(len(prof))])
o = bpy.data.objects.new('w', me); S.collection.objects.link(o); me.materials.append(white)
import bmesh
bm = bmesh.new(); vs = [bm.verts.new((x, yw, z)) for x, z in prof]; es = [bm.edges.new((vs[k], vs[(k + 1) % len(vs)])) for k in range(len(vs))]; bmesh.ops.triangle_fill(bm, edges=es, use_beauty=True); me = bpy.data.meshes.new('wf'); bm.to_mesh(me); o = bpy.data.objects.new('wf', me); S.collection.objects.link(o); me.materials.append(white)
for k in range(40):
    (x0, z0), (x1, z1) = arc[k], arc[k + 1]; L = math.hypot(x1 - x0, z1 - z0); box(((x0 + x1) / 2, yw - .06, (z0 + z1) / 2), (L + .03, .16, .16), g, .01, (0, -math.atan2(z1 - z0, x1 - x0), 0))
for s in (-1, 1): box((s * R0, yw - .06, zc / 2), (.16, .16, zc), g, .01)
for x in (-.68, .68): box((x, yw + .1, 2.3), (.05, .05, 4.7), g, .005)
for z in (1.5, 3.2): box((0, yw + .1, z), (4, .05, .05), g, .005)
moon = mat('moon', '#f4f1ff', 0, 1); t = moon.node_tree; b = t.nodes['Principled BSDF']; co = t.nodes.new('ShaderNodeTexCoord'); no = t.nodes.new('ShaderNodeTexNoise'); no.inputs['Scale'].default_value = 1.7; no.inputs['Detail'].default_value = 8
r = t.nodes.new('ShaderNodeValToRGB'); r.color_ramp.elements[0].position = .4; r.color_ramp.elements[0].color = (.32, .3, .42, 1); r.color_ramp.elements[1].position = .6; r.color_ramp.elements[1].color = (.95, .93, 1, 1)
t.links.new(co.outputs['Object'], no.inputs['Vector']); t.links.new(no.outputs['Fac'], r.inputs['Fac']); t.links.new(r.outputs['Color'], b.inputs['Emission Color']); b.inputs['Emission Strength'].default_value = 1.5; b.inputs['Base Color'].default_value = (0, 0, 0, 1)
ball((3.3, 44, 7.6), 3.3, moon)
stars = mat('star', '#ffffff', 0, .5, emit=9)
for k in range(150): ball((random.uniform(-16, 16), 60, random.uniform(0, 30)), random.uniform(.02, .06), stars) if k % 3 == 0 else None
# the throne, on three steps
ty = 4.2
for k in range(3): cyl((0, ty, .1 + k * .17), 2.05 - k * .36, .17, white, bevel=.025); ring((0, ty, .185 + k * .17), 2.05 - k * .36, .018, g)
z0 = .53; box((0, ty, z0 + .33), (1.2, .95, .18), g, .04); box((0, ty - .03, z0 + .48), (1.02, .86, .18), velvet, .07); box((0, ty - .47, z0 + .2), (1.1, .05, .3), velvet2, .02)
for sx in (-1, 1):
    for sy in (-1, 1): cyl((sx * .52, ty + sy * .38, z0 + .13), .07, .3, g)
    box((sx * .62, ty - .02, z0 + .82), (.16, .92, .1), g, .03); cyl((sx * .62, ty - .42, z0 + .62), .055, .38, g); ball((sx * .62, ty - .5, z0 + .86), .12, g)
    cyl((sx * .62, ty + .43, z0 + 1.25), .075, 2.0, g); ball((sx * .62, ty + .43, z0 + 2.34), .13, ruby); ring((sx * .62, ty + .43, z0 + 2.22), .1, .03, g)
back = lambda y, w, h, a: [(x * w, y, z0 + .45 + z * h) for x, z in [(-1, 0), (1, 0)] + [(math.cos(math.pi * k / 24), 1 + a * math.sin(math.pi * k / 24)) for k in range(25)]]
loft([back(ty + .36, .6, 1.5, .42), back(ty + .52, .6, 1.5, .42)], g, sub=0, smooth=False, bevel=.03); loft([back(ty + .28, .47, 1.42, .4), back(ty + .37, .5, 1.44, .41)], velvet, sub=0, smooth=False, bevel=.03)
for i in range(3):
    for j in range(4): ball((-.24 + i * .24 + (.0 if j % 2 else .0), ty + .27, z0 + .85 + j * .32), (.032, .02, .032), g)
for k in range(5): a = math.pi * (.2 + .15 * k); ball((.66 * math.cos(a), ty + .44, z0 + 1.95 + .66 * math.sin(a)), .075 if k != 2 else .13, ruby if k == 2 else plat)
# chandeliers over the runner
for cy in (2.9, 6.3):
    cz = 4.35; cyl((0, cy, 5.2), .02, 1.2, g, bevel=0)
    for R, dz, n in ((.95, .2, 40), (.68, -.02, 30), (.38, -.24, 18)):
        ring((0, cy, cz + dz + .1), R, .026, plat)
        for k in range(n):
            a = math.tau * k / n; x, y = R * math.cos(a), cy + R * math.sin(a); bpy.ops.mesh.primitive_cone_add(vertices=6, radius1=0, radius2=.034, depth=.2, location=(x, y, cz + dz - .06)); fin(bpy.context.object, crystal, smooth=False)
            if k % 3 == 0: ball((x, y, cz + dz + .16), (.024, .024, .048), bulb)
    lamp((0, cy, cz - .1), 170, (1, .84, .6), .4, kind='POINT')
# in front: a marble block with their name on it, a crown on a cushion, a stack of castles' worth of silver
py = -1.55; box((0, py, .42), (2.3, .7, .84), white, .03); box((0, py, .87), (2.42, .8, .07), white, .02); box((0, py - .36, .05), (2.36, .03, .06), g, .005); box((0, py - .405, .87), (2.44, .012, .03), g, .002)
box((0, py - .37, .47), (1.36, .05, .42), g, .02); box((0, py - .395, .47), (1.28, .04, .34), plat, .012)
cxx, cyy = 0, py + .02; box((cxx, cyy, .96), (.72, .52, .13), velvet, .06)
for sx in (-1, 1):
    for sy in (-1, 1): ball((cxx + sx * .37, cyy + sy * .27, .94), .045, g)
ring((cxx, cyy, 1.06), .2, .032, g); N = 60
crown = lambda z, tip: [(cxx + (.2 + .03 * tip) * math.cos(math.tau * k / N), cyy + (.2 + .03 * tip) * math.sin(math.tau * k / N), z + tip * .15 * abs(math.cos(math.pi * 5 * k / N)) ** 1.5) for k in range(N)]
loft([crown(1.06, 0), crown(1.13, 1)], g, cap=False, sub=0); bpy.context.object.modifiers.new('s', 'SOLIDIFY').thickness = .014
for k in range(5): a = math.tau * k / 5; ball((cxx + .235 * math.cos(a), cyy + .235 * math.sin(a), 1.3), .03, plat if k % 2 else ruby)
for sx in (-1, 1): cyl((sx * .92, py, 1.02), .12, .22, plat); cyl((sx * .92, py, 1.32), .035, .4, mat('wax', '#f8f2e4', 0, .5), bevel=.004); ball((sx * .92, py, 1.56), (.022, .022, .05), bulb); lamp((sx * .92, py - .05, 1.62), 5, (1, .75, .45), .05, kind='POINT')

lamp((0, 13.5, 5.2), 900, (.74, .72, 1), 4, (0, 6, .5)); lamp((0, -4.5, 3.4), 90, (.95, .9, 1), 2.4, (0, 0, 1)); lamp((0, -3.4, 1.4), 26, (1, .96, .92), 1.4, (0, py, .5)); lamp((0, .9, 5.3), 260, (1, .95, 1), 1.6, (0, 4.2, 1.4))
for s in (-1, 1): lamp((s * 4.2, 3.5, 5.3), 120, (.72, .55, 1), 1.4, (s * 4.8, 3.6, 1), sy=9)
cam = bpy.data.cameras.new('c'); cam.lens = 28; co = bpy.data.objects.new('cam', cam); S.collection.objects.link(co); S.camera = co; co.location = (0, -5.9, 1.8); co.rotation_euler = (Vector((0, 4, 1.62)) - co.location).to_track_quat('-Z', 'Y').to_euler()
w = bpy.data.worlds.new('w'); S.world = w; w.use_nodes = True; w.node_tree.nodes['Background'].inputs[0].default_value = (.016, .012, .05, 1)
R = S.render; R.engine = 'CYCLES'; R.resolution_x = W; R.resolution_y = round(W * .6); R.image_settings.file_format = 'PNG'
C = S.cycles; C.samples = SAMPLES; C.use_denoising = True; C.max_bounces = 9; C.transmission_bounces = 7; C.sample_clamp_indirect = 6; S.view_settings.view_transform = 'AgX'; S.view_settings.look = 'AgX - Punchy'; S.view_settings.exposure = .3
bpy.context.view_layer.update()
def at(x, y, z): v = world_to_camera_view(S, co, Vector((x, y, z))); return [round(v.x, 4), round(1 - v.y, 4)]
os.makedirs(OUT, exist_ok=True); json.dump({'w': R.resolution_x, 'h': R.resolution_y, 'plate': {'tl': at(-.64, py - .415, .64), 'br': at(.64, py - .415, .3)}}, open(os.path.join(OUT, 'throne.json'), 'w'))
R.filepath = os.path.join(OUT, 'throne.png'); bpy.ops.render.render(write_still=True); print('done throne', flush=True)
