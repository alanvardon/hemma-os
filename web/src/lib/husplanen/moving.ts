// Moving things about by hand: where a thing being dragged comes to rest, the
// distances shown meanwhile, what the arrow keys do, and where a new thing
// fits. Pure, in metres; x runs west to east, z north (−) to south (+).

import { clamp, snap, type Geometry } from './attic'
import { atticObstacles, doorSwings, PARTITION_DOOR_W, PARTITION_T, partitionDoor, sectorHits } from './doors'
import { furnitureChecks } from './items'
import type { Camera, MeasureDim } from './measure'
import { distancesOf, footprintHalf, isFurniture, limitsOf, type Placeable } from './placement'
import type { Item, PlanV2, WallItem } from './plan'
import { polysOverlap, toWorld, type Pt } from './stairs'
import { furnWarnings } from './warnings'

type Slice = Pick<PlanV2, 'items' | 'options'>

/** The fields a move changes: x, and z for everything but partition walls and storage rooms. */
export type MovePatch = { x: number; z?: number }
export type Movable = Extract<Item, { x: number }>

/** Roof windows sit in a bay and closets against a gable: they are placed under Adjust, not moved by hand. */
export const isMovable = (it: Item): it is Movable => it.type !== 'skylight' && it.type !== 'closet'
/** Partition walls and storage rooms only move along the attic. */
const alongOnly = (it: Movable) => it.type === 'wall' || it.type === 'storage'

const mm = (v: number): number => Math.round(v * 1000) / 1000

/** How near a wall furniture being dragged is pulled up against it. */
export const WALL_SNAP = 0.08

/**
 * Where a thing dragged to (x, z) comes to rest: on the 5 cm grid, or right
 * against a wall that is nearer than WALL_SNAP.
 */
export function dragTo(geo: Geometry, plan: Pick<PlanV2, 'items'>, it: Movable, x: number, z: number): MovePatch {
  const at = { x: clamp(x, 0, geo.L), z: clamp(z, -geo.HALF, geo.HALF) }
  if (alongOnly(it)) return { x: snap(at.x) }
  const grid = { x: snap(at.x), z: snap(at.z) }
  if (!isFurniture(it)) return grid
  const moved = { ...it, ...at }
  const far = distancesOf(geo, plan, moved)
  const lim = limitsOf(geo, plan, moved)
  const half = footprintHalf(moved)
  const pull = (a: number, b: number, atA: number, atB: number, free: number) => {
    const near = Math.abs(a) <= Math.abs(b) ? { d: a, v: atA } : { d: b, v: atB }
    return Math.abs(near.d) < WALL_SNAP ? mm(near.v) : free
  }
  return {
    x: pull(far.w, far.e, lim.w + half.x, lim.e - half.x, grid.x),
    z: pull(far.n, far.s, lim.n + half.z, lim.s - half.z, grid.z),
  }
}

/** Just above the floor, so the lines do not disappear into it. */
const LINE_Y = 0.04

/** The lines from a piece of furniture to the walls round it, with the distances in whole cm. None to a wall it touches. */
export function distanceLines(geo: Geometry, plan: Pick<PlanV2, 'items'>, it: Placeable): MeasureDim[] {
  const far = distancesOf(geo, plan, it)
  const lim = limitsOf(geo, plan, it)
  const half = footprintHalf(it)
  const line = (d: number, a: Pt, b: Pt): MeasureDim[] =>
    d < 0.005 ? [] : [{ a: [a[0], LINE_Y, a[1]], b: [b[0], LINE_Y, b[1]], cm: Math.round(d * 100) }]
  return [
    ...line(far.n, [it.x, it.z - half.z], [it.x, lim.n]),
    ...line(far.e, [it.x + half.x, it.z], [lim.e, it.z]),
    ...line(far.s, [it.x, it.z + half.z], [it.x, lim.s]),
    ...line(far.w, [it.x - half.x, it.z], [lim.w, it.z]),
  ]
}

// ---------- The arrow keys

