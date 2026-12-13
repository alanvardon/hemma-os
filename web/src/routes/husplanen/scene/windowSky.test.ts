import { EquirectangularReflectionMapping, FloatType, Vector3 } from 'three'
import { expect, it, vi } from 'vitest'
import { ATTIC_DEF, deriveGeometry, roofY } from '../../../lib/husplanen/attic'
import { createWindowSky } from './windowSky'

const geo = deriveGeometry(ATTIC_DEF)
const inside = new Vector3(1, 1, 0)
const pixels = {
  width: 8, height: 4,
  data: Uint8ClampedArray.from({ length: 8 * 4 * 4 }, (_, i) => [70, 180, 90, 255][i % 4]),
}

it('keeps the plain gradient outdoors, below the attic and at night without downloading the photo', () => {
  const load = vi.fn(async () => pixels)
  const sky = createWindowSky(load)
  expect(sky.at(geo, inside, null)).toBeNull()
  for (const point of [[0, 1, 0], [geo.L, 1, 0], [1, -1, 0], [1, 1, geo.HALF], [1, roofY(geo, 1), 1]]) {
    expect(sky.at(geo, new Vector3(...point), 'day')).toBeNull()
  }
  expect(load).not.toHaveBeenCalled()
})

it('shares a bottom-up linear sky between walkthrough and photo, changing it only with the light', async () => {
  const load = vi.fn(async () => pixels)
  const sky = createWindowSky(load)
  expect(sky.at(geo, inside, 'day')).toBeNull()
  await Promise.all(sky.artwork())
  const sunny = sky.at(geo, inside, 'day')!
  expect(sunny.mapping).toBe(EquirectangularReflectionMapping)
  expect(sunny.type).toBe(FloatType)
  const data = sunny.image.data as Float32Array
  expect(data).toBeInstanceOf(Float32Array)
  // At the bottom the ground is obscured by haze. At the top the canopy is green.
  const top = 3 * 8 * 4
  expect(data[1] - data[0]).toBeLessThan(.05)
  expect(data[top + 1] - data[top]).toBeGreaterThan(.3)
  expect(data[top + 3]).toBe(1)
  expect(sky.at(geo, new Vector3(1, 5, 0), 'day')).toBeNull()
  expect(sky.at(geo, inside, null)).toBeNull()
  expect(sky.at(geo, inside, 'day')).toBe(sunny)
  const release = vi.spyOn(sunny, 'dispose')
  const muted = sky.at(geo, inside, 'overcast')!.image.data as Float32Array
  expect(muted[top + 1] - muted[top]).toBeLessThan(.2)
  expect(release).toHaveBeenCalledOnce()
  const golden = sky.at(geo, inside, 'warm')!
  const warm = golden.image.data as Float32Array
  expect(warm[top] / warm[top + 2]).toBeGreaterThan(data[top] / data[top + 2])
  const dispose = vi.spyOn(golden, 'dispose')
  sky.dispose()
  expect(dispose).toHaveBeenCalledOnce()
  expect(load).toHaveBeenCalledOnce()
})

it('leaves the gradient in place after a failed request without retrying every frame', async () => {
  const load = vi.fn(async () => { throw new Error('offline') })
  const sky = createWindowSky(load)
  expect(sky.at(geo, inside, 'day')).toBeNull()
  await Promise.all(sky.artwork())
  expect(sky.at(geo, inside, 'day')).toBeNull()
  expect(load).toHaveBeenCalledOnce()
})
