import * as THREE from 'three'
import { roofY, type Geometry } from '../../../lib/husplanen/attic'
import type { TexRes } from './textures'

type Mode = 'high' | 'standard' | 'photo'
type Daylight = 'day' | 'warm' | 'overcast'
type Pixels = Pick<ImageData, 'data' | 'width' | 'height'>

// Aim the roof windows at the canopy. Keep both renderers aligned as the
// camera and time of day change.
const ROTATION_DEGREES = 292

// The brightest channel gain. Store linear light in bytes for the live sky
// and its cube map. The path tracer needs unscaled floating-point radiance.
export const SKY_RANGE = 1.52

export function liveSkyMode(res: TexRes, limits: Pick<THREE.WebGLCapabilities, 'maxTextureSize' | 'maxCubemapSize'>) {
  return res === '2k' && limits.maxTextureSize >= 3072 && limits.maxCubemapSize >= 1024 ? 'high' : 'standard'
}

async function meadow(mode: Mode) {
  const file = mode === 'high' ? 'meadow-3k.jpg' : 'meadow.jpg'
  const image = await new THREE.ImageLoader().loadAsync(`${import.meta.env.BASE_URL}vindsplanen/tex/${file}`)
  const canvas = document.createElement('canvas')
  // Only the upper 66% is visible. Keep its original horizontal detail,
  // except for the tracer which also makes a white-balanced copy.
  canvas.width = mode === 'high' ? 3072 : mode === 'photo' ? 1024 : 1536
  canvas.height = mode === 'high' ? 1024 : 512
  const ctx = canvas.getContext('2d')
  if (!ctx) throw new Error('Panorama canvas unavailable')
  // Shift the photographed horizon down so the attic looks into the canopy.
  ctx.drawImage(image, 0, 0, image.width, image.height * .66, 0, 0, canvas.width, canvas.height)
  return ctx.getImageData(0, 0, canvas.width, canvas.height)
}

const linear = Float32Array.from({ length: 256 }, (_, i) => new THREE.Color().setScalar(i / 255).convertSRGBToLinear().r)

// Match skyTexture's linear RGBA layout, including the bottom-up latitude.
function panorama({ data, width, height }: Pixels, light: Daylight, photo: boolean) {
  const shift = Math.round(width * ROTATION_DEGREES / 360)
  const out = photo ? new Float32Array(data.length) : new Uint8Array(data.length)
  const scale = photo ? 1 : 255 / SKY_RANGE
  const round = photo ? 0 : .5
  const overcast = light === 'overcast'
  const gain = light === 'warm' ? [1.32, .94, .68] : [1.38, 1.43, SKY_RANGE]
  const mist = photo || overcast ? .055 : .03
  for (let y = 0; y < height; y++) {
    // Let the distant ground dissolve into haze below the horizon.
    const haze = mist + (1 - mist) * THREE.MathUtils.smoothstep(y / height, .5, .65)
    const detail = (1 - haze) * (overcast ? .25 : .79)
    for (let x = 0; x < width; x++) {
      const i = 4 * (y * width + (x + shift) % width)
      const j = 4 * ((height - 1 - y) * width + x)
      const r = linear[data[i]], g = linear[data[i + 1]], b = linear[data[i + 2]]
      const grey = .2126 * r + .7152 * g + .0722 * b
      const base = (1 - haze - detail) * grey + haze * .4
      out[j] = (base + detail * r) * gain[0] * scale + round
      out[j + 1] = (base + detail * g) * gain[1] * scale + round
      out[j + 2] = (base + detail * b) * gain[2] * scale + round
      out[j + 3] = photo ? 1 : 255
    }
  }
  const sky = new THREE.DataTexture(out, width, height, THREE.RGBAFormat, photo ? THREE.FloatType : THREE.UnsignedByteType)
  sky.mapping = THREE.EquirectangularReflectionMapping
  sky.wrapS = THREE.RepeatWrapping
  sky.magFilter = sky.minFilter = THREE.LinearFilter
  sky.needsUpdate = true
  return sky
}

/** Download only on entering the attic. The overview keeps the gradient.
 * A late image can populate the CPU cache, never change a running photo. */
export function createWindowSky(load: (mode: Mode) => Promise<Pixels> = meadow) {
  const requests = new Map<Mode, Promise<void>>()
  const images = new Map<Mode, Pixels>()
  let selected: Promise<void> | undefined
  let active: { mode: Mode; light: Daylight; sky: THREE.DataTexture } | undefined
  let highFailed = false

  function request(mode: Mode): Promise<void> {
    const cached = requests.get(mode)
    if (cached) return cached
    const pending = load(mode).then(image => {
      if (requests.get(mode) === pending) images.set(mode, image)
    }, () => {
      if (mode === 'high' && requests.get(mode) === pending) {
        highFailed = true
        return request('standard')
      }
      // The gradient still works if no panorama is available.
    })
    requests.set(mode, pending)
    return pending
  }

  const inside = (geo: Geometry, { x, y, z }: THREE.Vector3) => x > 0 && x < geo.L && y > 0 && y < roofY(geo, z)

  return {
    at(geo: Geometry, eye: THREE.Vector3, light: Daylight | null, mode: Mode = 'standard') {
      if (!light || !inside(geo, eye)) return null
      if (mode === 'high' && highFailed) mode = 'standard'
      selected = request(mode)
      if (active?.mode === mode && active.light === light) return active.sky
      const pixels = images.get(mode)
      if (!pixels) {
        // Keep the live view steady during a quality change. Never pass
        // packed bytes to the tracer or a different sun preset.
        return mode !== 'photo' && active?.light === light && active.mode !== 'photo' ? active.sky : null
      }
      active?.sky.dispose()
      active = { mode, light, sky: panorama(pixels, light, mode === 'photo') }
      return active.sky
    },
    /** The live sky, if it is already there for another eye: a small picture is not worth the download. */
    loaded: (geo: Geometry, eye: THREE.Vector3, light: Daylight | null) =>
      active && active.mode !== 'photo' && active.light === light && inside(geo, eye) ? active.sky : null,
    artwork: () => selected ? [selected] : [],
    dispose() {
      requests.clear()
      images.clear()
      selected = undefined
      highFailed = false
      active?.sky.dispose()
      active = undefined
    },
  }
}
