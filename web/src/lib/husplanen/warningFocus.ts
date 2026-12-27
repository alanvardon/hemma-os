// Where a warning applies, as data the 3D view can show (Owner 2026-11-29:
// "highlight the exact issue when we click the warning text"). One case per
// WarningCode, plus the rules-check rows that point at something: the camera
// to fly to, measuring lines with their numbers, translucent boxes, outlined
// regions and highlighted rafters — the same shape as a Measure step's
// highlights (measure.ts), so the scene draws both the same way.
//
// The numbers come from the same geometry the warnings use (warnings.ts,
// doors.ts, items.ts, stairs.ts): the headroom line of 'up-low-head' is
// exactly the reported headroom, the walk-past line of 'up-walkway-narrow' is
// the reported free width, and so on. Pure: no React, three.js or browser APIs.

import { ceilAt, clamp, cm, roofZAt, slopePoint, type Geometry } from './attic'
import { FF, hallRect, oldWalkTreads, swRect } from './below'
import { belowDoorSwing, doorSwingConflicts, sectorHits, swingObstacles, type DoorSwing } from './doors'
import { closetGeom, furnitureChecks, SKY_SIZES, skyRect, storageGeom } from './items'
import { measureSteps, type Camera, type HlBox, type Pt3 } from './measure'
import type { ClosetItem, Item, PlanV2, SkylightItem, StairsItem, StorageItem, WallItem } from './plan'
import type { RuleId, RuleResult } from './rules'
import { clipBox, clipConvex, isUpStair, overlapWidth, pip, planOf, stairCorners, toWorld, type Pt, type StairPlan, type UpStair } from './stairs'
import { doorsInFront, MIN_OVERLAP, stairInfo, wallInfo, type Warning, type WarningCode } from './warnings'

/** What a focus line measures; the scene words its label (labels.ts LABEL.focus). */
export type FocusTag =
  | 'head' // headroom to the finished ceiling
  | 'below' // headroom above the existing stairs
  | 'landing' // headroom under the spiral's top landing
  | 'free' // walk-past width in the hallway
  | 'over' // how far the first step reaches over the stairwell
  | 'rise'
  | 'going'
  | 'door' // door height
  | 'front' // storage room front height
  | 'depth'
  | 'ceiling' // floor to the ceiling at a corner
  | 'sill'
  | 'width'
  | 'height'
  | 'clear' // gap between rafters
  | 'ridge' // window top to the ridge

export interface FocusDim {
  a: Pt3
  b: Pt3
  /** The number printed on the line: whole cm, or one decimal where the warning prints one. */
  cm: number
  tag: FocusTag
}

/** An outlined (and lightly filled) planar region, in world coordinates. */
export interface FocusPoly {
  pts: Pt3[]
}

export type FocusKey = WarningCode | RuleId

export interface Focus {
  /** The warning code or rule id this shows. */
  code: FocusKey
  cam: Camera
  /** The spot is on the floor below: it must be shown. */
  below: boolean
  dims: FocusDim[]
  boxes: HlBox[]
  /** Rafters to highlight: [rafter x, slope]. */
  hl: [number, 'S' | 'N'][]
  polys: FocusPoly[]
}

type Slice = Pick<PlanV2, 'items' | 'options'>
type Parts = Partial<Pick<Focus, 'dims' | 'boxes' | 'hl' | 'polys'>>

/** Tread underside thickness (warnings.ts, walk mode). */
const TREAD_T = 0.045

const at = (p: Pt, y: number): Pt3 => [p[0], y, p[1]]
const flat = (pts: readonly Pt[], y: number): FocusPoly => ({ pts: pts.map((q) => at(q, y)) })
const mean = (pts: readonly Pt[]): Pt => [pts.reduce((s, q) => s + q[0], 0) / pts.length, pts.reduce((s, q) => s + q[1], 0) / pts.length]
const dim = (a: Pt3, b: Pt3, v: number, tag: FocusTag): FocusDim => ({ a, b, cm: v, tag })
const fixed1 = (v: number): number => +(v * 100).toFixed(1)
const bbox = (pts: readonly Pt[]) => ({
  x0: Math.min(...pts.map((q) => q[0])),
  x1: Math.max(...pts.map((q) => q[0])),
  z0: Math.min(...pts.map((q) => q[1])),
  z1: Math.max(...pts.map((q) => q[1])),
})

// ---------- Cameras

/** Every point the parts draw, for framing. */
function partPoints(p: Parts): Pt3[] {
  const out: Pt3[] = []
  p.dims?.forEach((d) => out.push(d.a, d.b))
  p.boxes?.forEach(([x0, x1, y0, y1, z0, z1]) => out.push([x0, y0, z0], [x1, y1, z1]))
  p.polys?.forEach((q) => out.push(...q.pts))
  return out
}

function frameOf(p: Parts): { t: Pt3; ext: number } {
  const pts = partPoints(p)
  if (!pts.length) return { t: [0, 0, 0], ext: 1 }
  const lo = [0, 1, 2].map((k) => Math.min(...pts.map((q) => q[k])))
  const hi = [0, 1, 2].map((k) => Math.max(...pts.map((q) => q[k])))
  return { t: [(lo[0] + hi[0]) / 2, (lo[1] + hi[1]) / 2, (lo[2] + hi[2]) / 2], ext: Math.max(hi[0] - lo[0], hi[1] - lo[1], hi[2] - lo[2]) }
}

/**
 * An attic view of `t`: from the other side of the attic's centre line
 * (looking toward the slope or knee wall the spot is near), a little west and
 * above, far enough back to frame `ext`. Outside the shell is fine: the
 * cut-away hides the slope or gable between the camera and the room.
 */
function atticCam(t: Pt3, ext: number, elev = 0.7): Camera {
  const sz = t[2] > 0.2 ? -1 : 1
  const d = clamp(2.2 + ext * 0.9, 2.6, 6)
  const v: Pt3 = [-0.45, elev, sz]
  const n = Math.hypot(...v)
  return { p: [t[0] + (v[0] / n) * d, t[1] + (v[1] / n) * d, t[2] + (v[2] / n) * d], t }
}

/**
 * A view from the floor below at eye height, standing in the hallway a couple
 * of metres along from the spot (west of it, or east when the hallway's west
 * end is too close).
 */
function belowCam(geo: Geometry, plan: Slice, t: Pt3, ext: number): Camera {
  const B = plan.options.below
  const h = hallRect(geo, B)
  const r = swRect(geo, B)
  const y0 = -FF(B)
  const zh = B.side === 'S' ? (h.za + r.z0) / 2 : (r.z1 + h.zb) / 2
  const d = clamp(1.6 + ext * 0.8, 2.0, 3.4)
  let x = t[0] - d
  if (x < h.xw + 0.3) x = Math.min(geo.L - 0.3, t[0] + d)
  if (Math.abs(x - t[0]) < 0.6) x = clamp(t[0] - 1.2, h.xw + 0.2, geo.L - 0.2)
  return { p: [x, y0 + 1.65, zh], t }
}

