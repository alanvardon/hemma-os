"""The attic shell from the resolved plan: one closed skin per room with real
openings, floorboards, roof windows, partition, door, trim and services."""
import json
import math
import random

import bmesh
import bpy
from mathutils import Matrix, Vector

from kit import B, abox, add, basis, bevel, box, grid, lathe, portal, ring, sweep, tube

SASH_OUT = .05  # sash centre from the outer face of the roof, as the app
SASH_HALF = .035
FRAME = .06


def sawn(rect, holes):
    """What is left of a rectangle (x0, x1, z0, z1) outside the holes."""
    left = [rect]
    for h in holes:
        out = []
        for a, b, c, d in left:
            x0, x1, z0, z1 = max(a, h[0]), min(b, h[1]), max(c, h[2]), min(d, h[3])
            if x0 >= x1 or z0 >= z1:
                out.append((a, b, c, d))
                continue
            out += [r for r in ((a, x0, c, d), (x1, b, c, d), (x0, x1, c, z0), (x0, x1, z1, d)) if r[1] - r[0] > 1e-6 and r[3] - r[2] > 1e-6]
        left = out
    return left


class Shell:
    def __init__(self, plan, M):
        self.P, self.M = plan, M
        g = plan['geo']
        self.L, self.KZ, self.TH = g['L'], g['KZ'], g['THETA']
        self.HALF, self.D, self.T = g['HALF'], g['BOARD_D'], g['ROOF_T']
        self.sin, self.cos = math.sin(self.TH), math.cos(self.TH)
        self.tan = math.tan(self.TH)
        self.ridge, self.knee = plan['ceiling']['ridge'], plan['ceiling']['knee']
        self.part = plan['partitions'][0]

    def ceil(self, z):
        return self.ridge - abs(z) * self.tan

    # --- Rooms
    def slope_s(self, y):
        """Distance up the roof (from the eaves) of ceiling height y."""
        return (y + self.D * self.cos) / self.sin

    def ceiling_point(self, side, u, s, inset):
        sg = 1 if side == 'S' else -1
        return B(u, s * self.sin - inset * self.cos, sg * (self.HALF - s * self.cos - inset * self.sin))

    def room(self, name, xa, xb):
        """Knee walls and slopes in one skin. Window reveals are turned out
        of the same surface, so every corner is really joined."""
        bm = bmesh.new()
        cache = {}

        def V(p):
            k = tuple(round(c, 5) for c in p)
            if k not in cache:
                cache[k] = bm.verts.new(p)
            return cache[k]

        s_knee, s_ridge = self.slope_s(self.knee), self.slope_s(self.ridge)
        reveal = -(self.T - SASH_OUT - SASH_HALF)
        for side, sg in (('S', 1), ('N', -1)):
            wins = [w for w in self.P['windows'] if w['slope'] == side and xa < w['x0'] < xb]
            xs = sorted({xa, xb, *(x for w in wins for x in (w['x0'], w['x1']))})
            ss = sorted({s_knee, s_ridge, *(s for w in wins for s in (w['s0'], w['s1']))})
            for a, b in zip(xs, xs[1:]):
                bm.faces.new([V(B(a, -.06, sg * self.KZ)), V(B(b, -.06, sg * self.KZ)), V(B(b, self.knee, sg * self.KZ)), V(B(a, self.knee, sg * self.KZ))])
                for c, d in zip(ss, ss[1:]):
                    if any(w['x0'] - 1e-6 <= a and b <= w['x1'] + 1e-6 and w['s0'] - 1e-6 <= c and d <= w['s1'] + 1e-6 for w in wins):
                        continue
                    bm.faces.new([V(self.ceiling_point(side, u, s, self.D)) for u, s in ((a, c), (b, c), (b, d), (a, d))])
            for w in wins:
                loop = [(w['x0'], w['s0']), (w['x1'], w['s0']), (w['x1'], w['s1']), (w['x0'], w['s1'])]
                for (u0, s0), (u1, s1) in zip(loop, loop[1:] + loop[:1]):
                    bm.faces.new([V(self.ceiling_point(side, u0, s0, self.D)), V(self.ceiling_point(side, u1, s1, self.D)),
                                  V(self.ceiling_point(side, u1, s1, reveal)), V(self.ceiling_point(side, u0, s0, reveal))])
        # The gable ends
        for x in (xa, xb):
            if x == xb and name == 'Bedroom' or x == xa and name == 'Landing':
                continue  # the partition closes this end
            bm.faces.new([V(B(x, -.06, self.KZ)), V(B(x, self.knee, self.KZ)), V(B(x, self.ridge, 0)), V(B(x, self.knee, -self.KZ)), V(B(x, -.06, -self.KZ))])
        bmesh.ops.remove_doubles(bm, verts=bm.verts, dist=.0002)  # no hairline cracks where the gable meets the slopes
        bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
        o = add(name, bm, self.M['paint'])
        return bevel(o, .0025, 3, 20)

    def jacket(self, low=-1.):
        """The roof outside the plasterboard, so no joint passes sunlight.
        The gables reach down to `low`."""
        bm = bmesh.new()
        n, e = -.10, .35
        for side in 'SN':
            wins = [w for w in self.P['windows'] if w['slope'] == side]
            m = .05
            xs = sorted({-e, self.L + e, *(x for w in wins for x in (w['x0'] - m, w['x1'] + m))})
            top = (self.HALF - n * self.sin) / self.cos
            ss = sorted({-.3, top, *(s for w in wins for s in (w['s0'] - m, w['s1'] + m))})
            for a, b in zip(xs, xs[1:]):
                for c, d in zip(ss, ss[1:]):
                    x, s = (a + b) / 2, (c + d) / 2
                    if not any(w['x0'] < x < w['x1'] and w['s0'] < s < w['s1'] for w in wins):
                        bm.faces.new([bm.verts.new(self.ceiling_point(side, u, v, n)) for u, v in ((a, c), (b, c), (b, d), (a, d))])
        for x in (-e, self.L + e):
            bm.faces.new([bm.verts.new(B(x, y, z)) for y, z in ((low, -3), (low, 3), (.2, 3), (3, .3), (3, -.3), (.2, -3))])
        add('RoofJacket', bm, self.M['dark'])

    def partition(self):
        """Both faces and the lined doorway: a plain rectangle, as high as the
        plan's door, or as the finished ceiling leaves room for with its
        architrave whole at the corners."""
        p = self.part
        half, c, trim = p['doorW'] / 2, p['doorZ'], self.SLIM[1][0]
        top = min(p['doorH'], math.floor((min(self.ceil(c - half - trim), self.ceil(c + half + trim)) - trim - .003) * 100) / 100)
        self.opening = [(c - half, 0), (c - half, top), (c - .05, top), (c + .05, top), (c + half, top), (c + half, 0)]
        o = .003  # into the plaster: the rounded edge must not show as a groove
        outer = [(-self.KZ - o, 0), (-self.KZ - o, self.knee + o), (0, self.ridge + 2 * o), (self.KZ + o, self.knee + o), (self.KZ + o, 0)]
        poly = outer + self.opening[::-1]
        bm = bmesh.new()
        for x in (p['x'] - p['t'] / 2, p['x'] + p['t'] / 2):
            vs = [bm.verts.new(B(x, y, z)) for z, y in poly]
            bm.faces.new(vs)
        bm.verts.ensure_lookup_table()
        n, o0 = len(poly), len(outer)
        for i in range(o0, n - 1):
            bm.faces.new([bm.verts[i], bm.verts[i + 1], bm.verts[i + 1 + n], bm.verts[i + n]])
        bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
        bevel(add('Partition', bm, self.M['paint']), .002, 2)

    # --- Floor
    def floor(self, x0, x1, name, holes=()):
        """Boards run along the room, 185 mm wide, 1.4-2.2 m long, staggered.
        `holes` are (x0, x1, z0, z1): boards are sawn off at their edges."""
        rnd = random.Random(11)
        bm = bmesh.new()
        uv = bm.loops.layers.uv.new('UV')
        tone = bm.faces.layers.float.new('board')
        wide, gap, thick = .185, .0007, .014
        z = -self.KZ - .06
        while z < self.KZ:
            x = x0 - rnd.uniform(.2, 1.5)
            while x < x1:
                n = rnd.uniform(1.4, 2.2)
                a, b = max(x, x0), min(x + n, x1)
                za, zb = max(z, -self.KZ), min(z + wide, self.KZ)
                if b - a > .02 and zb - za > .004:
                    lift = rnd.uniform(-.00025, .00025)
                    t, ou, ov, flip = rnd.random(), rnd.uniform(0, 9), rnd.uniform(0, 9), rnd.choice((-1, 1))
                    for a1, b1, z1, z2 in sawn((a, b, za, zb), holes):
                        if b1 - a1 < .004 or z2 - z1 < .004:
                            continue
                        vs = [bm.verts.new(B(px, py, pz)) for px in (a1 + gap, b1 - gap) for py in (-thick, lift) for pz in (z1 + gap, z2 - gap)]
                        for q in ((2, 3, 7, 6), (0, 1, 3, 2), (4, 6, 7, 5), (1, 5, 7, 3), (0, 2, 6, 4)):
                            f = bm.faces.new([vs[i] for i in q])
                            f[tone] = t
                            for l in f.loops:  # the scan's grain runs up the image
                                l[uv].uv = (ou - l.vert.co.y * flip, ov + l.vert.co.x)
                x += n
            z += wide
        bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
        o = add(name, bm, self.M['floor'])
        bevel(o, .0009, 2)
        for a, b, za, zb in sawn((x0, x1, -self.KZ - .05, self.KZ + .05), holes):
            abox(name + 'Sub', (a, b), (-.05, -.0141), (za, zb), self.M['dark'], 0)

    # --- Trim
    SKIRT = [(0, 0), (.014, 0), (.014, .058), (.0125, .0605), (.0105, .0615), (.0105, .066), (.009, .069), (.006, .07), (0, .07)]

    def skirting(self):
        p, t = self.part, self.part['t'] / 2
        xw, xe = p['x'] - t, p['x'] + t
        a = p['doorW'] / 2 + self.SLIM[1][0] + .0005
        J, f = self.M['joinery'], .0012  # a hairline above the floor
        run = lambda name, pts: sweep(name, self.SKIRT, [(x, f, z) for x, z in pts], (0, 1, 0), J)
        K = self.KZ
        run('Skirting1', [(xw, -a), (xw, -K), (0, -K), (0, K), (xw, K), (xw, a)][::-1])
        run('Skirting2', [(xe, a), (xe, K), (self.L, K), (self.L, -.3)][::-1])

    # Across the wall from the opening's edge, and out from it
    CASING = [(-.004, 0), (.046, 0), (.046, .012), (.043, .0155), (.036, .017), (.006, .013), (-.004, .010)]
    SLIM = [(-.004, 0), (.034, 0), (.034, .012), (.031, .0155), (.026, .017), (.005, .013), (-.004, .010)]

    def door(self):
        p, J = self.part, self.M['joinery']
        t = p['t'] / 2
        # Lining and architraves follow the doorway's outline
        path = self.opening
        for k, (x, up) in enumerate(((p['x'] - t, -1), (p['x'] + t, 1))):
            pts = [(x, y, z) for z, y in path]
            sweep(f'Architrave{k}', self.SLIM, pts if up > 0 else pts[::-1], (up, 0, 0), J)
        prof = [(.0, -t - .001), (.0, t + .001), (-.018, t + .001), (-.018, -t - .001)]
        sweep('DoorLining', prof, [(p['x'], y, z) for z, y in path], (1, 0, 0), J, r=.0015)
        abox('Threshold', (p['x'] - t - .012, p['x'] + t + .012), (0, .011), (p['doorZ'] - p['doorW'] / 2 + .018, p['doorZ'] + p['doorW'] / 2 - .018), self.M['oak'], .003)
        # Leaf: local x from the hinge edge to the lock edge, y up, z = thickness
        c, w = p['doorZ'], p['doorW'] - .044
        clip = .022
        zt = max(.02, abs(path[2][0] - c) - clip * .55)
        ys, yt = path[1][1] - clip * 1.0, path[2][1] - clip
        leaf = [(0, .016), (w, .016), (w, ys), (w / 2 + zt, yt), (w / 2 - zt, yt), (0, ys)]
        sg = 1 if p['hinge'] == 'S' else -1
        hinge = (p['x'] + t - .004, c + sg * w / 2)
        ang = math.radians(self.door_angle)
        # closed direction runs from the hinge to the other jamb
        d = Vector((math.sin(ang), -sg * math.cos(ang)))
        u, nrm = (d.x, 0, d.y), (0, 1, 0)
        out = Vector(u).cross(Vector(nrm))
        mat = basis((hinge[0], 0, hinge[1]), u, nrm, tuple(out))
        # For the browser, which swings it: hinge, width, degrees open, side and outline of the top
        bpy.context.scene['door'] = json.dumps(dict(at=hinge, width=w, angle=self.door_angle, side=sg, top=[ys, yt, zt]))
        lay = self.panelled(leaf, w, ys, yt, .040, J)
        for o in lay:
            o.matrix_world = mat
        brass = self.M['brass']
        for s in (-1, 1):
            face = s * .020
            hz = w - .062
            for o in (
                self.disc('Rose', (hz, 1.02, face), .025, .007 * s, brass), self.disc('Key', (hz, .945, face), .021, .005 * s, brass),
                self.disc('Neck', (hz, 1.02, face), .0085, .045 * s, brass),
                box('Handle', (hz - .115, 1.012, min(face + .034 * s, face + .050 * s)), (hz + .009, 1.028, max(face + .034 * s, face + .050 * s)), brass, .0075, seg=4),
            ):
                o.matrix_world = mat
        for y in (.24, ys - .22):
            o = bpy.data.objects.new('Hinge', self.disc_mesh(.0065, .09, brass))
            bpy.context.scene.collection.objects.link(o)
            o.matrix_world = Matrix.Translation(B(hinge[0] + .004, y, hinge[1]))

    def disc_mesh(self, r, h, mat):
        bm = bmesh.new()
        bmesh.ops.create_cone(bm, cap_ends=True, segments=40, radius1=r, radius2=r, depth=abs(h))
        me = bpy.data.meshes.new('disc')
        for f in bm.faces:
            f.smooth = len(f.verts) == 4
        bm.to_mesh(me)
        bm.free()
        me.materials.append(mat)
        return me

    def disc(self, name, at, r, h, mat):
        me = self.disc_mesh(r, h, mat)
        me.transform(Matrix.Translation((at[0], at[1], at[2] + h / 2)))
        o = bpy.data.objects.new(name, me)
        bpy.context.scene.collection.objects.link(o)
        return bevel(o, .0012, 2, 50)

    def panelled(self, outline, w, ys, yt, t, mat):
        """Framed leaf with recessed, bevelled panels on both faces."""
        stile = .105
        cuts = [(stile, .21, w / 2 - .045, .80), (w / 2 + .045, .21, w - stile, .80)]
        # upper panels stop under the sloping head
        top = lambda x: min(yt, ys + (min(x, w - x)) * (yt - ys) / max(1e-3, outline[4][0])) - .125
        cuts += [(stile, .93, w / 2 - .045, None), (w / 2 + .045, .93, w - stile, None)]
        polys = []
        for x0, y0, x1, y1 in cuts:
            polys.append([(x0, y0), (x1, y0), (x1, y1 or top(x1)), (x0, y1 or top(x0))])
        return [self.moulded('DoorLeaf', outline, polys, t, mat)]

    def moulded(self, name, outline, polys, t, mat):
        """A leaf with a bevelled panel in each of the four-cornered `polys`, on both faces."""
        bm = bmesh.new()
        for s in (-1, 1):
            z = s * t / 2
            base = [bm.verts.new((x, y, z)) for x, y in outline]
            edges = [bm.edges.new((a, b)) for a, b in zip(base, base[1:] + base[:1])]
            for poly in polys:
                cx, cy = sum(q[0] for q in poly) / 4, sum(q[1] for q in poly) / 4
                loops = []
                for inset, depth in ((0, 0), (.004, .003), (.016, .0085), (.019, .0105), (.045, .0105), (.060, .006)):
                    ring_ = []
                    for (x, y) in poly:
                        ring_.append(bm.verts.new((x + math.copysign(inset, cx - x), y + math.copysign(inset, cy - y), z - s * depth)))
                    loops.append(ring_)
                edges += [bm.edges.new((a, b)) for a, b in zip(loops[0], loops[0][1:] + loops[0][:1])]
                for a, b in zip(loops, loops[1:]):
                    for i in range(4):
                        j = (i + 1) % 4
                        bm.faces.new((a[i], a[j], b[j], b[i]))
                bm.faces.new(loops[-1])
            bmesh.ops.triangle_fill(bm, use_beauty=True, use_dissolve=True, edges=edges)
            if s < 0:
                first = base
        for i in range(len(outline)):
            j = (i + 1) % len(outline)
            bm.faces.new((first[i], first[j], base[j], base[i]))
        bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
        return bevel(add(name, bm, mat), .0012, 2, 25)

    # --- Roof windows
    def window(self, w):
        """Pivot window. Local x along the roof, y up the slope, z outwards,
        origin in the middle of the plan's opening on the roof plane."""
        M = self.M
        sg = 1 if w['slope'] == 'S' else -1
        W, H = w['x1'] - w['x0'], w['s1'] - w['s0']
        u = (sg * 1.0, 0, 0)
        s = (w['s0'] + w['s1']) / 2
        at = ((w['x0'] + w['x1']) / 2, s * self.sin, sg * (self.HALF - s * self.cos))
        m = basis(at, u, (0, self.sin, -sg * self.cos), (0, self.cos, sg * self.sin))
        if m.to_3x3().determinant() < 0:
            m = basis(at, (-u[0], 0, 0), (0, self.sin, -sg * self.cos), (0, self.cos, sg * self.sin))
        c = self.T - SASH_OUT
        lo, hi = c - SASH_HALF, c + SASH_HALF
        name = f"Window_{w['id']}_"
        R = lambda part, off, band, n0, n1, mat, r=.0015: ring(name + part, W - 2 * off, H - 2 * off, band, n0, n1, mat, r, m)
        X = lambda part, a, b, mat, r=.002, seg=2: box(name + part, a, b, mat, r, m, seg)
        J, S, A = M['joinery'], M['seal'], M['alu']
        R('Frame', 0, .019, lo - .004, hi + .03, J)
        R('FrameSeal', .018, .006, lo + .012, hi, S, 0)
        R('Sash', .0225, FRAME - .0225 - .004, lo, hi, J, .003)
        R('Bead', FRAME - .012, .010, lo + .012, hi - .02, J, .003)
        R('Gasket', FRAME - .0035, .005, lo + .020, hi - .016, S, .001)
        # Double glazing: two panes, aluminium spacer, a greenish edge
        g0, g1 = c + .004, c + .024
        R('Spacer', FRAME - .002, .010, g0 + .002, g1 - .002, A, .0005)
        for z in (g0, g1):
            grid(name + 'Pane', W - 2 * FRAME + .02, H - 2 * FRAME + .02, 1, 1, M['pane'], m @ Matrix.Translation((0, 0, z)))
        # Control bar and ventilation flap along the head
        y = H / 2 - FRAME
        L2 = W / 2 - FRAME - .01
        X('Flap', (-L2, y + .006, lo - .012), (L2, y + .034, lo + .004), J, .004, 3)
        X('FlapGap', (-L2 + .015, y + .0005, lo - .004), (L2 - .015, y + .007, lo + .006), S, .001)
        box(name + 'Bar', (-L2, y - .010, lo - .046), (L2, y + .008, lo - .030), A, .0075, m, 5)
        for e in (-1, 1):
            X('BarEnd', (e * L2 - .007, y - .008, lo - .040), (e * L2 + .007, y + .026, lo + .004), A, .003)
            # pivot hinge cover, half way down each side
            X('Pivot', (e * (W / 2 - .034) - .011, -.045, lo - .007), (e * (W / 2 - .034) + .011, .045, lo + .002), M['cap'], .004, 3)
            X('Rail', (e * (W / 2 - FRAME - .007) - .0075, -H / 2 + FRAME, lo + .006), (e * (W / 2 - FRAME - .007) + .0075, y - .004, lo + .018), A, .002)
        # Blind: cassette under the bar, fabric partly down on one window
        X('Cassette', (-L2 + .004, y - .046, lo - .006), (L2 - .004, y - .012, lo + .022), A, .006, 3)
        drop = self.blinds.get(w['id'], .012)
        grid(name + 'Blind', 2 * L2 - .012, drop + .02, 1, 1, M['blind'], m @ Matrix.Translation((0, y - .046 - drop / 2 + .008, lo + .014)))
        X('BlindBar', (-L2 + .004, y - .046 - drop - .012, lo + .004), (L2 - .004, y - .046 - drop + .004, lo + .020), A, .003)
        # Outside: cladding, flashing and the edge of the roof covering
        ring(name + 'Cladding', W + .03, H + .03, .072, hi + .001, hi + .045, M['cladding'], .004, m)
        ring(name + 'Flashing', W + .30, H + .30, .15, hi - .02, hi + .006, M['cladding'], .003, m)
        portal(name + 'Portal', W + .02, H + .02, m @ Matrix.Translation((0, 0, hi + .06)))
        # Keep daylight out of the gap round the lining
        ring(name + 'Kerb', W + .228, H + .228, .11, lo - .02, hi + .03, M['dark'], 0, m)  # 4 mm behind the plaster, not flush with it

    # --- Services
    def socket(self, at, n, gang=2):
        """Swedish double Schuko outlet, `n` pointing into the room."""
        m = basis(at, tuple(Vector((0, 1, 0)).cross(Vector(n))), (0, 1, 0), n)
        W = .081 * gang + .002 if gang > 1 else .081
        cap = self.M['cap']
        box('SocketPlate', (-W / 2, -.0405, 0), (W / 2, .0405, .009), cap, .004, m, 4)
        for i in range(gang):
            x = (i - (gang - 1) / 2) * .071
            bm = bmesh.new()
            prof = [(.0265, .0095), (.0225, .0098), (.0205, .0085), (.0200, -.0060), (0, -.0062)]
            rows = [[bm.verts.new((x + r * math.cos(a * math.tau / 48), r * math.sin(a * math.tau / 48), h)) for a in range(48)] for r, h in prof[:-1]]
            for a, b in zip(rows, rows[1:]):
                for k in range(48):
                    bm.faces.new((a[k], a[(k + 1) % 48], b[(k + 1) % 48], b[k]))
            bm.faces.new(rows[-1])
            bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
            add('SocketWell', bm, self.M['well'], m, True)
            for e in (-1, 1):
                self.disc('Pin', (x + e * .0095, 0, -.0062), .0027, .0006, self.M['black']).matrix_world = m
                box('Earth', (x - .002, e * .0175 - .0022, -.006), (x + .002, e * .0175 + .0022, .0075), self.M['steel'], .0005, m)

    def switch(self, at, n):
        m = basis(at, tuple(Vector((0, 1, 0)).cross(Vector(n))), (0, 1, 0), n)
        box('SwitchPlate', (-.0405, -.0405, 0), (.0405, .0405, .009), self.M['cap'], .004, m, 4)
        o = box('Rocker', (-.028, -.028, .006), (.028, .028, .0125), self.M['cap'], .002, m, 3)
        o.matrix_world = m @ Matrix.Rotation(math.radians(2.6), 4, 'X')

    def radiator(self, x0, x1, side, h=.30, y0=.13):
        """Double panel radiator on a knee wall, with valve and pipes."""
        M, sg = self.M['radiator'], 1 if side == 'S' else -1
        z = lambda d: sg * (self.KZ - d)
        rng = lambda a, b: tuple(sorted((z(a), z(b))))
        n = round((x1 - x0) / .0333)
        for d0 in (.040, .098):
            # Pressed panel: rounded vertical channels
            bm = bmesh.new()
            prof = []
            for i in range(n):
                a = x0 + (x1 - x0) * i / n
                p = (x1 - x0) / n
                prof += [(a, 0), (a + p * .16, 0), (a + p * .30, .0045), (a + p * .70, .0045), (a + p * .84, 0)]
            prof.append((x1, 0))
            rows = []
            for y, k in ((y0, 0), (y0 + .028, 0), (y0 + .044, 1), (y0 + h - .044, 1), (y0 + h - .028, 0), (y0 + h, 0)):
                rows.append([bm.verts.new(B(a, y, z(d0 + .008 + v * k))) for a, v in prof])
            for a, b in zip(rows, rows[1:]):
                for i in range(len(prof) - 1):
                    bm.faces.new((a[i], a[i + 1], b[i + 1], b[i]))
            bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
            o = add('RadiatorPanel', bm, M, smooth=True)
            s = o.modifiers.new('s', 'SOLIDIFY')
            s.thickness, s.offset = .010, 0
            bevel(o, .002, 2, 40)
        abox('RadiatorEndA', (x0 - .003, x0 + .001), (y0 + .004, y0 + h + .002), rng(.038, .108), M, .001)
        abox('RadiatorEndB', (x1 - .001, x1 + .003), (y0 + .004, y0 + h + .002), rng(.038, .108), M, .001)
        for i in range(round((x1 - x0) / .02)):
            a = x0 + .008 + i * .02
            if a < x1 - .012:
                abox('Grille', (a, a + .011), (y0 + h - .001, y0 + h + .0015), rng(.044, .100), M, 0)
        for a in (x0 + .15, x1 - .15):
            abox('Bracket', (a - .015, a + .015), (y0 + .03, y0 + h - .04), rng(0, .045), M, .002)
        # Valve and pipes at the end nearest the door
        chrome, d = self.M['steel'], .072
        vx = x1 + .045
        tube('ValveBody', [(x1, y0 + h - .035, z(d)), (vx + .004, y0 + h - .035, z(d))], .0095, chrome, smooth=False)
        head = [(.0, .0), (.017, .0), (.0195, .004), (.0195, .030), (.0175, .056), (.014, .062), (0, .063)]
        o = lathe('Thermostat', head, self.M['cap'], (0, 0, 0), 40)
        o.matrix_world = Matrix.Translation(B(vx + .004, y0 + h - .035, z(d))) @ Matrix.Rotation(math.radians(90), 4, 'Y')
        tube('PipeFlow', [(vx, y0 + h - .035, z(d)), (vx, .0, z(d))], .0075, self.M['pipe'], smooth=False)
        tube('PipeReturn', [(x1, y0 + .035, z(d)), (vx + .04, y0 + .035, z(d)), (vx + .04, .0, z(d))], .0075, self.M['pipe'], smooth=False)
        for a in (vx, vx + .04):
            lathe('PipeCollar', [(.0076, .006), (.017, .005), (.019, .0), (.0076, 0)], self.M['cap'], (a, .001, z(d)), 32)

    def smoke_alarm(self, x, side, y):
        """On the slope, where the ceiling is `y` high."""
        sg = 1 if side == 'S' else -1
        zc = sg * (self.ridge - y) / self.tan
        m = basis((x, y, zc), (sg, 0, 0), (0, self.sin, -sg * self.cos), (0, -self.cos, -sg * self.sin))
        if m.to_3x3().determinant() < 0:
            m = basis((x, y, zc), (-sg, 0, 0), (0, self.sin, -sg * self.cos), (0, -self.cos, -sg * self.sin))
        self.alarm(m)

    def alarm(self, m):
        o = lathe('SmokeAlarm', [(.0, .034), (.020, .034), (.022, .0325), (.036, .031), (.046, .026), (.049, .019), (.049, .015), (.052, .013), (.053, 0), (0, 0)], self.M['cap'])
        o.matrix_world = m
        self.disc('AlarmLed', (.028, 0, .031), .0016, .001, self.M['led']).matrix_world = m

    # --- Everything
    def build(self, door_angle=9., blinds=None, landing=None, hallway=None):
        """`landing` is a landing.Landing and `hallway` a hallway.Hallway: the
        rest of the house, instead of the little that shows from the bedroom."""
        self.door_angle, self.blinds = door_angle, blinds or {}
        p, t = self.part, self.part['t'] / 2
        self.room('Bedroom', 0, p['x'])
        self.room('Landing', p['x'], self.L)
        self.jacket(-.3 if landing else -1.)
        self.partition()
        self.floor(0, p['x'], 'Floor')
        self.floor(p['x'], self.L, 'FloorLanding', landing.holes if landing else ())
        self.skirting()
        self.door()
        for w in self.P['windows']:
            self.window(w)
        if landing:
            landing.build(self)
            hallway.build(self)
            return
        # The storage front, seen through the gap beside the door. The plan's
        # side wall stands inside the bedroom, so it starts at the partition.
        for s in self.P['storage']:
            z = sorted((s['zf'], s['zf'] + s['sg'] * .08))
            abox('StorageFront', (p['x'] + t, s['x1']), (0, self.ceil(s['zf']) + .02), z, self.M['paint'], .002)
