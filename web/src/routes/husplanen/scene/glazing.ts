import * as THREE from 'three'
import { frameCorners } from 'three/examples/jsm/utils/CameraUtils.js'
import { roofY, type Geometry } from '../../../lib/husplanen/attic'

type Pane = THREE.Mesh<THREE.PlaneGeometry>
type Renderer = Pick<THREE.WebGLRenderer, 'setRenderTarget' | 'getRenderTarget' | 'render' | 'shadowMap'>

/** Local +Z points into the room on both slopes. Mirror the eye in the
 * pane, then look back through it. Its right edge is now on the left.
 * Clip at the pane so the roof behind it cannot fill the reflection. */
export function framePane(camera: THREE.PerspectiveCamera, pane: Pane, eye: THREE.Vector3) {
  const { width, height } = pane.geometry.parameters
  const corner = (x: number, y: number) => new THREE.Vector3(x * width, y * height, 0).applyMatrix4(pane.matrixWorld)
  pane.worldToLocal(camera.position.copy(eye))
  camera.near = camera.position.z + .001
  camera.position.z *= -1
  pane.localToWorld(camera.position)
  frameCorners(camera, corner(.5, -.5), corner(-.5, -.5), corner(.5, .5))
  camera.updateMatrixWorld()
}

/** One small view through the dominant visible skylight. No mirrors are
 * installed during capture, so the opposite window transmits the sky. */
export function createGlazing() {
  const target = new THREE.WebGLRenderTarget(224, 320, { type: THREE.HalfFloatType })
  const mirror = new THREE.PerspectiveCamera()
  const glass = new THREE.ShaderMaterial({
    transparent: true, depthWrite: false,
    uniforms: { room: { value: target.texture } },
    vertexShader: `
      varying vec2 paneUv;
      varying vec3 toEye, inward;
      void main() {
        paneUv = vec2(1. - uv.x, uv.y);
        vec4 p = modelViewMatrix * vec4(position, 1.);
        toEye = -p.xyz;
        inward = normalMatrix * normal;
        gl_Position = projectionMatrix * p;
      }
    `,
    fragmentShader: `
      uniform sampler2D room;
      varying vec2 paneUv;
      varying vec3 toEye, inward;
      void main() {
        // Combine the four interfaces of a double-glazed unit.
        float cosine = clamp(dot(normalize(toEye), normalize(inward)), 0., 1.);
        float surface = .04 + .96 * pow(1. - cosine, 5.);
        float fresnel = 4. * surface / (1. + 3. * surface);
        // Filter the small reflection when walking up to the pane.
        // Transmission stays sharp because the sky is drawn separately.
        vec2 d = vec2(.55) / vec2(textureSize(room, 0));
        vec3 reflected = texture2D(room, paneUv + d).rgb + texture2D(room, paneUv - d).rgb
                       + texture2D(room, paneUv + vec2(d.x, -d.y)).rgb
                       + texture2D(room, paneUv + vec2(-d.x, d.y)).rgb;
        gl_FragColor = vec4(.25 * reflected, fresnel);
      }
    `,
  })
  const projection = new THREE.Matrix4()
  const clip = new THREE.Matrix4()
  const frustum = new THREE.Frustum()
  const local = new THREE.Vector3()
  const lastEye = new THREE.Vector3()
  let previous: Pane | undefined
  let nextRefresh = 0

  function visible(camera: THREE.PerspectiveCamera, openings: ReadonlySet<string>, groups: ReadonlyMap<string, THREE.Object3D>) {
    camera.updateMatrixWorld()
    projection.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse)
    let best: Pane | undefined
    let score = .01
    for (const id of openings) {
      const group = groups.get(id)
      if (!group?.visible) continue
      const pane = group.children.find(child => child.userData.glass) as Pane | undefined
      if (!pane?.visible || !camera.layers.test(pane.layers)) continue
      pane.worldToLocal(local.copy(camera.position))
      if (local.z <= .02) continue
      const { width, height } = pane.geometry.parameters
      // Approximate solid angle with a little hysteresis when two windows
      // are equally prominent. Test the frustum in the plane's own axes.
      const area = width * height * local.z / local.length() ** 3 * (pane === previous ? 1.2 : 1)
      if (area <= score) continue
      if (!pane.geometry.boundingBox) pane.geometry.computeBoundingBox()
      frustum.setFromProjectionMatrix(clip.multiplyMatrices(projection, pane.matrixWorld))
      if (!frustum.intersectsBox(pane.geometry.boundingBox!)) continue
      best = pane
      score = area
    }
    return best
  }

  return {
    draw(
      gl: Renderer, scene: THREE.Scene, camera: THREE.PerspectiveCamera, geo: Geometry,
      openings: ReadonlySet<string>, groups: ReadonlyMap<string, THREE.Object3D>, draw: () => void,
    ) {
      const eye = camera.position
      if (!openings.size || eye.x <= 0 || eye.x >= geo.L || eye.y <= 0 || eye.y >= roofY(geo, eye.z)) return draw()
      const pane = visible(camera, openings, groups)
      if (!pane) return draw()

      // Turning in place leaves the mirrored view unchanged. Occasionally
      // refresh an idle view to pick up asynchronously loaded furniture.
      const now = performance.now()
      const original = pane.material
      const { autoUpdate, needsUpdate } = gl.shadowMap
      try {
        if (previous !== pane || lastEye.distanceToSquared(eye) > .000004 || now >= nextRefresh) {
          framePane(mirror, pane, eye)
          const dest = gl.getRenderTarget()
          try {
            // The first draw must populate new shadow maps (e.g. a lamp
            // switched on at night). The main view can then share them.
            gl.setRenderTarget(target)
            gl.render(scene, mirror)
          } finally {
            gl.setRenderTarget(dest)
          }
          gl.shadowMap.autoUpdate = gl.shadowMap.needsUpdate = false
          lastEye.copy(eye)
          previous = pane
          nextRefresh = now + 1000
        }
        pane.material = glass
        draw()
      } finally {
        pane.material = original
        gl.shadowMap.autoUpdate = autoUpdate
        gl.shadowMap.needsUpdate = needsUpdate
      }
    },
    invalidate() { nextRefresh = 0 },
    dispose() {
      previous = undefined
      glass.dispose()
      target.dispose()
    },
  }
}
