// The floor below the attic: hallway, existing stairwell, old stairs and the
// layout of everything drawn there. Ported from v41 (lines 342–345, 780–785,
// 856–872, 890–969). The attic floor is y = 0; the floor below is y = −FF.

import { clamp, type Geometry } from './attic'
import { curvedPlan, isUpStair, pip, planOf, toWorld, GOING, HEAD, type CurvedLike, type Pt, type StairPlan } from './stairs'
import type { Below, BelowDoor, PlanV2 } from './plan'

export { GOING, HEAD }

/** The doors along the hallway, estimated from the owner's photos (v41 line 343); doors open into their rooms, the cupboard into the hallway. */
export const BELOW_DOORS: readonly Readonly<BelowDoor>[] = Object.freeze([
  { wall: 'S', at: 2.2, w: 0.82, kind: 'door', flip: false, swing: 'room' },
  { wall: 'S', at: 3.3, w: 0.82, kind: 'door', flip: false, swing: 'room' },
  { wall: 'N', at: 2.8, w: 0.9, kind: 'door', flip: false, swing: 'room' },
  { wall: 'N', at: 4.25, w: 0.82, kind: 'door', flip: false, swing: 'room' },
  { wall: 'W', at: 0.5, w: 0.8, kind: 'door', flip: false, swing: 'room' },
  { wall: 'W', at: 1.16, w: 0.34, kind: 'panel', flip: false, swing: 'hall' },
  { wall: 'W', at: 1.8, w: 0.8, kind: 'door', flip: false, swing: 'room' },
] as BelowDoor[])

/** v41 `BELOW_DEF` (line 345) without its migration version `v: 11`. */
export const BELOW_DEF: Readonly<Below> = Object.freeze({
  show: true,
  ceil: 2.3,
  slab: 0.28,
  side: 'N',
  hw: 2.1,
  off: 0,
  east: 0,
  screen: 1.15,
  len: 2.3,
  sw: 1.0,
  hall: 1.3,
  hallLen: 4.75,
  ground: 0,
  oldN: 0,
  oldW: 0,
  oldG: 0,
  oldK: 0,
  oldB: 0,
  winZ: 0,
  winW: 0,
  winH: 0,
  winS: 0,
  fill: 0,
  ret: 0.44,
  doors: BELOW_DOORS as BelowDoor[],
} as Below)

/** Floor to floor: hallway floor to attic floor. */
export const FF = (B: Below): number => B.ceil + B.slab

export interface Rect {
  x0: number
  x1: number
  z0: number
  z1: number
}

/** The existing stairwell opening in the attic floor (world x/z). */
export function swRect(geo: Geometry, B: Below): Rect {
  const x1 = geo.L - B.east
  const x0 = x1 - B.len
  const z1 = B.side === 'S' ? B.hw - B.off : -B.hw + B.off + B.sw
  const z0 = z1 - B.sw
  return { x0, x1, z0, z1 }
}

export interface HallRect {
  /** West end of the hallway. */
  xw: number
  za: number
  zb: number
}

export function hallRect(geo: Geometry, B: Below): HallRect {
  const r = swRect(geo, B)
  const xw = Math.max(0, geo.L - B.hallLen)
  return B.side === 'S' ? { xw, za: r.z0 - B.hall, zb: B.hw } : { xw, za: -B.hw, zb: r.z1 + B.hall }
}

/** Width of the old stairs: as measured (B8), else the stairwell less 5 cm. */
export const OLD_W = (B: Below): number => (B.oldW > 0 ? B.oldW : Math.max(0.6, B.sw - 0.05))

export interface BelowWindow {
  z0: number
  w: number
  h: number
  sill: number
  measured?: true
}

/** The hallway's east-wall window: as measured (W1), else centred beside the stairwell. */
export function belowWin(geo: Geometry, B: Below): BelowWindow {
  const h = hallRect(geo, B)
  const r = swRect(geo, B)
  if (B.winW > 0) return { z0: h.za + B.winZ, w: B.winW, h: B.winH > 0 ? B.winH : 1.2, sill: B.winS > 0 ? B.winS : 0.8, measured: true }
  const hz0 = B.side === 'S' ? h.za : r.z1
  const hz1 = B.side === 'S' ? r.z0 : h.zb
  const w = Math.min(1.0, hz1 - hz0 - 0.2)
  return { z0: (hz0 + hz1) / 2 - w / 2, w, h: 1.2, sill: 0.8 }
}

export interface OldStairsItem extends CurvedLike {
  g: number
  wk: number
  b: number
  lead: number
}

