"""Turn a built scene into what a browser can draw: visible surfaces only, joined
per lightmap, with tiling textures kept apart from light.

blender -b <scene.blend> -P web_export.py -- <private-dir> <web.blend> [zone=landing|hallway] [plan=attic.json]

Writes <private-dir>/web/{scene.bin,scene.json,tex/*} and a .blend holding the
prepared parts, which web_bake.py lights once per preset. A zone other than the
bedroom goes to web/<zone>/; the browser draws it beside the bedroom.
"""
import json
import math
import random
import sys
from pathlib import Path

import bmesh
import bpy
import numpy as np
from bpy_extras.mesh_utils import mesh_linked_uv_islands
from mathutils import Vector
from mathutils.bvhtree import BVHTree

sys.path.insert(0, str(Path(__file__).parent))
import places  # noqa: E402
from kit import need_textures  # noqa: E402
from materials import SIZE, Library  # noqa: E402

root, out_blend, *extra = sys.argv[sys.argv.index('--') + 1:]
opt = dict(e.split('=') for e in extra)
root = Path(root).expanduser()
web = root / 'web'
(web / 'tex').mkdir(parents=True, exist_ok=True)  # every zone shares its textures
plan = json.loads((root / 'build' / opt.get('plan', 'attic.json')).read_text())
zone = opt.get('zone', '')
landing, hallway = zone == 'landing', zone == 'hallway'
here = web / zone
here.mkdir(exist_ok=True)
need_textures()
S = bpy.context.scene
lib = Library(root)
OUTSIDE = ('Tree', 'Lawn', 'Neighbour', 'Chimney')
SOLID = ('RoofJacket', 'OuterE', 'OuterN', 'OuterS', 'OuterW', 'OuterFloor', 'Between')  # blocks light, never seen
GLASS = ('Pane', 'Glass', 'Water')
CLOTH = ('Duvet', 'PillowBackL', 'PillowBackR', 'PillowRuffleL', 'PillowRuffleR', 'Cushion', 'Throw')
WALLS = ('Bedroom', 'Partition', 'Storage')
ATLAS = {'floor': (2048, 1216), 'room': (2048, 2048), 'soft': (2048, 2048), 'far': (512, 512)}
if landing:
    ATLAS = {'floor': (1536, 1216), 'room': (2048, 2048), 'steps': (1024, 1024), 'fronts': (1024, 1024), 'far': (1024, 1024)}
if hallway:
    ATLAS = {'floor': (2048, 1096), 'room': (2048, 2048), 'steps': (1536, 1024), 'fronts': (2048, 1536), 'far': (1024, 1024)}
DOOR = ('DoorLeaf', 'Rose', 'Key', 'Neck', 'Handle')  # swings open in the browser
PAD = 8  # texels of its own light round every chart
MESH = .026  # longest edge, in metres, where light is kept per vertex
FINE = {'Headboard': .018, 'BedFrame': .02, 'Print': .06, 'Lamp0': .06, 'Lamp1': .06,
        # Sun falls through the railing on to the stairs
        'Tread': .013, 'TreadOld': .013, 'Riser': .02, 'RiserOld': .02, 'HallSill': .015, 'HallSlat': .02, 'HallBaluster': .016, 'HallRail': .016,
        'HallCasing': .035, 'HallFrame': .035, 'HallStop': .05, 'HallBack': .1, 'HallLeaf': .04, 'HallLamp': .03, 'HallLampBase': .03, 'OpeningEdge': .013, 'OpeningNose': .013, 'Handrail': .014, 'Banister': .014, 'Newel': .014, 'Baluster': .014}

for o in S.objects:  # grown pile has no counterpart in the browser's mesh
    for m in [m for m in o.modifiers if m.type == 'PARTICLE_SYSTEM']:
        o.modifiers.remove(m)
bpy.context.view_layer.update()
dg = bpy.context.evaluated_depsgraph_get()

def breadth(me, faces):
    """Typical width of a patch of faces: twice its area over its outline."""
    seen_, area = {}, 0
    for i in faces:
        p = me.polygons[int(i)]
        area += p.area
        for k in p.edge_keys:
            seen_[k] = seen_.get(k, 0) + 1
    return 2 * area / max(1e-9, sum((me.vertices[a].co - me.vertices[b].co).length for (a, b), n in seen_.items() if n == 1))


# --- Evaluate, one world-space mesh per object
parts = []
for o in list(S.objects):
    if o.name.endswith('Seam'):  # piping is thinner than a pixel
        bpy.data.objects.remove(o)
        continue
    if o.type not in ('MESH', 'CURVE') or o.name.startswith(OUTSIDE) or o.name.split('.')[0] in SOLID or o.hide_render:
        continue
    me = bpy.data.meshes.new_from_object(o.evaluated_get(dg), preserve_all_data_layers=True, depsgraph=dg)
    me.transform(o.matrix_world)
    if o.matrix_world.determinant() < 0:
        me.flip_normals()
    # Shading normals as they are now, before welding and before hidden faces go
    n = np.empty(len(me.loops) * 3, 'f4')
    me.corner_normals.foreach_get('vector', n)
    if any(m.type == 'BEVEL' for m in o.modifiers):  # the flats are flat; only the eased edge turns
        n = n.reshape(-1, 3)
        for p in me.polygons:
            if p.area > .0003 and breadth(me, [p.index]) > .006:
                n[p.loop_start:p.loop_start + p.loop_total] = p.normal
        n = n.ravel()
    me.attributes.new('N', 'FLOAT_VECTOR', 'CORNER').data.foreach_set('vector', n)
    bm = bmesh.new()  # models arrive split at every hard edge: join them so charts stay whole
    bm.from_mesh(me)
    bmesh.ops.remove_doubles(bm, verts=bm.verts, dist=2e-5)
    bm.to_mesh(me)
    bm.free()
    me['zone'] = o.get('zone', '')
    if len(me.polygons):
        parts.append((o.name, me))
    S.collection.objects.unlink(o) if o.name in S.collection.objects else None
