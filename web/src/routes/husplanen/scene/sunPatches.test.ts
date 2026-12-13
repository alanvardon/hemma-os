import { DepthTexture, DirectionalLight, HemisphereLight, LessEqualCompare, PerspectiveCamera, Texture, Vector3, WebGLRenderTarget } from 'three'
import { expect, it } from 'vitest'
import { ATTIC_DEF, deriveGeometry } from '../../../lib/husplanen/attic'
import { examplePlan, type SkylightItem, type WallItem } from '../../../lib/husplanen/plan'
import { daylightPass } from './daylight'
import { MAX_PATCHES, sunPatches } from './sunPatches'

const geo = deriveGeometry(ATTIC_DEF)
const { options } = examplePlan()
const skylight: SkylightItem = { type: 'skylight', id: 'win', bay: 2, slope: 'S', size: '78×118', bottom: 1.1 }
const wall: WallItem = { type: 'wall', id: 'wall', x: 4.5, door: false, doorZ: 0, swingTo: 'E', hinge: 'N' }
const plan = { items: [skylight, wall], options }
const sun = new Vector3(0, geo.COS, geo.SIN)

it('projects only the clear area onto the room side and follows the selected slope', () => {
  const [south] = sunPatches(geo, plan, sun)
  expect(south.aperture.w).toBeCloseTo(.66 * 1.06)
  expect(south.aperture.x).toBeCloseTo(geo.BAYS[2].c)
  expect(south.aperture.y - sun.y * south.bounds.z).toBeCloseTo(0)
  expect(south.bounds.x).toBe(0)
  expect(south.bounds.y).toBe(4.5)
  const north = { ...skylight, slope: 'N' as const, bay: 5 }
  const moved = { options, items: [north, wall] }
  expect(sunPatches(geo, moved, sun)).toHaveLength(0)
  const [patch] = sunPatches(geo, moved, new Vector3(0, geo.COS, -geo.SIN))
  expect(patch.bounds.x).toBe(wall.x)
  expect(patch.bounds.y).toBe(geo.L)
  expect(patch.aperture.x).toBeCloseTo(geo.BAYS[5].c)
  expect(patch.aperture.z).toBeCloseTo(-south.aperture.z)
})

it('rejects invalid, overlapping and shaded openings and limits shader work', () => {
  expect(sunPatches(geo, plan, sun.clone().negate())).toHaveLength(0)
  expect(sunPatches(geo, { options, items: [{ ...skylight, bottom: geo.H }] }, sun)).toHaveLength(0)
  const duplicate = { ...skylight, id: 'duplicate' }
  expect(sunPatches(geo, { options, items: [skylight, duplicate] }, sun)).toHaveLength(1)
  const items = geo.BAYS.map((_, bay) => ({ ...skylight, bay, id: String(bay) }))
  expect(sunPatches(geo, { options, items }, sun)).toHaveLength(MAX_PATCHES)
})

it('attenuates oblique rays down deep linings and stops at partitions and stair holes', () => {
  const angle = new Vector3(.65, geo.COS, geo.SIN)
  const [clear] = sunPatches(geo, plan, angle)
  const [lined] = sunPatches(geo, { ...plan, options: { ...options, board: [skylight.bay] } }, angle)
  expect(lined.aperture.w).toBeLessThan(clear.aperture.w)
  expect(lined.aperture.x).toBeLessThan(clear.aperture.x)
  expect(sunPatches(geo, { options, items: [skylight, { ...wall, x: clear.aperture.x - .3 }] }, angle)).toHaveLength(0)
  const [patch] = sunPatches(geo, plan, sun)
  const stairs = { type: 'stairs' as const, id: 'stairs', x: patch.aperture.x, z: patch.aperture.z - sun.z * patch.bounds.z, w: .8, run: 1.8, drop: 2.4, rot: 0 }
  expect(sunPatches(geo, { options, items: [skylight, stairs] }, sun)).toHaveLength(0)
})

it('clears local reflections when the opening disappears, the camera exits or the sun sets', () => {
  const camera = new PerspectiveCamera()
  camera.position.set(1, 1, 0)
  const light = new DirectionalLight()
  light.position.copy(sun)
  const map = new DepthTexture(4, 4)
  map.compareFunction = LessEqualCompare
  light.shadow.map = new WebGLRenderTarget(4, 4, { depthTexture: map })
  const { pass, update } = daylightPass(camera, light, new DepthTexture(4, 4), new Texture())
  const patches = sunPatches(geo, plan, sun)
  expect(update(geo, patches, 'whiteoak')).toBe(true)
  expect(pass.uniforms.patchCount.value).toBe(1)
  const red = pass.uniforms.reflectance.value.r
  update(geo, patches, 'smoked')
  expect(pass.uniforms.reflectance.value.r).toBeLessThan(red)
  expect(update(geo, [], 'whiteoak')).toBe(false)
  expect(pass.uniforms.patchCount.value).toBe(0)
  camera.position.y = -1
  expect(update(geo, patches, 'whiteoak')).toBe(false)
  camera.position.y = 1
  light.intensity = .15
  expect(update(geo, patches, 'whiteoak')).toBe(false)
  pass.dispose()
  light.shadow.dispose()
})

it('fades out a patch as the projected sun leaves the floor', () => {
  const offset = new Vector3(.65, geo.COS, geo.SIN)
  const [clear] = sunPatches(geo, plan, offset)
  const edge = clear.aperture.x - offset.clone().normalize().x * clear.bounds.z
  const near = { ...wall, x: edge - .03 }
  const [clipped] = sunPatches(geo, { options, items: [skylight, near] }, offset)
  expect(clipped.aperture.w).toBeGreaterThan(0)
  expect(clipped.aperture.w).toBeLessThan(clear.aperture.w)
})

it('balances the indirect light only during the interactive draw and restores it on failure', () => {
  const camera = new PerspectiveCamera()
  camera.position.set(1, 1, 0)
  const light = new DirectionalLight(0xffffff, 5)
  light.position.copy(sun)
  const hemi = new HemisphereLight(0xffffff, 0xceab75, .2)
  const ground = hemi.groundColor
  const map = new DepthTexture(4, 4)
  map.compareFunction = LessEqualCompare
  light.shadow.map = new WebGLRenderTarget(4, 4, { depthTexture: map })
  const { pass, update, withSkyFill } = daylightPass(camera, light, new DepthTexture(4, 4), new Texture())
  update(geo, sunPatches(geo, plan, sun), 'oak')
  let bright = 0
  expect(() => withSkyFill(hemi, () => {
    bright = hemi.intensity
    expect(bright).toBeGreaterThan(.2)
    expect(hemi.groundColor.b).toBeGreaterThan(ground.b)
    throw Error('interrupted')
  })).toThrow('interrupted')
  expect(hemi.groundColor).toBe(ground)
  expect(hemi.intensity).toBe(.2)
  light.intensity = 1
  update(geo, sunPatches(geo, plan, sun), 'oak')
  withSkyFill(hemi, () => expect(hemi.intensity).toBeLessThan(bright))
  update(geo, [], 'oak')
  withSkyFill(hemi, () => expect(hemi.intensity).toBe(.2))
  pass.dispose()
  light.shadow.dispose()
})