/**
 * The old stairs, ground floor → hallway (v41 `oldStairs`, line 861): storey
 * height and step count as measured, else assumed equal to the floor above.
 * Against the long wall, turning at the east end toward the hallway. The
 * front of step 2 sits under the west end of the stairwell opening (B4), as
 * on the owner's stairs (2026-11-25): the turn begins as far before the
 * corner as that needs, so its winders also taper over the end of the first
 * flight (v41 fanned them all inside the corner square and let the foot land
 * wherever that put it). The turn always begins at least one going before
 * the corner, so no winder tapers to a point at the inner corner: the
 * photos (2026-11-29) show a curved string there, not a post with the
 * winders meeting at it. When the opening is too short for step 2 to sit
 * under it, the foot simply lands farther west.
 */
export function oldStairs(geo: Geometry, B: Below): { it: OldStairsItem; P: StairPlan } {
  const r = swRect(geo, B)
  const w = OLD_W(B)
  const north = B.side === 'N'
  const F2 = B.ground > 0 ? B.ground : B.ceil + B.slab
  const n = B.oldN >= 4 ? B.oldN : Math.max(4, Math.round(F2 / 0.185))
  const r2 = F2 / n
  const g = B.oldG > 0 ? B.oldG : GOING // step depth as measured (B9), else assumed
  // how far before the corner the turn begins, for `a` straight steps, so the
  // foot sits one going west of the opening's west end; at least one going
  const leadFor = (a: number) => Math.max(g, r.x1 - w - a * g - (r.x0 - g))
  // steps in the turn as counted (B9); until then, the fewest that give the
  // existing stairs normal headroom (1.9 m) under the edge of this floor
  const clear = (k: number) => {
    const a = n - 1 - k
    const x = r.x1 - w - a * g - leadFor(a)
    const i = Math.ceil((r.x0 - x) / g - 1e-9)
    return i <= 0 || i > a || F2 - i * r2 - 0.25 >= 1.9
  }
  const wk = B.oldK >= 2 ? B.oldK : [3, 4, 5, 6].find(clear) || 6
  const b = B.oldK >= 2 ? B.oldB : 0
  const a = Math.max(0, n - 1 - wk - b)
  const lead = leadFor(a)
  const it: OldStairsItem = { x: r.x1 - w - a * g - lead, z: north ? r.z0 + w / 2 : r.z1 - w / 2, rot: 0, turn: north ? 'R' : 'L', a, w, risers: n, g, wk, b, lead }
  return { it, P: curvedPlan(B, it, F2) }
}

/**
 * The old stairs as you walk on them (walk mode, and the headroom under the
 * new stairs): the treads widened to fill the stairwell opening's width, so
 * there is no gap to trip on at the hallway edge (v41 `fpSurfaces`). `t` is
 * each tread's top relative to the hallway floor (<= 0); polygons in world x/z.
 */
export function oldWalkTreads(geo: Geometry, B: Below): { poly: Pt[]; t: number }[] {
  const r = swRect(geo, B)
  const OS = oldStairs(geo, B)
  const ow = clamp(r.z1 - r.z0 - OS.it.b * OS.it.g, 0.6, r.z1 - r.z0)
  const north = B.side === 'N'
  const wit = { ...OS.it, w: ow, x: r.x1 - ow - OS.it.a * OS.it.g - OS.it.lead, z: north ? r.z0 + ow / 2 : r.z1 - ow / 2 }
  const WP = curvedPlan(B, wit, OS.P.F)
  return WP.treads.map((t) => ({ poly: t.poly.map(([a, b]) => toWorld(wit, a, b)), t: t.t - OS.P.F }))
}

// ---------- Old stairs: closed string, risers and landing nosing (owner's photos, 2026-11-29)

/** One station along the closed string on the old stairs' inner (stairwell) side, in the stairs' local plan. */
export interface StringStation {
  /** The string's edge on the treads' side (tucked under the tread ends). */
  tread: Pt
  /** Its face on the stairwell side. */
  well: Pt
  /** Top and bottom of the string, above the foot of the stairs. */
  top: number
  bottom: number
}

export interface OldStairsDetail {
  /** The painted string, from the foot round the turn to the landing (empty for stairs without a turn). */
  string: StringStation[]
  /** The front edge of the landing (the hallway floor at the top), where the brass nosing sits, at height P.F. */
  nosing: [Pt, Pt]
  /** The front edge of every step (and of the landing): its riser closes the rise below `t`. */
  risers: { a: Pt; b: Pt; t: number }[]
  /** The handrail on the outer wall, from the foot round the turn to the landing edge. */
  rail: WallRail
}