print('EVALUATED', len(parts), flush=True)

# --- Which faces can anyone in the room see?
rnd = random.Random(1)
KZ, wall = plan['geo']['KZ'], plan['partitions'][0]['x'] - .1
ridge, knee = plan['ceiling']['ridge'], plan['ceiling']['knee']
eyes = []
if landing:
    # Anywhere on the landing or the stairs, and in the bedroom before the open door
    x0, x1 = wall + .15, plan['geo']['L']  # what its floor spans
    st, nooks = plan['stairs'][0], [(x0, s['xe'] + .05, s['zb'], s['zf']) for s in plan['storage']] + [(c['x0'] - .05, c['x1'], c['zb'], c['zd']) for c in plan['closets']]
    nooks = [(a, b, min(c, d) - .06, max(c, d) + .06) for a, b, c, d in nooks]
    lies = lambda x, z, b: b[0] < x < b[1] and b[2] < z < b[3]  # noqa: E731
    while len(eyes) < 110:
        x, y, z = rnd.uniform(x0 + .04, x1 - .08), rnd.uniform(.12, 2.2), rnd.uniform(-KZ + .08, KZ - .08)
        if y < ridge - (ridge - knee) * abs(z) / KZ - .06 and not any(lies(x, z, b) for b in nooks):
            eyes.append(Vector((x, -z, y)))
    for t in st['treads']:
        x, z = (sum(q[k] for q in t['poly']) / len(t['poly']) for k in (0, 1))
        eyes += [Vector((x, -z, t['y'] + h)) for h in (.9, 1.55) if t['y'] + h < ridge - (ridge - knee) * abs(z) / KZ - .06]
    eyes += [Vector((x, -z, y)) for x in (wall - .5, wall - 1.4) for z in (-.25, 0, .25) for y in (1., 1.6)]
    rnd.shuffle(eyes)
elif hallway:
    x0, x1, nooks = plan['below']['hall']['xw'], plan['geo']['L'], []
    eyes = [Vector((x, -z, y)) for x, y, z in places.spots(plan, 150)]
else:
    x0, x1 = 0, wall + .1
    while len(eyes) < 70:
        x, y, z = rnd.uniform(.08, wall), rnd.uniform(.12, 2.2), rnd.uniform(-KZ + .08, KZ - .08)
        if y < ridge - (ridge - knee) * abs(z) / KZ - .06:
            eyes.append(Vector((x, -z, y)))
verts, polys, base = [], [], 0
for name, me in parts:
    if me.materials and me.materials[0] and me.materials[0].name.split('.')[0] in GLASS or landing and name.split('.')[0] in DOOR:
        continue
    verts += [v.co.copy() for v in me.vertices]
    me.calc_loop_triangles()
    polys += [[base + i for i in t.vertices] for t in me.loop_triangles]
    base += len(me.vertices)
tree = BVHTree.FromPolygons(verts, polys)
del verts, polys


def seen(me, p, two_sided, tris):
    pts = [p.center] if len(p.vertices) < 5 else []  # an ngon's centre may lie in its hole
    for t in tris if len(p.vertices) > 4 else ():
        a, b, c = (me.vertices[i].co for i in t)
        pts += [(a + b + c) / 3, a * .9 + b * .05 + c * .05, a * .05 + b * .9 + c * .05, a * .05 + b * .05 + c * .9]
        if (b - a).cross(c - a).length > .1:
            pts += [a * u + b * v + c * (1 - u - v) for u in (.1, .3, .5, .7) for v in (.1, .3, .5) if u + v < .95]
    if len(p.vertices) < 5 and p.area > .0004:
        vs = [me.vertices[i].co for i in p.vertices]
        pts += [p.center.lerp(v, .93) for v in vs[:8]] + [a.lerp(b, .5).lerp(p.center, .07) for a, b in zip(vs, vs[1:] + vs[:1])][:8]
        if p.area > .05:
            pts += [p.center.lerp(v, t) for v in vs[:8] for t in (.3, .6)]
    n = p.normal
    for e in eyes if p.area > .00004 else eyes[::3]:
        for q in pts:
            d = e - q
            side = n.dot(d)
            if side <= 0 and not two_sided:
                continue
            s = q + n * (.0012 if side > 0 else -.0012)
            d = e - s
            if tree.ray_cast(s, d.normalized(), d.length)[0] is None:
                return 1 if side > 0 else -1
    return 0


for name, me in parts:
    if name == 'Rug':  # its underside would share the top's light
        bm = bmesh.new()
        bm.from_mesh(me)
        bmesh.ops.delete(bm, geom=[f for f in bm.faces if f.normal.z < -.3], context='FACES')
        bm.to_mesh(me)
        bm.free()

