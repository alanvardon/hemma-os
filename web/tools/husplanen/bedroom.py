"""Generate the 160 × 200 cm bed and oak chest with Blender 4.5.17 LTS (see ASSETS.md)."""
from math import cos, exp, hypot, pi, sin
from pathlib import Path
import sys
import bpy
import numpy as np
from mathutils import Vector
from mathutils.bvhtree import BVHTree

OUT = Path(__file__).resolve().parents[2] / "public/vindsplanen/models/bed-160.glb"
bpy.ops.wm.read_factory_settings(use_empty=True)


def texture(name, values):
    image = bpy.data.images.new(name, width=values.shape[1], height=len(values), alpha=False)
    rgba = np.ones((*values.shape, 4), dtype=np.float32)
    rgba[:, :, :3] = np.clip(values, 0, 1)[:, :, None]
    image.pixels.foreach_set(rgba.ravel())
    image.pack()
    return image


# Poly Haven scans already shipped for the room. Sample board interiors
# without the seams between them, and preserve the irregular flax threads.
def scan(name):
    source = bpy.data.images.load(str(OUT.parents[1] / "tex" / name / "1k/color.jpg"))
    pixels = np.empty(1024 * 1024 * 4, dtype=np.float32)
    source.pixels.foreach_get(pixels)
    return pixels.reshape(1024, 1024, 4)[:, :, :3].mean(axis=2)


grain = scan("floor-oak")
boards = np.vstack([grain[708:822, 34:802], grain[838:952, 110:878]])
oak = texture("Oak", .78 * (boards / boards.mean())**.62)
weave = scan("fabric")
flax = weave.reshape(512, 2, 512, 2).mean(axis=(1, 3))
linen = texture("Flax", .86 * (flax / flax.mean())**1.25)
linen_normal = bpy.data.images.load(str(OUT.parents[1] / "tex/fabric/1k/normal.jpg"))
linen_normal.colorspace_settings.name = 'Non-Color'
linen_normal.scale(256, 256)
linen_normal.pack()

# A narrow double stripe in a woven herringbone runner.
v, u = np.indices((256, 256)) / 256
rib = np.cos(2*pi*(v*65 + 4*np.abs(np.mod(8*u, 1)-.5)))
border = np.minimum(v, 1-v)
stripe = ((border > .079) & (border < .112)) | ((border > .126) & (border < .137))
wool = texture("Twill", .92 + .054*rib + .035*np.sin(u*198*pi)
               - stripe*.61 + np.random.default_rng(173).normal(0, .027, u.shape))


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
    if image == linen:
        normal = nodes.new("ShaderNodeTexImage")
        normal.image = linen_normal
        relief = nodes.new("ShaderNodeNormalMap")
        relief.inputs["Strength"].default_value = .46
        mat.node_tree.links.new(normal.outputs["Color"], relief.inputs["Color"])
        mat.node_tree.links.new(relief.outputs["Normal"], shader.inputs["Normal"])
    return mat


frame = material("Oiled oak", (.78, .484, .262), oak)
throw = material("Oatmeal twill", (.65, .427, .235), wool)
sage = material("Sage upholstery", (.19, .31, .247))
cotton = material("Ivory linen", (1, .967, .876))
blue = material("Washed blue linen", (.31, .49, .61))
hem = material("Folded linen", (.52, .68, .75))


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
            if mat == frame:
                # The long axis follows the board, also on the sides.
                if abs(face.normal.x) > .5 and h > d:
                    a, b = b, a
                mid = .25 if y < .43 else .75
                if name in {"Side", "Top", "Backing", "Drawer"}:
                    b *= .42 if name in {"Side", "Top"} else .95
                    a += .095*sin(14*y)
                uv = (.5 + a*.48, mid + b*.95)
            else:
                uv = (a * 4, b * 4)
            data.uv_layers.active.data[i].uv = uv
    rounded = obj.modifiers.new("Soft edges", "BEVEL")
    rounded.width = bevel
    rounded.segments = 3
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


# Soften the rail silhouette and recess the support between two solid oak lips.
reveal = material("Apron reveal", (.24, .12, .09), oak)

