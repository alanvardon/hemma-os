"""Build the attic scene for one preset.

blender -b --factory-startup -P build.py -- <private-dir> <preset> <out.blend> [clay] [detail] [landing] [plan=attic.json]
"""
import json
import sys
from pathlib import Path

import bpy
from mathutils import Vector

sys.path.insert(0, str(Path(__file__).parent))
import furnish  # noqa: E402
import hallway  # noqa: E402
import landing  # noqa: E402
import light  # noqa: E402
import materials  # noqa: E402
import shell  # noqa: E402

root, preset, out, *flags = sys.argv[sys.argv.index('--') + 1:]
root = Path(root).expanduser()
name = next((f[5:] for f in flags if f.startswith('plan=')), 'attic.json')
plan = json.loads((root / 'build' / name).read_text())
extra = root / 'fittings.json'  # what hangs in the hallway that no plan can hold
plan['fittings'] = json.loads(extra.read_text()) if extra.exists() else {}
bpy.ops.wm.read_factory_settings(use_empty=True)
lib = materials.Library(root)
night = preset == 'night'
N = materials.Nodes

STUDIO = root / 'export/studio.glb'
M = {
    'paint': lib.paint(roller=1.6), 'joinery': lib.joinery(), 'floor': lib.floor(),
    'parquet': lib.floor('Parquet', [(.40, .225, .100), (.585, .365, .185)], .30),
    'oak': lib.wood('Oak', 'white_oak_veneer', (.46, .34, .22), .4),
    'chest': lib.wood('OiledOak', 'white_oak_veneer', (.44, .315, .195), .42, .7),
    'ash': lib.wood('Ash', 'ash_veneer', (.50, .375, .255), .42, 1.1),
    'lampwood': lib.wood('Turned', 'ash_veneer', (.060, .026, .015), .32, .7),
    'brass': lib.metal('Brass', (.78, .56, .26), .30, True), 'brassdark': lib.metal('LampBrass', (.55, .38, .17), .34),
    'alu': lib.metal('Aluminium', (.80, .80, .79), .32, True), 'steel': lib.metal('Chrome', (.75, .75, .74), .16),
    'cladding': lib.plastic('Cladding', (.045, .047, .05), .45), 'seal': lib.plastic('Rubber', (.032, .032, .033), .6),
    'black': lib.plastic('Black', (.032, .032, .032), .5), 'dark': lib.plastic('Dark', (.05, .045, .04), .8),
    'cap': lib.plastic('WhitePlastic', (.79, .785, .76), .28), 'well': lib.plastic('SocketWell', (.72, .715, .69), .33),
    'radiator': lib.joinery('RadiatorEnamel', (.80, .80, .785), .30), 'pipe': lib.joinery('PaintedPipe', (.80, .795, .78), .30),
    'cable': lib.cloth('FabricCable', 'hessian_230', (.42, .34, .25), scale=.12),
    'led': N('Led').p(Base_Color=(.1, .6, .15), Roughness=.2),
    'pane': lib.pane(), 'glass': lib.solid_glass(), 'water': lib.solid_glass('Water', (.99, .995, 1.), 1.333),
    'screen': lib.plastic('Screen', (.032, .032, .034), .06), 'phone': lib.metal('PhoneBody', (.09, .095, .11), .35),
    'paper': lib.plastic('Paper', (.70, .665, .58), .9), 'cover': lib.plastic('BookCover', (.075, .13, .16), .42),
    'sheet': lib.cloth('Sheet', 'rough_linen', (.76, .75, .725), contrast=.35, normal=.5, sheen=.08, scale=.7),
    'linen': lib.cloth('Linen', 'rough_linen', (.77, .755, .72), contrast=.5, normal=.75, sheen=.1, sss=.08),
    'duvet': lib.cloth('DuvetCover', 'rough_linen', (.74, .715, .665), contrast=.55, normal=.8, sheen=.1, sss=.08, rot=.03),
    'upholstery': lib.cloth('Upholstery', 'poly_wool_herringbone', (.50, .425, .335), contrast=.95, normal=1.1, sheen=.3, scale=1.5, rot=.785, tone=.03),
    'terracotta': lib.cloth('Terracotta', 'hessian_230', (.27, .078, .038), contrast=.35, normal=.7, sheen=.2, scale=.45),
    'throw': lib.cloth('ThrowWool', 'poly_wool_herringbone', (.25, .072, .036), contrast=.9, normal=1.2, sheen=.35, scale=1.4),
    'throwfuzz': lib.cloth('ThrowFuzz', 'poly_wool_herringbone', (.28, .088, .046), contrast=0, normal=0, sheen=0),
    'blind': lib.cloth('BlindFabric', 'rough_linen', (.70, .67, .60), contrast=.4, normal=.4, through=.35),
    'shade': lib.shade(), 'bulb': lib.bulb(0),
    'halllamp': lib.opal(light.hall_glow() if night else 0),
    'lawn': N('Lawn').p(Base_Color=(.055, .085, .025), Roughness=.95),
    'render': N('Render').p(Base_Color=(.55, .50, .40), Roughness=.9), 'render2': N('Falu').p(Base_Color=(.20, .045, .025), Roughness=.9),
    'brick': N('Brick').p(Base_Color=(.22, .09, .055), Roughness=.9),
    'tiles': lib.wood('RoofTiles', 'clay_roof_tiles_02', (.24, .082, .040), .8, .8),
}