/** One press, and with Shift held. */
export const NUDGE = 0.05
export const NUDGE_FAR = 0.25

export type ArrowKey = 'ArrowUp' | 'ArrowDown' | 'ArrowLeft' | 'ArrowRight'
export const isArrow = (key: string): key is ArrowKey => /^Arrow(Up|Down|Left|Right)$/.test(key)

/**
 * The way in the attic that an arrow points on screen, as seen by `cam`: up is
 * away from you, along whichever of the house's two directions is nearest.
 * Seen from straight above, or with no camera, north is up.
 */
export function arrowWay(key: ArrowKey, cam: Camera | null): { x: number; z: number } {
  const fx = cam ? cam.t[0] - cam.p[0] : 0
  const fz = cam ? cam.t[2] - cam.p[2] : 0
  const flat = Math.hypot(fx, fz) < 0.05
  const up = flat ? { x: 0, z: -1 } : Math.abs(fx) > Math.abs(fz) ? { x: Math.sign(fx), z: 0 } : { x: 0, z: Math.sign(fz) }
  const right = { x: -up.z, z: up.x }
  const [way, sign] = key === 'ArrowUp' ? [up, 1] : key === 'ArrowDown' ? [up, -1] : key === 'ArrowRight' ? [right, 1] : [right, -1]
  return { x: way.x * sign || 0, z: way.z * sign || 0 }
}

/** The patch that moves the item `by` metres that way, or null when it cannot go there. */
export function nudge(geo: Geometry, it: Movable, way: { x: number; z: number }, by: number): MovePatch | null {
  const x = mm(clamp(it.x + way.x * by, 0, geo.L))
  if (alongOnly(it)) return x === it.x ? null : { x }
  const from = (it as { z: number }).z
  const z = mm(clamp(from + way.z * by, -geo.HALF, geo.HALF))
  return x === it.x && z === from ? null : { x, z }
}

/** The next quarter turn from `rot`, to the right or `back` to the left. */
export const quarterFrom = (rot: number, back: boolean): number => {
  const over = rot % 90
  return (rot + (back ? -(over || 90) : 90 - over) + 360) % 360
}

// ---------- Where a new thing fits

/** Air kept round a new thing, so it does not touch the next one. */
const AIR = 0.05
const GRID = 0.1
/** Turning a quarter costs as much as moving this far. */
const TURN_COST = 0.6
/** Floor kept free on both sides of a doorway, so you can walk through it. */
const DOORWAY = 0.7
/** Between two partition walls: room to stand. */
const WALL_GAP = 0.9

const box = (it: Placeable, air: number): Pt[] => {
  const { w, d } = furnitureChecks(it)
  const [a, b] = [w / 2 + air, d / 2 + air]
  return ([[-a, -b], [a, -b], [a, b], [-a, b]] as Pt[]).map(([lx, lz]) => toWorld(it, lx, lz))
}

/** Everything a new thing must keep clear of, worked out once per search. */
function around(geo: Geometry, plan: Slice, rug: boolean) {
  const types = new Map(plan.items.map((i) => [i.id, i]))
  const polys = atticObstacles(geo, plan)
    // a rug may lie under furniture, not over a stair opening or through a storage room
    .filter(({ ob }) => !rug || (ob.kind === 'item' && !isFurniture(types.get(ob.id)!)))
    .flatMap((o) => o.polys)
    // and not on another rug
    .concat(rug ? plan.items.filter((i): i is Placeable => i.type === 'rug').map((i) => box(i, 0)) : [])
    .filter((p) => p.length >= 3)
  const doors = rug ? [] : doorSwings(geo, plan).filter((s) => s.floor === 'attic').map((s) => s.sector)
  const ways = rug ? [] : plan.items.flatMap((i): Pt[][] => {
    if (i.type !== 'wall' || !i.door) return []
    const { zc } = partitionDoor(geo, i)
    const [x0, x1, z0, z1] = [i.x - DOORWAY, i.x + DOORWAY, zc - PARTITION_DOOR_W / 2, zc + PARTITION_DOOR_W / 2]
    return [[[x0, z0], [x1, z0], [x1, z1], [x0, z1]]]
  })
  return { polys, doors, ways }
}

