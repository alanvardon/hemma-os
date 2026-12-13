"""Generate the 160 × 200 cm bed and oak chest with Blender 4.5.17 LTS (see ASSETS.md)."""
from math import cos, exp, pi, sin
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


def normal_texture(name, height):
    # Height is in texels, with Y pointing up in the source Blender image.
    gy, gx = np.gradient(height)
    normals = np.stack((-gx, -gy, np.ones_like(gx)), axis=2)
    normals /= np.linalg.norm(normals, axis=2, keepdims=True)
    image = bpy.data.images.new(name, width=height.shape[1], height=len(height), alpha=False)
    image.colorspace_settings.name = 'Non-Color'
    rgba = np.ones((*height.shape, 4), dtype=np.float32)
    rgba[:, :, :3] = .5 + .5*normals
    image.pixels.foreach_set(rgba.ravel())
    image.pack()
    return image


def washed_linen():
    # One continuous piece of washed cloth across the whole duvet. Each
    # crease has a tight valley, a soft rolled lip and two tapered ends.
    n = 768
    rng = np.random.default_rng(175)
    y, x = np.indices((n, n))
    height = np.zeros((n, n))
    for _ in range(310):
        cx, cy = rng.uniform(0, n, 2)
        angle = rng.uniform(0, pi)
        span = rng.uniform(13, 69)
        width = rng.uniform(1.7, 5.)
        # Cluster the fine folds in fans along the pull of the linen.
        size = int(2*span+18)
        ys = slice(max(0, int(cy)-size), int(cy)+size)
        xs = slice(max(0, int(cx)-size), int(cx)+size)
        dx, dy = x[ys, xs]-cx, y[ys, xs]-cy
        along = (dx*cos(angle)+dy*sin(angle))/span
        across = (dy*cos(angle)-dx*sin(angle))/width
        across += rng.uniform(-1, 1)*along**2 + .26*np.sin(4*along+cx)
        crest = .52*np.exp(-.4*(across-1.6)**2) - np.exp(-across**2)
        crest -= .29*np.exp(-1.6*(across+2.9-.81*along)**2)
        height[ys, xs] += width*rng.uniform(.25, .75)*crest*np.exp(-along**2)
    # A softer field of small, interconnected puckers between the folds.
    for scale, depth in [(4, .09), (11, .24), (28, .27)]:
        tile = rng.standard_normal((n//scale+2, n//scale+2))
        u, v = x//scale, y//scale
        a, b = .5-.5*np.cos(pi*(x%scale)/scale), .5-.5*np.cos(pi*(y%scale)/scale)
        height += depth*((1-b)*((1-a)*tile[v,u] + a*tile[v,u+1])
                         + b*((1-a)*tile[v+1,u] + a*tile[v+1,u+1]))
    # Thread relief, local darkening in the valleys and slight dye variation.
    flax = scan("fabric")[::4, ::4]
    fibres = np.tile(flax/flax.mean()-1, (3, 3))
    tone = .885 + .45*fibres + .046*np.tanh(height)
    return texture("Washed flax", tone), normal_texture("Linen folds", height + .55*fibres)


grain = scan("floor-oak")
boards = np.vstack([grain[708:822, 34:802], grain[838:952, 110:878]])
tone = boards / boards.mean()
oak = texture("Oak", .70 * tone**1.05)
# Subtle pores follow the same growth rings in raking light.
oak_normal = normal_texture("Oak pores", .75 * tone.reshape(114, 2, 384, 2).mean(axis=(1, 3)))
linen, linen_normal = washed_linen()
# Stagger the warp and weft over the scanned flax and vary the yarn
# thickness between rows. This tight weave is independent of the duvet.
flax = scan("fabric").reshape(256, 4, 256, 4).mean(axis=(1,3))
flax = flax/flax.mean() - 1
v, u = np.indices(flax.shape) * (pi/4)
warp = np.cos(u + .28*np.sin(.25*v) + 2.4*flax)
weft = np.cos(v + .22*np.sin(.5*u) - 1.7*flax)
loop = warp*weft + .45*(warp**2 + weft**2 - 1)
canvas = texture("Upholstery", .86 + 1.12*flax + .05*loop)
canvas_normal = normal_texture("Woven slubs", .24*loop + 1.06*flax)

# A narrow double stripe in a woven herringbone runner.
v, u = np.indices((256, 256)) / 256
rib = np.cos(2*pi*(v*45 + 3*np.abs(np.mod(6*u, 1)-.5)))
border = np.minimum(v, 1-v)
stripe = ((border > .079) & (border < .112)) | ((border > .126) & (border < .137))
yarn = np.random.default_rng(173).normal(0, .04, u.shape)
wool = texture("Twill", .89 + .11*rib + .044*np.sin(u*160*pi) - stripe*.41 + yarn)
wool_normal = normal_texture("Twill ribs", .38*rib + .15*np.sin(u*160*pi) - stripe*.42 + yarn)


def material(name, colour, image=linen, strength=.85):
    mat = bpy.data.materials.new(name)
    mat.use_nodes = True
    nodes = mat.node_tree.nodes
    shader = nodes.get("Principled BSDF")
    shader.inputs["Roughness"].default_value = .46 if image == oak else .9
    tex = nodes.new("ShaderNodeTexImage")
    tex.image = image
    tint = nodes.new("ShaderNodeMix")
    tint.data_type = "RGBA"
    tint.blend_type = "MULTIPLY"
    tint.inputs[0].default_value = 1
    tint.inputs[7].default_value = (*colour, 1)
    mat.node_tree.links.new(tex.outputs["Color"], tint.inputs[6])
    mat.node_tree.links.new(tint.outputs[2], shader.inputs["Base Color"])
    if image in (linen, wool, canvas, oak):
        normal = nodes.new("ShaderNodeTexImage")
        normal.image = {linen: linen_normal, wool: wool_normal, canvas: canvas_normal, oak: oak_normal}[image]
        relief = nodes.new("ShaderNodeNormalMap")
        relief.inputs["Strength"].default_value = strength
        mat.node_tree.links.new(normal.outputs["Color"], relief.inputs["Color"])
        mat.node_tree.links.new(relief.outputs["Normal"], shader.inputs["Normal"])
    return mat


frame = material("Oiled oak", (.78, .484, .262), oak, strength=.45)
throw = material("Oatmeal twill", (.79, .536, .32), wool)
sage = material("Sage upholstery", (.214, .342, .278), canvas, strength=.56)
cotton = material("Ivory linen", (1, .967, .876), strength=.69)
blue = material("Washed blue linen", (.37, .538, .63))
hem = material("Folded linen", (.53, .68, .74))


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
                # Follow the longest edge of each face. Stay inside one
                # scanned plank and cut successive drawers from different areas.
                along, across = (d, h) if abs(face.normal.x) > .5 else (w, d if abs(face.normal.z) > .5 else h)
                if across > along:
                    a, b, across = b, a, along
                mid = .25 if y < .43 else .75
                offset = .22*sin(14*y) if name in {"Drawer", "Backing"} else 0
                uv = (.5 + offset + a*min(.68, .96/max(w, d, h)), mid + b*min(2.4, .44/across))
            else:
                scale = 5.5 if mat == sage else 3
                uv = (a*scale, b*scale)
            data.uv_layers.active.data[i].uv = uv
    rounded = obj.modifiers.new("Soft edges", "BEVEL")
    rounded.width = bevel
    rounded.segments = 2 if name in {"Rail", "Foot", "Reveal", "Cap", "Platform", "Apron"} else 3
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
    # Concentrate samples on the narrow pinch and rolled lips where the
    # cover is drawn into each seam. Slight gathers run across the stitch.
    channel = min(7, int(u*8))
    f = .5 - .5*cos(pi*(u*8-channel))
    x = ((channel+f)/8-.5)*1.56
    y = .37 + .607*(.5-.5*cos(pi*v))
    x += .0013*sin(24*y+16*x)*sin(pi*u)
    seam = min(f, 1-f)
    depth = .014 + .047*sin(pi*f)**.46 + .003*exp(-((seam-.054)/.055)**2)
    depth += .0033*sin(61*y+16*x+sin(17*y))*exp(-12*seam)
    depth *= sin(pi*v)**.44
    return (x, y, -.919 + depth), (x*5.5 + .04*sin(2*pi*f), y*5.5)


grid("Channel tufting", sage, 96, 14, upholstery, True)


def headboard_welt(u, v):
    # A continuous fabric cord around both top corners, seated between
    # the padded face and its backing. Only the returns need short spans.
    step = round(u*34)
    if step <= 6:
        x, y, angle = -.78, .38+.565*step/6, pi
    elif step >= 28:
        x, y, angle = .78, .38+.565*(34-step)/6, 0
    elif 11 <= step <= 23:
        x, y, angle = .748*(step-17)/6, .977, pi/2
    else:
        side = -1 if step < 11 else 1
        angle = pi/2 - side*(abs(step-17)-6)*pi/10
        x, y = side*.748+.032*cos(angle), .945+.032*sin(angle)
    radius = .005*cos(2*pi*v)
    z = -.91 + .005*sin(2*pi*v)
    return (x+radius*cos(angle), y+radius*sin(angle), z), ((x+.78)*3+(y-.38)*2, v*.09)


grid("Headboard welt", sage, 34, 7, headboard_welt)


def pillow(side):
    # The compressed lower edge rests on the mattress. Pull the case taut
    # across the crown, with short, tapering tucks from the pinched edges.
    accent = side == 0
    mat = throw if accent else cotton
    width, rise, lean, loft = (.29, .118, .059, .081) if accent else (.358, .168, .17, .124)

    if not accent:
        # One case has settled further down the channels than its partner.
        rise += .011*side
        lean += .012 - .005*side
        loft += .013-.006*side

    def face(u, v, front):
        a, b = 2*u-1, 2*v-1
        # Round the stuffed corners and gather the loose cover at the hem.
        # Concentrate vertices near the seam so the filling rolls into it.
        a = .63*a + .37*sin(pi*a/2)
        b = .63*b + .37*sin(pi*b/2)
        fluff = ((1-a*a)*(1-b*b))**.38
        crease = .007*sin(17*a+5*b+side*2)*b**4 + .011*sin(14*b-6*a)*a**4
        for start, direction in [(-.72,.24), (-.54,-.27), (.21,.17), (.77,-.32)]:
            f = a-start + direction*(b-1) + .09*sin(2*b+side)
            # A valley from the pinched hem, flanked by twin soft ridges.
            crease += (.011*exp(-35*f*f)-.063*exp(-235*f*f))*exp(-3.2*(1-b))
            crease -= .035*exp(-210*(f+.07)**2-6*(1+b))
        crease += .009*sin(18*b+3*sin(6*a)+side)*abs(a)**3
        crease += .004*sin(26*a+5*b+side*2)*b**4
        if not accent:
            # Heavy filling settles in the lower half. The side seam pulls
            # a few radiating creases into the bulging front of the case.
            crease -= .007*b
            for start, direction in [(-.39,.48), (-.18,-.21), (.44,-.64)]:
                fold = b-start+.08*side+direction*(1-abs(a))
                crease -= .031*exp(-154*fold*fold-4*(1-abs(a)))
        depth = front*(loft+crease*1.8)*fluff + .25*crease
        # A gentle sag between opposing corners, with mismatched angles.
        x = side*.37 + width*a*(.93+.055*b*b) + .015*b*side
        y = rise*b*(.93+.07*a*a) + .012*sin(4*a-2*b+side)*max(abs(a), abs(b))
        corner = (a*b)**6
        x -= .028*a*corner
        y -= .018*b*corner
        if accent:
            y -= .016*exp(-9*(a-.23)**2)*v**3
            return (x-.047, .59+y+.41*depth-.012*a, -.371-lean*b+.91*depth+.025*a), (a+1, .5+.5*b)
        # Slump the inner crown and tuck one upper corner into the filling.
        slump = exp(-9*(a+.28*side+.14)**2)*(.5+.5*b)**3
        y += .625 + .66*depth + .017*side*a + .021*a*a*b - (.04+.014*side)*slump
        x += .013*b + .006*side*sin(4*b+a) - .023*side*v
        z = -.647 - lean*b + .75*depth + .023*a - .008*side
        # The visible width carries nearly a full repeat of the linen.
        return (x,y,z+.055*slump), (.5+.46*side*a, .5+.27*b+.16*side)

    # Run the welt through every vertex of the visible case perimeter.
    # The coarser rear grid shares every third row on the vertical edges.
    nx, ny = 39, 27
    perimeter = 2*(nx + ny)
    for sign in [1, -1]:
        grid("Cushion" if accent else "Pillow", mat, nx, ny if sign > 0 else ny//3,
             lambda u,v: face(u,v,sign), sign > 0)

    def piping(u, v):
        step = round(u*perimeter)
        if step <= nx:
            a, b = step/nx, 0
        elif step <= nx+ny:
            a, b = 1, (step-nx)/ny
        elif step <= 2*nx+ny:
            a, b = (2*nx+ny-step)/nx, 1
        else:
            a, b = 0, (perimeter-step)/ny
        (x, y, z), _ = face(a, b, 1)
        radius = .0028*cos(2*pi*v)
        thickness = .0028*sin(2*pi*v)
        return (x+radius*(2*a-1), y+radius*(2*b-1)+thickness, z+thickness-radius*(2*b-1)), (u*.65, v*.008)

    grid("Pillow welt", mat, perimeter, 4, piping, True)


for side in [-1, 1, 0]:
    pillow(side)


def relax_quilt(u, v):
    # Cut the sheet slightly oversize. The two sides have unequal slack,
    # and the edge at the shoulders has already been doubled back.
    x = 1.798*u - .897
    top = -.43 + .042*np.sin(4*x-.08) + .038*x - .025*np.exp(-30*(x+.2)**2)
    foot = 1.057 + .017*np.sin(5*x+.23) + .01*np.cos(15*x) + .007*np.sin(23*x-.3)
    z = top + (foot-top)*v
    warp = np.stack((x, z), axis=-1)

    # Start wrapped around the mattress, fanning the excess into the corners.
    dx = np.maximum(0, abs(x)-.648)
    dz = np.maximum(0, z-.824)
    distance = np.hypot(dx, dz)
    angle = np.minimum(pi/2, distance/.107)
    scale = .107*np.sin(angle)/np.maximum(distance, 1e-8)
    drop = .107*(1-np.cos(angle)) + np.maximum(0, (dx**5+dz**5)**.2-.107*pi/2)
    # Tufts of filling have varying loft. Start a few creases where
    # the fabric was pulled up, then let gravity settle the shell.
    loft = .008*np.sin(6*x-5*z) + .011*np.sin(10*z+2*x+.7*np.cos(8*x))
    for cx, cz, slope, width, span in [
        (-.54,.02,.28,.045,.36), (.4,.04,-.48,.065,.37),
        (.13,.35,.72,.034,.25), (-.18,.19,-.38,.05,.22),
        (-.41,.7,-.85,.043,.25), (.53,.73,.68,.054,.21),
    ]:
        across = (x-cx+slope*(z-cz)+.016*np.cos(z*17+cx))/width
        loft += .025*(np.exp(-.32*(across-1.6)**2) - .56*np.exp(-across**2))*np.exp(-((z-cz)/span)**2)
    # Short branching gathers radiate inward from the folded edge.
    rng = np.random.default_rng(179)
    for _ in range(32):
        cx, cz = rng.uniform(-.74, .74), rng.uniform(-.3, .7)
        slope = rng.uniform(-1.4, 1.4)
        width = rng.uniform(.023, .06)
        span = rng.uniform(.08, .23)
        f = (x-cx+slope*(z-cz)+.009*np.sin(z*29+cx))/width
        loft += .013*(np.exp(-(f-.95)**2)-np.exp(-f*f))*np.exp(-((z-cz)/span)**2)
    loft -= .032*np.exp(-v*65)
    shape = np.stack((x+np.sign(x)*dx*(scale-1), .49-drop+loft, z+dz*(scale-1)), axis=-1)

    # Position-based dynamics in metres. The grid retains the flat pattern's
    # yarn lengths in both directions. Softer diagonals resist shear and
    # two-step links resist bending. Each pair gets equal opposite corrections.
    def length(a):
        return np.sqrt(np.sum(a*a, axis=-1, keepdims=True))

    # Tuck excess cloth into a dart at each foot corner. Without that
    # taper the flat pattern buckles over itself at the lip of the frame.
    dart = np.clip(np.minimum(dx, dz)/.14, 0, 1)[..., None]

    def rest(a, b):
        tuck = .5*(dart[a]+dart[b])
        return (1-tuck)*length(warp[a]-warp[b])*1.018 + tuck*length(shape[a]-shape[b])

    links = []
    for step, stiffness in [(1,.29), (2,.1)]:
        for a, b in [(np.s_[:-step,:], np.s_[step:,:]), (np.s_[:,:-step], np.s_[:,step:])]:
            links.append((a, b, stiffness, rest(a, b)))
    for a, b in [(np.s_[:-1,:-1], np.s_[1:,1:]), (np.s_[:-1,1:], np.s_[1:,:-1])]:
        links.append((a, b, .13, rest(a, b)))

    # Inflate the mattress collision surface by the thickness of the
    # filling. Pin only the shoulder fold. The suspended hem is free to fall.
    radius = .099 + loft[..., None]*np.cos(angle[..., None])
    # The free edge is thicker where the cover gathers at a corner.
    shape[..., 2] += (.009*np.sin(17*x+1.3*z)+.007*np.cos(32*x-z))*np.clip((z-.86)/.13,0,1)
    shape[..., 0] += .009*np.sin(24*z+2*x)*np.sin(9*z)*np.clip((abs(x)-.69)/.15,0,1)
    for start, bias in [(-.59, -.35), (-.38, .62), (.14, -.31), (.44, .36), (.62, -.28)]:
        across = (x-start+bias*(z-1))/.037
        tuck = .024*np.exp(-((z-1)/.17)**2)
        shape[..., 2] += tuck*(np.exp(-.6*across**2)-.45*np.exp(-(across+1.5)**2))
        shape[..., 1] += .55*tuck*np.exp(-.55*(across+1.5)**2)
    shape[..., 1] = np.maximum(.294, shape[..., 1])
    p = shape.copy()
    velocity = np.zeros_like(p)
    for _ in range(72):
        velocity[..., 1] -= 9.81*.006**2
        q = p + velocity
        delta = np.zeros_like(q)
        for a, b, strength, target in links:
            d = q[b]-q[a]
            correction = d*(strength*(1-target/np.maximum(length(d), 1e-8)))
            delta[a] += correction
            delta[b] -= correction
        # Relax simultaneous corrections from the twelve links at each interior node.
        # Down retains some of its loft against gravity. A weak restoring
        # force also models the cover's friction against the filling.
        q += .42*delta + (.022+.11*dart)*(shape-q)
        # The down filling resists tight creases. Smooth across adjacent
        # points to distribute bending forces before projecting collisions.
        q[1:-1,1:-1] += .058*(q[:-2,1:-1]+q[2:,1:-1]+q[1:-1,:-2]+q[1:-1,2:]-4*q[1:-1,1:-1])
        outward = q-np.clip(q, [-.648, 0, -.842], [.648, .377, .824])
        dist = length(outward)
        q += outward*np.maximum(0, radius/np.maximum(dist, 1e-8)-1)
        # The oak lip arrests the hanging edge. Reserve space for the throw.
        q[..., 1] = np.maximum(.279, q[..., 1])
        q[..., 0] = np.clip(q[..., 0], -.757, .757)
        q[..., 2] = np.minimum(.977, q[..., 2])
        q[0] = shape[0]
        velocity = .73*(q-p)
        p = q
    # Fail generation if a constraint diverges, before replacing the GLB.
    if not np.isfinite(p).all() or any(np.linalg.norm(np.diff(p, axis=k), axis=2).max() > .04 for k in (0, 1)):
        raise ValueError("Duvet simulation did not settle")
    return p


def filtered(points, rounds):
    for _ in range(rounds):
        pad = np.pad(points, ((1,1),(1,1),(0,0)), mode="edge")
        points = .4*points+.15*(pad[:-2,1:-1]+pad[2:,1:-1]+pad[1:-1,:-2]+pad[1:-1,2:])
    return points


nx, ny = 106, 96
uv = np.meshgrid(np.linspace(0, 1, nx+1), np.linspace(0, 1, ny+1))
# Blend the crease normals over adjacent stitches. Give the last stitches
# of each dart a few millimetres of drop to keep the rolled edge facing out.
quilt = filtered(relax_quilt(*uv), 2)
for i in [0, -1]:
    quilt[-1, i, 1] = max(.279, quilt[-2, i, 1]-.006)
normals = np.cross(*np.gradient(filtered(quilt, 3), axis=(0, 1)))
normals /= np.maximum(1e-8, np.linalg.norm(normals, axis=-1, keepdims=True))


def fitted(u, v, lift):
    # Interpolate the relaxed surface. Offset along the local normal, even
    # where the duvet hangs vertically and lifting straight up would clip.
    x, y = u*nx, v*ny
    i, j = min(nx-1, int(x)), min(ny-1, int(y))
    a, b = x-i, y-j

    def sample(data):
        return ((1-b)*((1-a)*data[j,i] + a*data[j,i+1]) +
                b*((1-a)*data[j+1,i] + a*data[j+1,i+1]))

    normal = sample(normals)
    # The sides sit against the oak rails and compress the filling.
    lift *= 1 - .55*abs(normal[0])**2
    p = sample(quilt) + lift*normal
    if p[1] > .536:
        p[1] = .536 + .024*(1-exp(-((p[1]-.536)/.014)))
    return p


def turnback(u, v):
    t = v*(.175+.022*sin(6*u+.3)-.016*sin(15*u-.4)+.007*cos(26*u))
    puff = .014 + (.054+.009*cos(12*u+3*v)+.008*sin(41*u+7*v))*sin(pi*v)**.57
    puff -= .008*exp(-((v-.83)/.085)**2)
    return fitted(u, t, puff), (u, .24-.21*v)


def runner(u, v):
    s = .013 + .973*u
    t = .548 + .329*v + .024*sin(6*s+.6) + .015*sin(9*s+3*v) + .024*s
    t += .008*cos(17*s+v) + .006*sin(27*s-2*v)
    # A heavier folded selvage flattens the centre of the throw.
    gather = .031*exp(-((v-.24-.084*sin(6*s))/.12)**2)
    gather += .013*exp(-((v-.60-.16*cos(7*s))/.19)**2)
    gather += .008*exp(-((v-.92+.023*sin(11*s))/.071)**2)
    # Uneven tension pulls a raised fold towards one end of the hem.
    for cx, cv, slope in [(.2,.37,1.4), (.49,.14,-1.7), (.75,.61,.8)]:
        f = (v-cv-slope*(s-cx)+.015*sin(35*s))/.076
        gather += .019*exp(-f*f-65*(s-cx)**2)
    gather += .005*sin(21*s+14*v+1.7*sin(s*13))*sin(pi*v)
    lift = .012 + gather*max(.22, 1-abs(2*s-1)**6)
    return fitted(s, t, lift), (s*4, v)


def textile(name, mat, width, height, surface, thickness):
    cloth = grid(name, mat, width, height, surface)
    pad = cloth.modifiers.new("Quilt thickness", "SOLIDIFY")
    pad.thickness = thickness
    pad.use_rim_only = True
    pad.offset = -1


textile("Duvet", blue, nx, ny, lambda u,v: (quilt[round(v*ny),round(u*nx)], (u,v)), .023)
textile("Turnback", hem, nx, 19, turnback, .017)
textile("Woven throw", throw, 98, 28, runner, .009)


def fringe():
    points, faces, coords = [], [], []
    rng = np.random.default_rng(411)
    # Short knotted loops sit on the selvage. Both ends are sewn into
    # the actual exported edge rather than floating over the duvet.
    for i in range(98):
        a, uv = runner(i/98, 1)
        b, _ = runner((i+1)/98, 1)
        tangent = (b-a)/np.linalg.norm(b-a)
        inner, _ = runner((i+.5)/98, 27/28)
        n = np.cross((a+b)/2-inner, tangent)
        n /= np.linalg.norm(n)
        reach = np.cross(tangent, n)*rng.uniform(.007, .017)
        for step in range(5):
            k = len(points)
            angle = pi*step/4
            centre = (a+b)/2 - .005*cos(angle)*tangent + sin(angle)*reach - .002*n
            side = cos(angle)*tangent - sin(angle)*np.cross(tangent, n)
            for j in range(3):
                phi = 2*pi*j/3
                points.append(centre + .0027*(cos(phi)*side + sin(phi)*n))
                coords.append((uv[0]+j*.018, .32+step*.028))
                if step:
                    q = (j+1)%3
                    faces.append((k-3+j,k-3+q,k+q,k+j))
    mesh("Knotted edge", throw, points, faces, coords)


fringe()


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
                              export_image_format="JPEG", export_jpeg_quality=80 if path == OUT else 86, export_yup=True,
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
shadow = material("Recess", (.23, .144, .078), oak, strength=.45)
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
