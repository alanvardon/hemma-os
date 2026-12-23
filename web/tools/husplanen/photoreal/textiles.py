"""Simulate the bed linen as cloth and save the settled meshes.

blender -b -P textiles.py -- <studio.glb> <out.blend> [draft]

Bed-local metres as in the furniture export: x across the bed, y towards the
headboard, z up, floor at z = 0. No folds are modelled: they come from cut
size, filling pressure, gravity and collisions.
"""
import math
import random
import sys
import time

import bmesh
import bpy
from mathutils import Matrix, Vector

SRC, OUT, *REST = sys.argv[sys.argv.index('--') + 1:]
DRAFT = 'draft' in REST
OPT = dict(r.split('=') for r in REST if '=' in r)
STEP = .024 if DRAFT else .0165
BED_SCALE_Z = 1 / 1.0404  # the app fits the headboard under one metre
random.seed(7)

bpy.ops.wm.read_factory_settings(use_empty=True)
S = bpy.context.scene
S.render.fps = 25


def link(name, bm):
    me = bpy.data.meshes.new(name)
    bm.to_mesh(me)
    bm.free()
    o = bpy.data.objects.new(name, me)
    S.collection.objects.link(o)
    return o


def collider(o, thickness=.003, friction=30):
    o.modifiers.new('Collision', 'COLLISION')
    c = o.collision
    c.thickness_outer = thickness
    c.thickness_inner = .02
    c.cloth_friction = friction
    c.damping = .8
    return o


def rounded_box(name, lo, hi, r, seg=5):
    bm = bmesh.new()
    bmesh.ops.create_cube(bm, size=1)
    for v in bm.verts:
        v.co = Vector([lo[i] if v.co[i] < 0 else hi[i] for i in range(3)])
    bmesh.ops.bevel(bm, geom=bm.edges[:], offset=r, segments=seg, profile=.5, affect='EDGES')
    bmesh.ops.triangulate(bm, faces=bm.faces)
    return link(name, bm)


def panel(name, w, h, step, sheets=2, flange=0., gap=.006, corner=.0):
    """A sewn two-sided cover (or a single sheet) lying flat, with UVs in
    metres. Vertices are jittered, so folds do not line up with the grid.
    `flange` adds a single-layer border outside the seam."""
    bm = bmesh.new()
    uv = bm.loops.layers.uv.new('UV')
    W, H = w + 2 * flange, h + 2 * flange
    nx, ny = round(W / step), round(H / step)
    seam = lambda i, j: abs(-W / 2 + W * i / nx) >= w / 2 - step * .5 or abs(-H / 2 + H * j / ny) >= h / 2 - step * .5
    layers = []
    # Both sheets split a cell the same way, so shared corners close up.
    split = {(i, j): random.random() < .5 for i in range(nx) for j in range(ny)}
    for s in range(sheets):
        rows = []
        for i in range(nx + 1):
            row = []
            for j in range(ny + 1):
                if s and seam(i, j):
                    row.append(layers[0][i][j])
                    continue
                x, y = -W / 2 + W * i / nx, -H / 2 + H * j / ny
                if 0 < i < nx and 0 < j < ny:
                    x += random.uniform(-.28, .28) * step
                    y += random.uniform(-.28, .28) * step
                if corner:  # round the cut corners a little
                    ex, ey = max(0, abs(x) - (W / 2 - corner)), max(0, abs(y) - (H / 2 - corner))
                    r = math.hypot(ex, ey)
                    if r > corner:
                        x -= math.copysign(ex * (1 - corner / r), x)
                        y -= math.copysign(ey * (1 - corner / r), y)
                z = 0 if sheets == 1 or seam(i, j) else gap * (1 - 2 * s)
                row.append(bm.verts.new((x, y, z)))
            rows.append(row)
        layers.append(rows)
        for i in range(nx):
            for j in range(ny):
                q = [rows[i][j], rows[i + 1][j], rows[i + 1][j + 1], rows[i][j + 1]]
                if s:
                    sewn = [seam(a, b) for a, b in ((i, j), (i + 1, j), (i + 1, j + 1), (i, j + 1))]
                for t in ((0, 1, 2), (0, 2, 3)) if split[i, j] else ((0, 1, 3), (1, 2, 3)):
                    if s and all(sewn[k] for k in t):
                        continue
                    f = bm.faces.new([q[k] for k in (reversed(t) if s else t)])
                    f.smooth = True
                    for loop in f.loops:
                        loop[uv].uv = (loop.vert.co.x + W / 2 + s * 3.1, loop.vert.co.y + H / 2)
    o = link(name, bm)
    if flange:
        g = o.vertex_groups.new(name='ruffle')
        for v in o.data.vertices:
            out = max(abs(v.co.x) - w / 2, abs(v.co.y) - h / 2)
            if out > 0:
                g.add([v.index], min(1, out / flange), 'REPLACE')
    return o


