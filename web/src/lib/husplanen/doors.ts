// Door swings: where every hinged door's leaf goes as it opens, and what it
// would hit. Pure geometry in world x/z (y up; north is −z, east is +x).
//
// Floor below (doors along the hallway, `options.below.doors`): each door has a
// local frame with its origin at the door's centre in the wall plane, local +x
// to the right as seen from the hallway (facing the door) and local +z into the
// hallway. That is the frame belowScene's door group is drawn in (rotY 0 on the
// north wall, π on the south wall, π/2 at the west end):
//   north wall: +x → world +x, +z → world +z
//   south wall: +x → world −x, +z → world −z
//   west end:   +x → world −z, +z → world +x
// `flip` puts the handle on the left (local −x); the hinge is always on the
// other jamb, so hinge local x = flip ? +w/2 : −w/2. A cupboard panel hangs
// the same way.
//
// Attic partition walls: the leaf (WALL_DOOR_W wide) hangs on the wall face it
// opens toward (`swingTo`), on the north (−z) or south (+z) jamb (`hinge`).

import { clamp, roofY, type Geometry } from './attic'
import { hallRect, swRect } from './below'
import { furnitureChecks, closetGeom, storageGeom } from './items'
import type { BelowDoor, PlanV2, WallItem } from './plan'
import { isUpStair, overlapWidth, planOf, stairCorners, stairsInside, toWorld, type Pt } from './stairs'

/** Wall thickness of an attic partition wall (itemsScene `buildWall`). */
export const PARTITION_T = 0.1
/** Leaf width of a partition-wall door (warnings.ts WALL_DOOR_W). */
export const PARTITION_DOOR_W = 0.8
/** Arc segments in a swing's quarter circle. */
export const SWING_SEGMENTS = 12
/** A swing must overlap something at least this wide (m) to count: a graze is not a clash. */
export const SWING_MIN_OVERLAP = 0.01
/** Underside thickness of a tread (as in warnings.ts / walk mode). */
const TREAD_T = 0.045

export type DoorRef = { kind: 'below'; index: number } | { kind: 'wall'; id: string }

export interface DoorSwing {
  ref: DoorRef
  /** 'below:<index>' or 'wall:<item id>'. */
  key: string
  floor: 'below' | 'attic'
  /** The floor it stands on (world y). */
  y: number
  /** Leaf height. */
  h: number
  /** Leaf length = the door's width. */
  len: number
  hinge: Pt
  /** The leaf's free end, closed and opened 90°. */
  closed: Pt
  open: Pt
  /** The swept quarter circle: the hinge, then the arc from `closed` to `open`. Convex. */
  sector: Pt[]
}

/** Door height on the floor below (belowLayout's `dh`). */
export const belowDoorHeight = (ceil: number): number => Math.min(2.04, ceil - 0.1)

/** A below door's local frame: origin (centre in the wall plane), local +x and local +z in world x/z. */
export function belowDoorFrame(geo: Geometry, plan: Pick<PlanV2, 'options'>, d: BelowDoor): { o: Pt; ux: Pt; uz: Pt } {
  const B = plan.options.below
  const h = hallRect(geo, B)
  if (d.wall === 'W') return { o: [h.xw, h.za + d.at], ux: [0, -1], uz: [1, 0] }
  if (d.wall === 'N') return { o: [geo.L - d.at, h.za], ux: [1, 0], uz: [0, 1] }
  return { o: [geo.L - d.at, h.zb], ux: [-1, 0], uz: [0, -1] }
}

/**
 * The leaf as belowScene draws it, in the door's local frame: the hinge's
 * local x, and the rotation about local y (three.js, radians) that opens it
 * 90° into the hallway (+z) or the room (−z).
 */
export function belowLeaf(d: BelowDoor): { hingeX: number; openRotY: number } {
  const hs = d.flip ? -1 : 1 // handle side
  // a rotation φ about y takes local (1, 0, 0) to (cos φ, 0, −sin φ): the leaf
  // (pointing hinge → handle, local x sign hs) must end up along ±z
  const into = d.swing === 'hall' ? 1 : -1
  return { hingeX: -hs * (d.w / 2), openRotY: -into * hs * (Math.PI / 2) }
}

function sectorOf(hinge: Pt, c: Pt, o: Pt, len: number): Pt[] {
  const pts: Pt[] = [hinge]
  for (let j = 0; j <= SWING_SEGMENTS; j++) {
    const a = ((Math.PI / 2) * j) / SWING_SEGMENTS
    const k = Math.cos(a)
    const s = Math.sin(a)
    pts.push([hinge[0] + len * (k * c[0] + s * o[0]), hinge[1] + len * (k * c[1] + s * o[1])])
  }
  return pts
}