def target(name, me):
    b = name.split('.')[0]
    if me.materials[0].name.split('.')[0] in GLASS:
        return 'glass'
    if hallway:
        if b in ('FloorHallway', 'GroundFloor'):
            return 'floor'
        if b in ('Hallway', 'HallCeiling'):
            return 'room'
        if b == 'Beyond':
            return 'far'
        return 'steps' if b.startswith('StepTop') else 'fronts' if b.startswith(('Front', 'Side')) else 'verts'
    if landing:
        if b == 'FloorLanding':
            return 'floor'
        if b in ('Landing', 'Partition', 'Storage', 'Closet'):
            return 'room'
        if b.startswith('StepTop'):
            return 'steps'
        if b.startswith(('Front', 'Side')):
            return 'fronts'
        return 'far' if b == 'FloorLandingSub' else 'verts'
    if b in ('Floor', 'Rug'):
        return b.lower()
    if b in ('Landing', 'FloorLanding', 'FloorSub', 'FloorLandingSub'):
        return 'far'
    if b in CLOTH:
        return 'soft'
    return 'room' if b.startswith(WALLS) else 'verts'


def refine(me, longest):
    """Split faces until light can be kept at their corners."""
    bm = bmesh.new()
    bm.from_mesh(me)
    ngons = lambda: [f for f in bm.faces if len(f.verts) > 4]  # noqa: E731
    bmesh.ops.triangulate(bm, faces=ngons(), ngon_method='BEAUTY')
    for _ in range(10):
        long = [e for e in bm.edges if e.calc_length() > longest]
        if not long:
            break
        bmesh.ops.subdivide_edges(bm, edges=long, cuts=1, use_grid_fill=True)
        bmesh.ops.triangulate(bm, faces=ngons(), ngon_method='BEAUTY')
    bm.to_mesh(me)
    bm.free()


def elsewhere(me):
    """Drawn by another room."""
    if hallway or me['zone'] == 'hallway':
        return zone != me['zone']
    return landing and max(v.co.x for v in me.vertices) < x0 - .02


rest = []
for k, (name, me) in enumerate(parts):
    if name.startswith('FloorSub') or elsewhere(me):  # seen only through the gaps between boards, or not from here
        rest.append((name, me))
        continue
    mats = [m.name.split('.')[0] if m else '' for m in me.materials]
    if mats and mats[0] in GLASS:
        continue
    if name.split('.')[0].endswith(('Lining', 'DoorLeaf', 'Door')):  # no eye happens to look into the gap between a door and its frame, but visitors do
        continue
    dense, small = len(me.polygons) > 400, .02
    if target(name, me) == 'verts':  # find out which part of a large face is ever seen
        refine(me, .1)
        small = .0015
    fan = {}
    me.calc_loop_triangles()
    for t in me.loop_triangles:
        fan.setdefault(t.polygon_index, []).append(tuple(t.vertices))
    skin = mats and mats[0] == 'WallPaint'  # room skins may be wound outwards
    look = np.array([seen(me, p, skin or mats and mats[0] in ('LampShade', 'BlindFabric'), fan[p.index]) for p in me.polygons])
    keep = look != 0
    if skin and (look < 0).any():
        for p in me.polygons:
            if look[p.index] < 0:
                p.flip()
                for i in p.loop_indices:
                    me.attributes['N'].data[i].vector *= -1
        me.update()
        print('FLIPPED', name, int((look < 0).sum()), flush=True)
    if dense and keep.any():  # smooth, dense meshes: no pinholes
        bm = bmesh.new()
        bm.from_mesh(me)
        bm.faces.ensure_lookup_table()
        for _ in range(2):
            grow = {f.index for e in bm.edges if len(e.link_faces) > 1 for f in e.link_faces if any(keep[g.index] for g in e.link_faces)}
            keep[list(grow)] = True
        bm.free()
    if keep.any():  # a softened edge is too thin to sample, but leaves a crack if dropped
        bm = bmesh.new()
        bm.from_mesh(me)
        bm.faces.ensure_lookup_table()
        for _ in range(3):
            near = {f.index for e in bm.edges for f in e.link_faces if not keep[f.index] and f.calc_area() < small and any(keep[g.index] for g in e.link_faces)}
            keep[list(near)] = True
        bm.free()
    if keep.all():
        continue
    hidden = me.copy()
    for m, kill in ((me, ~keep), (hidden, keep)):
        bm = bmesh.new()
        bm.from_mesh(m)
        bm.faces.ensure_lookup_table()
        bmesh.ops.delete(bm, geom=[f for f in bm.faces if kill[f.index]], context='FACES')
        bm.to_mesh(m)
        bm.free()
    rest.append((name, hidden))