def rug_material():
    """The Studio rug's own weave, on the pile as well as the backing."""
    with_ = set(bpy.data.images)
    objs = furnish.load_gltf(STUDIO)
    im = next(i for i in bpy.data.images if i not in with_ and 'Rug' in i.name)
    im.use_fake_user = True
    for o in objs:
        bpy.data.objects.remove(o)
    n = N('Rug')
    img = n('TexImage', n('UVMap'), props={'image': im})
    soft = n('HueSaturation', Saturation=.82, Value=1.02, Color=img)
    return n.p(Base_Color=soft, Roughness=.95, Sheen_Weight=.15)


M['rug'] = rug_material()
sh = shell.Shell(plan, M)
sh.build(door_angle=11, blinds={'s1': .13}, **(dict(landing=landing.Landing(plan, M), hallway=hallway.Hallway(plan, M)) if 'landing' in flags else {}))
sh.radiator(2.42, 3.42, 'S')
sh.smoke_alarm(3.75, 'N', 2.06)
KZ = plan['geo']['KZ']
face = plan['partitions'][0]['x'] - plan['partitions'][0]['t'] / 2
for s in (-1, 1):
    sh.socket((0, .30, s * 1.25), (1, 0, 0))
sh.socket((3.78, .30, -KZ), (0, 0, 1))
sh.switch((face, 1.02, -.512), (-1, 0, 0))
f = furnish.Furnisher(plan, M, lib, root, 'detail' in flags)
f.build()
light.outside(M, f.model)
cams = light.cameras()
light.world(plan, preset)
S = bpy.context.scene
S.camera = cams['A']

if light.PRESETS[preset]['lamps']:
    for i, o in enumerate([o for o in S.objects if o.type == 'MESH' and any(m == M['shade'] for m in o.data.materials)]):
        c = o.matrix_world @ Vector((0, 0, .222))
        lamp = bpy.data.lights.new(f'Bulb{i}', 'POINT')
        lamp.shadow_soft_size = .022
        lamp.energy = light.LAMP_LUMENS * light.W_PER_LUMEN
        lamp.use_temperature, lamp.temperature = True, 2700
        b = bpy.data.objects.new(f'Bulb{i}', lamp)
        S.collection.objects.link(b)
        b.location = c

if 'clay' in flags:
    clay = N('Clay').p(Base_Color=(.7, .7, .7), Roughness=.8)
    for m in bpy.data.materials:
        if m != clay and m not in (M['pane'], M['glass'], M['water'], M['shade'], M['blind']):
            t = m.node_tree
            b = next((x for x in t.nodes if x.type == 'BSDF_PRINCIPLED'), None)
            if b:
                for k, v in (('Base Color', (.7, .7, .7, 1)), ('Metallic', 0), ('Roughness', .8)):
                    for l in list(b.inputs[k].links):
                        t.links.remove(l)
                    b.inputs[k].default_value = v

S['preset'] = preset
tris = sum(len(p.vertices) - 2 for o in S.objects if o.type == 'MESH' for p in o.data.polygons)
print(f'BUILT {preset}: {len(S.objects)} objects, {tris} triangles before modifiers', flush=True)
bpy.ops.wm.save_as_mainfile(filepath=str(Path(out).expanduser()), compress=True)
