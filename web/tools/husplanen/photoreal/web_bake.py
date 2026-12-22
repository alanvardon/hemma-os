"""Bake one light preset onto the parts prepared by web_export.py.

blender -b <preset.blend> -P web_bake.py -- <private-dir> <web.blend> [scale=1] [spp=128] [only=floor,room,...] [views=24] [raw=<dir>]

Writes <private-dir>/web/<preset>/: light-*.bin (shared-exponent HDR irradiance / pi),
light-verts.bin, probe.bin, outside.jpg, lut.bin and light.json.
"""
import json
import math
import sys
import tempfile
import time
from pathlib import Path

import bpy
import numpy as np

sys.path.insert(0, str(Path(__file__).parent))
import light  # noqa: E402
import views  # noqa: E402
from atlas import fill, grow, rgb9e5, surround  # noqa: E402
from kit import need_textures  # noqa: E402

root, parts, *extra = sys.argv[sys.argv.index('--') + 1:]
opt = dict(e.split('=') for e in extra)
root = Path(root).expanduser()
S = bpy.context.scene
preset = S['preset']
out = root / 'web' / preset
out.mkdir(parents=True, exist_ok=True)
scale, spp = float(opt.get('scale', 1)), int(opt.get('spp', 128))
only = opt['only'].split(',') if 'only' in opt else None
wanted = lambda k: only is None or k in only  # noqa: E731
info_file = out / 'light.json'
info = json.loads(info_file.read_text()) if info_file.exists() else {}
info.setdefault('atlases', {})
atlases = json.loads((root / 'web/scene.json').read_text())['atlases'] | {'rug': [1024, 704]}
tmp = Path(tempfile.mkdtemp())
plan = json.loads((root / 'build/attic.json').read_text())

# --- Swap the interior for the prepared parts; the outdoors and lights stay
OUTSIDE = ('Tree', 'Lawn', 'Neighbour', 'Chimney')
inside = [o for o in S.objects if o.type in ('MESH', 'CURVE') and not o.name.startswith(OUTSIDE)]
for o in inside:
    bpy.data.objects.remove(o)
with bpy.data.libraries.load(str(Path(parts).expanduser())) as (src, dst):
    dst.objects = src.objects
new = [o for o in dst.objects if o]
for o in new:
    S.collection.objects.link(o)
web = {o.name.split('.')[0][4:]: o for o in new if o.name.startswith('Web_')}

need_textures()
prefs = bpy.context.preferences.addons['cycles'].preferences
prefs.compute_device_type = 'METAL'
prefs.get_devices()
for d in prefs.devices:
    d.use = d.type == 'METAL'
S.render.engine = 'CYCLES'
C = S.cycles
C.device = 'GPU'
C.max_bounces, C.diffuse_bounces, C.glossy_bounces, C.transmission_bounces, C.transparent_max_bounces = 14, 8, 6, 12, 24
C.sample_clamp_indirect, C.caustics_reflective, C.caustics_refractive = 12, False, False
C.use_adaptive_sampling = False
S.render.use_persistent_data = True


def cycles_image(w, h, name):
    im = bpy.data.images.new(name, w, h, alpha=True, float_buffer=True)
    im.colorspace_settings.name = 'Linear Rec.709'
    return im


def get(im):
    a = np.empty(im.size[0] * im.size[1] * 4, 'f4')
    im.pixels.foreach_get(a)
    return a.reshape(im.size[1], im.size[0], 4)


