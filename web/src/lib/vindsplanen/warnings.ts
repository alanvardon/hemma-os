// Per-item warnings and the numbers behind them, ported from v41
// (furnWarnings 1068, buildWall 1076, skyInfo 1100, stairInfo 1126,
// curvedInfo 1158, buildStorage 1245–1251, buildCloset 1288–1292).
//
// Warnings are structured `{ code, params }`; the route formats the words.
// Numeric params carry exactly the value v41 printed: whole centimetres from
// `cm()`, or the value v41 showed with toFixed(1) / toFixed(0), as a number.

import { ceilAt, cm, type Geometry } from './attic'
import { hallRect, oldWalkTreads, swRect } from './below'
import { doorSwingConflicts, partitionDoor, PARTITION_DOOR_W, type SwingConflict } from './doors'
import { closetGeom, furnitureChecks, skyHolesOk, SKY_SIZES, storageGeom } from './items'
import { HEAD, isUpStair, overlapWidth, pip, planOf, stairHoles, stairsInside, toWorld, type Pt, type StairPlan, type UpStair } from './stairs'
import type { ClosetItem, Item, PlanV2, SkylightItem, StairsItem, StorageItem, WallItem } from './plan'

export type WarningCode =
  // furniture
  | 'furn-roof-clash'
  | 'furn-outside'
  // partition wall
  | 'wall-door-low' // { h }
  | 'wall-on-rafter' // info, not a problem
  // roof window
  | 'sky-wider-than-bay' // { w, clear }
  | 'sky-reaches-ridge'
  | 'sky-overlap'
  // straight stairs
  | 'stairs-outside'
  | 'stairs-steep-rise' // { rise }
  | 'stairs-too-steep' // { blondel }
  | 'stairs-shallow' // { blondel }
  | 'stairs-low-head' // { head }
  // curved and spiral stairs
  | 'up-walkway-narrow' // { free }
  | 'up-outside-hall'
  | 'up-over-well' // { reach, need }
  | 'up-low-head' // { head }
  | 'up-down-head' // { head }
  | 'up-knee-wall'
  | 'up-hole-clash'
  | 'spiral-landing-head' // { step, head }
  | 'spiral-shallow' // { going }
  | 'up-steep-rise' // { rise }
  | 'up-door-blocked' // { count, walls: 'W,N,S' in door order }
  // door swings (any item a door's leaf hits as it opens 90°)
  | 'door-swing-blocked' // { count, walls: 'W,N,S' for doors below, 'P' for a partition-wall door, in door order }
  // storage room
  | 'storage-hole-overlap'
  | 'storage-low-front' // { h }
  // closet
  | 'closet-hole-overlap'
  | 'closet-door-low' // { h }
  | 'closet-shallow' // { depth }

export interface Warning {
  code: WarningCode
  params: Record<string, number | string>
}

/** Codes that are information, not a problem (v41 `realWarn` filtered 'Sits on…'). */
export const INFO_CODES: ReadonlySet<WarningCode> = new Set<WarningCode>(['wall-on-rafter'])
export const realWarnings = (ws: readonly Warning[]): Warning[] => ws.filter((w) => !INFO_CODES.has(w.code))

const W = (code: WarningCode, params: Record<string, number | string> = {}): Warning => ({ code, params })
/** The number v41 printed with toFixed(k). */
const fixed = (v: number, k: number): number => +v.toFixed(k)

type PlanSlice = Pick<PlanV2, 'items' | 'options'>

// ---------- Furniture

export function furnWarnings(geo: Geometry, plan: PlanSlice, it: Extract<Item, { x: number; z: number; rot: number }>, checks: [number, number, number][]): { warn: Warning[]; clash: boolean } {
  const a = (it.rot * Math.PI) / 180
  const c = Math.cos(a)
  const s = Math.sin(a)
  const out: Warning[] = []
  let clash = false
  let behind = false
  checks.forEach(([lx, lz, h]) => {
    const z = it.z - lx * s + lz * c
    const x = it.x + lx * c + lz * s
    if (ceilAt(geo, plan.options.board, x, z) < h - 0.005) clash = true
    if (Math.abs(z) > geo.KZ + 0.005 || x < -0.005 || x > geo.L + 0.005) behind = true
  })
  if (clash) out.push(W('furn-roof-clash'))
  if (behind) out.push(W('furn-outside'))
  return { warn: out, clash }
}

