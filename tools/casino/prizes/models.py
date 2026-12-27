"""The eight prizes as 3D models, rendered to turntables (docs/casino.md, "The prize windows"). Original models, built from primitives.

  pip install bpy            (Blender as a Python module; run it on the PC, not the Mac)
  python models.py OUT [item,item] [--frames 36] [--size 400] [--samples 48]

Writes OUT/<item>_00.png ... : a full turn, transparent background. sheet.py packs them into img/prizes/<item>.webp.
"""
import bpy, math, random, sys, os
from mathutils import Vector

argv = sys.argv[1:]
def opt(k, d): return type(d)(argv[argv.index(k) + 1]) if k in argv else d
OUT = os.path.abspath(argv[0]); ONLY = argv[1].split(',') if len(argv) > 1 and not argv[1].startswith('--') else None
FRAMES, SIZE, SAMPLES, START = opt('--frames', 36), opt('--size', 400), opt('--samples', 48), opt('--start', 0)
rad = math.radians

# ---- materials
def mat(name, color, metal=0.0, rough=0.4, trans=0.0, ior=1.45, coat=0.0, emit=0.0):
    m = bpy.data.materials.new(name); m.use_nodes = True
    b = m.node_tree.nodes['Principled BSDF']; i = b.inputs
    c = tuple(int(color[k:k + 2], 16) / 255 for k in (1, 3, 5)); c = tuple(x ** 2.2 for x in c)
    i['Base Color'].default_value = (*c, 1); i['Metallic'].default_value = metal; i['Roughness'].default_value = rough
    i['Transmission Weight'].default_value = trans; i['IOR'].default_value = ior; i['Coat Weight'].default_value = coat; i['Coat Roughness'].default_value = 0.05
    if emit: i['Emission Color'].default_value = (*c, 1); i['Emission Strength'].default_value = emit
    return m
def gold(r=0.16): return mat('gold', '#f2bd55', 1, r)

# ---- shapes
def fin(o, m, smooth=True, bevel=0, sub=0, name=None):
    o.data.materials.clear(); o.data.materials.append(m)
    if bevel:
        b = o.modifiers.new('b', 'BEVEL'); b.width = bevel; b.segments = 4; b.limit_method = 'ANGLE'
    if sub:
        s = o.modifiers.new('s', 'SUBSURF'); s.levels = s.render_levels = sub
    if smooth:
        for p in o.data.polygons: p.use_smooth = True
    if smooth and bevel: o.modifiers.new('w', 'WEIGHTED_NORMAL')
    return o
def ball(p, s, m, sub=0, rot=(0, 0, 0)):
    bpy.ops.mesh.primitive_uv_sphere_add(segments=64, ring_count=32, location=p, rotation=rot); o = bpy.context.object
    o.scale = s if isinstance(s, (tuple, list)) else (s, s, s); return fin(o, m, sub=sub)
def box(p, s, m, bevel=0.03, rot=(0, 0, 0)):
    bpy.ops.mesh.primitive_cube_add(size=1, location=p, rotation=rot); o = bpy.context.object
    o.scale = s; bpy.ops.object.transform_apply(location=False, rotation=False, scale=True); return fin(o, m, bevel=bevel)
def cyl(p, r, h, m, rot=(0, 0, 0), bevel=0.02, r2=None, seg=64):
    bpy.ops.mesh.primitive_cone_add(vertices=seg, radius1=r, radius2=r if r2 is None else r2, depth=h, location=p, rotation=rot)
    return fin(bpy.context.object, m, bevel=bevel)
def ring(p, R, r, m, rot=(0, 0, 0), scale=(1, 1, 1)):
    bpy.ops.mesh.primitive_torus_add(major_radius=R, minor_radius=r, major_segments=72, minor_segments=20, location=p, rotation=rot); o = bpy.context.object
    o.scale = scale; return fin(o, m)