/** A handrail fixed to the wall: its centreline (plan point, height above the foot) and its brackets. */
export interface WallRail {
  pts: { p: Pt; y: number }[]
  /** Each bracket runs from the wall (`wall`) out to the rail (`rail`), under the rail at height `y`. */
  brackets: { wall: Pt; rail: Pt; y: number }[]
  /** Its two ends turn back into the wall (from the rail end `rail` to `wall`, at height `y`). */
  returns: { wall: Pt; rail: Pt; y: number }[]
}

/** The wall handrail's height above the line through the step fronts (BBR: 0.9 m on stairs). */
export const WALLRAIL_H = 0.9
/** Its centreline's distance from the wall: a 5 cm gap plus its radius. */
export const WALLRAIL_OFF = 0.07
/** Its radius. */
export const WALLRAIL_RAD = 0.02
/** The radius it bends round the inside corner of the walls in the turn. */
export const WALLRAIL_BEND = 0.12
/** Brackets at most this far apart along the rail. */
export const WALLRAIL_BRACKETS = 1.0

/** A line through points (s, h), sorted by s: linear between them, flat beyond the ends. */
function frontLine(fronts: { s: number; h: number }[]): (s: number) => number {
  const F = [...fronts].sort((p, q) => p.s - q.s || p.h - q.h)
  return (s) => {
    let k = 0
    while (k + 1 < F.length && F[k + 1].s <= s) k++
    const A = F[k]
    const B = F[k + 1]
    if (!B || s <= A.s) return A.h
    return A.h + ((B.h - A.h) * (s - A.s)) / (B.s - A.s)
  }
}

/**
 * The handrail on the old stairs' outer walls (as built, before the mirror for
 * a right turn): along the long wall (z = w/2), bending round the inside
 * corner, then down the end wall (x = x0 + w) to the landing edge (z = zEnd),
 * WALLRAIL_H above the line through the step fronts along those walls.
 */
function wallRail(edges: { a: Pt; b: Pt; t: number }[], w: number, x0: number, zEnd: number, F: number): WallRail {
  const zo = w / 2
  const xo = x0 + w
  const sEnd = xo + (zo - zEnd) // distance along the walls: the long wall (s = x), then the end wall
  const d = WALLRAIL_OFF
  const R = Math.max(0, Math.min(WALLRAIL_BEND, xo - d, zo - d - zEnd))
  const s1 = xo - d - R
  const s2 = xo + d + R
  const pts: { p: Pt; y: number; s: number }[] = []
  const add = (s: number, p: Pt) => pts.push({ p, y: 0, s })
  const run = (a: number, b: number, at: (s: number) => Pt, first: boolean) => {
    const k = Math.max(1, Math.ceil((b - a) / 0.1))
    for (let j = first ? 0 : 1; j <= k; j++) add(a + ((b - a) * j) / k, at(a + ((b - a) * j) / k))
  }
  run(0, s1, (s) => [s, zo - d], true)
  const C: Pt = [xo - d - R, zo - d - R]
  const N = 12
  for (let j = 1; j <= N; j++) {
    const f = (Math.PI / 2) * (1 - j / N)
    add(s1 + ((s2 - s1) * j) / N, [C[0] + R * Math.cos(f), C[1] + R * Math.sin(f)])
  }
  run(s2, sEnd, (s) => [xo - d, zo - (s - xo)], false)
  const along = [0]
  for (let i = 1; i < pts.length; i++) along.push(along[i - 1] + Math.hypot(pts[i].p[0] - pts[i - 1].p[0], pts[i].p[1] - pts[i - 1].p[1]))
  // the line through the step fronts where the rail passes over them: each
  // front edge crossing the rail's path, and the landing edge at its end
  const cross: { s: number; h: number }[] = [{ s: along[along.length - 1], h: F }]
  edges.forEach(({ a: A, b: B, t }) => {
    for (let i = 1; i < pts.length; i++) {
      const P0 = pts[i - 1].p
      const P1 = pts[i].p
      const ux = P1[0] - P0[0]
      const uz = P1[1] - P0[1]
      const vx = B[0] - A[0]
      const vz = B[1] - A[1]
      const den = ux * vz - uz * vx
      if (Math.abs(den) < 1e-12) continue
      const q = ((A[0] - P0[0]) * vz - (A[1] - P0[1]) * vx) / den
      const e = ((A[0] - P0[0]) * uz - (A[1] - P0[1]) * ux) / den
      if (q >= -1e-9 && q <= 1 + 1e-9 && e >= -1e-9 && e <= 1 + 1e-9) {
        cross.push({ s: along[i - 1] + q * (along[i] - along[i - 1]), h: t })
        break
      }
    }
  })
  const lineAt = frontLine(cross)
  pts.forEach((q, i) => (q.y = lineAt(along[i]) + WALLRAIL_H))
  // brackets: evenly spaced, at most WALLRAIL_BRACKETS apart, 15 cm in from each end, never in the bend
  const len = along[along.length - 1]
  const at = (u: number) => {
    let i = 1
    while (i < pts.length - 1 && along[i] < u) i++
    const q = (u - along[i - 1]) / (along[i] - along[i - 1] || 1)
    const A = pts[i - 1]
    const B = pts[i]
    return { p: [A.p[0] + (B.p[0] - A.p[0]) * q, A.p[1] + (B.p[1] - A.p[1]) * q] as Pt, y: A.y + (B.y - A.y) * q, s: A.s + (B.s - A.s) * q }
  }
  const brackets: WallRail['brackets'] = []
  const e0 = Math.min(0.15, len / 2)
  const k = Math.max(1, Math.ceil((len - 2 * e0) / WALLRAIL_BRACKETS))
  for (let j = 0; j <= k; j++) {
    let u = e0 + ((len - 2 * e0) * j) / k
    let q = at(u)
    if (q.s > s1 && q.s < s2) {
      // in the bend: move it to the nearer straight
      u = q.s - s1 < s2 - q.s ? along[pts.findIndex((r) => r.s >= s1)] : along[pts.findIndex((r) => r.s >= s2)]
      q = at(u)
    }
    const wall: Pt = q.s <= s1 + 1e-9 ? [q.p[0], zo] : [xo, q.p[1]]
    brackets.push({ wall, rail: q.p, y: q.y })
  }
  const p0 = pts[0]
  const p1 = pts[pts.length - 1]
  const returns = [
    { wall: [p0.p[0], zo] as Pt, rail: p0.p, y: p0.y },
    { wall: [xo, p1.p[1]] as Pt, rail: p1.p, y: p1.y },
  ]
  return { pts: pts.map(({ p, y }) => ({ p, y })), brackets, returns }
}

