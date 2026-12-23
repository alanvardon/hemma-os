// Walk through the baked house: the bedroom and, when they were baked, the
// landing beyond its door and the hallway down the stairs. Each keeps its own
// light, which comes from Cycles (see tools/husplanen/photoreal); the browser adds
// only reflections, weave, pile and Blender's own colour transform.
import * as THREE from 'three'
import { doorOpen, lookBy, pointAt, roomFrom, startWalk, stepWalk, widen, type RoomLayout, type Steps } from '../../../lib/husplanen/roomWalk'
import type { RoomFiles } from './pack'

type V3 = [number, number, number]
type Span = [number, number] // byte offset, element count
interface Mesh { light: string; material: string; index: Span; position: Span; normal: Span; uv: Span; uv1: Span; tint?: Span; vert?: Span }
interface Mat { name: string; rough: number; metal: number; colour: V3; map?: string; normal?: string; bump?: number }
interface Cam { at: V3; to: V3; lens: number; shift?: number; ev?: number; door?: number }

export type Preset = 'overcast' | 'midday' | 'golden' | 'night'
const ORDER: Preset[] = ['overcast', 'midday', 'golden', 'night']
interface Scene { meshes: Mesh[]; materials: Mat[]; boxes?: number[][]; span?: [number, number]; door?: Door }
/** The leaf as it was baked: hinge (x, z), width, degrees open, which side its hinge is on, and its clipped top (height at the sides, in the middle, half the middle's width). */
interface Door { at: [number, number]; width: number; angle: number; side: 1 | -1; top: V3 }
interface RoomLight {
  atlases: Record<string, [number, number]>
  probe: { size: [number, number]; at: V3 }
  /** The view outside as seen from `at`, and how bright its white is. */
  outside?: { top: number; at?: V3 }
}
interface LightInfo extends RoomLight {
  lut: { size: number; lo: number; hi: number; exposure: number; cameras: Record<string, Cam> }
  outside: { top: number; at?: V3 }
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
  stats: () => { triangles: number; calls: number; frames: number[]; at: { x: number; z: number; feet: number; yaw: number; eye: number; door: number } }
}

