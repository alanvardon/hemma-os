import { DepthTexture, DirectionalLight, LessEqualCompare, PerspectiveCamera, WebGLRenderTarget } from 'three'
import { expect, it } from 'vitest'
import { ATTIC_DEF, deriveGeometry } from '../../../lib/husplanen/attic'
import { daylightPass } from './daylight'

it('only scatters daylight inside the measured roof with an active shadow map', () => {
  const geo = deriveGeometry(ATTIC_DEF)
  const camera = new PerspectiveCamera()
  const sun = new DirectionalLight()
  camera.position.set(1, 1.6, 0)
  const { pass, update } = daylightPass(camera, sun, new DepthTexture(4, 4))
  update(geo)
  expect(pass.enabled).toBe(false)
  const depth = new DepthTexture(4, 4)
  depth.compareFunction = LessEqualCompare
  sun.shadow.map = new WebGLRenderTarget(4, 4, { depthTexture: depth })
  update(geo)
  expect(pass.enabled).toBe(true)
  expect(pass.uniforms.sunMap.value).toBe(depth)
  camera.position.z = 1
  update(geo)
  expect(pass.enabled).toBe(false)
  update(deriveGeometry({ ...ATTIC_DEF, ridge: 3.5 }))
  expect(pass.enabled).toBe(true)
  camera.position.y = -1
  update(geo)
  expect(pass.enabled).toBe(false)
  camera.position.set(1, 1.6, 0)
  sun.intensity = 0
  update(geo)
  expect(pass.enabled).toBe(false)
  pass.dispose()
  sun.shadow.dispose()
})
