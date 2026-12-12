import { DepthTexture, DirectionalLight, LessEqualCompare, PerspectiveCamera, WebGLRenderTarget } from 'three'
import { expect, it } from 'vitest'
import { ATTIC_DEF, deriveGeometry } from '../../../lib/husplanen/attic'
import { daylightPass } from './daylight'
import { daylightFill, ENV_INTENSITY, realSunLook, SUN_STYLE } from './materials'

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

it('trades uniform fill for directional window light without blacking out closed rooms', () => {
  const midday = SUN_STYLE.midday
  expect(daylightFill(midday, 0)).toEqual({ env: ENV_INTENSITY, hemi: midday.hemi })
  const one = daylightFill(midday, 1)
  const many = daylightFill(midday, 3)
  expect(one.env).toBeLessThan(ENV_INTENSITY)
  expect(one.hemi).toBeLessThan(midday.hemi)
  expect(many.env).toBeLessThan(one.env)
  expect(many.hemi).toBeLessThan(one.hemi)
  expect(many.env).toBeGreaterThan(0)
  expect(many.hemi).toBeGreaterThan(0)
  expect(daylightFill(midday, 10)).toEqual(many)
  expect(daylightFill(realSunLook(Math.PI / 3), 3)).toEqual(many)
  expect(daylightFill(SUN_STYLE.overcast, 3).env).toBeGreaterThan(many.env)
})
