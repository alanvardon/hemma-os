"""Mesh helpers shared by the scene scripts. Everything takes app coordinates
(x east, y up, z south, metres) and converts to Blender (x, -z, y)."""
import math
from pathlib import Path

import bmesh
import bpy
from mathutils import Matrix, Vector


def need_textures():
    """Cycles paints a missing picture pink and carries on, which tints the
    whole room. A scene moved after saving loses its relative paths."""
    lost = [i.filepath for i in bpy.data.images if i.source == 'FILE' and not i.packed_file and not Path(bpy.path.abspath(i.filepath)).exists()]
    if lost:
        raise SystemExit(f'Error: {len(lost)} textures are missing, for example {lost[0]}. Save the scene where it will stay.')


def B(x, y, z):
    return Vector((x, -z, y))


def basis(origin, u, v, n):
    """Object matrix from app-space axes."""
    m = Matrix([B(*u), B(*v), B(*n)]).transposed().to_4x4()
    m.translation = B(*origin)
    return m


def add(name, bm, mat=None, matrix=None, smooth=False, coll=None):
    me = bpy.data.meshes.new(name)
    if smooth:
        for f in bm.faces:
            f.smooth = True
    bm.to_mesh(me)
    bm.free()
    o = bpy.data.objects.new(name, me)
    (coll or bpy.context.scene.collection).objects.link(o)
    for m in mat if isinstance(mat, (list, tuple)) else [mat]:
        if m:
            me.materials.append(m)
    if matrix:
        o.matrix_world = matrix
    return o


def bevel(o, width, segments=2, angle=30):
    m = o.modifiers.new('Bevel', 'BEVEL')
    m.width, m.segments, m.limit_method, m.angle_limit = width, segments, 'ANGLE', math.radians(angle)
    m.harden_normals = True
    for p in o.data.polygons:
        p.use_smooth = True
    return o


def box(name, lo, hi, mat, r=.002, matrix=None, seg=2):
    """Box between two corners in local (Blender) axes, with eased edges."""
    bm = bmesh.new()
    bmesh.ops.create_cube(bm, size=1)
    for v in bm.verts:
        v.co = Vector([lo[i] if v.co[i] < 0 else hi[i] for i in range(3)])
    uv_box(bm)
    o = add(name, bm, mat, matrix)
    return bevel(o, min(r, *(abs(hi[i] - lo[i]) * .45 for i in range(3))), seg) if r else o


def abox(name, x, y, z, mat, r=.002, seg=2):
    """Box from app-space ranges x, y, z."""
    return box(name, (x[0], -z[1], y[0]), (x[1], -z[0], y[1]), mat, r, seg=seg)


def uv_box(bm):
    """UVs in metres, projected along the dominant axis of each face."""
    uv = bm.loops.layers.uv.verify()
    bm.normal_update()
    for f in bm.faces:
        k = max(range(3), key=lambda i: abs(f.normal[i]))
        a, b = [(1, 2), (0, 2), (0, 1)][k]
        for l in f.loops:
            l[uv].uv = (l.vert.co[a], l.vert.co[b])


def ring(name, w, h, band, n0, n1, mat, r=.0015, matrix=None):
    """Mitred rectangular frame in the local XY plane, outer size w x h."""
    bm = bmesh.new()
    lo = []
    for n in (n0, n1):
        for q in (0, band):
            lo.append([bm.verts.new((sx * (w / 2 - q), sy * (h / 2 - q), n)) for sx, sy in ((-1, -1), (1, -1), (1, 1), (-1, 1))])
    a0, a1, b0, b1 = lo
    for i in range(4):
        j = (i + 1) % 4
        for q in ((a0[j], a0[i], a1[i], a1[j]), (b0[i], b0[j], b1[j], b1[i]), (a0[i], a0[j], b0[j], b0[i]), (a1[j], a1[i], b1[i], b1[j])):
            bm.faces.new(q)
    uv_box(bm)
    return bevel(add(name, bm, mat, matrix), r)


def sweep(name, profile, path, up, mat, closed=False, r=0):
    """Sweep a 2D profile (out, up) along an app-space polyline with mitred
    corners. `out` is to the right of travel, with `up` upwards."""
    P, up = [B(*p) for p in path], B(*up)
    bm = bmesh.new()
    uv = bm.loops.layers.uv.new('UV')
    n, rows, along = len(P), [], 0
    for i, p in enumerate(P):
        prev = P[i - 1] if i or closed else None
        nxt = P[(i + 1) % n] if i < n - 1 or closed else None
        d0 = (p - prev).normalized() if prev is not None else (nxt - p).normalized()
        d1 = (nxt - p).normalized() if nxt is not None else d0
        o0, o1 = d0.cross(up), d1.cross(up)
        out = (o0 + o1).normalized()
        out /= max(.2, out.dot(o0))
        if i:
            along += (p - prev).length
        rows.append(([bm.verts.new(p + out * a + up * b) for a, b in profile], along))
    if closed:
        rows.append((rows[0][0], along + (P[0] - P[-1]).length))
    for (ra, la), (rb, lb) in zip(rows, rows[1:]):
        t = 0
        for k in range(len(profile)):
            j = (k + 1) % len(profile)
            step = math.dist(profile[k], profile[j])
            f = bm.faces.new((ra[k], ra[j], rb[j], rb[k]))
            for l, c in zip(f.loops, ((la, t), (la, t + step), (lb, t + step), (lb, t))):
                l[uv].uv = c
            t += step
    if not closed:
        bm.faces.new(rows[0][0])
        bm.faces.new(list(reversed(rows[-1][0])))
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    o = add(name, bm, mat)
    return bevel(o, r) if r else o