// ---------- Partition wall

export const WALL_DOOR_W = PARTITION_DOOR_W

export function wallInfo(geo: Geometry, it: WallItem): { zc: number; dh: number; warn: Warning[] } {
  const out: Warning[] = []
  let zc = 0
  let dh = 0
  if (it.door) {
    ;({ zc, dh } = partitionDoor(geo, it))
    if (dh < 1.9) out.push(W('wall-door-low', { h: cm(dh) }))
  }
  // one per rafter within 7 cm, as v41
  geo.RAFT_X.forEach((x) => {
    if (Math.abs(x - it.x) < 0.07) out.push(W('wall-on-rafter'))
  })
  return { zc, dh, warn: out }
}

// ---------- Roof window

export function skyInfo(geo: Geometry, it: SkylightItem, holesOk: ReadonlySet<string>) {
  const sz = SKY_SIZES[it.size]
  const bay = geo.BAYS[it.bay]
  const sBot = it.bottom / geo.SIN
  const sTop = sBot + sz.h
  const out: Warning[] = []
  if (sz.w > bay.clear) out.push(W('sky-wider-than-bay', { w: cm(sz.w), clear: fixed(bay.clear * 100, 1) }))
  if (sTop > geo.SLEN - 0.2) out.push(W('sky-reaches-ridge'))
  else if (!holesOk.has(it.id)) out.push(W('sky-overlap'))
  return { sz, bay, sBot, sTop, topY: sTop * geo.SIN, warn: out }
}

// ---------- Straight stairs (a hatch-style flight down from the attic)

/**
 * `board`: the insulated bays (plan.options.board). Headroom is measured to the
 * finished ceiling (`ceilAt`: the plasterboard, BOARD_DY below the panelling,
 * in an insulated bay) at each tread corner's own (x, z), so a flight across a
 * boarded and an open bay uses each corner's own bay. v41 measured to the
 * panelling (`roofY`) everywhere, overstating headroom under plasterboard.
 */
export function stairInfo(geo: Geometry, it: StairsItem, board: readonly number[]) {
  const n = Math.max(3, Math.round(it.drop / 0.18))
  const rise = it.drop / n
  const going = it.run / n
  let minHead = Infinity
  for (let k = 0; k < n; k++) {
    const x0 = it.run / 2 - (k + 1) * going
    const x1 = it.run / 2 - k * going
    const wp = ([[x0, -it.w / 2], [x1, -it.w / 2], [x0, it.w / 2], [x1, it.w / 2]] as Pt[]).map(([a, b]) => toWorld(it, a, b))
    minHead = Math.min(minHead, Math.min(...wp.map(([x, z]) => ceilAt(geo, board, x, z))) + k * rise)
  }
  const out: Warning[] = []
  const blondel = 2 * rise + going
  if (!stairsInside(geo, it)) out.push(W('stairs-outside'))
  if (rise > 0.2) out.push(W('stairs-steep-rise', { rise: fixed(rise * 100, 1) }))
  if (blondel < 0.59) out.push(W('stairs-too-steep', { blondel: fixed(blondel * 100, 0) }))
  if (blondel > 0.66) out.push(W('stairs-shallow', { blondel: fixed(blondel * 100, 0) }))
  if (minHead < 1.9) out.push(W('stairs-low-head', { head: cm(minHead) }))
  return { n, rise, going, blondel, minHead, warn: out }
}

// ---------- Curved and spiral stairs up from the floor below