/**
 * A section through the old stairwell: from outside the long wall the
 * stairwell is against (the cut-away hides that wall), level with the spot.
 * The hallway's slatted screen stands between the hallway and the stairwell,
 * so a view from the hallway would look through the slats.
 */
function wellCam(plan: Slice, t: Pt3, ext: number): Camera {
  const B = plan.options.below
  const sg = B.side === 'S' ? 1 : -1
  const d = clamp(2.0 + ext * 0.6, 2.4, 3.6)
  return { p: [t[0] - 0.7, t[1] + 0.35, sg * (B.hw + d)], t }
}

/**
 * Headroom lines (a tread, often below the attic floor, up to the ceiling):
 * a section, level with the line, so the floor between is seen edge-on.
 * Near a gable: from outside that gable (the cut-away hides it and the floor
 * below's end wall). At or behind a knee wall: from outside that side of the
 * house. Otherwise from inside the attic, across from the line.
 */
function headCam(geo: Geometry, t: Pt3): Camera {
  const { L, KZ, HALF } = geo
  const sz = t[2] >= 0 ? 1 : -1
  if (Math.min(t[0], L - t[0]) < 2.0) {
    const east = t[0] > L / 2
    return { p: [east ? L + 2.4 : -2.4, t[1] + 0.25, t[2] - sz * 0.9], t }
  }
  if (Math.abs(t[2]) > KZ - 0.05) return { p: [t[0] - 0.8, t[1] + 0.25, sz * (HALF + 1.9)], t }
  return { p: [t[0] - 0.9, Math.max(1.5, t[1] + 0.6), clamp(t[2] - sz * 2.6, -KZ + 0.2, KZ - 0.2)], t }
}

function focus(code: FocusKey, geo: Geometry, plan: Slice, below: boolean, parts: Parts, cam?: Camera): Focus {
  const f = frameOf(parts)
  return {
    code,
    cam: cam ?? (below ? belowCam(geo, plan, f.t, f.ext) : atticCam(f.t, f.ext)),
    below,
    dims: parts.dims ?? [],
    boxes: parts.boxes ?? [],
    hl: parts.hl ?? [],
    polys: parts.polys ?? [],
  }
}

/** Thin boxes on the knee walls / gables a footprint crosses (`lim`: how far in counts as crossing). */
function crossedBounds(geo: Geometry, pts: readonly Pt[], lim: number): HlBox[] {
  const { L, KZ, KNEE_H } = geo
  const b = bbox(pts)
  const out: HlBox[] = []
  if (pts.some(([, z]) => z > KZ - lim)) out.push([b.x0, b.x1, 0, KNEE_H, KZ - 0.03, KZ + 0.03])
  if (pts.some(([, z]) => z < -KZ + lim)) out.push([b.x0, b.x1, 0, KNEE_H, -KZ - 0.03, -KZ + 0.03])
  if (pts.some(([x]) => x < lim)) out.push([-0.03, 0.03, 0, 1.4, b.z0, b.z1])
  if (pts.some(([x]) => x > L - lim)) out.push([L - 0.03, L + 0.03, 0, 1.4, b.z0, b.z1])
  return out
}

/**
 * The camera a Measure door step (D1…) uses for door `i` on the floor below.
 * Not pulled back: the hallway is narrow, and further back the camera ends up
 * behind the stairwell's slatted screen.
 */
const doorCam = (geo: Geometry, plan: Slice, i: number): Camera | undefined => measureSteps(geo, plan).find((s) => s.code === 'D' + (i + 1))?.cam

/** A door on the floor below as a box in its wall (the box of its D step under Measure). */
function belowDoorBox(geo: Geometry, plan: Slice, i: number): HlBox | null {
  const B = plan.options.below
  const d = B.doors[i]
  if (!d) return null
  const h = hallRect(geo, B)
  const y0 = -FF(B)
  if (d.wall === 'W') {
    const z = h.za + d.at
    return [h.xw - 0.03, h.xw + 0.05, y0, y0 + 2.04, z - d.w / 2, z + d.w / 2]
  }
  const x = geo.L - d.at
  const wz = d.wall === 'N' ? h.za : h.zb
  return [x - d.w / 2, x + d.w / 2, y0, y0 + 2.04, wz - 0.04, wz + 0.04]
}

// ---------- Straight stairs (a flight down from the attic)

/**
 * The tightest point of `stairInfo`'s headroom: the tread corner whose
 * finished ceiling is lowest, counting each tread's drop (k · rise) below the
 * attic floor. The line runs from that tread's top (y = −k · rise) up to the
 * ceiling there; its length is `stairInfo().minHead` exactly.
 */
export function straightHead(geo: Geometry, plan: Slice, it: StairsItem) {
  const { n, rise, going } = stairInfo(geo, it, plan.options.board)
  let best = { v: Infinity, k: 0, p: [0, 0] as Pt, tread: [] as Pt[] }
  for (let k = 0; k < n; k++) {
    const x0 = it.run / 2 - (k + 1) * going
    const x1 = it.run / 2 - k * going
    const wp = ([[x0, -it.w / 2], [x1, -it.w / 2], [x0, it.w / 2], [x1, it.w / 2]] as Pt[]).map(([a, b]) => toWorld(it, a, b))
    const lo = Math.min(...wp.map(([x, z]) => ceilAt(geo, plan.options.board, x, z)))
    const v = lo + k * rise
    if (v < best.v) {
      const p = wp.find(([x, z]) => ceilAt(geo, plan.options.board, x, z) === lo) as Pt
      best = { v, k, p, tread: [wp[0], wp[1], wp[3], wp[2]] }
    }
  }
  return { ...best, rise, ceil: best.v - best.k * rise }
}

function straightLowHead(code: FocusKey, geo: Geometry, plan: Slice, it: StairsItem): Focus {
  const s = straightHead(geo, plan, it)
  const y = -s.k * s.rise
  const parts: Parts = { dims: [dim(at(s.p, y), at(s.p, s.ceil), cm(s.v), 'head')], polys: [flat(s.tread, y)] }
  return focus(code, geo, plan, false, parts, headCam(geo, frameOf(parts).t))
}

