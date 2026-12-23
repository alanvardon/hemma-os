"""The hallway below: its walls with doors and window, the parquet, the slatted
screen and banisters round the old stairs, and those stairs down to the ground
floor. Every position comes from the resolved plan. What the plan only names (a
door, a lamp) is built as such things are made."""
import math

import bmesh
import bpy
from mathutils import Matrix, Vector

from joiner import Joiner, zone
from kit import SOUTH, B, abox, add, basis, bevel, box, ground_window, hall_portal, ring, sweep, tube
from shell import sawn

FRAME = .010   # of a door's frame shows between leaf and casing
CASE = .060    # width of the casing
CASING = [(0, 0), (CASE, 0), (CASE, .0125), (CASE - .004, .0155), (.031, .0155), (.027, .0125), (.005, .0105), (0, .0085)]
STRIP, PLANK = .069, 2.2  # three-strip parquet
DEEP = .16     # of the window's reveal


class Hallway(Joiner):
    def __init__(self, plan, M):
        super().__init__(plan, M, 9)
        b = self.b = plan['below']
        self.y, self.top = b['y0'], -b['slab']
        h = b['hall']
        self.xw, self.za, self.zb, self.L = h['xw'], h['za'], h['zb'], plan['geo']['L']
        self.old = plan['oldStairs']
        self.foot = self.old['foot']
        planes = [q for q in b['parts'] if q['kind'] == 'plane' and q['mat'] == 'floor']
        rect = lambda q: (q['x'] - q['w'] / 2, q['x'] + q['w'] / 2, q['z'] - q['h'] / 2, q['z'] + q['h'] / 2)  # noqa: E731
        self.floors = [rect(q) for q in planes if abs(q['y'] - self.y) < 1e-6]
        self.ground = next(rect(q) for q in planes if abs(q['y'] - self.y) > 1e-6)
        self.wz = next(q['z'] for q in b['parts'] if q['kind'] == 'plane' and q['mat'] == 'wall' and q['y'] < self.y and abs(q['rotY']) < .1)
        # The old stairs arrive in a notch in the hallway's floor: its west side and its edge
        self.edge, self.nose = min(q[0] for q in self.old['nosing']), self.old['nosing'][0][1]
        self.low = self.y - .25  # ceiling over the foot of the stairs
        self.doors = [self.door_at(q) for q in b['parts'] if q['kind'] == 'door']
        # The plan ends near the foot of the stairs, and nothing shuts them off: the floor runs on into a bare room
        self.fit = plan.get('fittings', {})
        self.far, self.south, self.end = self.ground[0] - self.fit.get('beyond', 1.), -self.za, self.wz + .10  # `end`: the back of the wall beside the stairs

    # --- Doors
    def door_at(self, q):
        """A door with its own axes: x to the right as seen from the hallway, y up, z into the hallway."""
        c, s = math.cos(q['rotY']), math.sin(q['rotY'])
        d = q['door']
        m = basis((q['x'], q['y'], q['z']), (c, 0, -s), (0, 1, 0), (s, 0, c))
        # Room for the casing on either side before the next wall
        a, b = sorted((self.za, self.zb)) if d['wall'] == 'W' else (self.xw, self.L)
        at, way = (q['z'], -s) if d['wall'] == 'W' else (q['x'], c)
        right, left = (b - at, at - a) if way > 0 else (at - a, b - at)
        half = d['w'] / 2 + (FRAME if d['kind'] == 'door' else .0025)
        case = {1: right - half, -1: left - half}
        return dict(d, h=q['dh'], m=m, half=half, case={k: CASE if v > CASE else 0 for k, v in case.items()}, room=case, at=at, way=1 if way > 0 else -1)

    def span(self, d):
        """What a door with its casing takes of its wall."""
        r, l = (d['half'] + d['case'][k] for k in (1, -1))
        return (d['at'] - l, d['at'] + r) if d['way'] > 0 else (d['at'] - r, d['at'] + l)

    def plate(self, name, w, h, t, r, mat, m):
        """A flat fitting with round corners, standing out of the plane z = 0."""
        bm = bmesh.new()
        pts = [(sx * (w / 2 - r) + r * math.cos(a), sy * (h / 2 - r) + r * math.sin(a))
               for k, (sx, sy) in enumerate(((1, 1), (-1, 1), (-1, -1), (1, -1))) for a in (math.pi / 2 * (k + i / 6) for i in range(7))]
        lo, hi = ([bm.verts.new((x, y, z)) for x, y in pts] for z in (0, t))
        bm.faces.new(hi)
        for i in range(len(pts)):
            j = (i + 1) % len(pts)
            bm.faces.new((lo[i], lo[j], hi[j], hi[i]))
        bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
        return bevel(add(name, bm, mat, m), min(.0012, t * .4), 2, 40)

    def handle(self, m, side, round_):
        """Lever and keyhole; `side` = +-1 points from the lever's neck to the leaf's edge."""
        brass, T = self.M['brass'], Matrix.Translation
        if round_:
            for name, y, r in (('HallRose', 1.045, .026), ('HallKey', .965, .025)):
                self.sh.disc(name, (0, y, 0), r, .008, brass).matrix_world = m
        else:
            self.plate('HallPlate', .042, .235, .0035, .011, brass, m @ T((0, 1.005, 0)))
        neck, key = 1.045, .965
        self.sh.disc('HallKeyhole', (0, key, .008 if round_ else .0035), .0042, .0006, self.M['black']).matrix_world = m
        box('HallKeyhole', (-.0017, key - .013, 0), (.0017, key, .0086 if round_ else .0041), self.M['black'], 0, m)
        self.sh.disc('HallNeck', (0, neck, 0), .0088, .046, brass).matrix_world = m
        bm = bmesh.new()  # the lever: an oval bar that thins and dips a little towards its end
        rows = []
        for i in range(13):
            f = i / 12
            x, y = -side * (f * .122 - .009), -.007 * f ** 2.2
            w, t = .0088 - .0018 * f, .0062 - .0012 * f
            if i in (0, 12):
                w, t = w * .72, t * .72
            rows.append([bm.verts.new((x, neck + y + w * math.sin(a), .046 + t * math.cos(a))) for a in (math.tau * k / 16 for k in range(16))])
        for a, b in zip(rows, rows[1:]):
            for k in range(16):
                bm.faces.new((a[k], a[(k + 1) % 16], b[(k + 1) % 16], b[k]))
        bm.faces.new(rows[0])
        bm.faces.new(rows[-1])
        bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
        add('HallLever', bm, brass, m, True)

    def door(self, d):
        J, brass, m, T = self.M['joinery'], self.M['brass'], d['m'], Matrix.Translation
        half, h, w = d['half'], d['h'], d['w']
        world = lambda x, y: tuple((lambda v: (v.x, v.z, -v.y))(m @ Vector((x, y, 0))))  # noqa: E731
        if d['kind'] == 'panel':  # a cupboard: a flush board over the skirting, held by turn buttons
            box('HallLeaf', (-w / 2 + .0015, .078, -.019), (w / 2 - .0015, h, .002), J, .0018, m, 3)
            for x in (-1, 1):
                for y in (.36, 1.18, 1.93):
                    self.sh.disc('HallButton', (x * (w / 2 - .028), y, .002), .0075, .0035, brass).matrix_world = m
            box('HallBack', (-w / 2 - .02, .05, -.06), (w / 2 + .02, h + .03, -.025), self.M['dark'], 0, m)
            return
        out = d['swing'] == 'hall'
        inset = 0 if out else .012  # a door into the room closes against a stop on this side
        top = h - inset
        # Frame: seen beside the leaf, and behind it as the rebate it closes against
        for x in (-1, 1):
            o = d['room'][x] if d['room'][x] < .02 else .02  # up to the wall beside it
            a, b = sorted((x * (w / 2 + .0015), x * (half + o)))
            box('HallFrame', (a, 0, -.10), (b, h + .0015, .0012), J, .0015, m)
            a, b = sorted((x * (w / 2 - .012), x * (w / 2 + .003)))
            box('HallStop', (a, 0, -.10 if out else -.055), (b, h, -.046 if out else -.040), J, .0015, m)
        box('HallFrame', (-half - .002, h + .0015, -.10), (half + .002, h + FRAME + .02, .0012), J, .0015, m)
        box('HallStop', (-w / 2, h - .012, -.10 if out else -.055), (w / 2, h + .003, -.046 if out else -.040), J, .0015, m)
        box('HallSaddle', (-w / 2 - .001, -.012, -.10), (w / 2 + .001, .0042, .0004), self.M['parquet'], .0012, m)  # the threshold
        box('HallBack', (-half - .02, -.004, -.14), (half + .02, h + .03, -.101), self.M['dark'], 0, m)
        # Leaf: four panels, or three above one another where it is narrow
        wide, high = w - 2 * inset - .003, top - .009
        s = .105 if w > .7 else .100
        rows = [(.205, .80), (.93, high - .125)] if w > .7 else [(.20, .86), (.945, 1.20), (1.285, high - .125)]
        cols = [(s, wide / 2 - .045), (wide / 2 + .045, wide - s)] if w > .7 else [(s, wide - s)]
        polys = [[(x0, y0), (x1, y0), (x1, y1), (x0, y1)] for y0, y1 in rows for x0, x1 in cols]
        face = 0 if out else -.055
        o = self.sh.moulded('HallLeaf', [(0, 0), (wide, 0), (wide, high), (0, high)], polys, .040, J)
        o.matrix_world = m @ T((-wide / 2, .006, face - .020))
        side = -1 if d['flip'] else 1
        self.handle(m @ T((side * (wide / 2 - .050), 0, face)), side, w <= .7)
        if out:
            for y in (.23, h - .22):
                p = bpy.data.objects.new('HallHinge', self.sh.disc_mesh(.0062, .088, brass))
                bpy.context.scene.collection.objects.link(p)
                p.matrix_world = m @ T((-side * (w / 2 + .0008), y, .0045)) @ Matrix.Rotation(math.pi / 2, 4, 'X')
        # Casing, up to a wall that stands closer than it is wide
        up = tuple((lambda v: (v.x, v.z, -v.y))(m.to_3x3() @ Vector((0, 0, 1))))
        legs = lambda x: [(x * half, 0), (x * half, h + FRAME)] if d['case'][x] else [(x * (half + d['room'][x] + .002), h + FRAME)]  # noqa: E731
        sweep('HallCasing', CASING, [world(*p) for p in legs(1) + legs(-1)[::-1]], up, J)

    # --- Walls
    def shell(self):
        """All walls in one skin, open at the doors, window and stairwell."""
        y, top, foot, L = self.y, self.top + .003, self.foot - .02, self.L
        za, zb, wz, x0 = self.za, self.zb, self.wz, self.ground[0]
        bm = bmesh.new()
        cache = {}

        def V(p):
            k = tuple(round(c, 4) for c in p)
            if k not in cache:
                cache[k] = bm.verts.new(B(*p))
            return cache[k]

        def wall(at, outline, holes=(), inward=None):
            es = []
            for loop in (outline, *holes):
                vs = [V(at(*p)) for p in loop]
                es += [bm.edges.get((a, b)) or bm.edges.new((a, b)) for a, b in zip(vs, vs[1:] + vs[:1])]
            made = bmesh.ops.triangle_fill(bm, use_beauty=True, use_dissolve=True, edges=es)
            for f in made['geom']:
                if isinstance(f, bmesh.types.BMFace):
                    f.normal_update()
                    if f.normal.dot(B(*inward)) < 0:
                        f.normal_flip()

        def door(d, base):
            a, b = d['at'] - d['way'] * d['half'], d['at'] + d['way'] * d['half']
            lo, hi = min(a, b), max(a, b)
            pad = .012 if d['kind'] == 'door' else 0  # behind the casing
            lo, hi = max(lo - pad, za + .004), hi + pad
            if d['wall'] == 'W':
                hi = min(hi, zb - .004)
            e, head = (base, base + d['h'] + FRAME + pad) if d['kind'] == 'door' else (base + .0755, base + d['h'] + .0025)
            return [(lo, e), (hi, e), (hi, head), (lo, head)]

        def cut(outline, holes):
            """A door reaches the floor: let its opening run into the wall's outline."""
            pts, rest = list(outline), []
            for h in sorted(holes, key=lambda h: h[0][0]):
                base = outline[0][1]
                if h[0][1] > base:
                    rest.append(h)
                    continue
                i = next(k for k, (a, b) in enumerate(zip(pts, pts[1:] + pts[:1])) if abs(a[1] - base) < 1e-6 and abs(b[1] - base) < 1e-6 and min(a[0], b[0]) <= h[0][0] and max(a[0], b[0]) >= h[1][0])
                go = [h[0], h[3], h[2], h[1]] if pts[i][0] < pts[(i + 1) % len(pts)][0] else [h[1], h[2], h[3], h[0]]
                pts[i + 1:i + 1] = go
            return pts, rest

        on = lambda k: [door(d, y) for d in self.doors if d['wall'] == k]  # noqa: E731
        outline, holes = cut([(self.xw, y), (L, y), (L, top), (self.xw, top)], on('S'))
        wall(lambda a, h: (a, h, zb), outline, holes, (0, 0, -1))
        outline, holes = cut([(za, y), (zb, y), (zb, top), (za, top)], on('W'))
        wall(lambda a, h: (self.xw, h, a), outline, holes, (1, 0, 0))
        outline, holes = [(self.xw, y), (x0, y), (x0, self.low), (self.far, self.low), (self.far, foot), (L, foot), (L, top), (self.xw, top)], []
        for d in on('N'):  # these stand over the foot of the stairs, where the outline has no edge to run into
            holes.append(d)
        wall(lambda a, h: (a, h, za), outline, [[(p[0], max(p[1], y + .0005)) for p in h] for h in holes], (0, 0, 1))
        w = self.b['window']
        s0, s1 = y + w['sill'], y + w['sill'] + w['h']
        w0, w1 = w['z0'], w['z0'] + w['w']
        self.window = (w0, w1, s0, s1)
        loop = [(w0, s0), (w1, s0), (w1, s1), (w0, s1)]
        under = self.old['treads'][-1]['y'] - self.old['rise'] - .1
        wall(lambda a, h: (L, h, a), [(za, foot), (wz, foot), (wz, under), (self.nose + .03, under), (self.nose + .03, y), (zb, y), (zb, top), (za, top)], [loop], (-1, 0, 0))
        for (a, h), (c, k) in zip(loop, loop[1:] + loop[:1]):
            f = bm.faces.new([V((L, h, a)), V((L, k, c)), V((L + DEEP, k, c)), V((L + DEEP, h, a))])
            f.normal_update()
            if f.normal.dot(B(0, (s0 + s1) / 2 - (h + k) / 2, (w0 + w1) / 2 - (a + c) / 2)) < 0:
                f.normal_flip()
        # Beside and before the old stairs
        wall(lambda a, h: (a, h, wz), [(x0, foot), (L, foot), (L, under), (self.edge, under), (self.edge, y), (x0, y), (x0, self.low)], [], (0, 0, -1))
        wall(lambda a, h: (x0, h, a), [(wz, foot), (self.end, foot), (self.end, self.low), (wz, self.low)], [], (-1, 0, 0))  # where that wall ends
        wall(lambda a, h: (a, h, self.end), [(x0, foot), (x0 + .4, foot), (x0 + .4, self.low), (x0, self.low)], [], (0, 0, 1))
        x = self.floors_edge_west()
        wall(lambda a, z: (a, self.low, z), [(x0, za), (x, za), (x, wz), (x0, wz)], [], (0, -1, 0))
        bevel(add('Hallway', bm, self.M['paint']), .002, 2)

    def beyond(self):
        """The room at the foot of the old stairs, in pieces so that those out of sight can go."""
        bm = bmesh.new()
        x0, x1, x2, z0, z1, z2, y0, y1 = self.far, self.ground[0], self.L, self.za, self.end, self.south, self.foot - .02, self.low
        w0, w1, h0, h1 = ground_window(self.P)

        def sheet(at, rect, inward, holes=()):
            for a, b, c, d in sawn(rect, holes):
                m, n = max(1, round((b - a) / .4)), max(1, round((d - c) / .4))
                g = [[bm.verts.new(B(*at(a + (b - a) * i / m, c + (d - c) * k / n))) for k in range(n + 1)] for i in range(m + 1)]
                for i in range(m):
                    for k in range(n):
                        f = bm.faces.new((g[i][k], g[i + 1][k], g[i + 1][k + 1], g[i][k + 1]))
                        f.normal_update()
                        if f.normal.dot(B(*inward)) < 0:
                            f.normal_flip()
        sheet(lambda z, y: (x0, y, z), (z0, z2, y0, y1), (1, 0, 0))
        sheet(lambda x, y: (x, y, z2), (x0, x2, y0, y1), (0, 0, -1), [(w0, w1, h0, h1)])
        sheet(lambda z, y: (x2, y, z), (z1, z2, y0, y1), (-1, 0, 0))
        sheet(lambda x, y: (x, y, z1), (x1 + .4, x2, y0, y1), (0, 0, 1))
        sheet(lambda x, z: (x, y1, z), (x0, x1, z0, z2), (0, -1, 0))
        sheet(lambda x, z: (x, y1, z), (x1, x2, z1, z2), (0, -1, 0))
        bmesh.ops.remove_doubles(bm, verts=bm.verts, dist=1e-4)
        add('Beyond', bm, self.M['paint'])
        # Lit in the evening, like the hallway above it, by a lamp out of sight
        o = bpy.data.objects.new('GroundLamp', self.sh.disc_mesh(.2, .06, self.M['halllamp']))
        bpy.context.scene.collection.objects.link(o)
        o.location = B((w0 + w1) / 2, y1 - .04, (z1 + z2) / 2)

    def floors_edge_west(self):
        """Where the floor stops at the west end of the stairwell."""
        return min(x1 for _, x1, z0, _ in self.floors if z0 < self.za + .1)

    def ceiling(self):
        """With the lining of the stair opening in one skin."""
        low, o = self.top, [tuple(q) for q in self.P['stairs'][0]['opening']]
        bm = bmesh.new()
        rim = [bm.verts.new(B(x, low, z)) for x, z in o]
        up = [bm.verts.new(B(x, -.020, z)) for x, z in o]
        e = .006  # into the walls
        room = [bm.verts.new(B(x, low, z)) for x, z in ((self.xw - e, self.za - e), (self.L + e, self.za - e), (self.L + e, self.zb + e), (self.xw - e, self.zb + e))]
        loop = lambda vs: [bm.edges.get((a, b)) or bm.edges.new((a, b)) for a, b in zip(vs, vs[1:] + vs[:1])]  # noqa: E731
        bmesh.ops.triangle_fill(bm, use_beauty=True, use_dissolve=True, edges=loop(rim) + loop(room))
        for a, b, c, d in zip(rim, rim[1:] + rim[:1], up[1:] + up[:1], up):
            bm.faces.new((a, b, c, d))
        bm.normal_update()
        bevel(add('HallCeiling', bm, self.M['paint']), .002, 2)

    # --- Floor
    def parquet(self, name, rects, y):
        """Three-strip oak across the hallway. Staves touch; between boards is a hairline."""
        bm = bmesh.new()
        uv, tone = bm.loops.layers.uv.new('UV'), bm.faces.layers.float.new('board')
        x0, x1 = min(r[0] for r in rects), max(r[1] for r in rects)
        z0, z1 = min(r[2] for r in rects), max(r[3] for r in rects)
        R, gap, seam = self.rnd, .0005, (-1, 0, 0, 1)  # so dark a board does not exist: a joint

        def quad(p, t, ou, ov, turn):
            f = bm.faces.new([bm.verts.new(B(*q)) for q in p])
            f[tone] = t
            for l in f.loops:
                l[uv].uv = (ou + turn * l.vert.co.x, ov - l.vert.co.y)

        def lay(s, look):
            for r in rects:
                p, q, u, v = max(s[0], r[0]), min(s[1], r[1]), max(s[2], r[2]), min(s[3], r[3])
                if q - p > 1e-4 and v - u > 1e-4:
                    quad([(p, y, v), (q, y, v), (q, y, u), (p, y, u)], *look)

        x = x0 - .06
        while x < x1:
            z = z0 - R.uniform(.1, PLANK - .1)
            while z < z1:
                for k in range(3):
                    a = z - R.uniform(0, .3)
                    while a < z + PLANK:
                        b = a + R.uniform(.26, .62)
                        s = (x + k * STRIP + (gap if k == 0 else 0), x + (k + 1) * STRIP - (gap if k == 2 else 0), max(a, z + gap), min(b, z + PLANK - gap))
                        look = R.random(), R.uniform(0, 9), R.uniform(0, 9), R.choice((-1, 1))
                        lay(s, look)
                        a = b
                lay((x + gap, x + 3 * STRIP - gap, z - gap, z + gap), seam)
                z += PLANK
            lay((x - gap, x + gap, z0, z1), seam)
            x += 3 * STRIP
        for f in bm.faces:
            f.normal_update()
            if f.normal.z < 0:
                f.normal_flip()
        add(name, bm, self.M['parquet'])

    def skirting(self):
        """Round the walls, clockwise seen from above, broken at doors and stairs."""
        J, f = self.M['joinery'], .0012
        gaps = {k: sorted(self.span(d) for d in self.doors if d['wall'] == k and d['kind'] == 'door') for k in 'NSW'}

        def runs(a, b, holes):
            """What the holes leave of the way from a to b."""
            lo, hi = min(a, b), max(a, b)
            out, at = [], lo
            for c, d in holes:
                if c - at > .012:
                    out.append((at, c))
                at = max(at, d)
            if hi - at > .012:
                out.append((at, hi))
            return out if a < b else [(q, p) for p, q in out[::-1]]
        legs = [[((self.L, self.nose + .02), (self.L, self.zb))], [((p, self.zb), (q, self.zb)) for p, q in runs(self.L, self.xw, gaps['S'])],
                [((self.xw, p), (self.xw, q)) for p, q in runs(self.zb, self.za, gaps['W'])], [((p, self.za), (q, self.za)) for p, q in runs(self.xw, self.floors_edge_west() - .035, gaps['N'])]]
        lines = []
        for p, q in [s for leg in legs for s in leg]:
            if lines and math.dist(lines[-1][-1], p) < 1e-4:
                lines[-1].append(q)
            else:
                lines.append([p, q])
        for pts in lines:
            sweep('HallSkirting', self.sh.SKIRT, [(x, self.y + f, z) for x, z in pts], (0, 1, 0), J)
        x0, x1 = self.ground[0], self.old['treads'][0]['front'][0][0] - .014
        for pts in ([(x1, self.wz), (x0, self.wz), (x0, self.end), (x0 + .4, self.end)], [(x0 + .4, self.south), (self.far, self.south), (self.far, self.za), (x1, self.za)]):
            sweep('HallSkirting', self.sh.SKIRT, [(x, self.foot + f, z) for x, z in pts], (0, 1, 0), J)

    # --- Window
    def casement(self):
        M, J = self.M, self.M['joinery']
        z0, z1, y0, y1 = self.window
        W, H = z1 - z0, y1 - y0
        m = basis((self.L + .12, (y0 + y1) / 2, (z0 + z1) / 2), (0, 0, -1), (0, 1, 0), (1, 0, 0))
        R = lambda part, off, band, n0, n1, mat, r=.0015: ring('HallWindow' + part, W - 2 * off, H - 2 * off, band, n0, n1, mat, r, m)  # noqa: E731
        R('Frame', -.004, .036, -.048, .038, J)
        R('FrameSeal', .030, .008, -.034, .030, M['seal'], 0)
        R('Sash', .024, .058, -.066, -.020, J, .003)
        R('Bead', .074, .012, -.052, -.024, J, .003)
        R('Outer', .034, .050, -.018, .030, J, .003)
        glass = .082
        R('Spacer', glass - .003, .006, -.040, .010, J, .001)
        for n in (-.030, .006):
            bm = bmesh.new()
            bm.faces.new([bm.verts.new((sx * (W / 2 - glass + .006), sy * (H / 2 - glass + .006), n)) for sx, sy in ((-1, -1), (1, -1), (1, 1), (-1, 1))])
            add('HallPane', bm, M['pane'], m)
        # Glazing bars on the outer pane: a cross
        box('HallWindowBar', (-.012, -H / 2 + glass, .0075), (.012, H / 2 - glass, .028), J, .003, m)
        box('HallWindowBar', (-W / 2 + glass, -.012, .0075), (W / 2 - glass, .012, .028), J, .003, m)
        # Black handle on the side away from the hinges, hanging down
        x = W / 2 - .053
        box('HallCatch', (x - .014, -.034, -.0715), (x + .014, .034, -.0655), M['black'], .0055, m, 3)
        self.sh.disc('HallCatchNeck', (x, .012, -.071), .0085, -.034, M['black']).matrix_world = m
        box('HallCatchLever', (x - .010, -.098, -.114), (x + .010, .022, -.101), M['black'], .006, m, 4)
        for y in (-H / 2 + .16, H / 2 - .16):
            p = bpy.data.objects.new('HallWindowHinge', self.sh.disc_mesh(.0065, .075, M['cap']))
            bpy.context.scene.collection.objects.link(p)
            p.matrix_world = m @ Matrix.Translation((-W / 2 + .022, y, -.066)) @ Matrix.Rotation(math.pi / 2, 4, 'X')
        q = next(q for q in self.b['parts'] if q['kind'] == 'box' and q['mat'] == 'sill')
        abox('HallSill', (q['x'] - q['w'] / 2, self.L + .075), (q['y'] - q['h'] / 2, q['y'] + q['h'] / 2 + .0005), (q['z'] - q['d'] / 2, q['z'] + q['d'] / 2), J, .004, 3)

    # --- On the ceiling and the walls
    def fittings(self):
        M, parts = self.M, {q['kind']: q for q in self.b['parts']}
        q = parts['lampDisc']
        o = bpy.data.objects.new('HallLamp', self.sh.disc_mesh(.2, .06, M['halllamp']))
        bpy.context.scene.collection.objects.link(o)
        o.location = B(q['x'], q['y'] + .004, q['z'])
        bevel(o, .016, 5, 50)
        o = bpy.data.objects.new('HallLampBase', self.sh.disc_mesh(.185, .008, M['cap']))
        bpy.context.scene.collection.objects.link(o)
        o.location = B(q['x'], self.top - .004, q['z'])
        q = parts['smoke']
        self.sh.alarm(basis((q['x'], self.top, q['z']), (1, 0, 0), (0, 0, 1), (0, -1, 0)))
        # Beside the doors, where a hand finds them
        north = min(self.span(d)[0] for d in self.doors if d['wall'] == 'N')
        south = sorted(self.span(d) for d in self.doors if d['wall'] == 'S')
        if north - self.xw > .1:
            self.sh.switch(((self.xw + north) / 2, self.y + 1.0, self.za), (0, 0, 1))
        self.sh.switch((south[0][0] - .55, self.y + 1.0, self.zb), (0, 0, -1))
        self.sh.socket(((south[0][1] + south[1][0]) / 2, self.y + .20, self.zb), (0, 0, -1), 1)

    def heater(self):
        """An electric panel radiator on the south wall: pressed ribs between two rails, with its control unit and lead."""
        x0, x1, lo, hi = under = self.fit['heater']
        W, H, white, cap = x1 - x0, hi - lo, self.M['radiator'], self.M['cap']
        m = basis(((x0 + x1) / 2, self.y + lo, self.zb), (-1, 0, 0), (0, 1, 0), (0, 0, -1))  # x to the west, z off the wall
        ribs, n, rows = round(W / .034), 12, 22
        a, b, y0, y1 = -W / 2 + .007, W / 2 - .007, .024, H - .029
        bm = bmesh.new()
        g = []
        for i in range(ribs * n + 1):
            t = i / n % 1
            z = .050 + .013 * math.sin(math.pi * t) ** .7
            g.append([bm.verts.new((a + (b - a) * i / (ribs * n), y0 + (y1 - y0) * k / rows, z)) for k in range(rows + 1)])
        for p, q in zip(g, g[1:]):
            for k in range(rows):
                bm.faces.new((p[k], q[k], q[k + 1], p[k + 1]))
        add('HeaterRibs', bm, white, m, True)
        box('HeaterBack', (-W / 2, .002, .030), (W / 2, H - .002, .0495), white, .003, m, 3)
        for y in ((0, .028), (H - .033, H)):
            box('HeaterRail', (-W / 2 - .0005, y[0], .029), (W / 2 + .0005, y[1], .071), white, .004, m, 4)
        for s in (-1, 1):
            box('HeaterSide', (s * W / 2 - .0065, .02, .032), (s * W / 2 + .0002, H - .02, .064), white, .0015, m)
            box('HeaterBracket', (s * W / 4 - .014, -.007, 0), (s * W / 4 + .014, H + .007, .0295), white, .002, m)
            box('HeaterClip', (s * W / 4 - .016, H - .002, .012), (s * W / 4 + .016, H + .009, .036), white, .003, m, 3)
        # Its control unit, one with it: a neck from the panel's end, then a dial with a grip
        # across it and a mark above, a switch, and a deeper base
        end = x0
        x0, x1, lo, hi = self.fit['control']
        w, h, black, disc = x1 - x0, hi - lo, self.M['black'], self.sh.disc
        m = basis(((x0 + x1) / 2, self.y + lo, self.zb), (-1, 0, 0), (0, 1, 0), (0, 0, -1))
        T, dial, key, front = Matrix.Translation, h - .043, h - .093, .068
        box('ControlNeck', (-w / 2 - (end - x1) - .003, -.040, .014), (-w / 2 + .006, h - .004, .046), white, .003, m, 3)
        box('ControlBody', (-w / 2, 0, .010), (w / 2, h, front), cap, .004, m, 4)
        disc('ControlGap', (0, dial, front - .001), .0166, .0013, black).matrix_world = m
        disc('ControlDial', (0, dial, front - .001), .0156, .0042, cap).matrix_world = m
        box('ControlGrip', (-.0140, -.0031, 0), (.0140, .0031, .0095), cap, .0014, m @ T((0, dial, front)) @ Matrix.Rotation(math.radians(-42), 4, 'Z'), 3)
        box('ControlMark', (-.0008, dial + .0185, front - .001), (.0008, dial + .0225, front + .0002), black, 0, m)
        box('ControlGap', (-.0092, key - .0062, front - .001), (.0092, key + .0062, front + .0003), black, 0, m)
        o = box('ControlSwitch', (-.0085, -.0055, -.002), (.0085, .0055, .0028), cap, .0010, None, 3)
        o.matrix_world = m @ T((0, key, front)) @ Matrix.Rotation(math.radians(5), 4, 'Y')
        disc('ControlOn', (.0045, key, front + .0026), .0013, .0005, black).matrix_world = m
        box('ControlBase', (-w / 2, -.044, .010), (w / 2, -.0005, .084), cap, .004, m, 4)
        p = lambda x, y, d: (x, self.y + y, self.zb - d)  # noqa: E731
        x, y = x0 + .013, lo - .044
        tube('HeaterLead', [p(x, y + .006, .046), p(x, y - .012, .046), p(x + .002, y - .045, .044), p(x + .045, y - .062, .040), p(x + .095, y - .035, .040), p(x + .130, y + .006, .042), p(x + .140, under[2] + .004, .044)], .0026, cap)

    def split(self):
        """The indoor unit of an air conditioner on the north wall, switched off: its flap is shut."""
        x0, x1, lo, hi = self.fit['split']
        W, H, cap = x1 - x0, hi - lo, self.M['cap']
        m = basis((x0, self.y + hi, self.za), (1, 0, 0), (0, 1, 0), (0, 0, 1))  # x to the east, y up from its top, z off the wall

        def hull(name, pts, a, b, mat, r, seg=4):
            """An outline (z, y) drawn from x = a to b."""
            bm = bmesh.new()
            p, q = ([bm.verts.new((x, y, z)) for z, y in pts] for x in (a, b))
            bm.faces.new(p)
            bm.faces.new(q)
            for i in range(len(pts)):
                k = (i + 1) % len(pts)
                bm.faces.new((p[i], p[k], q[k], q[i]))
            bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
            return bevel(add(name, bm, mat, m), r, seg, 25)
        lip, foot, back = (.206, -.232), (.118, -H + .002), (.100, -H)  # the slope under the front holds the flap
        hull('SplitBody', [(0, 0), (.178, 0), (.204, -.022), lip, foot, back, (0, -H)], 0, W, cap, .006)
        hull('SplitFront', [(.196, -.010), (.2085, -.024), (.2145, -.190), (.2120, -.1945), (.196, -.1945)], .004, W - .004, cap, .003)
        box('SplitSeam', (.003, -.1985, .150), (W - .003, -.1935, .2064), self.M['dark'], 0, m)
        # On the slope: along it from the lip down, and square to it
        d = Vector((0, foot[1] - lip[1], foot[0] - lip[0]))
        n = Vector((0, d.z, -d.y)).normalized()
        n = n if n.z > 0 else -n
        s = m @ Matrix.Translation((0, lip[1], lip[0])) @ Matrix((Vector((1, 0, 0)), d.normalized(), n)).transposed().to_4x4()
        L = d.length
        a, b = .080 * W, .835 * W
        box('SplitGap', (a - .0025, .010, -.004), (b + .0025, L - .012, .0004), self.M['dark'], 0, s)
        box('SplitFlap', (a, .0125, -.002), (b, L - .0145, .0030), cap, .0014, s, 3)

    def screen(self):
        """The slatted screen, its post and the banisters, exactly as drawn."""
        J, posts, y = self.M['joinery'], [], self.y
        parts = [q for q in self.b['parts'] if q['kind'] in ('box', 'rbox') and q['mat'] == 'trim']
        for q in parts:
            if q['kind'] == 'box' and q['w'] == q['d'] and q['w'] > .05:
                posts.append((q['x'], q['z']))
        for q in parts:
            w, h, d = q['w'], q['h'], q['d']
            if q['kind'] == 'rbox' and h > .5:
                if all(math.dist(p, (q['x'], q['z'])) > .01 for p in posts):  # two railings share a post
                    posts.append((q['x'], q['z']))
                    self.newel(q['x'], y, y + h, q['z'], w)
                continue
            if q['kind'] == 'rbox' and w < .08:
                continue  # wholly inside the two posts it joins
            name, r = ('HallRail', .012) if q['kind'] == 'rbox' else ('HallBaluster', .002) if w < .03 else ('HallTrimmer', .003) if h == .22 else ('HallSlat', .003) if d < .065 else ('HallBeam', .003)
            if name == 'HallTrimmer':  # down to the ceiling below it, and a hair proud of the floor it carries
                abox(name, (q['x'] - w / 2, q['x'] + w / 2 + .001), (self.low - .002, y - .0002), (q['z'] - d / 2, q['z'] + d / 2), J, r)
                continue
            m = Matrix.Translation(B(q['x'], q['y'], q['z'])) @ Matrix.Rotation(q.get('rotY', 0), 4, 'Z')
            if name == 'HallBeam' and w > d:  # up to the post it ends in: two faces in one plane cannot be told apart
                x1 = q['x'] + w / 2
                x1 = min([p[0] - .035 for p in posts if abs(p[0] - x1) < .036 and abs(p[1] - q['z']) < .036] + [x1])
                abox(name, (q['x'] - w / 2, x1), (q['y'] - h / 2, q['y'] + h / 2), (q['z'] - d / 2, q['z'] + d / 2), J, r)
                continue
            trim = .034 if name == 'HallRail' else 0  # between the posts, not through them
            up = .004 if name == 'HallSlat' else 0  # ending level with the beam's underside, they would hide each other's light
            box(name, (-w / 2 + trim, -d / 2, -h / 2 + up), (w / 2 - trim, d / 2, h / 2), J, r, m, 3)
        # An apron closes the edge of the floor along the stairwell
        x, z = self.floors_edge_west(), self.b['inner']
        abox('HallApron', (x - .002, self.edge - .036), (y - .22, y + .0002), (z - .011, self.wz - .001), J, .002)

    def board(self, name, rows, r):
        """A board that follows a line: per row its two sides (x, z), bottom and top."""
        bm = bmesh.new()
        rings = [[bm.verts.new(B(p[0], h, p[1])) for p, h in ((a, lo), (a, hi), (b, hi), (b, lo))] for a, b, lo, hi in rows]
        for p, q in zip(rings, rings[1:]):
            for i in range(4):
                bm.faces.new((p[i], p[(i + 1) % 4], q[(i + 1) % 4], q[i]))
        bm.faces.new(rings[0])
        bm.faces.new(rings[-1])
        bmesh.ops.remove_doubles(bm, verts=bm.verts, dist=1e-5)
        bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
        return bevel(add(name, bm, self.M['joinery']), r, 3, 40)

    # --- The old stairs
    def stairs(self):
        o, J, brass = self.old, self.M['joinery'], self.M['brass']
        tr, x, z, y = o['treads'], self.L, self.za, self.y
        housed = lambda q, more: Vector((min(q.x, x - .010 - more), max(q.y, z + .010 + more)))  # noqa: E731
        for i, t in enumerate(tr):
            self.step(f'Old{i + 1:02}', t, tr[i + 1]['front'] if i + 1 < len(tr) else o['nosing'], tr[i - 1]['y'] - .010 if i else o['foot'], housed, self.M['parquet'], True)
        a, b = o['nosing']
        e = self.nose
        s = self.slab('RiserOldTop', [(a[0], e + .002), (b[0] - .002, e + .002), (b[0] - .002, e + .018), (a[0], e + .018)], tr[-1]['y'] - .010, y - .018, (1, 0), self.M['parquet'], .001)
        self.staves(s, (a[0], tr[-1]['y'], e), (1, 0, 0), (0, 0, -1))
        abox('HallNosing', (a[0] + .002, b[0] - .012), (y - .019, y + .003), (e - .0175, e + .0175), brass, .003, 3)
        # Closed string on the open side, sweeping round the turn
        rows = o['string']
        rows = [r for i, r in enumerate(rows) if not i or math.dist(r['well'], rows[i - 1]['well']) + math.dist(r['tread'], rows[i - 1]['tread']) > 1e-4]
        self.board('OldString', [(r['tread'], r['well'], r['bottom'], r['top']) for r in rows], .003)
        # Between it and the wall, a strip set a little lower
        self.board('OldFiller', [(r['well'], (r['well'][0], self.wz + .001), r['bottom'], r['top'] - .010) for r in rows if r['well'][1] < self.wz - .002], .0015)
        self.outer_string('OldStringOuter', tr, x, z, e, tr[-1]['front'][0], o['rise'], o['going'], o['foot'], y, .075, .23)
        # Handrail on the walls, with its ends turned in to them
        r = o['rail']
        if r['points']:
            # The plan puts it 0.9 m up; where that would cross the window it passes just under the sill instead
            z0, z1, sill, _ = self.window
            down = max([0, *(p[1] - (sill - .055) for p in r['points'] if p[0] > x - .1 and p[2] > z0 - .1)])
            low = lambda p: (p[0], p[1] - down, p[2])  # noqa: E731
            r = dict(points=[low(p) for p in r['points']], brackets=[dict(q, wall=low(q['wall']), rail=low(q['rail'])) for q in r['brackets']])
            end = [q for q in r['brackets'] if q['end']]
            tube('OldRail', [end[0]['wall'], *r['points'], end[1]['wall']], .02, J, smooth=False)
            for q in r['brackets']:
                if q['end']:
                    continue
                (px, py, pz), (qx, _, qz) = q['wall'], q['rail']
                abox('OldBracket', tuple(sorted((px, qx))) if abs(px - qx) > .01 else (px - .006, px + .006), (py - .038, py - .017), tuple(sorted((pz, qz))) if abs(pz - qz) > .01 else (pz - .006, pz + .006), J, .002)
                n = (Vector((qx - px, 0, qz - pz))).normalized()
                self.sh.disc('OldFoot', (0, 0, 0), .017, .006, J).matrix_world = basis((px, py - .028, pz), tuple(Vector((0, 1, 0)).cross(n)), (0, 1, 0), tuple(n))

    def outer(self):
        """Closed outside walls round the lower floors, open at the window."""
        z0, z1, y0, y1 = self.window
        base, top, D = -5.5, -.30, self.M['dark']
        x, N, S, W = self.L + DEEP + .01, self.za - .25, SOUTH, self.xw - 3
        for a, b, c, d in sawn((base, top, N, S), [(y0, y1, z0, z1)]):
            abox('OuterE', (x, x + .05), (a, b), (c, d), D, 0)
        abox('OuterN', (W, x + .05), (base, top), (N - .05, N), D, 0)
        for a, b, c, d in sawn((W, x + .05, base, top), [ground_window(self.P)]):
            abox('OuterS', (a, b), (c, d), (S, S + .05), D, 0)
        abox('OuterW', (W - .05, W), (base, top), (N, S), D, 0)
        abox('OuterFloor', (W, x + .05), (base - .05, base), (N, S), D, 0)
        # The floor between, seen by nobody, closed for light
        abox('Between', (W, self.xw), (top - .02, top), (N, S), D, 0)
        abox('Between', (self.xw, x), (top - .02, top), (self.zb + .002, S), D, 0)

    def build(self, sh):
        self.sh = sh
        with zone('hallway'):
            self.shell()
            self.ceiling()
            self.parquet('FloorHallway', self.floors, self.y)
            x0, x1, z0, z1 = self.ground
            self.parquet('GroundFloor', [self.ground, (self.far, x0, z0, self.south), (x0, x1, z1, self.south)], self.foot)
            self.beyond()
            self.skirting()
            for d in self.doors:
                self.door(d)
            self.casement()
            self.fittings()
            if 'heater' in self.fit:
                self.heater()
            if 'split' in self.fit:
                self.split()
            self.screen()
            self.stairs()
        self.outer()
        hall_portal(self.P)