export interface CurvedInfo {
  P: StairPlan
  /**
   * Tightest headroom under the finished ceiling on the way up: per tread, from
   * its centroid to `ceilAt` there (the plasterboard in an insulated bay).
   */
  head: number
  /**
   * Headroom for someone on the old stairs under the new ones: the least gap
   * from a new tread's underside to any old tread it overlaps (the old stairs
   * as walk mode has them, filling the opening's width); Infinity if none.
   */
  downHead: number
  /** Narrowest walk-past width left in the hallway below. */
  minFree: number
  /**
   * Spiral stairs: the tightest clearance from a step to the underside of the
   * top landing above it (Infinity for curved stairs, or when no step is under
   * the landing). The number behind 'spiral-landing-head'.
   */
  landingHead: number
  warn: Warning[]
}

/**
 * For a search over many candidate stairs (fixes.ts): `P`, the stair plan when
 * already worked out (`planOf` depends only on the shape, not the position);
 * `walkway: false` skips the walk-past scan (`minFree` stays Infinity, no
 * 'up-walkway-narrow') and `down: false` the old-stairs headroom (`downHead`
 * Infinity, no 'up-down-head'). The defaults are the full check.
 */
export interface CurvedInfoOptions {
  P?: StairPlan
  walkway?: boolean
  down?: boolean
}

type Box = [number, number, number, number]
const boxOf = (pts: readonly Pt[]): Box => {
  let x0 = Infinity, x1 = -Infinity, z0 = Infinity, z1 = -Infinity
  for (const [x, z] of pts) {
    if (x < x0) x0 = x
    if (x > x1) x1 = x
    if (z < z0) z0 = z
    if (z > z1) z1 = z
  }
  return [x0, x1, z0, z1]
}
const boxesMeet = (a: Box, b: Box): boolean => a[0] <= b[1] && b[0] <= a[1] && a[2] <= b[3] && b[2] <= a[3]

/** Narrowest overlap of a new tread over an old one that counts for `downHead` (m). */
export const MIN_OVERLAP = 0.01

/**
 * `holeClash` is v41's module-level clash set as it stood when this item was
 * drawn — see `planWarnings` for which `stairHoles` call left it there.
 */