export function belowDoorSwing(geo: Geometry, plan: Pick<PlanV2, 'options'>, d: BelowDoor, index: number): DoorSwing {
  const B = plan.options.below
  const { o, ux, uz } = belowDoorFrame(geo, plan, d)
  const hs = d.flip ? -1 : 1
  const at = (lx: number, lz: number): Pt => [o[0] + lx * ux[0] + lz * uz[0], o[1] + lx * ux[1] + lz * uz[1]]
  const hinge = at(-hs * (d.w / 2), 0)
  const c: Pt = [hs * ux[0], hs * ux[1]] // hinge → handle jamb
  const into = d.swing === 'hall' ? 1 : -1
  const op: Pt = [into * uz[0], into * uz[1]]
  const len = d.w
  return {
    ref: { kind: 'below', index },
    key: `below:${index}`,
    floor: 'below',
    y: -(B.ceil + B.slab),
    h: belowDoorHeight(B.ceil),
    len,
    hinge,
    closed: [hinge[0] + len * c[0], hinge[1] + len * c[1]],
    open: [hinge[0] + len * op[0], hinge[1] + len * op[1]],
    sector: sectorOf(hinge, c, op, len),
  }
}

/** The door opening's centre and height in a partition wall (warnings.ts `wallInfo`). */
export function partitionDoor(geo: Geometry, it: WallItem): { zc: number; dh: number } {
  const dw = PARTITION_DOOR_W
  const zc = clamp(it.doorZ, -geo.KZ + dw / 2 + 0.05, geo.KZ - dw / 2 - 0.05)
  const dh = Math.min(2.0, roofY(geo, Math.abs(zc) + dw / 2) - 0.1)
  return { zc, dh }
}

export function wallDoorSwing(geo: Geometry, it: WallItem): DoorSwing | null {
  if (!it.door) return null
  const { zc, dh } = partitionDoor(geo, it)
  const len = PARTITION_DOOR_W
  const e = it.swingTo === 'W' ? -1 : 1
  const hz = it.hinge === 'S' ? 1 : -1
  const hinge: Pt = [it.x + e * (PARTITION_T / 2), zc + hz * (len / 2)]
  const c: Pt = [0, -hz] // hinge → the other jamb
  const op: Pt = [e, 0]
  return {
    ref: { kind: 'wall', id: it.id },
    key: `wall:${it.id}`,
    floor: 'attic',
    y: 0,
    h: dh,
    len,
    hinge,
    closed: [hinge[0], hinge[1] + len * c[1]],
    open: [hinge[0] + len * e, hinge[1]],
    sector: sectorOf(hinge, c, op, len),
  }
}

/** Every hinged door: the floor below's (in door order, when the floor below is shown), then the partition walls'. */
export function doorSwings(geo: Geometry, plan: Pick<PlanV2, 'items' | 'options'>): DoorSwing[] {
  const out: DoorSwing[] = []
  if (plan.options.below.show) plan.options.below.doors.forEach((d, i) => out.push(belowDoorSwing(geo, plan, d, i)))
  for (const it of plan.items) {
    if (it.type !== 'wall') continue
    const s = wallDoorSwing(geo, it)
    if (s) out.push(s)
  }
  return out
}

// ---------- What a swing would hit

export type SwingObstacle = { kind: 'item'; id: string } | { kind: 'stairwell' }

export interface SwingConflict {
  door: DoorSwing
  hits: SwingObstacle[]
}

const rect = (x0: number, x1: number, z0: number, z1: number): Pt[] => [[x0, z0], [x1, z0], [x1, z1], [x0, z1]]
const hits = (sector: Pt[], poly: readonly Pt[]) => poly.length >= 3 && overlapWidth(sector, poly) >= SWING_MIN_OVERLAP