def loft(rings, m, cap=True, sub=2, smooth=True, bevel=0):
    """rings: lists of the same number of points, stitched; for hulls and bowls."""
    n = len(rings[0]); vs = [tuple(v) for r in rings for v in r]; fs = []
    for a in range(len(rings) - 1):
        for k in range(n): fs.append((a * n + k, a * n + (k + 1) % n, (a + 1) * n + (k + 1) % n, (a + 1) * n + k))
    if cap: fs += [tuple(range(n))[::-1], tuple((len(rings) - 1) * n + k for k in range(n))]
    me = bpy.data.meshes.new('loft'); me.from_pydata(vs, [], fs); me.validate(); o = bpy.data.objects.new('loft', me); bpy.context.collection.objects.link(o)
    bpy.context.view_layer.objects.active = o; o.select_set(True); bpy.ops.object.mode_set(mode='EDIT'); bpy.ops.mesh.select_all(action='SELECT'); bpy.ops.mesh.normals_make_consistent(); bpy.ops.object.mode_set(mode='OBJECT')
    return fin(o, m, sub=sub, smooth=smooth, bevel=bevel)
def oval(z, rx, ry, cx=0, cy=0, n=32): return [(cx + rx * math.cos(2 * math.pi * k / n), cy + ry * math.sin(2 * math.pi * k / n), z) for k in range(n)]
def curve(pts, r, m, closed=False):
    c = bpy.data.curves.new('c', 'CURVE'); c.dimensions = '3D'; c.bevel_depth = r; c.bevel_resolution = 6; c.use_fill_caps = True
    s = c.splines.new('BEZIER'); s.bezier_points.add(len(pts) - 1); s.use_cyclic_u = closed
    for b, p in zip(s.bezier_points, pts): b.co = p; b.handle_left_type = b.handle_right_type = 'AUTO'
    o = bpy.data.objects.new('c', c); bpy.context.collection.objects.link(o); c.materials.append(m); return o
def text(s, p, size, m, rot=(rad(90), 0, 0), ext=0.03):
    c = bpy.data.curves.new('t', 'FONT'); c.body = s; c.size = size; c.extrude = ext; c.bevel_depth = 0.006; c.align_x = 'CENTER'; c.align_y = 'CENTER'
    o = bpy.data.objects.new('t', c); o.location = p; o.rotation_euler = rot; bpy.context.collection.objects.link(o); c.materials.append(m); return o

# ---- the prizes: about 3 units tall or wide, standing on z = 0, front toward -y
def toilet():
    g = gold(0.13)
    loft([oval(0, .52, .66, 0, .1), oval(.12, .5, .64, 0, .1), oval(.45, .33, .45, 0, .18), oval(.8, .42, .6, 0, .05), oval(1.12, .66, .88, 0, -.12), oval(1.24, .7, .92, 0, -.14)], g)
    bpy.ops.mesh.primitive_uv_sphere_add(segments=48, ring_count=24, location=(0, -.16, 1.27)); o = bpy.context.object; o.scale = (.46, .64, .05); fin(o, mat('water', '#8fd0e8', 0, .02, coat=1))
    ring((0, -.16, 1.29), 1, .17, g, scale=(.56, .76, .42))                       # the seat
    lid = loft([oval(0, .66, .88), oval(.05, .69, .91), oval(.09, .66, .88), oval(.12, .4, .55)], g); lid.rotation_euler = (rad(-100), 0, 0); lid.location = (0, .69, 2.1)
    box((0, 1.0, 1.75), (1.5, .55, 1.35), g, .12); box((0, 1.0, 2.5), (1.62, .66, .16), g, .06)   # the tank
    cyl((-.5, .69, 2.1), .07, .1, g, (rad(90), 0, 0)); box((-.36, .62, 2.1), (.36, .07, .08), g, .03)
    for x in (-.28, .28): cyl((x, .62, 1.36), .06, .16, g, (0, rad(90), 0))
    ring((1.05, .3, 1.35), .16, .03, g, (0, rad(90), 0)); cyl((1.05, .3, 1.2), .2, .42, mat('paper', '#fbfaf6', 0, .9), (rad(90), 0, 0), .02)
    curve([(.72, .72, 1.5), (1.05, .6, 1.5), (1.05, .5, 1.22)], .03, g)
