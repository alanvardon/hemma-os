import * as THREE from 'three'
import type { Geometry } from '../../../lib/husplanen/attic'
import { BED_SIZES } from '../../../lib/husplanen/items'
import type { BedItem, FurnitureItem, Item } from '../../../lib/husplanen/plan'

export function castsFloorContact(item: Item): item is BedItem | (FurnitureItem & { type: 'nightstand' | 'dresser' }) {
  return item.type === 'bed' || item.type === 'nightstand' || item.type === 'dresser'
}

/** Share the actual floor triangles so this layer cannot span stair openings
 * or extend beyond the room. floorGeo's UV coordinates are metres (x, -z).
 * One texel is about 14 mm. Reuse the mask while dragging furniture. */
export function floorContacts(geo: Geometry, floor: THREE.Mesh, knee: THREE.Group) {
  const width = Math.min(1024, Math.ceil(geo.L * 72))
  const height = Math.min(512, Math.ceil(2 * geo.HALF * 72))
  const dx = geo.L / width, dz = 2 * geo.HALF / height
  // Three samples the green channel of alphaMap.
  const pixels = new Uint8Array(2 * width * height)
  const mask = new THREE.DataTexture(pixels, width, height, THREE.RGFormat)
  mask.minFilter = mask.magFilter = THREE.LinearFilter
  mask.repeat.set(1 / geo.L, 1 / (geo.HALF * 2))
  mask.offset.y = .5
  const material = new THREE.MeshBasicMaterial({
    alphaMap: mask, color: 0, transparent: true, depthWrite: false, toneMapped: false,
  })
  const group = new THREE.Group()
  group.userData.overlay = true // skip the contact approximation in Photo mode
  group.add(new THREE.Mesh(floor.geometry, material))
  for (const part of knee.children) {
    if (part instanceof THREE.Mesh && part.material === floor.material) {
      group.add(new THREE.Mesh(part.geometry, material))
    }
  }

  function update(items: readonly Item[], hidden: string | null) {
    pixels.fill(0)
    group.visible = false
    for (const it of items) {
      if (!castsFloorContact(it) || it.id === hidden) continue
      group.visible = true
      const bed = it.type === 'bed'
      const w = bed ? BED_SIZES[it.size] : it.w
      const d = bed ? 2 : it.d
      const angle = THREE.MathUtils.degToRad(it.rot)
      const c = Math.cos(angle), s = Math.sin(angle)
      const spread = bed ? .24 : .13
      const rx = (Math.abs(w * c) + Math.abs(d * s)) / 2 + spread
      const rz = (Math.abs(w * s) + Math.abs(d * c)) / 2 + spread
      const x0 = Math.max(0, Math.floor((it.x - rx) / dx))
      const x1 = Math.min(width, Math.ceil((it.x + rx) / dx))
      const y0 = Math.max(0, Math.floor((geo.HALF - it.z - rz) / dz))
      const y1 = Math.min(height, Math.ceil((geo.HALF - it.z + rz) / dz))
      // A soft penumbra under the case and tighter contact under the feet.
      // Keep the darkest contribution where two footprints meet.
      for (let y = y0; y < y1; y++) {
        const z = geo.HALF - (y + .5) * dz - it.z
        for (let x = x0; x < x1; x++) {
          const u = (x + .5) * dx - it.x
          const a = Math.abs(c * u - s * z) - w / 2
          const b = Math.abs(s * u + c * z) - d / 2
          const body = 1 - THREE.MathUtils.smoothstep(Math.max(a, b), -spread, spread)
          const fx = a + (bed ? .133 : .04), fz = b + (bed ? .16 : .04)
          const foot = 1 - THREE.MathUtils.smoothstep(fx * fx + fz * fz, .0008, .011)
          const i = 2 * (y * width + x) + 1
          pixels[i] = Math.max(pixels[i], Math.round(96 * body + 78 * foot))
        }
      }
    }
    mask.needsUpdate = true
  }

  return {
    group, update,
    dispose() {
      // The shell owns the floor geometry.
      mask.dispose()
      material.dispose()
    },
  }
}