/** Footprints on the floor below that a leaf `h` high cannot pass: stair treads whose underside is below its top. */
function belowObstacles(geo: Geometry, plan: Pick<PlanV2, 'items' | 'options'>, h: number): { ob: SwingObstacle; polys: Pt[][] }[] {
  const B = plan.options.below
  const out: { ob: SwingObstacle; polys: Pt[][] }[] = []
  for (const it of plan.items) {
    if (isUpStair(it)) {
      const P = planOf(B, it)
      const polys = P.treads.filter((t) => !t.landing && t.t - TREAD_T < h).map((t) => t.poly.map(([a, b]) => toWorld(it, a, b)))
      out.push({ ob: { kind: 'item', id: it.id }, polys })
    } else if (it.type === 'stairs') {
      // a flight down from the attic to the floor below: tread k (from the top) at drop − k · rise
      const n = Math.max(3, Math.round(it.drop / 0.18))
      const rise = it.drop / n
      const going = it.run / n
      const polys: Pt[][] = []
      for (let k = 0; k < n; k++) {
        if (it.drop - k * rise - TREAD_T >= h) continue
        const x0 = it.run / 2 - (k + 1) * going
        const x1 = it.run / 2 - k * going
        polys.push(([[x0, -it.w / 2], [x1, -it.w / 2], [x1, it.w / 2], [x0, it.w / 2]] as Pt[]).map(([a, b]) => toWorld(it, a, b)))
      }
      out.push({ ob: { kind: 'item', id: it.id }, polys })
    }
  }
  // the open stairwell (the old stairs and the banister along its hallway edge)
  const r = swRect(geo, B)
  out.push({ ob: { kind: 'stairwell' }, polys: [rect(r.x0 + B.fill, r.x1, r.z0, r.z1)] })
  return out
}

/** Footprints on the attic floor: furniture (not rugs), storage rooms, closets and stair openings. */
export function atticObstacles(geo: Geometry, plan: Pick<PlanV2, 'items' | 'options'>): { ob: SwingObstacle; polys: Pt[][] }[] {
  const B = plan.options.below
  const out: { ob: SwingObstacle; polys: Pt[][] }[] = []
  for (const it of plan.items) {
    let polys: Pt[][] = []
    if (it.type === 'skylight' || it.type === 'wall' || it.type === 'rug') continue
    if (it.type === 'stairs') polys = stairsInside(geo, it) ? [stairCorners(it)] : []
    else if (isUpStair(it)) polys = [planOf(B, it).opening.map(([a, b]) => toWorld(it, a, b))]
    else if (it.type === 'storage') {
      const S = storageGeom(geo, plan, it)
      polys = [rect(S.x0, S.x1, Math.min(S.zf, S.zb), Math.max(S.zf, S.zb))]
      if (S.ext) polys.push(rect(S.x1, S.ext.x2, Math.min(S.zf, S.ext.zn), Math.max(S.zf, S.ext.zn)))
    } else if (it.type === 'closet') {
      const C = closetGeom(geo, plan, it)
      polys = [rect(C.x0, C.x1, Math.min(C.zd, C.zb), Math.max(C.zd, C.zb))]
    } else {
      const { w, d } = furnitureChecks(it)
      polys = [([[-w / 2, -d / 2], [w / 2, -d / 2], [w / 2, d / 2], [-w / 2, d / 2]] as Pt[]).map(([a, b]) => toWorld(it, a, b))]
    }
    out.push({ ob: { kind: 'item', id: it.id }, polys })
  }
  return out
}

/**
 * The footprints a door's leaf is checked against (what `doorSwingConflicts`
 * tests): stair treads too low to pass under on the floor below, or the
 * attic floor's furniture, storage, closets and stair openings.
 */
export const swingObstacles = (geo: Geometry, plan: Pick<PlanV2, 'items' | 'options'>, door: DoorSwing): { ob: SwingObstacle; polys: Pt[][] }[] =>
  door.floor === 'below' ? belowObstacles(geo, plan, door.h) : atticObstacles(geo, plan)

/** Whether a leaf's swept sector overlaps a footprint by at least SWING_MIN_OVERLAP. */
export const sectorHits = (sector: Pt[], poly: readonly Pt[]): boolean => hits(sector, poly)

/** Every door's swing and what it hits (empty `hits`: it opens freely). */
export function doorSwingConflicts(geo: Geometry, plan: Pick<PlanV2, 'items' | 'options'>): SwingConflict[] {
  const atticObs = atticObstacles(geo, plan)
  const belowCache = new Map<number, { ob: SwingObstacle; polys: Pt[][] }[]>()
  return doorSwings(geo, plan).map((door) => {
    let obs = atticObs
    if (door.floor === 'below') {
      if (!belowCache.has(door.h)) belowCache.set(door.h, belowObstacles(geo, plan, door.h))
      obs = belowCache.get(door.h) as { ob: SwingObstacle; polys: Pt[][] }[]
    }
    return { door, hits: obs.filter((o) => o.polys.some((p) => hits(door.sector, p))).map((o) => o.ob) }
  })
}

/** The keys of the doors whose swing hits something. */
export const blockedSwingKeys = (cs: readonly SwingConflict[]): Set<string> => new Set(cs.filter((c) => c.hits.length).map((c) => c.door.key))
