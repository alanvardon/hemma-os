"""What the landing and the hallway have in common: stairs, railings and other
joinery, in the app's coordinates."""
import math
import random
from contextlib import contextmanager

import bmesh
import bpy
from mathutils import Vector

from kit import B, abox, add, bevel

NOSE = .020     # a tread's front edge ahead of its riser
TREAD = .045
STRING = .035


@contextmanager
def zone(name):
    """Whatever is built inside belongs to this room of the browser's."""
    old = set(bpy.context.scene.objects)
    yield
    for o in set(bpy.context.scene.objects) - old:
        o['zone'] = name


class Joiner:
    def __init__(self, plan, M, seed):
        self.P, self.M = plan, M
        self.rnd = random.Random(seed)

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


    def nosing_line(self, pts, s):
        """Height of the line through the tread fronts at distance s."""
        for (a, ya), (b, yb) in zip(pts, pts[1:]):
            if s <= b:
                return ya + (yb - ya) * (s - a) / (b - a)
        return pts[-1][1]

    def eased(self, line, s):
        """The same without its corners."""
        return sum(self.nosing_line(line, s + k * .02) for k in range(-6, 7)) / 13

    def string(self, name, path, line, out, over, deep, top=None, foot=None):
        """A board standing on edge along `path` [(x, z)], following the
        nosing line; `out` = +-1 picks the side its thickness lies on."""
        S = [0.]
        for p, q in zip(path, path[1:]):
            S.append(S[-1] + math.dist(p, q))
        n = max(2, math.ceil(S[-1] / .02))
        cut = sorted({*(round(S[-1] * i / n, 5) for i in range(n + 1)), *(round(s, 5) for s in S)})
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
            y = self.eased(line, s)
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


    def newel(self, x, y0, y1, z, w=.07):
        """Square post with an eased, slightly domed cap."""
        J = self.M['joinery']
        abox('Newel', (x - w / 2, x + w / 2), (y0, y1 - .016), (z - w / 2, z + w / 2), J, .003)
        k = .0045
        abox('NewelCap', (x - w / 2 - k, x + w / 2 + k), (y1 - .016, y1), (z - w / 2 - k, z + w / 2 + k), J, .006, 3)

    def staves(self, o, at, along, up=(0, 1, 0), wide=.052):
        """Glue-laminated oak: strips as long as the plank, each of several
        staves with their own tone. Strips run `along`, side by side from the
        app point `at`, towards `along` x `up`."""
        d, u = B(*along).normalized(), B(*up).normalized()
        n, at = d.cross(u), B(*at)
        bm = bmesh.new()
        bm.from_mesh(o.data)
        uv, tone = bm.loops.layers.uv.active, bm.faces.layers.float.new('board')
        side = lambda f: (f.calc_center_median() - at).dot(n)  # noqa: E731
        end = lambda f: (f.calc_center_median() - at).dot(d)  # noqa: E731
        span = [(v.co - at).dot(n) for v in bm.verts]
        first, last = math.floor(min(span) / wide + 1e-3), math.ceil(max(span) / wide - 1e-3)
        for k in range(first + 1, last):
            bmesh.ops.bisect_plane(bm, geom=[*bm.verts, *bm.edges, *bm.faces], plane_co=at + n * wide * k, plane_no=n, dist=1e-5)
        for k in range(first, last):
            strip = [f for f in bm.faces if k * wide <= side(f) < (k + 1) * wide or k == first and side(f) < k * wide or k == last - 1 and side(f) >= last * wide]
            run = [(v.co - at).dot(d) for f in strip for v in f.verts]
            if not run:
                continue
            s, cuts = min(run) - self.rnd.uniform(.05, .4), []
            while s < max(run):
                s += self.rnd.uniform(.28, .75)
                if min(run) + .04 < s < max(run) - .04:
                    cuts.append(s)
                    geom = {f for f in strip if f.is_valid}
                    new = bmesh.ops.bisect_plane(bm, geom=[*geom, *{e for f in geom for e in f.edges}, *{v for f in geom for v in f.verts}], plane_co=at + d * s, plane_no=d, dist=1e-5)
                    strip = list(geom | {g for g in new['geom'] if isinstance(g, bmesh.types.BMFace)})
            looks = [(self.rnd.random(), self.rnd.uniform(0, 9), self.rnd.uniform(0, 9)) for _ in range(len(cuts) + 1)]
            for f in strip:
                t, a, b = looks[sum(end(f) > c for c in cuts)]
                f[tone] = t
                for l in f.loops:
                    l[uv].uv = l[uv].uv[0] + a, l[uv].uv[1] + b
        bm.to_mesh(o.data)
        bm.free()
        for p in o.data.polygons:
            p.use_smooth = True
        return o

    def step(self, name, tread, nxt, low, housed, riser, staves=False):
        """One step: the tread, its back run in under the next riser, and the
        riser below it, set back under the nosing. `housed(point, more)` keeps
        their ends inside the strings; `low` is where the riser starts."""
        poly = [Vector(q) for q in tread['poly']]
        c = sum(poly, Vector((0, 0))) / len(poly)
        a, b = (Vector(q) for q in tread['front'])
        d = (b - a).normalized()
        into = Vector((-d.y, d.x))
        if into.dot(c - a) < 0:
            into = -into
        if nxt:
            nxt = [Vector(q) for q in nxt]
            e = (nxt[1] - nxt[0]).normalized()
            on = Vector((-e.y, e.x))
            if on.dot(c - nxt[0]) > 0:
                on = -on
            hit = lambda q: abs((q - nxt[0]).dot(on)) < 1e-4  # noqa: E731
            # A winder's front and back meet at the post: keep the front where it is
            tip = lambda q: min((q - a).length, (q - b).length) < 1e-6  # noqa: E731
            ring = []
            for i, q in enumerate(poly):
                run_in = [q + on * (NOSE + .018)] if hit(q) else []
                # Its own corner stays next to the front edge, or the outline would cross itself
                after_front = tip(q) and min((poly[i - 1] - a).length, (poly[i - 1] - b).length) < 1e-6
                ring += [q, *run_in] if not run_in or after_front else [*run_in, q] if tip(q) else run_in
            poly = ring
        y = tread['y']
        board = self.slab('Tread' + name, [tuple(housed(q, 0)) for q in poly], y - TREAD, y, tuple(d), self.M['parquet' if staves else 'floor'], .006, not staves, 3)
        f0, f1 = a + into * NOSE, b + into * NOSE
        back = self.slab('Riser' + name, [tuple(housed(q, .002)) for q in (f0, f1, f1 + into * .016, f0 + into * .016)], low, y - TREAD + .001, tuple(d), riser, .001)
        if staves:
            run = (d.x, 0, d.y) if d.cross(into) > 0 else (-d.x, 0, -d.y)  # strips count from the front edge inwards
            self.staves(board, (a.x, y, a.y), run)
            self.staves(back, (f0.x, low, f0.y), run, (-into.x, 0, -into.y))

    def outer_line(self, treads, x, z, end, pivot, rise, going, top):
        """Along the first flight, round the corner and up to `end`, where the
        stairs arrive at height `top`: the way, and the height of the tread
        fronts by the distance along it."""
        path = [(treads[0]['front'][0][0] - .012, z + .0005), (x - .0005, z + .0005), (x - .0005, end)]
        corner = path[1][0] - path[0][0]
        line = []
        for t in treads:
            p = max(t['front'], key=lambda q: math.dist(q, pivot))
            line.append((p[0] - path[0][0] if abs(p[1] - z) < 1e-3 else corner + p[1] - z, t['y']))
        line = [(line[0][0] - 1, line[0][1] - 1 * rise / going)] + line + [(corner + end - z, top)]
        line.append((line[-1][0] + 1, top + rise / going))
        return path, line

    def outer_string(self, name, treads, x, z, end, pivot, rise, going, foot, top, over, deep):
        """Against the walls, or open to what is below them."""
        path, line = self.outer_line(treads, x, z, end, pivot, rise, going, top)
        self.string(name, path, line, 1, over, deep, top - .0015, foot)
