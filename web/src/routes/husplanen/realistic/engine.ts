// Walk through a baked attic room. Its light comes from Cycles (see
// tools/husplanen/photoreal); the browser adds only reflections, weave, pile and
// Blender's own colour transform.
import * as THREE from 'three'
import { lookBy, roomFrom, startWalk, stepWalk, type RoomLayout, type Steps } from '../../../lib/husplanen/roomWalk'
import type { RoomFiles } from './pack'

type V3 = [number, number, number]
type Span = [number, number] // byte offset, element count
interface Mesh { light: string; material: string; index: Span; position: Span; normal: Span; uv: Span; uv1: Span; tint?: Span; vert?: Span }
interface Mat { name: string; rough: number; metal: number; colour: V3; map?: string; normal?: string; bump?: number }
interface Cam { at: V3; to: V3; lens: number; shift?: number; ev?: number }

export type Preset = 'overcast' | 'midday' | 'golden' | 'night'
const ORDER: Preset[] = ['overcast', 'midday', 'golden', 'night']
interface LightInfo {
  atlases: Record<string, [number, number]>
  probe: { size: [number, number]; at: V3 }
  lut: { size: number; lo: number; hi: number; exposure: number; cameras: Record<string, Cam> }
  outside: { top: number }
}

export interface RealisticRoom {
  presets: Preset[]
  setLight: (p: Preset) => Promise<void>
  /** Steps held down right now; read every frame. */
  steps: Steps
  look: (dx: number, dy: number) => void
  tap: (x: number, y: number) => void
  resize: () => void
  dispose: () => void
  /** For the comparison tool: stand exactly where a Cycles still was taken. */
  still: (camera: string | Cam) => void
  stats: () => { triangles: number; calls: number; frames: number[] }
}

