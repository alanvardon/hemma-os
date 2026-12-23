"""Render fixed cameras from a built scene.

blender -b <scene.blend> -P render.py -- <out-dir> <cameras, e.g. AB> <preview|final> [key=value ...]
"""
import hashlib
import json
import sys
import time
from pathlib import Path

import bpy

sys.path.insert(0, str(Path(__file__).parent))
from kit import need_textures  # noqa: E402
from mathutils import Matrix, Vector  # noqa: E402

out, names, quality, *extra = sys.argv[sys.argv.index('--') + 1:]
opt = dict(e.split('=') for e in extra)
out = Path(out).expanduser()
out.mkdir(parents=True, exist_ok=True)
S = bpy.context.scene
need_textures()
final = quality == 'final'
S.render.engine = 'CYCLES'
prefs = bpy.context.preferences.addons['cycles'].preferences
prefs.compute_device_type = 'METAL'
prefs.get_devices()
for d in prefs.devices:
    d.use = d.type == 'METAL'
C = S.cycles
C.device = 'GPU'
C.samples = int(opt.get('spp', 1024 if final else 96))
C.use_adaptive_sampling, C.adaptive_threshold = opt.get('exact') != '1', .01 if final else .04  # exact=1: a reference to measure against
C.use_denoising, C.denoiser, C.denoising_input_passes = True, 'OPENIMAGEDENOISE', 'RGB_ALBEDO_NORMAL'
C.denoising_prefilter = 'ACCURATE'
C.max_bounces, C.diffuse_bounces, C.glossy_bounces, C.transmission_bounces, C.transparent_max_bounces = 14, 8, 6, 12, 24
C.sample_clamp_indirect = 12
C.caustics_reflective = C.caustics_refractive = False
S.render.resolution_x = int(opt.get('w', 2700 if final else 960))
S.render.resolution_y = round(S.render.resolution_x / 1.5)
S.render.resolution_percentage = 100
S.render.use_persistent_data = True
if 'ev' in opt:
    S.view_settings.exposure = float(opt['ev'])
base = S.view_settings.exposure
preset, tag = S['preset'], opt.get('tag', '')
if 'at' in opt:  # a view of one's own, in the plan's axes: at=x,y,z to=x,y,z lens=50
    a, b = (Vector((x, -z, y)) for x, y, z in (map(float, opt[k].split(',')) for k in ('at', 'to')))
    own = bpy.data.objects['Cam' + names[0]]
    own.matrix_world = Matrix.Translation(a) @ (b - a).to_track_quat('-Z', 'Y').to_matrix().to_4x4()
    own.data.lens, own.data.shift_y, own.data.dof.use_dof, own['ev'] = float(opt.get('lens', 50)), 0, False, 0.
for name in names:
    S.camera = bpy.data.objects['Cam' + name]
    S.view_settings.exposure = base + S.camera['ev']
    t = time.time()
    f = out / f'{name}-{preset}{tag}'
    bpy.ops.render.render()
    R = bpy.data.images['Render Result']
    im = S.render.image_settings
    if final:
        im.file_format, im.color_depth, im.exr_codec = 'OPEN_EXR', '16', 'DWAA'
        R.save_render(str(f) + '.exr', scene=S)
    im.file_format, im.color_mode, im.color_depth = 'PNG', 'RGB', '16' if final else '8'
    R.save_render(str(f) + '.png', scene=S)
    seconds = round(time.time() - t)
    manifest = dict(
        camera=name, preset=preset, quality=quality, blender=bpy.app.version_string, samples=C.samples, noise=round(C.adaptive_threshold, 4),
        size=[S.render.resolution_x, S.render.resolution_y], exposure=round(S.view_settings.exposure, 3),
        white_balance=round(S.view_settings.white_balance_temperature), seconds=seconds,
        scene=hashlib.sha256(Path(bpy.data.filepath).read_bytes()).hexdigest()[:16],
    )
    Path(str(f) + '.json').write_text(json.dumps(manifest, indent=1) + '\n')
    print(f'RENDERED {f.name} {seconds} s', flush=True)