def duck():
    y = mat('duck', '#ffb800', 0, .3, coat=.5); o_ = mat('beak', '#f04a08', 0, .3, coat=.6); k = mat('eye', '#0b0b0d', 0, .1, coat=1); w = mat('w', '#ffffff', 0, .2)
    loft([oval(0, .75, .95, 0, .1), oval(.12, 1.1, 1.35, 0, .1), oval(.55, 1.28, 1.55, 0, .12), oval(1.0, 1.1, 1.38, 0, .18), oval(1.3, .75, .9, 0, .0), oval(1.45, .5, .55, 0, -.2)], y)
    t = loft([oval(0, .5, .34), oval(.35, .4, .22), oval(.7, .16, .08)], y); t.location = (0, 1.35, .85); t.rotation_euler = (rad(-38), 0, 0)
    ball((0, -.35, 2.05), .82, y)
    ball((0, -1.17, 1.93), (.42, .36, .11), o_); ball((0, -1.1, 1.8), (.34, .3, .09), o_)
    for s in (-1, 1):
        ball((s * .36, -1.03, 2.3), (.17, .1, .2), w, rot=(0, 0, s * rad(18))); ball((s * .37, -1.115, 2.3), (.1, .06, .13), k, rot=(0, 0, s * rad(18))); ball((s * .345, -1.17, 2.35), .03, w)
        ball((s * 1.16, .25, .85), (.2, .8, .48), y, rot=(rad(14), 0, s * rad(6)))
    # a tiny person for scale
    p = mat('p', '#24304a', 0, .8); cyl((1.62, -1.0, .16), .05, .3, p); ball((1.62, -1.0, .36), .055, mat('skin', '#d8a07a', 0, .7))
def truck():
    red = mat('red', '#c4141c', .2, .22, coat=1); blk = mat('rubber', '#141416', 0, .75); chrome = mat('chrome', '#e8edf2', 1, .1); glass = mat('glass', '#0e1a26', 0, .04, coat=1); g = gold(.18)
    for sx in (-1, 1):
        for sy in (-1, 1):
            c = (sx * .98, sy * 1.02, .8)
            cyl(c, .72, .62, blk, (0, rad(90), 0), .12)
            for a in range(18):
                t = a * math.tau / 18
                for lane in (-1, 1): box((c[0] + lane * .16, c[1] + math.cos(t + lane * .09) * .74, c[2] + math.sin(t + lane * .09) * .74), (.29, .13, .14), blk, .02, (t + rad(90) + lane * .09, 0, lane * .25))
            cyl((c[0] + sx * .3, c[1], c[2]), .4, .07, chrome, (0, rad(90), 0)); cyl((c[0] + sx * .34, c[1], c[2]), .15, .12, g, (0, rad(90), 0))
            for a in range(6): t = a * math.tau / 6; ball((c[0] + sx * .345, c[1] + math.cos(t) * .27, c[2] + math.sin(t) * .27), .045, g)
            for k in (0, .16): curve([(sx * .55, sy * (.95 - k), .85), (sx * .5, sy * (.75 - k), 1.55)], .045, g)
    for sy in (-1, 1): cyl((0, sy * 1.02, .8), .1, 1.7, chrome, (0, rad(90), 0))
    box((0, 0, 1.42), (.9, 2.9, .14), blk, .04)
    box((0, 0, 1.78), (1.42, 3.3, .5), red, .13); box((0, -1.15, 2.08), (1.3, .95, .22), red, .09)
    box((0, .02, 2.42), (1.24, 1.15, .62), red, .16); box((0, -.02, 2.44), (1.27, .8, .4), glass, .08); box((0, -.06, 2.42), (1.06, 1.2, .42), glass, .1)
    for s in (-1, 1): box((s * .66, 1.12, 2.1), (.1, 1.05, .28), red, .04); cyl((s * .42, 1.72, 2.35), .07, 1.1, chrome, (rad(-8), 0, 0)); ball((s * .48, -1.66, 1.84), (.14, .06, .13), mat('lamp', '#fff6d8', 0, .1, emit=2.5))
    box((0, -1.68, 1.8), (.62, .06, .24), chrome, .02); box((0, -1.78, 1.52), (1.4, .16, .16), chrome, .06)
    for x in (-.36, -.12, .12, .36): ball((x, .05, 2.82), .1, mat('lamp2', '#fff6d8', 0, .1, emit=2))
    for s in (-1, 1): text('PICKY', (s * .725, .1, 1.79), .42, g, (rad(90), 0, s * rad(90)), .01)