# A floating oak surround on four recessed legs and a slim shadow line.
for side in [-1, 1]:
    panel("Rail", frame, (side*.762, .18, 0), (.06, .146, 1.89), .008)
    for end in [-1, 1]:
        panel("Foot", frame, (side*.667, .06, end*.84), (.078, .12, .078), .012)
    panel("Apron", frame, (0, .168, side*.97), (1.584, .122, .06), .008)
    panel("Reveal", reveal, (0, .232, side*.966), (1.57, .009, .052), .002)
    panel("Cap", frame, (0, .245, side*.97), (1.584, .02, .06), .004)
panel("Platform", frame, (0, .231, 0), (1.48, .035, 1.9), .006)
panel("Mattress", cotton, (0, .329, -.013), (1.44, .2, 1.82), .046)
panel("Headboard", sage, (0, .617, -.955), (1.6, .766, .09), .044)


def upholstery(u, v):
    # Vertical sewn channels with soft rolls and recessed stitching.
    x = (u-.5)*1.566
    # Cluster rows at each end for a smooth return into the backing.
    t = .5 - .5*cos(pi*v)
    y = .37 + .613*t
    depth = (.017 + .044*abs(sin(8*pi*u))**.72)*sin(pi*v)**.64
    return (x, y, -.921 + depth), (x*4, y*4)


grid("Channel tufting", sage, 96, 20, upholstery, True)


def pillow(side):
    # The compressed lower edge rests on the mattress. Pull the case taut
    # across the crown, with short, tapering tucks from the pinched edges.
    accent = side == 0
    mat = throw if accent else cotton
    width, rise, lean, loft = (.29, .118, .059, .081) if accent else (.358, .168, .17, .124)

    def face(u, v, front):
        a, b = 2*u-1, 2*v-1
        fluff = ((1-a*a)*(1-b*b))**.43
        crease = .007*sin(17*a+5*b+side*2)*b**4 + .011*sin(14*b-6*a)*a**4
        for start, direction in [(-.72,.24), (-.54,-.27), (.21,.17), (.77,-.32)]:
            f = a-start + direction*(b-1) + .09*sin(2*b+side)
            crease -= .044*exp(-155*f*f-5*(1-b))
            crease -= .035*exp(-210*(f+.07)**2-6*(1+b))
        crease += .009*sin(18*b+3*sin(6*a)+side)*abs(a)**3
        crease += .004*sin(26*a+5*b+side*2)*b**4
        depth = front*(loft+crease*1.8)*fluff + .25*crease
        # A gentle sag between opposing corners, with mismatched angles.
        x = side*.37 + width*a*(.93+.055*b*b) + .015*b*side
        y = rise*b*(.93+.07*a*a) + .012*sin(4*a-2*b+side)*max(abs(a), abs(b))
        if accent:
            return (x-.028, .591+y+.41*depth+.008*a, -.371-lean*b+.91*depth+.019*a), (u*2,v)
        y += .611 + .66*depth + .019*side*a + side*.011 + .023*a*a*b
        z = -.647 - lean*b + .75*depth + .027*a + .012*side
        return (x,y,z), (u*2.7, v*1.9)

    for sign in [1, -1]:
        grid("Cushion" if accent else "Pillow", mat, 48, 32 if sign>0 else 12,
             lambda u,v: face(u,v,sign), sign > 0)

    def piping(u, v):
        s = 4*u
        a, b = (s, 0) if s < 1 else (1, s-1) if s < 2 else (3-s, 1) if s < 3 else (0, 4-s)
        (x, y, z), _ = face(a, b, 1)
        radius = .0028*cos(2*pi*v)
        thickness = .0028*sin(2*pi*v)
        return (x+radius*(2*a-1), y+radius*(2*b-1)+thickness, z+thickness-radius*(2*b-1)), (u*6, v*.04)

    grid("Pillow welt", mat, 112, 5, piping, True)


for side in [-1, 1, 0]:
    pillow(side)


def drape(t):
    # Round the edge of the mattress before dropping the free skirt.
    arc = min(1, max(0, (t-.701)/.115)) * pi/2
    return min(t, .701)+.066*sin(arc), .072*(1-cos(arc))+max(0, t-.816)


