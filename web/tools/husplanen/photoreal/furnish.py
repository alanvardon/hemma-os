"""Furniture and small things, placed from the resolved plan."""
import math
import random

import bmesh
import bpy
from mathutils import Matrix, Vector

from kit import B, add, box, grid, lathe, tube

rnd = random.Random(5)


def at(item, x=0., y=0., z=0.):
    """App point for a point in an item's local frame (x along w, z front)."""
    a = math.radians(item['rot'])
    return (item['x'] + x * math.cos(a) + z * math.sin(a), y, item['z'] - x * math.sin(a) + z * math.cos(a))


def frame(item, y=0., turn=0.):
    return Matrix.Translation(B(item['x'], y, item['z'])) @ Matrix.Rotation(math.radians(item['rot'] + turn), 4, 'Z')


def load_gltf(path):
    before = set(bpy.data.objects)
    bpy.ops.import_scene.gltf(filepath=str(path))
    new = [o for o in bpy.data.objects if o not in before]
    bpy.context.view_layer.update()
    return new


def bake_world(objs):
    """Single-user meshes with their transforms applied; empties removed."""
    out = []
    for o in objs:
        if o.type == 'MESH':
            o.data = o.data.copy()
            o.data.transform(o.matrix_world)
            out.append(o)
    for o in out:
        o.parent = None
        o.matrix_world = Matrix()
    for o in objs:
        if o not in out:
            bpy.data.objects.remove(o)
    return out


def refinish(o, table):
    for s in o.material_slots:
        if s.material:
            key = s.material.name.split('.')[0]
            if key in table:
                s.material = table[key]


def cabinet_uv(o):
    """The app's veneer mapping (scene/cabinet.ts): grain across the drawer
    fronts and round the curved case. In metres; app axes are x, z, -y."""
    me = o.data
    uv = me.uv_layers.active or me.uv_layers.new(name='UVMap')
    P = [(v.co.x, v.co.z, -v.co.y) for v in me.vertices]
    lo, hi = [min(p[i] for p in P) for i in range(3)], [max(p[i] for p in P) for i in range(3)]
    drawer = lo[2] > .14 and hi[0] - lo[0] > .40
    casing = hi[1] > .49 or lo[1] < .01
    for l in me.loops:
        x, y, z = P[l.vertex_index]
        if drawer:
            c = (x, y + .176 - z)
        elif casing:
            dx, dy = max(0, abs(x) - .128), max(0, y - .396)
            along = min(abs(x), .128) + .10 * math.atan2(dx, dy) * (dx + dy > 0) + max(0, .396 - y)
            c = (math.copysign(along, x), z - math.hypot(dx, dy) + .1)
        else:
            c = (x, z - y)
        uv.data[l.index].uv = c


def box_uv(o):
    """Metre UVs by dominant normal, for meshes whose own map is unusable."""
    me = o.data
    uv = me.uv_layers.active or me.uv_layers.new(name='UVMap')
    for p in me.polygons:
        k = max(range(3), key=lambda i: abs(p.normal[i]))
        a, b = [(1, 2), (0, 2), (0, 1)][k]
        for i in p.loop_indices:
            co = me.vertices[me.loops[i].vertex_index].co
            uv.data[i].uv = (co[a], co[b])


def fibres(o, mat_index, count, length, radius, seed, *, clump=0., rough=.35, group=None, curl=0.):
    """Short pile grown from the mesh. Colour is read at each root's UV."""
    m = o.modifiers.new('Pile', 'PARTICLE_SYSTEM')
    p = m.particle_system.settings
    m.particle_system.seed = seed
    p.type, p.count, p.hair_length, p.hair_step = 'HAIR', count, length, 3
    p.use_advanced_hair = True
    p.brownian_factor, p.factor_random = length * .25, length * .18
    p.normal_factor = length * .9
    p.length_random = .4
    p.radius_scale, p.root_radius, p.tip_radius = radius, 1., .5
    p.material = mat_index
    p.render_step, p.display_step = 3, 2
    p.use_modifier_stack = False
    return p


