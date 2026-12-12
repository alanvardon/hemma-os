// High quality only. Reuse the depth from ambient occlusion and the sun's PCF
// shadow map. Each sample along the sightline contributes only if sunlight
// reaches it, so moving a window or the sun also moves the shaft of light.
import * as THREE from 'three'
import { ShaderPass } from 'three/examples/jsm/postprocessing/ShaderPass.js'
import { roofY, type Geometry } from '../../../lib/husplanen/attic'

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
        float scatter = .004 + .016 * forward * forward;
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