def denoise(rgb, normal=None):
    """OpenImageDenoise, through the compositor."""
    h, w = rgb.shape[:2]

    def image(a):
        im = cycles_image(w, h, 'denoise')
        im.pixels.foreach_set(np.dstack([a, np.ones((h, w), 'f4')]).astype('f4').ravel())
        im.update()
        return im
    src = image(rgb)
    T = bpy.data.node_groups.new('Denoise', 'CompositorNodeTree')
    T.interface.new_socket('Image', in_out='OUTPUT', socket_type='NodeSocketColor')
    a, b, c = T.nodes.new('CompositorNodeImage'), T.nodes.new('CompositorNodeDenoise'), T.nodes.new('NodeGroupOutput')
    a.image = src
    T.links.new(a.outputs[0], b.inputs[0])
    guides = []
    if normal is not None:  # exact shapes: edges stay where they are
        for key, v in (('Albedo', np.ones_like(rgb)), ('Normal', normal)):
            guides.append(image(v))
            n = T.nodes.new('CompositorNodeImage')
            n.image = guides[-1]
            T.links.new(n.outputs[0], b.inputs[key])
    T.links.new(b.outputs[0], c.inputs[0])
    scene = bpy.data.scenes.new('Comp')
    scene.compositing_node_group = T
    cam = bpy.data.objects.new('c', bpy.data.cameras.new('c'))
    scene.collection.objects.link(cam)
    scene.camera, scene.render.engine, scene.cycles.samples = cam, 'CYCLES', 1
    scene.render.resolution_x, scene.render.resolution_y, scene.render.resolution_percentage = w, h, 100
    s = scene.render.image_settings
    s.file_format, s.color_depth = 'OPEN_EXR', '32'
    scene.render.filepath = str(tmp / 'dn.exr')
    bpy.ops.render.render(write_still=True, scene=scene.name)
    res = bpy.data.images.load(str(tmp / 'dn.exr'), check_existing=False)
    r = get(res)[..., :3].copy()
    for x in (res, src, *guides):
        bpy.data.images.remove(x)
    bpy.data.scenes.remove(scene)
    bpy.data.node_groups.remove(T)
    return r


def verts_light(o, spp):
    """Light per corner. At the corner itself lie cracks and contact lines, so
    each face is sampled a little inside every corner, and faces that meet
    smoothly share the result. What no picture shows is baked directly."""
    me = o.data
    n, k = len(me.loops), len(me.polygons)

    def read(data, key, size, kind='f4'):
        a = np.empty(len(data) * size, kind)
        data.foreach_get(key, a)
        return a.reshape(-1, size) if size > 1 else a

    vi, G = read(me.loops, 'vertex_index', 1, 'i4'), read(me.attributes['G'].data, 'value', 1, 'i4')
    co, N = read(me.vertices, 'co', 3)[vi], read(me.attributes['N'].data, 'vector', 3)
    TOTAL, start, slot = (read(me.polygons, x, 1, 'i4') for x in ('loop_total', 'loop_start', 'material_index'))
    face = np.repeat(np.arange(k), TOTAL)
    centre = read(me.polygons, 'center', 3)[face]
    through = np.array([json.loads(m['web']).get('through', 0) if m and 'web' in m else 0 for m in me.materials])[slot]
    white = bpy.data.materials.new('Sample')
    white.use_nodes = True
    white.node_tree.nodes['Principled BSDF'].inputs['Specular IOR Level'].default_value = 0

    P = co + (centre - co) * .22

    def sample(side, pick):  # pick: which faces
        n, k, total = len(pick_loops := np.nonzero(pick[face])[0]), int(pick.sum()), TOTAL[pick]
        start = np.cumsum(total) - total
        face_, co_, N_ = np.repeat(np.arange(k), total), P[pick_loops], N[pick_loops]
        s = bpy.data.meshes.new('Sample')
        s.vertices.add(n)
        s.loops.add(n)
        s.polygons.add(k)
        order = np.arange(n) if side > 0 else (start + total - 1)[face_] - (np.arange(n) - start[face_])
        s.vertices.foreach_set('co', (co_ + N_ * .0004 * side).astype('f4').ravel())
        s.loops.foreach_set('vertex_index', order.astype('i4'))
        s.polygons.foreach_set('loop_start', start)
        s.materials.append(white)
        s.update(calc_edges=True)
        s.shade_smooth()
        s.normals_split_custom_set_from_vertices((N_ * side).tolist())
        x = bpy.data.objects.new('Sample', s)
        S.collection.objects.link(x)
        for ray in ('camera', 'diffuse', 'glossy', 'transmission', 'volume_scatter', 'shadow'):
            setattr(x, 'visible_' + ray, False)
        c = s.color_attributes.new('Light', 'FLOAT_COLOR', 'POINT')
        s.color_attributes.active_color = c
        C.samples = spp * 6
        bake(x)
        a = read(c.data, 'color', 4)[:, :3].copy()
        bpy.data.objects.remove(x)
        return a

    rng = np.random.default_rng(3)
    size = read(me.polygons, 'area', 1)
    share = (size / TOTAL)[face].astype('f8')
    some = rng.choice(n, 6000, p=share / share.sum())
    kept = Path(opt['raw']).expanduser() / f'{preset}-verts.npz' if 'raw' in opt else None
    if kept and kept.exists():
        a, found = (np.load(kept)[x] for x in ('a', 'found'))
        return settle(a, found, G, vi, N, co, start, TOTAL, face)
    poses = views.choose(P[some], N[some], (plan['partitions'][0]['x'] - .05, plan['geo']['KZ'], plan['ceiling']['ridge'], plan['ceiling']['knee']), int(opt.get('views', 24)))
    a, found = views.gather(((m, views.photograph(m, spp, tmp, denoise)) for m in poses), P, N)
    glow = through > 0
    rest = np.bincount(face, ~found, k) > 0
    rest |= glow
    if rest.any():
        a[rest[face]] = np.where((found & ~glow[face])[rest[face]][:, None], a[rest[face]], sample(1, rest))
    if glow.any():  # a shade glows with the light behind it
        t = through[face][glow[face]][:, None]
        a[glow[face]] = a[glow[face]] * (1 - t) + sample(-1, glow) * t
    print(f'SEEN {found.mean():.3f} of the corners; {int(rest.sum())} faces baked directly', flush=True)
    if kept:
        np.savez(kept, a=a, found=found)
    return settle(a, found, G, vi, N, co, start, TOTAL, face)


