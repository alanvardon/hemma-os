"""Light for furniture, read from cleaned pictures.

Raw samples at a mesh's corners are far too noisy, and Blender's denoiser works
on pictures. So photograph the furniture from chosen spots, denoise the light
in each picture, and let every corner look itself up wherever it was seen.
"""
import math
import random
import struct
import time

import bpy
import numpy as np
from mathutils import Matrix, Vector

W, H, FOV = 1280, 960, math.radians(82)
LENS = W / 2 / math.tan(FOV / 2)  # focal length in pixels


def read_exr(path):
    """An uncompressed, single-part float EXR as {channel: h x w}."""
    b = path.read_bytes()
    at, head = 8, {}

    def word():
        nonlocal at
        end = b.index(b'\0', at)
        s, at = b[at:end].decode(), end + 1
        return s
    while name := word():
        word()
        size = struct.unpack_from('<i', b, at)[0]
        head[name] = b[at + 4:at + 4 + size]
        at += 4 + size
    assert head['compression'] == b'\0', 'expected an uncompressed file'
    names, c = [], head['channels']
    i = 0
    while c[i]:
        end = c.index(b'\0', i)
        assert c[end + 1:end + 5] == b'\2\0\0\0', 'expected 32-bit float'
        names.append(c[i:end].decode())
        i = end + 17
    x0, y0, x1, y1 = struct.unpack('<4i', head['dataWindow'])
    w, h = x1 - x0 + 1, y1 - y0 + 1
    line = np.dtype([('y', '<i4'), ('n', '<i4'), ('v', '<f4', (len(names), w))])
    a = np.frombuffer(b, line, h, at + 8 * h)
    v = a['v'][np.argsort(a['y'])]
    return {n: v[:, k] for k, n in enumerate(names)}


def pose(eye, to):
    m = (to - eye).to_track_quat('-Z', 'Y').to_matrix().to_4x4()
    return Matrix.Translation(eye) @ m


def project(m, p):
    """Pixel coordinates (row 0 at the top) and depth of world points."""
    q = (p - np.array(m.translation)) @ np.array(m.to_3x3())
    z = np.maximum(-q[:, 2], 1e-6)
    return W / 2 + LENS * q[:, 0] / z, H / 2 - LENS * q[:, 1] / z, -q[:, 2]


def under(start, end, low, kz, ridge, knee):
    """App-space points between two walls and below the sloping ceiling."""
    rnd = random.Random(7)
    for _ in range(4000):
        x, y, z = rnd.uniform(start + .1, end - .08), rnd.uniform(low + .07, 2.1), rnd.uniform(-kz + .07, kz - .07)
        if y <= ridge - (ridge - knee) * abs(z) / kz - .07:
            yield x, y, z


def choose(points, normals, spots, count, stands=lambda y: y > .9):
    """Pick viewpoints from app-space `spots`, greedily: each adds the most
    surface not yet seen well. `stands` tells the heights of a person's eyes."""
    scene, dg = bpy.context.scene, bpy.context.evaluated_depsgraph_get()
    eyes = []
    for x, y, z in spots:
        e = Vector((x, -z, y))
        if all(not (r := scene.ray_cast(dg, e, d))[0] or (r[1] - e).length > .09 for d in map(Vector, ((1, 0, 0), (-1, 0, 0), (0, 1, 0), (0, -1, 0), (0, 0, 1), (0, 0, -1)))):
            eyes.append(e)
        if len(eyes) == 150:
            break
    q = np.zeros((len(eyes), len(points)), 'f4')
    for i, e in enumerate(eyes):
        d = np.array(e) - points
        r = np.linalg.norm(d, axis=1)
        cos = (d * normals).sum(1) / r
        for k in np.nonzero(cos > .12)[0]:
            s = Vector(points[k] + normals[k] * .002)
            v = e - s
            if not scene.ray_cast(dg, s, v.normalized(), distance=v.length)[0]:
                q[i, k] = min(1.2, cos[k] / r[k] ** 2)
    aims = [Vector((math.cos(a) * math.cos(t), math.sin(a) * math.cos(t), math.sin(t))) for t in (-1.0, -.45, .1, .6) for a in np.arange(10) * math.tau / 10]
    poses = [(i, pose(e, e + a)) for i, e in enumerate(eyes) for a in aims]
    see = []
    for i, m in poses:
        u, v, z = project(m, points)
        see.append(np.where((z > 0) & (u > 4) & (u < W - 4) & (v > 4) & (v < H - 4), q[i], 0))
    see, best, out = np.array(see), np.zeros(len(points)), []
    # Undersides matter less than what a person walking about has before them
    matter = np.where((q[[stands(e.z) for e in eyes]] > 0).any(0), 1, .12)
    for turn in range(count):
        gain = (np.maximum(see - best, 0) * matter).sum(1)
        k = int(gain.argmax())
        out.append(poses[k][1])
        best = np.maximum(best, see[k])
        if turn % 8 == 7:
            print(f'VIEWS {turn + 1}: {np.mean(best > .05):.3f} seen, {np.mean(best[matter == 1] > .05):.3f} of what a person sees', flush=True)
    print(f'VIEWS from {len(eyes)} spots; {np.mean(q.max(0) > .05):.3f} of the surface can be seen', flush=True)
    return out


