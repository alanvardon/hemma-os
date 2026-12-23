"""Daylight, night, the view outside and the fixed cameras."""
import math
import random

import bmesh
import bpy
from mathutils import Matrix

from kit import B, add, uv_box

# exposure in stops, white balance in kelvin: set as a photographer would
PRESETS = {
    'overcast': dict(exposure=2.85, wb=6600, tint=20, lamps=0),
    'midday': dict(exposure=-1.2, wb=5400, tint=12, lamps=0),
    'golden': dict(exposure=-.1, wb=5500, tint=12, lamps=0),
    'night': dict(exposure=2.5, wb=2950, tint=0, lamps=1),
}

# app coordinates: position, target; mm on a 36 mm sensor; f-number for close views
CAMERAS = {
    'A': dict(at=(4.74, 1.50, .05), to=(0, 1.50, -.02), lens=24, shift=-.075),
    'B': dict(at=(1.92, 1.10, .28), to=(.33, .70, -.80), lens=42, fstop=4.0, focus=(.42, .72, -.72), ev=1.1),
    'C': dict(at=(2.52, 1.12, -.42), to=(1.74, 1.42, 1.0), lens=25),
    'D': dict(at=(3.02, .52, .22), to=(2.02, .06, 1.02), lens=40, fstop=5.6, focus=(2.18, .06, .78)),
    'E': dict(at=(.62, 1.40, .16), to=(4.85, 1.40, .0), lens=24, shift=-.07),
}
LAMP_LUMENS = 470
HALL_LUMENS = 900  # the hallway's ceiling lamp, on at night
W_PER_LUMEN = 1 / 683 * 4.2  # radiant watts per lumen of a warm white LED, in Cycles' RGB watts

WARM = 1.935, .804, .192  # what a black body of 2700 K looks like, at a luminance of 1


def hall_glow(r=.2):
    """Radiance of a disc of radius r that gives the hallway lamp's light."""
    return HALL_LUMENS * W_PER_LUMEN / (math.pi * math.pi * r ** 2)


def cameras():
    out = {}
    for name, c in CAMERAS.items():
        cam = bpy.data.cameras.new('Cam' + name)
        cam.sensor_width, cam.lens, cam.clip_start = 36, c['lens'], .02
        cam.shift_y = c.get('shift', 0)
        o = bpy.data.objects.new('Cam' + name, cam)
        bpy.context.scene.collection.objects.link(o)
        a, t = B(*c['at']), B(*c['to'])
        o.matrix_world = Matrix.Translation(a) @ (t - a).to_track_quat('-Z', 'Y').to_matrix().to_4x4()
        if 'fstop' in c:
            cam.dof.use_dof, cam.dof.aperture_fstop, cam.dof.aperture_blades = True, c['fstop'], 7
            cam.dof.focus_distance = (B(*c['focus']) - a).dot((t - a).normalized())
        o['ev'] = c.get('ev', 0.)  # a photographer re-meters for the shaded corner
        out[name] = o
    return out


def world(plan, preset):
    S = bpy.context.scene
    w = bpy.data.worlds.new('Sky_' + preset)
    S.world = w
    w.use_nodes = True
    T = w.node_tree
    N, L = T.nodes, T.links
    N.clear()

    def node(kind, *args, **props):
        n = N.new('ShaderNode' + kind)
        for k, v in props.items():
            setattr(n, k, v)
        for i, v in enumerate(args):
            if v is None:
                continue
            if isinstance(v, bpy.types.NodeSocket):
                L.new(v, n.inputs[i])
            else:
                n.inputs[i].default_value = (*v, 1) if n.inputs[i].type == 'RGBA' else v
        return n

    def math_(op, a, b=None):
        return node('Math', a, b, operation=op).outputs[0]

    def mix(f, a, b):
        n = N.new('ShaderNodeMix')
        n.data_type = 'RGBA'
        for i, v in ((0, f), (6, a), (7, b)):
            if isinstance(v, bpy.types.NodeSocket):
                L.new(v, n.inputs[i])
            else:
                n.inputs[i].default_value = (*v, 1) if i else v
        return n.outputs[2]

    out = node('OutputWorld')
    bg = node('Background')
    L.new(bg.outputs[0], out.inputs[0])
    sun = plan['suns'][preset]
    d = B(*sun['direction'])
    co = node('TexCoord').outputs['Generated']
    up = node('SeparateXYZ', co).outputs[2]

    # Clouds on a flat layer: farther ones are smaller, as in a real sky
    plane = node('VectorMath', co, None, operation='SCALE')
    L.new(math_('DIVIDE', 1., math_('MAXIMUM', up, .06)), plane.inputs[3])

    def clouds(scale, lo, hi, detail=9., seed=(3.1, 1.7, 0)):
        m = node('Mapping', plane.outputs[0], seed)
        n = node('TexNoise', m.outputs[0])
        n.inputs['Scale'].default_value, n.inputs['Detail'].default_value, n.inputs['Roughness'].default_value, n.inputs['Distortion'].default_value = scale, detail, .58, .25
        return node('MapRange', n.outputs[0], lo, hi, 0., 1., interpolation_type='SMOOTHSTEP').outputs[0]

    if preset in ('midday', 'golden'):
        sky = node('TexSky', sky_type='MULTIPLE_SCATTERING')
        sky.sun_elevation, sky.sun_rotation = sun['altitude'], math.atan2(d.x, d.y)
        sky.sun_disc, sky.sun_size = True, math.radians(.545)
        sky.air_density, sky.aerosol_density, sky.ozone_density, sky.altitude = 1.0, 1.0, 1.0, 40
        fac = clouds(.55, .52, .72) if preset == 'midday' else clouds(.42, .55, .8)
        near = node('VectorMath', co, tuple(d), operation='DOT_PRODUCT').outputs['Value']
        clear = node('MapRange', near, .9, .985, 1., 0.).outputs[0]
        fac = math_('MULTIPLY', math_('MULTIPLY', fac, clear), .8 if preset == 'midday' else .5)
        lit = (17, 17.4, 18) if preset == 'midday' else (7.5, 5.8, 4.4)
        L.new(mix(fac, sky.outputs[0], lit), bg.inputs[0])
    elif preset == 'overcast':
        # CIE overcast: three times brighter overhead than at the horizon
        grad = node('MapRange', up, 0., 1., .42, 1.25).outputs[0]
        lum = math_('MULTIPLY', grad, node('MapRange', clouds(.35, .2, .85), 0., 1., .72, 1.28).outputs[0])
        L.new(mix(1., (0, 0, 0), (1.75, 1.95, 2.15)), bg.inputs[0])
        L.new(lum, bg.inputs[1])
    else:
        grad = node('MapRange', up, 0., .5, 1., .35).outputs[0]
        L.new(mix(grad, (.0032, .0040, .0062), (.0115, .0095, .0085)), bg.inputs[0])
    w.cycles.sampling_method = 'MANUAL'
    w.cycles.sample_map_resolution = 2048
    p = PRESETS[preset]
    v = S.view_settings
    v.view_transform, v.look, v.exposure = 'AgX', 'AgX - Medium High Contrast', p['exposure']
    v.use_white_balance, v.white_balance_temperature, v.white_balance_tint = True, p['wb'], p['tint']