function straightStep(code: FocusKey, geo: Geometry, plan: Slice, it: StairsItem): Focus {
  const { n, rise, going } = stairInfo(geo, it, plan.options.board)
  const k = Math.min(1, n - 2) // the second tread from the top: just below the opening, in view from the attic
  const x0 = it.run / 2 - (k + 1) * going
  const x1 = it.run / 2 - k * going
  const y = -k * rise
  const tread = ([[x0, -it.w / 2], [x1, -it.w / 2], [x1, it.w / 2], [x0, it.w / 2]] as Pt[]).map(([a, b]) => toWorld(it, a, b))
  const nose = toWorld(it, x0, 0)
  const parts: Parts = {
    dims: [dim(at(nose, y - rise), at(nose, y), fixed1(rise), 'rise'), dim(at(nose, y + 0.02), at(toWorld(it, x1, 0), y + 0.02), cm(going), 'going')],
    polys: [flat(tread, y)],
  }
  const f = frameOf(parts)
  return focus(code, geo, plan, false, parts, atticCam(f.t, f.ext, 1.2))
}

function straightOutside(code: FocusKey, geo: Geometry, plan: Slice, it: StairsItem): Focus {
  const c = stairCorners(it)
  return focus(code, geo, plan, false, { polys: [flat(c, 0.01)], boxes: crossedBounds(geo, c, 0.02) })
}

// ---------- Curved and spiral stairs up from the floor below

const worldPoly = (it: UpStair, pts: readonly Pt[]): Pt[] => pts.map(([a, b]) => toWorld(it, a, b))

/**
 * The tightest step of `curvedInfo`'s `head`: per tread, from its centroid to
 * the finished ceiling there. The line runs from that tread's top up to the
 * ceiling; its length is `curvedInfo().head` exactly.
 */
export function upHead(geo: Geometry, plan: Slice, it: UpStair, P: StairPlan = planOf(plan.options.below, it)) {
  let best = { v: Infinity, i: -1, c: [0, 0] as Pt, ceil: 0, wp: [] as Pt[] }
  P.treads.forEach((tr, i) => {
    const wp = worldPoly(it, tr.poly)
    const cx = wp.reduce((s, q) => s + q[0], 0) / wp.length
    const cz = wp.reduce((s, q) => s + q[1], 0) / wp.length
    const ceil = ceilAt(geo, plan.options.board, cx, cz)
    const v = ceil + P.F - tr.t
    if (v < best.v) best = { v, i, c: [cx, cz], ceil, wp }
  })
  return best
}

function upLowHead(code: FocusKey, geo: Geometry, plan: Slice, it: UpStair): Focus | null {
  const P = planOf(plan.options.below, it)
  const s = upHead(geo, plan, it, P)
  if (s.i < 0) return null
  const y = -P.F + P.treads[s.i].t
  const parts: Parts = { dims: [dim(at(s.c, y), at(s.c, s.ceil), cm(s.v), 'head')], polys: [flat(s.wp, y)] }
  return focus(code, geo, plan, false, parts, headCam(geo, frameOf(parts).t))
}

/**
 * The tightest overlap of `curvedInfo`'s `downHead`: the new tread over an old
 * one (walk mode's full-width old treads) with the least gap from the new
 * underside to the old top. `region` is where the two overlap; the line stands
 * at its centre, its length `curvedInfo().downHead` exactly. Null when no
 * tread overlaps the old stairs.
 */
export function upDownHead(geo: Geometry, plan: Slice, it: UpStair, P: StairPlan = planOf(plan.options.below, it)) {
  const oldT = oldWalkTreads(geo, plan.options.below)
  let best: { v: number; i: number; wp: Pt[]; old: { poly: Pt[]; t: number } } | null = null
  P.treads.forEach((tr, i) => {
    if (tr.landing) return
    const wp = worldPoly(it, tr.poly)
    for (const o of oldT) {
      if (overlapWidth(o.poly, wp) < MIN_OVERLAP) continue
      const v = tr.t - TREAD_T - o.t
      if (!best || v < best.v) best = { v, i, wp, old: o }
    }
  })
  if (!best) return null
  const b = best as { v: number; i: number; wp: Pt[]; old: { poly: Pt[]; t: number } }
  const region = clipConvex(b.old.poly, b.wp) ?? b.wp
  return { ...b, region: region.length >= 3 ? region : b.wp }
}

function upDownHeadFocus(code: FocusKey, geo: Geometry, plan: Slice, it: UpStair): Focus | null {
  const P = planOf(plan.options.below, it)
  const s = upDownHead(geo, plan, it, P)
  if (!s) return null
  const y0 = -P.F
  const yOld = y0 + s.old.t
  const yNew = y0 + P.treads[s.i].t - TREAD_T
  const c = mean(s.region)
  const parts: Parts = {
    dims: [dim(at(c, yOld), at(c, yNew), cm(s.v), 'below')],
    polys: [flat(s.region, yOld + 0.004), flat(s.wp, yNew - 0.004), flat(s.old.poly, yOld + 0.002)],
  }
  const f = frameOf(parts)
  return focus(code, geo, plan, true, parts, wellCam(plan, f.t, f.ext))
}

/** The step of `curvedInfo`'s `landingHead` (spiral): under the top landing, least clearance; null when none is under it. */
function spiralLandingHead(code: FocusKey, geo: Geometry, plan: Slice, it: UpStair): Focus | null {
  const B = plan.options.below
  const P = planOf(B, it)
  if (!P.spiral || !P.landing) return null
  const landing = P.landing
  let lowest = Infinity
  let k = -1
  let c: Pt = [0, 0]
  P.treads.forEach((tr, i) => {
    if (tr.landing) return
    const lc = tr.poly.reduce((a, q) => [a[0] + q[0] / tr.poly.length, a[1] + q[1] / tr.poly.length], [0, 0])
    if (pip(landing, lc[0], lc[1])) {
      const clr = P.F - B.slab - tr.t
      if (clr < lowest) {
        lowest = clr
        k = i
        c = [lc[0], lc[1]]
      }
    }
  })
  if (k < 0) return null
  const y0 = -P.F
  const cw = toWorld(it, c[0], c[1])
  const yStep = y0 + P.treads[k].t
  const yUnder = y0 + P.F - B.slab
  return focus(code, geo, plan, true, {
    dims: [dim(at(cw, yStep), at(cw, yUnder), cm(lowest), 'landing')],
    polys: [flat(worldPoly(it, P.treads[k].poly), yStep), flat(worldPoly(it, landing), yUnder - 0.004)],
  })
}

/**
 * The narrowest walk-past strip of `curvedInfo`'s `minFree` (the same 5 cm
 * scan), with each free run across it. When the free width is one run, that
 * run's line is exactly the reported `free`.
 */