export async function createRoom(host: HTMLElement, files: RoomFiles, first: Preset, debug = ''): Promise<RealisticRoom> {
  const baked = (zone: string) => files.names.includes(`${zone}/scene.json`) && files.names.includes(`${zone}/${first}/light.json`)
  const both = baked('landing'), stairs = both && baked('hallway')
  const dirs = ['', ...(both ? ['landing/'] : []), ...(stairs ? ['hallway/'] : [])]
  const [layout, ...parts] = await Promise.all([files.json<RoomLayout>(dirs.at(-1) + 'room.json'), ...dirs.map(async (dir) => ({
    dir, desc: await files.json<Scene>(dir + 'scene.json'), bin: await files.bytes(dir + 'scene.bin'),
  }))])
  const renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' })
  renderer.outputColorSpace = THREE.LinearSRGBColorSpace // the table already returns display values
  const canvas = renderer.domElement
  const scene = new THREE.Scene()
  const camera = new THREE.PerspectiveCamera(58, 1, 0.03, 60)
  camera.rotation.order = 'YXZ'
  const maxAniso = renderer.capabilities.getMaxAnisotropy()

  // --- Shared uniforms
  const area = roomFrom(layout, both, stairs)
  const { kz: KZ, ridge, knee } = area
  const slope = new THREE.Vector2(ridge - knee, KZ).normalize() // (z, y) of the outward ceiling normal
  // Furniture as [x0, z0, x1, z1, height]; unused places lie out of reach
  const corner = (boxes: number[][] = [], x: number, z: number, top: number, low: number) => Array.from({ length: 8 }, (_, i) => {
    const b = boxes[i]
    return b ? new THREE.Vector3(b[x], top ? b[top] : low, b[z]) : new THREE.Vector3(1e4, 1e4, 1e4)
  })
  // What encloses a room, as planes: outward normal and distance from the origin
  const plane = (x: number, y: number, z: number, w: number) => new THREE.Vector4(x, y, z, w)
  const attic = (x0: number, x1: number) => [
    plane(-1, 0, 0, -x0), plane(1, 0, 0, x1), plane(0, -1, 0, 0), plane(0, 0, 1, KZ), plane(0, 0, -1, KZ),
    plane(0, slope.y, slope.x, ridge * slope.y), plane(0, slope.y, -slope.x, ridge * slope.y),
  ]
  const under = stairs ? layout.below! : undefined
  const cellar = under ? [
    plane(-1, 0, 0, -under.hall.xw), plane(1, 0, 0, area.end), plane(0, -1, 0, -under.y0), plane(0, 0, 1, under.hall.zb), plane(0, 0, -1, -under.hall.za),
    plane(0, 1, 0, -under.slab), plane(0, 1, 0, -under.slab),
  ] : attic(0, area.end)
  const U = { lut: { value: null as THREE.Data3DTexture | null }, lutRange: { value: new THREE.Vector3() }, gain: { value: new THREE.Vector3(1, 1, 1) }, glare: { value: 0 }, other: { value: [0, 1, 2].map(() => new THREE.Vector3()) } }
  const wall = layout.partitions.reduce((a, b) => (b.x < a.x ? b : a))
  const zones = parts.map(({ dir, desc, bin }) => {
    const low = dir === 'hallway/' ? under!.y0 : 0
    return {
      dir, desc, bin, here: new THREE.Group(), mean: [0, 0, 0] as V3, lit: [] as { mat: THREE.MeshStandardMaterial; light: string }[], vertexLit: [] as { attr: THREE.BufferAttribute; at: Float32Array; vert: Uint32Array; leaf: number[]; frame: number[]; wood: boolean; base?: Float32Array }[], usual: [1, 1, 1], glass: [] as THREE.ShaderMaterial[],
      U: {
        ...U, probeAt: { value: new THREE.Vector3() }, planes: { value: low ? cellar : dir ? attic(...desc.span!) : attic(0, area.home) }, probeMean: { value: 1 },
        boxLo: { value: corner(desc.boxes, 0, 1, 0, low - 2) }, boxHi: { value: corner(desc.boxes, 2, 3, 4, low - 2) },
      },
    }
  })
  type Zone = (typeof zones)[number]
  /** Which of them a point is in: 0 the bedroom, 1 the landing, 2 the hallway and all that lies below the attic floor. */
  const zoneAt = (p: { x: number; y: number }) => (stairs && p.y < -0.15 ? 2 : both && p.x > wall.x ? 1 : 0)
  const GRADE = `
    uniform highp sampler3D lut; uniform vec3 lutRange, gain; uniform float glare;
    vec3 grade(vec3 c){
      if (glare < 0.) return c; // a mirror image: graded by the pane that shows it
      if (glare > 0.) return min(max(c * gain - 1.2, 0.), 24.); // what the lens scatters
      vec3 l = (log2(max(c * gain, vec3(1e-6))) - lutRange.x) / (lutRange.y - lutRange.x);
      vec3 o = texture(lut, clamp(l, 0., 1.) * (lutRange.z - 1.) / lutRange.z + .5 / lutRange.z).rgb;
      float n = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(.06711056, .00583715))));
      return o + (n - .5) / 255.;
    }
    // The eye also judges each part of what it sees by that part's own light:
    // stops for the attic, the hallway and the ground floor, by height
    uniform vec3 other[3];
    vec3 local(float y){
      ${under ? `return exp2(mix(mix(other[0], other[1], smoothstep(.02, .3, -y)), other[2], smoothstep(0., 1.4, ${(under.y0 - 0.1).toFixed(3)} - y)));` : 'return vec3(1.);'}
    }`
  /** The way along a ray to the first of a room's planes. Whoever stands below its floor, on the stairs, sees past that. */
  const trace = (name: string, planes: string) => `
    float ${name}(vec3 p, vec3 d){
      float t = 1e3;
      for (int i = 0; i < 7; i++) {
        float k = dot(${planes}[i].xyz, d), far = ${planes}[i].w - dot(${planes}[i].xyz, p);
        if (k > 1e-4 && (i != 2 || far > -.05)) t = min(t, max(.02, far / k));
      }
      return t;
    }`
  const ROOM = `
    uniform vec3 probeAt; uniform vec4 planes[7]; uniform float probeMean; uniform vec3 boxLo[8], boxHi[8];
    float stretch; // how much smaller the thing looks from here than from the probe
    // The way from the probe to a point t along a ray
    vec3 seen(vec3 p, vec3 d, float t){
      vec3 q = p + d * t - probeAt;
      stretch = t / max(length(q), .1);
      return normalize(vec3(-q.x, q.y, -q.z)); // the probe image looks west at its centre
    }
    ${trace('toWall', 'planes')}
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
  async function material(zone: Zone, m: Mat, light: string, tint: boolean) {
    const mat = new THREE.MeshStandardMaterial({ roughness: m.rough, metalness: m.metal, vertexColors: tint, side: ['LampShade', 'BlindFabric', 'potted_plant_04'].includes(m.name) ? THREE.DoubleSide : THREE.FrontSide })
    mat.color.setRGB(...m.colour)
    if (m.map) mat.map = await image(m.map, true)
    if (m.normal) { mat.normalMap = await image(m.normal, false); mat.normalScale.setScalar(m.bump ?? 1) }
    const verts = light === 'verts'
    const pile = verts ? undefined : PILE[m.name]
    if (pile) mat.alphaToCoverage = true
    mat.defines = { ...mat.defines, ...(verts ? { VERTEX_LIGHT: '' } : {}) }
    mat.onBeforeCompile = (s) => {
      Object.assign(s.uniforms, zone.U)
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
        vAt = (modelMatrix * vec4(position, 1.)).xyz;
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
        .replace('#include <tonemapping_fragment>', (DEBUG[debug] ?? '') + 'gl_FragColor.rgb = grade(gl_FragColor.rgb * local(vAt.y));')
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
    zone.lit.push({ mat, light })
    return mat
  }

  // The view outside is a picture on a sphere at the distance of the nearest
  // trees. The hallway's window has its own, taken from there.
  const RADIUS = 16
  const sky = () => ({ centre: { value: new THREE.Vector3(2.4, 1.6, 0) }, map: { value: null as THREE.Texture | null }, top: { value: new THREE.Vector3(1, 1, 1) } })
  const views = [sky(), sky()]
  const OUTSIDE = `
    vec3 outside(sampler2D map, vec3 top, vec3 centre, vec3 v){
      vec3 o = cameraPosition - centre;
      float b = dot(o, v);
      vec3 q = normalize(o + v * (sqrt(max(b * b - dot(o, o) + ${(RADIUS ** 2).toFixed(1)}, 0.)) - b));
      return textureLod(map, vec2(.5 + atan(-q.z, -q.x) / 6.28318530718, .5 + asin(q.y) / 3.14159265359), 0.).rgb * top;
    }`
  const mirrored = { S: { value: null as THREE.Texture | null }, N: { value: null as THREE.Texture | null }, E: { value: null as THREE.Texture | null }, on: { value: false } }
  // The hallway's only window stands upright in the east wall
  const panes = (zone: Zone) => ({ ...views[zone === zones[2] ? 1 : 0], mirrorS: zone === zones[2] ? mirrored.E : mirrored.S, mirrorN: zone === zones[2] ? mirrored.E : mirrored.N, mirrors: mirrored.on })
  const paneAt: { at: THREE.Vector3; zone: Zone }[] = []
  const glassMat = (zone: Zone, solid: boolean) => new THREE.ShaderMaterial({
    uniforms: { ...zone.U, ...(solid ? {} : panes(zone)), envMap: { value: null } }, transparent: true, depthWrite: false, side: THREE.DoubleSide,
    // What it mirrors comes on top of what lies behind, but white cannot get whiter
    blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcColorFactor,
    vertexShader: 'varying vec3 w, n; varying vec4 on; void main(){ w = position; n = normal; gl_Position = on = projectionMatrix * modelViewMatrix * vec4(position, 1.); }',
    fragmentShader: `varying vec3 w, n; varying vec4 on; uniform sampler2D envMap; ${solid ? '' : 'uniform sampler2D mirrorS, mirrorN, map; uniform vec3 centre, top; uniform bool mirrors;' + OUTSIDE} ${GRADE}${ROOM}
      void main(){
        vec3 v = normalize(w - cameraPosition), m = normalize(n) * -sign(dot(v, n));
        float f = .043 + .957 * pow(1. - abs(dot(v, m)), 5.); f = 2. * f / (1. + f);
        ${solid ? '' : `if (mirrors) {
          vec2 at = vec2(.5 - .5 * on.x / on.w, .5 + .5 * on.y / on.w);
          vec3 c = w.z > 0. ? texture2D(mirrorS, at).rgb : texture2D(mirrorN, at).rgb;
          // Light adds up before the camera's curve, not after it. Both panes
          // together mirror 2f / (1 + f); each of the two meshes adds half.
          vec3 behind = outside(map, top, centre, v);
          gl_FragColor = vec4(.5 * max(grade(behind + c * 2. * f / (1. + f)) - grade(behind), 0.), 1.);
          return;
        }`}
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
  for (const z of zones) z.glass = [glassMat(z, false), glassMat(z, true)]

  // --- Meshes
  const piles: THREE.InstancedBufferGeometry[] = []
  const shiny: THREE.Mesh[] = []
  // The door leaf turns: its triangles are told apart by where they were baked
  const door = (parts[1] ?? parts[0]).desc.door
  const leaf: THREE.Mesh[] = []
  const turned = door && { c: Math.cos((door.angle * Math.PI) / 180), s: Math.sin((door.angle * Math.PI) / 180) }
  /** The lining and hinges, which the door hides from the light while it is shut. */
  const inFrame = (points: Set<number>, at: Float32Array) => area.door ? [...points].filter((i) => {
    const [x0, x1, z0, z1] = area.door!, x = at[i * 3], z = at[i * 3 + 2]
    return x > x0 - 0.002 && x < x1 + 0.012 && z > z0 - 0.002 && z < z1 + 0.002 && at[i * 3 + 1] > 0.0125
  }) : []
  /** Which room draws a point of the leaf: the one its face is turned to, and the landing its edges. Nothing when it is no part of it. */
  const leafSide = (x: number, y: number, z: number, brass: boolean): 'bedroom' | 'landing' | undefined => {
    if (!door || !turned) return
    const [low, high, half] = door.top
    const dx = x - door.at[0], dz = (z - door.at[1]) * -door.side
    const along = dx * turned.s + dz * turned.c, off = dx * turned.c - dz * turned.s
    const slant = Math.max(0, (Math.abs(along - door.width / 2) - half) / (door.width / 2 - half))
    const top = high + (low - high) * slant - y
    // Four centimetres thick, with 4 mm between it and the frame; the handle stands proud of it, the hinges stay on the frame
    if (along < (brass ? door.width / 2 : -0.0005) || along > door.width + 0.0005 || Math.abs(off) > (brass ? 0.085 : 0.0205) || y < 0.0155 || top < -0.0005) return
    return off < 0 && along < door.width - 0.0013 && top > 0.0013 && y > 0.0173 ? 'bedroom' : 'landing'
  }
  /** Each room draws what is on its own side of the wall between them, and the leaf apart. */
  const share = (zone: Zone, m: Mesh, index: Uint32Array, at: Float32Array) => {
    if (!both || zone === zones[2]) return { rest: index, leaf: new Uint32Array() }
    const mine: number[] = [], turning: number[] = [], brass = m.material === 'Brass'
    for (let i = 0; i < index.length; i += 3) {
      const t = [index[i], index[i + 1], index[i + 2]]
      const mid = (a: number) => (at[t[0] * 3 + a] + at[t[1] * 3 + a] + at[t[2] * 3 + a]) / 3
      if (m.light === 'verts' && t.every((k) => leafSide(at[k * 3], at[k * 3 + 1], at[k * 3 + 2], brass))) {
        if ((leafSide(mid(0), mid(1), mid(2), brass) === 'landing') === !!zone.dir) turning.push(...t)
      } else {
        // The wall is shared down the middle, and what lies below the floor belongs to the stairs
        if ((mid(0) >= wall.x || mid(1) < -0.1) === !!zone.dir) mine.push(...t)
      }
    }
    return { rest: new Uint32Array(mine), leaf: new Uint32Array(turning) }
  }
  const made = new Map<string, Promise<THREE.Material>>()
  await Promise.all(zones.flatMap((zone) => zone.desc.meshes.map(async (m: Mesh) => {
    const { bin } = zone, f32 = ([o, n]: Span) => new Float32Array(bin, o, n)
    const pile = m.light === 'verts' ? undefined : PILE[m.material]
    const g = pile ? Object.assign(new THREE.InstancedBufferGeometry(), { instanceCount: pile.layers }) : new THREE.BufferGeometry()
    if (g instanceof THREE.InstancedBufferGeometry) { g.userData.layers = pile!.layers; piles.push(g) }
    const index = share(zone, m, new Uint32Array(bin, ...m.index), f32(m.position))
    if (!index.rest.length && !index.leaf.length) return
    g.setIndex(new THREE.BufferAttribute(index.rest, 1))
    g.setAttribute('position', new THREE.BufferAttribute(f32(m.position), 3))
    g.setAttribute('normal', new THREE.BufferAttribute(new Int8Array(bin, ...m.normal), 4, true))
    g.setAttribute('uv', new THREE.BufferAttribute(f32(m.uv), 2))
    g.setAttribute('uv1', new THREE.BufferAttribute(new Uint16Array(bin, ...m.uv1), 2, true))
    if (m.tint) g.setAttribute('color', new THREE.BufferAttribute(f32(m.tint), 3))
    if (m.vert) {
      const attr = new THREE.BufferAttribute(new Float32Array(m.position[1]), 3)
      g.setAttribute('light', attr)
      zone.vertexLit.push({ attr, at: f32(m.position), vert: new Uint32Array(bin, ...m.vert), leaf: [...new Set(index.leaf)], wood: m.material === 'Joinery', frame: ['Joinery', 'Brass'].includes(m.material) ? inFrame(new Set(index.rest), f32(m.position)) : [] })
    }
    const key = [zone.dir, m.material, m.light, !!m.tint].join()
    if (!made.has(key)) made.set(key, m.light === 'glass' ? Promise.resolve(zone.glass[m.material === 'Pane' ? 0 : 1]) : material(zone, zone.desc.materials.find((x) => x.name === m.material)!, m.light, !!m.tint))
    const mesh = new THREE.Mesh(g, await made.get(key)!)
    mesh.name = m.light + ':' + m.material
    mesh.matrixAutoUpdate = false
    mesh.frustumCulled = !pile
    if (m.light === 'glass') {
      shiny.push(mesh)
      if (m.material === 'Pane') for (const i of new Set(index.rest)) paneAt.push({ at: new THREE.Vector3().fromBufferAttribute(g.getAttribute('position'), i), zone })
    }
    if (index.leaf.length) {
      const h = new THREE.BufferGeometry()
      for (const [k, a] of Object.entries(g.attributes)) h.setAttribute(k, a)
      h.setIndex(new THREE.BufferAttribute(index.leaf, 1))
      const part = new THREE.Mesh(h, mesh.material)
      part.matrixAutoUpdate = part.frustumCulled = false
      leaf.push(part)
      scene.add(part)
    }
    zone.here.add(mesh)
  })))
  scene.add(...zones.map((z) => z.here))

  // --- The view outside
  const hole = both ? new THREE.Box2().setFromPoints((layout.stairHoles ?? []).flat().map(([x, z]) => new THREE.Vector2(x, z))) : new THREE.Box2()
  if (both) { // the hallway's light must not shine up between the landing's boards
    const at = ([x, z]: [number, number]) => new THREE.Vector2(x, -z)
    const under = new THREE.Shape([[wall.x, -KZ], [area.end, -KZ], [area.end, KZ], [wall.x, KZ]].map((p) => at(p as [number, number])))
    for (const h of layout.stairHoles ?? []) under.holes.push(new THREE.Path(widen(h, 0.012).map(at)))
    const mesh = new THREE.Mesh(new THREE.ShapeGeometry(under), new THREE.MeshBasicMaterial({ color: 0, side: THREE.DoubleSide }))
    mesh.rotation.x = -Math.PI / 2
    mesh.position.y = -0.016
    zones[1].here.add(mesh)
  }
  const well = hole.isEmpty() ? new THREE.Vector4() : new THREE.Vector4(hole.min.x, hole.max.x, hole.min.y, hole.max.y)
  const low = under ? new THREE.Vector4(under.window.z0, under.window.z0 + under.window.w, under.y0 + under.window.sill, under.y0 + under.window.sill + under.window.h) : new THREE.Vector4()
  const outside = new THREE.Mesh(new THREE.SphereGeometry(RADIUS, 64, 32), new THREE.ShaderMaterial({
    side: THREE.BackSide, uniforms: {
      ...zones[0].U, planes: { value: attic(0, area.end) }, ...views[0], map2: views[1].map, top2: views[1].top, centre2: views[1].centre, envMap: { value: null },
      beyond: { value: null }, beyondAt: (zones[1] ?? zones[0]).U.probeAt, under: { value: null }, underAt: (zones[2] ?? zones[0]).U.probeAt, cellar: { value: cellar }, pane: { value: low }, stairs: { value: stairs }, end: { value: area.end }, split: { value: both ? wall.x : 1e3 }, door: { value: new THREE.Vector2(wall.doorZ ?? 0, (wall.doorW ?? 0) / 2) },
      well: { value: well }, holes: { value: [...layout.windows.slice(0, 8), ...Array(8).fill(null)].slice(0, 8).map((w) => w ? new THREE.Vector3(w.x0, w.x1, w.slope === 'S' ? 1 : -1) : new THREE.Vector3()) },
    },
    vertexShader: 'varying vec3 d; void main(){ d = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.); }',
    fragmentShader: `varying vec3 d; uniform sampler2D envMap, beyond, under, map, map2; uniform vec3 top, top2, centre, centre2, beyondAt, underAt, holes[8]; uniform vec4 well, pane, cellar[7]; uniform float split, end; uniform vec2 door; uniform bool stairs; ${OUTSIDE} ${GRADE}${ROOM}
      ${trace('toLow', 'cellar')}
      bool inWell(vec3 p){ return p.x > well.x && p.x < well.y && p.z > well.z && p.z < well.w; }
      vec3 picture(sampler2D env, vec3 q){
        vec3 r = normalize(vec3(-q.x, q.y, -q.z));
        return textureLod(env, vec2(.5 + atan(r.z, r.x) / 6.28318530718, .5 + asin(clamp(r.y, -1., 1.)) / 3.14159265359), 0.).rgb;
      }
      void main(){
        vec3 c;
        // Seen anywhere but through a window, this is a hairline crack between two parts: show the wall there
        vec3 r = normalize(d + centre - cameraPosition), from = cameraPosition;
        bool open = glare < 0., below = stairs && from.y < -.15; // a mirror image is seen from outside
        if (!open && !below && r.y < 0.) { // down the stairs
          vec3 low = from - r * from.y / r.y;
          if (inWell(low)) { if (stairs) { below = true; from = low + r * .3 / max(-r.y, .3); } else open = true; }
        }
        if (!open && below) {
          vec3 at = from + r * toLow(from, r);
          if (r.y > 0. && at.y > cellar[5].w - .01 && inWell(at)) { below = false; from = at + r * .3 / max(r.y, .3); }
          else if (at.x > end - .02 && at.z > pane.x && at.z < pane.y && at.y > pane.z && at.y < pane.w) open = true;
          else c = picture(under, at - underAt) * (at.y < -cellar[2].w ? .2 : 1.) * local(at.y);
        }
        if (!open && !below) {
          vec3 at = from + r * toWall(from, r);
          for (int i = 0; i < 8; i++) open = open || (at.x > holes[i].x && at.x < holes[i].y && at.z * holes[i].z > 0. && at.x > .02 && at.x < end - .02 && at.y > .05);
          if (!open) {
            bool past = at.x > split; // in the landing: it has light of its own
            float k = (split - from.x) / r.x;
            vec3 between = from + r * k;
            if (k > 0. && past != (from.x > split) && abs(between.z - door.x) > door.y) { at = between; past = !past; }
            c = past ? picture(beyond, at - beyondAt) : picture(envMap, at - probeAt);
            c *= at.y < .02 ? local(0.) * .12 : local(at.y); // dark between floorboards
          }
        }
        if (open) c = below ? outside(map2, top2, centre2, r) : outside(map, top, centre, r);
        gl_FragColor = vec4(grade(c), 1.); }`,
  }))
  outside.position.copy(views[0].centre.value)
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

  // --- Another room is drawn only when the way there, door or stairs, is in view
  const doorway = area.door && new THREE.Box3(new THREE.Vector3(area.door[0], 0, area.door[2]), new THREE.Vector3(area.door[1], ridge, area.door[3])).expandByScalar(0.05)
  const opening = under && new THREE.Box3(new THREE.Vector3(hole.min.x, -under.slab, hole.min.y), new THREE.Vector3(hole.max.x, 0, hole.max.y)).expandByScalar(0.05)
  const sight = new THREE.Frustum(), through = new THREE.Matrix4()
  function show(from: THREE.Camera) {
    if (!doorway) return
    const here = zoneAt(camera.position)
    sight.setFromProjectionMatrix(through.multiplyMatrices(from.projectionMatrix, from.matrixWorldInverse))
    const way = [sight.intersectsBox(doorway), !!opening && sight.intersectsBox(opening)] // from room 0 to 1, from 1 to 2
    zones.forEach((z, i) => { z.here.visible = way.slice(Math.min(i, here), Math.max(i, here)).every(Boolean) })
  }

  // --- Window panes: at night they show the room more than the garden. All
  // panes of one slope lie in one plane, so one mirrored view serves them all.
  const mirrors = !wide || debug === 'nomirror' ? [] : (['S', 'N', 'E'] as const).flatMap((side) => {
    const at = paneAt.filter((p) => side === (p.zone === zones[2] ? 'E' : p.at.z > 0 ? 'S' : 'N'))
    if (!at.length) return []
    const inward = side === 'E' ? new THREE.Vector3(-1, 0, 0) : new THREE.Vector3(0, -slope.y, side === 'S' ? -slope.x : slope.x)
    const plane = new THREE.Plane(inward, -at.reduce((sum, p) => sum + p.at.dot(inward), 0) / at.length)
    const to = new THREE.WebGLRenderTarget(2, 2, { type: THREE.HalfFloatType, samples: 4 })
    mirrored[side].value = to.texture
    const { x, y, z } = inward, d = plane.constant
    const flip = new THREE.Matrix4().set(1 - 2 * x * x, -2 * x * y, -2 * x * z, -2 * x * d, -2 * x * y, 1 - 2 * y * y, -2 * y * z, -2 * y * d, -2 * x * z, -2 * y * z, 1 - 2 * z * z, -2 * z * d, 0, 0, 0, 1)
    return [{ at, plane, to, flip }]
  })
  mirrored.on.value = mirrors.length > 0
  if (mirrors.length) for (const z of zones) z.glass[0].blendDst = THREE.OneFactor
  const beyond = new THREE.PerspectiveCamera()
  beyond.matrixAutoUpdate = false
  const leftRight = new THREE.Matrix4().makeScale(-1, 1, 1)
  const spot = new THREE.Vector3(), near = new THREE.Vector4(), cut = new THREE.Plane()
  function mirror() {
    const here = zoneAt(camera.position)
    show(camera)
    const seen = zones.filter((z, i) => z.here.visible && (ajar > 30 || i === here || !!i === !!here)) // past the door only while it is open
    for (const { at: all, plane, to, flip } of mirrors) {
      if (plane.distanceToPoint(camera.position) < 0.05) continue
      const at = all.filter((p) => seen.includes(p.zone))
      if (!at.length) continue
      // Where the panes are on screen: nothing else needs drawing
      let [x0, x1, y0, y1, behind] = [1, -1, 1, -1, 0]
      for (const p of at) {
        spot.copy(p.at).applyMatrix4(camera.matrixWorldInverse)
        if (spot.z > -0.03) { behind++; continue }
        spot.applyMatrix4(camera.projectionMatrix)
        x0 = Math.min(x0, spot.x); x1 = Math.max(x1, spot.x); y0 = Math.min(y0, spot.y); y1 = Math.max(y1, spot.y)
      }
      if (behind === at.length) continue
      if (behind) [x0, x1, y0, y1] = [-1, 1, -1, 1]
      x0 = Math.max(x0, -1); x1 = Math.min(x1, 1); y0 = Math.max(y0, -1); y1 = Math.min(y1, 1)
      if (x0 >= x1 || y0 >= y1) continue
      // The camera behind the glass; turned left to right so that faces keep their front
      beyond.matrix.multiplyMatrices(flip, camera.matrixWorld).multiply(leftRight)
      beyond.matrixWorldNeedsUpdate = true
      beyond.updateMatrixWorld()
      // Start at the glass (Lengyel's oblique near plane, as three's Reflector)
      const e = beyond.projectionMatrix.copy(camera.projectionMatrix).elements
      show(beyond)
      cut.copy(plane).applyMatrix4(beyond.matrixWorldInverse)
      near.set(cut.normal.x, cut.normal.y, cut.normal.z, cut.constant)
      near.multiplyScalar(2 / near.dot(new THREE.Vector4((Math.sign(near.x) + e[8]) / e[0], (Math.sign(near.y) + e[9]) / e[5], -1, (1 + e[10]) / e[14])))
      e[2] = near.x; e[6] = near.y; e[10] = near.z + 1; e[14] = near.w
      const { width: w, height: h } = to
      const left = Math.floor((0.5 - x1 / 2) * w) - 2, low = Math.floor((0.5 + y0 / 2) * h) - 2
      to.scissorTest = true
      to.scissor.set(Math.max(0, left), Math.max(0, low), Math.ceil(((x1 - x0) / 2) * w) + 4, Math.ceil(((y1 - y0) / 2) * h) + 4)
      renderer.setRenderTarget(to)
      renderer.render(scene, beyond)
    }
    renderer.setRenderTarget(null)
  }

  function draw() {
    renderer.info.reset()
    camera.updateMatrixWorld()
    show(camera)
    if (!wide || !glow) { renderer.render(scene, camera); return }
    for (const g of piles) g.instanceCount = 1 // fibres do not show at this size
    U.glare.value = -1
    for (const m of shiny) m.visible = false
    mirror()
    show(camera)
    for (const m of shiny) m.visible = true
    U.glare.value = 1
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

  // --- The door: opens before you and falls to again behind you
  let ajar = door?.angle ?? 0
  const WIDE = 78 // further, and its handle would hit the storage room's door
  let open = false
  function swing(dt: number) {
    if (!door) return
    open = doorOpen(area, me, steps, open)
    const to = open ? WIDE : door.angle
    if (Math.abs(to - ajar) < 0.01) return
    ajar += (to - ajar) * (1 - Math.exp(-dt * (open ? 5 : 2.5)))
    turn(ajar)
  }
  function turn(angle: number) {
    if (!door) return
    const [x, z] = door.at
    // Opening swings the free edge towards +x whichever side the hinge is on
    const m = new THREE.Matrix4().makeRotationY(((angle - door.angle) * Math.PI / 180) * -door.side).setPosition(0, 0, 0)
    m.premultiply(new THREE.Matrix4().makeTranslation(x, 0, z)).multiply(new THREE.Matrix4().makeTranslation(-x, 0, -z))
    for (const part of leaf) { part.matrix.copy(m); part.matrixWorldNeedsUpdate = true }
    // The side that faced the bedroom comes to stand in the landing's light
    const [here, there = here] = zones, t = THREE.MathUtils.clamp((angle - door.angle) / (WIDE - door.angle), 0, 1)
    const gain = here.usual.map((v, k) => 1 + t * (there.usual[k] / Math.max(v, 1e-4) - 1))
    for (const { attr, leaf: part, base } of here.vertexLit) {
      if (!base) continue
      const a = attr.array as Float32Array
      for (const i of part) for (let k = 0; k < 3; k++) a[i * 3 + k] = base[i * 3 + k] * gain[k]
      attr.needsUpdate = true
    }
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
  // How much of the difference between the bedroom's light and theirs the eye
  // makes up for: brightness, and in the hallway, lit by sky and lawn, colour
  const ADAPT = [[0, 0], [0.5, 0], [0.8, 0.85]]
  let used = [new THREE.Vector3()] // per room, in stops of red, green and blue
  const deep = new THREE.Vector3() // the same, on top of the hallway's, at the foot of the old stairs
  const adapted = new THREE.Vector3(), eased = new THREE.Vector3(), attics = new THREE.Vector3() // the last: to the attic's rooms alone
  const LOCAL = [0.65, 1] // how far it does so part by part: brightness, colour
  const settle = (p: { x: number; y: number }, to: THREE.Vector3) => {
    const at = zoneAt(p)
    to.copy(used[at] ?? used[0])
    return under && at === 2 ? to.addScaledVector(deep, THREE.MathUtils.clamp((under.y0 + 0.9 - p.y) / 1.9, 0, 1)) : to
  }
  const expose = (stops: THREE.Vector3) => {
    U.gain.value.set(...stops.toArray().map((v) => 2 ** ((lutInfo?.exposure ?? 0) + v)) as V3)
    if (!under) return
    const [up, hall, foot] = U.other.value
    up.copy(attics)
    hall.copy(used[2])
    foot.copy(used[2]).add(deep)
    for (const part of [up, hall, foot]) {
      const { y } = part.sub(stops)
      part.multiplyScalar(LOCAL[1]).addScalar((LOCAL[0] - LOCAL[1]) * y)
    }
  }
  let perPreset: { dispose: () => void }[] = []
  let asked = 0
  let disposed = false
  async function setLight(preset: Preset) {
    const mine = ++asked
    const D = preset + '/'
    const d = await files.json<LightInfo>(D + 'light.json')
    const lut = await files.bytes(D + 'lut.bin')
    const lights = await Promise.all(zones.map(async ({ dir }) => {
      const info = dir ? await files.json<RoomLight>(dir + D + 'light.json') : d
      const names = Object.keys(info.atlases)
      const [probe, verts, ...maps] = await Promise.all(['probe.bin', 'light-verts.bin', ...names.map((k) => `light-${k}.bin`)].map((f) => files.bytes(dir + D + f)))
      return { info, names, probe, verts, maps }
    }))
    const own = zones[2] && lights[2].info.outside ? zones[2].dir : ''
    const [s, s2 = s] = await Promise.all(['', ...(own ? [own] : [])].map((dir) => picture(dir + D + 'outside.jpg', true)))
    if (mine !== asked || disposed) { s.dispose(); s2.dispose(); return } // a later choice won
    const n = d.lut.size
    const t3 = new THREE.Data3DTexture(new Uint16Array(lut), n, n, n)
    t3.type = THREE.HalfFloatType
    t3.minFilter = t3.magFilter = THREE.LinearFilter
    t3.needsUpdate = true
    U.lut.value = t3
    U.lutRange.value.set(d.lut.lo, d.lut.hi, n)
    const om = outside.material as THREE.ShaderMaterial
    ;[s, s2].forEach((t, i) => {
      t.generateMipmaps = false
      t.minFilter = THREE.LinearFilter
      const { top, at } = i && own ? lights[2].info.outside! : d.outside
      views[i].map.value = t
      views[i].top.value.setScalar(top)
      if (at) views[i].centre.value.set(...at)
    })
    const old = perPreset
    perPreset = [t3, s, s2]
    zones.forEach((zone, z) => {
      const { info, names, probe, verts, maps } = lights[z]
      const eq = packed(probe, info.probe.size[0], info.probe.size[1])
      eq.mapping = THREE.EquirectangularReflectionMapping
      zone.U.probeAt.value.set(...info.probe.at)
      const env = pmrem.fromEquirectangular(eq)
      for (const g of zone.glass) g.uniforms.envMap.value = eq
      om.uniforms[['envMap', 'beyond', 'under'][z]].value = eq
      const v = new Uint16Array(verts)
      for (const { attr, vert } of zone.vertexLit) {
        const a = attr.array as Float32Array
        for (let i = 0; i < vert.length; i++) for (let k = 0; k < 3; k++) a[i * 3 + k] = half(v[vert[i] * 3 + k])
        attr.needsUpdate = true
      }
      // Opening the door bares a rim, and a frame and hinges, that were dark while it was shut
      for (const part of ['frame', 'leaf'] as const) {
        const wood = zone.vertexLit.find((l) => l.wood && l[part].length)
        if (!wood) continue
        const w = wood.attr.array as Float32Array, i = [...wood[part]].sort((p, q) => w[p * 3 + 1] - w[q * 3 + 1])[Math.floor(wood[part].length * 0.6)]
        zone.usual = [w[i * 3], w[i * 3 + 1], w[i * 3 + 2]]
        for (const lights of zone.vertexLit) {
          const a = lights.attr.array as Float32Array
          for (const p of lights[part]) if (a[p * 3 + 1] < 0.35 * zone.usual[1]) a.set(zone.usual, p * 3)
          if (part === 'leaf' && lights.leaf.length) lights.base = a.slice()
        }
      }
      const map = Object.fromEntries(names.map((k, i) => {
        const t = packed(maps[i], info.atlases[k][0], info.atlases[k][1])
        t.channel = 1
        return [k, t]
      }))
      // Typical brightness and colour of the room, for dimming reflections in shade and for the eye
      const p = new Uint32Array(probe), sum = [0, 0, 0]
      for (let i = 0; i < p.length; i += 37) for (let k = 0; k < 3; k++) sum[k] += Math.log2(((p[i] >> (9 * k)) & 511) * 2 ** ((p[i] >>> 27) - 24) + 1e-5)
      zone.mean = sum.map((v) => v / Math.ceil(p.length / 37)) as V3
      zone.U.probeMean.value = 2 ** zone.mean[1]
      for (const { mat, light } of zone.lit) {
        mat.envMap = env.texture
        mat.lightMap = map[light] ?? null
        mat.needsUpdate = true
      }
      perPreset.push(eq, env, ...Object.values(map))
    })
    lutInfo = d.lut
    turn(ajar)
    // Eyes adapt, though not all the way, to a room that is darker or brighter
    used = zones.map(({ mean }, i) => {
      const less = mean.map((v, k) => zones[0].mean[k] - v), [bright, tint] = ADAPT[i]
      const ev = THREE.MathUtils.clamp(bright * less[1], -1, i > 1 ? 3 : 1.5)
      return new THREE.Vector3(...less.map((v) => ev + tint * (v - less[1])))
    })
    // Out of the hallway's window the garden is as bright as ever: the eye that has got used to the hallway sees it so
    if (own) views[1].top.value.multiply(new THREE.Vector3(...used[2].toArray().map((v) => 2 ** (Math.min(used[2].y, 0.7) - v)) as V3))
    // Down the old stairs it is darker still, and what light there is comes from the sky
    if (under) {
      const near = (lo: number, hi: number) => {
        const sum = [0, 0, 0, 0]
        for (const { attr, at } of zones[2].vertexLit) {
          const a = attr.array as Float32Array
          for (let i = 0; i < a.length; i += 3) if (at[i + 1] > lo && at[i + 1] < hi && a[i + 1] > 1e-4) { sum[3]++; for (let k = 0; k < 3; k++) sum[k] += Math.log2(a[i + k] + 1e-5) }
        }
        return sum[3] ? sum.slice(0, 3).map((v) => v / sum[3]) : null
      }
      const up = near(under.y0, under.y0 + 2), down = near(-Infinity, under.y0 - 1.2)
      const less = up && down ? up.map((v, k) => v - down[k]) : [0, 0, 0]
      deep.set(...less.map((v) => THREE.MathUtils.clamp(0.6 * less[1], 0, 2) + 0.8 * (v - less[1])) as V3)
    }
    expose(adapted)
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
    for (const { to } of mirrors) to.setSize(w, h)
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
      swing(dt)
      me = stepWalk({ ...area, shut: ajar < 55 }, me, steps, dt)
      const at = { x: me.x, y: me.eye }, pace = 1 - Math.exp(-dt * 1.5)
      attics.lerp(used[Math.min(zoneAt(at), 1)] ?? used[0], pace)
      expose(adapted.lerp(settle(at, eased), pace))
      camera.position.set(me.x, me.eye, me.z)
      camera.rotation.set(me.pitch, me.yaw, 0)
    }
    draw()
  })

  return {
    presets: ORDER.filter((p) => zones.every((z) => files.names.includes(z.dir + p + '/light.json'))),
    setLight,
    steps,
    look: (dx, dy) => { me = lookBy(me, dx, dy) },
    tap: (x, y) => { // tap a floor or a step to walk there
      const r = canvas.getBoundingClientRect()
      const ray = new THREE.Raycaster()
      ray.setFromCamera(new THREE.Vector2(((x - r.left) / r.width) * 2 - 1, 1 - ((y - r.top) / r.height) * 2), camera)
      const goal = pointAt(area, ray.ray.origin.toArray(), ray.ray.direction.toArray())
      if (goal) me = { ...me, goal }
    },
    resize,
    dispose: () => {
      disposed = true
      renderer.setAnimationLoop(null)
      scene.traverse((o) => { if (o instanceof THREE.Mesh) o.geometry.dispose() })
      materials.forEach((m) => m.dispose())
      zones.forEach((z) => z.glass.forEach((g) => g.dispose()))
      textures.forEach((t) => void t.then((x) => x.dispose()))
      perPreset.forEach((t) => t.dispose())
      for (const t of [bright, halo, ...blurs, blur, add, quad.geometry, ...mirrors.map((m) => m.to)]) t.dispose()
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
      const at = { x: c.at[0], y: c.at[1] }
      attics.copy(used[Math.min(zoneAt(at), 1)] ?? used[0]).addScalar(c.ev ?? 0)
      expose(settle(at, eased).addScalar(c.ev ?? 0))
      if (c.door !== undefined) turn(ajar = c.door)
    },
    stats: () => ({ triangles: renderer.info.render.triangles, calls: renderer.info.render.calls, frames, at: { x: me.x, z: me.z, feet: me.feet, yaw: me.yaw, eye: me.eye, door: ajar } }),
  }
}