def duvet(u, v, lap=False):
    a = 2*u-1
    edge = abs(a)
    turn = -.42 + .058*sin(3*a+.3) + .015*sin(8*a) + .021*a
    if lap:
        t = turn + v*(.246+.046*sin(6*a-.5)+.011*sin(15*a))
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
    # Narrow tension lines from the two corners interrupt the broad folds.
    for sign in (-1, 1):
        diagonal = x*sign - .48 + .42*t - .046*sin(8*t + sign)
        ripple += .009*sin(48*diagonal+1.6*sin(12*t)) * exp(-54*diagonal**2 - 7*(t-.21)**2)
    ripple += .003*sin(24*x+18*t + 2*sin(12*t)) + .002*sin(34*t-7*x)
    for at, slope, scale, amplitude in [(-.65,.38,.061,.018),(.55,-.49,.068,.023),
            (.14,.21,.047,.012),(-.21,-.57,.046,.014),(.92,-.37,.046,.017)]:
        f = (a-at-slope*t+.043*sin(9*t+at))/scale
        ripple += amplitude*(.64*exp(-.18*f*f)-exp(-1.9*f*f))
    ripple += (.009*sin(25*t-6*a)+.005*sin(47*t+8*a))*edge**4
    x += min(dx,fall)*(.043*sin(20*t)+.024*sin(42*t-4*a))
    z += min(dz,fall)*(.041*sin(21*a-.4)+.02*sin(37*a))
    # Vary loft along the bias. Fold the skirt in and out at the foot,
    # where there is room for the fabric between mattress and apron.
    # Short creases branch off the valleys toward the shoulder corners.
    for cx, cz, slope, span in [(-.37,.19,.65,.25), (.53,.08,-.9,.26),
                                (-.21,.42,-.45,.29), (.19,.26,-.95,.32)]:
        across = x-cx + (t-cz)*slope + .014*sin(21*t+5*cx)
        decay = exp(-((t-cz)/span)**2 - 60*across**2)
        ripple += .006*decay*sin(64*across+.8*cos(t*16+cx))
        ripple += .003*decay*sin(99*across+2*sin(8*t))
    ripple += .017*cos(5*x-7*t+.6*sin(8*t)) * exp(-3*t*t)
    ripple += .008*sin(19*x-9*t+2*sin(5*t))
    fan = .019*sin(18*x+1.4*t)+.010*cos(31*x-6*t)+.004*sin(49*x+5*t)
    z += max(0, min(1, (t-.867)*11))*fan
    y = .496 - fall + ripple
    y -= .018*(edge**7)*sin(9*t+.8) + .051*min(dz,fall)*sin(8*a)
    if lap:
        y += .008 + .041*sin(pi*v)**.45 - .006*exp(-((v-.87)/.04)**2)
        y += .007*sin(13*x+7*v)*sin(pi*v)
    else:
        y -= .045*exp(-v*60)
    # Compress the loft progressively near the measured clearance.
    if y > .532:
        y = .532 + .028*(1-exp(-((y-.532)/.018)))
    return (x, y, z), (7.5*u, t*3.9)


for lap in [False, True]:
    cloth = grid("Turnback" if lap else "Duvet", hem if lap else blue, 114, 20 if lap else 98,
                 lambda u,v: duvet(u,v,lap))
    pad = cloth.modifiers.new("Quilt thickness", "SOLIDIFY")
    pad.thickness = .014 if lap else .026
    pad.use_rim_only = True
    pad.offset = -1

# Lay the throw on the actual duvet surface, sharing its side drops.
# A weighted hem, short gathers and a slight skew break the straight line.
def runner(u, v):
    s = .009 + .978*u
    t = .552 + .286*v + .059*sin(4*s+.6) + .013*sin(12*s+3*v) + .034*s
    (x, y, z), _ = duvet(s, t)
    gather = .034*exp(-((v-.26-.09*sin(8*s))/.11)**2)
    gather += .012*(.8+sin(18*v+4*s+1.8*sin(8*s))) * sin(v*pi)**2
    gather += .012*exp(-((v-.86+.054*cos(11*s))/.072)**2)
    edge = min(1., max(0., (abs(x)-.69)*13))
    x += (.012 + gather*.28)*edge*(1 if u>.5 else -1)
    y += (.016+gather*.88+.004*sin(33*s+9*v))*(1-edge)
    if y > .539:
        y = .539 + .021*(1-exp(-((y-.539)/.021)))
    return (x, y, z), (s*5, v)


blanket = grid("Woven throw", throw, 98, 28, runner)
pad = blanket.modifiers.new("Hem", "SOLIDIFY")
pad.use_rim_only = True
pad.thickness = .009
pad.offset = -1