def settle(a, found, G, vi, N, co, start, TOTAL, face):
    """One light for corners that share a direction, then smooth over the surface."""
    n = len(a)
    lum, m = a.max(1), int(G.max()) + 1
    top = np.zeros(m)
    np.maximum.at(top, G, lum)
    w = np.where(lum < .08 * top[G], 1e-6, 1.)  # a corner buried in the neighbouring part is dark
    mean = lambda x, q: np.stack([np.bincount(G, q * x[:, i], m) for i in range(3)], 1) / np.bincount(G, q, m)[:, None]  # noqa: E731
    w *= np.where(found, 1, .05)  # photographs are denoised, direct samples are not
    light, nor, at = mean(a, w), mean(N, np.ones(n)), mean(co, np.ones(n))
    trust = np.zeros(m)
    np.maximum.at(trust, G, found.astype('f8'))
    # Smooth over the surface: neighbours that face the same way and are about as bright
    nxt = np.where(np.arange(n) == (start + TOTAL - 1)[face], start[face], np.arange(n) + 1)
    e = [np.stack([G, G[nxt]], 1)]
    by = np.argsort(vi, kind='stable')
    e.append(np.stack([G[by[1:]], G[by[:-1]]], 1)[vi[by[1:]] == vi[by[:-1]]])
    e = np.unique(np.sort(np.concatenate(e), 1), axis=0)
    e = e[e[:, 0] != e[:, 1]]
    alike = np.clip((nor[e[:, 0]] * nor[e[:, 1]]).sum(1), 0, 1) ** 3
    length = np.linalg.norm(at[e[:, 0]] - at[e[:, 1]], axis=1)
    for _ in range(60):  # what no photograph shows takes its light from neighbours that one does
        tone = np.log(light.mean(1) + 1e-3)
        q = alike * np.exp(-((tone[e[:, 0]] - tone[e[:, 1]]) / 1.5) ** 2) / (length + .004)
        t, z = np.zeros_like(light), np.full(m, 1e-9)
        for i, j in ((0, 1), (1, 0)):
            p = q * (.03 + trust[e[:, j]])
            z += np.bincount(e[:, i], p, m)
            for c in range(3):
                t[:, c] += np.bincount(e[:, i], p * light[e[:, j], c], m)
        light = np.where(((trust == 0) & (z > 1e-6))[:, None], .3 * light + .7 * t / z[:, None], light)
    for step in range(12):
        q = alike * (1 if step < 2 else length < .007)  # finely modelled parts have closer corners
        tone = np.log(light.mean(1) + 1e-3)
        q = q * np.exp(-((tone[e[:, 0]] - tone[e[:, 1]]) / .4) ** 2)
        t, z = light.copy(), np.ones(m)
        for i, j in ((0, 1), (1, 0)):
            z += np.bincount(e[:, i], q, m)
            for c in range(3):
                t[:, c] += np.bincount(e[:, i], q * light[e[:, j], c], m)
        light = t / z[:, None]
    return light