export function walkway(geo: Geometry, plan: Slice, it: UpStair, P: StairPlan = planOf(plan.options.below, it)) {
  const { L } = geo
  const B = plan.options.below
  const r = swRect(geo, B)
  const h = hallRect(geo, B)
  const low = P.treads.filter((tr) => tr.t - TREAD_T < 2.0).map((tr) => worldPoly(it, tr.poly))
  const blocked = (x: number, z: number) => (x > r.x0 && x < r.x1 && z > r.z0 && z < r.z1) || low.some((q) => pip(q, x, z))
  let minFree = Infinity
  let bx = NaN
  for (let x = h.xw + 0.025; x < L; x += 0.05) {
    let free = 0
    for (let z = h.za + 0.025; z < h.zb; z += 0.05) {
      if (blocked(x, z)) continue
      free += 0.05
    }
    if (free < minFree) {
      minFree = free
      bx = x
    }
  }
  if (!Number.isFinite(minFree)) return null
  const runs: { z0: number; z1: number; len: number }[] = []
  let cur: { z0: number; z1: number; len: number } | null = null
  for (let z = h.za + 0.025; z < h.zb; z += 0.05) {
    if (blocked(bx, z)) {
      cur = null
      continue
    }
    if (!cur) {
      cur = { z0: z - 0.025, z1: z + 0.025, len: 0 }
      runs.push(cur)
    }
    cur.z1 = z + 0.025
    cur.len += 0.05
  }
  return { x: bx, free: minFree, runs, low, h }
}

function walkwayFocus(code: FocusKey, geo: Geometry, plan: Slice, it: UpStair): Focus | null {
  const P = planOf(plan.options.below, it)
  const w = walkway(geo, plan, it, P)
  if (!w) return null
  const y0 = -P.F
  const y = y0 + 0.03
  return focus(code, geo, plan, true, {
    dims: w.runs.map((r) => dim([w.x, y, r.z0], [w.x, y, r.z1], cm(r.len), 'free')),
    boxes: [[w.x - 0.025, w.x + 0.025, y0, y0 + 0.02, w.h.za, w.h.zb]],
    polys: P.treads.filter((tr) => tr.t - TREAD_T < 2.0).map((tr) => flat(worldPoly(it, tr.poly), y0 + tr.t - TREAD_T)),
  })
}

function upOutsideHall(code: FocusKey, geo: Geometry, plan: Slice, it: UpStair): Focus | null {
  const { L } = geo
  const B = plan.options.below
  const P = planOf(B, it)
  const h = hallRect(geo, B)
  const y0 = -P.F
  const out = (x: number, z: number) => x < h.xw - 0.01 || x > L + 0.01 || z < h.za - 0.01 || z > h.zb + 0.01
  const treads = P.treads.filter((tr) => !tr.landing).map((tr) => ({ tr, wp: worldPoly(it, tr.poly) })).filter(({ wp }) => wp.some(([x, z]) => out(x, z)))
  if (!treads.length) return null
  const pts = treads.flatMap(({ wp }) => wp.filter(([x, z]) => out(x, z)))
  const b = bbox(pts)
  const top = y0 + B.ceil
  const boxes: HlBox[] = []
  if (pts.some(([x]) => x < h.xw - 0.01)) boxes.push([h.xw - 0.03, h.xw + 0.03, y0, top, h.za, h.zb])
  if (pts.some(([x]) => x > L + 0.01)) boxes.push([L - 0.03, L + 0.03, y0, top, h.za, h.zb])
  if (pts.some(([, z]) => z < h.za - 0.01)) boxes.push([b.x0, b.x1, y0, top, h.za - 0.03, h.za + 0.03])
  if (pts.some(([, z]) => z > h.zb + 0.01)) boxes.push([b.x0, b.x1, y0, top, h.zb - 0.03, h.zb + 0.03])
  return focus(code, geo, plan, true, { boxes, polys: treads.map(({ tr, wp }) => flat(wp, y0 + tr.t)) })
}

/** The first step's overhang past the stairwell opening's west end (the numbers of 'up-over-well'). */
function upOverWell(code: FocusKey, geo: Geometry, plan: Slice, it: UpStair): Focus | null {
  const B = plan.options.below
  const P = planOf(B, it)
  if (!P.treads.length) return null
  const r = swRect(geo, B)
  const y0 = -P.F
  const t0 = P.treads[0]
  const w0 = worldPoly(it, t0.poly)
  const b = bbox(w0)
  const need = Math.ceil((b.x1 - r.x0) * 100 + 2)
  const y = y0 + t0.t
  const zc = clamp((b.z0 + b.z1) / 2, r.z0, r.z1)
  return focus(code, geo, plan, true, {
    dims: [dim([r.x0, y + 0.02, zc], [b.x1, y + 0.02, zc], need - 2, 'over')],
    boxes: [[r.x0 + B.fill, Math.min(b.x1, r.x1), y - TREAD_T, y, Math.max(b.z0, r.z0), Math.min(b.z1, r.z1)]],
    polys: [flat(w0, y)],
  })
}

function upKneeWall(code: FocusKey, geo: Geometry, plan: Slice, it: UpStair): Focus | null {
  const { KZ, EDGES, KNEE_H } = geo
  const P = planOf(plan.options.below, it)
  const op = worldPoly(it, P.opening)
  const bayOpen = (x: number, z: number) => {
    const i = EDGES.findIndex((e, k) => k < EDGES.length - 1 && x >= e - 0.01 && x <= EDGES[k + 1] + 0.01)
    return i >= 0 && plan.options.knee[z < 0 ? 'N' : 'S'].includes(i)
  }
  const boxes: HlBox[] = []
  for (const sg of [1, -1]) {
    const behind = op.filter(([x, z]) => z * sg > KZ + 0.01 && !bayOpen(x, z))
    if (!behind.length) continue
    const b = bbox(op.filter(([, z]) => z * sg > 0))
    boxes.push([b.x0, b.x1, 0, KNEE_H, sg * KZ - 0.03, sg * KZ + 0.03])
  }
  return focus(code, geo, plan, false, { boxes, polys: [flat(op, 0.01)] })
}

/** A stair's opening in the attic floor as `stairHoles` clips it to the half-width `lim`. */
function openingOf(geo: Geometry, plan: Slice, it: Item, lim: number): Pt[] | null {
  if (it.type === 'stairs') return stairCorners(it)
  if (!isUpStair(it)) return null
  return clipBox(worldPoly(it, planOf(plan.options.below, it).opening), 0.02, geo.L - 0.02, -lim + 0.02, lim - 0.02)
}