/** How far the string stands out past the tread ends into the stairwell. */
export const STRING_T = 0.04
/** Radius of the string's curve round the turn (stairwell face), as in the photos: no post at the corner. */
export const STRING_R = 0.15
/** The string's top above the line through the step fronts. */
export const STRING_OVER = 0.12
/** Depth of the string below its top. */
export const STRING_DEPTH = 0.3
/** How far the string reaches in under the tread ends. */
const STRING_TUCK = 0.01

const onSeg = ([x, z]: Pt, [ax, az]: Pt, [bx, bz]: Pt): boolean => {
  const dx = bx - ax
  const dz = bz - az
  const l2 = dx * dx + dz * dz
  const q = l2 > 0 ? Math.max(0, Math.min(1, ((x - ax) * dx + (z - az) * dz) / l2)) : 0
  return Math.hypot(ax + q * dx - x, az + q * dz - z) < 1e-6
}
const onPoly = (p: Pt, poly: readonly Pt[]) => poly.some((A, i) => onSeg(p, A, poly[(i + 1) % poly.length]))

/**
 * The parts of the old stairs that are not treads (local coordinates of
 * `oldStairs().it`, heights above its foot): a closed white string along the
 * inner side that curves round the turn (the photos show no post there), the
 * front edge of each step for its riser, and the landing's front edge for the
 * brass nosing.
 */
