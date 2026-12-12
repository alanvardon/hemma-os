"""Generate the 160 × 200 cm bed with Blender 4.5.17 LTS (see ASSETS.md)."""
from math import cos, exp, hypot, pi, sin
from pathlib import Path
import bpy
import numpy as np

OUT = Path(__file__).resolve().parents[2] / "public/vindsplanen/models/bed-160.glb"
bpy.ops.wm.read_factory_settings(use_empty=True)


def texture(name, values):
    image = bpy.data.images.new(name, width=values.shape[1], height=len(values), alpha=False)
    rgba = np.ones((*values.shape, 4), dtype=np.float32)
    rgba[:, :, :3] = np.clip(values, 0, 1)[:, :, None]
    image.pixels.foreach_set(rgba.ravel())
    image.pack()
    return image


# Shared greyscale textiles and oak grain. Bake detail into two small, seamless
# images so all the materials need in glTF is a base colour and roughness.
rng = np.random.default_rng(173)
y, x = np.indices((256, 256)) * (2 * pi / 256)
linen = texture("Flax", .88 + .043 * np.cos(83*x) + .038 * np.cos(91*y)
                + rng.normal(0, .04, x.shape) + rng.normal(0, .022, 256)
                + rng.normal(0, .022, (256, 1)))
phase = y * 31 + 1.75 * np.sin(x + 2 * y) + .4 * np.sin(5*x - 3*y)
oak = texture("Oak", .87 + .05 * np.cos(phase) + .025 * np.sin(phase*3)
              + .045 * np.sin(7*y + np.sin(x)) + rng.normal(0, .018, x.shape))


def material(name, colour, image=linen):
    mat = bpy.data.materials.new(name)
    mat.use_nodes = True
    nodes = mat.node_tree.nodes
    shader = nodes.get("Principled BSDF")
    shader.inputs["Roughness"].default_value = .58 if image == oak else .9
    tex = nodes.new("ShaderNodeTexImage")
    tex.image = image
    tint = nodes.new("ShaderNodeMix")
    tint.data_type = "RGBA"
    tint.blend_type = "MULTIPLY"
    tint.inputs[0].default_value = 1
    tint.inputs[7].default_value = (*colour, 1)
    mat.node_tree.links.new(tex.outputs["Color"], tint.inputs[6])
    mat.node_tree.links.new(tint.outputs[2], shader.inputs["Base Color"])
    return mat


frame = material("Oiled oak", (.68, .385, .18), oak)
sage = material("Sage upholstery", (.19, .325, .265))
cotton = material("Ivory linen", (1, .967, .876))
blue = material("Washed blue linen", (.455, .622, .745))
hem = material("Folded linen", (.61, .739, .818))


def mesh(name, mat, points, faces, coords):
    # Work in planner coordinates. Blender is Z-up and the export is Y-up.
    data = bpy.data.meshes.new(name)
    data.from_pydata([(x, -z, y) for x, y, z in points], [], faces)
    obj = bpy.data.objects.new(name, data)
    bpy.context.collection.objects.link(obj)
    data.materials.append(mat)
    uv = data.uv_layers.new()
    for loop in data.loops:
        uv.data[loop.index].uv = coords[loop.vertex_index]
    for poly in data.polygons:
        poly.use_smooth = True
    return obj


def panel(name, mat, center, size, bevel):
    x, y, z = center
    w, h, d = size
    bpy.ops.mesh.primitive_cube_add(size=1, location=(x, -z, y))
    obj = bpy.context.object
    obj.name = name
    obj.dimensions = w, d, h
    bpy.ops.object.transform_apply(location=False, rotation=False, scale=True)
    data = obj.data
    data.materials.append(mat)
    for face in data.polygons:
        for i in face.loop_indices:
            u, v, t = data.vertices[data.loops[i].vertex_index].co
            a, b = (v, t) if abs(face.normal.x) > .5 else (u, v if abs(face.normal.z) > .5 else t)
            data.uv_layers.active.data[i].uv = (a * 1.1, b * 1.6) if mat == frame else (a * 4, b * 4)
    rounded = obj.modifiers.new("Soft edges", "BEVEL")
    rounded.width = bevel
    rounded.segments = 5
    rounded.harden_normals = True


def grid(name, mat, nx, ny, surface, reverse=False):
    points, faces, uv = [], [], []
    for j in range(ny+1):
        for i in range(nx+1):
            u, v = i/nx, j/ny
            point, coord = surface(u, v)
            points.append(point)
            uv.append(coord)
            if i and j:
                k = len(points)-1
                face = (k-nx-2, k-1, k, k-nx-1)
                faces.append(face[::-1] if reverse else face)
    return mesh(name, mat, points, faces, uv)


# A floating oak surround on four recessed legs and a slim shadow line.
for side in [-1, 1]:
    panel("Rail", frame, (side*.762, .18, 0), (.06, .146, 1.89), .008)
    for end in [-1, 1]:
        panel("Foot", frame, (side*.667, .06, end*.84), (.078, .12, .078), .012)
    panel("Apron", frame, (0, .18, side*.97), (1.584, .146, .06), .008)
panel("Platform", frame, (0, .231, 0), (1.48, .035, 1.9), .006)
panel("Mattress", cotton, (0, .333, .008), (1.47, .208, 1.87), .046)
panel("Headboard", sage, (0, .617, -.955), (1.6, .766, .09), .044)