def disco():
    bpy.ops.mesh.primitive_uv_sphere_add(segments=44, ring_count=24, radius=1.32, location=(0, 0, 1.45)); o = bpy.context.object
    ms = [mat(f'mir{i}', c, 1, r) for i, (c, r) in enumerate([('#f4f7fb', .03), ('#dfe6ee', .06), ('#ffffff', .02), ('#ffe2a8', .05), ('#bfe0ff', .05)])]
    for m in ms: o.data.materials.append(m)
    random.seed(4); bpy.ops.object.mode_set(mode='EDIT'); bpy.ops.mesh.select_all(action='SELECT'); bpy.ops.mesh.edge_split(type='EDGE'); bpy.ops.object.mode_set(mode='OBJECT')
    for p in o.data.polygons:
        p.use_smooth = False; p.material_index = random.choices(range(5), [5, 3, 4, 1, 1])[0]
        n, c = p.normal.copy(), p.center.copy(); t = Vector((random.uniform(-.035, .035), random.uniform(-.035, .035), random.uniform(-.035, .035)))
        for v in p.vertices: q = o.data.vertices[v].co; d = (q - c) * .93; o.data.vertices[v].co = c + d + n * d.dot(t) * 1.0
    ball((0, 0, 1.45), 1.285, mat('grout', '#15171c', 0, .6)); cyl((0, 0, 2.83), .2, .16, mat('cap', '#c9ced6', 1, .2)); ring((0, 0, 3.0), .11, .03, mat('cap2', '#c9ced6', 1, .2), (rad(90), 0, 0))
    h = mat('house', '#e9dfc8', 0, .8); r = mat('roof', '#8c3b2e', 0, .8); box((1.5, -.75, .15), (.34, .3, .3), h, .01); cyl((1.5, -.75, .39), .29, .2, r, (0, 0, rad(45)), 0, 0, 4)   # a house, for scale
    box((1.5, -.905, .09), (.08, .02, .17), r, 0)
def statue():
    g = gold(.18); d = gold(.42); s = mat('stone', '#1d1f24', 0, .25, coat=.6)
    box((0, 0, .2), (1.9, 1.5, .4), s, .05); box((0, 0, .46), (1.6, 1.25, .14), s, .04); box((0, -.76, .2), (1.2, .03, .24), g, .01); text('THE HOUSE', (0, -.785, .2), .17, s, ext=.004)
    # Picky: a football on two legs, arms up, very pleased with himself
    n = 40; prof = [(-1.02, .015), (-.98, .1), (-.85, .28), (-.6, .5), (-.3, .64), (0, .69), (.3, .64), (.6, .5), (.85, .28), (.98, .1), (1.02, .015)]
    b = loft([[(x, r * math.cos(math.tau * k / n), r * math.sin(math.tau * k / n)) for k in range(n)] for x, r in prof], g); b.location = (0, 0, 1.72)
    for sx in (-1, 1): ring((sx * .68, 0, 1.72), .435, .035, d, (0, rad(90), 0))
    for k in range(-2, 3): curve([(k * .1, -.13, 2.41), (k * .1, 0, 2.43), (k * .1, .13, 2.41)], .025, d)
    curve([(-.27, 0, 2.4), (.27, 0, 2.4)], .025, d)
    dark = mat('inlay', '#2a1c06', .6, .35)
    for sx in (-1, 1):
        ball((sx * .24, -.6, 1.9), (.16, .1, .17), g); ball((sx * .22, -.69, 1.89), (.075, .04, .085), dark); curve([(sx * .46, -.55, 2.13), (sx * .13, -.63, 2.03)], .04, dark)
        curve([(sx * .3, 0, 1.12), (sx * .34, -.02, .8), (sx * .34, -.02, .6)], .085, g); ball((sx * .36, -.14, .6), (.2, .32, .12), g)
        curve([(sx * .85, -.05, 1.75), (sx * 1.25, -.1, 1.95), (sx * 1.18, -.12, 2.5)], .075, g); ball((sx * 1.17, -.12, 2.6), .17, g)
    curve([(-.26, -.65, 1.55), (0, -.7, 1.46), (.3, -.63, 1.6)], .035, dark)
    curve([(1.17, -.12, 2.7), (1.17, -.12, 2.95)], .055, g)                       # number one
