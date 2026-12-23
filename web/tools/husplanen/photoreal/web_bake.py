"""Bake one light preset onto the parts prepared by web_export.py.

blender -b <preset.blend> -P web_bake.py -- <private-dir> <web.blend> [scale=1] [spp=128] [only=floor,room,...] [views=24] [raw=<dir>] [zone=landing|hallway] [plan=attic.json] [cpu=<threads>]

Writes <private-dir>/web/<preset>/: light-*.bin (shared-exponent HDR irradiance / pi),
light-verts.bin, probe.bin, outside.jpg, lut.bin and light.json. The landing and the hallway
go to web/<zone>/<preset>/ and share the bedroom's colour table; the hallway's window has its
own view outside.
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
import places  # noqa: E402
import views  # noqa: E402
from atlas import fill, grow, rgb9e5, surround  # noqa: E402
from kit import hall_portal, need_textures  # noqa: E402
from materials import Library  # noqa: E402

root, parts, *extra = sys.argv[sys.argv.index('--') + 1:]
opt = dict(e.split('=') for e in extra)
root = Path(root).expanduser()
S = bpy.context.scene
preset = S['preset']
zone = opt.get('zone', '')
out = root / 'web' / zone / preset
out.mkdir(parents=True, exist_ok=True)
scale, spp = float(opt.get('scale', 1)), int(opt.get('spp', 128))
only = opt['only'].split(',') if 'only' in opt else None
wanted = lambda k: (only is None or k in only) and not (zone and k == 'lut' or zone == 'landing' and k == 'outside')  # noqa: E731
info_file = out / 'light.json'
info = json.loads(info_file.read_text()) if info_file.exists() else {}
info.setdefault('atlases', {})
atlases = json.loads((root / 'web' / zone / 'scene.json').read_text())['atlases'] | ({} if zone else {'rug': [1024, 704]})
tmp = Path(tempfile.mkdtemp())
plan = json.loads((root / 'build' / opt.get('plan', 'attic.json')).read_text())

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
if zone == 'hallway' and 'HallPortal' not in S.objects:  # the scene that lends its light may have been built without one
    hall_portal(plan)

need_textures()
prefs = bpy.context.preferences.addons['cycles'].preferences
prefs.compute_device_type = 'METAL'
prefs.get_devices()
for d in prefs.devices:
    d.use = d.type == 'METAL'
S.render.engine = 'CYCLES'
C = S.cycles
C.device = 'CPU' if 'cpu' in opt else 'GPU'
if 'cpu' in opt:  # a draft beside other work
    S.render.threads_mode, S.render.threads = 'FIXED', int(opt['cpu'])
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


def read(data, key, size, kind='f4'):
    a = np.empty(len(data) * size, kind)
    data.foreach_get(key, a)
    return a.reshape(-1, size) if size > 1 else a


class Corners:
    """The corners of a mesh. At the corner itself lie cracks and contact lines,
    so each face is sampled a little inside every corner."""

    def __init__(self, me):
        self.vi = read(me.loops, 'vertex_index', 1, 'i4')
        nor = me.attributes['N'].data if 'N' in me.attributes else me.corner_normals  # a part that is only there to give light
        self.co, self.N = read(me.vertices, 'co', 3)[self.vi], read(nor, 'vector', 3)
        self.total, self.start, slot = (read(me.polygons, x, 1, 'i4') for x in ('loop_total', 'loop_start', 'material_index'))
        self.face = np.repeat(np.arange(len(me.polygons)), self.total)
        self.P = self.co + (read(me.polygons, 'center', 3)[self.face] - self.co) * .22
        self.through = np.array([json.loads(m['web']).get('through', 0) if m and 'web' in m else 0 for m in me.materials])[slot]

    def sample(self, side, pick, spp):
        """Light just in front of (or behind) the picked faces, straight from Cycles."""
        k, total = int(pick.sum()), self.total[pick]
        loops = pick[self.face]
        n, start = int(loops.sum()), np.cumsum(total) - total
        face, P, N = np.repeat(np.arange(k), total), self.P[loops], self.N[loops]
        s = bpy.data.meshes.new('Sample')
        s.vertices.add(n)
        s.loops.add(n)
        s.polygons.add(k)
        order = np.arange(n) if side > 0 else (start + total - 1)[face] - (np.arange(n) - start[face])
        s.vertices.foreach_set('co', (P + N * .0004 * side).astype('f4').ravel())
        s.loops.foreach_set('vertex_index', order.astype('i4'))
        s.polygons.foreach_set('loop_start', start)
        white = bpy.data.materials.new('Sample')
        white.use_nodes = True
        white.node_tree.nodes['Principled BSDF'].inputs['Specular IOR Level'].default_value = 0
        s.materials.append(white)
        s.update(calc_edges=True)
        s.shade_smooth()
        s.normals_split_custom_set_from_vertices((N * side).tolist())
        x = bpy.data.objects.new('Sample', s)
        S.collection.objects.link(x)
        for ray in ('camera', 'diffuse', 'glossy', 'transmission', 'volume_scatter', 'shadow'):
            setattr(x, 'visible_' + ray, False)
        c = s.color_attributes.new('Light', 'FLOAT_COLOR', 'POINT')
        s.color_attributes.active_color = c
        C.samples = spp
        bake(x)
        a = read(c.data, 'color', 4)[:, :3].copy()
        bpy.data.objects.remove(x)
        return a


def shades_shine(o):
    """A path finds the light behind a lampshade only if it happens upon the
    shade, which leaves a dark room grainy. Make the shade itself a lamp, as
    bright as what it lets through: Cycles aims at lamps."""
    me = o.data
    c = Corners(me)
    pick = np.isin(read(me.polygons, 'material_index', 1, 'i4'), [i for i, m in enumerate(me.materials) if m and m.name.startswith('LampShade')])
    a = np.zeros((len(me.loops), 4), 'f4')
    a[pick[c.face], :3] = c.sample(-1, pick, 512)
    me.color_attributes.new('Glow', 'FLOAT_COLOR', 'CORNER').data.foreach_set('color', a.ravel())
    for m in {m for m in me.materials if m and m.name.startswith('LampShade') and 'shines' not in m}:  # lamps may share one
        m['shines'], T = True, m.node_tree
        t = next(n for n in T.nodes if n.bl_idname == 'ShaderNodeBsdfTranslucent')
        glow, tint, out, lamp = (T.nodes.new('ShaderNode' + k) for k in ('VertexColor', 'VectorMath', 'NewGeometry', 'Emission'))
        glow.layer_name, tint.operation = 'Glow', 'MULTIPLY'
        T.links.new(glow.outputs[0], tint.inputs[0])
        T.links.new(t.inputs[0].links[0].from_socket, tint.inputs[1])
        T.links.new(tint.outputs[0], lamp.inputs[0])
        front = T.nodes.new('ShaderNodeMath')
        front.operation, front.inputs[0].default_value = 'SUBTRACT', 1
        T.links.new(out.outputs['Backfacing'], front.inputs[1])
        T.links.new(front.outputs[0], lamp.inputs[1])
        T.links.new(lamp.outputs[0], t.outputs[0].links[0].to_socket)
        m.cycles.emission_sampling = 'FRONT'
    print(f'SHADES {int(pick.sum())} faces, {a[pick[c.face], :3].mean():.2f} behind them', flush=True)


def verts_light(o, spp):
    """Light per corner. Faces that meet smoothly share the result. What no
    picture shows is baked directly."""
    me = o.data
    n, k, C_ = len(me.loops), len(me.polygons), Corners(me)
    G, P, N, face, through = read(me.attributes['G'].data, 'value', 1, 'i4'), C_.P, C_.N, C_.face, C_.through
    like = G, C_.vi, N, C_.co, C_.start, C_.total, face
    sample = lambda side, pick: C_.sample(side, pick, spp * 6)  # noqa: E731

    rng = np.random.default_rng(3)
    size = read(me.polygons, 'area', 1)
    share = (size / C_.total)[face].astype('f8')
    some = rng.choice(n, 6000, p=share / share.sum())
    kept = Path(opt['raw']).expanduser() / f'{preset}-verts.npz' if 'raw' in opt else None
    if kept and kept.exists():
        a, found = (np.load(kept)[x] for x in ('a', 'found'))
        return settle(a, found, *like)
    known = Path(opt['known']).expanduser() / f'{preset}-corners.npz' if 'known' in opt else None
    if known and known.exists():  # a part or two changed: only what is new needs light
        old = np.load(known)
        a, found, new = carry(old, P, N, n)
        rest = np.bincount(face, new, k) > 0
        a[rest[face]] = np.where(new[rest[face]][:, None], sample(1, rest), a[rest[face]])
        print(f'KNOWN {n - int(new.sum())} of {n} corners; {int(rest.sum())} faces baked directly', flush=True)
        if kept:
            np.savez(kept, a=a, found=found)
        return settle(a, found, *like)
    mid, half = plan['partitions'][0]['x'], plan['partitions'][0]['t'] / 2
    span, low = ((mid + half, plan['geo']['L']), -1.2) if zone else ((0, mid - half), 0)  # on the stairs, too
    spots = places.spots(plan, 4000) if zone == 'hallway' else views.under(*span, low, plan['geo']['KZ'], plan['ceiling']['ridge'], plan['ceiling']['knee'])
    y0, foot = plan['below']['y0'], plan.get('oldStairs', {}).get('foot', 0)
    stands = (lambda y: y > y0 + .9 or foot + .9 < y < y0) if zone == 'hallway' else (lambda y: y > .9)  # noqa: E731
    poses = views.choose(P[some], N[some], spots, int(opt.get('views', 24)), stands)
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
    if zone and preset == 'night':  # a lamp shows its own light, not what falls on it
        lit = np.isin(read(me.polygons, 'material_index', 1, 'i4'), [i for i, m in enumerate(me.materials) if m and m.name.startswith('OpalGlass')])[face]
        a[lit] += light.hall_glow() * np.array(light.WARM) / .86
        found |= lit
    if kept:
        np.savez(kept, a=a, found=found)
    return settle(a, found, *like)


def carry(old, P, N, n):
    """Light from an earlier bake for corners that are where they were and face as they did."""
    key = lambda p, q: np.ascontiguousarray(np.concatenate([np.round(p * 2e4), np.round(q * 20)], 1).astype('i4')).view('V24').ravel()  # noqa: E731
    was, now = key(old['P'], old['N']), key(P, N)
    by = np.argsort(was, kind='stable')
    at = np.minimum(np.searchsorted(was[by], now), len(was) - 1)
    same = was[by][at] == now
    a = np.where(same[:, None], old['a'][by][at], 0)
    return a, old['found'][by][at] & same, ~same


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
    alike = np.clip((nor[e[:, 0]] * nor[e[:, 1]]).sum(1), 0, 1) ** 24  # a moulding turns a little and its light with it
    length = np.linalg.norm(at[e[:, 0]] - at[e[:, 1]], axis=1)
    light = strays(light, e[alike > .1], m)
    # Quite black beside a lit neighbour on the same surface: a corner inside another part, not in its shade
    near, lum = np.zeros(m), light.max(1)
    for i, j in ((0, 1), (1, 0)):
        np.maximum.at(near, e[alike > .5, i], lum[e[alike > .5, j]])
    buried = (trust == 0) & (lum < .04 * near)
    for _ in range(60):  # what no photograph shows takes its light from neighbours that one does
        tone = np.log(light.mean(1) + 1e-3)
        q = alike * np.exp(-((tone[e[:, 0]] - tone[e[:, 1]]) / 1.5) ** 2) / (length + .004)
        t, z = np.zeros_like(light), np.full(m, 1e-9)
        for i, j in ((0, 1), (1, 0)):
            p = np.where(buried[e[:, i]], alike / (length + .004), q) * (.03 + trust[e[:, j]]) * ~buried[e[:, j]]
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


def strays(light, e, m):
    """A photograph can catch the bright gap beside an edge, and a sample can
    fall in a crack: a corner unlike nearly all those around it takes theirs."""
    ends = np.concatenate([e, e[:, ::-1]])
    ends = ends[np.argsort(ends[:, 0], kind='stable')]
    to, first = ends[:, 1], np.searchsorted(ends[:, 0], np.arange(m + 1))
    n = 0
    for _ in range(3):
        tone = light.mean(1) + 1e-6
        around = np.bincount(ends[:, 0], tone[to], m) / np.maximum(np.diff(first), 1)
        odd = np.abs(np.log(tone / np.maximum(around, 1e-6))) > .5
        new = light.copy()
        for i in np.nonzero(odd & (np.diff(first) > 0))[0]:
            ring = np.unique(np.concatenate([to[first[j]:first[j + 1]] for j in (i, *to[first[i]:first[i + 1]])]))
            ring = ring[ring != i]
            r = tone[ring] / tone[i]
            same = r > .65 if tone[i] > around[i] else r < 1 / .65
            if len(ring) > 4 and same.mean() < .2:
                new[i], n = np.median(light[ring[~same]], 0), n + 1
        light = new
    print(f'STRAYS {n} of {m}', flush=True)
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


def bake(o, im=None, shape=False):
    """Light into a picture, or to the corners without one; `shape`: which way the surface faces instead."""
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
    if shape:
        bpy.ops.object.bake(type='NORMAL', normal_space='OBJECT', target='IMAGE_TEXTURES', margin=0, use_clear=True)
    else:
        bpy.ops.object.bake(type='DIFFUSE', pass_filter={'DIRECT', 'INDIRECT'}, target='IMAGE_TEXTURES' if im else 'VERTEX_COLORS', margin=0, use_clear=True)


if zone and preset == 'night':  # the parts come from a daytime scene
    for m in bpy.data.materials:
        if m.name.startswith('OpalGlass'):
            Library.shine(m, light.hall_glow())
if any(o.type == 'LIGHT' and o.name.startswith('Bulb') for o in S.objects):
    for o in new if zone else [web['verts']]:  # from the landing, the bedroom's lamps are hidden parts
        if any(m and m.name.startswith('LampShade') for m in o.data.materials):
            shades_shine(o)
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
        C.samples = spp * {'room': 3, 'fronts': 4, 'far': 3 if zone else 16}.get(g, 1)  # bare walls and doors hide nothing; the landing beyond the door is small and dim
        bake(web[g], im)
        a = get(im)
        if kept:
            np.save(kept, a)
    mask = a[..., 3] > .5
    if g in ('room', 'far'):  # wall behind the skirting or beyond a partition: its darkness must not seep out
        # Only daylight tells hidden from dark: at night the storage behind the partition is truly black
        known = Path(parts).expanduser().with_suffix(f'.lit{w}.npy')
        if preset == 'midday':
            np.save(known, a[..., :3].max(-1) > (.003 if g == 'room' else .02) * a[..., :3][mask].mean())
        elif not known.exists():
            raise SystemExit(f'Bake {g} for midday first: {known} is missing')
        mask &= np.load(known)
    if g not in ('floor', 'rug'):  # border texels see half a neighbour: use the light just inside
        m = np.pad(mask, 1)
        mask = m[1:-1, 1:-1] & m[:-2, 1:-1] & m[2:, 1:-1] & m[1:-1, :-2] & m[1:-1, 2:]
    raw = a[..., :3]
    raw = np.where(mask[..., None], raw, surround(raw, mask))
    # Told that a wall is flat and plain, the denoiser cannot take noise for texture, nor a door's mouldings for noise
    flat = np.broadcast_to(np.float32([0, 0, 1]), raw.shape) if g in ('room', 'far') else None
    if g == 'fronts':
        im = cycles_image(w, h, 'shape')
        C.samples = 4
        bake(web[g], im, True)
        n = get(im)
        flat = np.where(n[..., 3:] > .5, n[..., :3] * 2 - 1, np.float32([0, 0, 1]))
    a = np.maximum(denoise(raw, flat), 0)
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
    at = {'': (2.75, 1.45, 0.), 'landing': (6.3, 1.45, .25), 'hallway': (5.2, -1.15, -.1)}[zone]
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
    w, at = 6144, (2.4, 1.6, 0.)
    if zone:  # one window looks out, and only to the east
        w, at = 4096, (plan['geo']['L'] + .1, plan['below']['y0'] + 1.55, plan['below']['window']['z0'] + plan['below']['window']['w'] / 2)
    w = int(w * min(1, scale * 1.0001))
    a = panorama(w, at, 48, 'outside')
    top = float(max(1e-4, np.percentile(a.max(-1), 99.0) * 1.3))
    x = np.clip(a / top, 0, 1)
    x = np.where(x <= .0031308, x * 12.92, 1.055 * x ** (1 / 2.4) - .055)
    im = bpy.data.images.new('o', w, w // 2, alpha=False)
    im.colorspace_settings.name = 'Non-Color'
    im.pixels.foreach_set(np.dstack([x, np.ones(x.shape[:2])]).astype('f4').ravel())
    im.file_format, im.filepath_raw = 'JPEG', str(out / 'outside.jpg')
    im.save(quality=94)
    info['outside'] = dict(top=top, at=at)
    print(f'OUTSIDE top {top:.2f} {time.time() - t:.0f} s', flush=True)

info_file.write_text(json.dumps(info, indent=1) + '\n')