/** 'up-hole-clash': the overlap of this opening's bounding box with an earlier stair opening's (the `stairHoles` test). */
function upHoleClash(code: FocusKey, geo: Geometry, plan: Slice, it: UpStair): Focus | null {
  for (const lim of [geo.KZ, geo.HALF]) {
    const mine = openingOf(geo, plan, it, lim)
    if (!mine) continue
    const a = bbox(mine)
    for (const o of plan.items) {
      if (o.id === it.id) break // only stairs earlier in the plan clash with this one
      const theirs = openingOf(geo, plan, o, lim)
      if (!theirs) continue
      const b = bbox(theirs)
      if (!(a.x0 < b.x1 && a.x1 > b.x0 && a.z0 < b.z1 && a.z1 > b.z0)) continue
      return focus(code, geo, plan, false, {
        boxes: [[Math.max(a.x0, b.x0), Math.min(a.x1, b.x1), 0, 0.06, Math.max(a.z0, b.z0), Math.min(a.z1, b.z1)]],
        polys: [flat(mine, 0.012), flat(theirs, 0.008)],
      })
    }
  }
  return null
}

/**
 * One step with its rise and going: the second tread (on the floor below,
 * in view from the hallway). Curved stairs measure a straight tread's depth
 * when there is one; spiral stairs along the walking line, as `P.g`.
 */
function upStep(code: FocusKey, geo: Geometry, plan: Slice, it: UpStair): Focus | null {
  const P = planOf(plan.options.below, it)
  const steps = P.treads.filter((t) => !t.landing)
  if (!steps.length) return null
  const y0 = -P.F
  const i = it.type === 'curved' ? Math.max(0, steps.findIndex((t, k) => k >= 1 && t.straight)) : Math.min(1, steps.length - 1)
  const tr = steps[i]
  const y = y0 + tr.t
  const dims: FocusDim[] = []
  let nose: Pt
  if (it.type === 'spiral') {
    const R = it.d / 2
    const rw = (R + 0.06) / 2
    const step = (it.deg * Math.PI) / 180 / (P.n - 1)
    const m = it.dir === 'ccw' ? -1 : 1
    const wl = (a: number): Pt => toWorld(it, rw * Math.cos(a), m * rw * Math.sin(a))
    nose = wl(i * step)
    dims.push(dim(at(nose, y + 0.02), at(wl((i + 1) * step), y + 0.02), cm(P.g), 'going'))
  } else if (tr.straight) {
    const q = worldPoly(it, tr.poly)
    const mid = (a: Pt, b: Pt): Pt => [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2]
    const [from, to] = tr.dir === 'z' ? [mid(q[0], q[1]), mid(q[3], q[2])] : [mid(q[0], q[3]), mid(q[1], q[2])]
    nose = from
    dims.push(dim(at(from, y + 0.02), at(to, y + 0.02), cm(P.g), 'going'))
  } else nose = mean(worldPoly(it, tr.poly))
  dims.unshift(dim(at(nose, y - P.r), at(nose, y), fixed1(P.r), 'rise'))
  return focus(code, geo, plan, true, { dims, polys: [flat(worldPoly(it, tr.poly), y)] })
}

/** 'up-door-blocked': each door listed, the 80 cm in front of it, its swing and the steps standing there. */
function upDoorBlocked(code: FocusKey, geo: Geometry, plan: Slice, it: UpStair): Focus | null {
  const { L } = geo
  const B = plan.options.below
  const P = planOf(B, it)
  const idx = doorsInFront(geo, B, it, P)
  if (!idx.length) return null
  const h = hallRect(geo, B)
  const y0 = -P.F
  const boxes: HlBox[] = []
  const polys: FocusPoly[] = []
  const seen = new Set<number>()
  for (const i of idx) {
    const d = B.doors[i]
    const half = d.w / 2 + 0.05
    const zone =
      d.wall === 'W'
        ? [h.xw, h.xw + 0.8, h.za + d.at - half, h.za + d.at + half]
        : d.wall === 'N'
          ? [L - d.at - half, L - d.at + half, h.za, h.za + 0.8]
          : [L - d.at - half, L - d.at + half, h.zb - 0.8, h.zb]
    boxes.push([zone[0], zone[1], y0, y0 + 0.015, zone[2], zone[3]])
    const db = belowDoorBox(geo, plan, i)
    if (db) boxes.push(db)
    polys.push(flat(belowDoorSwing(geo, plan, d, i).sector, y0 + 0.008))
    P.treads.forEach((tr, k) => {
      if (seen.has(k) || tr.t - TREAD_T >= 2.0) return
      const wp = worldPoly(it, tr.poly)
      if ([...wp, mean(wp)].some(([x, z]) => x > zone[0] && x < zone[1] && z > zone[2] && z < zone[3])) {
        seen.add(k)
        polys.push(flat(wp, y0 + tr.t - TREAD_T))
      }
    })
  }
  return focus(code, geo, plan, true, { boxes, polys }, doorCam(geo, plan, idx[0]))
}

// ---------- Door swings

/** 'door-swing-blocked': the swings that hit this item (as the warning counts them), the doors, and the part of the item in the way. */
function doorSwingBlocked(code: FocusKey, geo: Geometry, plan: Slice, it: Item): Focus | null {
  const B = plan.options.below
  const inFront = isUpStair(it) ? new Set(doorsInFront(geo, B, it)) : new Set<number>()
  const doors: DoorSwing[] = doorSwingConflicts(geo, plan)
    .filter((c) => c.hits.some((h) => h.kind === 'item' && h.id === it.id))
    .map((c) => c.door)
    .filter((d) => !(d.ref.kind === 'below' && inFront.has(d.ref.index)))
  if (!doors.length) return null
  const boxes: HlBox[] = []
  const polys: FocusPoly[] = []
  for (const d of doors) {
    polys.push(flat(d.sector, d.y + 0.008))
    if (d.ref.kind === 'below') {
      const db = belowDoorBox(geo, plan, d.ref.index)
      if (db) boxes.push(db)
    } else {
      const ref = d.ref
      const w = plan.items.find((i): i is WallItem => i.id === ref.id && i.type === 'wall')
      if (w) {
        const { zc, dh } = wallInfo(geo, w)
        boxes.push([w.x - 0.07, w.x + 0.07, 0, dh, zc - 0.4, zc + 0.4])
      }
    }
    for (const o of swingObstacles(geo, plan, d)) {
      if (o.ob.kind !== 'item' || o.ob.id !== it.id) continue
      o.polys.filter((p) => sectorHits(d.sector, p)).forEach((p) => polys.push(flat(p, d.y + 0.016)))
    }
  }
  const first = doors[0]
  const below = first.floor === 'below'
  return focus(code, geo, plan, below, { boxes, polys }, below && first.ref.kind === 'below' ? doorCam(geo, plan, first.ref.index) : undefined)
}