export function oldStairsDetail(it: CurvedLike, P: StairPlan): OldStairsDetail {
  const w = it.w
  const m = it.turn === 'R' ? -1 : 1
  const mir = ([x, z]: Pt): Pt => [x, z * m]
  const T = P.treads.map((q) => ({ ...q, poly: q.poly.map(mir) })) // as built, before the mirror for a right turn
  const g = P.g
  const b = T.filter((q) => q.dir === 'z').length
  const x0 = P.pivot[0]
  const zi = -w / 2 // the inner edge of the first flight
  const zEnd = P.turn ? zi - b * g : 0
  const top: [Pt, Pt] = P.turn ? [[x0, zEnd], [x0 + w, zEnd]] : [[x0, -w / 2], [x0, w / 2]]
  // risers: the edge each step shares with the one below (the first: its edge at x = 0)
  const fronts0 = T.map((q, i) => {
    const prev = T[i - 1]
    for (let k = 0; k < q.poly.length; k++) {
      const A = q.poly[k]
      const B = q.poly[(k + 1) % q.poly.length]
      const hit = prev ? onPoly(A, prev.poly) && onPoly(B, prev.poly) : Math.abs(A[0]) < 1e-9 && Math.abs(B[0]) < 1e-9
      if (hit && Math.hypot(B[0] - A[0], B[1] - A[1]) > 1e-6) return { a: A, b: B, t: q.t }
    }
    return null
  }).filter((q): q is { a: Pt; b: Pt; t: number } => q !== null)
  const risers = fronts0.map((q) => ({ a: mir(q.a), b: mir(q.b), t: q.t }))
  risers.push({ a: mir(top[0]), b: mir(top[1]), t: P.F })
  if (!P.turn) return { string: [], nosing: [mir(top[0]), mir(top[1])], risers, rail: { pts: [], brackets: [], returns: [] } }
  const wr = wallRail(fronts0, w, x0, zEnd, P.F)
  const rail: WallRail = {
    pts: wr.pts.map((q) => ({ p: mir(q.p), y: q.y })),
    brackets: wr.brackets.map((q) => ({ wall: mir(q.wall), rail: mir(q.rail), y: q.y })),
    returns: wr.returns.map((q) => ({ wall: mir(q.wall), rail: mir(q.rail), y: q.y })),
  }

  // the line through the step fronts along the inner side, by distance s along
  // it: the first flight's inner edge (s = x), then the top flight's (s = x0 + …)
  const sIn = ([x, z]: Pt): number | null =>
    Math.abs(z - zi) < 1e-6 && x <= x0 + 1e-6 ? x : Math.abs(x - x0) < 1e-6 && z <= zi + 1e-6 ? x0 + (zi - z) : null
  const fronts: { s: number; h: number }[] = []
  T.forEach((q) => {
    const ss = q.poly.map(sIn).filter((s): s is number => s !== null)
    if (ss.length) fronts.push({ s: Math.min(...ss), h: q.t })
  })
  const sEnd = x0 + b * g
  fronts.push({ s: sEnd, h: P.F })
  const lineAt = frontLine(fronts)
  const S: StringStation[] = []
  const add = (s: number, tread: Pt, well: Pt) => {
    const t = lineAt(s) + STRING_OVER
    S.push({ tread: mir(tread), well: mir(well), top: t, bottom: Math.max(0, t - STRING_DEPTH) })
  }
  const run = (s0: number, s1: number, at: (s: number) => [Pt, Pt]) => {
    const k = Math.max(1, Math.ceil((s1 - s0) / 0.05))
    for (let j = 0; j <= k; j++) {
      const s = s0 + ((s1 - s0) * j) / k
      add(s, ...at(s))
    }
  }
  const e = STRING_TUCK
  if (b === 0) {
    // the turn ends at the landing: the string runs straight to it
    run(0, x0 + e, (s) => [[s, zi + e], [s, zi - STRING_T]])
    return { string: S, nosing: [mir(top[0]), mir(top[1])], risers, rail }
  }
  const rc = Math.max(0, Math.min(STRING_R, x0 - STRING_T, b * g - STRING_T))
  const s1 = x0 - STRING_T - rc
  const s2 = x0 + STRING_T + rc
  run(0, s1, (s) => [[s, zi + e], [s, zi - STRING_T]])
  S.pop() // the curve starts where the straight ends
  // round the turn: the stairwell face on a circle about C, the treads' edge
  // where the same ray meets the steps' inner corner
  const C: Pt = [x0 - STRING_T - rc, zi - STRING_T - rc]
  const N = 16
  for (let j = 0; j <= N; j++) {
    const f = (Math.PI / 2) * (1 - j / N)
    const c = Math.cos(f)
    const sn = Math.sin(f)
    const lx = c > 1e-9 ? (x0 + e - C[0]) / c : Infinity
    const lz = sn > 1e-9 ? (zi + e - C[1]) / sn : Infinity
    const l = Math.min(lx, lz)
    add(s1 + ((s2 - s1) * j) / N, [C[0] + l * c, C[1] + l * sn], [C[0] + rc * c, C[1] + rc * sn])
  }
  S.pop()
  run(s2, sEnd, (s) => [[x0 + e, zi - (s - x0)], [x0 - STRING_T, zi - (s - x0)]])
  return { string: S, nosing: [mir(top[0]), mir(top[1])], risers, rail }
}

// ---------- Layout of the floor below (v41 `buildBelow`, line 890)

export type BelowCut = 'S' | 'N' | 'E' | 'W'
type Mat = 'trim' | 'sill' | 'floor' | 'wall' | 'glass'

