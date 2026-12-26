import { EquirectangularReflectionMapping, FloatType, UnsignedByteType, Vector3 } from 'three'
import { expect, it, vi } from 'vitest'
import { ATTIC_DEF, deriveGeometry, roofY } from '../../../lib/husplanen/attic'
import { createWindowSky, liveSkyMode, SKY_RANGE } from './windowSky'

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

it('keeps the photo sky in bottom-up float format, changing it only with the light', async () => {
  const load = vi.fn(async () => pixels)
  const sky = createWindowSky(load)
  expect(sky.at(geo, inside, 'day', 'photo')).toBeNull()
  await Promise.all(sky.artwork())
  const sunny = sky.at(geo, inside, 'day', 'photo')!
  expect(sunny.mapping).toBe(EquirectangularReflectionMapping)
  expect(sunny.type).toBe(FloatType)
  const data = sunny.image.data as Float32Array
  expect(data).toBeInstanceOf(Float32Array)
  // At the bottom the ground is obscured by haze. At the top the canopy is green.
  const top = 3 * 8 * 4
  expect(data[1] - data[0]).toBeLessThan(.05)
  expect(data[top + 1] - data[top]).toBeGreaterThan(.3)
  expect(data[top + 3]).toBe(1)
  expect(sky.at(geo, new Vector3(1, 5, 0), 'day', 'photo')).toBeNull()
  expect(sky.at(geo, inside, null)).toBeNull()
  expect(sky.at(geo, inside, 'day', 'photo')).toBe(sunny)
  const release = vi.spyOn(sunny, 'dispose')
  const muted = sky.at(geo, inside, 'overcast', 'photo')!.image.data as Float32Array
  expect(muted[top + 1] - muted[top]).toBeLessThan(.2)
  expect(release).toHaveBeenCalledOnce()
  const golden = sky.at(geo, inside, 'warm', 'photo')!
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

it('reserves the 3k source for High desktop with room for its panorama and cube map', () => {
  const limits = { maxTextureSize: 3072, maxCubemapSize: 1024 }
  expect(liveSkyMode('2k', limits)).toBe('high')
  expect(liveSkyMode('1k', limits)).toBe('standard')
  expect(liveSkyMode('2k', { ...limits, maxTextureSize: 2048 })).toBe('standard')
  expect(liveSkyMode('2k', { ...limits, maxCubemapSize: 512 })).toBe('standard')
})

it('preserves bright sky radiance in a byte texture and restores it after a photo', async () => {
  const white = { ...pixels, data: new Uint8ClampedArray(pixels.data.length).fill(255) }
  const load = vi.fn(async () => white)
  const sky = createWindowSky(load)
  expect(sky.at(geo, inside, 'day', 'high')).toBeNull()
  await Promise.all(sky.artwork())
  const live = sky.at(geo, inside, 'day', 'high')!
  expect(live.type).toBe(UnsignedByteType)
  expect(live.image.data).toBeInstanceOf(Uint8Array)
  const top = 3 * 8 * 4
  const data = live.image.data as Uint8Array
  expect(data[top + 2] * SKY_RANGE / 255).toBeCloseTo((1 - .03 * .6) * 1.52, 2)
  expect(data[top + 3]).toBe(255)
  const release = vi.spyOn(live, 'dispose')
  expect(sky.at(geo, inside, 'day', 'photo')).toBeNull()
  await Promise.all(sky.artwork())
  const photo = sky.at(geo, inside, 'day', 'photo')!
  expect(release).toHaveBeenCalledOnce()
  expect(photo.image.data).toBeInstanceOf(Float32Array)
  const stop = vi.spyOn(photo, 'dispose')
  expect(sky.at(geo, inside, 'day', 'high')!.type).toBe(UnsignedByteType)
  expect(stop).toHaveBeenCalledOnce()
  expect(load).toHaveBeenCalledTimes(2)
  sky.dispose()
})

it('ignores a late High load while the standard sky is active', async () => {
  let finish!: (image: typeof pixels) => void
  const high = new Promise<typeof pixels>(resolve => { finish = resolve })
  const sky = createWindowSky(async mode => mode === 'high' ? high : pixels)
  sky.at(geo, inside, 'warm', 'high')
  const loading = sky.artwork()
  sky.at(geo, inside, 'warm', 'standard')
  await Promise.all(sky.artwork())
  const current = sky.at(geo, inside, 'warm', 'standard')!
  expect(current.type).toBe(UnsignedByteType)
  finish(pixels)
  await Promise.all(loading)
  expect(sky.at(geo, inside, 'warm', 'standard')).toBe(current)
  sky.dispose()
})

it('keeps the active live canopy until the replacement resolution is ready', async () => {
  const sky = createWindowSky(async () => pixels)
  sky.at(geo, inside, 'day', 'high')
  await Promise.all(sky.artwork())
  const high = sky.at(geo, inside, 'day', 'high')!
  const release = vi.spyOn(high, 'dispose')
  expect(sky.at(geo, inside, 'day', 'standard')).toBe(high)
  expect(release).not.toHaveBeenCalled()
  await Promise.all(sky.artwork())
  expect(sky.at(geo, inside, 'day', 'standard')).not.toBe(high)
  expect(release).toHaveBeenCalledOnce()
  sky.dispose()
})

it('uses the standard sky when the larger texture is unavailable', async () => {
  const load = vi.fn(async (mode: string) => {
    if (mode === 'high') throw new Error('Unavailable')
    return pixels
  })
  const sky = createWindowSky(load)
  sky.at(geo, inside, 'day', 'high')
  await Promise.all(sky.artwork())
  const fallback = sky.at(geo, inside, 'day', 'high')!
  expect(fallback.type).toBe(UnsignedByteType)
  expect(sky.at(geo, inside, 'day', 'standard')).toBe(fallback)
  expect(load.mock.calls).toEqual([['high'], ['standard']])
  sky.dispose()
})

it('lends the sky it has to a small picture, but never downloads one for it', async () => {
  const load = vi.fn(async () => pixels)
  const sky = createWindowSky(load)
  expect(sky.loaded(geo, inside, 'day')).toBeNull()
  expect(load).not.toHaveBeenCalled()
  sky.at(geo, inside, 'day')
  await Promise.all(sky.artwork())
  const day = sky.at(geo, inside, 'day')
  expect(sky.loaded(geo, inside, 'day')).toBe(day)
  expect(sky.loaded(geo, inside, 'warm')).toBeNull()
  expect(sky.loaded(geo, inside, null)).toBeNull()
  expect(sky.loaded(geo, new Vector3(1, 5, 0), 'day')).toBeNull()
  sky.at(geo, inside, 'day', 'photo')
  await Promise.all(sky.artwork())
  sky.at(geo, inside, 'day', 'photo')
  expect(sky.loaded(geo, inside, 'day')).toBeNull()
})