// ---------- Partition wall

function wallDoorLow(code: FocusKey, geo: Geometry, plan: Slice, it: WallItem): Focus | null {
  if (!it.door) return null
  const { zc, dh } = wallInfo(geo, it)
  const parts: Parts = { dims: [dim([it.x + 0.09, 0, zc], [it.x + 0.09, dh, zc], cm(dh), 'door')], boxes: [[it.x - 0.07, it.x + 0.07, 0, dh, zc - 0.4, zc + 0.4]] }
  const t: Pt3 = [it.x, dh / 2, zc]
  return focus(code, geo, plan, false, parts, { p: [it.x + 2.6, 1.7, zc * 0.4 + 0.5], t })
}

function wallOnRafter(code: FocusKey, geo: Geometry, plan: Slice, it: WallItem): Focus | null {
  const rs = geo.RAFT_X.filter((x) => Math.abs(x - it.x) < 0.07)
  if (!rs.length) return null
  const parts: Parts = { hl: rs.flatMap((x) => [[x, 'S'], [x, 'N']] as [number, 'S' | 'N'][]), boxes: [[it.x - 0.06, it.x + 0.06, 0, 0.05, -geo.KZ, geo.KZ]] }
  return focus(code, geo, plan, false, parts, { p: [it.x + 2.8, 1.9, 1.2], t: [it.x, 1.2, 0] })
}

// ---------- Roof windows

const sgOf = (side: 'S' | 'N') => (side === 'S' ? 1 : -1)

/** A window's outline on its slope, just in from the finished surface. */
function skyOutline(geo: Geometry, plan: Slice, it: SkylightItem, r = skyRect(geo, it)): FocusPoly {
  const inset = plan.options.board.includes(it.bay) ? geo.BOARD_D + 0.01 : 0.01
  const P = (u: number, v: number) => slopePoint(geo, it.slope, u, v, inset)
  return { pts: [P(r.x0, r.s0), P(r.x1, r.s0), P(r.x1, r.s1), P(r.x0, r.s1)] }
}

/** Looking up at a window from across the attic. */
function slopeCam(geo: Geometry, it: SkylightItem, t: Pt3): Camera {
  return { p: [t[0] - 0.6, 1.5, -sgOf(it.slope) * Math.min(0.8, geo.KZ * 0.4)], t }
}

function skyFocus(code: FocusKey, geo: Geometry, plan: Slice, it: SkylightItem, parts: Parts): Focus {
  const r = skyRect(geo, it)
  const t = slopePoint(geo, it.slope, (r.x0 + r.x1) / 2, (r.s0 + r.s1) / 2, 0)
  return focus(code, geo, plan, false, { ...parts, polys: [skyOutline(geo, plan, it, r), ...(parts.polys ?? [])] }, slopeCam(geo, it, t))
}

function skyWider(code: FocusKey, geo: Geometry, plan: Slice, it: SkylightItem): Focus | null {
  const sz = SKY_SIZES[it.size]
  const bay = geo.BAYS[it.bay]
  if (!sz || !bay) return null
  const r = skyRect(geo, it)
  const a = geo.EDGES[it.bay]
  const b = geo.EDGES[it.bay + 1]
  const ia = it.bay === 0 ? 0 : geo.RAFT_W / 2
  const ib = it.bay === geo.EDGES.length - 2 ? 0 : geo.RAFT_W / 2
  const P = (u: number, v: number) => slopePoint(geo, it.slope, u, v, 0.02)
  const vMid = (r.s0 + r.s1) / 2
  const vLow = Math.max(0.05, r.s0 - 0.12)
  const hl = [a, b].filter((x) => geo.RAFT_X.includes(x)).map((x) => [x, it.slope] as [number, 'S' | 'N'])
  return skyFocus(code, geo, plan, it, {
    dims: [dim(P(r.x0, vMid), P(r.x1, vMid), cm(sz.w), 'width'), dim(P(a + ia, vLow), P(b - ib, vLow), fixed1(bay.clear), 'clear')],
    hl,
  })
}

function skyRidge(code: FocusKey, geo: Geometry, plan: Slice, it: SkylightItem): Focus | null {
  const sz = SKY_SIZES[it.size]
  if (!sz) return null
  const r = skyRect(geo, it)
  const u = (r.x0 + r.x1) / 2
  const gap = geo.SLEN - r.s1
  const parts: Parts =
    gap > 0.005
      ? { dims: [dim(slopePoint(geo, it.slope, u, r.s1, 0.02), slopePoint(geo, it.slope, u, geo.SLEN, 0.02), cm(gap), 'ridge')] }
      : { boxes: [[r.x0, r.x1, geo.H - 0.06, geo.H + 0.02, -0.05, 0.05]] }
  return skyFocus(code, geo, plan, it, parts)
}

/** 'sky-overlap': the window it comes too close to on the same slope (the `skyHolesOk` 5 cm test), if any. */
function skyOverlap(code: FocusKey, geo: Geometry, plan: Slice, it: SkylightItem): Focus | null {
  if (!SKY_SIZES[it.size]) return null
  const r = skyRect(geo, it)
  const other = plan.items.find((o): o is SkylightItem => {
    if (o.id === it.id || o.type !== 'skylight' || o.slope !== it.slope || !SKY_SIZES[o.size]) return false
    const a = skyRect(geo, o)
    return r.x0 < a.x1 + 0.05 && r.x1 > a.x0 - 0.05 && r.s0 < a.s1 + 0.05 && r.s1 > a.s0 - 0.05
  })
  if (!other) return skyFocus(code, geo, plan, it, {})
  return skyFocus(code, geo, plan, it, { polys: [skyOutline(geo, plan, other)] })
}

function skySill(code: FocusKey, geo: Geometry, plan: Slice, it: SkylightItem): Focus | null {
  if (!SKY_SIZES[it.size] || !Number.isFinite(it.bottom)) return null
  const r = skyRect(geo, it)
  const u = (r.x0 + r.x1) / 2
  const z = sgOf(it.slope) * (roofZAt(geo, it.bottom) - 0.03)
  return skyFocus(code, geo, plan, it, { dims: [dim([u, 0, z], [u, it.bottom, z], cm(it.bottom), 'sill')] })
}

function skySize(code: FocusKey, geo: Geometry, plan: Slice, it: SkylightItem): Focus | null {
  const sz = SKY_SIZES[it.size]
  if (!sz) return null
  const r = skyRect(geo, it)
  const P = (u: number, v: number) => slopePoint(geo, it.slope, u, v, 0.02)
  return skyFocus(code, geo, plan, it, {
    dims: [dim(P(r.x0, r.s0 - 0.06), P(r.x1, r.s0 - 0.06), cm(sz.w), 'width'), dim(P(r.x1 + 0.06, r.s0), P(r.x1 + 0.06, r.s1), cm(sz.h), 'height')],
  })
}

