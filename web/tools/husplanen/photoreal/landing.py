"""The landing: storage room and closet under the slope, the stairs up from
the hallway with their railings, and a plain hallway for the stairs to stand
in. Every position comes from the resolved plan; what a joiner would add
(strings, newels, linings, trim) is built onto it."""
import math
import random

import bmesh
import bpy
from mathutils import Matrix, Vector

from kit import B, abox, add, basis, bevel, box, sweep, uv_box

EDGE = .09      # oak edging round the stair opening: the railing stands on it
NOSE = .020     # a tread's front edge ahead of its riser
TREAD = .045
STRING = .035
T = .08         # storage and closet walls, as the app


class Landing:
    def __init__(self, plan, M):
        self.P, self.M = plan, M
        self.st = plan['stairs'][0]
        self.rnd = random.Random(5)
        o = [tuple(q) for q in self.st['opening']]
        self.open = o
        # The plan's opening is an L: along the first flight, then up the last
        xs, zs = sorted({round(q[0], 4) for q in o}), sorted({round(q[1], 4) for q in o})
        self.x0, self.xp, self.x1 = xs
        self.z0, self.zp, self.z1 = zs
        e = EDGE
        self.holes = [(self.x0, self.x1 + e, self.z0 - .06, self.zp + e), (self.xp - e, self.x1 + e, self.zp - .01, self.z1 + e)]

    # --- Oak parts carry the floor's own scan: one board tone each
    def oak(self, o, swap=False):
        me = o.data
        ou, ov, t = self.rnd.uniform(0, 9), self.rnd.uniform(0, 9), self.rnd.random()
        for d in me.uv_layers.active.data:
            u, v = d.uv
            d.uv = (ou + v, ov + u) if swap else (ou + u, ov + v)
        a = me.attributes.new('board', 'FLOAT', 'FACE')
        a.data.foreach_set('value', [t] * len(me.polygons))
        return o

    def slab(self, name, poly, y0, y1, along, mat, r=.002, oak=False, seg=2):
        """Upright prism over a plan outline [(x, z)], grain along `along`."""
        bm = bmesh.new()
        uv = bm.loops.layers.uv.new('UV')
        lo, hi = ([bm.verts.new(B(x, y, z)) for x, z in poly] for y in (y0, y1))
        n = len(poly)
        for f in [lo, hi] + [[lo[i], lo[(i + 1) % n], hi[(i + 1) % n], hi[i]] for i in range(n)]:
            bm.faces.new(f)
        bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
        d = B(along[0], 0, along[1]).normalized()
        w = d.cross(Vector((0, 0, 1)))
        for f in bm.faces:
            flat = abs(f.normal.z) > .5
            for l in f.loops:
                c = l.vert.co
                l[uv].uv = (c.dot(w), c.dot(d)) if flat else (c.z, c.dot(w) if abs(f.normal.dot(d)) > .7 else c.dot(d))  # ends are edged, not end grain
        o = add(name, bm, mat)
        if oak:
            self.oak(o)
        return bevel(o, r, seg) if r else o

    def bar(self, name, p, q, w, h, mat, r=.012, ease=.0):
        """Handrail or square stick between two points, upright in section."""
        P, Q = Vector(p), Vector(q)
        d = (Q - P).normalized()
        P, Q = P - d * ease, Q + d * ease
        side = d.cross(Vector((0, 1, 0))).normalized()
        up = side.cross(d)
        bm = bmesh.new()
        uv = bm.loops.layers.uv.new('UV')
        k = 6
        prof = []
        for sx, sy in ((1, 1), (-1, 1), (-1, -1), (1, -1)):
            rr = r if sy > 0 else r * .5
            c = (sx * (w / 2 - rr), sy * (h / 2 - rr))
            a0 = math.atan2(sy, sx) - math.pi / 4
            prof += [(c[0] + rr * math.cos(a0 + math.pi / 2 * i / k), c[1] + rr * math.sin(a0 + math.pi / 2 * i / k)) for i in range(k + 1)]
        ends = [[bm.verts.new(B(*(e + side * a + up * b))) for a, b in prof] for e in (P, Q)]
        L, n, t = (Q - P).length, len(prof), 0.
        for i in range(n):
            j = (i + 1) % n
            step = math.dist(prof[i], prof[j])
            f = bm.faces.new((ends[0][i], ends[0][j], ends[1][j], ends[1][i]))
            f.smooth = True
            for l, c in zip(f.loops, ((t, 0), (t + step, 0), (t + step, L), (t, L))):
                l[uv].uv = c
            t += step
        for e in ends:
            f = bm.faces.new(e)
            for l, c in zip(f.loops, prof):
                l[uv].uv = c
        bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
        o = add(name, bm, mat)
        o.data.set_sharp_from_angle(angle=math.radians(50))
        return self.oak(o)

    # --- Rooms under the slope
    def ceil(self, z):
        return self.sh.ceil(z)

    def nook(self, name, wall, free, zf, sg, door):
        """Front and free side wall of a small room in one skin: `wall` is the
        x it stands against, `free` its outer corner, `zf` the middle of the
        front wall and `door` = (left, right, height) of the opening."""
        e = .003
        s = 1 if free > wall else -1
        zo, zi, back = zf - sg * T / 2, zf + sg * T / 2, sg * (self.sh.KZ + e)
        inner = free - s * T
        wall -= s * e
        top = lambda z: self.ceil(z) + e
        d0, d1, dh = door
        low = -.022  # into the floor: beside the stairs it meets the opening's lining
        bm = bmesh.new()
        cache = {}

        def V(x, y, z):
            k = (round(x, 5), round(y, 5), round(z, 5))
            if k not in cache:
                cache[k] = bm.verts.new(B(x, y, z))
            return cache[k]

        near, far = (d0, d1) if s > 0 else (d1, d0)
        for z, end in ((zo, free), (zi, inner)):
            bm.faces.new([V(x, y, z) for x, y in ((wall, low), (wall, top(z)), (end, top(z)), (end, low), (far, low), (far, dh), (near, dh), (near, low))])
        for x, z in ((free, zo), (inner, zi)):
            bm.faces.new([V(x, low, z), V(x, top(z), z), V(x, top(back), back), V(x, low, back)])
        for a, b in (((near, low), (near, dh)), ((near, dh), (far, dh)), ((far, dh), (far, low))):
            bm.faces.new([V(*a, zo), V(*b, zo), V(*b, zi), V(*a, zi)])
        bm.faces.new([V(far, low, zo), V(free, low, zo), V(free, low, back), V(inner, low, back), V(inner, low, zi), V(far, low, zi)])
        bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
        # Open at the hidden top, so point the front face outwards by hand
        front = min(bm.faces, key=lambda f: -len(f.verts) - (abs(f.calc_center_median().y + zo) < 1e-4))
        if front.normal.y * -(-sg) < 0:
            bmesh.ops.reverse_faces(bm, faces=bm.faces)
        bevel(add(name, bm, self.M['paint']), .002, 2)
        half = T / 2 + .001
        sweep(name + 'Lining', [(0, -half), (0, half), (-.018, half), (-.018, -half)], [(d1, 0, zf), (d1, dh, zf), (d0, dh, zf), (d0, 0, zf)], (0, 0, -sg), self.M['joinery'], r=.0015)
        return zo, zi

    def leaf(self, name, x0, w, h, face, sg, t, pull, vertical=.2):
        """Panelled leaf facing the room with a brass pull; x0 is its left edge."""
        m = basis((x0, 0, face + sg * t / 2), (1, 0, 0), (0, 1, 0), (0, 0, 1))
        for o in self.sh.panelled([(0, .012), (w, .012), (w, h), (w / 2 + .05, h), (w / 2 - .05, h), (0, h)], w, h, h, t, self.M['joinery']):
            o.name = name
            o.matrix_world = m
        out = -sg * t / 2
        brass = self.M['brass']
        z = sorted((out - sg * .026, out - sg * .034))
        box(name + 'Pull', (pull - .005, 1.0 - vertical / 2, z[0]), (pull + .005, 1.0 + vertical / 2, z[1]), brass, .0035, m, 3)
        for y in (-.36, .36):
            z = sorted((out, out - sg * .028))
            box(name + 'Post', (pull - .004, 1.0 + y * vertical - .004, z[0]), (pull + .004, 1.0 + y * vertical + .004, z[1]), brass, .002, m)

    def storage(self, s):
        M, sg, part = self.M, s['sg'], self.sh.part
        # The plan's west wall stands inside the bedroom, so the room starts at the partition
        wall = max(s['x0'], part['x'] + part['t'] / 2) if s['x0'] < part['x'] + part['t'] / 2 else s['x0'] - T / 2
        d0, d1 = s['dc'] - s['dw'] / 2, s['dc'] + s['dw'] / 2
        # The plan's door is measured to the roof; this is what the plasterboard leaves
        h = min(s['dh'], self.ceil(s['zf'] + sg * T / 2) - .04)
        zo, zi = self.nook('Storage', wall, s['xe'] + T / 2, s['zf'], sg, (d0, d1, h))
        if s['door'] != 'none':
            slide = s['door'] == 'slide'
            t, w = .030, s['dw'] + .04
            face = zo - sg * (.010 + t)
            shift = s['dw'] * .3 if slide else 0
            self.leaf('StorageDoor', s['dc'] - w / 2 + shift, w, h + .002, face, sg, t, .06)  # hangs just below its track
            if slide:
                z = sorted((zo, zo - sg * .058))
                abox('StorageTrack', (wall + .006, s['xe'] + T / 2 - .006), (h + .006, h + .070), z, M['joinery'], .003)
                x = s['dc'] - s['dw'] / 2 - .03
                z = sorted((zo - sg * .008, zo - sg * .042))
                abox('StorageGuide', (d1 + .01, d1 + .05), (0, .010), z, M['alu'], .002)
        # Shelves against the partition, as far back as the slope allows
        front = s['x0'] + .2 + .175
        for y in (.45, .9, 1.35, 1.75):
            back = min(self.sh.KZ, (self.sh.ridge - y - .03) / self.sh.tan)
            z0, z1 = zi + sg * .015, sg * back
            if abs(z1) - abs(z0) < .15:
                continue
            a, b = sorted((z0, z1 - sg * .004))
            self.slab('Shelf', [(wall + .001, a), (front, a), (front, b), (wall + .001, b)], y - .0125, y + .0125, (0, 1), M['floor'], .0015, True)
            for z in (z0 + sg * .06, z1 - sg * .06):
                p, q = sorted((z - .009, z + .009))
                abox('ShelfCleat', (wall, front - .03), (y - .045, y - .0126), (p, q), M['joinery'], .002)

    def closet(self, c):
        sg = c['sg']
        d0, d1 = c['dc'] - c['dw'] / 2, c['dc'] + c['dw'] / 2
        h = min(c['dh'], self.ceil(c['zd'] + sg * T / 2) - .04)
        free = c['xi'] + c['dir'] * T / 2
        zo, _ = self.nook('Closet', c['xg'], free, c['zd'], sg, (d0, d1, h))
        sweep('ClosetArchitrave', self.sh.CASING, [(d1, 0, zo), (d1, h, zo), (d0, h, zo), (d0, 0, zo)], (0, 0, -sg), self.M['joinery'])
        w = c['dw'] - .044
        pull = (.05 if c['dir'] < 0 else w - .05)
        self.leaf('ClosetDoor', d0 + .022, w, h - .022, zo + sg * .004, sg, .036, pull, .16)
        hinge = d1 - .022 if c['dir'] < 0 else d0 + .022
        for y in (.24, h - .24):
            o = bpy.data.objects.new('ClosetHinge', self.sh.disc_mesh(.006, .08, self.M['brass']))
            bpy.context.scene.collection.objects.link(o)
            o.matrix_world = Matrix.Translation(B(hinge, y, zo - sg * .003))

    def skirting(self):
        s, c = self.P['storage'][0], self.P['closets'][0]
        run = lambda name, pts: sweep(name, self.sh.SKIRT, [(x, .0012, z) for x, z in pts], (0, 1, 0), self.M['joinery'])
        zf = s['zf'] - s['sg'] * T / 2
        x = s['xe'] + T / 2
        part = self.sh.part['x'] + self.sh.part['t'] / 2
        run('Skirting3', [(part, zf), (s['dc'] - s['dw'] / 2, zf)])
        run('Skirting4', [(s['dc'] + s['dw'] / 2, zf), (x, zf), (x, self.zp)])
        K = self.sh.KZ
        run('Skirting5', [(x, self.z0 - .06), (x, -K), (c['xi'] - T / 2, -K), (c['xi'] - T / 2, self.z0 - .06)])

    # --- The opening and the stairs
    def edging(self):
        """Lining from the floor to the hallway ceiling, and an oak edge."""
        M, x = self.M, self.P['storage'][0]['xe'] + T / 2
        h = .024
        flat = lambda over: [(-over, -h), (-over, -.005), (-over + .005, 0), (EDGE - .0008, 0), (EDGE - .0008, -h)]
        a, b, c, d = (x, self.zp), (self.xp, self.zp), (self.xp, self.z1), (self.x1, self.z1)
        e = (self.x1, self.P['closets'][0]['zd'] - self.P['closets'][0]['sg'] * T / 2)
        run = lambda name, prof, pts: self.oak(sweep(name, prof, [(u, 0, v) for u, v in pts], (0, 1, 0), M['floor']), True)
        for o in (run('OpeningEdge', flat(.003), [a, b, c, d, e]),
                  run('OpeningNose', [(-NOSE, -h), (-NOSE, -.008), (-NOSE + .008, 0), (.0004, 0), (.0004, -h)], [(self.xp + .0005, self.z1), (self.x1 - .0005, self.z1)]),
                  run('OpeningEdgeN', [(-.003, -h), (-.003, -.004), (.001, 0), (.0592, 0), (.0592, -h)], [(self.x1, self.z0), (x, self.z0)])):
            bevel(o, .001, 2)

    def hall_ceiling(self):
        """The hallway's ceiling with the opening's lining in one skin."""
        low, h = -self.P['below']['slab'], self.P['below']['hall']
        bm = bmesh.new()
        rim = [bm.verts.new(B(x, low, z)) for x, z in self.open]
        up = [bm.verts.new(B(x, -.020, z)) for x, z in self.open]
        L = self.P['geo']['L']
        room = [bm.verts.new(B(x, low, z)) for x, z in ((h['xw'], h['za']), (L, h['za']), (L, h['zb']), (h['xw'], h['zb']))]
        loop = lambda vs: [bm.edges.get((a, b)) or bm.edges.new((a, b)) for a, b in zip(vs, vs[1:] + vs[:1])]
        bmesh.ops.triangle_fill(bm, use_beauty=True, use_dissolve=True, edges=loop(rim) + loop(room))
        for a, b, c, d in zip(rim, rim[1:] + rim[:1], up[1:] + up[:1], up):
            bm.faces.new((a, b, c, d))
        bm.normal_update()
        bevel(add('HallCeiling', bm, self.M['paint']), .002, 2)

    def nosing_line(self, pts, s):
        """Height of the line through the tread fronts at distance s."""
        for (a, ya), (b, yb) in zip(pts, pts[1:]):
            if s <= b:
                return ya + (yb - ya) * (s - a) / (b - a)
        return pts[-1][1]

    def string(self, name, path, line, out, over, deep, top=None, foot=None):
        """A board standing on edge along `path` [(x, z)], following the
        nosing line; `out` = +-1 picks the side its thickness lies on."""
        S = [0.]
        for p, q in zip(path, path[1:]):
            S.append(S[-1] + math.dist(p, q))
        n = max(2, math.ceil(S[-1] / .02))
        cut = sorted({*(round(S[-1] * i / n, 5) for i in range(n + 1)), *(round(s, 5) for s in S)})
        soft = lambda s: sum(self.nosing_line(line, s + k * .02) for k in range(-6, 7)) / 13
        rows = []
        bm = bmesh.new()
        uv = bm.loops.layers.uv.new('UV')
        for s in cut:
            i = max(k for k in range(len(S)) if S[k] <= s + 1e-5)
            i = min(i, len(path) - 2)
            f = (s - S[i]) / (S[i + 1] - S[i])
            p = Vector([path[i][k] + (path[i + 1][k] - path[i][k]) * f for k in (0, 1)])
            d = (Vector(path[i + 1]) - Vector(path[i])).normalized()
            nrm = Vector((-d.y, d.x)) * out
            if i and f < 1e-6:  # mitre
                e = (Vector(path[i]) - Vector(path[i - 1])).normalized()
                m = (nrm + Vector((-e.y, e.x)) * out)
                nrm = m / m.dot(nrm)
            y = soft(s)
            hi, lo = y + over, y - deep
            if top is not None:
                hi = min(hi, top)
            if foot is not None:
                lo = max(lo, foot)
            q = p + nrm * STRING
            rows.append(([bm.verts.new(B(a.x, h, a.y)) for a, h in ((p, lo), (p, hi), (q, hi), (q, lo))], s))
        for (a, sa), (b, sb) in zip(rows, rows[1:]):
            for i in range(4):
                j = (i + 1) % 4
                f = bm.faces.new((a[i], a[j], b[j], b[i]))
                for l, c in zip(f.loops, ((a[i].co.z, sa), (a[j].co.z, sa), (b[j].co.z, sb), (b[i].co.z, sb))):
                    l[uv].uv = c
        bm.faces.new(rows[0][0])
        bm.faces.new(rows[-1][0])
        bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
        bevel(add(name, bm, self.M['joinery']), .003, 3, 40)

    def cut_string(self, name, at, axis, steps, foot=None):
        """The open side: a board sawn to the steps, which rest on it.
        `steps` = [(front, back, tread height)] along `axis`, going up."""
        sg = 1 if steps[0][1] > steps[0][0] else -1
        r = self.st['rise']
        slope = r / abs(steps[0][1] - steps[0][0])
        first, last = steps[0], steps[-1]
        pts = []
        for f, b, y in steps:
            pts += [(f + sg * (NOSE + .002), y - TREAD - .0005), (b + sg * (NOSE + .002), y - TREAD - .0005)]
        pts[-1] = (last[1], pts[-1][1])
        under = lambda s, y0=first[2] - .30: y0 + abs(s - first[0]) * slope
        end = (last[1], under(last[1]))
        if foot is not None:
            a = first[0] + sg * (foot - (first[2] - .30)) / slope
            tail = [end, (a, foot), (pts[0][0], foot)]
        else:
            tail = [end, (first[0], under(first[0])), (first[0], pts[0][1])]
            pts[0] = tail[-1]
            tail.pop()
        pts += tail
        bm = bmesh.new()
        lo, hi = at
        P = (lambda s, y, o: B(s, y, o)) if axis == 'x' else (lambda s, y, o: B(o, y, s))
        a, b = ([bm.verts.new(P(s, y, o)) for s, y in pts] for o in (lo, hi))
        for vs in (a, b):
            es = [bm.edges.new((p, q)) for p, q in zip(vs, vs[1:] + vs[:1])]
            bmesh.ops.triangle_fill(bm, use_beauty=True, use_dissolve=True, edges=es)
        n = len(pts)
        for i in range(n):
            j = (i + 1) % n
            bm.faces.new((a[i], a[j], b[j], b[i]))
        bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
        bevel(add(name, bm, self.M['joinery']), .002, 2)

    def stairs(self):
        st, M, r = self.st, self.M, self.st['rise']
        tr, F, post = st['treads'], st['drop'], st['post']
        outer_z, outer_x = self.z0, self.x1
        n = len(tr)
        for i, t in enumerate(tr):
            poly = [Vector(q) for q in t['poly']]
            c = sum(poly, Vector((0, 0))) / len(poly)
            a, b = (Vector(q) for q in t['front'])
            d = (b - a).normalized()
            into = Vector((-d.y, d.x))
            if into.dot(c - a) < 0:
                into = -into
            # The back of the tread runs in under the next riser
            nxt = [Vector(q) for q in tr[i + 1]['front']] if i + 1 < n else None
            if nxt:
                e = (nxt[1] - nxt[0]).normalized()
                on = Vector((-e.y, e.x))
                if on.dot(c - nxt[0]) > 0:
                    on = -on
                hit = lambda q: abs((q - nxt[0]).dot(on)) < 1e-4
                # A winder's front and back meet at the post: keep the front where it is
                tip = lambda q: min((q - a).length, (q - b).length) < 1e-6
                poly = [p for q in poly for p in ((q + on * (NOSE + .018), q) if hit(q) and tip(q) else (q + on * (NOSE + .018),) if hit(q) else (q,))]
            # Housed in the outer string; nothing reaches through its face
            poly = [Vector((min(q.x, outer_x - .010), max(q.y, outer_z + .010))) for q in poly]
            self.slab(f'Tread{i + 1:02}', [tuple(q) for q in poly], t['y'] - TREAD, t['y'], tuple(d), M['floor'], .006, True, 3)
            # Riser, set back under the nosing
            f0, f1 = a + into * NOSE, b + into * NOSE
            q0 = [f0, f1, f1 + into * .016, f0 + into * .016]
            q0 = [Vector((min(q.x, outer_x - .012), max(q.y, outer_z + .012))) for q in q0]
            low = -F if i == 0 else tr[i - 1]['y'] - .010
            self.slab(f'Riser{i + 1:02}', [tuple(q) for q in q0], low, t['y'] - TREAD + .001, tuple(d), M['joinery'], .001)
        # The last riser is the opening's own lining, under the oak edge
        # Outer string: along the first flight, round the corner and up
        path = [(tr[0]['front'][0][0] - .012, outer_z + .0005), (outer_x - .0005, outer_z + .0005), (outer_x - .0005, self.z1)]
        corner = path[1][0] - path[0][0]
        line = []
        for t in tr:
            p = max(t['front'], key=lambda q: math.dist(q, post))
            s = p[0] - path[0][0] if abs(p[1] - outer_z) < 1e-3 else corner + p[1] - outer_z
            line.append((s, t['y']))
        line = [(line[0][0] - 1, line[0][1] - 1 * r / st['going'])] + line + [(corner + self.z1 - outer_z, 0.)]
        line.append((line[-1][0] + 1, r / st['going']))
        self.string('StringOuter', path, line, 1, .045, .27, -.0015, -F)
        # Inner strings, sawn to the steps, on each side of the post
        a = [t for t in tr if abs(t['front'][0][0] - t['front'][1][0]) < 1e-6 and t['front'][0][0] < post[0] - 1e-3]
        z = post[1]
        steps = [(t['front'][0][0], t['front'][0][0] + st['going'], t['y']) for t in a]
        self.cut_string('StringInner1', (z - .014 - STRING, z - .014), 'x', steps, -F)
        up = [t for t in tr if abs(t['front'][0][1] - t['front'][1][1]) < 1e-6 and t['front'][0][1] >= z - 1e-3]
        steps = [(t['front'][0][1], t['front'][0][1] + st['going'], t['y']) for t in up]
        self.cut_string('StringInner2', (post[0] + .014, post[0] + .014 + STRING), 'z', steps)
        o = self.sh.disc_mesh(.045, F - .001, M['joinery'])
        o.transform(Matrix.Translation((0, 0, -(F + .001) / 2)))
        p = bpy.data.objects.new('StairPost', o)
        bpy.context.scene.collection.objects.link(p)
        p.location = B(post[0], 0, post[1])
        bevel(p, .003, 2, 50)

    def newel(self, x, y0, y1, z, w=.07):
        """Square post with an eased, slightly domed cap."""
        J = self.M['joinery']
        abox('Newel', (x - w / 2, x + w / 2), (y0, y1 - .016), (z - w / 2, z + w / 2), J, .003)
        k = .0045
        abox('NewelCap', (x - w / 2 - k, x + w / 2 + k), (y1 - .016, y1), (z - w / 2 - k, z + w / 2 + k), J, .006, 3)

    def rails(self):
        rails = self.st['rails']
        bars = [q for q in rails if q['kind'] == 'bar']
        level = [q for q in bars if abs(q['from'][1] - q['to'][1]) < 1e-6]
        slope = [q for q in bars if q not in level]
        for q in level:
            # Between the newels, not through them: rail and post are equally wide
            self.bar('Handrail', q['from'], q['to'], q['w'] - .004, q['h'], self.M['floor'], ease=-.034)
        post = self.st['post']
        for q in slope:
            a, b = Vector(q['from']), Vector(q['to'])
            d = (b - a).normalized()
            # run into the round post where the plan's ends stop just short of it
            if math.hypot(b.x - post[0], b.z - post[1]) < .12:
                b = b + d * .02
            if math.hypot(a.x - post[0], a.z - post[1]) < .12:
                a = a - d * .02
            # Where a level railing runs alongside, the free end turns in to it: nothing to catch a sleeve on
            for l in level:
                x, y, _ = l['from']
                if abs(l['to'][0] - x) < 1e-6 and .02 < abs(b.x - x) < .15 and min(l['from'][2], l['to'][2]) < b.z < max(l['from'][2], l['to'][2]):
                    b -= d * (b.y - y) / d.y  # no higher than the railing
                    self.bar('Handrail', (x, y, b.z), (b.x + math.copysign(q['w'] / 2 + .001, b.x - x), y, b.z), q['w'] + .002, l['h'] - .001, self.M['floor'])
            self.bar('Banister', a, b, q['w'], q['h'], self.M['floor'])
        J = self.M['joinery']
        ends = [q[k] for q in slope for k in ('from', 'to')]
        for q in rails:
            if q['kind'] == 'bar':
                continue
            x, y, z = q['at']
            lo, hi = y - q['h'] / 2, y + q['h'] / 2
            if q['w'] > .05:
                self.newel(x, 0, hi, z)
                continue
            free = [e for e in ends if math.hypot(e[0] - x, e[2] - z) < 1e-3 and math.hypot(e[0] - post[0], e[2] - post[1]) > .2]
            if free:  # a banister's free end needs something to hold it
                self.newel(x, lo, free[0][1] + .06, z)
                continue
            abox('Baluster', (x - .0125, x + .0125), (lo, hi + .004), (z - .0125, z + .0125), J, .002)

    # --- The hallway, plain: what the stairs stand in until it is built
    def hall(self):
        M = self.M
        for q in self.P['below']['parts']:
            k = q['kind']
            if k in ('box', 'rbox'):
                if q['mat'] == 'sill':
                    continue
                o = box('Hall' + k, (-q['w'] / 2, -q['d'] / 2, -q['h'] / 2), (q['w'] / 2, q['d'] / 2, q['h'] / 2), M['joinery'], .003)
                o.matrix_world = Matrix.Translation(B(q['x'], q['y'], q['z'])) @ Matrix.Rotation(q.get('rotY', 0), 4, 'Z')
            elif k == 'lampDisc':
                o = bpy.data.objects.new('HallLamp', self.sh.disc_mesh(.2, .06, M['halllamp']))
                bpy.context.scene.collection.objects.link(o)
                o.location = B(q['x'], q['y'] + .01, q['z'])
                bevel(o, .012, 3, 50)
            elif k == 'plane' and q['mat'] != 'glass':
                bm = bmesh.new()
                m = Matrix.Translation(B(q['x'], q['y'], q['z'])) @ Matrix.Rotation(q['rotY'], 4, 'Z')
                w, h = q['w'] / 2, q['h'] / 2
                flat = abs(q['rotX']) > .1
                bm.faces.new([bm.verts.new(c) for c in (((-w, -h, 0), (w, -h, 0), (w, h, 0), (-w, h, 0)) if flat else ((-w, 0, -h), (w, 0, -h), (w, 0, h), (-w, 0, h)))])
                uv_box(bm)
                o = add('Hall' + q['mat'].title(), bm, M['chest'] if flat else M['paint'], m)
            elif k == 'eastWall':
                bm = bmesh.new()
                w = q['window']
                L, y0 = q['x'], q['y']
                out = [bm.verts.new(B(L, y0 + y, z)) for z, y in ((q['za'], 0), (q['zb'], 0), (q['zb'], q['ceil']), (q['za'], q['ceil']))]
                z0, z1, s0, s1 = w['wc'] - w['wW'] / 2, w['wc'] + w['wW'] / 2, w['sill'], w['sill'] + w['wH']
                hole = [bm.verts.new(B(L, y0 + y, z)) for z, y in ((z0, s0), (z1, s0), (z1, s1), (z0, s1))]
                deep = [bm.verts.new(B(L + .16, y0 + y, z)) for z, y in ((z0, s0), (z1, s0), (z1, s1), (z0, s1))]
                es = [bm.edges.new((a, b)) for vs in (out, hole) for a, b in zip(vs, vs[1:] + vs[:1])]
                bmesh.ops.triangle_fill(bm, use_beauty=True, use_dissolve=True, edges=es)
                for i in range(4):
                    j = (i + 1) % 4
                    bm.faces.new((hole[i], hole[j], deep[j], deep[i]))
                bevel(add('HallEast', bm, M['paint']), .002, 2)
                self.window = (z0, z1, y0 + s0, y0 + s1)
        # The old stairwell's far walls, down to the floor below
        h, sw, low = self.P['below']['hall'], self.P['below']['sw'], self.P['below']['y0']
        L, under = self.P['geo']['L'], min(q['y'] for q in self.P['below']['parts'] if q['kind'] == 'plane' and q['mat'] == 'floor')
        west = min(q['x'] - q['w'] / 2 for q in self.P['below']['parts'] if q['kind'] == 'plane' and q['mat'] == 'floor' and q['y'] == under)
        for pts in (((west, h['za']), (L, h['za'])), ((L, h['za']), (L, sw['z1']))):
            bm = bmesh.new()
            bm.faces.new([bm.verts.new(B(x, y, z)) for y, (x, z) in ((under, pts[0]), (under, pts[1]), (low, pts[1]), (low, pts[0]))])
            uv_box(bm)
            add('HallWell', bm, M['paint'])
        self.outer()

    def outer(self):
        """Closed outside walls round the lower floors, open at the window."""
        z0, z1, y0, y1 = self.window
        L, h, base, top = self.P['geo']['L'], self.P['below']['hall'], -5.5, -.30
        x = L + .17
        D = self.M['dark']
        N, S, W = h['za'] - .25, 2.6, h['xw'] - 3
        for a, b, c, d in sawn_yz((base, top, N, S), (y0, y1, z0, z1)):
            abox('OuterE', (x, x + .05), (a, b), (c, d), D, 0)
        abox('OuterN', (W, x + .05), (base, top), (N - .05, N), D, 0)
        abox('OuterS', (W, x + .05), (base, top), (S, S + .05), D, 0)
        abox('OuterW', (W - .05, W), (base, top), (N, S), D, 0)
        abox('OuterFloor', (W, x + .05), (base - .05, base), (N, S), D, 0)
        # The floor between, seen by nobody, closed for light
        abox('Between', (W, h['xw']), (top - .02, top), (N, S), D, 0)
        abox('Between', (h['xw'], x), (top - .02, top), (h['zb'] + .002, S), D, 0)

    def build(self, sh):
        self.sh = sh
        for s in self.P['storage']:
            self.storage(s)
        for c in self.P['closets']:
            self.closet(c)
        self.skirting()
        self.edging()
        self.hall_ceiling()
        self.stairs()
        self.rails()
        self.hall()


def sawn_yz(rect, hole):
    from shell import sawn
    return sawn(rect, [hole])
