import { Data3DTexture, LinearFilter } from 'three'
import type { PlanV2 } from '../../../lib/husplanen/plan'

// Geometry only. Selection, IDs, furniture, location and sun controls never
// participate. This checks for stale light, not integrity (the pack is pinned).
export function shellKey({ options, items }: Pick<PlanV2, 'options' | 'items'>) {
  const { attic, board, knee, gable } = options
  const sorted = (values: number[]) => [...values].sort((a, b) => a - b)
  const fixed = items
    .filter(it => ['wall', 'skylight', 'stairs', 'curved', 'spiral', 'storage', 'closet'].includes(it.type))
    .map(it => JSON.stringify(it, Object.keys(it).filter(k => k !== 'id').sort()))
    .sort()
  const key = JSON.stringify([
    JSON.stringify(attic, Object.keys(attic).sort()), sorted(board), sorted(knee.N), sorted(knee.S),
    gable.on && [gable.w, gable.h, gable.sill, gable.off], fixed,
  ])
  let hash = 2166136261
  for (let i = 0; i < key.length; i++) hash = Math.imul(hash ^ key.charCodeAt(i), 16777619)
  return (hash >>> 0).toString(16)
}

export interface RoomLight {
  key: string
  texture: Data3DTexture
  bounds: [number, number, number, number]
}

// Only read extras after checking the GLB digest. Version one has no field.
// Six contiguous volumes store +X, −X, +Y, −Y, +Z, −Z in viewer coordinates.
export function readRoomLight(data: unknown): RoomLight | undefined {
  if (!data) return
  const { key, bounds, rgba } = data as { key: string; bounds: RoomLight['bounds']; rgba: string }
  const bytes = Uint8Array.from(atob(rgba), c => c.charCodeAt(0))
  if (bytes.length !== 21 * 11 * 15 * 6 * 4 || !key || bounds.length !== 4 || !bounds.every(Number.isFinite)) {
    throw new Error('Invalid bedroom lighting')
  }
  const texture = new Data3DTexture(bytes, 21, 11, 15 * 6)
  texture.magFilter = texture.minFilter = LinearFilter
  texture.needsUpdate = true
  return { key, bounds, texture }
}
