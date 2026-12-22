"""Render a 360 degree view from one standing point, for the browser.

blender -b <scene.blend> -P panorama.py -- <out.png> <x> <y> <z> [w=4096] [spp=128]

App coordinates. The left edge of the image looks east (+x), so the middle looks west.
"""
import math
import sys
import time

import bpy

out, x, y, z, *extra = sys.argv[sys.argv.index('--') + 1:]
opt = dict(e.split('=') for e in extra)
S = bpy.context.scene
S.render.engine = 'CYCLES'
prefs = bpy.context.preferences.addons['cycles'].preferences
prefs.compute_device_type = 'METAL'
prefs.get_devices()
for d in prefs.devices:
    d.use = d.type == 'METAL'
C = S.cycles
C.device, C.samples = 'GPU', int(opt.get('spp', 128))
C.use_adaptive_sampling, C.adaptive_threshold = True, .02
C.use_denoising, C.denoiser, C.denoising_input_passes, C.denoising_prefilter = True, 'OPENIMAGEDENOISE', 'RGB_ALBEDO_NORMAL', 'ACCURATE'
C.max_bounces, C.diffuse_bounces, C.glossy_bounces, C.transmission_bounces, C.transparent_max_bounces = 14, 8, 6, 12, 24
C.sample_clamp_indirect, C.caustics_reflective, C.caustics_refractive = 12, False, False
cam = bpy.data.cameras.new('Pano')
cam.type, cam.panorama_type, cam.clip_start = 'PANO', 'EQUIRECTANGULAR', .02
o = bpy.data.objects.new('Pano', cam)
S.collection.objects.link(o)
o.location = (float(x), -float(z), float(y))
o.rotation_euler = (math.pi / 2, 0, math.pi / 2)  # the middle of the image looks west
S.camera = o
S.render.resolution_x = int(opt.get('w', 4096))
S.render.resolution_y = S.render.resolution_x // 2
S.render.image_settings.file_format, S.render.image_settings.color_mode = 'PNG', 'RGB'
S.render.filepath = out
t = time.time()
bpy.ops.render.render(write_still=True)
print(f'PANORAMA {out} {time.time() - t:.0f} s', flush=True)
