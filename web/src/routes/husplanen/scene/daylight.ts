import * as THREE from 'three'
import { ShaderPass } from 'three/examples/jsm/postprocessing/ShaderPass.js'
import { roofY, type Geometry } from '../../../lib/husplanen/attic'
import { BEDROOM_LAMP, MAX_LAMPS } from '../../../lib/husplanen/lamps'
import { atticFloorColour, SUN_STYLE } from './materials'
import { MAX_CONTACTS, type RoomContact, type RoomLight } from './roomLight'
import { MAX_PATCHES, type SunPatch } from './sunPatches'
import { linenTransmission } from './bedside'
import { SKY_RANGE } from './windowSky'

/** The live scene needs light to travel down the whole window lining.
 * The tracer already samples the sky behind the glass and keeps its
 * supplementary area light at the room-side opening. */
const roofLights = new WeakMap<THREE.Object3D, (live: boolean) => void>()

export function roofWindowLight(w: number, h: number, frame: number, opening: THREE.Vector3, pane: THREE.Vector3) {
  const light = new THREE.RectAreaLight('#e3edf8', 7, w, h)
  light.position.copy(opening)
  roofLights.set(light, live => {
    light.position.copy(live ? pane : opening)
    light.width = live ? w - 2 * frame : w
    light.height = live ? h - 2 * frame : h
  })
  return light
}

/** Fast and High share a fixed exposure throughout a camera move. The
 * filmic curve keeps detail in sunlit linen without flattening the oak. */
export function drawInteractive(
  gl: Pick<THREE.WebGLRenderer, 'toneMapping' | 'toneMappingExposure'>,
  scene: THREE.Scene, sun: THREE.DirectionalLight, darkSky: boolean,
  windows: readonly THREE.Object3D[], panorama: boolean, draw: () => void,
  frame?: { sash: THREE.MeshStandardMaterial; sky: number; soft?: boolean },
) {
  if (darkSky) return draw()
  const { toneMapping, toneMappingExposure } = gl
  const { environmentIntensity, backgroundIntensity } = scene
  const { shadow, intensity } = sun
  const { radius } = shadow
  const { envMap, envMapIntensity } = frame?.sash ?? { envMap: null, envMapIntensity: 1 }
  try {
    gl.toneMapping = THREE.ACESFilmicToneMapping
    gl.toneMappingExposure = .9
    scene.environmentIntensity *= .9
    if (panorama) {
      const packed = scene.background instanceof THREE.DataTexture && scene.background.type === THREE.UnsignedByteType
      scene.backgroundIntensity = 1.45 * (packed ? SKY_RANGE : 1)
    }
    // The light at the pane faces into the room. Approximate the return
    // from the bright lining on the shaded face of the sash, using the
    // existing prefiltered environment. The tracer computes its own bounce.
    if (frame && scene.environment) {
      frame.sash.envMap = scene.environment
      frame.sash.envMapIntensity = 1.8 * Math.min(1, frame.sky)
    }
    for (const window of windows) roofLights.get(window)?.(true)
    // Keep a roughly 14 mm filter across the sun's 14 m shadow frustum
    // at both map resolutions. A wide kernel blurs away small contacts.
    shadow.radius = shadow.mapSize.x / 1024
    if (frame?.soft) {
      // The reference uses a broad solar disc and diffuse window light.
      // Keep direct shadows live while reducing contrast at the pane edge.
      shadow.radius *= 2.6
      // Above the low-sun preset, let the diffuse window contribution
      // carry more of the rise in daylight. Keep detail in sunlit linen.
      const peak = Math.max(0, intensity - SUN_STYLE.evening.int)
      sun.intensity = .72 * (intensity - peak) + .16 * peak
    }
    draw()
  } finally {
    // The path tracer shares this renderer and reads back a reference frame.
    gl.toneMapping = toneMapping
    gl.toneMappingExposure = toneMappingExposure
    scene.environmentIntensity = environmentIntensity
    scene.backgroundIntensity = backgroundIntensity
    if (frame) {
      frame.sash.envMap = envMap
      frame.sash.envMapIntensity = envMapIntensity
    }
    for (const window of windows) roofLights.get(window)?.(false)
    shadow.radius = radius
    sun.intensity = intensity
  }
}