def diamond():
    m = mat('dia', '#d3ecff', 0, 0, 1, 1.9); n = 16; tb, gd, cu = 1.0, 1.62, 0
    top = [(tb * math.cos(math.tau * k / n), tb * math.sin(math.tau * k / n), 2.72) for k in range(n)]
    mid = [(1.38 * math.cos(math.tau * (k + .5) / n), 1.38 * math.sin(math.tau * (k + .5) / n), 2.42) for k in range(n)]
    g1 = [(gd * math.cos(math.tau * k / n), gd * math.sin(math.tau * k / n), 2.05) for k in range(n)]; g2 = [(x, y, 1.97) for x, y, z in g1]
    pv = [(.85 * math.cos(math.tau * (k + .5) / n), .85 * math.sin(math.tau * (k + .5) / n), .98) for k in range(n)]
    v = top + mid + g1 + g2 + pv + [(0, 0, .22)]; f = [tuple(range(n))]
    for k in range(n):
        j = (k + 1) % n; T, M, G, H, Q = 0, n, 2 * n, 3 * n, 4 * n
        f += [(T + k, M + k, T + j), (M + k, G + k, G + j), (T + j, M + k, G + j), (T + j, G + j, M + j), (G + k, H + k, H + j, G + j), (H + k, Q + k, H + j), (Q + k, 5 * n, Q + j), (H + j, Q + k, Q + j)]
    me = bpy.data.meshes.new('d'); me.from_pydata(v, [], f); o = bpy.data.objects.new('d', me); bpy.context.collection.objects.link(o); bpy.context.view_layer.objects.active = o; o.select_set(True)
    bpy.ops.object.mode_set(mode='EDIT'); bpy.ops.mesh.select_all(action='SELECT'); bpy.ops.mesh.remove_doubles(threshold=.0005); bpy.ops.mesh.normals_make_consistent(); bpy.ops.object.mode_set(mode='OBJECT'); fin(o, m, smooth=False); o.rotation_euler = (rad(9), 0, 0)
    g = gold(.18)
    ring((0, 0, .06), .75, .06, g)
    for k in range(4): t = math.tau * (k + .5) / 4; curve([(.74 * math.cos(t), .74 * math.sin(t), .06), (.62 * math.cos(t), .62 * math.sin(t), .5), (1.0 * math.cos(t), 1.0 * math.sin(t), 1.15)], .045, g)
    fr = mat('fridge', '#e8ebee', .6, .3); box((1.95, .2, .85), (.62, .6, 1.7), fr, .05); box((1.95, -.11, 1.12), (.6, .02, .012), mat('seam', '#30343a', 0, .5), 0); cyl((1.74, -.15, 1.4), .025, .36, mat('hd', '#8a9099', 1, .2)); cyl((1.74, -.15, .75), .025, .5, mat('hd2', '#8a9099', 1, .2))