def lathe(name, pts, mat, at=(0, 0, 0), seg=64, smooth=True):
    """Turn (radius, height) points about the vertical through app point `at`."""
    bm = bmesh.new()
    rows = [[bm.verts.new((r * math.cos(2 * math.pi * k / seg), r * math.sin(2 * math.pi * k / seg), h)) for k in range(seg)] if r > 1e-6
            else [bm.verts.new((0, 0, h))] for r, h in pts]
    for a, b in zip(rows, rows[1:]):
        for k in range(seg):
            j = (k + 1) % seg
            q = [a[k % len(a)], a[j % len(a)], b[j % len(b)], b[k % len(b)]]
            q = list(dict.fromkeys(q))
            if len(q) > 2:
                bm.faces.new(q)
    uv_box(bm)
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    o = add(name, bm, mat, Matrix.Translation(B(*at)), smooth)
    if smooth:
        o.data.set_sharp_from_angle(angle=math.radians(35))
    return o


def tube(name, pts, radius, mat, cyclic=False, smooth=True):
    """Round cable or pipe through app-space points."""
    c = bpy.data.curves.new(name, 'CURVE')
    c.dimensions, c.bevel_depth, c.bevel_resolution, c.resolution_u = '3D', radius, 5, 10
    s = c.splines.new('NURBS' if smooth else 'POLY')
    s.points.add(len(pts) - 1)
    for p, q in zip(s.points, pts):
        p.co = (*B(*q), 1)
    if smooth:
        s.use_endpoint_u, s.order_u = True, 4
    s.use_cyclic_u = cyclic
    o = bpy.data.objects.new(name, c)
    bpy.context.scene.collection.objects.link(o)
    c.materials.append(mat)
    return o


def grid(name, w, h, nx, ny, mat, matrix=None, fn=None):
    """Flat sheet in local XY, optionally displaced by fn(x, y) -> z."""
    bm = bmesh.new()
    uv = bm.loops.layers.uv.new('UV')
    vs = [[None] * (ny + 1) for _ in range(nx + 1)]
    for i in range(nx + 1):
        for j in range(ny + 1):
            x, y = w * (i / nx - .5), h * (j / ny - .5)
            vs[i][j] = bm.verts.new((x, y, fn(x, y) if fn else 0))
    for i in range(nx):
        for j in range(ny):
            f = bm.faces.new((vs[i][j], vs[i + 1][j], vs[i + 1][j + 1], vs[i][j + 1]))
            for l in f.loops:
                l[uv].uv = (l.vert.co.x + w / 2, l.vert.co.y + h / 2)
    return add(name, bm, mat, matrix, smooth=True)


SOUTH = 2.6  # of the outside wall round the lower floors


def portal(name, w, h, m):
    """A sampling hint for the sky before a window, not a light source."""
    p = bpy.data.lights.new(name, 'AREA')
    p.shape, p.size, p.size_y = 'RECTANGLE', w, h
    p.cycles.is_portal = True
    o = bpy.data.objects.new(name, p)
    bpy.context.scene.collection.objects.link(o)
    o.matrix_world = m
    return o


def ground_window(plan):
    """A window for the ground floor, x0, x1, y0, y1: the plan has none, but the
    room at the foot of the old stairs is lit by day. No place to stand shows it."""
    x = min(q['x'] - q['w'] / 2 for q in plan['below']['parts'] if q['kind'] == 'plane' and q['mat'] == 'floor' and q['y'] < plan['below']['y0'] - 1)
    foot = plan['oldStairs']['foot']
    return x + .45, x + 2.05, foot + .85, foot + 2.10


def hall_portal(plan):
    """Those before the hallway's window, and the ground floor's."""
    w, L = plan['below']['window'], plan['geo']['L']
    at = (L + .19, plan['below']['y0'] + w['sill'] + w['h'] / 2, w['z0'] + w['w'] / 2)
    x0, x1, y0, y1 = ground_window(plan)
    portal('GroundPortal', x1 - x0 + .04, y1 - y0 + .04, basis(((x0 + x1) / 2, (y0 + y1) / 2, SOUTH + .07), (1, 0, 0), (0, 1, 0), (0, 0, 1)))
    return portal('HallPortal', w['w'] + .04, w['h'] + .04, basis(at, (0, 0, -1), (0, 1, 0), (1, 0, 0)))
