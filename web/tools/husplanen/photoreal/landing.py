"""The landing: storage room and closet under the slope, the stairs up from
the hallway with their railings. Every position comes from the resolved plan; what a joiner would add
(strings, newels, linings, trim) is built onto it."""
import math

import bmesh
import bpy
from mathutils import Matrix, Vector

from joiner import NOSE, STRING, TREAD, Joiner, zone
from kit import B, abox, add, basis, bevel, box, sweep

EDGE = .09      # oak edging round the stair opening: the railing stands on it
T = .08         # storage and closet walls, as the app


class Landing(Joiner):
    def __init__(self, plan, M):
        super().__init__(plan, M, 5)
        self.st = plan['stairs'][0]
        o = [tuple(q) for q in self.st['opening']]
        self.open = o
        # The plan's opening is an L: along the first flight, then up the last
        xs, zs = sorted({round(q[0], 4) for q in o}), sorted({round(q[1], 4) for q in o})
        self.x0, self.xp, self.x1 = xs
        self.z0, self.zp, self.z1 = zs
        e = EDGE
        self.holes = [(self.x0, self.x1 + e, self.z0 - .06, self.zp + e), (self.xp - e, self.x1 + e, self.zp - .01, self.z1 + e)]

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
        # Housed in the outer string; nothing reaches through its face
        housed = lambda q, more: Vector((min(q.x, outer_x - .010 - more), max(q.y, outer_z + .010 + more)))  # noqa: E731
        for i, t in enumerate(tr):
            self.step(f'{i + 1:02}', t, tr[i + 1]['front'] if i + 1 < len(tr) else None, tr[i - 1]['y'] - .010 if i else -F, housed, M['joinery'])
        # The last riser is the opening's own lining, under the oak edge
        self.outer_string('StringOuter', tr, outer_x, outer_z, self.z1, post, r, st['going'], -F, 0., .045, .27)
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

    def open_side(self, height):
        """A banister on the outer string, where the plan leaves the stairs open
        to the ones below. The attic floor cuts it off before the turn: its
        handrail ends under a slim rail on the edge of the opening, and from
        there the balusters stand between that and the string."""
        st, J, oak = self.st, self.M['joinery'], self.M['floor']
        F, slab, half = st['drop'], self.P['below']['slab'], STRING / 2
        path, line = self.outer_line(st['treads'], self.x1, self.z0, self.z1, st['post'], st['rise'], st['going'], 0.)
        (a, z), (x, _), _ = path
        turn, z, x = x - a - half, z + half, x - half
        nose, under = (lambda s: self.eased(line, s)), -slab - .035
        at = lambda s: (a + s, z) if s < turn else (x, z + s - turn)  # noqa: E731
        # The handrail keeps to the slope of the straight flight, its top `height` above the tread fronts
        right = next(q for q in st['rails'] if q['kind'] == 'bar' and abs(q['from'][1] - q['to'][1]) > .1)
        w, h, pitch = right['w'], right['h'], st['rise'] / st['going']
        foot = right['from'][0]
        rail = lambda px: self.nosing_line(line, foot - a) + height - h / 2 + (px - foot) * pitch  # noqa: E731
        meet = foot + (under - rail(foot)) / pitch
        o = self.bar('Banister', (foot, rail(foot), z), (meet + .1, rail(meet + .1), z), w, h, oak)
        bm = bmesh.new()
        bm.from_mesh(o.data)
        cut = bmesh.ops.bisect_plane(bm, geom=bm.verts[:] + bm.edges[:] + bm.faces[:], plane_co=B(0, under + .0005, 0), plane_no=(0, 0, 1), clear_outer=True)
        bmesh.ops.holes_fill(bm, edges=[e for e in cut['geom_cut'] if isinstance(e, bmesh.types.BMEdge)])
        bm.to_mesh(o.data)
        bm.free()
        # The rail it ends under lies against the lining, down to where the string takes over
        k, start = half - .0005, meet - h / 2 / math.sin(math.atan(pitch)) - .03
        end = next(s / 1000 for s in range(int(turn * 1000), 9000) if nose(s / 1000) + .045 > -slab)
        box_ = lambda *v: abox('HeadRail', *v, J, .002)  # noqa: E731
        box_((start, x + k), (under, -slab + .001), (z - k, z + k - .001))
        box_((x - k + .001, x + k), (under, -slab + .001), (z + k - .001, at(end)[1]))
        # Newels at the foot, matching the one across, and at the turn from string to ceiling
        self.newel(foot, -F, rail(foot) + .06, z)
        abox('Newel', (x - .035, x + .035), (nose(turn) - .255, -slab + .0005), (z - .035, z + .035), J, .003)
        last = next(s / 1000 for s in range(int(turn * 1000), 9000) if nose(s / 1000) + .045 > under - .05)
        for s0, s1 in ((foot - a, turn), (turn, last)):
            n = math.ceil((s1 - s0) / .104)
            for i in range(1, n + (s1 == last)):
                s = s0 + (s1 - s0) * i / n
                px, pz = at(s)
                top = min(under + .002, rail(px) - .02 if s < turn else 9)
                abox('Baluster', (px - .0125, px + .0125), (nose(s) + .030, top), (pz - .0125, pz + .0125), J, .002)

    def build(self, sh):
        self.sh = sh
        for s in self.P['storage']:
            self.storage(s)
        for c in self.P['closets']:
            self.closet(c)
        self.skirting()
        self.edging()
        with zone('hallway'):
            self.stairs()
            if 'banister' in self.P.get('fittings', {}):
                self.open_side(self.P['fittings']['banister'])
        self.rails()
        # What stands on the stairs is lit with them
        for o in bpy.context.scene.objects:
            if o.name.startswith(('Banister', 'Newel', 'Baluster')) and min((o.matrix_world @ v.co).z for v in o.data.vertices) < -.05:
                o['zone'] = 'hallway'