def simplify(o):
    """Light only: no weave, no relief, no metal."""
    for i, s in enumerate(o.material_slots):
        m = s.material
        if not m or not m.node_tree:
            continue
        m = m.copy()
        s.material = m
        N, L = m.node_tree.nodes, m.node_tree.links
        for n in N:
            if n.bl_idname == 'ShaderNodeBsdfPrincipled':
                for l in list(n.inputs['Metallic'].links):
                    L.remove(l)
                n.inputs['Metallic'].default_value = 0
                for l in list(n.inputs['Normal'].links):
                    L.remove(l)


for o in web.values():
    simplify(o)


def bake(o, im=None):
    bpy.ops.object.select_all(action='DESELECT')
    o.select_set(True)
    bpy.context.view_layer.objects.active = o
    if im:
        o.data.uv_layers.active = o.data.uv_layers['L']
        for s in o.material_slots:
            N = s.material.node_tree.nodes
            n = N.get('BakeTarget') or N.new('ShaderNodeTexImage')
            n.name, n.image = 'BakeTarget', im
            N.active = n
    bpy.ops.object.bake(type='DIFFUSE', pass_filter={'DIRECT', 'INDIRECT'}, target='IMAGE_TEXTURES' if im else 'VERTEX_COLORS', margin=0, use_clear=True)


for g, (w, h) in atlases.items():
    if g not in web or not wanted(g):
        continue
    t = time.time()
    w, h = int(w * scale), int(h * scale)
    kept = Path(opt['raw']).expanduser() / f'{preset}-{g}.npy' if 'raw' in opt else None
    if kept and kept.exists():
        a = np.load(kept)
    else:
        im = cycles_image(w, h, 'light_' + g)
        C.samples = spp * (3 if g == 'room' else 1)  # bare walls hide nothing
        bake(web[g], im)
        a = get(im)
        if kept:
            np.save(kept, a)
    mask = a[..., 3] > .5
    if g == 'room':  # wall behind the skirting or beyond a partition: its darkness must not seep out
        mask &= a[..., :3].max(-1) > .003 * a[..., :3][mask].mean()
    if g not in ('floor', 'rug'):  # border texels see half a neighbour: use the light just inside
        m = np.pad(mask, 1)
        mask = m[1:-1, 1:-1] & m[:-2, 1:-1] & m[2:, 1:-1] & m[1:-1, :-2] & m[1:-1, 2:]
    raw = a[..., :3]
    raw = np.where(mask[..., None], raw, surround(raw, mask))
    # Told that a wall is flat and plain, the denoiser cannot take noise for texture
    a = np.maximum(denoise(raw, np.broadcast_to(np.float32([0, 0, 1]), raw.shape) if g == 'room' else None), 0)
    (out / f'light-{g}.bin').write_bytes(rgb9e5(fill(*grow(a, mask, 8))).tobytes())
    info['atlases'][g] = [w, h]
    print(f'BAKED {g} {w}x{h} filled {mask.mean():.2f} mean {a[mask].mean():.3f} raw {raw[mask].mean():.3f} {time.time() - t:.0f} s', flush=True)
for g in [g for g in info['atlases'] if g not in atlases]:  # from an earlier export
    del info['atlases'][g]
    (out / f'light-{g}.bin').unlink(missing_ok=True)

if wanted('verts') and 'verts' in web:
    t = time.time()
    a = verts_light(web['verts'], spp)
    (out / 'light-verts.bin').write_bytes(a.astype('<f2').tobytes())
    print(f'BAKED verts {len(a)} mean {a.mean():.3f} {time.time() - t:.0f} s', flush=True)