def island():
    sea = mat('sea', '#0f8fb3', 0, .06, coat=1); sand = mat('sand', '#f0d9a0', 0, .95); grass = mat('grass', '#4f9a3a', 0, .9); wood = mat('wood', '#7a5230', 0, .8); leaf = mat('leaf', '#2f8f3c', 0, .5)
    random.seed(7)
    cyl((0, 0, .1), 1.95, .2, sea, bevel=.06); ring((0, 0, .205), 1.42, .03, mat('foam', '#f4fbff', 0, .8), scale=(1, .92, .5))
    def blob(z, r, wob, k=36): random.seed(int(z * 100)); a = [random.uniform(0, 6.28) for _ in range(3)]; return [(r * (1 + wob * math.sin(2 * t + a[0]) + wob * .6 * math.sin(3 * t + a[1])) * math.cos(t), r * .9 * (1 + wob * math.sin(2 * t + a[0])) * math.sin(t), z) for t in (math.tau * i / k for i in range(k))]
    loft([blob(.14, 1.42, .05), blob(.3, 1.3, .05), blob(.42, 1.0, .05), blob(.46, .5, .05)], sand); loft([blob(.38, .85, .08), blob(.56, .75, .08), blob(.72, .45, .08), blob(.76, .2, .08)], grass).location = (.1, .25, 0)
    def palm(x, y, h, lean, z=.55):
        top = (x + lean, y, z + h); curve([(x, y, z), (x + lean * .3, y, z + h * .5), top], .065, wood)
        for k in range(9):
            t = math.tau * k / 9 + .3; L = .85; pts = [(top[0] + math.cos(t) * L * s, top[1] + math.sin(t) * L * s, top[2] + .28 * math.sin(s * 2.6) - .45 * s * s) for s in (0, .33, .66, 1)]
            wv = []; 
            for i, p in enumerate(pts):
                w = (.03, .16, .13, .01)[i]; nx, ny = -math.sin(t) * w, math.cos(t) * w; wv += [(p[0] + nx, p[1] + ny, p[2] - .05), (p[0], p[1], p[2] + .03), (p[0] - nx, p[1] - ny, p[2] - .05)]
            me = bpy.data.meshes.new('l'); me.from_pydata(wv, [], [(3 * i + a, 3 * i + a + 1, 3 * i + a + 4, 3 * i + a + 3) for i in range(3) for a in (0, 1)]); o = bpy.data.objects.new('l', me); bpy.context.collection.objects.link(o); fin(o, leaf)
            s = o.modifiers.new('t', 'SOLIDIFY'); s.thickness = .015; q = o.modifiers.new('s', 'SUBSURF'); q.levels = q.render_levels = 2
        for k in range(3): ball((top[0] + .1 * math.cos(k * 2.1), top[1] + .1 * math.sin(k * 2.1), top[2] - .06), .075, wood)
    palm(-.35, .35, 1.75, .4); palm(.45, .5, 1.25, .35)
    white = mat('chair', '#ffffff', 0, .5); red = mat('umb', '#d5312b', 0, .6)                        # one lawn chair. It's private.
    box((-.45, -.65, .55), (.3, .5, .04), white, .01, (0, 0, rad(12))); box((-.4, -.38, .7), (.3, .04, .34), white, .01, (rad(-25), 0, rad(12)))
    for a in (-.12, .12):
        for b in (-.2, .16): box((-.45 + a, -.65 + b, .47), (.03, .03, .16), white, 0)
    curve([(-.85, -.5, .42), (-.85, -.5, 1.25)], .02, white); cyl((-.85, -.5, 1.3), .46, .2, red, r2=.02, seg=10, bevel=0); 
    curve([(.95, -.55, .4), (.95, -.55, 1.2)], .02, wood); box((1.14, -.55, 1.07), (.5, .02, .3), gold(.3), 0)