def outside(M, model):
    """What a roof window in a Swedish villa street sees: lawn, a neighbour's
    tiled roof and tree tops. Invented; nothing here comes from the plan."""
    ground = -5.55
    bm = bmesh.new()
    bmesh.ops.create_grid(bm, x_segments=1, y_segments=1, size=140)
    add('Lawn', bm, M['lawn'], Matrix.Translation((4, 0, ground)))
    rnd = random.Random(4)
    for k, (x, z, turn, length) in enumerate(((-3, 27, 4, 12), (17, 31, -3, 11), (-1, -26, 2, 12), (15, -29, 6, 10), (-24, 5, 88, 12), (34, -3, 92, 11))):
        w, h, rise = 8.4, 4.9, 4.2
        m = Matrix.Translation(B(x, ground, z)) @ Matrix.Rotation(math.radians(turn), 4, 'Z')
        bm = bmesh.new()
        P = [(-w / 2, 0), (w / 2, 0), (w / 2, h), (0, h + rise), (-w / 2, h)]
        ends = [[bm.verts.new((sx * length / 2, a, b)) for a, b in P] for sx in (-1, 1)]
        for e in ends:
            bm.faces.new(e)
        for i in range(5):
            bm.faces.new((ends[0][i], ends[0][(i + 1) % 5], ends[1][(i + 1) % 5], ends[1][i]))
        bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
        add('Neighbour', bm, M['render' if k % 2 else 'render2'], m)
        for s in (-1, 1):
            bm = bmesh.new()
            uv = bm.loops.layers.uv.new('UV')
            sl = math.hypot(w / 2 + .5, rise + .5)
            vs = [bm.verts.new(p) for p in ((-length / 2 - .4, s * (w / 2 + .5), h - .45), (length / 2 + .4, s * (w / 2 + .5), h - .45), (length / 2 + .4, 0, h + rise + .12), (-length / 2 - .4, 0, h + rise + .12))]
            f = bm.faces.new(vs)
            for l, c in zip(f.loops, ((0, 0), (length + .8, 0), (length + .8, sl), (0, sl))):
                l[uv].uv = c
            add('NeighbourRoof', bm, M['tiles'], m)
        bm = bmesh.new()
        bmesh.ops.create_cube(bm, size=1)
        uv_box(bm)
        add('Chimney', bm, M['brick'], m @ Matrix.Translation((length * .22, .9, h + rise + .1)) @ Matrix.Diagonal((.75, .6, 1.6, 1)))
    trees = model('tree_small_02', (0, 0, 0), 0)
    for x, z, height in ((-6, 15, 10.5), (1.2, 19, 9.0), (9, 16.5, 11.5), (15, 20, 9.5), (-2, -17, 11), (6.5, -19, 10), (13, -16, 9), (-15, -9, 11), (-14, 12, 9.5), (-3.2, 16.5, 9), (-1, 14, 8.2), (3.6, 15, 9.8), (4.8, 21, 11), (-9, 20, 12), (7, 13.5, 8), (1.5, -15, 9), (4, -21, 12), (10, -15, 10)):
        lo = min(v.co.z for o in trees for v in o.data.vertices)
        hi = max(v.co.z for o in trees for v in o.data.vertices)
        for o in trees:
            c = bpy.data.objects.new('Tree', o.data)
            bpy.context.scene.collection.objects.link(c)
            c.matrix_world = Matrix.Translation(B(x, ground, z)) @ Matrix.Rotation(rnd.uniform(0, 6), 4, 'Z') @ Matrix.Scale(height / (hi - lo), 4) @ Matrix.Translation((0, 0, -lo))
    for o in trees:
        bpy.data.objects.remove(o)