/** Does it stand free: inside the walls, under the roof, through no wall, on nothing else and in no door's way? */
function free(geo: Geometry, plan: Slice, it: Placeable, { polys, doors }: Pick<ReturnType<typeof around>, 'polys' | 'doors'>): boolean {
  const far = distancesOf(geo, plan, it)
  if (Math.min(far.n, far.e, far.s, far.w) < -1e-6) return false
  // a partition wall straight through the middle has no side to be measured from
  if (plan.items.some((i) => i.type === 'wall' && Math.abs(i.x - it.x) < PARTITION_T)) return false
  if (furnWarnings(geo, plan, it, furnitureChecks(it).checks).warn.length) return false
  const air = box(it, AIR)
  if (polys.some((p) => polysOverlap(air, p))) return false
  const own = box(it, 0)
  return !doors.some((sector) => sectorHits(sector, own))
}

/**
 * The free place nearest to where the furniture is (as `it` stands, else a
 * quarter turned when that is clearly nearer), or null when it fits nowhere.
 * In front of a doorway only when there is no other.
 */
export function freeSpot<T extends Placeable>(geo: Geometry, plan: Slice, it: T): T | null {
  const rest = { ...plan, items: plan.items.filter((i) => i.id !== it.id) }
  const near = around(geo, rest, it.type === 'rug')
  const spots: { at: T; cost: number }[] = []
  for (const turn of [0, 90]) {
    const rot = (it.rot + turn) % 360
    const half = footprintHalf({ ...it, rot })
    // from wall to wall on a grid through the wanted place, and right against the walls
    const line = (want: number, lo: number, hi: number) => {
      const out = [lo, hi]
      for (let k = Math.ceil((lo - want) / GRID); want + k * GRID <= hi; k++) out.push(want + k * GRID)
      return hi < lo ? [] : out.map(mm)
    }
    for (const x of line(it.x, half.x, geo.L - half.x))
      for (const z of line(it.z, half.z - geo.KZ, geo.KZ - half.z))
        spots.push({ at: { ...it, x, z, rot }, cost: Math.hypot(x - it.x, z - it.z) + (turn ? TURN_COST : 0) })
  }
  spots.sort((a, b) => a.cost - b.cost)
  let inDoorway: T | null = null
  for (const { at } of spots) {
    if (!free(geo, rest, at, near)) continue
    if (!near.ways.some((way) => polysOverlap(box(at, 0), way))) return at
    inDoorway ??= at
  }
  return inDoorway
}

/** The nearest place for a partition wall that goes through nothing, with its door free to open. Null when there is none. */
export function freeWall(geo: Geometry, plan: Slice, it: WallItem): WallItem | null {
  const rest = { ...plan, items: plan.items.filter((i) => i.id !== it.id) }
  const { polys } = around(geo, rest, false)
  const rugs = rest.items.filter((i): i is Placeable => i.type === 'rug').map((i) => box(i, 0))
  const others = [0, geo.L, ...rest.items.filter((i) => i.type === 'wall').map((i) => i.x)]
  const n = Math.round(geo.L / NUDGE)
  const xs = Array.from({ length: n + 1 }, (_, i) => mm(i * NUDGE)).sort((a, b) => Math.abs(a - it.x) - Math.abs(b - it.x))
  for (const x of xs) {
    if (others.some((o) => Math.abs(o - x) < WALL_GAP)) continue
    const half = PARTITION_T / 2
    const strip: Pt[] = [[x - half, -geo.KZ], [x + half, -geo.KZ], [x + half, geo.KZ], [x - half, geo.KZ]]
    if ([...polys, ...rugs].some((p) => polysOverlap(strip, p))) continue
    const at = { ...it, x }
    const own = doorSwings(geo, { ...rest, items: [at] }).filter((s) => s.floor === 'attic')
    if (own.some((s) => polys.some((p) => sectorHits(s.sector, p)))) continue
    return at
  }
  return null
}