class Furnisher:
    def __init__(self, plan, M, lib, root, detail):
        self.P, self.M, self.lib, self.root, self.detail = plan, M, lib, root, detail
        self.by = {}
        for f in plan['furniture']:
            self.by.setdefault(f['type'], []).append(f)
        for kind in self.by.keys() - {'bed', 'nightstand', 'dresser', 'rug'}:
            print(f'WARNING: there is no realistic {kind} yet; {len(self.by[kind])} left out of the room', flush=True)

    # --- The Studio models
    def studio(self):
        M = self.M
        objs = load_gltf(self.root / 'export/studio.glb')
        groups = {}
        for o in objs:
            top = o
            while top.parent:
                top = top.parent
            groups.setdefault(top.name.split('.')[0], []).append(o)
        for k in ('AmberOak', 'Plaster', 'Bed160', 'Rug'):
            for o in groups.pop(k, []):
                bpy.data.objects.remove(o)
        kits = {k: bake_world(v) for k, v in groups.items()}
        table = {'Ash': M['ash'], 'Brushed': M['brass'], 'Glide': M['black'], 'Shade': M['shade'], 'Opal': M['bulb'], 'Socket': M['brassdark'], 'Turned': M['lampwood']}
        for parts in kits.values():
            for o in parts:
                refinish(o, table)
        for o in kits['Nightstand']:
            if any(m == M['ash'] for m in o.data.materials):
                cabinet_uv(o)
        for o in kits['TableLamp']:
            box_uv(o)
        return kits

    def put(self, parts, matrix, name=None):
        out = []
        for o in parts:
            c = bpy.data.objects.new(name or o.name, o.data)
            bpy.context.scene.collection.objects.link(c)
            c.matrix_world = matrix
            out.append(c)
        return out

    # --- Bed
    def bed(self):
        it, M = self.by['bed'][0], self.M
        with bpy.data.libraries.load(str(self.root / 'build/textiles.blend')) as (src, dst):
            dst.objects = src.objects
        # Bed files have the headboard at local +y; the app has it at -z.
        m = frame(it)
        mats = {
            'Mattress': M['sheet'], 'Duvet': M['duvet'], 'PillowBackL': M['linen'], 'PillowBackR': M['linen'],
            'PillowRuffleL': M['linen'], 'PillowRuffleR': M['linen'], 'Cushion': M['terracotta'], 'Throw': M['throw'],
        }
        self.cloth = {}
        for o in dst.objects:
            bpy.context.scene.collection.objects.link(o)
            o.matrix_world = m
            if o.name in ('Headboard', 'BedFrame'):
                for s in o.material_slots:
                    s.material = M['upholstery']
                if not o.material_slots:
                    o.data.materials.append(M['upholstery'])
                box_uv(o)
                continue
            if o.name == 'Mattress':
                box_uv(o)
            o.data.materials.clear()
            o.data.materials.append(mats[o.name])
            for p in o.data.polygons:
                p.use_smooth = True
            if o.name != 'Mattress':
                sub = o.modifiers.new('Sub', 'SUBSURF')
                sub.levels, sub.render_levels = 1, 2 if o.name != 'Duvet' else 1
            self.cloth[o.name] = o
        for name in ('Duvet', 'Cushion', 'PillowBackL', 'PillowBackR'):
            self.piping(self.cloth[name], m, .0016 if name != 'Cushion' else .003, M['terracotta'] if name == 'Cushion' else M['linen'])
        self.fringe(self.cloth['Throw'], m)
        # A few fibres standing off the wool catch the light along its edges
        t = self.cloth['Throw']
        t.data.materials.append(M['throwfuzz'])
        fibres(t, 2, 60000 if self.detail else 25000, .006, .00004, 3)
        # Feet are part of the frame model; a plinth shadow line keeps it off the floor.

    @staticmethod
    def seam_loops(o):
        """Vertices where both sheets of a cover meet, in order."""
        me = o.data
        uv = me.uv_layers[0].data
        sheets = {}
        for l in me.loops:
            sheets.setdefault(l.vertex_index, set()).add(uv[l.index].uv.x > 2.9)
        seam = {v for v, s in sheets.items() if len(s) == 2}
        nb = {}
        for e in me.edges:
            a, b = e.vertices
            if a in seam and b in seam:
                nb.setdefault(a, []).append(b)
                nb.setdefault(b, []).append(a)
        if not nb:
            return []
        start = next(iter(nb))
        loop, prev = [start], None
        while True:
            nxt = [v for v in nb[loop[-1]] if v != prev and (v not in loop or v == start and len(loop) > 2)]
            if not nxt or nxt[0] == start:
                break
            prev = loop[-1]
            loop.append(nxt[0])
        return loop

    def piping(self, o, matrix, r, mat):
        loop = self.seam_loops(o)
        if len(loop) < 20:
            return
        c = bpy.data.curves.new(o.name + 'Seam', 'CURVE')
        c.dimensions, c.bevel_depth, c.bevel_resolution = '3D', r, 3
        s = c.splines.new('POLY')
        s.points.add(len(loop) - 1)
        for p, v in zip(s.points, loop):
            p.co = (*o.data.vertices[v].co, 1)
        s.use_cyclic_u = True
        c.materials.append(mat)
        k = bpy.data.objects.new(o.name + 'Seam', c)
        bpy.context.scene.collection.objects.link(k)
        k.matrix_world = matrix

    def fringe(self, o, matrix):
        """Twisted tassels hanging from the throw's two short ends."""
        loop = self.seam_loops(o)
        me = o.data
        uv = {l.vertex_index: me.uv_layers[0].data[l.index].uv.x for l in me.loops if me.uv_layers[0].data[l.index].uv.x < 2.9}
        wide = max(uv.values())
        c = bpy.data.curves.new('Fringe', 'CURVE')
        c.dimensions, c.bevel_depth, c.bevel_resolution, c.resolution_u = '3D', .0011, 2, 4
        for end in (0., wide):
            pts = [me.vertices[v].co for v in loop if abs(uv.get(v, 9) - end) < .002]
            pts.sort(key=lambda p: p.y)
            for a, b in zip(pts, pts[1:]):
                n = max(1, round((b - a).length / .0085))
                for k in range(n):
                    p = a.lerp(b, (k + rnd.random() * .5) / n)
                    out = Vector((-1 if end == 0. else 1, 0, 0)) * rnd.uniform(.05, .3)
                    for _ in range(3):
                        length = rnd.uniform(.055, .075)
                        s = c.splines.new('NURBS')
                        s.points.add(4)
                        j = Vector((rnd.gauss(0, 1), rnd.gauss(0, 1), 0)) * .0018
                        for i, q in enumerate(s.points):
                            t = i / 4
                            q.co = (*(p + j * (.4 + t * 1.6) + Vector((out.x * .03 * t, rnd.gauss(0, .0016), -length * t))), 1)
                            q.radius = 1 - .35 * t
                        s.use_endpoint_u, s.order_u = True, 3
        c.materials.append(self.M['throw'])
        k = bpy.data.objects.new('Fringe', c)
        bpy.context.scene.collection.objects.link(k)
        k.matrix_world = matrix

    # --- Tables and lamps
    def bedside(self, kits):
        M = self.M
        for i, it in enumerate(sorted(self.by['nightstand'], key=lambda f: f['z'])):
            self.put(kits['Nightstand'], frame(it), f'Nightstand{i}')
            s = it['lampScale']
            if s:
                lx, lz = (-.045, -.035) if i == 0 else (.05, -.03)
                p = at(it, lx, it['h'], lz)
                self.put(kits['TableLamp'], Matrix.Translation(B(*p)) @ Matrix.Rotation(rnd.uniform(0, 6), 4, 'Z') @ Matrix.Scale(s, 4), f'Lamp{i}')
                # Flex: over the back edge, down to the outlet behind the table
                back, sock = at(it, lx * .6, it['h'] + .003, -.196), (.012, .30, it['z'] + (-.17 if i == 0 else .17))
                e = at(it, lx, it['h'] + .006, lz - .046)
                tube(f'Flex{i}', [e, at(it, lx, it['h'] + .003, -.12), back, (.016, it['h'] - .06, back[2]), (.014, .40, sock[2]), (.03, .31, sock[2]), (.045, .30, sock[2])], .0024, M['cable'])
                lathe('Plug', [(0, .0), (.017, 0), (.0185, .004), (.017, .022), (.009, .034), (0, .035)], M['cap'], (0, 0, 0), 32).matrix_world = \
                    Matrix.Translation(B(.010, .30, sock[2])) @ Matrix.Rotation(math.radians(90), 4, 'Y')
        a, b = sorted(self.by['nightstand'], key=lambda f: f['z'])
        # North side: a glass of water beside two books
        self.water(at(a, .125, a['h'], .085))
        self.put(kits['Books'], Matrix.Translation(B(*at(a, -.035, a['h'], .105))) @ Matrix.Rotation(math.radians(a['rot'] + 7), 4, 'Z') @ Matrix.Scale(.88, 4), 'Books')
        # South side: a phone on charge and a paperback left face down
        self.phone(at(b, -.085, b['h'], .075), b['rot'] + 96)
        self.open_book(at(b, .085, b['h'], .100), b['rot'] - 14)

    def water(self, p):
        r, h = .034, .098
        wall = [(0, 0), (r - .005, 0), (r - .002, .002), (r, .006), (r + .003, h), (r + .0022, h + .0008), (r + .0012, h), (r - .002, .012), (r - .005, .009), (0, .0085)]
        lathe('Tumbler', wall, self.M['glass'], p, 72)
        top = .062
        lathe('Water', [(0, .0087), (r - .0052, .0092), (r - .00215, .0122), (r - .0021 + .0032 * (top - .012) / (h - .012), top + .0008), (r - .003, top), (0, top)], self.M['water'], p, 72)

    def phone(self, p, turn):
        m = Matrix.Translation(B(*p)) @ Matrix.Rotation(math.radians(turn), 4, 'Z')
        box('Phone', (-.0358, -.0735, .0004), (.0358, .0735, .0080), self.M['phone'], .0035, m, 4)
        box('PhoneGlass', (-.0340, -.0717, .0076), (.0340, .0717, .0083), self.M['screen'], .0003, m, 1)
        end = m @ Vector((0, -.078, .004))
        e = (end.x, end.z, -end.y)
        tube('PhoneCable', [e, (e[0] - .02, p[1] + .003, e[2] + .02), (.10, p[1] + .003, p[2] + .11), (.035, p[1] + .002, p[2] + .10), (.018, .42, p[2] + .11), (.02, .31, p[2] + .115)], .0016, self.M['cap'])

    def open_book(self, p, turn):
        """A paperback resting on its open pages like a low tent."""
        m = Matrix.Translation(B(*p)) @ Matrix.Rotation(math.radians(turn), 4, 'Z')
        W, D, n = .115, .178, 24
        prof = lambda x, lift: .034 * (1 - (abs(x) / W) ** 1.35) + lift
        for name, w, lift, mat, th in (('Pages', W - .004, -.0008, self.M['paper'], .011), ('Cover', W, .0002, self.M['cover'], .0007)):
            bm = bmesh.new()
            uv = bm.loops.layers.uv.new('UV')
            rows = []
            for i in range(-n, n + 1):
                x = w * i / n
                t = th * (1 if name == 'Cover' else min(1, .25 + abs(x) / w))
                y = max(.0006 + (0 if name == 'Pages' else .0003), prof(x, lift))
                rows.append([bm.verts.new((x, s * (D / 2 - (.003 if name == 'Pages' else 0)), z)) for s, z in ((-1, y), (1, y), (1, max(.0002, y - t)), (-1, max(.0002, y - t)))])
            for a, b in zip(rows, rows[1:]):
                for k in range(4):
                    j = (k + 1) % 4
                    f = bm.faces.new((a[k], a[j], b[j], b[k]))
                    f.smooth = True
                    for l in f.loops:
                        l[uv].uv = ((l.vert.co.x / W + 1) / 2, l.vert.co.y / D + .5)
            bm.faces.new(rows[0])
            bm.faces.new(rows[-1][::-1])
            bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
            o = add(name, bm, mat, m)
            o.data.set_sharp_from_angle(angle=.7)

    # --- Chests
    def chests(self):
        M = self.M
        objs = load_gltf(self.root / 'export/attic-processed.glb')
        keep, own = [], []
        for o in objs:
            top = o.parent
            (keep if o.type == 'MESH' and top and top.name == 'Three_drawer_chest' else own).append(o)
        for o in keep:
            o.data = o.data.copy()
            o.data.transform(o.matrix_world)
            o.parent = None
            o.matrix_world = Matrix()
        for o in own:
            bpy.data.objects.remove(o)
        # The export's first chest is the south one; bring it back to its own frame.
        cx = [v.co for o in keep for v in o.data.vertices]
        mid = Vector(((min(v.x for v in cx) + max(v.x for v in cx)) / 2, (min(v.y for v in cx) + max(v.y for v in cx)) / 2, 0))
        src = min(self.by['dresser'], key=lambda d: (B(d['x'], 0, d['z']) - mid).length)
        inv = frame(src).inverted()
        for o in keep:
            o.data.transform(inv)
            refinish(o, {'Oiled oak': M['chest'], 'Brushed brass': M['brass'], 'Recess': M['dark']})
            if any(m == M['chest'] for m in o.data.materials):
                box_uv(o)
                for l in o.data.uv_layers.active.data:  # grain along the drawers
                    l.uv = (l.uv[1], l.uv[0])
            o.hide_render = True
        for it in self.by['dresser']:
            for c in self.put(keep, frame(it), 'Chest'):
                c.hide_render = False
        for o in keep:
            bpy.data.objects.remove(o)

    def model(self, name, p, turn=0., scale=1., height=None):
        parts = bake_world(load_gltf(self.root / f'assets/models/{name}/{name}.gltf'))
        zs = [v.co for o in parts for v in o.data.vertices]
        lo, hi = min(v.z for v in zs), max(v.z for v in zs)
        cx, cy = (min(v.x for v in zs) + max(v.x for v in zs)) / 2, (min(v.y for v in zs) + max(v.y for v in zs)) / 2
        s = height / (hi - lo) if height else scale
        m = Matrix.Translation(B(*p)) @ Matrix.Rotation(math.radians(turn), 4, 'Z') @ Matrix.Scale(s, 4) @ Matrix.Translation((-cx, -cy, -lo))
        for o in parts:
            o.matrix_world = m
        return parts

    def print_(self, kits):
        """The Studio print, where the app hangs it above a centred bed."""
        z = self.by['bed'][0]['z']
        self.put(kits['Landscape'], Matrix.Translation(B(.004, 1.43, z)) @ Matrix.Rotation(math.radians(90 + .0), 4, 'Z') @ Matrix.Rotation(math.radians(.35), 4, 'Y'), 'Print')

    def rug(self):
        it = self.by['rug'][0]
        rr = random.Random(2)
        ph = [rr.uniform(0, 6) for _ in range(4)]
        w, d = it['w'], it['d']

        def wave(x, y):
            edge = min(w / 2 - abs(x), d / 2 - abs(y))
            lift = .0035 * max(0, math.sin(x * 4.1 + ph[0]) * math.sin(y * 3.3 + ph[1])) * min(1, edge / .2 + .3)
            curl = .007 * max(0, 1 - math.hypot(w / 2 - x, d / 2 + y) / .16) ** 2
            return .0075 + lift + curl

        o = grid('Rug', w, d, 160, 110, self.M['rug'], frame(it, turn=1.6), wave)
        uv = o.data.uv_layers[0].data
        for l in uv:
            l.uv = (.058 + .876 * l.uv[1] / d, .050 + .900 * l.uv[0] / w)  # portrait scan, without its white margin
        s = o.modifiers.new('Body', 'SOLIDIFY')
        s.thickness, s.offset = .007, -1
        fibres(o, 1, 420000 if self.detail else 160000, .0055, .00011, 8)

    def loose(self):
        d = sorted(self.by['dresser'], key=lambda f: f['z'])
        self.model('ceramic_vase_03', at(d[1], -.24, d[1]['h'], -.03), 40, height=.30)
        self.model('potted_plant_04', at(d[0], .20, d[0]['h'], -.02), 70, height=.27)
        # The scan is stained dark; natural willow suits the ash and oak.
        for o in self.model('wicker_basket_01', (3.98, 0, 1.17), 6, height=.135):
            m = o.data.materials[0]
            t, b = m.node_tree, next(n for n in m.node_tree.nodes if n.type == 'BSDF_PRINCIPLED')
            src = b.inputs['Base Color'].links[0].from_socket
            n = t.nodes.new('ShaderNodeVectorMath')
            n.operation = 'MULTIPLY'
            n.inputs[1].default_value = (4.6, 5.0, 5.4)
            t.links.new(src, n.inputs[0])
            t.links.new(n.outputs[0], b.inputs['Base Color'])

    def build(self):
        kits = self.studio()
        self.bed()
        self.bedside(kits)
        self.chests()
        self.print_(kits)
        self.rug()
        self.loose()
        for parts in kits.values():
            for o in parts:
                bpy.data.objects.remove(o)
