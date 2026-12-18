import { Data3DTexture, LinearFilter, Vector2, Vector3, Vector4 } from 'three'
import type { Geometry } from '../../../lib/husplanen/attic'
import { furnitureChecks } from '../../../lib/husplanen/items'
import { bedModel } from '../../../lib/husplanen/modelFit'
import type { Item, PlanV2 } from '../../../lib/husplanen/plan'
import { stairFrame, toWorld } from '../../../lib/husplanen/stairs'
import { studioCabinetFit } from './cabinet'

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

// A bed, its headboard and two tables use four of these six slots.
// Build the coarse silhouettes only when the furniture changes.
export const MAX_CONTACTS = 6

export interface RoomContact {
  center: Vector4 // xyz in metres, w is the penumbra width
  half: Vector3
  axis: Vector2
  support?: Vector4 // mirrored x offset, half width, half depth, corner radius
}

export function roomContacts(geo: Geometry, field: RoomLight, items: readonly Item[], hidden: string | null) {
  const boxes: RoomContact[] = []
  const [inset, span] = field.bounds
  for (const it of items) {
    if (it.id === hidden || (it.type !== 'bed' && it.type !== 'nightstand')) continue
    if (it.x < 0 || it.x > inset + span || Math.abs(it.z) > geo.KZ) continue
    if (boxes.length + (it.type === 'bed' ? 2 : 1) > MAX_CONTACTS) continue
    const { w, d, h, checks } = furnitureChecks(it)
    const { c, s } = stairFrame(it)
    const axis = new Vector2(c, s)
    const bed = it.type === 'bed'
    const bottom = bed ? .05 : .16 * h
    const top = bed ? .47 : h
    // The Studio bed sits on one upholstered plinth. The cabinet rests
    // on two 19 mm side boards, scaled with the fitted model.
    let support: Vector4 | undefined
    if (bed) {
      if (bedModel(it.size)) support = new Vector4(0, .735, .98, .075)
    } else {
      const fit = studioCabinetFit(w, h, d)
      if (fit) {
        const rail = .0095 * fit.scale[0]
        support = new Vector4(w / 2 - rail, rail, d / 2, .002)
      }
    }
    boxes.push({
      support,
      center: new Vector4(it.x, (top + bottom) / 2, it.z, bed ? .32 : .28),
      half: new Vector3(w / 2, (top - bottom) / 2, d / 2), axis,
    })
    if (bed) {
      const [x, z] = toWorld(it, 0, -d / 2)
      const height = checks[0][2] // headboard clearance
      boxes.push({
        center: new Vector4(x, height / 2, z, .36),
        half: new Vector3(w / 2, height / 2, .06), axis,
      })
    }
  }
  return boxes
}