def glimpsed(count=2500, rays=1000):
    """The test above samples each face from a few places; now look the other way,
    from where people stand, and take back what was left out but is in view."""
    V, F, own, base = [], [], [], 0
    for kept, k, (name, me) in [(1, k, p) for k, p in enumerate(parts)] + [(0, k, p) for k, p in enumerate(rest)]:
        if me.materials and me.materials[0] and me.materials[0].name.split('.')[0] in GLASS:
            continue
        me.calc_loop_triangles()
        n = len(me.loop_triangles)
        v, t, q = np.empty(len(me.vertices) * 3, 'f4'), np.empty(n * 3, 'i4'), np.empty(n, 'i4')
        me.vertices.foreach_get('co', v)
        me.loop_triangles.foreach_get('vertices', t)
        me.loop_triangles.foreach_get('polygon_index', q)
        mine = not kept and not elsewhere(me) and not name.startswith('FloorSub') and target(name, me) == 'verts'
        V.append(v.reshape(-1, 3))
        F.append(t.reshape(-1, 3) + base)
        own.append(np.stack([np.full(n, k if mine else -1), q], 1))
        base += len(me.vertices)
    V, F, own = np.concatenate(V), np.concatenate(F), np.concatenate(own)
    all_ = BVHTree.FromPolygons(V.tolist(), F.tolist(), all_triangles=True)
    out = np.nonzero(own[:, 0] >= 0)[0]
    T = V[F[out]]
    C, N = T.mean(1), np.cross(T[:, 1] - T[:, 0], T[:, 2] - T[:, 0])
    r, found = np.random.default_rng(3), {}
    for x, y, z in places.people(plan, count):
        e = Vector((x, -z, y))
        d = C - np.array(e)
        q = (d * d).sum(1)
        w = np.where(q < 30, np.abs((N * d).sum(1)) / np.maximum(q, .04) ** 1.5, 0)  # how large each looks
        pick = r.choice(len(out), rays, p=w / w.sum())
        u = np.sort(r.random((rays, 2)), 1)
        p = T[pick, 0] * u[:, :1] + T[pick, 1] * (u[:, 1:] - u[:, :1]) + T[pick, 2] * (1 - u[:, 1:])
        for a in p.tolist():
            d = Vector(a) - e
            i = all_.ray_cast(e, d.normalized(), d.length + .01)[2]
            if i is not None and own[i, 0] >= 0:
                found.setdefault(int(own[i, 0]), set()).add(int(own[i, 1]))
    back = []
    for k, faces in found.items():
        name, me = rest[k]
        piece = me.copy()
        for m, wanted in ((piece, True), (me, False)):
            bm = bmesh.new()
            bm.from_mesh(m)
            bm.faces.ensure_lookup_table()
            bmesh.ops.delete(bm, geom=[f for f in bm.faces if (f.index in faces) != wanted], context='FACES')
            bm.to_mesh(m)
            bm.free()
        whole = next((m for n, m in parts if n == name and len(m.polygons)), None) if name.startswith('Tread') else None
        if whole:  # back where it was, to share the light picture of its step
            bm = bmesh.new()
            bm.from_mesh(whole)
            bm.from_mesh(piece)
            bmesh.ops.remove_doubles(bm, verts=bm.verts, dist=2e-5)
            bm.to_mesh(whole)
            bm.free()
            print('REJOINED', name, len(piece.polygons), flush=True)
        else:
            back.append((name, piece))
    print('GLIMPSED', sum(len(m.polygons) for _, m in back), 'faces of', len(back), 'parts', flush=True)
    return back


late = glimpsed() if hallway else []
rest = [(n, m) for n, m in rest if len(m.polygons)]
if zone:  # the others draw their own
    parts = [(n, m) for n, m in parts if len(m.polygons) and not elsewhere(m)]
parts = [(n, m) for n, m in parts if len(m.polygons)]
# Sun falls across these: its edges need finer light than corners hold
big = lambda f: f.calc_area() > .0004  # noqa: E731
middle = Vector((6.2, .8, 0))  # of the hallway


def inwards(f, axis):
    """The side of a door, `axis` thick, that looks into the hallway."""
    return abs(f.normal[axis]) > .3 and f.normal[axis] * (middle - f.calc_center_median())[axis] > 0


SUNLIT = {'Tread': ('StepTop', lambda f, _: f.normal.z > .999 and big(f)),
          'HallSill': ('StepTop', lambda f, _: f.normal.z > .999 and big(f)),
          'StorageDoor': ('Front', lambda f, _: f.normal.y * f.calc_center_median().y < 0 and abs(f.normal.y) > .2),  # facing the ridge
          'HallLeaf': ('Front', inwards),
          'Newel': ('Side', lambda f, _: max(map(abs, f.normal)) > .999 and big(f))}
for start, (new, lit) in SUNLIT.items():
    for name, me in [p for p in parts if p[0].startswith(start) and p[1].materials[0].name.split('.')[0] != 'Brass']:
        top = me.copy()
        thin = int(np.argmin([np.ptp([v.co[k] for v in me.vertices]) for k in range(3)]))
        for m, flat in ((me, False), (top, True)):
            bm = bmesh.new()
            bm.from_mesh(m)
            bmesh.ops.delete(bm, geom=[f for f in bm.faces if lit(f, thin) != flat], context='FACES')
            bm.to_mesh(m)
            bm.free()
        if len(top.polygons):
            parts.append((name.replace(start, new), top))
parts = [(n, m) for n, m in parts if len(m.polygons)] + late
print('CULLED', len(parts), sum(len(m.polygons) for _, m in parts), 'kept', sum(len(m.polygons) for _, m in rest), 'hidden', flush=True)


# --- Texture coordinates for the browser, and which lightmap each part uses
def meta(mat):
    return json.loads(mat['web']) if mat and 'web' in mat else {}


