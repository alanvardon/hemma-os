import * as THREE from 'three'
import { roofY, type Geometry } from '../../../lib/husplanen/attic'

type Daylight = 'day' | 'warm' | 'overcast'
type Pixels = Pick<ImageData, 'data' | 'width' | 'height'>

// Rotate the panorama once around the ridge's vertical axis. Both renderers
// then sample the same trees regardless of camera position or time of day.
const ROTATION_DEGREES = 21

async function meadow() {
  const image = await new THREE.ImageLoader().loadAsync(`${import.meta.env.BASE_URL}vindsplanen/tex/meadow.jpg`)
  // A 1k float texture uses 8 MiB. Photo mode also makes a white-balanced copy.
  const canvas = document.createElement('canvas')
  canvas.width = 1024
  canvas.height = 512
  const ctx = canvas.getContext('2d')
  if (!ctx) throw new Error('Panorama canvas unavailable')
  // Shift the photographed horizon down so the attic looks into the canopy.
  ctx.drawImage(image, 0, 0, image.width, image.height * .66, 0, 0, canvas.width, canvas.height)
  return ctx.getImageData(0, 0, canvas.width, canvas.height)
}

const linear = Float32Array.from({ length: 256 }, (_, i) => new THREE.Color().setScalar(i / 255).convertSRGBToLinear().r)

// Match skyTexture's linear RGBA layout, including the bottom-up latitude.
function panorama({ data, width, height }: Pixels, light: Daylight) {
  const shift = Math.round(width * ROTATION_DEGREES / 360)
  const out = new Float32Array(data.length)
  const overcast = light === 'overcast'
  const gain = light === 'warm' ? [1.32, .94, .68] : [1.38, 1.43, 1.52]
  for (let y = 0; y < height; y++) {
    // Let the distant ground dissolve into haze below the horizon.
    const haze = .055 + .945 * THREE.MathUtils.smoothstep(y / height, .5, .65)
    const detail = (1 - haze) * (overcast ? .25 : .79)
    for (let x = 0; x < width; x++) {
      const i = 4 * (y * width + (x + shift) % width)
      const j = 4 * ((height - 1 - y) * width + x)
      const r = linear[data[i]], g = linear[data[i + 1]], b = linear[data[i + 2]]
      const grey = .2126 * r + .7152 * g + .0722 * b
      const base = (1 - haze - detail) * grey + haze * .4
      out[j] = (base + detail * r) * gain[0]
      out[j + 1] = (base + detail * g) * gain[1]
      out[j + 2] = (base + detail * b) * gain[2]
      out[j + 3] = 1
    }
  }
  const sky = new THREE.DataTexture(out, width, height, THREE.RGBAFormat, THREE.FloatType)
  sky.mapping = THREE.EquirectangularReflectionMapping
  sky.wrapS = THREE.RepeatWrapping
  sky.magFilter = sky.minFilter = THREE.LinearFilter
  sky.needsUpdate = true
  return sky
}

/** Download only on entering the attic. The overview keeps the gradient.
 * A late image can populate the CPU cache, never change a running photo. */
export function createWindowSky(load: () => Promise<Pixels> = meadow) {
  let request: Promise<void> | undefined
  let pixels: Pixels | undefined
  let sky: THREE.DataTexture | undefined
  let current: Daylight | undefined
  return {
    at(geo: Geometry, { x, y, z }: THREE.Vector3, light: Daylight | null) {
      if (!light || x <= 0 || x >= geo.L || y <= 0 || y >= roofY(geo, z)) return null
      request ??= load().then((image) => { pixels = image }, () => { /* Keep the gradient. */ })
      if (!pixels) return null
      if (!sky || light !== current) {
        sky?.dispose()
        sky = panorama(pixels, light)
        current = light
      }
      return sky
    },
    artwork: () => request ? [request] : [],
    dispose() {
      sky?.dispose()
      sky = undefined
    },
  }
}
