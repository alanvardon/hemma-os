// Placing furniture by its distance to the walls (plan 212, Adjust): what the
// four distances are now, and where an item goes when one of them is typed.
// Pure, in metres. x runs from the west gable to the east gable, z from north
// (−) to south (+).

import type { Geometry } from './attic'
import { PARTITION_T } from './doors'
import { furnitureChecks } from './items'
import { num, type BedItem, type FurnitureItem, type Item, type PlanV2 } from './plan'

export type Placeable = BedItem | FurnitureItem
/** Which way from the item: north and south knee wall, east and west gable (or partition wall). */
export type PlaceSide = 'n' | 'e' | 's' | 'w'

const FURNITURE: ReadonlySet<Item['type']> = new Set<Placeable['type']>(['bed', 'wardrobe', 'desk', 'sofa', 'dresser', 'nightstand', 'rug'])

/** A bed or another loose piece of furniture: something that is placed by its distance to the walls. */
export const isFurniture = (it: Item): it is Placeable => FURNITURE.has(it.type)

/** Half the size of the box around the item as it is turned, along x and along z. */
export function footprintHalf(it: Placeable): { x: number; z: number } {
  const { w, d } = furnitureChecks(it)
  const a = (it.rot * Math.PI) / 180
  const c = Math.abs(Math.cos(a))
  const s = Math.abs(Math.sin(a))
  return { x: (w * c + d * s) / 2, z: (w * s + d * c) / 2 }
}

export interface Limits extends Record<PlaceSide, number> {
  /** What `e` and `w` are the face of. North and south are always the knee walls. */
  eastWall: 'gable' | 'partition'
  westWall: 'gable' | 'partition'
}

/** The nearest wall face each way from the middle of the item: x for `e` and `w`, z for `n` and `s`. */
export function limitsOf(geo: Geometry, plan: Pick<PlanV2, 'items'>, it: Placeable): Limits {
  const walls = plan.items.filter((i) => i.type === 'wall').map((i) => i.x)
  const w = Math.max(0, ...walls.filter((x) => x < it.x).map((x) => x + PARTITION_T / 2))
  const e = Math.min(geo.L, ...walls.filter((x) => x > it.x).map((x) => x - PARTITION_T / 2))
  return { n: -geo.KZ, e, s: geo.KZ, w, eastWall: e < geo.L ? 'partition' : 'gable', westWall: w > 0 ? 'partition' : 'gable' }
}

/** From the item's edges to the walls. Negative when it already sticks into one. */
export function distancesOf(geo: Geometry, plan: Pick<PlanV2, 'items'>, it: Placeable): Record<PlaceSide, number> {
  const l = limitsOf(geo, plan, it)
  const half = footprintHalf(it)
  return { n: it.z - half.z - l.n, e: l.e - it.x - half.x, s: l.s - it.z - half.z, w: it.x - half.x - l.w }
}

const mm = (v: number): number => Math.round(v * 1000) / 1000

/**
 * The patch that puts the item `metres` from the wall on that side: `x` for
 * east and west, `z` for north and south, in whole millimetres and inside the
 * same limits as a stored plan (sanitizeShape). Null, meaning no change, when
 * `metres` is not a number.
 *
 * The wall is the one nearest now. A distance long enough to carry the item
 * past a partition wall on the other side is followed, so the distances read
 * back are then to that wall.
 */
export function placeAtDistance(geo: Geometry, plan: Pick<PlanV2, 'items'>, it: Placeable, side: PlaceSide, metres: number): { x: number } | { z: number } | null {
  if (!Number.isFinite(metres)) return null
  const l = limitsOf(geo, plan, it)
  const half = footprintHalf(it)
  if (side === 'w' || side === 'e') return { x: num(mm(side === 'w' ? l.w + metres + half.x : l.e - metres - half.x), 0, geo.L, it.x) }
  return { z: num(mm(side === 'n' ? l.n + metres + half.z : l.s - metres - half.z), -geo.HALF, geo.HALF, it.z) }
}