def yacht():
    w = mat('hull', '#f8fafc', 0, .18, coat=1); navy = mat('navy', '#12233f', 0, .15, coat=1); glass = mat('glass', '#0a1420', 0, .03, coat=1); teak = mat('teak', '#b17a45', 0, .6); g = gold(.18); sea = mat('sea', '#0e6f93', 0, .06, coat=1)
    def hull(z, L, W, bow, st=1.7, n=29):                       # one waterline: pointed bow at -y
        p = []
        for i in range(n): t = i / (n - 1); p.append((W * min(1, (1 - (1 - t) ** 2.4)) * (1 if t < .8 else 1 - (t - .8) * .35), -bow + t * (bow + st) * L / L, z))
        return p + [(-x, y, z2) for x, y, z2 in reversed(p[1:])]
    loft([hull(.1, 1, .42, 1.75, 1.6), hull(.4, 1, .6, 1.95, 1.68), hull(.62, 1, .66, 2.08, 1.72)], navy, sub=0, bevel=.02); loft([hull(.62, 1, .665, 2.08, 1.72), hull(.78, 1, .69, 2.18, 1.73), hull(.95, 1, .72, 2.3, 1.75)], w, sub=0, bevel=.02)
    loft([hull(.9, 1, .67, 2.18, 1.7), hull(.955, 1, .67, 2.18, 1.7)], teak, sub=0)
    def deck(z, h, y0, y1, W, m, rake=.25): return loft([[(-W, y1, z), (-W, y0 + .25, z), (-W * .5, y0, z), (W * .5, y0, z), (W, y0 + .25, z), (W, y1, z)], [(-W * .94, y1 - .05, z + h), (-W * .94, y0 + .25 + rake, z + h), (-W * .5, y0 + rake, z + h), (W * .5, y0 + rake, z + h), (W * .94, y0 + .25 + rake, z + h), (W * .94, y1 - .05, z + h)]], m, sub=0, smooth=True, bevel=.03)
    deck(.88, .34, -1.05, 1.15, .56, w); deck(.98, .17, -1.07, 1.0, .572, glass, .12); deck(1.24, .32, -.7, .85, .48, w); deck(1.33, .16, -.725, .7, .49, glass, .12); deck(1.58, .26, -.3, .55, .36, w); deck(1.65, .13, -.32, .42, .37, glass, .1)
    box((0, .95, 1.23), (1.0, .8, .04), w, .015); box((0, .75, 1.57), (.85, .55, .035), w, .015)
    curve([(-.25, .3, 1.84), (-.2, .34, 2.15), (.2, .34, 2.15), (.25, .3, 1.84)], .035, w); ball((0, .34, 2.25), .11, w); curve([(0, .34, 2.15), (0, .4, 2.62)], .014, w)
    cyl((0, -1.45, .9), .3, .025, mat('pad', '#2c5a44', 0, .6)); ring((0, -1.45, .915), .22, .015, g); text('H', (0, -1.45, .92), .26, g, (0, 0, 0), .003)
    for s in (-1, 1):
        curve([(s * .56, -1.35, 1.0), (s * .33, -1.85, 1.02), (0, -2.12, 1.03)], .012, g); curve([(s * .68, .2, 1.0), (s * .66, 1.6, 1.0)], .012, g)
        for y in (-.9, -.6, -.3, 0, .3, .6, .9): ball((s * .655, y, .56), (.03, .05, .05), glass)
    cyl((0, -.12, .06), 1, .12, sea, bevel=.05).scale = (1.1, 2.4, 1)
    for s in (-1, 1): curve([(0, -2.0, .13), (s * .55, -1.4, .13), (s * .85, .3, .13), (s * .95, 1.7, .13)], .035, mat('foam', '#f4fbff', 0, .8))

ITEMS = dict(toilet=(toilet, 1.35, 5.2), duck=(duck, 1.4, 5.6), truck=(truck, 1.5, 6.4), disco=(disco, 1.5, 6.0), statue=(statue, 1.5, 5.7), diamond=(diamond, 1.4, 6.3), island=(island, 1.2, 6.6), yacht=(yacht, 1.05, 6.7))

