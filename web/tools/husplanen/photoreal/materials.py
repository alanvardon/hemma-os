"""Shared Cycles materials. UVs are metres, so each scan is repeated at the
size it was photographed. Colours are linear reflectances."""
import json
from pathlib import Path

import bpy
import numpy as np

SIZE = {  # metres covered by one repeat (Poly Haven's published dimensions)
    'oak_veneer_01': 1.83, 'ash_veneer': 1.0, 'white_oak_veneer': .5, 'rough_linen': .271, 'wool_boucle': .315,
    'poly_wool_herringbone': .270, 'hessian_230': .269, 'painted_plaster_wall': 2.0, 'clay_roof_tiles_02': 2.5, 'cotton_jersey': .264,
}


class Nodes:
    """A thin wrapper: call a node type, pass inputs by name or index."""

    def __init__(self, name):
        self.mat = bpy.data.materials.new(name)
        self.mat.use_nodes = True
        self.t = self.mat.node_tree
        self.bsdf = self.t.nodes['Principled BSDF']
        self.out = self.t.nodes['Material Output']

    def __call__(self, kind, *args, props=None, out=0, **inputs):
        n = self.t.nodes.new('ShaderNode' + kind)
        for k, v in (props or {}).items():
            setattr(n, k, v)
        for k, v in [*enumerate(args), *inputs.items()]:
            self.set(n, k.replace('_', ' ') if isinstance(k, str) else k, v)
        return n.outputs[out]

    def set(self, n, key, v):
        if v is None:
            return
        s = n.inputs[key]
        if isinstance(v, bpy.types.NodeSocket):
            self.t.links.new(v, s)
        else:
            s.default_value = (*v, 1) if s.type == 'RGBA' and len(v) == 3 else v

    def web(self, **kw):
        """What the browser needs to rebuild this material (see web_export.py)."""
        self.mat['web'] = json.dumps(kw)
        return self.mat

    def p(self, **kw):
        for k, v in kw.items():
            self.set(self.bsdf, k.replace('_', ' '), v)
        return self.mat

    def math(self, op, a, b=None, c=None, clamp=False):
        args = [v for v in (a, b, c) if v is not None]
        return self('Math', *args, props={'operation': op, 'use_clamp': clamp})

    def mix(self, fac, a, b, blend='MIX'):
        n = self.t.nodes.new('ShaderNodeMix')
        n.data_type, n.blend_type = 'RGBA', blend
        self.set(n, 0, fac)
        self.set(n, 6, a)
        self.set(n, 7, b)
        return n.outputs[2]

    def ramp(self, v, lo, hi, a=0., b=1.):
        return self('MapRange', v, lo, hi, a, b)

    def noise(self, co, scale, detail=2., rough=.5):
        return self('TexNoise', props={'noise_dimensions': '3D'}, Vector=co, Scale=scale, Detail=detail, Roughness=rough)