def prepare(name, me):
    me.name = name
    layers = me.uv_layers
    while len(layers) > 1:
        layers.remove(layers[-1])
    n = len(me.loops)
    co = np.empty(len(me.vertices) * 3, 'f4')
    me.vertices.foreach_get('co', co)
    co = co.reshape(-1, 3)
    vi = np.empty(n, 'i4')
    me.loops.foreach_get('vertex_index', vi)
    pn, pm, pt = np.empty(len(me.polygons) * 3, 'f4'), np.empty(len(me.polygons), 'i4'), np.empty(len(me.polygons), 'i4')
    me.polygons.foreach_get('normal', pn)
    me.polygons.foreach_get('material_index', pm)
    me.polygons.foreach_get('loop_total', pt)
    face = np.repeat(np.arange(len(me.polygons)), pt)
    if layers:
        layers[0].name = 'T'
        t = np.empty(n * 2, 'f4')
        layers[0].data.foreach_get('uv', t)
        t = t.reshape(-1, 2)
    else:
        ax = np.abs(pn.reshape(-1, 3)).argmax(1)[face]
        pick = np.array([(1, 2), (0, 2), (0, 1)])[ax]
        t = np.take_along_axis(co[vi], pick, 1).astype('f4')
        layers.new(name='T')
        layers['T'].data.foreach_set('uv', t.ravel())
    w = t.copy()
    shift = np.array([rnd.random() * 7.3, rnd.random() * 3.1])
    for i, m in enumerate(me.materials):
        d, sel = meta(m), pm[face] == i
        if 'tex' in d:
            a, k = d['rot'], 1 / (SIZE[d['tex']] * d['scale'])
            p = (t[sel] + (shift if d.get('vary') else 0)) * k
            w[sel] = np.stack([p[:, 0] * math.cos(a) - p[:, 1] * math.sin(a), p[:, 0] * math.sin(a) + p[:, 1] * math.cos(a)], 1)
        elif d.get('plaster'):
            w[sel] = t[sel] / .5
    layers.new(name='W')
    layers['W'].data.foreach_set('uv', w.astype('f4').ravel())
    layers.new(name='L')
    layers['T'].active_render = True
    # Colour that multiplies the texture: board tones, or the Studio's painted props
    col = np.ones((n, 4), 'f4')
    if 'board' in me.attributes:
        d = meta(me.materials[0])
        a = me.attributes['board']
        v = np.empty(len(a.data), 'f4')
        a.data.foreach_get('value', v)
        v = v[face] if a.domain == 'FACE' else v[vi] if a.domain == 'POINT' else v
        lo, hi = np.array(d['boards'])
        col[:, :3] = (lo + (hi - lo) * v[:, None]) / ((lo + hi) / 2)
        col = np.maximum(col, .12)  # a joint is dark, not black
        if name.startswith('Floor'):
            col[np.abs(pn.reshape(-1, 3)[face][:, 2]) < .97, :3] *= .3  # the eased edges and gaps between boards
    elif 'Color' in me.color_attributes:
        a = me.color_attributes['Color']
        v = np.empty(len(a.data) * 4, 'f4')
        a.data.foreach_get('color', v)
        v = v.reshape(-1, 4)
        col = v if a.domain == 'CORNER' else v[vi]
    me.attributes.new('Tint', 'FLOAT_COLOR', 'CORNER').data.foreach_set('color', col.astype('f4').ravel())


def corners(me):
    """Number the places light is kept: a vertex, once per direction it faces."""
    n = len(me.loops)
    vi, nor = np.empty(n, 'i4'), np.empty(n * 3, 'f4')
    me.loops.foreach_get('vertex_index', vi)
    me.attributes['N'].data.foreach_get('vector', nor)
    nor = nor.reshape(-1, 3)
    nor /= np.maximum(np.linalg.norm(nor, axis=1, keepdims=True), 1e-6)
    me.attributes['N'].data.foreach_set('vector', nor.ravel())
    _, g = np.unique(np.column_stack([vi, np.round(nor * 4)]).astype('i4'), axis=0, return_inverse=True)
    me.attributes.new('G', 'INT', 'CORNER').data.foreach_set('value', g.astype('i4').ravel())
    return int(g.max()) + 1


groups = {}
for name, me in parts:
    g = target(name, me)
    if g == 'verts':
        part = name.split('.')[0]
        refine(me, FINE.get(part, FINE.get(part.rstrip('0123456789'), MESH)))
    prepare(name, me)
    groups.setdefault(g, []).append((name, me))


def link(name, me):
    o = bpy.data.objects.new(name, me)
    S.collection.objects.link(o)
    return o


def ops(fn, objs, **kw):
    bpy.ops.object.select_all(action='DESELECT')
    for o in objs:
        o.select_set(True)
    bpy.context.view_layer.objects.active = objs[0]
    return fn(**kw)


def edit(objs, *steps):
    ops(bpy.ops.object.mode_set, objs, mode='EDIT')
    bpy.ops.mesh.select_all(action='SELECT')
    bpy.ops.uv.select_all(action='SELECT')
    for fn, kw in steps:
        fn(**kw)
    bpy.ops.object.mode_set(mode='OBJECT')


def uv_get(me, k):
    a = np.empty(len(me.loops) * 2, 'f4')
    me.uv_layers[k].data.foreach_get('uv', a)
    return a.reshape(-1, 2)


def upright(c, faces, ids):
    """Rotation giving the smallest upright box round a chart. A five-metre
    strip lying one degree off would cross dozens of rows."""
    if len(faces) > 400:
        return np.linalg.eigh(c.T @ c)[1][:, ::-1]
    at, e = 0, []
    for l in faces:
        q = c[at:at + len(l)]
        e.append(np.roll(q, -1, 0) - q)
        at += len(l)
    e = np.concatenate(e)
    size = np.hypot(*e.T)
    best = None
    for d in e[np.argsort(-size)[:40]] / np.maximum(np.sort(size)[::-1][:40, None], 1e-12):
        R = np.array([[d[0], -d[1]], [d[1], d[0]]])
        a = np.prod(np.ptp(c @ R, 0) + 1e-5)
        if best is None or a < best[0] * .9999:
            best = a, R
    return best[1]