def panorama(w, at, samples, name):
    cam = bpy.data.cameras.new(name)
    cam.type, cam.panorama_type, cam.clip_start, cam.clip_end = 'PANO', 'EQUIRECTANGULAR', .02, 500
    o = bpy.data.objects.new(name, cam)
    S.collection.objects.link(o)
    o.location = (at[0], -at[2], at[1])
    o.rotation_euler = (math.pi / 2, 0, math.pi / 2)
    S.camera = o
    r = S.render
    r.resolution_x, r.resolution_y, r.resolution_percentage = w, w // 2, 100
    r.image_settings.file_format, r.image_settings.color_depth = 'OPEN_EXR', '32'
    r.filepath = str(tmp / f'{name}.exr')
    C.samples, C.use_adaptive_sampling, C.adaptive_threshold = samples, True, .02
    C.use_denoising, C.denoiser, C.denoising_input_passes = True, 'OPENIMAGEDENOISE', 'RGB_ALBEDO_NORMAL'
    bpy.ops.render.render(write_still=True)
    im = bpy.data.images.load(str(tmp / f'{name}.exr'), check_existing=False)
    a = get(im)[..., :3].copy()
    bpy.data.images.remove(im)
    return a


if wanted('probe'):
    t = time.time()
    at = (2.75, 1.45, 0.)
    a = panorama(1024, at, max(64, spp), 'probe')
    (out / 'probe.bin').write_bytes(rgb9e5(np.minimum(a, 400)).tobytes())
    info['probe'] = dict(size=[1024, 512], at=at)
    print(f'PROBE {time.time() - t:.0f} s', flush=True)

if wanted('lut'):
    # Blender's own view transform, exposure and white balance as a table
    n, lo, hi = 48, -14., 6.
    ax = 2.0 ** (lo + (hi - lo) * np.arange(n) / (n - 1))
    ax[0] = 0
    b, g, r = np.meshgrid(ax, ax, ax, indexing='ij')
    v = np.stack([r, g, b, np.ones_like(r)], -1).reshape(n * n, n, 4)
    im = cycles_image(n, n * n, 'lut')
    im.pixels.foreach_set(v.astype('f4').ravel())
    im.update()
    f = S.render.image_settings
    f.file_format, f.color_mode, f.color_depth = 'TIFF', 'RGB', '16'
    ev = S.view_settings.exposure
    S.view_settings.exposure = 0  # exposure is applied before the table, so it can be adjusted
    im.save_render(str(tmp / 'lut.tif'), scene=S)
    S.view_settings.exposure = ev
    q = bpy.data.images.load(str(tmp / 'lut.tif'), check_existing=False)
    q.colorspace_settings.name = 'Non-Color'
    a = get(q).copy()
    a[..., 3] = 1
    (out / 'lut.bin').write_bytes(a.astype('<f2').tobytes())
    info['lut'] = dict(size=n, lo=lo, hi=hi, exposure=ev, cameras=light.CAMERAS)
    print('LUT', a[..., :3].min(), a[..., :3].max(), flush=True)

if wanted('outside'):
    t = time.time()
    for o in [o for o in S.objects if o.type == 'MESH' and not o.name.startswith(OUTSIDE)]:
        o.hide_render = True
    w = int(6144 * min(1, scale * 1.0001))
    a = panorama(w, (2.4, 1.6, 0.), 48, 'outside')
    top = float(max(1e-4, np.percentile(a.max(-1), 99.0) * 1.3))
    x = np.clip(a / top, 0, 1)
    x = np.where(x <= .0031308, x * 12.92, 1.055 * x ** (1 / 2.4) - .055)
    im = bpy.data.images.new('o', w, w // 2, alpha=False)
    im.colorspace_settings.name = 'Non-Color'
    im.pixels.foreach_set(np.dstack([x, np.ones(x.shape[:2])]).astype('f4').ravel())
    im.file_format, im.filepath_raw = 'JPEG', str(out / 'outside.jpg')
    im.save(quality=94)
    info['outside'] = dict(top=top)
    print(f'OUTSIDE top {top:.2f} {time.time() - t:.0f} s', flush=True)

info_file.write_text(json.dumps(info, indent=1) + '\n')