def photograph(m, spp, tmp, denoise):
    """Diffuse light, position and normal, one exact surface point per pixel."""
    S, C = bpy.context.scene, bpy.context.scene.cycles
    cam = bpy.data.objects.new('View', bpy.data.cameras.new('View'))
    S.collection.objects.link(cam)
    cam.data.sensor_width, cam.data.lens, cam.data.clip_start = 36, 36 * LENS / W, .01
    cam.matrix_world, S.camera = m, cam
    L, R = S.view_layers[0], S.render
    L.use_pass_diffuse_direct = L.use_pass_diffuse_indirect = L.use_pass_position = L.use_pass_normal = True
    R.resolution_x, R.resolution_y, R.resolution_percentage = W, H, 100
    if hasattr(R.image_settings, 'media_type'):
        R.image_settings.media_type = 'MULTI_LAYER_IMAGE'
    R.image_settings.file_format, R.image_settings.color_depth, R.image_settings.exr_codec = 'OPEN_EXR_MULTILAYER', '32', 'NONE'
    if hasattr(R.image_settings, 'use_exr_interleave'):
        R.image_settings.use_exr_interleave = True
    old = C.pixel_filter_type, C.filter_width, C.use_denoising
    C.pixel_filter_type, C.use_denoising, C.samples = 'BOX', False, spp
    C.filter_width = .01  # no blending across edges
    f = tmp / 'view.exr'
    t = time.time()
    R.filepath = str(f)
    bpy.ops.render.render(write_still=True)
    C.pixel_filter_type, C.filter_width, C.use_denoising = old
    if hasattr(R.image_settings, 'media_type'):  # as whoever renders next expects it
        R.image_settings.media_type = 'IMAGE'
    x = read_exr(f)
    bpy.data.objects.remove(cam)
    take = lambda key, axes: np.stack([next(v for n, v in x.items() if f'.{key}.' in n and n.endswith('.' + a)) for a in axes], -1)  # noqa: E731
    first = lambda *keys: next(k for k in keys if any(f'.{k}.' in n for n in x))  # noqa: E731
    light = sum(take(first(*k), 'RGB') for k in (('Diffuse Direct', 'DiffDir'), ('Diffuse Indirect', 'DiffInd')))
    pos, nor = take('Position', 'XYZ'), take('Normal', 'XYZ')
    # Pictures are stored top row first; Blender's images are not
    light = np.maximum(denoise(light[::-1], nor[::-1])[::-1], 0)
    nor = np.where(smeared(light.max(2), pos, nor, np.array(m.translation))[..., None], 0, nor)  # `gather` passes these by
    print(f'VIEW {time.time() - t:.0f} s', flush=True)
    return light, pos, nor


def smeared(lum, pos, nor, eye):
    """Pixels beside something else that is far brighter. Denoising spreads a
    little of a sunlit post on to the wall behind it."""
    foot = np.linalg.norm(pos - eye, axis=2) / LENS
    bad = np.zeros(lum.shape, bool)
    for dy in range(-2, 3):
        for dx in range(-2, 3):
            if not (dx or dy):
                continue
            here = (slice(max(0, -dy), H - max(0, dy)), slice(max(0, -dx), W - max(0, dx)))
            there = (slice(max(0, dy), H - max(0, -dy)), slice(max(0, dx), W - max(0, -dx)))
            i = np.nonzero(lum[there] > 1.6 * lum[here] + .02)
            if not len(i[0]):
                continue
            n, off = nor[here][i], pos[there][i] - pos[here][i]
            other = (np.abs((off * n).sum(1)) > .008 + 2 * foot[here][i]) | ((nor[there][i] * n).sum(1) < .7)
            bad[here][i[0][other], i[1][other]] = True
    return bad


def gather(shots, P, N):
    """Average, over the pictures, of the pixels showing each point."""
    light, total = np.zeros((len(P), 3), 'f8'), np.zeros(len(P), 'f8')
    for m, (col, pos, nor) in shots:
        u, v, z = project(m, P)
        d = np.array(m.translation) - P
        r = np.linalg.norm(d, axis=1)
        cos = (d * N).sum(1) / r
        i = np.nonzero((z > .02) & (cos > .1) & (u > 2) & (u < W - 2) & (v > 2) & (v < H - 2))[0]
        foot = r[i] / LENS  # one pixel, in metres
        x, y = np.floor(u[i]).astype(int), np.floor(v[i]).astype(int)
        s, w = np.zeros((len(i), 3)), np.zeros(len(i))
        for dy in (-1, 0, 1):
            for dx in (-1, 0, 1):
                a, b = y + dy, x + dx
                e = pos[a, b] - P[i]
                k = np.exp(-(e * e).sum(1) / (1.3 * foot / np.maximum(cos[i], .3)) ** 2)
                k *= (np.abs((e * N[i]).sum(1)) < .0012 + .3 * foot) & ((nor[a, b] * N[i]).sum(1) > .75)
                s += col[a, b] * k[:, None]
                w += k
        ok = w > .05
        q = np.where(ok, cos[i] ** 2 / r[i] ** 2, 0) / np.maximum(w, 1e-9)
        light[i] += s * q[:, None]
        total[i] += np.where(ok, cos[i] ** 2 / r[i] ** 2, 0)
    return light / np.maximum(total, 1e-12)[:, None], total > 0