def chart_list(me, cloth, metres=False):
    """[faces, loops, flat coordinates in metres] per chart, long side first.
    `metres`: that is what its coordinates are in already."""
    uv, loops = uv_get(me, 'L').astype('f8'), [np.array(p.loop_indices) for p in me.polygons]
    if cloth:  # two sheets, drawn side by side
        right = np.array([uv[l].mean(0)[0] > 2.9 for l in loops])
        isles = [np.nonzero(right)[0], np.nonzero(~right)[0]]
    else:
        isles = mesh_linked_uv_islands(me)
    out = []
    for isl in isles:
        if not len(isl):
            continue
        ids = np.concatenate([loops[i] for i in isl])
        a2 = sum(abs(np.sum(c[:, 0] * np.roll(c[:, 1], -1) - np.roll(c[:, 0], -1) * c[:, 1])) / 2 for c in (uv[loops[i]] for i in isl))
        c = uv[ids] - uv[ids].mean(0)
        if not metres:
            c = c * math.sqrt(sum(me.polygons[int(i)].area for i in isl) / max(a2, 1e-12))
        if not cloth:
            c = c @ upright(c, [loops[i] for i in isl], ids)
        c -= c.min(0)
        out.append((np.array(isl), ids, c if np.ptp(c, 0)[0] >= np.ptp(c, 0)[1] else c[:, ::-1]))
    return out


def pack(items, size):
    """Shelf-pack charts at the largest common scale that fits. No chart is
    thinner than four texels, nor longer than the sheet."""
    W, H = size
    ext = np.array([np.ptp(c, 0) for _, _, c in items])

    def place(texel):
        n = np.clip(np.ceil(ext / texel) + 1, 4, W - 2 * PAD).astype(int)
        spot, x, y, row = np.zeros_like(n), PAD, PAD, 0
        for i in np.lexsort((-n[:, 0], -n[:, 1])):
            if x + n[i, 0] + PAD > W:
                x, y, row = PAD, y + row + 2 * PAD, 0
            spot[i] = x, y
            x, row = x + n[i, 0] + 2 * PAD, max(row, n[i, 1])
        return (n, spot) if y + row + PAD <= H else None

    lo, hi = 1e-4, .2
    for _ in range(24):
        mid = math.sqrt(lo * hi)
        lo, hi = (lo, mid) if place(mid) else (mid, hi)
    n, spot = place(hi)
    uvs = {}
    for (me, ids, c), k, at in zip(items, n, spot):
        # Edges lie just outside the outer texel centres, so those are lit too
        p = c / np.maximum(np.ptp(c, 0), 1e-9) * (k - .8) + at + .4
        uvs.setdefault(me, uv_get(me, 'L'))[ids] = p / (W, H)
    for me, uv in uvs.items():
        me.uv_layers['L'].data.foreach_set('uv', uv.astype('f4').ravel())
    return hi


def unwrap(name, me):
    if name.split('.')[0] in CLOTH:  # the cut pattern is already flat
        me.uv_layers['L'].data.foreach_set('uv', uv_get(me, 'T').ravel())
        return chart_list(me, True)
    if name.startswith('Front'):  # seen square on, mouldings and all: slivers of their own would stay grainy
        side = [sum(abs(p.normal[k]) * p.area for p in me.polygons) for k in (0, 1)]
        me.uv_layers['L'].data.foreach_set('uv', [c for l in me.loops for c in (me.vertices[l.vertex_index].co.yz if side[0] > side[1] else me.vertices[l.vertex_index].co.xz)])
        return chart_list(me, False, True)
    o = link(name, me)
    me.uv_layers.active = me.uv_layers['L']
    edit([o], (bpy.ops.uv.smart_project, dict(angle_limit=math.radians(66), island_margin=0., area_weight=0.)))
    bpy.data.objects.remove(o)
    return chart_list(me, False)


for g in [g for g in ATLAS if g in groups and g != 'floor']:
    texel = pack([(me, ids, c) for name, me in groups[g] for _, ids, c in unwrap(name, me)], ATLAS[g])
    print(f'PACKED {g} {texel * 1000:.1f} mm per texel', flush=True)