def upholstery(u, v):
    # Vertical sewn channels with soft rolls and recessed stitching.
    x = (u-.5)*1.566
    y = .37+.612*v
    depth = (.007 + .025*abs(sin(8*pi*u))**.45)*sin(pi*v)**.32
    return (x, y, -.922 + depth), (x*4, y*4)


grid("Channel tufting", sage, 112, 22, upholstery, True)


def pillow(side):
    # Two sides of one pinched pillowcase, sharing a puckered perimeter.
    def face(u, v, front):
        a, b = 2*u-1, 2*v-1
        fluff = ((1-a*a)*(1-b*b))**.45
        edge = max(abs(a), abs(b))
        crease = .012*sin(18*a+5*b+side*2)*b**4 + .011*sin(14*b-6*a)*a**4
        crease += .006*sin(25*a+4*b+side)*b**6
        depth = front*(.105+crease*2)*fluff + .4*crease
        x = side*.37 + .35*a*(.951+.045*b*b) + .012*b*side
        y = .588 + .147*b*(.93+.07*a*a) + .75*depth + .009*side*a + side*.008
        z = -.672 - .173*b + .66*depth + .012*a
        y += .012*sin(4*a-2*b+side)*edge
        return (x, y, z), (u*2.7, v*1.9)

    for sign in [1, -1]:
        grid("Pillow", cotton, 42, 30, lambda u,v: face(u,v,sign), sign > 0)

    def piping(u, v):
        s = 4*u
        a, b = (s, 0) if s < 1 else (1, s-1) if s < 2 else (3-s, 1) if s < 3 else (0, 4-s)
        (x, y, z), _ = face(a, b, 1)
        radius = .0038*cos(2*pi*v)
        thickness = .0038*sin(2*pi*v)
        return (x+radius*(2*a-1), y+radius*(2*b-1)+thickness, z+thickness-radius*(2*b-1)), (u*6, v*.04)

    grid("Pillow welt", cotton, 144, 6, piping, True)


pillow(-1)
pillow(1)


def drape(t):
    # Round the edge of the mattress before dropping the free skirt.
    arc = min(1, max(0, (t-.701)/.115)) * pi/2
    return min(t, .701)+.066*sin(arc), .072*(1-cos(arc))+max(0, t-.816)


def duvet(u, v, lap=False):
    a = 2*u-1
    edge = abs(a)
    turn = -.445 + .042*sin(3*a+.3) + .015*sin(8*a) + .009*a
    if lap:
        t = turn + v*(.24+.023*sin(6*a-.5))
    else:
        t = turn + (1.14-turn)*v

    # Turn the skirt around the two foot corners with a continuous radius.
    # A sixth-norm keeps the extra fabric clear of the legs at the corners.
    width = edge*.961
    dx = max(0, width-.677)
    dz = max(0, t-.873)
    radius = hypot(dx, dz)
    stretch = 1 if radius < .024 else (drape(.677+radius)[0]-.677)/radius
    x = (width + dx*(stretch-1))*(1 if a > 0 else -1)
    z = t + dz*(stretch-1)
    fall = drape(.677+(dx**6+dz**6)**(1/6))[1]

    # Broad twisting folds and narrower creases radiating from gathered edges.
    ripple = .008*sin(12*x + 5*t + 1.8*sin(5*t)) + .005*sin(14*t-6*x+.9*cos(9*x))
    ripple += .003*sin(24*x+18*t + 2*sin(12*t)) + .002*sin(34*t-7*x)
    for at, slope, scale, amplitude in [(-.65,.38,.04,.021),(.55,-.49,.055,.026),
            (.14,.21,.038,.012),(-.21,-.57,.026,.014),(.92,-.37,.029,.017)]:
        f = (a-at-slope*t+.043*sin(9*t+at))/scale
        ripple += amplitude*(.64*exp(-.18*f*f)-exp(-1.9*f*f))
    ripple += (.009*sin(25*t-6*a)+.005*sin(47*t+8*a))*edge**4
    x += min(dx,fall)*(.043*sin(20*t)+.024*sin(42*t-4*a))
    z += min(dz,fall)*(.041*sin(21*a-.4)+.02*sin(37*a))
    y = .502 - fall + ripple
    y -= .018*(edge**7)*sin(9*t+.8) + .051*min(dz,fall)*sin(8*a)
    if lap:
        y += .009 + .029*sin(pi*v)**.36 - .005*exp(-((v-.88)/.04)**2)
    else:
        y -= .045*exp(-v*60)
    return (x, y, z), (7.5*u, t*3.9)


for lap in [False, True]:
    cloth = grid("Turnback" if lap else "Duvet", hem if lap else blue, 100, 19 if lap else 99,
                 lambda u,v: duvet(u,v,lap))
    pad = cloth.modifiers.new("Quilt thickness", "SOLIDIFY")
    pad.thickness = .014 if lap else .026
    pad.offset = -1

bpy.ops.export_scene.gltf(filepath=str(OUT), export_format="GLB", export_apply=True,
                          export_image_format="JPEG", export_jpeg_quality=86, export_yup=True)
print(OUT, OUT.stat().st_size)