// High quality only. Reuse the depth from ambient occlusion and the sun's PCF
// shadow map. Each sample along the sightline contributes only if sunlight
// reaches it, so moving a window or the sun also moves the shaft of light.
export function daylightPass(camera: THREE.PerspectiveCamera, sun: THREE.DirectionalLight, depth: THREE.DepthTexture, normals?: THREE.Texture) {
  const uniforms = {
    tDiffuse: { value: null },
    depthMap: { value: depth },
    normals: { value: normals ?? null },
    patchCount: { value: 0 },
    probeVolume: { value: null as THREE.Data3DTexture | null },
    probeBounds: { value: new THREE.Vector4() },
    roomProjection: { value: camera.projectionMatrix },
    kneeZ: { value: 0 },
    kneeTop: { value: 0 },
    lampCount: { value: 0 },
    bedside: { value: Array.from({ length: MAX_LAMPS }, () => new THREE.Vector4()) },
    contactCount: { value: 0 },
    centers: { value: Array.from({ length: MAX_CONTACTS }, () => new THREE.Vector4()) },
    halfSizes: { value: Array.from({ length: MAX_CONTACTS }, () => new THREE.Vector3()) },
    supports: { value: Array.from({ length: MAX_CONTACTS }, () => new THREE.Vector4()) },
    axes: { value: Array.from({ length: MAX_CONTACTS }, () => new THREE.Vector2()) },
    roofPanes: { value: [new THREE.Vector4(), new THREE.Vector4()] },
    paneFaces: { value: [new THREE.Vector4(), new THREE.Vector4()] },
    apertures: { value: Array.from({ length: MAX_PATCHES }, () => new THREE.Vector4()) },
    bounds: { value: Array.from({ length: MAX_PATCHES }, () => new THREE.Vector3()) },
    reflectance: { value: new THREE.Color() },
    sunMap: { value: null as THREE.DepthTexture | null },
    inverseProjection: { value: camera.projectionMatrixInverse },
    cameraWorld: { value: camera.matrixWorld },
    lightSpace: { value: sun.shadow.matrix },
    sunlight: { value: new THREE.Color() },
    room: { value: new THREE.Vector3() },
    toSun: { value: new THREE.Vector3() },
  }
  const pass = new ShaderPass(new THREE.ShaderMaterial({
    uniforms,
    depthTest: false,
    depthWrite: false,
    defines: { MAX_PATCHES, MAX_CONTACTS, MAX_LAMPS, DIRECT_SUN: 1, ROOM_LIGHT: 0, NIGHT_LIGHT: 0 },
    vertexShader: `
      varying vec2 vUv;
      #if DIRECT_SUN
      uniform highp sampler2DShadow sunMap;
      #endif
      uniform mat4 lightSpace;
      uniform vec3 toSun;
      uniform int patchCount;
      uniform vec4 apertures[MAX_PATCHES];
      uniform vec3 bounds[MAX_PATCHES];
      varying vec4 patches[MAX_PATCHES];

      void main() {
        #if DIRECT_SUN
        // A ray parallel to the sun stays on one shadow texel. Bisect its
        // depth once per fullscreen vertex, never per screen pixel. Stop
        // at the floor even when it only receives shadows.
        for (int i = 0; i < patchCount; i++) {
          vec4 opening = apertures[i];
          vec3 start = (lightSpace * vec4(opening.xyz, 1.)).xyz;
          vec3 stepRay = mat3(lightSpace) * -toSun * bounds[i].z;
          float lo = 0., hi = 1.;
          for (int j = 0; j < 6; j++) {
            float mid = (lo + hi) * .5;
            if (texture(sunMap, start + mid * stepRay) > .5) lo = mid;
            else hi = mid;
          }
          float weight = texture(sunMap, start) * opening.w;
          patches[i] = vec4(opening.xyz - toSun * (lo * bounds[i].z), weight);
        }
        #endif
        vUv = uv;
        gl_Position = vec4(position.xy, 0., 1.);
      }
    `,
    fragmentShader: `
      varying vec2 vUv;
      uniform sampler2D tDiffuse, depthMap;
      #if DIRECT_SUN
      uniform highp sampler2DShadow sunMap;
      #endif
      uniform mat4 inverseProjection, cameraWorld, lightSpace;
      uniform vec3 sunlight, toSun, room;
      uniform sampler2D normals;
      #if ROOM_LIGHT
      uniform highp sampler3D probeVolume;
      uniform vec4 roofPanes[2], paneFaces[2];
      #endif
      #if ROOM_LIGHT || NIGHT_LIGHT
      uniform vec4 probeBounds;
      uniform mat4 roomProjection;
      uniform float kneeZ, kneeTop;
      uniform int lampCount;
      uniform vec4 bedside[MAX_LAMPS];
      uniform int contactCount;
      uniform vec4 centers[MAX_CONTACTS];
      uniform vec3 halfSizes[MAX_CONTACTS];
      uniform vec4 supports[MAX_CONTACTS];
      uniform vec2 axes[MAX_CONTACTS];
      #endif
      uniform int patchCount;
      uniform vec3 bounds[MAX_PATCHES];
      uniform vec3 reflectance;
      varying vec4 patches[MAX_PATCHES];

      #if ROOM_LIGHT
      // Each slice stack stores irradiance for one face of an ambient cube.
      // Sample texel centres so hardware filtering never crosses into another face.
      vec3 probe(vec3 p, float face) {
        vec3 size = vec3(textureSize(probeVolume, 0));
        size.z /= 6.;
        vec3 uvw = (.5 + p * (size - 1.)) / size;
        uvw.z = (uvw.z + face) / 6.;
        return texture(probeVolume, uvw).rgb * (255. / 64.);
      }
      #endif

      #if ROOM_LIGHT || NIGHT_LIGHT
      // Trace only nearby blockers visible in the existing depth buffer.
      // Reconstruct the centre of each sampled texel so grazing receivers
      // can reject their own surface, even on a low-resolution display.
      float localContact(vec3 viewPos, vec3 viewNormal, vec3 toward, float reach) {
        vec2 size = vec2(textureSize(depthMap, 0));
        float blocked = 0.;
        const int steps = 8;
        for (int i = 1; i <= steps; i++) {
          float f = float(i) / float(steps);
          float t = reach * f * f;
          vec3 point = viewPos + t * toward;
          vec4 clip = roomProjection * vec4(point, 1.);
          if (clip.w <= .05) break;
          vec2 uv = .5 + .5 * clip.xy / clip.w;
          vec2 edge = min(uv, 1. - uv);
          float border = min(edge.x, edge.y);
          if (border <= 0.) break;
          vec2 pixel = floor(uv * size);
          float depth = texelFetch(depthMap, ivec2(pixel), 0).r;
          vec4 hit = inverseProjection * vec4(vec3((pixel + .5) / size, depth) * 2. - 1., 1.);
          vec3 blocker = hit.xyz / hit.w;
          float gap = blocker.z - point.z;
          // Widen the penumbra away from contact. A large depth jump is
          // usually an unrelated foreground silhouette, not a local blocker.
          float shade = smoothstep(.001, .004 + .16 * t, gap) * (1. - smoothstep(.09, .27, gap));
          shade *= smoothstep(.001, .006, dot(blocker - viewPos, viewNormal));
          blocked += shade * smoothstep(0., .045, border);
        }
        return blocked / float(steps);
      }

      #if ROOM_LIGHT
      float windowVisibility(vec3 surface, vec3 viewPos, vec3 normal, out float bounce, out float sky) {
        bounce = 0.;
        vec3 viewNormal = normal * mat3(cameraWorld);
        float blocked = 0.;
        float total = .12; // residual fill from the rest of the sky
        for (int i = 0; i < 2; i++) {
          vec4 pane = roofPanes[i];
          if (pane.w <= 0.) continue;
          // Approximate sky reflected from the floor and bed as a broad
          // source halfway between vertical and normal projection of the
          // pane. This also reaches the back of the slope hosting the pane.
          vec3 pool = vec3(pane.x, 0., pane.z - .5 * sign(pane.z) * pane.y * room.z) - surface;
          float range2 = dot(pool, pool);
          float facing = max(0., dot(normal, pool)) * inversesqrt(range2 + .12);
          bounce += pane.w * facing / (1. + .24 * range2);
          vec3 delta = pane.xyz - surface;
          float d2 = max(dot(delta, delta), .0001);
          vec3 toward = delta * inversesqrt(d2);
          // Project both the receiver and the emitting aperture. Use a
          // disc of equal glazed area to bound the falloff near the pane.
          vec4 face = paneFaces[i];
          float aperture = max(0., dot(toward, face.xyz));
          float weight = pane.w * aperture * max(0., dot(toward, normal)) / (face.w + d2);
          if (weight <= 0.) continue;
          total += weight;
          blocked += weight * localContact(viewPos, viewNormal, toward * mat3(cameraWorld), .26);
        }
        // A surface facing the glass already receives direct sky light.
        sky = max(0., total - .12 - blocked);
        bounce *= .12 / total;
        return 1. - .8 * blocked / total;
      }
      #endif

      // The room bake excludes movable furniture. Its broad shadow belongs
      // on the walls and floor (including a low rug), never on the furniture.
      float shellVisibility(vec3 surface, vec3 normal) {
        float side = abs(kneeZ - abs(surface.z));
        bool floorFace = surface.y <= .025 && normal.y > .9;
        bool westFace = surface.x < .095 && normal.x > .95;
        bool sideFace = side < .095 && -sign(surface.z) * normal.z > .95;
        if (!(floorFace || westFace || sideFace)) return 1.;
        float shell = 1. - smoothstep(.025, .095, min(min(surface.x, surface.y), side));
        float cover = 0.;
        float contact = 0.;
        // Only a visible knee wall can receive the cap and gable shadows.
        // Keep the contact off the floor, foreground trim and opened bays.
        if (sideFace && side < .003) {
          contact = .25 * exp2(-max(0., surface.x) / .045);
          if (surface.y >= .07) contact = max(contact, .38 * exp2(- (surface.y - .07) / .01));
          float toCeiling = kneeTop - surface.y;
          if (toCeiling >= 0.) contact = max(contact, .32 * exp2(-toCeiling / .028));
        }
        for (int i = 0; i < contactCount; i++) {
          vec3 q = surface - centers[i].xyz;
          vec2 axis = axes[i];
          q.xz = mat2(axis.x, axis.y, -axis.y, axis.x) * q.xz;
          vec3 d = max(abs(q) - halfSizes[i], vec3(0.));
          // A separate short falloff for the actual supports. Evaluate
          // it on the visible surface so a rug receives the same contact
          // as bare boards, without projecting dark patches on the case.
          vec4 foot = supports[i];
          if (floorFace && foot.y > 0.) {
            vec2 edge = abs(vec2(abs(q.x) - foot.x, q.z)) - foot.yz + foot.w;
            float gap = max(0., length(max(edge, 0.)) - foot.w);
            contact = max(contact, .48 * exp2(-gap / .015) + .23 * exp2(-gap / .06));
          }
          float spread = centers[i].w;
          cover = max(cover, exp2(-1.65 * dot(d, d) / (spread * spread)));
        }
        return (1. - .46 * shell * cover) * (1. - contact);
      }
      #endif

      #if NIGHT_LIGHT
      vec3 nightFill(vec3 surface, vec3 viewPos, vec3 normal, vec3 base) {
        float fade = 1. - smoothstep(.83, 1., (surface.x - probeBounds.x) / probeBounds.y);
        float blocked = 0.;
        float total = .32; // ambient light and the pendant, which has its own shadow map
        float reflected = 0.;
        for (int i = 0; i < lampCount; i++) {
          float scale = bedside[i].w;
          vec3 delta = bedside[i].xyz - surface;
          float d = length(delta);
          float range = d / scale;
          if (range > 2.4 || range < .001) continue;
          vec3 toward = delta / d;
          float spill = 1. - smoothstep(1.2, 2.4, range);
          float weight = spill * smoothstep(.125, .18, range) * max(0., dot(toward, normal)) / (.16 + range);
          // Stop short of the shade. Weight each occluded ray by its lamp's
          // share so the second lamp can still fill the first one's shadow.
          float reach = min(.26, d - .125 * scale);
          if (weight > 0.) {
            total += weight;
            blocked += weight * localContact(viewPos, normal * mat3(cameraWorld), toward * mat3(cameraWorld), reach);
          }
          // The knee wall and tabletop return warm light to the downward
          // slope even where the direct ray grazes the plaster.
          reflected += spill * max(0., -normal.y) / (1. + 2. * range * range);
        }
        float visible = shellVisibility(surface, normal) * (1. - .82 * blocked / total);
        // Taper the return on bright plaster and the luminous fabric itself.
        float highlight = smoothstep(.16, .64, max(base.r, max(base.g, base.b)));
        vec3 fill = 1. + vec3(1.12, .84, .56) * min(1., reflected) * (1. - highlight);
        return mix(vec3(1.), fill * visible, fade);
      }
      #endif

      #if ROOM_LIGHT
      ${linenTransmission}
      // Reconstruct against the visible depth, so a shade behind the bed
      // cannot draw a halo on its silhouette. Work in unscaled lamp metres.
      vec3 lampLight(vec3 surface, vec3 normal, vec3 base, vec2 dx, vec2 dy) {
        vec3 light = vec3(0.);
        for (int i = 0; i < lampCount; i++) {
          vec3 q = (surface - bedside[i].xyz) / bedside[i].w;
          float d2 = dot(q, q);
          if (d2 > .36 || q.y < -.4) continue;
          // The Studio linen flares from a 35 mm rim to 120 mm at the hem.
          // The pleats are 6% deep. Keep their existing shading visible.
          float radius = length(q.xz);
          float cone = mix(.120, .035, (q.y + .0734) / .1464);
          if (abs(q.y) < .074 && radius < cone + .001 && radius > cone * .94 - .001) {
            float fabric = linenTransmission(q.y, cone, q.xz, dx / bedside[i].w, dy / bedside[i].w);
            light += vec3(.70, .21, .044) * fabric;
            continue;
          }

          // Keep the top bright while fading down the wall beside it. A hard
          // cutoff at tabletop height leaves a horizontal line on the wall.
          float facing = max(0., dot(-q, normal)) * inversesqrt(d2 + .008);
          // The open rims send more light up and down than through the
          // fabric. Broaden the pool to avoid a hard spot below the eaves.
          float vertical = abs(q.y) * inversesqrt(d2 + .001);
          float beam = .65 + .78 * smoothstep(.48, .96, vertical);
          float pool = beam * (1. - smoothstep(.06, .36, d2)) * .13 / (.075 + d2);
          float foot = smoothstep(.04, .09, radius) + smoothstep(-.21, -.14, q.y);
          float tabletop = max(0., normal.y);
          pool *= min(foot, 1.) * smoothstep(-.40, -.13 - .09 * tabletop, q.y);
          light += min(base, vec3(.44)) * vec3(1.44, .39, .055) * (facing * pool);
        }
        // Limit spill at the far end of the baked room.
        return light * smoothstep(0., .12, probeBounds.x + probeBounds.y - surface.x);
      }

      vec3 roomFill(vec3 surface, vec3 viewPos, vec3 normal, vec3 base) {
        float inset = probeBounds.x;
        float top = probeBounds.w - abs(surface.z) * room.z;
        // The grid follows the pitched ceiling, leaving a small inset on all sides.
        vec3 p = clamp(vec3(
          (surface.x - inset) / probeBounds.y,
          (surface.y - inset) / max(top - inset, .01),
          .5 + .5 * surface.z / probeBounds.z
        ), 0., 1.);
        vec3 weight = normal * normal;
        vec3 light = weight.x * probe(p, normal.x > 0. ? 0. : 1.)
                   + weight.y * probe(p, normal.y > 0. ? 2. : 3.)
                   + weight.z * probe(p, normal.z > 0. ? 4. : 5.);
        // Modulate the existing sky fill gently. The direct light, gloss and
        // moving shadows already present in the image must retain their detail.
        float fade = 1. - smoothstep(.83, 1., p.x);
        vec3 fill = mix(vec3(1.), clamp(sqrt(light), .68, 1.55), .68 * fade);
        float bounce, sky;
        float visibility = windowVisibility(surface, viewPos, normal, bounce, sky) * shellVisibility(surface, normal);
        // Replace some uniform studio fill with diffuse light from the
        // visible glass. Keep the indirect return on the back of a fold,
        // and roll off before lifting sunlit linen or bright reflections.
        float daylight = smoothstep(0., .45, roofPanes[0].w + roofPanes[1].w);
        float highlight = smoothstep(.28, 1.1, max(base.r, max(base.g, base.b)));
        float directional = .58 * sky / (.16 + sky) - .32;
        fill *= 1. + directional * daylight * fade * (1. - highlight);
        // Add diffuse sky in proportion to surface colour, tapering before
        // bright reflections. Keep contact shadows on the indirect light.
        fill += vec3(.91, 1.08, 1.30) * min(bounce, .72) * max(vec3(0.), 1. - base / .5) * fade;
        return fill * mix(1., visibility, fade);
      }

      #endif

      vec3 reflectedSun(vec3 surface, vec3 normal) {
        vec3 bounce = vec3(0.);
        for (int i = 0; i < patchCount; i++) {
          // Allow for depth reconstruction error on the two gables.
          if (surface.x < bounds[i].x - .01 || surface.x > bounds[i].y + .01) continue;
          vec3 offset = patches[i].xyz - surface;
          float d2 = dot(offset, offset);
          vec3 toward = offset * inversesqrt(d2 + .12);
          // Diffuse exchange over a broad patch. The soft horizon and
          // distance floor avoid a point highlight at the centre.
          float facing = max(0., .18 + .82 * dot(normal, toward));
          float up = max(0., .22 - .78 * toward.y);
          float form = facing * up * patches[i].w / (d2 + .72);
          vec3 tint = mix(reflectance, vec3(.7), smoothstep(.08, .38, patches[i].y));
          bounce += tint * form;
        }
        return min(bounce * sunlight, vec3(.85));
      }

      void main() {
        vec4 base = texture2D(tDiffuse, vUv);
        float depth = texture2D(depthMap, vUv).r;
        vec4 view = inverseProjection * vec4(vec3(vUv, depth) * 2. - 1., 1.);
        vec3 ray = mat3(cameraWorld) * (view.xyz / view.w);
        vec3 direction = normalize(ray);
        vec3 surface = cameraWorld[3].xyz + ray;
        #if ROOM_LIGHT
        // Evaluate across the whole pixel quad, before depth and lamp tests.
        vec2 lampDx = dFdx(surface.xz), lampDy = dFdy(surface.xz);
        #endif
        // The studio environment lights every surface equally. Reduce that
        // fill where two parts of the measured shell meet, including the
        // sloping ceiling. Keep the centre of each wall and the sky clear.
        float gable = min(surface.x, room.x - surface.x);
        float roof = (room.y - abs(surface.z) * room.z - surface.y) / length(vec2(1., room.z));
        float corner = min(max(gable, surface.y), max(gable, roof));
        float shade = 1. - smoothstep(0., .52, max(0., corner));
        // The measured roof plane cuts through each lining. Fade the room
        // light beyond it, reaching zero before the inset sash and glass.
        float interior = smoothstep(-.15, -.01, roof);
        if (depth < 1. && surface.y >= -.01 && gable >= -.01 && interior > 0.) {
          vec3 original = base.rgb;
          vec3 normal = mat3(cameraWorld) * (texture2D(normals, vUv).xyz * 2. - 1.);
          #if ROOM_LIGHT
          if (surface.x < probeBounds.x + probeBounds.y) {
            base.rgb *= roomFill(surface, view.xyz / view.w, normal, base.rgb);
            base.rgb += lampLight(surface, normal, base.rgb, lampDx, lampDy);
          }
          #endif
          #if NIGHT_LIGHT
          if (surface.x < probeBounds.x + probeBounds.y) {
            base.rgb *= nightFill(surface, view.xyz / view.w, normal, base.rgb);
          }
          #endif
          #if DIRECT_SUN
          base.rgb *= 1. - .27 * shade;
          if (patchCount > 0) base.rgb += min(base.rgb, vec3(.42)) * reflectedSun(surface, normal);
          #endif
          base.rgb = mix(original, base.rgb, interior);
        }
        #if DIRECT_SUN
        float distanceToSurface = min(length(ray), 7.);
        // Orthographic shadow projection is linear along the ray. Stagger
        // samples per pixel to avoid bands, keeping the offset stable in time.
        vec3 origin = (lightSpace * cameraWorld[3]).xyz;
        vec3 stepSize = mat3(lightSpace) * direction * (distanceToSurface / 12.);
        float jitter = fract(52.982 * fract(dot(gl_FragCoord.xy, vec2(.06711, .00584))));
        float lit = 0.;
        for (int i = 0; i < 12; i++) {
          vec3 point = origin + (float(i) + jitter) * stepSize;
          lit += texture(sunMap, point);
        }
        float forward = max(0., dot(direction, toSun));
        // Clear indoor air has little visible haze away from the sun.
        float scatter = .001 + .009 * forward * forward;
        gl_FragColor = vec4(base.rgb + sunlight * (lit / 12.) * distanceToSurface * scatter, base.a);
        #else
        gl_FragColor = base;
        #endif
      }
    `,
  }))

  const outward = new THREE.Vector3()
  const neutral = new THREE.Color(.55, .55, .55)
  function update(
    geo: Geometry, patches: readonly SunPatch[] = [], floor = '', light?: RoomLight,
    windows: readonly THREE.Object3D[] = [], contacts: readonly RoomContact[] = [], fixtures?: THREE.Group | null, night = false,
  ) {
    const { x, y, z } = camera.position
    const map = sun.shadow.map?.depthTexture
    // Keep cutaway plans, the floor below and artificial light free of haze.
    const direct = !night && !!map?.compareFunction && sun.visible && sun.intensity > 0.2
    const field = normals && light
    pass.enabled = (direct || !!field) && x > 0 && x < geo.L && y > 0 && y < roofY(geo, z)
    uniforms.patchCount.value = 0
    uniforms.probeVolume.value = night ? null : field?.texture ?? null
    if (field) uniforms.probeBounds.value.set(...field.bounds)
    else uniforms.probeBounds.value.set(0, 0, 0, 0)
    const panes = uniforms.roofPanes.value
    for (const pane of panes) pane.w = 0
    for (const face of uniforms.paneFaces.value) face.w = 0
    uniforms.lampCount.value = 0
    uniforms.contactCount.value = 0
    if (!pass.enabled) return false
    // Keep at most one source per slope, weighted by glazed area and
    // brightness relative to a square metre of overcast sky. drawInteractive
    // has already moved the lights out to their actual panes.
    if (field) {
      uniforms.kneeZ.value = geo.KZ
      // The pinned Studio field covers boarded bays. Changing the board
      // or opening a knee wall invalidates that field through shellKey.
      uniforms.kneeTop.value = geo.KNEE_H - geo.BOARD_DY
      uniforms.contactCount.value = Math.min(contacts.length, MAX_CONTACTS)
      for (let i = 0; i < uniforms.contactCount.value; i++) {
        uniforms.centers.value[i].copy(contacts[i].center)
        uniforms.halfSizes.value[i].copy(contacts[i].half)
        uniforms.axes.value[i].copy(contacts[i].axis)
        const support = contacts[i].support
        if (support) uniforms.supports.value[i].copy(support)
        else uniforms.supports.value[i].set(0, 0, 0, 0)
      }
      const [inset, span] = field.bounds
      // Only fitted, visible Studio models qualify. Night lights also include
      // desks and bare bulbs for which no shade could fit under the eaves.
      if (fixtures?.visible) for (const lamp of fixtures.children) {
        if (lamp.name !== 'TableLamp' || !lamp.visible) continue
        const { x, y, z } = lamp.position
        const scale = lamp.scale.y
        if (x < 0 || x > inset + span || scale <= 0) continue
        uniforms.bedside.value[uniforms.lampCount.value++].set(x, y + BEDROOM_LAMP.rise * scale, z, scale)
        if (uniforms.lampCount.value === MAX_LAMPS) break
      }
      if (!night) for (const window of windows) {
        if (!(window instanceof THREE.RectAreaLight) || !roofLights.has(window) || !window.visible) continue
        const { x, y, z } = window.position
        if (x < 0 || x > inset + span) continue
        const index = z < 0 ? 0 : 1
        const area = window.width * window.height
        const power = area * window.intensity / 7
        if (power <= panes[index].w) continue
        panes[index].set(x, y, z, power)
        // RectAreaLight emits along local -Z. Store the opposite direction
        // for the dot product with the ray from each surface to the glass.
        outward.set(0, 0, 1).applyQuaternion(window.quaternion)
        uniforms.paneFaces.value[index].set(outward.x, outward.y, outward.z, area / Math.PI)
      }
    }
    // Overcast has no shadow depth texture. A branch on a uniform still
    // leaves an active shadow sampler, which WebGL validates at draw time.
    const { defines } = pass.material
    const daylight = Number(!!field && !night)
    const lamplight = Number(!!field && night)
    if (defines.DIRECT_SUN !== +direct || defines.ROOM_LIGHT !== daylight || defines.NIGHT_LIGHT !== lamplight) {
      defines.DIRECT_SUN = +direct
      defines.ROOM_LIGHT = daylight
      defines.NIGHT_LIGHT = lamplight
      pass.material.needsUpdate = true
    }
    uniforms.room.value.set(geo.L, geo.H, geo.SLOPE)
    uniforms.sunMap.value = direct ? map : null
    if (!direct) return false
    uniforms.sunlight.value.copy(sun.color).multiplyScalar(sun.intensity)
    uniforms.toSun.value.subVectors(sun.position, sun.target.position).normalize()
    const finish = atticFloorColour(floor)
    if (!normals || !finish || !patches.length) return false
    uniforms.reflectance.value.set(finish).lerp(neutral, .45)
    uniforms.patchCount.value = Math.min(patches.length, MAX_PATCHES)
    for (let i = 0; i < uniforms.patchCount.value; i++) {
      uniforms.apertures.value[i].copy(patches[i].aperture)
      uniforms.bounds.value[i].copy(patches[i].bounds)
    }
    return true
  }
  // A sky-facing patch replaces the uniformly warm hemisphere with a
  // neutral diffuse fill. Blend in linear radiance so a sliver of direct
  // sun cannot change the whole room as a window or the sun moves.
  const neutralGround = new THREE.Color('#e3dcd6')
  const ground = new THREE.Color()
  function withSkyFill(hemi: THREE.HemisphereLight, draw: () => void) {
    const { groundColor, intensity } = hemi
    let area = 0
    for (let i = 0; i < uniforms.patchCount.value; i++) area += uniforms.apertures.value[i].w
    const share = Math.min(1, area / 1.2) * Math.min(1, sun.intensity / SUN_STYLE.midday.int)
    const fill = .49 * share
    const total = intensity * (1 - share) + fill
    if (!total || !share) return draw()
    try {
      hemi.groundColor = ground.copy(groundColor).lerp(neutralGround, fill / total)
      hemi.intensity = total
      draw()
    } finally {
      hemi.groundColor = groundColor
      hemi.intensity = intensity
    }
  }
  return { pass, update, withSkyFill }
}