def simulate(o, frames, *, pressure=0., mass=.002, bend=.05, tension=12., shrink=0., shrink_max=None,
             gravity=1., self_gap=.003, air=.15, quality=8):
    """Run the solver from the current shape and apply the last frame."""
    S.gravity = (0, 0, -9.81)
    m = o.modifiers.new('Cloth', 'CLOTH')
    c, k = m.settings, m.collision_settings
    # `mass` is for a 24 mm mesh: keep the weight per square metre when refined.
    c.quality, c.mass, c.air_damping = quality, mass * (STEP / .024) ** 2, air
    c.tension_stiffness = c.compression_stiffness = tension
    c.shear_stiffness = tension * .4
    c.bending_stiffness, c.bending_damping = bend, .5
    c.tension_damping = c.compression_damping = c.shear_damping = 1.5
    c.effector_weights.gravity = gravity
    c.shrink_min = shrink
    if 'held' in o.vertex_groups:
        c.vertex_group_mass, c.pin_stiffness = 'held', 1
    if shrink_max is not None:
        c.vertex_group_shrink = 'ruffle'
        c.shrink_max = shrink_max
    if pressure:
        c.use_pressure = True
        c.uniform_pressure_force = pressure
        c.use_pressure_volume = False
    k.use_collision, k.collision_quality = True, 4
    k.distance_min = .003
    k.use_self_collision, k.self_distance_min, k.self_friction = True, self_gap, 8
    t = time.time()
    m.point_cache.frame_start, m.point_cache.frame_end = 1, frames
    for f in range(1, frames + 1):
        S.frame_set(f)
    dg = bpy.context.evaluated_depsgraph_get()
    me = bpy.data.meshes.new_from_object(o.evaluated_get(dg), preserve_all_data_layers=True, depsgraph=dg)
    o.modifiers.remove(m)
    old, o.data = o.data, me
    bpy.data.meshes.remove(old)
    S.frame_set(1)
    zs = [(o.matrix_world @ v.co).z for v in me.vertices]
    print(f'SIM {o.name}: {len(me.vertices)} verts, {frames} frames, {time.time() - t:.0f} s, z {min(zs):.3f}..{max(zs):.3f}', flush=True)
    return o


def place(o, loc, rx=0., ry=0., rz=0.):
    o.data.transform(Matrix.Translation(loc) @ Matrix.Rotation(rz, 4, 'Z') @ Matrix.Rotation(ry, 4, 'Y') @ Matrix.Rotation(rx, 4, 'X'))
    return o


# --- The fixed parts the cloth lands on
bpy.ops.import_scene.gltf(filepath=SRC)
bpy.context.view_layer.update()
frame = []
for o in list(S.objects):
    keep = o.type == 'MESH' and o.parent and o.parent.name == 'Bed160' and any(m and m.name in ('Ivory', 'Stone') for m in o.data.materials)
    if not keep:
        continue
    o.data = o.data.copy()
    o.data.transform(Matrix.Diagonal((1, 1, BED_SCALE_Z, 1)) @ o.matrix_world)
    o.parent = None
    o.matrix_world = Matrix()
    o.name = 'Headboard' if any(m.name == 'Ivory' for m in o.data.materials) else 'BedFrame'
    frame.append(o)