/** The east-gable window (rules rows): its box, and the sill line or its frame size. */
function gableFocus(code: FocusKey, geo: Geometry, plan: Slice, what: 'sill' | 'size'): Focus | null {
  const g = plan.options.gable
  if (!g.on || ![g.w, g.h, g.sill, g.off].every(Number.isFinite)) return null
  const { L } = geo
  const z0 = g.off - g.w / 2
  const box: HlBox = [L - 0.05, L + 0.02, g.sill, g.sill + g.h, z0, z0 + g.w]
  const dims =
    what === 'sill'
      ? [dim([L - 0.05, 0, g.off], [L - 0.05, g.sill, g.off], cm(g.sill), 'sill')]
      : [dim([L - 0.06, g.sill - 0.08, z0], [L - 0.06, g.sill - 0.08, z0 + g.w], cm(g.w), 'width'), dim([L - 0.06, g.sill, z0 - 0.08], [L - 0.06, g.sill + g.h, z0 - 0.08], cm(g.h), 'height')]
  return focus(code, geo, plan, false, { dims, boxes: [box] }, { p: [L - 4.2, 1.6, 0.6], t: [L, g.sill + g.h / 2, g.off] })
}

// ---------- Storage room and closet

/** The parts of the stair openings (`stairHoles`, as storage/closet warnings use it) inside the given rectangles. */
function holeOverlaps(geo: Geometry, plan: Slice, rects: number[][]): Pt[][] {
  const holes = openingsAt(geo, plan, geo.HALF)
  const out: Pt[][] = []
  for (const [a, b, c, d] of rects)
    for (const h of holes) {
      const p = clipBox(h, a, b, c, d)
      if (p) out.push(p)
    }
  return out
}

function openingsAt(geo: Geometry, plan: Slice, lim: number): Pt[][] {
  return plan.items.map((i) => openingOf(geo, plan, i, lim)).filter((p): p is Pt[] => !!p)
}

const rectPoly = ([a, b, c, d]: number[]): Pt[] => [[a, c], [b, c], [b, d], [a, d]]

function storageRects(geo: Geometry, plan: Slice, it: StorageItem): number[][] {
  const S = storageGeom(geo, plan, it)
  const rects = [[S.x0, S.x1, Math.min(S.zf, S.zb), Math.max(S.zf, S.zb)]]
  if (S.ext) rects.push([S.x1, S.ext.x2, Math.min(S.zf, S.ext.zn), Math.max(S.zf, S.ext.zn)])
  return rects
}

function holeOverlapFocus(code: FocusKey, geo: Geometry, plan: Slice, rects: number[][]): Focus | null {
  const parts = holeOverlaps(geo, plan, rects)
  if (!parts.length) return null
  return focus(code, geo, plan, false, { polys: [...rects.map((r) => flat(rectPoly(r), 0.008)), ...parts.map((p) => flat(p, 0.02))] })
}

function storageLowFront(code: FocusKey, geo: Geometry, plan: Slice, it: StorageItem): Focus {
  const S = storageGeom(geo, plan, it)
  const zl = S.zf - S.sg * 0.05
  return focus(code, geo, plan, false, {
    dims: [dim([S.dc, 0, zl], [S.dc, S.hF, zl], cm(S.hF), 'front')],
    boxes: [[S.x0, S.xe, 0, S.hF, S.zf - 0.03, S.zf + 0.03]],
  })
}

const closetRect = (geo: Geometry, plan: Slice, it: ClosetItem): number[] => {
  const C = closetGeom(geo, plan, it)
  return [C.x0, C.x1, Math.min(C.zd, C.zb), Math.max(C.zd, C.zb)]
}

function closetDoorLow(code: FocusKey, geo: Geometry, plan: Slice, it: ClosetItem): Focus {
  const C = closetGeom(geo, plan, it)
  const zl = C.zd - C.sg * 0.05
  return focus(code, geo, plan, false, {
    dims: [dim([C.dc, 0, zl], [C.dc, C.dh, zl], cm(C.dh), 'door')],
    boxes: [[C.dc - C.dw / 2, C.dc + C.dw / 2, 0, C.dh, C.zd - 0.03, C.zd + 0.03]],
  })
}

function closetShallow(code: FocusKey, geo: Geometry, plan: Slice, it: ClosetItem): Focus {
  const C = closetGeom(geo, plan, it)
  const z = (C.zb + C.zd) / 2
  const y = Math.min(1.0, C.hD * 0.5)
  return focus(code, geo, plan, false, {
    dims: [dim([C.xg + C.dir * 0.05, y, z], [C.xi - C.dir * 0.05, y, z], cm(C.d - 0.1), 'depth')],
    polys: [flat(rectPoly(closetRect(geo, plan, it)), 0.01)],
  })
}

// ---------- Furniture

type Furn = Extract<Item, { type: 'bed' | 'wardrobe' | 'desk' | 'sofa' | 'dresser' | 'nightstand' | 'rug' }>
const isFurniture = (it: Item): it is Furn => ['bed', 'wardrobe', 'desk', 'sofa', 'dresser', 'nightstand', 'rug'].includes(it.type)

/** The item's checked corners (`furnWarnings`) in world x/z, with their heights. */
function furnCorners(it: Furn): { p: Pt; h: number }[] {
  const a = (it.rot * Math.PI) / 180
  const c = Math.cos(a)
  const s = Math.sin(a)
  return furnitureChecks(it).checks.map(([lx, lz, h]) => ({ p: [it.x + lx * c + lz * s, it.z - lx * s + lz * c] as Pt, h }))
}

function furnFootprint(it: Furn): Pt[] {
  const { w, d } = furnitureChecks(it)
  return ([[-w / 2, -d / 2], [w / 2, -d / 2], [w / 2, d / 2], [-w / 2, d / 2]] as Pt[]).map(([a, b]) => toWorld(it, a, b))
}