export async function createRoom(host: HTMLElement, files: RoomFiles, first: Preset, debug = ''): Promise<RealisticRoom> {
  const [layout, desc, bin] = await Promise.all([files.json<RoomLayout>('room.json'), files.json<{ meshes: Mesh[]; materials: Mat[]; boxes?: number[][] }>('scene.json'), files.bytes('scene.bin')])
  const renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' })
  renderer.outputColorSpace = THREE.LinearSRGBColorSpace // the table already returns display values
  const canvas = renderer.domElement
  const scene = new THREE.Scene()
  const camera = new THREE.PerspectiveCamera(58, 1, 0.03, 60)
  camera.rotation.order = 'YXZ'
  const maxAniso = renderer.capabilities.getMaxAnisotropy()

  // --- Shared uniforms
  const area = roomFrom(layout)
  const { kz: KZ, ridge, knee, end: E } = area
  const slope = new THREE.Vector2(ridge - knee, KZ).normalize() // (z, y) of the outward ceiling normal
  // Furniture as [x0, z0, x1, z1, height]; unused places lie out of reach
  const corner = (x: number, z: number, top: number) => Array.from({ length: 8 }, (_, i) => {
    const b = desc.boxes?.[i]
    return b ? new THREE.Vector3(b[x], top ? b[top] : -2, b[z]) : new THREE.Vector3(1e4, 1e4, 1e4)
  })
  const U = {
    lut: { value: null as THREE.Data3DTexture | null }, lutRange: { value: new THREE.Vector3() }, gain: { value: 1 },
    probeAt: { value: new THREE.Vector3() }, room: { value: new THREE.Vector4(E, KZ, ridge * slope.y, 0) }, slope: { value: slope },
    probeMean: { value: 1 }, glare: { value: 0 },
    boxLo: { value: corner(0, 1, 0) }, boxHi: { value: corner(2, 3, 4) },
  }
  const GRADE = `
    uniform highp sampler3D lut; uniform vec3 lutRange; uniform float gain, glare;
    vec3 grade(vec3 c){
      if (glare > 0.) return min(max(c * gain - 1.2, 0.), 24.); // what the lens scatters
      vec3 l = (log2(max(c * gain, vec3(1e-6))) - lutRange.x) / (lutRange.y - lutRange.x);
      vec3 o = texture(lut, clamp(l, 0., 1.) * (lutRange.z - 1.) / lutRange.z + .5 / lutRange.z).rgb;
      float n = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(.06711056, .00583715))));
      return o + (n - .5) / 255.;
    }`
  const ROOM = `
    uniform vec3 probeAt; uniform vec4 room; uniform vec2 slope; uniform float probeMean; uniform vec3 boxLo[8], boxHi[8];
    float stretch; // how much smaller the thing looks from here than from the probe
    // The way from the probe to a point t along a ray
    vec3 seen(vec3 p, vec3 d, float t){
      vec3 q = p + d * t - probeAt;
      stretch = t / max(length(q), .1);
      return normalize(vec3(-q.x, q.y, -q.z)); // the probe image looks west at its centre
    }
    float toWall(vec3 p, vec3 d){
      float t = 1e3;
      #define PLANE(n, w) { float k = dot(n, d); if (k > 1e-4) t = min(t, max(.02, (w - dot(n, p)) / k)); }
      PLANE(vec3(-1., 0., 0.), 0.) PLANE(vec3(1., 0., 0.), room.x) PLANE(vec3(0., -1., 0.), 0.)
      PLANE(vec3(0., 0., 1.), room.y) PLANE(vec3(0., 0., -1.), room.y)
      PLANE(vec3(0., slope.y, slope.x), room.z) PLANE(vec3(0., slope.y, -slope.x), room.z)
      return t;
    }
    // The larger furniture: how much of a blurred ray, 'wide' radians across, it catches, and where
    float toThing(vec3 p, vec3 d, float wide, float wall, out float t){
      float most = 0.;
      t = wall;
      for (int i = 0; i < 8; i++) {
        if (boxLo[i].x > 1e3) break;
        vec3 a = (boxLo[i] - p) / d, b = (boxHi[i] - p) / d, near = min(a, b), far = max(a, b);
        float into = max(max(near.x, near.y), near.z), leave = min(min(far.x, far.y), far.z);
        bool hit = into < leave;
        if (leave < .03 || (hit && into < .03)) continue;
        vec3 c = .5 * (boxLo[i] + boxHi[i]);
        float at = hit ? clamp(dot(c - p, d), into, leave) : .5 * (into + leave);
        if (at < .03 || (hit ? into : at) > wall) continue;
        vec3 g = abs(p + d * at - c) - .5 * (boxHi[i] - boxLo[i]);
        float k = at * wide + .004, w = smoothstep(k, -k, length(max(g, 0.)) + min(max(g.x, max(g.y, g.z)), 0.));
        if (w > most) { most = w; t = hit ? into : at; }
      }
      return most;
    }`

  const textures = new Map<string, Promise<THREE.Texture>>()
  const picture = async (f: string, srgb: boolean) => {
    // Decoded straight from bytes: the content policy allows no blob: images
    const bmp = await createImageBitmap(new Blob([await files.bytes(f)], { type: 'image/jpeg' }), { imageOrientation: 'flipY', colorSpaceConversion: 'none' })
    const t = new THREE.Texture(bmp)
    t.flipY = false
    t.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace
    t.onUpdate = () => { bmp.close(); t.onUpdate = null }
    t.needsUpdate = true
    return t
  }
  const image = (f: string, srgb: boolean) => {
    if (!textures.has(f)) textures.set(f, picture(f, srgb).then((t) => {
      t.wrapS = t.wrapT = THREE.RepeatWrapping
      t.anisotropy = maxAniso
      return t
    }))
    return textures.get(f)!
  }

  /** Fibres as a stack of thin layers: height and spacing in metres. `sheet` is the size the light UVs span. */
  const PILE: Record<string, { layers: number; height: number; cell: number; cover: number; root: number; sheet: [number, number] }> = {
    Rug: { layers: 14, height: 0.0055, cell: 0.0015, cover: 1, root: 0.85, sheet: [1.7, 1.15] },
    ThrowWool: { layers: 6, height: 0.0032, cell: 0.0011, cover: 0.32, root: 0.85, sheet: [5.9, 5.9] },
  }
  /** ?debug=probe lays the reflection image over the room: it must line up. */
  const DEBUG: Record<string, string> = {
    probe: 'gl_FragColor.rgb = probe(seen(cameraPosition, normalize(vAt - cameraPosition), distance(vAt, cameraPosition)), 0.);',
    normal: 'gl_FragColor.rgb = .2 * (inverseTransformDirection(normal, viewMatrix) * .5 + .5);',
    light: 'gl_FragColor.rgb = E * .8;',
    shine: 'gl_FragColor.rgb = totalSpecular;',
  }
  const materials: THREE.MeshStandardMaterial[] = []
  const lit: { mat: THREE.MeshStandardMaterial; light: string }[] = []
  async function material(m: Mat, light: string, tint: boolean) {
    const mat = new THREE.MeshStandardMaterial({ roughness: m.rough, metalness: m.metal, vertexColors: tint, side: ['LampShade', 'BlindFabric', 'potted_plant_04'].includes(m.name) ? THREE.DoubleSide : THREE.FrontSide })
    mat.color.setRGB(...m.colour)
    if (m.map) mat.map = await image(m.map, true)
    if (m.normal) { mat.normalMap = await image(m.normal, false); mat.normalScale.setScalar(m.bump ?? 1) }
    const verts = light === 'verts'
    const pile = verts ? undefined : PILE[m.name]
    if (pile) mat.alphaToCoverage = true
    mat.defines = { ...mat.defines, ...(verts ? { VERTEX_LIGHT: '' } : {}) }
    mat.onBeforeCompile = (s) => {
      Object.assign(s.uniforms, U)
      // At an edge, antialiasing samples just outside the triangle: on a thin strip
      // that is another strip's light. Centroid sampling stays inside.
      const inside = (c: string) => c.replace(/varying vec2 vLightMapUv/, 'centroid varying vec2 vLightMapUv')
      s.vertexShader = s.vertexShader.replace('#include <uv_pars_vertex>', inside(THREE.ShaderChunk.uv_pars_vertex))
      s.fragmentShader = s.fragmentShader.replace('#include <uv_pars_fragment>', inside(THREE.ShaderChunk.uv_pars_fragment))
      s.vertexShader = s.vertexShader.replace('#include <common>', `#include <common>
        varying vec3 vAt;
        #ifdef VERTEX_LIGHT
          attribute vec3 light; centroid varying vec3 vLight;
        #endif`).replace('#include <begin_vertex>', `#include <begin_vertex>
        vAt = position;
        #ifdef VERTEX_LIGHT
          vLight = light;
        #endif`)
      s.fragmentShader = s.fragmentShader
        .replace('#include <common>', `#include <common>
          varying vec3 vAt;
          #ifdef VERTEX_LIGHT
            centroid varying vec3 vLight;
          #endif
          ${GRADE}${ROOM}`)
        .replace('#include <envmap_physical_pars_fragment>', `
          vec3 probe(vec3 d, float r){ return textureCubeUV(envMap, d, r).rgb; }
          vec3 getIBLRadiance(const in vec3 viewDir, const in vec3 normal, const in float roughness){
            vec3 r = normalize(mix(reflect(-viewDir, normal), normal, pow4(roughness)));
            r = inverseTransformDirection(r, viewMatrix);
            float t, wall = toWall(vAt, r), w = toThing(vAt, r, roughness * roughness, wall, t);
            vec3 q = seen(vAt, r, wall);
            vec3 c = probe(q, clamp(roughness * sqrt(clamp(stretch, .5, 4.)), 0., 1.));
            if (w > .01) {
              q = seen(vAt, r, t);
              c = mix(c, probe(q, clamp(roughness * sqrt(clamp(stretch, .5, 4.)), 0., 1.)), w);
            }
            // The probe hangs close above the bed and sees its sunlit part far larger than a door does:
            // on anything but a polished surface, no single bright thing may stand out
            return c * min(1., probeMean * mix(1e3, 1.5, smoothstep(.15, .32, roughness)) / max(luminance(c), 1e-5));
          }`)
        .replace('#include <lights_fragment_maps>', `
          #ifdef VERTEX_LIGHT
            vec3 E = max(vLight, vec3(0.));
          #else
            vec3 E = texture2D(lightMap, vLightMapUv).rgb;
          #endif
          #ifdef USE_NORMALMAP_TANGENTSPACE
            // The bake knows only the smooth surface: lean its light with the weave
            vec3 n0 = inverseTransformDirection(nonPerturbedNormal, viewMatrix), n1 = inverseTransformDirection(normal, viewMatrix);
            vec3 a = probe(vec3(-n0.x, n0.y, -n0.z), 1.), b = probe(vec3(-n1.x, n1.y, -n1.z), 1.);
            E *= clamp(luminance(b) / max(luminance(a), 1e-5), .35, 2.2);
          #endif
          // What the surface mirrors never reaches the paint beneath it
          irradiance += E * PI * (1. - EnvironmentBRDF(geometryNormal, geometryViewDir, vec3(.04), 1., material.roughness));
          // Nothing in shadow mirrors a bright room
          vec3 mirrored = getIBLRadiance(geometryViewDir, geometryNormal, material.roughness) * clamp(luminance(E) / probeMean * 1.6, 0., 1.);
          // Matte paint and cloth reflect whatever is around, not a picture of it
          radiance += mix(mirrored, E, smoothstep(.3, .6, material.roughness));`)
        .replace('#include <tonemapping_fragment>', (DEBUG[debug] ?? '') + 'gl_FragColor.rgb = grade(gl_FragColor.rgb);')
        .replace('#include <colorspace_fragment>', '')
    }
    if (pile) {
      const smooth = mat.onBeforeCompile
      mat.onBeforeCompile = (s, r) => {
        smooth(s, r)
        s.vertexShader = s.vertexShader.replace('varying vec3 vAt;', 'varying vec3 vAt; varying float vLayer;')
          .replace('#include <project_vertex>', `
            vLayer = float(gl_InstanceID) / ${(pile.layers - 1).toFixed(1)};
            // Tips lean a little, each patch its own way
            transformed += normal * vLayer * ${pile.height} + vec3(sin(position.z * 37. + position.x * 11.), 0., cos(position.x * 41.)) * vLayer * vLayer * ${pile.height * 0.35};
            #include <project_vertex>`)
        s.fragmentShader = s.fragmentShader.replace('varying vec3 vAt;', `varying vec3 vAt; varying float vLayer;
            float hash(vec2 p){ vec3 q = fract(vec3(p.xyx) * .1031); q += dot(q, q.yzx + 33.33); return fract((q.x + q.y) * q.z); }`)
          .replace('#include <map_fragment>', `#include <map_fragment>
            if (vLayer > 0.) {
              vec2 g = vLightMapUv * vec2(${pile.sheet.join(', ')}) / ${pile.cell}, c = floor(g);
              float tall = hash(c), here = step(hash(c + 71.), ${pile.cover.toFixed(2)});
              vec2 o = g - c - .5 - (vec2(hash(c + 13.), hash(c + 29.)) - .5) * .4;
              float w = .5 * (1. - vLayer / (.35 + .65 * tall));
              float a = here * smoothstep(0., max(fwidth(g.x), fwidth(g.y)) * .7 + .04, w - length(o));
              if (a < .04) discard;
              diffuseColor.a = a;
            }
            diffuseColor.rgb *= mix(${pile.root}, 1.3, vLayer);`)
      }
    }
    mat.customProgramCacheKey = () => (pile ? m.name : verts ? 'v' : 't')
    materials.push(mat)
    lit.push({ mat, light })
    return mat
  }

  const glassMat = (solid: boolean) => new THREE.ShaderMaterial({
    uniforms: { ...U, envMap: { value: null } }, transparent: true, depthWrite: false, side: THREE.DoubleSide,
    // What it mirrors comes on top of what lies behind, but white cannot get whiter
    blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcColorFactor,
    vertexShader: 'varying vec3 w, n; void main(){ w = position; n = normal; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.); }',
    fragmentShader: `varying vec3 w, n; uniform sampler2D envMap; ${GRADE}${ROOM}
      void main(){
        vec3 v = normalize(w - cameraPosition), m = normalize(n) * -sign(dot(v, n));
        float f = .043 + .957 * pow(1. - abs(dot(v, m)), 5.); f = 2. * f / (1. + f);
        vec3 r = reflect(v, m);
        float t, wall = toWall(w, r);
        vec3 q = seen(w, r, toThing(w, r, .01, wall, t) > .5 ? t : wall);
        // One probe cannot say exactly what a pane mirrors, so keep it soft: a sharp wrong picture is worse
        vec3 c = vec3(0.);
        for (int i = 0; i < 16; i++) {
          vec3 o = normalize(q + .22 * sqrt((float(i) + .5) / 16.) * vec3(cos(float(i) * 2.4), sin(float(i) * 2.4), cos(float(i) * 2.4 + 1.)));
          vec3 s = texture2D(envMap, vec2(.5 + atan(o.z, o.x) / 6.28318530718, .5 + asin(clamp(o.y, -1., 1.)) / 3.14159265359)).rgb;
          c += s * min(1., 6. * probeMean / max(s.r, max(s.g, s.b))) / 16.; // dimmer, but the same colour
        }
        gl_FragColor = vec4(min(grade(c * f${solid ? ' * .5' : ''}), 1.), 1.);
      }`,
  })
  const glass = [glassMat(false), glassMat(true)]

  // --- Meshes
  const byName = new Map<string, Mat>(desc.materials.map((m: Mat) => [m.name, m]))
  const piles: THREE.InstancedBufferGeometry[] = []
  const vertexLit: { attr: THREE.BufferAttribute; vert: Uint32Array }[] = []
  const f32 = ([o, n]: Span) => new Float32Array(bin, o, n)
  const made = new Map<string, Promise<THREE.Material>>()
  await Promise.all(desc.meshes.map(async (m: Mesh) => {
    const pile = m.light === 'verts' ? undefined : PILE[m.material]
    const g = pile ? Object.assign(new THREE.InstancedBufferGeometry(), { instanceCount: pile.layers }) : new THREE.BufferGeometry()
    if (g instanceof THREE.InstancedBufferGeometry) { g.userData.layers = pile!.layers; piles.push(g) }
    g.setIndex(new THREE.BufferAttribute(new Uint32Array(bin, ...m.index), 1))
    g.setAttribute('position', new THREE.BufferAttribute(f32(m.position), 3))
    g.setAttribute('normal', new THREE.BufferAttribute(new Int8Array(bin, ...m.normal), 4, true))
    g.setAttribute('uv', new THREE.BufferAttribute(f32(m.uv), 2))
    g.setAttribute('uv1', new THREE.BufferAttribute(new Uint16Array(bin, ...m.uv1), 2, true))
    if (m.tint) g.setAttribute('color', new THREE.BufferAttribute(f32(m.tint), 3))
    if (m.vert) {
      const attr = new THREE.BufferAttribute(new Float32Array(m.position[1]), 3)
      g.setAttribute('light', attr)
      vertexLit.push({ attr, vert: new Uint32Array(bin, ...m.vert) })
    }
    const key = [m.material, m.light, !!m.tint].join()
    if (!made.has(key)) made.set(key, m.light === 'glass' ? Promise.resolve(glass[m.material === 'Pane' ? 0 : 1]) : material(byName.get(m.material)!, m.light, !!m.tint))
    const mesh = new THREE.Mesh(g, await made.get(key)!)
    mesh.name = m.light + ':' + m.material
    mesh.matrixAutoUpdate = false
    mesh.frustumCulled = !pile
    scene.add(mesh)
  }))

  // --- The view outside, on a sphere at the distance of the nearest trees
  const outside = new THREE.Mesh(new THREE.SphereGeometry(16, 64, 32), new THREE.ShaderMaterial({
    side: THREE.BackSide, uniforms: {
      ...U, map: { value: null }, top: { value: 1 }, envMap: { value: null },
      holes: { value: [...layout.windows.slice(0, 8), ...Array(8).fill(null)].slice(0, 8).map((w) => w ? new THREE.Vector3(w.x0, w.x1, w.slope === 'S' ? 1 : -1) : new THREE.Vector3()) },
    },
    vertexShader: 'varying vec3 d; void main(){ d = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.); }',
    fragmentShader: `varying vec3 d; uniform sampler2D map, envMap; uniform float top; uniform vec3 holes[8]; ${GRADE}${ROOM}
      void main(){ vec3 q = normalize(d);
        vec3 c = textureLod(map, vec2(.5 + atan(-q.z, -q.x) / 6.28318530718, .5 + asin(q.y) / 3.14159265359), 0.).rgb;
        c *= top;
        // Seen anywhere but through a window, this is a hairline crack between two parts: show the wall there
        vec3 r = normalize(d + vec3(2.4, 1.6, 0.) - cameraPosition), at = cameraPosition + r * toWall(cameraPosition, r);
        bool open = false;
        for (int i = 0; i < 8; i++) open = open || (at.x > holes[i].x && at.x < holes[i].y && at.z * holes[i].z > 0. && at.x > .02 && at.x < room.x - .02 && at.y > .05);
        if (!open) {
          r = seen(cameraPosition, r, toWall(cameraPosition, r));
          c = textureLod(envMap, vec2(.5 + atan(r.z, r.x) / 6.28318530718, .5 + asin(clamp(r.y, -1., 1.)) / 3.14159265359), 0.).rgb;
          if (at.y < .02) c *= .12; // between floorboards
        }
        gl_FragColor = vec4(grade(c), 1.); }`,
  }))
  outside.position.set(2.4, 1.6, 0)
  scene.add(outside)

  // --- Glare: a lens spreads a little of the brightest light around it. The
  // room is drawn small, only what exceeds white is kept, blurred, and added.
  const glow = debug !== 'plain'
  const wide = matchMedia('(pointer: fine)').matches // phones have better uses for the work
  const small = () => new THREE.WebGLRenderTarget(2, 2, { type: THREE.HalfFloatType, depthBuffer: false })
  const bright = new THREE.WebGLRenderTarget(2, 2, { type: THREE.HalfFloatType })
  const blurs = [small(), small()], halo = small()
  const quadCam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1)
  const flat = (fragmentShader: string, more: THREE.ShaderMaterialParameters = {}) => new THREE.ShaderMaterial({
    uniforms: { src: { value: null }, step: { value: new THREE.Vector2() } }, depthTest: false, depthWrite: false,
    vertexShader: 'varying vec2 at; void main(){ at = uv; gl_Position = vec4(position.xy, 0., 1.); }', fragmentShader: `varying vec2 at; uniform sampler2D src; uniform vec2 step; ${fragmentShader}`, ...more,
  })
  const blur = flat('void main(){ vec3 c = vec3(0.); float n = 0.; for (int i = -12; i <= 12; i++) { float w = exp(-float(i * i) / 50.); c += texture2D(src, at + step * float(i)).rgb * w; n += w; } gl_FragColor = vec4(c / n, 1.); }')
  const add = flat('void main(){ gl_FragColor = vec4(1. - exp(-texture2D(src, at).rgb * .035), 1.); }', {
    transparent: true, blending: THREE.CustomBlending, blendSrc: THREE.OneMinusDstColorFactor, blendDst: THREE.OneFactor, // screen
  })
  const quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), blur)
  quad.frustumCulled = false
  const pass = (mat: THREE.ShaderMaterial, src: THREE.Texture, to: THREE.WebGLRenderTarget | null, x = 0, y = 0) => {
    quad.material = mat
    mat.uniforms.src.value = src
    mat.uniforms.step.value.set(x, y)
    renderer.setRenderTarget(to)
    renderer.render(quad, quadCam)
  }
  renderer.info.autoReset = false
  function draw() {
    renderer.info.reset()
    if (!wide || !glow) { renderer.render(scene, camera); return }
    U.glare.value = 1
    for (const g of piles) g.instanceCount = 1 // fibres do not show at this size
    renderer.setRenderTarget(bright)
    renderer.render(scene, camera)
    U.glare.value = 0
    for (const g of piles) g.instanceCount = g.userData.layers
    const { width: w, height: h } = blurs[0]
    pass(blur, bright.texture, blurs[0], 1 / w, 0)
    pass(blur, blurs[0].texture, blurs[1], 0, 1 / h)
    pass(blur, blurs[1].texture, blurs[0], 3 / w, 0) // and once more, wider
    pass(blur, blurs[0].texture, halo, 0, 3 / h)
    renderer.setRenderTarget(null)
    renderer.render(scene, camera)
    renderer.autoClear = false
    pass(add, halo.texture, null)
    renderer.autoClear = true
  }

  // --- Light presets
  const half = THREE.DataUtils.fromHalfFloat
  const packed = (b: ArrayBuffer, w: number, h: number) => {
    const t = new THREE.DataTexture(new Uint32Array(b), w, h, THREE.RGBFormat, THREE.UnsignedInt5999Type)
    t.internalFormat = 'RGB9_E5'
    t.minFilter = t.magFilter = THREE.LinearFilter
    t.needsUpdate = true
    return t
  }
  const pmrem = new THREE.PMREMGenerator(renderer)
  let lutInfo: LightInfo['lut'] | null = null
  let perPreset: { dispose: () => void }[] = []
  let asked = 0
  let disposed = false
  async function setLight(preset: Preset) {
    const mine = ++asked
    const D = preset + '/'
    const d = await files.json<LightInfo>(D + 'light.json')
    const names = Object.keys(d.atlases)
    const [lut, probe, verts, ...maps] = await Promise.all([files.bytes(D + 'lut.bin'), files.bytes(D + 'probe.bin'), files.bytes(D + 'light-verts.bin'), ...names.map((k) => files.bytes(D + `light-${k}.bin`))])
    const s = await picture(D + 'outside.jpg', true)
    if (mine !== asked || disposed) { s.dispose(); return } // a later choice won
    const n = d.lut.size
    const t3 = new THREE.Data3DTexture(new Uint16Array(lut), n, n, n)
    t3.type = THREE.HalfFloatType
    t3.minFilter = t3.magFilter = THREE.LinearFilter
    t3.needsUpdate = true
    U.lut.value = t3
    U.lutRange.value.set(d.lut.lo, d.lut.hi, n)
    U.gain.value = 2 ** d.lut.exposure
    const eq = packed(probe, d.probe.size[0], d.probe.size[1])
    eq.mapping = THREE.EquirectangularReflectionMapping
    U.probeAt.value.set(...d.probe.at)
    const env = pmrem.fromEquirectangular(eq)
    for (const g of glass) g.uniforms.envMap.value = eq
    s.generateMipmaps = false
    s.minFilter = THREE.LinearFilter
    const om = outside.material as THREE.ShaderMaterial
    om.uniforms.map.value = s
    om.uniforms.envMap.value = eq
    om.uniforms.top.value = d.outside.top
    const v = new Uint16Array(verts)
    for (const { attr, vert } of vertexLit) {
      const a = attr.array as Float32Array
      for (let i = 0; i < vert.length; i++) for (let k = 0; k < 3; k++) a[i * 3 + k] = half(v[vert[i] * 3 + k])
      attr.needsUpdate = true
    }
    const map = Object.fromEntries(names.map((k, i) => {
      const t = packed(maps[i], d.atlases[k][0], d.atlases[k][1])
      t.channel = 1
      return [k, t]
    }))
    // Typical brightness of the room, for dimming reflections in shade
    const p = new Uint32Array(probe)
    let sum = 0
    for (let i = 0; i < p.length; i += 37) sum += Math.log2(((p[i] >> 9) & 511) * 2 ** ((p[i] >>> 27) - 24) + 1e-5)
    U.probeMean.value = 2 ** (sum / Math.ceil(p.length / 37))
    for (const { mat, light } of lit) {
      mat.envMap = env.texture
      mat.lightMap = map[light] ?? null
      mat.needsUpdate = true
    }
    lutInfo = d.lut
    const old = perPreset
    perPreset = [t3, eq, env, s, ...Object.values(map)]
    old.forEach((t) => t.dispose())
  }
  await setLight(first)

  // --- Walking
  let me = startWalk(area)
  const steps: Steps = { f: 0, s: 0, turn: 0 }
  let fixed = false
  const resize = () => {
    const w = host.clientWidth || 1, h = host.clientHeight || 1
    renderer.setPixelRatio(Math.min(devicePixelRatio, 2))
    renderer.setSize(w, h)
    bright.setSize(Math.ceil(w / 3), Math.ceil(h / 3))
    for (const t of [...blurs, halo]) t.setSize(Math.ceil(w / 6), Math.ceil(h / 6))
    camera.aspect = w / h
    camera.fov = camera.aspect > 1 ? 58 : 72
    camera.updateProjectionMatrix()
  }
  host.prepend(canvas)
  resize()
  let last = performance.now()
  const frames: number[] = []
  renderer.setAnimationLoop((now) => {
    frames.push(now - last)
    if (frames.length > 240) frames.shift()
    const dt = Math.min(0.05, (now - last) / 1000)
    last = now
    if (!fixed) {
      me = stepWalk(area, me, steps, dt)
      camera.position.set(me.x, me.eye, me.z)
      camera.rotation.set(me.pitch, me.yaw, 0)
    }
    draw()
  })

  return {
    presets: ORDER.filter((p) => files.names.includes(p + '/light.json')),
    setLight,
    steps,
    look: (dx, dy) => { me = lookBy(me, dx, dy) },
    tap: (x, y) => { // tap the floor to walk there
      const r = canvas.getBoundingClientRect()
      const ray = new THREE.Raycaster()
      ray.setFromCamera(new THREE.Vector2(((x - r.left) / r.width) * 2 - 1, 1 - ((y - r.top) / r.height) * 2), camera)
      const h = ray.ray.intersectPlane(new THREE.Plane(new THREE.Vector3(0, 1, 0), 0), new THREE.Vector3())
      if (h) me = { ...me, goal: { x: h.x, z: h.z } }
    },
    resize,
    dispose: () => {
      disposed = true
      renderer.setAnimationLoop(null)
      scene.traverse((o) => { if (o instanceof THREE.Mesh) o.geometry.dispose() })
      materials.forEach((m) => m.dispose())
      glass.forEach((g) => g.dispose())
      textures.forEach((t) => void t.then((x) => x.dispose()))
      perPreset.forEach((t) => t.dispose())
      for (const t of [bright, halo, ...blurs, blur, add, quad.geometry]) t.dispose()
      pmrem.dispose()
      renderer.dispose()
      renderer.forceContextLoss()
      canvas.remove()
    },
    still: (name) => {
      const c = typeof name === 'string' ? lutInfo!.cameras[name] : name
      fixed = true
      camera.position.set(...c.at)
      camera.lookAt(...c.to)
      camera.fov = THREE.MathUtils.radToDeg(2 * Math.atan(18 / c.lens / camera.aspect))
      camera.updateProjectionMatrix()
      camera.projectionMatrix.elements[9] += 2 * (c.shift ?? 0) * camera.aspect
      camera.projectionMatrixInverse.copy(camera.projectionMatrix).invert()
      U.gain.value = 2 ** (lutInfo!.exposure + (c.ev ?? 0))
    },
    stats: () => ({ triangles: renderer.info.render.triangles, calls: renderer.info.render.calls, frames }),
  }
}