def scene(item):
    bpy.ops.wm.read_factory_settings(use_empty=True); S = bpy.context.scene; fn, mid, dist = ITEMS[item]
    fn(); parts = [o for o in S.objects]
    piv = bpy.data.objects.new('turn', None); S.collection.objects.link(piv)
    for o in parts: o.parent = piv
    cam = bpy.data.cameras.new('c'); cam.lens = {'duck': 62, 'diamond': 62, 'truck': 60, 'yacht': 66, 'island': 64, 'statue': 62, 'disco': 62, 'toilet': 64}[item]; co = bpy.data.objects.new('cam', cam); S.collection.objects.link(co); S.camera = co
    co.location = (0, -dist * 1.28, mid + dist * .36); co.rotation_euler = (Vector((0, 0, mid)) - co.location).to_track_quat('-Z', 'Y').to_euler()
    # a showroom: big soft key, a warm fill, two hard strips for the edges, dark all round so metal has something to reflect
    def area(p, size, power, col, sy=None):
        l = bpy.data.lights.new('l', 'AREA'); l.energy = power; l.color = col; l.size = size; l.shape = 'RECTANGLE'; l.size_y = sy or size; o = bpy.data.objects.new('l', l); S.collection.objects.link(o); o.location = p; o.rotation_euler = (Vector((0, 0, mid)) - o.location).to_track_quat('-Z', 'Y').to_euler(); o.visible_camera = False
    area((-3.6, -4.2, 6.2), 3.2, 620, (1, .97, .92)); area((5.2, -3.0, 2.6), 1.6, 260, (1, .86, .66), 4); area((-5.2, 1.5, 3.2), .7, 340, (.75, .87, 1), 5); area((3.4, 4.6, 5.0), 1.2, 420, (1, 1, 1), 4); area((0, -6.5, .4), 4, 70, (1, .9, .75), 1)
    W = bpy.data.worlds.new('w'); S.world = W; W.use_nodes = True; nt = W.node_tree; bg = nt.nodes['Background']; tc = nt.nodes.new('ShaderNodeTexCoord'); sx = nt.nodes.new('ShaderNodeSeparateXYZ'); rp = nt.nodes.new('ShaderNodeValToRGB')
    nt.links.new(tc.outputs['Generated'], sx.inputs[0]); mp = nt.nodes.new('ShaderNodeMapRange'); mp.inputs[1].default_value = -1; nt.links.new(sx.outputs['Z'], mp.inputs[0]); nt.links.new(mp.outputs[0], rp.inputs[0]); nt.links.new(rp.outputs[0], bg.inputs[0])
    e = rp.color_ramp.elements; e[0].color = (.012, .010, .008, 1); e[1].color = (.55, .58, .62, 1); e.new(.5).color = (.05, .045, .04, 1); e.new(.62).color = (.22, .21, .2, 1)
    if item in ('disco', 'diamond'):
        cols = [(1, .95, .85), (.6, .8, 1), (1, .75, .45), (1, 1, 1), (.75, .65, 1)]
        for k in range(14): t = math.tau * k / 14; area((6 * math.cos(t), 6 * math.sin(t), mid + (2.6 if k % 2 else -.9)), .9, 150, cols[k % 5])
        e[0].color = (.05, .06, .08, 1); e[-1].color = (.9, .95, 1, 1)
    R = S.render; R.engine = 'CYCLES'; R.film_transparent = True; R.resolution_x = R.resolution_y = SIZE; R.image_settings.file_format = 'PNG'; R.image_settings.color_mode = 'RGBA'
    C = S.cycles; C.samples = SAMPLES; C.use_denoising = True; C.max_bounces = 12 if item == 'diamond' else 7; C.transmission_bounces = 12; C.film_transparent_glass = False
    S.view_settings.view_transform = 'AgX'; S.view_settings.look = 'AgX - Punchy'; S.view_settings.exposure = .35
    R.use_persistent_data = True
    return S, piv

if __name__ == '__main__':
    os.makedirs(OUT, exist_ok=True)
    for it in ITEMS:
        if ONLY and it not in ONLY: continue
        S, piv = scene(it)
        for f in range(FRAMES):
            piv.rotation_euler = (0, 0, rad(START) + math.tau * f / FRAMES); S.render.filepath = os.path.join(OUT, f'{it}_{f:02d}.png'); bpy.ops.render.render(write_still=True)
        print('done', it, flush=True)