/** One drawn part, in v41's draw order. `cut`: the cut-away layer it belongs to. */
export type BelowPart =
  | { kind: 'box'; w: number; h: number; d: number; mat: Mat; x: number; y: number; z: number; cut?: BelowCut }
  | { kind: 'rbox'; w: number; h: number; d: number; r: number; mat: Mat; x: number; y: number; z: number; rotY: number }
  /** A flat rectangle; floors lie flat (rotX −π/2), walls stand (rotY 0 or ±π/2). */
  | { kind: 'plane'; w: number; h: number; mat: Mat; x: number; y: number; z: number; rotX: number; rotY: number; cut?: BelowCut }
  /** The east end wall (profile from za to zb, ceil high) at x = L, with the window cut out. */
  | { kind: 'eastWall'; za: number; zb: number; ceil: number; x: number; y: number; window: { wc: number; wW: number; wH: number; sill: number } | null; cut: 'E' }
  /** The old stairs group, placed at its foot; treads from `oldStairs()`, string, risers and nosing from `oldStairsDetail()`. */
  | { kind: 'oldStairs'; x: number; y: number; z: number }
  | { kind: 'lamp' | 'lampDisc' | 'smoke' | 'smokeLed'; x: number; y: number; z: number }
  | { kind: 'door'; door: BelowDoor; index: number; dh: number; x: number; y: number; z: number; rotY: number; cut: BelowCut }

export interface BelowLayout {
  F: number
  y0: number
  sw: Rect
  hall: HallRect
  /** Hallway-side edge of the stairwell. */
  inner: number
  /** The white post where the slatted screen ends. */
  px: number
  window: BelowWindow
  parts: BelowPart[]
}