class Library:
    def __init__(self, root):
        self.root = Path(root) / 'assets/textures'
        self.means = {}

    def image(self, tex, key):
        f = next((self.root / tex).glob(key + '.*'))
        im = bpy.data.images.load(str(f), check_existing=True)
        im.colorspace_settings.name = 'sRGB' if key == 'diffuse' else 'Non-Color'
        return im

    def mean(self, tex):
        if tex not in self.means:
            im = self.image(tex, 'diffuse').copy()
            im.scale(64, 64)
            px = np.array(im.pixels[:]).reshape(-1, 4)[:, :3]
            lin = np.where(px <= .04045, px / 12.92, ((px + .055) / 1.055) ** 2.4)
            self.means[tex] = lin.mean(0)
            bpy.data.images.remove(im)
        return self.means[tex]

    def coords(self, n, tex, uv=None, rot=0., offset=None, scale=1.):
        co = uv or n('UVMap')
        k = 1 / (SIZE[tex] * scale)
        return n('Mapping', Vector=co, Location=offset, Rotation=(0, 0, rot), Scale=(k, k, k))

    def detail(self, n, tex, co, contrast=1.):
        """The scan's light and dark divided by its mean: multiplies a chosen
        colour without changing its average."""
        img = n('TexImage', co, props={'image': self.image(tex, 'diffuse')})
        lum = n('RGBToBW', img)
        m = float(self.mean(tex) @ np.array([.2126, .7152, .0722]))
        return n.math('ADD', n.math('MULTIPLY', n.math('SUBTRACT', n.math('DIVIDE', lum, m), 1.), contrast), 1.)

    def normal(self, n, tex, co, strength, under=None):
        nor = n('NormalMap', strength, n('TexImage', co, props={'image': self.image(tex, 'nor_gl')}), props={'uv_map': ''})
        return nor

    # --- Building
    def paint(self, name='WallPaint', colour=(.805, .805, .795), rough=.62, roller=1., uneven=1.):
        n = Nodes(name)
        co = n('NewGeometry')
        fine = n.noise(co, 420, 3, .6)
        medium = n.noise(co, 95, 2)
        broad = n.noise(co, 1.5, 1)
        b = n('Bump', Strength=1., Distance=.00022 * roller, Height=fine)
        b = n('Bump', Strength=1., Distance=.00035 * roller, Height=medium, Normal=b)
        if uneven:
            b = n('Bump', Strength=1., Distance=.006 * uneven, Height=broad, Normal=b)
        tone = n.ramp(n.noise(co, 2.3, 3), .3, .7, .975, 1.0)
        n.web(colour=[c * .9875 for c in colour], rough=rough, plaster=True)  # the mean of `tone`
        return n.p(Base_Color=n('VectorMath', colour, (0, 0, 0), props={'operation': 'SCALE'}, Scale=tone),
                   Roughness=n.ramp(n.noise(co, 7, 3), .3, .7, rough - .05, rough + .06), Normal=b)

    def joinery(self, name='Joinery', colour=(.79, .785, .765), rough=.36):
        n = Nodes(name)
        co = n('NewGeometry')
        n.web(colour=colour, rough=rough)
        brush = n('Bump', Strength=1., Distance=.00005, Height=n.noise(co, 260, 2))
        return n.p(Base_Color=colour, Roughness=n.ramp(n.noise(co, 9, 3), .3, .7, rough - .06, rough + .08), Normal=brush)

    def floor(self, name='OakFloor', tones=((.56, .475, .365), (.68, .59, .47)), rough=.42):
        """White-oiled oak, or another finish between two `tones`. Each board carries its own tone and scan offset."""
        n = Nodes(name)
        tex = 'oak_veneer_01'
        n.web(tex=tex, scale=1., rot=0., contrast=.62, normal=.55, rough=rough, boards=tones)
        tone = n('Attribute', props={'attribute_name': 'board'}, out=2)
        co = self.coords(n, tex)
        img = n('TexImage', co, props={'image': self.image(tex, 'diffuse')})
        grain = self.detail(n, tex, co, .62)
        hue = n.mix(n.ramp(tone, 0, 1), *tones)
        knots = n.mix(.08, hue, img)
        col = n('VectorMath', knots, props={'operation': 'SCALE'}, Scale=grain)
        world = n('NewGeometry')
        wear = n.noise(world, 3.2, 4, .6)
        rough = n.math('ADD', n.ramp(grain, .6, 1.3, .10, -.07), n.ramp(wear, .3, .7, rough - .05, rough + .10))
        nor = self.normal(n, tex, co, .55)
        nor = n('Bump', Strength=1., Distance=.0005, Height=n.noise(world, 14, 1), Normal=nor)
        return n.p(Base_Color=col, Roughness=rough, Normal=nor)

    def wood(self, name, tex, colour, rough=.45, contrast=.8, rot=0., normal=.4, uv=None):
        n = Nodes(name)
        n.web(tex=tex, scale=1., rot=rot, contrast=contrast, normal=normal, rough=rough, colour=colour, vary=True)
        vary = n('VectorMath', n('ObjectInfo', out=5), (7.3, 3.1, 0), props={'operation': 'MULTIPLY'})
        base = uv(n) if uv else n('UVMap')
        shifted = n('VectorMath', base, vary, props={'operation': 'ADD'})
        co = self.coords(n, tex, shifted, rot)
        d = self.detail(n, tex, co, contrast)
        return n.p(Base_Color=n('VectorMath', colour, props={'operation': 'SCALE'}, Scale=d),
                   Roughness=n.ramp(d, .6, 1.4, rough + .1, rough - .08), Normal=self.normal(n, tex, co, normal))

    def metal(self, name, colour, rough, brushed=False):
        n = Nodes(name)
        co = n('NewGeometry')
        n.web(colour=colour, rough=rough, metal=1.)
        return n.p(Base_Color=colour, Metallic=1., Roughness=n.ramp(n.noise(co, 9, 2), .3, .7, rough - .02, rough + .04),
                   Anisotropic=.5 if brushed else 0.)

    def plastic(self, name, colour, rough=.35, **kw):
        n = Nodes(name)
        n.web(colour=colour, rough=rough)
        return n.p(Base_Color=colour, Roughness=n.ramp(n.noise(n('NewGeometry'), 30, 2), .3, .7, rough - .04, rough + .05), **kw)

    # --- Cloth
    def cloth(self, name, tex, colour, *, contrast=.6, normal=.8, sheen=.15, rough=.9, sss=0., scale=1., rot=0., uv=None, tone=.05, through=0.):
        n = Nodes(name)
        n.web(tex=tex, scale=scale, rot=rot, contrast=contrast, normal=normal, rough=rough, colour=colour, sheen=sheen, through=through)
        co = self.coords(n, tex, uv(n) if uv else None, rot, scale=scale)
        d = self.detail(n, tex, co, contrast)
        slow = n.ramp(n.noise(n('TexCoord', out=3), 6, 3), .3, .7, 1 - tone, 1 + tone)
        col = n('VectorMath', colour, props={'operation': 'SCALE'}, Scale=n.math('MULTIPLY', d, slow))
        nor = self.normal(n, tex, co, normal)
        n.p(Base_Color=col, Roughness=rough, Normal=nor, Sheen_Weight=sheen, Sheen_Roughness=.45,
            Subsurface_Weight=sss, Subsurface_Radius=(1, .8, .6), Subsurface_Scale=.004)
        n.set(n.bsdf, 'Specular IOR Level', .25)
        if through:  # light passing through a single layer
            t = n('BsdfTranslucent', Color=col, Normal=nor)
            n.t.links.new(n('MixShader', through, n.bsdf.outputs[0], t), n.out.inputs[0])
        return n.mat

    # --- Glass
    def pane(self, name='Pane', tint=(.955, .975, .965)):
        """One pane as a single surface: both faces' reflections in one
        Fresnel mix, with straight transmission so daylight is sampled."""
        n = Nodes(name)
        # Cycles takes the back of a surface for the inside of the glass: undo that
        back = n('NewGeometry').node.outputs['Backfacing']
        f = n('Fresnel', IOR=n.math('ADD', 1.52, n.math('MULTIPLY', back, 1 / 1.52 - 1.52)))
        both = n.math('DIVIDE', n.math('MULTIPLY', f, 2.), n.math('ADD', f, 1.))
        cam = n('LightPath')
        lp = cam.node
        direct = n.math('MAXIMUM', lp.outputs['Is Shadow Ray'], lp.outputs['Is Diffuse Ray'])
        fac = n.math('MULTIPLY', both, n.math('SUBTRACT', 1., direct))
        see = n('BsdfTransparent', Color=tint)
        shine = n('BsdfAnisotropic', Color=(1, 1, 1), Roughness=.0)
        n.t.links.new(n('MixShader', fac, see, shine), n.out.inputs[0])
        return n.mat

    def solid_glass(self, name='Glass', tint=(.985, .995, .99), ior=1.5, rough=0.):
        n = Nodes(name)
        g = n('BsdfGlass', Color=tint, IOR=ior, Roughness=rough)
        lp = n('LightPath').node
        clear = n('BsdfTransparent', Color=(.93, .95, .94))
        n.t.links.new(n('MixShader', lp.outputs['Is Shadow Ray'], g, clear), n.out.inputs[0])
        return n.mat

    def shade(self, name='LampShade'):
        """Pleated cotton: half the light it does not absorb goes through."""
        n = Nodes(name)
        n.web(tex='rough_linen', scale=1., rot=0., contrast=.5, normal=0., rough=.9, colour=(.80, .70, .56), through=.52)
        co = self.coords(n, 'rough_linen', n('TexCoord', out=3))
        col = n('VectorMath', (.80, .70, .56), props={'operation': 'SCALE'}, Scale=self.detail(n, 'rough_linen', co, .5))
        d = n('BsdfDiffuse', Color=col)
        t = n('BsdfTranslucent', Color=col)
        n.t.links.new(n('MixShader', .52, d, t), n.out.inputs[0])
        return n.mat

    def bulb(self, on):
        n = Nodes('Bulb')
        if not on:
            return n.p(Base_Color=(.86, .85, .82), Roughness=.35)
        e = n('Emission', Color=n('Blackbody', 2700.), Strength=on)
        n.t.links.new(e, n.out.inputs[0])
        return n.mat

    def opal(self, on):
        """A ceiling lamp's white glass, `on` as bright as it shines."""
        n = Nodes('OpalGlass')
        n.web(colour=(.86, .86, .84), rough=.2)
        n.p(Base_Color=(.86, .86, .84), Roughness=.2)
        if on:
            self.shine(n.mat, on)
        return n.mat

    @staticmethod
    def shine(mat, strength):
        T, b = mat.node_tree, mat.node_tree.nodes['Principled BSDF']
        warm = T.nodes.new('ShaderNodeBlackbody')
        warm.inputs[0].default_value = 2700
        T.links.new(warm.outputs[0], b.inputs['Emission Color'])
        b.inputs['Emission Strength'].default_value = strength

    def picture(self, name, image, rough=.5):
        n = Nodes(name)
        return n.p(Base_Color=n('TexImage', n('UVMap'), props={'image': image}), Roughness=rough)