for o in list(S.objects):
    if o not in frame:
        bpy.data.objects.remove(o)
for o in frame:
    # Decimated stand-ins are enough to collide with.
    proxy = o.copy()
    proxy.data = o.data.copy()
    proxy.name = 'proxy_' + o.name
    S.collection.objects.link(proxy)
    d = proxy.modifiers.new('d', 'DECIMATE')
    d.ratio = .35
    collider(proxy)
mattress = collider(rounded_box('Mattress', (-.70, -.91, .12), (.70, .85, .475), .045))

# --- Duvet, laid over the mattress with the top turned slightly askew
duvet = panel('Duvet', 1.84, 1.54, STEP, corner=.05, gap=.017)
place(duvet, (.010, -.325, .497), rz=.014)
# The pillows hold the top edge, so it cannot slide off the bed.
held = duvet.vertex_groups.new(name='held')
held.add([v.index for v in duvet.data.vertices if v.co.y > .27 and abs(v.co.x) < .62 and v.co.z <= .4971], 1, 'REPLACE')
simulate(duvet, 60 if DRAFT else 75, pressure=float(OPT.get('p1', 1.4)), mass=.08, bend=.2, shrink=-.06, self_gap=.005)
# Shaken up: the filling lifts the cover for a moment and it is left there.
simulate(duvet, int(OPT.get('f2', 5)), pressure=float(OPT.get('p2', 3)), mass=.08, bend=.4, shrink=0, self_gap=.005)
collider(duvet, .003)

# --- Sleeping pillows against the headboard, then the ruffled pair, then the cushion
FILL = 45


SKIP = 'nopillows' in REST


def pillow(name, w, h, at, lean, turn, fill, flange=0., frames=80, shrink=-.03, mass=.05):
    if SKIP:
        return None
    o = panel(name, w, h, STEP * (.8 if DRAFT else .72), flange=flange, corner=.02)
    simulate(o, FILL, pressure=fill, mass=mass, bend=.05, shrink=shrink, shrink_max=-.45 if flange else None, gravity=0, self_gap=.002)
    place(o, at, rx=lean, rz=turn)
    simulate(o, frames, pressure=fill, mass=mass, bend=.05, shrink=0, gravity=1, self_gap=.002, air=.4)
    return collider(o, .003)


pillow('PillowBackL', .66, .48, (-.345, .60, .78), math.radians(68), .03, 4.5)
pillow('PillowBackR', .66, .48, (.350, .605, .78), math.radians(66), -.045, 4.2)
pillow('PillowRuffleL', .56, .40, (-.315, .425, .79), math.radians(60), .07, 4.0, flange=.045)
pillow('PillowRuffleR', .56, .40, (.330, .415, .79), math.radians(57), -.05, 4.2, flange=.045)
pillow('Cushion', .52, .32, (-.06, .16, .735), math.radians(40), -.05, 5, shrink=-.01)

# --- Throw across the foot, overhanging both sides unevenly
# Folded double, so it has an edge with some thickness to it.
throw = panel('Throw', 1.94, .60, STEP * .9, sheets=2, gap=.006)
for v in throw.data.vertices:  # let go of it slightly gathered, not stretched flat
    v.co.y *= .90
    v.co.z += .022 * math.sin(v.co.y * 24 + 1.6 * math.sin(v.co.x * 2.1))
place(throw, (-.04, -.50, .74), rz=math.radians(-4))
simulate(throw, 70 if DRAFT else 80, pressure=.2, mass=.12, bend=1.2, tension=15, shrink=-.02, self_gap=.004)

for o in list(S.objects):
    for m in list(o.modifiers):
        o.modifiers.remove(m)
    if o.name.startswith('proxy_'):
        bpy.data.objects.remove(o)
for m in list(bpy.data.materials):
    bpy.data.materials.remove(m)
bpy.ops.outliner.orphans_purge(do_recursive=True)
bpy.ops.wm.save_as_mainfile(filepath=OUT, compress=True)
print('SAVED', OUT)
