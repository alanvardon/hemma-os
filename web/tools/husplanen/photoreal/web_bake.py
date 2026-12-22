"""Bake one light preset onto the parts prepared by web_export.py.

blender -b <preset.blend> -P web_bake.py -- <private-dir> <web.blend> [scale=1] [spp=128] [only=floor,room,...]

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


def fill(rgb, mask):
    """Push-pull: extend charts into the empty space between them."""
    levels, a, m = [], rgb * mask[..., None], mask.astype('f4')
    while min(m.shape) > 1:
        levels.append((a, m))
        h, w = (m.shape[0] + 1) // 2, (m.shape[1] + 1) // 2
        A, M = np.zeros((h, w, 3), 'f4'), np.zeros((h, w), 'f4')
        for i in (0, 1):
            for j in (0, 1):
                s, t = a[i::2, j::2], m[i::2, j::2]
                A[:s.shape[0], :s.shape[1]] += s
                M[:t.shape[0], :t.shape[1]] += t
        k = np.maximum(M, 1e-6)[..., None]
        a, m = np.where(M[..., None] > 0, A / k, 0), (M > 0).astype('f4')
    for fa, fm in reversed(levels):
        up = a.repeat(2, 0).repeat(2, 1)
        up = np.pad(up, ((1, 1), (1, 1), (0, 0)), 'edge')  # blurred, or its blocks survive as edges
        up = (up[:-2] + 2 * up[1:-1] + up[2:]) / 4
        up = ((up[:, :-2] + 2 * up[:, 1:-1] + up[:, 2:]) / 4)[:fa.shape[0], :fa.shape[1]]
        a = np.where(fm[..., None] > 0, fa, up)
    return a


def denoise(rgb):
    """OpenImageDenoise, through the compositor."""
    h, w = rgb.shape[:2]
    src = cycles_image(w, h, 'denoise')
    src.pixels.foreach_set(np.dstack([rgb, np.ones((h, w), 'f4')]).astype('f4').ravel())
    src.update()
    T = bpy.data.node_groups.new('Denoise', 'CompositorNodeTree')
    T.interface.new_socket('Image', in_out='OUTPUT', socket_type='NodeSocketColor')
    a, b, c = T.nodes.new('CompositorNodeImage'), T.nodes.new('CompositorNodeDenoise'), T.nodes.new('NodeGroupOutput')
    a.image = src
    T.links.new(a.outputs[0], b.inputs[0])
    T.links.new(b.outputs[0], c.inputs[0])
    scene = bpy.data.scenes.new('Comp')
    scene.compositing_node_group = T
    cam = bpy.data.objects.new('c', bpy.data.cameras.new('c'))
    scene.collection.objects.link(cam)
    scene.camera, scene.render.engine, scene.cycles.samples = cam, 'CYCLES', 1
    scene.render.resolution_x, scene.render.resolution_y, scene.render.resolution_percentage = w, h, 100
    im = scene.render.image_settings
    im.file_format, im.color_depth = 'OPEN_EXR', '32'
    scene.render.filepath = str(tmp / 'dn.exr')
    bpy.ops.render.render(write_still=True, scene=scene.name)
    res = bpy.data.images.load(str(tmp / 'dn.exr'), check_existing=False)
    r = get(res)[..., :3].copy()
    for x in (res, src):
        bpy.data.images.remove(x)
    bpy.data.scenes.remove(scene)
    bpy.data.node_groups.remove(T)
    return r


def box(a, mask, r):
    """Mean over up to 2r+1 texels along each row, never crossing a chart's edge."""
    h, w = mask.shape
    edge = np.arange(w)[None].repeat(h, 0)
    lo = np.maximum.accumulate(np.where(mask, 0, edge + 1), 1)
    hi = np.minimum.accumulate(np.where(mask, w, edge)[:, ::-1], 1)[:, ::-1]
    a0, a1 = np.maximum(edge - r, lo), np.maximum(np.minimum(edge + r + 1, hi), lo)
    k = np.minimum(edge - a0, a1 - 1 - edge)  # symmetric, so gradients survive at the ends
    a0, a1 = edge - np.maximum(k, 0), edge + np.maximum(k, 0) + 1
    c = np.concatenate([np.zeros((h, 1, 3)), np.cumsum(a.astype('f8') * mask[..., None], 1)], 1)
    rows = np.arange(h)[:, None]
    return np.where(mask[..., None], (c[rows, a1] - c[rows, a0]) / (a1 - a0)[..., None], a).astype('f4')