export function belowLayout(geo: Geometry, plan: Pick<PlanV2, 'items' | 'options'>): BelowLayout {
  const { L } = geo
  const B = plan.options.below
  const F = B.ceil + B.slab
  const r = swRect(geo, B)
  const h = hallRect(geo, B)
  const y0 = -F
  const parts: BelowPart[] = []
  const box = (w: number, hh: number, d: number, mat: Mat, x: number, y: number, z: number, cut?: BelowCut) =>
    parts.push(cut ? { kind: 'box', w, h: hh, d, mat, x, y, z, cut } : { kind: 'box', w, h: hh, d, mat, x, y, z })
  const rb = (w: number, hh: number, d: number, rr: number, x: number, y: number, z: number, rotY = 0) =>
    parts.push({ kind: 'rbox', w, h: hh, d, r: rr, mat: 'trim', x, y, z, rotY })
  const plane = (w: number, hh: number, mat: Mat, x: number, y: number, z: number, rotX: number, rotY: number, cut?: BelowCut) =>
    parts.push(cut ? { kind: 'plane', w, h: hh, mat, x, y, z, rotX, rotY, cut } : { kind: 'plane', w, h: hh, mat, x, y, z, rotX, rotY })
  const rect = (x0: number, x1: number, z0: number, z1: number) => {
    if (x1 - x0 < 0.01 || z1 - z0 < 0.01) return
    plane(x1 - x0, z1 - z0, 'floor', (x0 + x1) / 2, y0, (z0 + z1) / 2, -Math.PI / 2, 0)
  }
  // hallway floor around the stairwell opening
  if (B.fill > 0.005) {
    const fz = r.z1 - r.z0
    box(0.045, 0.22, fz, 'trim', r.x0 + B.fill - 0.0225, y0 - 0.11, (r.z0 + r.z1) / 2) // the new trimmer joist carrying the extended floor
  }
  const ox0 = clamp(r.x0 + B.fill, h.xw, L)
  const ox1 = clamp(r.x1, h.xw, L)
  const oz0 = clamp(r.z0, h.za, h.zb)
  const oz1 = clamp(r.z1, h.za, h.zb)
  // The old stairs' top flight may reach past the stairwell into the hallway
  // (stairs + steps after the turn wider than the well): the floor is open
  // over that strip too, between the corner post and the east end.
  const OS = oldStairs(geo, B)
  const north = B.side === 'N'
  const reach = OS.it.w / 2 + OS.it.b * OS.it.g
  const out = Math.max(0, north ? OS.it.z + reach - r.z1 : r.z0 - (OS.it.z - reach))
  const ax0 = clamp(OS.it.x + OS.P.pivot[0], ox0, ox1)
  rect(h.xw, ox0, h.za, h.zb)
  rect(ox1, L, h.za, h.zb)
  if (out > 0.005 && !north) {
    rect(ox0, ax0, h.za, oz0)
    rect(ax0, ox1, h.za, clamp(r.z0 - out, h.za, h.zb))
  } else rect(ox0, ox1, h.za, oz0)
  if (out > 0.005 && north) {
    rect(ox0, ax0, oz1, h.zb)
    rect(ax0, ox1, clamp(r.z1 + out, h.za, h.zb), h.zb)
  } else rect(ox0, ox1, oz1, h.zb)
  // walls: hallway long walls, west end and the east wall with its window
  const wallZ = (z: number, cut: BelowCut) => plane(L - h.xw, B.ceil, 'wall', (h.xw + L) / 2, y0 + B.ceil / 2, z, 0, 0, cut)
  wallZ(h.zb, 'S')
  wallZ(h.za, 'N')
  plane(h.zb - h.za, B.ceil, 'wall', h.xw, y0 + B.ceil / 2, (h.za + h.zb) / 2, 0, Math.PI / 2, 'W')
  const bw = belowWin(geo, B)
  const wW = Math.min(bw.w, h.zb - h.za - 0.1)
  const wc = clamp(bw.z0 + bw.w / 2, h.za + wW / 2 + 0.05, h.zb - wW / 2 - 0.05)
  const wH = Math.min(bw.h, B.ceil - bw.sill - 0.05)
  const sill = bw.sill
  const hasWin = wW > 0.3
  if (hasWin) {
    plane(wW, wH, 'glass', L + 0.12, y0 + sill + wH / 2, wc, 0, -Math.PI / 2, 'E')
    box(0.2, 0.03, wW + 0.04, 'sill', L + 0.08, y0 + sill - 0.015, wc, 'E')
  }
  parts.push({ kind: 'eastWall', za: h.za, zb: h.zb, ceil: B.ceil, x: L, y: y0, window: hasWin ? { wc, wW, wH, sill } : null, cut: 'E' })

  // the attic stairs' treads, so railings leave a gap wherever those stairs
  // pass through; only steps low enough to meet a 90 cm banister
  const ups = plan.items.filter(isUpStair)
  const upT: Pt[][] = ups.flatMap((i) =>
    planOf(B, i)
      .treads.filter((q) => !q.landing && q.t - 0.06 < 1.0)
      .map((q) => q.poly.map(([a, b]) => toWorld(i, a, b))),
  )
  const blocked = (x: number, z: number) =>
    upT.some((p) => pip(p, x, z) || ([[0.04, 0], [-0.04, 0], [0, 0.04], [0, -0.04]] as Pt[]).some(([u, v]) => pip(p, x + u, z + v)))
  const railRun = (A: Pt, B2: Pt) => {
    const dx = B2[0] - A[0]
    const dz = B2[1] - A[1]
    const len = Math.hypot(dx, dz)
    if (len < 0.05) return
    rb(len, 0.05, 0.06, 0.015, (A[0] + B2[0]) / 2, y0 + 0.9, (A[1] + B2[1]) / 2, Math.atan2(-dz, dx))
    const k = Math.max(1, Math.floor(len / 0.11))
    for (let i = 1; i < k; i++) {
      const q = i / k
      box(0.025, 0.86, 0.025, 'trim', A[0] + dx * q, y0 + 0.43, A[1] + dz * q)
    }
    ;[A, B2].forEach(([x, z]) => rb(0.07, 0.97, 0.07, 0.01, x, y0 + 0.485, z)) // square newel at each end, as in the photos
  }
  const rail = (A: Pt, B2: Pt) => {
    const n = Math.max(2, Math.ceil(Math.hypot(B2[0] - A[0], B2[1] - A[1]) / 0.02))
    const at = (q: number): Pt => [A[0] + (B2[0] - A[0]) * q, A[1] + (B2[1] - A[1]) * q]
    let s0: number | null = null
    for (let i = 0; i <= n; i++) {
      const q = i / n
      const ok = !blocked(...at(q))
      if (ok && s0 === null) s0 = q
      if ((!ok || i === n) && s0 !== null) {
        const q1 = ok ? q : (i - 1) / n
        if ((q1 - s0) * n * 0.02 > 0.25 || (s0 === 0 && q1 === 1)) railRun(at(s0), at(q1))
        s0 = null
      }
    }
  }
  const inner = B.side === 'S' ? r.z0 : r.z1
  const ow = OLD_W(B)
  const px = clamp(r.x0 + B.screen, r.x0, r.x1)
  const ax = Math.max(px, r.x1 - ow)
  if (ax - px > 0.05) rail([px, inner], [ax, inner])
  if (B.ret > 0.05) {
    // the short leg of the L: out from the post into the hallway, a banister to hold as you come up
    const out = B.side === 'S' ? -1 : 1
    rail([px, inner], [px, inner + out * Math.min(B.ret, B.hall - 0.1)])
  }
  // the screen and its post stop under the new stairs where those pass
  // through them: height = to the underside of the lowest step overhead
  const upH = ups.flatMap((i) => {
    const P = planOf(B, i)
    return P.treads.filter((q) => !q.landing).map((q) => ({ p: q.poly.map(([a, b]) => toWorld(i, a, b)), u: -P.F + q.t - 0.06 }))
  })
  const clearAt = (x: number, z: number) => {
    let top = B.ceil
    for (const q of upH)
      if (([[0, 0], [0.035, 0], [-0.035, 0], [0, 0.035], [0, -0.035]] as Pt[]).some(([u, v]) => pip(q.p, x + u, z + v))) top = Math.min(top, q.u - y0)
    return top
  }
  for (let x = r.x0 + 0.06; x < px - 0.04; x += 0.1) {
    const hh = clearAt(x, inner)
    if (hh > 0.15) box(0.045, hh, 0.06, 'trim', x, y0 + hh / 2, inner)
  }
  if (px - r.x0 > 0.1) {
    box(px - r.x0, 0.1, 0.07, 'trim', (r.x0 + px) / 2, y0 + 0.05, inner)
    let s0: number | null = null
    for (let x = r.x0; x <= px + 1e-6; x += 0.02) {
      const ok = clearAt(x, inner) >= B.ceil - 0.01 && x < px - 0.01
      if (ok && s0 === null) s0 = x
      if (!ok && s0 !== null) {
        if (x - s0 > 0.05) box(x - s0, 0.05, 0.07, 'trim', (s0 + x) / 2, y0 + B.ceil - 0.025, inner)
        s0 = null
      }
    }
  }
  {
    const hh = clearAt(px, inner)
    if (hh > 0.15) box(0.07, hh, 0.07, 'trim', px, y0 + hh / 2, inner)
  }
  rail([r.x0 + B.fill, r.z0], [r.x0 + B.fill, r.z1])
  if (B.east > 0.05) rail([r.x1, r.z0], [r.x1, r.z1])
  // the old stairs: up from the ground floor along the long wall, winders at the top
  parts.push({ kind: 'oldStairs', x: OS.it.x, y: y0 - OS.P.F, z: OS.it.z })
  // stairwell walls below this floor (hallway side and the bottom), plus a patch of the ground floor
  const sx0 = OS.it.x
  const yb = y0 - OS.P.F
  const sl = r.x1 - sx0
  const gr = GROUND_RUN
  const wz = inner + (B.side === 'N' ? 0.01 : -0.01)
  if (out > 0.005) {
    // where the top flight passes through this wall's line, the wall stops
    // under the first step after the turn (the bottom of its riser)
    const wl = ax0 - sx0
    const hE = (OS.P.a + (OS.P.wk ?? 0)) * OS.P.r
    plane(wl, OS.P.F, 'wall', sx0 + wl / 2, yb + OS.P.F / 2, wz, 0, 0)
    plane(r.x1 - ax0, hE, 'wall', (ax0 + r.x1) / 2, yb + hE / 2, wz, 0, 0)
  } else plane(sl, OS.P.F, 'wall', sx0 + sl / 2, yb + OS.P.F / 2, wz, 0, 0)
  plane(r.z1 - r.z0, OS.P.F, 'wall', sx0 - gr, yb + OS.P.F / 2, (r.z0 + r.z1) / 2, 0, Math.PI / 2)
  plane(gr, OS.P.F, 'wall', sx0 - gr / 2, yb + OS.P.F / 2, wz, 0, 0)
  plane(sl + gr, r.z1 - r.z0, 'floor', sx0 - gr + (sl + gr) / 2, yb, (r.z0 + r.z1) / 2, -Math.PI / 2, 0)
  const hx = (h.xw + r.x0) / 2
  const hzc = B.side === 'S' ? (h.za + r.z0) / 2 : (r.z1 + h.zb) / 2
  parts.push({ kind: 'lamp', x: hx, y: y0 + B.ceil - 0.2, z: hzc })
  parts.push({ kind: 'lampDisc', x: hx, y: y0 + B.ceil - 0.04, z: hzc })
  // smoke alarm on the ceiling nearer the window
  const sx = (r.x0 + L) / 2
  parts.push({ kind: 'smoke', x: sx, y: y0 + B.ceil - 0.018, z: hzc })
  parts.push({ kind: 'smokeLed', x: sx + 0.03, y: y0 + B.ceil - 0.036, z: hzc })
  // doors: four-panel doors with a casing and brass handle; a cupboard is a flush panel
  B.doors.forEach((d, index) => {
    const dh = Math.min(2.04, B.ceil - 0.1)
    if (d.wall === 'W') parts.push({ kind: 'door', door: d, index, dh, x: h.xw, y: y0, z: h.za + d.at, rotY: Math.PI / 2, cut: 'W' })
    else if (d.wall === 'N') parts.push({ kind: 'door', door: d, index, dh, x: L - d.at, y: y0, z: h.za, rotY: 0, cut: 'N' })
    else parts.push({ kind: 'door', door: d, index, dh, x: L - d.at, y: y0, z: h.zb, rotY: Math.PI, cut: 'S' })
  })
  return { F, y0, sw: r, hall: h, inner, px, window: bw, parts }
}

/** How far the ground floor is drawn (and walkable) beyond the foot of the old stairs. */
export const GROUND_RUN = 1.5