export function curvedInfo(geo: Geometry, plan: PlanSlice, it: UpStair, holeClash: ReadonlySet<string>, opts: CurvedInfoOptions = {}): CurvedInfo {
  const { L, KZ, EDGES } = geo
  const B = plan.options.below
  const P = opts.P ?? planOf(B, it)
  const walkway = opts.walkway !== false
  const down = opts.down !== false
  const r = swRect(geo, B)
  const h = hallRect(geo, B)
  const out: Warning[] = []
  const Wp = (pts: Pt[]) => pts.map(([a, b]) => toWorld(it, a, b))
  let head = Infinity
  let downHead = Infinity
  let outside = false
  let overWell = false
  // the old stairs as walk mode walks them (full opening width, every tread)
  const oldT = down ? oldWalkTreads(geo, B).map((o) => ({ ...o, box: boxOf(o.poly) })) : []
  P.treads.forEach((tr, i) => {
    const wp = Wp(tr.poly)
    const cx = wp.reduce((s, q) => s + q[0], 0) / wp.length
    const cz = wp.reduce((s, q) => s + q[1], 0) / wp.length
    if (!tr.landing && wp.some(([x, z]) => x < h.xw - 0.01 || x > L + 0.01 || z < h.za - 0.01 || z > h.zb + 0.01)) outside = true
    head = Math.min(head, ceilAt(geo, plan.options.board, cx, cz) + P.F - tr.t)
    // headroom over every old tread this one overlaps anywhere (v41 tested only
    // this tread's centroid against the old stairs' true width): both are flat,
    // so the minimum over the overlap is exact. Slivers narrower than 1 cm
    // (where a winder's edge grazes a tread) are no place to stand and are
    // skipped. 0.045 is the tread thickness, as in walk mode's fpHeadroom.
    if (!tr.landing && oldT.length) {
      // boxes apart: the treads cannot overlap (overlapWidth would be 0), so skip the clipping
      const bw = boxOf(wp)
      for (const o of oldT) if (boxesMeet(o.box, bw) && overlapWidth(o.poly, wp) >= MIN_OVERLAP) downHead = Math.min(downHead, tr.t - 0.045 - o.t)
    }
    if (i === 0 && wp.some(([x, z]) => x > r.x0 + B.fill + 0.02 && x < r.x1 - 0.02 && z > r.z0 + 0.02 && z < r.z1 - 0.02)) overWell = true
  })
  // the walk-past scan: 5 cm strips across the hallway, each 5 cm sample free
  // unless inside the stairwell or under a tread lower than 2.0 m
  // (each tread's bounding box first: a point outside it is never inside, so
  // skipping `pip` there changes nothing, it only saves time)
  const low = walkway
    ? P.treads
        .filter((tr) => tr.t - 0.045 < 2.0)
        .map((tr) => {
          const q = Wp(tr.poly)
          const xs = q.map((p) => p[0])
          const zs = q.map((p) => p[1])
          return { q, x0: Math.min(...xs), x1: Math.max(...xs), z0: Math.min(...zs), z1: Math.max(...zs) }
        })
    : []
  let minFree = Infinity
  for (let x = h.xw + 0.025; walkway && x < L; x += 0.05) {
    let free = 0
    const near = low.filter((b) => x >= b.x0 && x <= b.x1)
    for (let z = h.za + 0.025; z < h.zb; z += 0.05) {
      if (x > r.x0 && x < r.x1 && z > r.z0 && z < r.z1) continue
      if (near.some((b) => z >= b.z0 && z <= b.z1 && pip(b.q, x, z))) continue
      free += 0.05
    }
    minFree = Math.min(minFree, free)
  }
  const op = Wp(P.opening)
  if (minFree < 0.8) out.push(W('up-walkway-narrow', { free: cm(minFree) }))
  if (outside) out.push(W('up-outside-hall'))
  if (overWell) {
    const w0 = Wp(P.treads[0].poly)
    const need = Math.ceil((Math.max(...w0.map((q) => q[0])) - r.x0) * 100 + 2) // its far edge, past the opening's west end
    out.push(W('up-over-well', { reach: need - 2, need }))
  }
  if (head < HEAD) out.push(W('up-low-head', { head: cm(head) }))
  if (downHead < 2.0) out.push(W('up-down-head', { head: cm(downHead) }))
  const bayOpen = (x: number, z: number) => {
    const i = EDGES.findIndex((e, k) => k < EDGES.length - 1 && x >= e - 0.01 && x <= EDGES[k + 1] + 0.01)
    return i >= 0 && plan.options.knee[z < 0 ? 'N' : 'S'].includes(i)
  }
  if (op.some(([x, z]) => Math.abs(z) > KZ + 0.01 && !bayOpen(x, z))) out.push(W('up-knee-wall'))
  if (holeClash.has(it.id)) out.push(W('up-hole-clash'))
  let lowest = Infinity
  if (P.spiral) {
    const landing = P.landing as Pt[]
    let k = 0
    P.treads.forEach((tr, i) => {
      if (tr.landing) return
      const c = tr.poly.reduce((a, q) => [a[0] + q[0] / tr.poly.length, a[1] + q[1] / tr.poly.length], [0, 0])
      if (pip(landing, c[0], c[1])) {
        const clr = P.F - B.slab - tr.t
        if (clr < lowest) {
          lowest = clr
          k = i + 1
        }
      }
    })
    if (lowest < 2.0) out.push(W('spiral-landing-head', { step: k, head: cm(lowest) }))
  }
  if (P.spiral && P.g < 0.2) out.push(W('spiral-shallow', { going: cm(P.g) }))
  if (P.r > 0.2) out.push(W('up-steep-rise', { rise: fixed(P.r * 100, 1) }))
  const blockedDoors = doorsInFront(geo, B, it, P).map((i) => B.doors[i])
  if (blockedDoors.length) out.push(W('up-door-blocked', { count: blockedDoors.length, walls: blockedDoors.map((d) => d.wall).join(',') }))
  return { P, head, downHead, minFree, landingHead: lowest, warn: out }
}