joined = {}
for g, items in groups.items():
    objs = [link(n, m) for n, m in items]
    if len(objs) > 1:
        ops(bpy.ops.object.join, objs)
    o = objs[0]
    o.name = 'Web_' + g
    o.data.uv_layers.active = o.data.uv_layers['L']
    if g in ('floor', 'rug'):  # one flat chart: light runs on across the boards
        uv = np.empty(len(o.data.loops), 'i4')
        o.data.loops.foreach_get('vertex_index', uv)
        co = np.empty(len(o.data.vertices) * 3, 'f4')
        o.data.vertices.foreach_get('co', co)
        co = co.reshape(-1, 3)[uv]
        if g == 'floor':
            south, north = (-plan['below']['hall']['zb'], -plan['below']['hall']['za']) if hallway else (-KZ, KZ)
            if hallway:  # the ground floor, smaller and on its side, fits in where the stairs pass through
                low, sw = co[:, 2] < plan['below']['y0'] - 1, plan['below']['sw']
                a, b = (co[low, k].max() - co[low, k] for k in (1, 0))  # southwards and westwards
                s = min((x1 - sw['x0'] - .5) / a.max(), (sw['z1'] - sw['z0'] - .05) / b.max())
                print(f'GROUND floor at {s:.2f} of the scale', flush=True)
                co[low, 0], co[low, 1] = sw['x0'] + .16 + a * s, north - .02 - b * s
            c = np.stack([(co[:, 0] - x0) / (x1 - x0), (co[:, 1] - south) / (north - south)], 1)
        else:
            c = (co[:, :2] - co[:, :2].min(0)) / np.ptp(co[:, :2], 0)
        o.data.uv_layers['L'].data.foreach_set('uv', (c * .99 + .005).astype('f4').ravel())
    if g == 'verts':
        light_count = corners(o.data)
    joined[g] = o
    print('GROUP', g, len(items), len(o.data.polygons), flush=True)
for name, me in rest:
    link('Hidden_' + name, me)


# --- Finished tiles
def srgb(x):
    x = np.clip(x, 0, 1)
    return np.where(x <= .0031308, x * 12.92, 1.055 * x ** (1 / 2.4) - .055)


def linear(x):
    return np.where(x <= .04045, x / 12.92, ((x + .055) / 1.055) ** 2.4)


def pixels(im, size):
    if im.size[0] != size or im.size[1] != size:
        im = im.copy()
        im.scale(min(size, im.size[0]), min(size, im.size[1]))
    w, h = im.size
    a = np.empty(w * h * 4, 'f4')
    im.pixels.foreach_get(a)
    return a.reshape(h, w, 4)[..., :3]


def save(name, rgb):
    h, w = rgb.shape[:2]
    im = bpy.data.images.new(name, w, h, alpha=False, float_buffer=False)
    im.colorspace_settings.name = 'Non-Color'
    im.pixels.foreach_set(np.dstack([rgb, np.ones((h, w))]).astype('f4').ravel())
    im.file_format = 'JPEG'
    im.filepath_raw = str(web / f'tex/{name}.jpg')
    im.save(quality=93)
    bpy.data.images.remove(im)
    return f'tex/{name}.jpg'


def plaster_normal():
    """Roller stipple: band-limited noise that repeats after half a metre."""
    n = 1024
    f = np.fft.fftfreq(n) * n / .5  # cycles per metre
    r = np.hypot(*np.meshgrid(f, f))
    h = np.zeros((n, n))
    for c, w, amp, seed in ((140, 70, .00008, 1), (380, 160, .00004, 2)):
        x = np.fft.ifft2(np.fft.fft2(np.random.default_rng(seed).normal(size=(n, n))) * np.exp(-((r - c) / w) ** 2)).real
        h += x / x.std() * amp
    d = .5 / n
    gx, gy = (np.roll(h, -1, 1) - np.roll(h, 1, 1)) / 2 / d, (np.roll(h, -1, 0) - np.roll(h, 1, 0)) / 2 / d
    v = np.dstack([-gx, -gy, np.ones_like(h)])
    return v / np.linalg.norm(v, axis=2, keepdims=True) * .5 + .5


def source(sock, kind):
    """First node of a kind upstream of a socket."""
    todo, done = [l.from_node for l in sock.links], set()
    while todo:
        n = todo.pop(0)
        if n.name in done:
            continue
        done.add(n.name)
        if n.bl_idname == kind:
            return n
        todo += [l.from_node for s in n.inputs for l in s.links]


def material(m):
    key, d = m.name.replace('.', '_'), meta(m)
    r = dict(name=key, rough=d.get('rough', .6), metal=d.get('metal', 0), sheen=d.get('sheen', 0))
    if d.get('plaster'):
        r.update(colour=d['colour'], normal=save('plaster_n', plaster_normal()), bump=.16)
    elif 'tex' in d:
        img = linear(pixels(lib.image(d['tex'], 'diffuse'), 2048))
        lum = img @ np.array([.2126, .7152, .0722])
        t = 1 + (lum / lum.mean() - 1) * d['contrast']
        if 'boards' in d:
            c = np.mean(d['boards'], 0)
            rgb = (.92 * c + .08 * img) * t[..., None]
        else:
            rgb = np.array(d['colour']) * t[..., None]
        top = float(max(1e-3, np.percentile(rgb, 99.8)))  # use all eight bits
        r.update(colour=[top] * 3, map=save(key, srgb(rgb / top)))
        if d['normal']:
            f = web / f"tex/{d['tex']}_n.jpg"
            r.update(normal=f'tex/{f.name}' if f.exists() else save(f.stem, pixels(lib.image(d['tex'], 'nor_gl'), 2048)), bump=d['normal'])
    elif 'colour' in d:
        r['colour'] = d['colour']
    else:
        b = next((n for n in m.node_tree.nodes if n.bl_idname == 'ShaderNodeBsdfPrincipled'), None)
        if b:
            s = b.inputs['Base Color']
            t = source(s, 'ShaderNodeTexImage')
            r['colour'] = [1, 1, 1] if s.links else list(s.default_value)[:3]
            if not b.inputs['Roughness'].links:
                r['rough'] = b.inputs['Roughness'].default_value
            if t:
                rgb = linear(pixels(t.image, 2048))
                gain = next((n for n in m.node_tree.nodes if n.bl_idname == 'ShaderNodeVectorMath' and n.operation == 'MULTIPLY'), None)
                if gain:
                    rgb = rgb * np.array(gain.inputs[1].default_value)
                if m.name.startswith('Rug'):
                    g = rgb @ np.array([.2126, .7152, .0722])
                    rgb = (g[..., None] + (rgb - g[..., None]) * .82) * 1.02
                r['map'] = save(key, srgb(rgb))
            t = source(b.inputs['Normal'], 'ShaderNodeTexImage') if b.inputs['Normal'].links else None
            if t:
                r.update(normal=save(key + '_n', pixels(t.image, 2048)), bump=1.)
    print('MATERIAL', json.dumps(r), flush=True)
    return r