def relax(o, a, steps):
    """Average each vertex with its neighbours that face the same way."""
    me = o.data
    e, n = np.empty(len(me.edges) * 2, 'i4'), np.empty(len(me.vertices) * 3, 'f4')
    me.edges.foreach_get('vertices', e)
    me.vertex_normals.foreach_get('vector', n)
    e, n = e.reshape(-1, 2), n.reshape(-1, 3)
    k = np.clip((n[e[:, 0]] * n[e[:, 1]]).sum(1), 0, 1) ** 2
    for _ in range(steps):
        t, w = a.copy(), np.ones(len(a))
        for i, j in ((0, 1), (1, 0)):
            w += np.bincount(e[:, i], k, len(a))
            for c in range(3):
                t[:, c] += np.bincount(e[:, i], k * a[e[:, j], c], len(a))
        a = t / w[:, None]
    return a


def rgb9e5(a):
    a = np.clip(a, 0, 65408).astype('f8')
    m = np.maximum(a.max(-1), 1e-9)
    e = np.maximum(-16, np.floor(np.log2(m))) + 16
    d = 2.0 ** (e - 24)
    over = np.floor(m / d + .5) == 512
    e, d = e + over, d * (1 + over)
    q = np.floor(a / d[..., None] + .5).astype('u4')
    return (q[..., 0] | q[..., 1] << 9 | q[..., 2] << 18 | e.astype('u4') << 27).astype('<u4')


def simplify(o):
    """Light only: no weave, no metal. The plaster's slow unevenness stays."""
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
                if not m.name.startswith('WallPaint'):
                    for l in list(n.inputs['Normal'].links):
                        L.remove(l)
            elif n.bl_idname == 'ShaderNodeBump' and n.inputs['Distance'].default_value < .001:
                n.inputs['Distance'].default_value = 0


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
    im = cycles_image(w, h, 'light_' + g)
    C.samples = spp * (4 if g == 'trim' else 1)
    bake(web[g], im)
    a = get(im)
    mask = a[..., 3] > .5
    if g not in ('trim', 'floor', 'rug'):  # border texels see half a neighbour: use the light just inside
        m = np.pad(mask, 1)
        mask = m[1:-1, 1:-1] & m[:-2, 1:-1] & m[2:, 1:-1] & m[1:-1, :-2] & m[1:-1, 2:]
    a = fill(a[..., :3], mask)
    raw = a
    if g == 'trim':  # neighbouring slivers are unrelated; a denoiser would mix them
        a = box(box(a, mask, 7), mask, 5)
        a = fill(box(a.transpose(1, 0, 2), mask.T, 1).transpose(1, 0, 2), mask)
    else:
        a = np.maximum(denoise(a), 0)
    (out / f'light-{g}.bin').write_bytes(rgb9e5(fill(a, mask)).tobytes())
    info['atlases'][g] = [w, h]
    print(f'BAKED {g} {w}x{h} filled {mask.mean():.2f} mean {a[mask].mean():.3f} raw {raw[mask].mean():.3f} {time.time() - t:.0f} s', flush=True)

if wanted('verts') and 'verts' in web:
    t = time.time()
    o = web['verts']
    c = o.data.color_attributes.new('Light', 'FLOAT_COLOR', 'POINT')
    o.data.color_attributes.active_color = c
    C.samples = spp * 4
    bake(o)
    a = np.empty(len(c.data) * 4, 'f4')
    c.data.foreach_get('color', a)
    (out / 'light-verts.bin').write_bytes(relax(o, a.reshape(-1, 4)[:, :3], 10).astype('<f2').tobytes())
    print(f'BAKED verts {len(c.data)} mean {a.reshape(-1, 4)[:, :3].mean():.3f} {time.time() - t:.0f} s', flush=True)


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