/**
 * The doors on the floor below (indices, in door order) whose 80 cm in front,
 * on the hallway side and 5 cm wider than the door each way, has a step of
 * these stairs low enough to walk into (underside below 2 m) — the check
 * behind 'up-door-blocked' (v41).
 */
export function doorsInFront(geo: Geometry, B: PlanV2['options']['below'], it: UpStair, P: StairPlan = planOf(B, it)): number[] {
  const { L } = geo
  const h = hallRect(geo, B)
  // the low steps in world x/z with their centroids, once for every door
  const low = P.treads
    .filter((tr) => tr.t - 0.045 < 2.0) // a step whose underside is above 2 m can be walked under
    .map((tr) => {
      const wp = tr.poly.map(([a, b]) => toWorld(it, a, b))
      const cx = wp.reduce((a, q) => a + q[0], 0) / wp.length
      const cz = wp.reduce((a, q) => a + q[1], 0) / wp.length
      return [...wp, [cx, cz] as Pt]
    })
  const out: number[] = []
  B.doors.forEach((d, i) => {
    // the 80 cm in front of each door on the floor below must stay clear
    const half = d.w / 2 + 0.05
    const zone =
      d.wall === 'W'
        ? [h.xw, h.xw + 0.8, h.za + d.at - half, h.za + d.at + half]
        : d.wall === 'N'
          ? [L - d.at - half, L - d.at + half, h.za, h.za + 0.8]
          : [L - d.at - half, L - d.at + half, h.zb - 0.8, h.zb]
    const blocked = low.some((pts) => pts.some(([x, z]) => x > zone[0] && x < zone[1] && z > zone[2] && z < zone[3]))
    if (blocked) out.push(i)
  })
  return out
}

// ---------- Door swings

/**
 * 'door-swing-blocked' per item: the doors whose leaf, opening 90°, hits it
 * (doorSwingConflicts). One warning per item, on the thing in the way, never
 * also on the door: a door is not a plan item, and the fix is usually to move
 * the item or turn the door (Room → Floor below; the wall's own editor).
 *
 * Not double-reported with 'up-door-blocked': for curved and spiral stairs, a
 * door below that 'up-door-blocked' already lists for the same stairs is left
 * out here. A hallway-side swing lies almost wholly inside that check's
 * 80 cm zone (it reaches the door's width, 80–90 cm, deep), so in practice
 * this adds only the swings that zone misses: a leaf hitting a tread between
 * 2.00 m and the top of the door, or the last centimetres of a wide door.
 * A swing into the open stairwell has no item to carry it; the floor-below
 * door editor and the 3D view show it.
 */
export function doorSwingWarnings(geo: Geometry, plan: PlanSlice, conflicts: readonly SwingConflict[] = doorSwingConflicts(geo, plan)): Record<string, Warning[]> {
  const B = plan.options.below
  const inFront = new Map<string, Set<number>>()
  const byItem = new Map<string, string[]>()
  for (const c of conflicts) {
    for (const h of c.hits) {
      if (h.kind !== 'item') continue
      const ref = c.door.ref
      if (ref.kind === 'below') {
        const it = plan.items.find((i) => i.id === h.id)
        if (it && isUpStair(it)) {
          if (!inFront.has(it.id)) inFront.set(it.id, new Set(doorsInFront(geo, B, it)))
          if (inFront.get(it.id)?.has(ref.index)) continue
        }
      }
      const label = ref.kind === 'below' ? B.doors[ref.index].wall : 'P'
      byItem.set(h.id, [...(byItem.get(h.id) ?? []), label])
    }
  }
  const out: Record<string, Warning[]> = {}
  byItem.forEach((walls, id) => (out[id] = [W('door-swing-blocked', { count: walls.length, walls: walls.join(',') })]))
  return out
}

// ---------- Storage room and closet

const overlapsHoles = (holes: Pt[][], rects: number[][]) =>
  rects.some(([a, b, c, d]) =>
    holes.some(
      (p) =>
        p.some(([x, z]) => x > a + 0.01 && x < b - 0.01 && z > c + 0.01 && z < d - 0.01) ||
        ([[a, c], [b, c], [a, d], [b, d]] as Pt[]).some(([x, z]) => pip(p, x, z)),
    ),
  )