def contact_shading():
    # Bake short-range ambient occlusion into the textiles only. No room,
    # sun or orientation is baked, so the bed remains fully movable.
    bpy.ops.object.select_all(action="SELECT")
    bpy.ops.object.convert(target="MESH")
    points, faces = [], []
    for obj in bpy.context.scene.objects:
        offset = len(points)
        points.extend(obj.matrix_world @ v.co for v in obj.data.vertices)
        faces.extend([offset+i for i in f.vertices] for f in obj.data.polygons)
    tree = BVHTree.FromPolygons(points, faces)
    rays = []
    # Equal-area Fibonacci sampling. The summed positive dot product is
    # approximately one quarter of the sample count on a full sphere.
    samples = 96
    for i in range(samples):
        z = 2*(i+.5)/samples-1
        r = (1-z*z)**.5
        rays.append(Vector((r*cos(i*2.39996), r*sin(i*2.39996), z)))
    for obj in bpy.context.scene.objects:
        data = obj.data
        if data.materials[0] in [frame, reveal] or obj.name in ["Mattress", "Headboard"]:
            continue
        colour = data.color_attributes.new(name="Contact", type="FLOAT_COLOR", domain="POINT")
        world = obj.matrix_world
        normals = world.to_3x3().inverted().transposed()
        for vertex in data.vertices:
            normal = (normals @ vertex.normal).normalized()
            start = world @ vertex.co + normal*.0015
            blocked = 0
            for ray in rays:
                cosine = normal.dot(ray)
                if cosine > 0:
                    distance = tree.ray_cast(start, ray, .18)[3]
                    if distance is not None:
                        blocked += cosine*(1-distance/.18)
            shade = max(.39, 1-.97*blocked/(samples/4))
            colour.data[vertex.index].color = (shade, shade, shade, 1)


def export(path):
    bpy.ops.export_scene.gltf(filepath=str(path), export_format="GLB", export_apply=True,
                              export_image_format="JPEG", export_jpeg_quality=86, export_yup=True,
                              export_vertex_color="ACTIVE" if path == OUT else "MATERIAL")
    print(path, path.stat().st_size)


contact_shading()
export(OUT)
if "--bed-only" in sys.argv:
    sys.exit(0)

# A separate compact chest. Recess each drawer face, and reserve the last
# 30 mm of the measured depth for the two sets of turned brass pulls.
bpy.ops.object.select_all(action="SELECT")
bpy.ops.object.delete()
brass = bpy.data.materials.new("Brushed brass")
brass.use_nodes = True
metal = brass.node_tree.nodes.get("Principled BSDF")
metal.inputs["Base Color"].default_value = (.61, .325, .095, 1)
metal.inputs["Metallic"].default_value = .85
metal.inputs["Roughness"].default_value = .29
shadow = material("Recess", (.23, .144, .078), oak)
panel("Case", shadow, (0, .437, -.025), (.732, .626, .376), .004)
# The back is visible when the chest is placed facing a wall.
for i in range(3):
    panel("Backing", frame, (0, .236 + .207*i, -.219), (.72, .206, .007), .001)
panel("Top", frame, (0, .785, -.008), (.8, .03, .434), .006)
panel("Plinth", frame, (0, .116, -.012), (.77, .032, .401), .003)
panel("Lip", frame, (0, .762, -.012), (.778, .016, .405), .002)
for side in [-1, 1]:
    panel("Side", frame, (side*.373, .443, -.013), (.026, .622, .409), .003)
    for end in [-1, 1]:
        panel("Leg", frame, (side*.33, .05, end*.16-.017), (.047, .1, .047), .004)
for i in range(3):
    y = .236 + .207*i
    panel("Drawer", frame, (0, y, .178), (.712, .202, .029), .004)
    for side in [-1, 1]:
        x = side*.205
        for z, radius, length in [(.194, .016, .004), (.202, .006, .016), (.217, .014, .016)]:
            bpy.ops.mesh.primitive_cylinder_add(vertices=16, radius=radius, depth=length,
                                               location=(x, -z, y), rotation=(pi/2, 0, 0))
            knob = bpy.context.object
            knob.data.materials.append(brass)
            bevel = knob.modifiers.new("Rim", "BEVEL")
            bevel.width = .0015
            bevel.segments = 2
# Combine static components by material to limit draw calls.
bpy.ops.object.select_all(action="SELECT")
bpy.ops.object.convert(target="MESH")
bpy.ops.object.join()
bpy.context.object.name = "Three drawer chest"
export(OUT.with_name("dresser-oak.glb"))
