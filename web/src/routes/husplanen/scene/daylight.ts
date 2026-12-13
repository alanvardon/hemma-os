import * as THREE from 'three'
import { ShaderPass } from 'three/examples/jsm/postprocessing/ShaderPass.js'
import { roofY, type Geometry } from '../../../lib/husplanen/attic'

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
) {
  if (darkSky) return draw()
  const { toneMapping, toneMappingExposure } = gl
  const { environmentIntensity, backgroundIntensity } = scene
  const { shadow } = sun
  const { radius } = shadow
  try {
    gl.toneMapping = THREE.ACESFilmicToneMapping
    gl.toneMappingExposure = .9
    scene.environmentIntensity *= .9
    if (panorama) scene.backgroundIntensity = 1.65
    for (const window of windows) roofLights.get(window)?.(true)
    // Keep a roughly 14 mm filter across the sun's 14 m shadow frustum
    // at both map resolutions. A wide kernel blurs away small contacts.
    shadow.radius = shadow.mapSize.x / 1024
    draw()
  } finally {
    // The path tracer shares this renderer and reads back a reference frame.
    gl.toneMapping = toneMapping
    gl.toneMappingExposure = toneMappingExposure
    scene.environmentIntensity = environmentIntensity
    scene.backgroundIntensity = backgroundIntensity
    for (const window of windows) roofLights.get(window)?.(false)
    shadow.radius = radius
  }
}

// High quality only. Reuse the depth from ambient occlusion and the sun's PCF
// shadow map. Each sample along the sightline contributes only if sunlight
// reaches it, so moving a window or the sun also moves the shaft of light.
export function daylightPass(camera: THREE.PerspectiveCamera, sun: THREE.DirectionalLight, depth: THREE.DepthTexture) {
  const uniforms = {
    tDiffuse: { value: null },
    depthMap: { value: depth },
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
    vertexShader: `
      varying vec2 vUv;
      void main() {
        vUv = uv;
        gl_Position = vec4(position.xy, 0., 1.);
      }
    `,
    fragmentShader: `
      varying vec2 vUv;
      uniform sampler2D tDiffuse, depthMap;
      uniform highp sampler2DShadow sunMap;
      uniform mat4 inverseProjection, cameraWorld, lightSpace;
      uniform vec3 sunlight, toSun, room;

      void main() {
        vec4 base = texture2D(tDiffuse, vUv);
        float depth = texture2D(depthMap, vUv).r;
        vec4 view = inverseProjection * vec4(vec3(vUv, depth) * 2. - 1., 1.);
        vec3 ray = mat3(cameraWorld) * (view.xyz / view.w);
        vec3 direction = normalize(ray);
        vec3 surface = cameraWorld[3].xyz + ray;
        // The studio environment lights every surface equally. Reduce that
        // fill where two parts of the measured shell meet, including the
        // sloping ceiling. Keep the centre of each wall and the sky clear.
        float gable = min(surface.x, room.x - surface.x);
        float roof = (room.y - abs(surface.z) * room.z - surface.y) / length(vec2(1., room.z));
        float corner = min(max(gable, surface.y), max(gable, roof));
        float shade = 1. - smoothstep(0., .52, max(0., corner));
        if (depth < 1. && surface.y >= 0. && gable >= -.01 && roof >= -.01) {
          base.rgb *= 1. - .27 * shade;
        }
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
      }
    `,
  }))

  function update(geo: Geometry) {
    const { x, y, z } = camera.position
    const map = sun.shadow.map?.depthTexture
    // Keep cutaway plans, the floor below and artificial light free of haze.
    pass.enabled = !!map?.compareFunction && sun.visible && sun.intensity > 0.2
      && x > 0 && x < geo.L && y > 0 && y < roofY(geo, z)
    if (!pass.enabled || !map) return
    uniforms.room.value.set(geo.L, geo.H, geo.SLOPE)
    uniforms.sunMap.value = map
    uniforms.sunlight.value.copy(sun.color).multiplyScalar(sun.intensity)
    uniforms.toSun.value.subVectors(sun.position, sun.target.position).normalize()
  }
  return { pass, update }
}