/** 'furn-roof-clash': every corner that reaches above the ceiling, with the floor-to-ceiling line there. */
function furnRoofClash(code: FocusKey, geo: Geometry, plan: Slice, it: Furn): Focus | null {
  const clashing = furnCorners(it)
    .map((q) => ({ ...q, ceil: ceilAt(geo, plan.options.board, q.p[0], q.p[1]) }))
    .filter((q) => q.ceil < q.h - 0.005)
  if (!clashing.length) return null
  const fp = furnFootprint(it)
  const top = Math.max(...clashing.map((q) => q.h))
  const parts: Parts = {
    dims: clashing.map((q) => dim(at(q.p, 0), at(q.p, q.ceil), cm(q.ceil), 'ceiling')),
    boxes: clashing.map((q) => [q.p[0] - 0.06, q.p[0] + 0.06, q.ceil, q.h, q.p[1] - 0.06, q.p[1] + 0.06] as HlBox),
    polys: [flat(fp, top)],
  }
  // the slope in profile: looking along the attic from inside, a little to the room side, at the corners' height
  const t = frameOf(parts).t
  const sz = t[2] >= 0 ? 1 : -1
  const x = t[0] - 3.4 > 0.3 ? t[0] - 3.4 : Math.min(geo.L - 0.3, t[0] + 3.4)
  return focus(code, geo, plan, false, parts, { p: [x, Math.max(1.3, t[1] + 0.2), t[2] - sz * 0.9], t })
}

function furnOutside(code: FocusKey, geo: Geometry, plan: Slice, it: Furn): Focus | null {
  const pts = furnCorners(it).map((q) => q.p)
  const out = pts.filter(([x, z]) => Math.abs(z) > geo.KZ + 0.005 || x < -0.005 || x > geo.L + 0.005)
  if (!out.length) return null
  return focus(code, geo, plan, false, { polys: [flat(furnFootprint(it), 0.015)], boxes: crossedBounds(geo, out, 0.005) })
}

// ---------- Entry points

/**
 * Where `warning` (on item `itemId`) applies, or null when there is nothing
 * to point at (the item is gone, or the geometry no longer has the spot).
 */
export function warningFocus(geo: Geometry, plan: Slice, itemId: string, warning: Pick<Warning, 'code'>): Focus | null {
  const it = plan.items.find((i) => i.id === itemId)
  if (!it) return null
  const code = warning.code
  const up = isUpStair(it) ? it : null
  const st = it.type === 'stairs' ? it : null
  const sky = it.type === 'skylight' ? it : null
  const wall = it.type === 'wall' ? it : null
  const furn = isFurniture(it) ? it : null
  switch (code) {
    case 'furn-roof-clash': return furn && furnRoofClash(code, geo, plan, furn)
    case 'furn-outside': return furn && furnOutside(code, geo, plan, furn)
    case 'wall-door-low': return wall && wallDoorLow(code, geo, plan, wall)
    case 'wall-on-rafter': return wall && wallOnRafter(code, geo, plan, wall)
    case 'sky-wider-than-bay': return sky && skyWider(code, geo, plan, sky)
    case 'sky-reaches-ridge': return sky && skyRidge(code, geo, plan, sky)
    case 'sky-overlap': return sky && skyOverlap(code, geo, plan, sky)
    case 'stairs-outside': return st && straightOutside(code, geo, plan, st)
    case 'stairs-steep-rise':
    case 'stairs-too-steep':
    case 'stairs-shallow': return st && straightStep(code, geo, plan, st)
    case 'stairs-low-head': return st && straightLowHead(code, geo, plan, st)
    case 'up-walkway-narrow': return up && walkwayFocus(code, geo, plan, up)
    case 'up-outside-hall': return up && upOutsideHall(code, geo, plan, up)
    case 'up-over-well': return up && upOverWell(code, geo, plan, up)
    case 'up-low-head': return up && upLowHead(code, geo, plan, up)
    case 'up-down-head': return up && upDownHeadFocus(code, geo, plan, up)
    case 'up-knee-wall': return up && upKneeWall(code, geo, plan, up)
    case 'up-hole-clash': return up && upHoleClash(code, geo, plan, up)
    case 'spiral-landing-head': return up && spiralLandingHead(code, geo, plan, up)
    case 'spiral-shallow':
    case 'up-steep-rise': return up && upStep(code, geo, plan, up)
    case 'up-door-blocked': return up && upDoorBlocked(code, geo, plan, up)
    case 'door-swing-blocked': return doorSwingBlocked(code, geo, plan, it)
    case 'storage-hole-overlap': return it.type === 'storage' ? holeOverlapFocus(code, geo, plan, storageRects(geo, plan, it)) : null
    case 'storage-low-front': return it.type === 'storage' ? storageLowFront(code, geo, plan, it) : null
    case 'closet-hole-overlap': return it.type === 'closet' ? holeOverlapFocus(code, geo, plan, [closetRect(geo, plan, it)]) : null
    case 'closet-door-low': return it.type === 'closet' ? closetDoorLow(code, geo, plan, it) : null
    case 'closet-shallow': return it.type === 'closet' ? closetShallow(code, geo, plan, it) : null
    default: {
      const never: never = code
      return never
    }
  }
}

/** Rules-check rows that point at a place (the rest — tread gaps, handrails, storey area… — return null). */
export const LOCATABLE_RULES: ReadonlySet<RuleId> = new Set<RuleId>(['stair-free-height', 'stair-geometry', 'escape-window-sill', 'escape-window-size'])

/** Whether a rules row can be shown in 3D (cheap; `ruleFocus` may still find nothing). */
export function ruleLocatable(r: RuleResult): boolean {
  if (!LOCATABLE_RULES.has(r.id)) return false
  if (r.params?.reason === 'not-measured') return false
  return !!r.itemId || r.params?.window === 'gable'
}

/**
 * Where a rules row applies: free height reuses the headroom cases (the
 * limit the row reports: roof, landing or the old stairs below), stair
 * geometry shows one step, the escape-window rows the window with its sill
 * line or frame size.
 */
export function ruleFocus(geo: Geometry, plan: Slice, r: RuleResult): Focus | null {
  if (!ruleLocatable(r)) return null
  if (r.params?.window === 'gable') return gableFocus(r.id, geo, plan, r.id === 'escape-window-sill' ? 'sill' : 'size')
  const it = plan.items.find((i) => i.id === r.itemId)
  if (!it) return null
  switch (r.id) {
    case 'stair-free-height': {
      if (it.type === 'stairs') return straightLowHead(r.id, geo, plan, it)
      if (!isUpStair(it)) return null
      const limit = r.params?.limit
      if (limit === 'landing') return spiralLandingHead(r.id, geo, plan, it)
      if (limit === 'below') return upDownHeadFocus(r.id, geo, plan, it)
      return upLowHead(r.id, geo, plan, it)
    }
    case 'stair-geometry':
      if (it.type === 'stairs') return straightStep(r.id, geo, plan, it)
      return isUpStair(it) ? upStep(r.id, geo, plan, it) : null
    case 'escape-window-sill':
      return it.type === 'skylight' ? skySill(r.id, geo, plan, it) : null
    case 'escape-window-size':
      return it.type === 'skylight' ? skySize(r.id, geo, plan, it) : null
    default:
      return null
  }
}