export function storageWarnings(geo: Geometry, plan: PlanSlice, it: StorageItem): Warning[] {
  const S = storageGeom(geo, plan, it)
  const warn: Warning[] = []
  const holes = stairHoles(geo, plan, geo.HALF).holes
  const zlo = Math.min(S.zf, S.zb)
  const zhi = Math.max(S.zf, S.zb)
  const rects = [[S.x0, S.x1, zlo, zhi]]
  if (S.ext) rects.push([S.x1, S.ext.x2, Math.min(S.zf, S.ext.zn), Math.max(S.zf, S.ext.zn)])
  if (overlapsHoles(holes, rects)) warn.push(W('storage-hole-overlap'))
  if (S.hF < 1.8) warn.push(W('storage-low-front', { h: cm(S.hF) }))
  return warn
}

export function closetWarnings(geo: Geometry, plan: PlanSlice, it: ClosetItem): Warning[] {
  const C = closetGeom(geo, plan, it)
  const warn: Warning[] = []
  const holes = stairHoles(geo, plan, geo.HALF).holes
  const zlo = Math.min(C.zd, C.zb)
  const zhi = Math.max(C.zd, C.zb)
  // v41 tests the closet's own box only (no corner part)
  if (
    holes.some(
      (p) =>
        p.some(([x, z]) => x > C.x0 + 0.01 && x < C.x1 - 0.01 && z > zlo + 0.01 && z < zhi - 0.01) ||
        ([[C.x0, zlo], [C.x1, zlo], [C.x0, zhi], [C.x1, zhi]] as Pt[]).some(([x, z]) => pip(p, x, z)),
    )
  )
    warn.push(W('closet-hole-overlap'))
  if (C.dh < 1.6) warn.push(W('closet-door-low', { h: cm(C.dh) }))
  if (C.d - 0.1 < 0.35) warn.push(W('closet-shallow', { depth: cm(C.d - 0.1) }))
  return warn
}

// ---------- Whole plan

/**
 * Every item's warnings, as a full v41 rebuild (`rebuildAll`) produces them.
 *
 * v41 quirk kept: curved/spiral stairs read a module-level clash set left by
 * whichever `stairHoles(lim)` ran last. In `rebuildAll` that is the floor
 * build's final call — `stairHoles(HALF)` when any knee-wall bay is opened
 * (buildKnee), else `stairHoles(KZ)` — until the first storage room or closet
 * is drawn, after which it is `stairHoles(KZ)`.
 */
export function planWarnings(geo: Geometry, plan: PlanSlice): Record<string, Warning[]> {
  const out: Record<string, Warning[]> = {}
  const holesOk = skyHolesOk(geo, plan.items)
  const kneeOpen = (['N', 'S'] as const).some((s) => plan.options.knee[s].length > 0)
  const clashAt = (lim: number) => stairHoles(geo, plan, lim).clash
  let lastLim = kneeOpen ? geo.HALF : geo.KZ
  for (const it of plan.items) {
    let warn: Warning[]
    if (it.type === 'skylight') warn = skyInfo(geo, it, holesOk).warn
    else if (it.type === 'wall') warn = wallInfo(geo, it).warn
    else if (it.type === 'stairs') warn = stairInfo(geo, it, plan.options.board).warn
    else if (isUpStair(it)) warn = curvedInfo(geo, plan, it, clashAt(lastLim)).warn
    else if (it.type === 'storage') {
      warn = storageWarnings(geo, plan, it)
      lastLim = geo.KZ
    } else if (it.type === 'closet') {
      warn = closetWarnings(geo, plan, it)
      lastLim = geo.KZ
    } else warn = furnWarnings(geo, plan, it, furnitureChecks(it).checks).warn
    out[it.id] = warn
  }
  // door swings: not in v41, after each item's own warnings
  for (const [id, ws] of Object.entries(doorSwingWarnings(geo, plan))) if (out[id]) out[id] = [...out[id], ...ws]
  return out
}