# --- One binary: a mesh per lightmap and material
blob, meshes, mats, cursor = [], [], {}, 0


def put(a):
    global cursor
    b = a.tobytes()
    b += b'\0' * (-len(b) % 4)
    blob.append(b)
    cursor += len(b)
    return [cursor - len(b), a.size]


def ints(me, k):
    a = np.empty(len(me.loops), 'i4')
    me.attributes[k].data.foreach_get('value', a)
    return a


for g, o in joined.items():
    me = o.data
    me.calc_loop_triangles()
    n = len(me.loops)
    tri, tm = np.empty(len(me.loop_triangles) * 3, 'i4'), np.empty(len(me.loop_triangles), 'i4')
    me.loop_triangles.foreach_get('loops', tri)
    me.loop_triangles.foreach_get('material_index', tm)
    vi = np.empty(n, 'i4')
    me.loops.foreach_get('vertex_index', vi)
    co = np.empty(len(me.vertices) * 3, 'f4')
    me.vertices.foreach_get('co', co)
    nor = np.empty(n * 3, 'f4')
    me.attributes['N'].data.foreach_get('vector', nor)
    col = np.empty(n * 4, 'f4')
    me.attributes['Tint'].data.foreach_get('color', col)
    app = lambda a: np.stack([a[:, 0], a[:, 2], -a[:, 1]], 1)  # noqa: E731
    P, N = app(co.reshape(-1, 3)[vi]), app(nor.reshape(-1, 3))
    rows = np.concatenate([P, np.round(N, 2), uv_get(me, 'W'), uv_get(me, 'L'), col.reshape(-1, 4)[:, :3], vi[:, None] * 0 if g != 'verts' else ints(me, 'G')[:, None]], 1).astype('f8' if g == 'verts' else 'f4')
    for i, m in enumerate(me.materials):
        idx = tri.reshape(-1, 3)[tm == i].ravel()
        if not len(idx):
            continue
        if m.name not in mats:
            mats[m.name] = material(m)
        u, inv = np.unique(rows[idx], axis=0, return_inverse=True)
        n8 = np.zeros((len(u), 4), 'i1')
        n8[:, :3] = np.round(u[:, 3:6] / np.maximum(1e-6, np.linalg.norm(u[:, 3:6], axis=1, keepdims=True)) * 127)
        e = dict(light=g, material=mats[m.name]['name'], index=put(inv.astype('u4')), position=put(u[:, :3].astype('f4')), normal=put(n8),
                 uv=put(u[:, 6:8].astype('f4')), uv1=put(np.round(np.clip(u[:, 8:10], 0, 1) * 65535).astype('u2')))
        if g == 'verts':
            e['vert'] = put(u[:, 13].astype('u4'))
        if np.ptp(u[:, 10:13]) > 1e-3:
            e['tint'] = put(u[:, 10:13].astype('f4'))
        meshes.append(e)
(here / 'scene.bin').write_bytes(b''.join(blob))
# What reflections meet besides the walls, as [x0, z0, x1, z1, top]
boxes = [[min(x for x, _ in f['corners']), min(z for _, z in f['corners']), max(x for x, _ in f['corners']), max(z for _, z in f['corners']), f['h']] for f in plan['furniture'] if f['h'] > .3]
if landing:
    boxes = [[b[0], b[2] + .06, b[1], b[3] - .02, 2.] for b in nooks]
if hallway:  # the first flight of the stairs, two steps to a box
    steps = [t for t in plan['stairs'][0]['treads'] if t['y'] < plan['below']['y0'] + 1.3]
    boxes = [[min(x for x, _ in q), min(z for _, z in q), max(x for x, _ in q), max(z for _, z in q), a['y']] for a, b in zip(steps[::2], steps[1::2]) for q in [a['poly'] + b['poly']]]
# `span` is what its walls enclose, west to east
(here / 'scene.json').write_text(json.dumps(dict(meshes=meshes, materials=list(mats.values()), atlases=ATLAS, vertexCount=light_count, boxes=boxes, span=[x0, x1], door=json.loads(S.get('door', 'null')))))
print('WROTE', len(meshes), 'meshes', sum(e['index'][1] for e in meshes) // 3, 'triangles', cursor // 1024, 'KB', flush=True)

for o in [o for o in S.objects if o.name.startswith(OUTSIDE) or o.type in ('CAMERA', 'LIGHT')]:
    bpy.data.objects.remove(o)
bpy.data.orphans_purge(do_recursive=True)
for f in Path(out_blend).expanduser().parent.glob(Path(out_blend).stem + '.lit*.npy'):  # tells hidden wall of the old layout
    f.unlink()
bpy.ops.wm.save_as_mainfile(filepath=str(Path(out_blend).expanduser()), compress=True)
