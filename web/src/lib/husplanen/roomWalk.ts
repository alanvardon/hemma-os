// Walking inside the baked house: walls, furniture, the sloping ceiling, and
// the stairs down to the hallway. The layout is the one the light was baked
// for, not the open plan.

import { pip, type Pt } from './stairs'

export interface RoomLayout {
  geo: { KZ: number; L?: number }
  ceiling: { ridge: number; knee: number }
  partitions: { x: number; t: number; doorZ?: number; doorW?: number; hinge?: string; swingTo?: string }[]
  furniture: { type: string; corners: number[][] }[]
  windows: { slope: string; x0: number; x1: number; s0: number; s1: number }[]
  materials: Record<string, string>
  /** The landing, when it was baked too. */
  storage?: { x0: number; xe: number; zf: number; zb: number; sg: number; door: string }[]
  closets?: { x0: number; x1: number; zd: number; zb: number; sg: number; E: boolean }[]
  stairHoles?: Pt[][]
  /** The hallway and both flights of stairs, when they were baked too. */
  lower?: Lower
  below?: HallwayPlan
}
/** Somewhere to stand, outlined in (x, z). A step knows its flight and its place in it. */
export interface Floor { y: number; poly: Pt[]; step?: [flight: number, n: number] }
/** The side of a floor or a step that nobody walks through, solid between two heights; or `at`: only for those on that floor. */
export interface Bar { a: Pt; b: Pt; low: number; high: number; at?: number }
export interface Lower { floors: Floor[]; bars: Bar[]; ceiling: number }
interface HallwayPlan {
  y0: number
  slab: number
  px: number
  inner: number
  hall: { xw: number; za: number; zb: number }
  window: { z0: number; w: number; h: number; sill: number }
  parts: { kind: string; mat?: string; w?: number; h?: number; x: number; y: number; z?: number; door?: unknown }[]
}
export interface Room {
  /** Where the bedroom ends; with a landing beyond, `end` is the far gable. */
  home: number
  end: number
  kz: number
  ridge: number
  knee: number
  /** x0, x1, z0, z1 of each piece of furniture */
  blocks: Block[]
  /** The doorway between the bedroom and the landing; shut, nobody passes. */
  door?: Block
  shut?: boolean
  lower?: Lower
  holes?: Pt[][]
}
/** x0, x1, z0, z1 */
type Block = [number, number, number, number]
/** `eye` is its height above the attic floor, `feet` that of the floor or step underfoot. */
export interface Walker { x: number; z: number; feet: number; vx: number; vz: number; yaw: number; pitch: number; eye: number; goal: { x: number; z: number } | null }
/** f: forward, s: right, turn: left, each -1..1 */
export interface Steps { f: number; s: number; turn: number; fast?: boolean }

export const EYE_HEIGHT = 1.62

/** A square-cornered outline (a stair opening) moved outwards by `by` on every side. */
export function widen(outline: Pt[], by: number): Pt[] {
  const n = outline.length
  const area = outline.reduce((sum, [x, z], i) => sum + x * outline[(i + 1) % n][1] - outline[(i + 1) % n][0] * z, 0)
  const out = (a: Pt, b: Pt): Pt => {
    const len = Math.hypot(b[0] - a[0], b[1] - a[1]) * Math.sign(area)
    return [(b[1] - a[1]) / len, (a[0] - b[0]) / len]
  }
  return outline.map((p, i) => {
    const [ax, az] = out(outline[(i + n - 1) % n], p), [bx, bz] = out(p, outline[(i + 1) % n])
    return [p[0] + by * Math.sign(Math.round(ax + bx)), p[1] + by * Math.sign(Math.round(az + bz))]
  })
}
const SHOULDER = 0.2
/** On stairs 65 cm wide, people turn their shoulders. */
const NARROW = 0.17
const LOWEST = 1.25
/** The highest step anyone takes. */
const STEP = 0.3

interface Flight { treads: { y: number; poly: Pt[]; front: Pt[] }[]; top?: Pt[]; nosing?: Pt[] }

/** Distance from a point to the stretch between a and b. */
function away([x, z]: Pt, a: Pt, b: Pt): number {
  const dx = b[0] - a[0], dz = b[1] - a[1]
  const t = Math.max(0, Math.min(1, ((x - a[0]) * dx + (z - a[1]) * dz) / (dx * dx + dz * dz || 1)))
  return Math.hypot(a[0] + t * dx - x, a[1] + t * dz - z)
}

/**
 * What there is to stand on below the attic, and where it ends. Steps lead only
 * to the step before and after them, and the first and last to the floors they
 * join; every other side of them carries a string, a railing or a wall.
 */
export function floorsBelow(below: HallwayPlan, stairs: Flight[], old: Flight, holes: Pt[][]): Lower {
  const floors: Floor[] = below.parts.filter((p) => p.kind === 'plane' && p.mat === 'floor').map(({ x, y, z = 0, w = 0, h = 0 }) => (
    { y, poly: [[x - w / 2, z - h / 2], [x + w / 2, z - h / 2], [x + w / 2, z + h / 2], [x - w / 2, z + h / 2]] }))
  const flights = [...stairs, old]
  flights.forEach((f, k) => f.treads.forEach((t, n) => floors.push({ y: t.y, poly: t.poly, step: [k, n] })))
  const ways = flights.flatMap((f) => [f.treads[0].front, (f.top ?? f.nosing)!])
  const bars: Bar[] = []
  const side = (outline: Pt[], open: (p: Pt) => boolean, bar: Omit<Bar, 'a' | 'b'>) => outline.forEach((a, i) => {
    const b = outline[(i + 1) % outline.length], len = Math.hypot(b[0] - a[0], b[1] - a[1]), n = Math.ceil(len / 0.02)
    const at = (t: number): Pt => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]
    // A centimetre to either side: one of the two lies beyond this floor
    const off = [((b[1] - a[1]) / len) * 0.01, ((a[0] - b[0]) / len) * 0.01]
    const shut = (t: number) => {
      const p = at(t)
      return !ways.some(([c, d]) => away(p, c, d) < 0.015) && ![1, -1].some((s) => {
        const q: Pt = [p[0] + s * off[0], p[1] + s * off[1]]
        return !pip(outline, ...q) && open(q)
      })
    }
    let from = -1
    for (let k = 0; k <= n; k++) {
      const closed = k < n && shut((k + 0.5) / n)
      if (closed && from < 0) from = k
      if (!closed && from >= 0) { bars.push({ a: at(from / n), b: at(k / n), ...bar }); from = -1 }
    }
  })
  for (const f of floors) {
    const { step } = f
    if (!step) side(f.poly, (p) => floors.some((g) => g !== f && !g.step && Math.abs(g.y - f.y) < 0.01 && pip(g.poly, ...p)), { low: f.y, high: f.y + 2, at: f.y })
    else side(f.poly, (p) => floors.some((g) => g.step?.[0] === step[0] && Math.abs(g.step[1] - step[1]) === 1 && pip(g.poly, ...p)), { low: f.y - STEP, high: f.y + 0.9 })
  }
  for (const hole of holes) side(hole, () => false, { low: -below.slab, high: 1, at: 0 })
  // The short leg of the banister stands out into the hallway
  for (const { kind, x, z = 0, w = 0, h = 0 } of below.parts) if (kind === 'rbox' && Math.abs(h - 0.05) < 1e-6 && z > below.inner + 0.05) {
    bars.push({ a: [x, z - w / 2], b: [x, z + w / 2], low: below.y0, high: below.y0 + 1, at: below.y0 })
  }
  return { floors, bars, ceiling: -below.slab }
}

/** What stands on the landing: the wall on both sides of its door, storage, closet and the stairs with their railing. */
function landingBlocks(plan: RoomLayout, wall: RoomLayout['partitions'][number], stairs: boolean): { blocks: Block[]; door: Block } {
  const kz = plan.geo.KZ, west = wall.x - wall.t / 2, east = wall.x + wall.t / 2
  const from = (wall.doorZ ?? 0) - (wall.doorW ?? 0) / 2, to = (wall.doorZ ?? 0) + (wall.doorW ?? 0) / 2
  const blocks: Block[] = [[west, east, -kz, from], [west, east, to, kz]]
  const half = 0.04 // of a storage or closet wall
  const deep = (front: number, back: number): [number, number] => [Math.min(front, back) - half, Math.max(front, back) + half]
  plan.storage?.forEach((s) => blocks.push([Math.max(s.x0, east), s.xe + half, ...deep(s.zf, s.zb)]))
  plan.closets?.forEach((c) => blocks.push([c.x0 - half, c.x1 + half, ...deep(c.zd, c.zb)]))
  const steps = (v: number[]) => [...new Set(v)].sort((a, b) => a - b)
  if (!stairs) plan.stairHoles?.forEach((hole) => {
    // No way down. The opening is square-cut: every cell between its corners is wholly inside or out
    const xs = steps(hole.map((p) => p[0])), zs = steps(hole.map((p) => p[1]))
    for (let i = 1; i < xs.length; i++) for (let j = 1; j < zs.length; j++) {
      if (pip(hole, (xs[i - 1] + xs[i]) / 2, (zs[j - 1] + zs[j]) / 2)) blocks.push([xs[i - 1] - half, xs[i] + half, zs[j - 1] - half, zs[j] + half])
    }
  })
  return { blocks, door: [west, east, from, to] }
}

/** The bedroom alone, or with the landing beyond its door, or with the hallway down the stairs as well. */
export function roomFrom(plan: RoomLayout, landing = false, hallway = false): Room {
  const wall = plan.partitions.reduce((a, b) => (b.x < a.x ? b : a)) // the bedroom runs from the west gable to the first wall
  const home = wall.x - wall.t / 2
  const lower = hallway ? plan.lower : undefined
  const more = landing && plan.geo.L ? landingBlocks(plan, wall, !!lower) : undefined
  return {
    home,
    end: more ? plan.geo.L! : home,
    ...(more ? { door: more.door } : {}),
    ...(lower ? { lower, holes: plan.stairHoles } : {}),
    kz: plan.geo.KZ,
    ridge: plan.ceiling.ridge,
    knee: plan.ceiling.knee,
    blocks: plan.furniture.filter((f) => f.type !== 'rug').map((f) => {
      const x = f.corners.map((c) => c[0]), z = f.corners.map((c) => c[1])
      return [Math.min(...x), Math.max(...x), Math.min(...z), Math.max(...z)] as Block
    }).concat(more?.blocks ?? []),
  }
}

export const ceilingAt = (r: Room, z: number): number => r.ridge - ((r.ridge - r.knee) * Math.abs(z)) / r.kz

/** On the attic floor: clear of walls, furniture and the lowest part of the ceiling. */
export function canStand(r: Room, x: number, z: number): boolean {
  if (x < 0.25 || x > r.end - 0.3 || ceilingAt(r, z) < LOWEST) return false
  const inside = (b: Block) => x > b[0] - SHOULDER && x < b[1] + SHOULDER && z > b[2] - SHOULDER && z < b[3] + SHOULDER
  return !(r.shut && r.door && inside(r.door)) && !r.blocks.some(inside)
}

/** How high the ceiling, a floor or a step hangs over someone standing at (x, z). */
export function headroom(r: Room, x: number, z: number, feet: number): number {
  const inside = r.lower && feet < r.lower.ceiling && !r.holes?.some((h) => pip(h, x, z))
  let top = inside ? r.lower!.ceiling : ceilingAt(r, z)
  for (const f of r.lower?.floors ?? []) if (f.y > feet + 0.5 && f.y < top && pip(f.poly, x, z)) top = f.y - (f.step ? 0.045 : 0.25)
  return top - feet
}

/** The height someone comes to stand at by moving to (x, z) from a floor or step at `feet`; undefined where they cannot go. */
export function footing(r: Room, x: number, z: number, feet: number): number | undefined {
  let y = r.lower && r.holes?.some((h) => pip(h, x, z)) || feet + STEP < 0 ? -Infinity : 0
  for (const f of r.lower?.floors ?? []) if (f.y <= feet + STEP && f.y > y && pip(f.poly, x, z)) y = f.y
  if (y < feet - STEP) return undefined
  if (y === 0 && !canStand(r, x, z)) return undefined
  if (y < 0 && headroom(r, x, z, y) < LOWEST) return undefined
  const hit = (b: Bar) => (b.at === undefined ? y + STEP < b.high && y + 1.5 > b.low : Math.abs(y - b.at) < 0.05) && away([x, z], b.a, b.b) < NARROW
  return r.lower?.bars.some(hit) ? undefined : y
}

/** Where a look or a tap along `d` from `p` first meets something to stand on. */
export function pointAt(r: Room, p: [number, number, number], d: [number, number, number]): { x: number; z: number } | undefined {
  let near = Infinity, at: { x: number; z: number } | undefined
  if (d[1] >= 0) return undefined
  const meet = (y: number, on: (x: number, z: number) => boolean) => {
    const t = (y - p[1]) / d[1], x = p[0] + d[0] * t, z = p[2] + d[2] * t
    if (t > 0 && t < near && on(x, z)) { near = t; at = { x, z } }
  }
  meet(0, (x, z) => !r.lower || x > 0 && x < r.end && Math.abs(z) < r.kz && !r.holes?.some((h) => pip(h, x, z)))
  for (const f of r.lower?.floors ?? []) meet(f.y, (x, z) => pip(f.poly, x, z))
  return at
}

/** Where to start: the free spot nearest the door end, facing the bed. */
export function startWalk(r: Room): Walker {
  for (let x = r.home - 0.6; x > 0.3; x -= 0.05) {
    for (const z of [0, 0.1, -0.1, 0.2, -0.2, 0.4, -0.4]) {
      if (canStand(r, x, z)) return { x, z, feet: 0, vx: 0, vz: 0, yaw: Math.PI / 2, pitch: -0.08, eye: EYE_HEIGHT, goal: null }
    }
  }
  return { x: r.home / 2, z: 0, feet: 0, vx: 0, vz: 0, yaw: Math.PI / 2, pitch: -0.08, eye: EYE_HEIGHT, goal: null }
}

export function stepWalk(r: Room, w: Walker, k: Steps, dt: number): Walker {
  const yaw = w.yaw + k.turn * dt * 1.6
  let goal = w.goal
  let tx = -Math.sin(yaw) * k.f + Math.cos(yaw) * k.s, tz = -Math.cos(yaw) * k.f - Math.sin(yaw) * k.s
  if (tx || tz) goal = null
  else if (goal) {
    tx = goal.x - w.x
    tz = goal.z - w.z
    if (Math.hypot(tx, tz) < 0.06) { goal = null; tx = tz = 0 }
  }
  const d = Math.hypot(tx, tz)
  const climbing = r.lower?.floors.some((f) => f.step && f.y === w.feet) ? 0.6 : 1 // nobody strolls down stairs
  const speed = d ? (k.fast ? 2.2 : 1.25) * climbing * Math.min(1, goal ? 1 : d) / d : 0
  const ease = 1 - Math.exp(-dt * 9)
  const vx = w.vx + (tx * speed - w.vx) * ease, vz = w.vz + (tz * speed - w.vz) * ease
  // Slide along whatever is in the way
  const onX = footing(r, w.x + vx * dt, w.z, w.feet), okX = onX !== undefined
  const x = okX ? w.x + vx * dt : w.x, half = onX ?? w.feet
  const onZ = footing(r, x, w.z + vz * dt, half), okZ = onZ !== undefined
  const z = okZ ? w.z + vz * dt : w.z, feet = onZ ?? half
  if (!okX && !okZ) goal = null
  // Over steps the eyes glide instead of hopping
  const eye = w.eye + (feet + Math.min(EYE_HEIGHT, headroom(r, x, z, feet) - 0.14) - w.eye) * (1 - Math.exp(-dt * (feet < 0 ? 6 : 10)))
  return { ...w, x, z, feet, vx: okX ? vx : 0, vz: okZ ? vz : 0, yaw, eye, goal }
}

export const lookBy = (w: Walker, dx: number, dy: number): Walker =>
  ({ ...w, yaw: w.yaw + dx * 0.0032, pitch: Math.max(-1.35, Math.min(1.35, w.pitch + dy * 0.0032)) })

/** Whether the door stands open: it opens before someone walking up to it, and falls to once they have left. */
export function doorOpen(r: Room, w: Walker, k: Steps, open: boolean): boolean {
  if (!r.door || w.feet < -STEP) return false
  const dx = (r.door[0] + r.door[1]) / 2 - w.x, dz = (r.door[2] + r.door[3]) / 2 - w.z, far = Math.hypot(dx, dz)
  if (open) return far < 1.6
  const s = Math.sin(w.yaw), c = Math.cos(w.yaw)
  const [x, z] = w.goal && !k.f && !k.s ? [w.goal.x - w.x, w.goal.z - w.z] : [-s * k.f + c * k.s, -c * k.f - s * k.s]
  return far < 1.4 && dx * x + dz * z > 0.5 * far * Math.hypot(x, z)
}

/** Is the open plan's bedroom still the baked one (room, windows, furniture, materials)? To the centimetre. */
export function sameLayout(a: RoomLayout, b: RoomLayout): boolean {
  const key = (p: RoomLayout) => {
    const r = roomFrom(p)
    const n = (v: number) => Math.round(v * 100)
    return JSON.stringify([n(r.end), n(r.kz), n(r.ridge), n(r.knee), Object.entries(p.materials).sort(),
      p.windows.filter((w) => w.x0 < r.end).map((w) => [w.slope, n(w.x0), n(w.x1), n(w.s0), n(w.s1)].join()).sort(), p.furniture.filter((f) => f.corners.every((c) => c[0] < r.end))
      .map((f) => [f.type, ...f.corners.flat().map(n).sort((x, y) => x - y)].join()).sort()])
  }
  return !!a.partitions.length && !!b.partitions.length && key(a) === key(b)
}

/** The same for the landing: its door, roof windows, storage, closet and stairs. */
export function sameLanding(a: RoomLayout, b: RoomLayout): boolean {
  const n = (v = 0) => Math.round(v * 100)
  const key = (p: RoomLayout) => {
    const r = roomFrom(p)
    return JSON.stringify([n(p.geo.L), p.partitions.map((w) => [n(w.x), n(w.doorZ), n(w.doorW), w.hinge, w.swingTo]),
      p.windows.filter((w) => w.x0 >= r.end).map((w) => [w.slope, n(w.x0), n(w.x1), n(w.s0), n(w.s1)].join()).sort(),
      p.storage?.map((s) => [n(s.x0), n(s.xe), n(s.zf), n(s.zb), s.door]), p.closets?.map((c) => [n(c.x0), n(c.x1), n(c.zd), n(c.zb)]),
      p.stairHoles?.map((h) => h.map((q) => q.map(n)))])
  }
  return !!a.partitions.length && !!b.partitions.length && key(a) === key(b)
}

/** And for the hallway: its walls, doors, window, floors and both stairs. */
export function sameHallway(a: RoomLayout, b: RoomLayout): boolean {
  const n = (v = 0) => Math.round(v * 100)
  const key = ({ lower, below }: RoomLayout) => lower && below && JSON.stringify([
    n(below.y0), n(below.slab), n(below.px), Object.values(below.hall).map(n), [below.window.z0, below.window.w, below.window.h, below.window.sill].map(n),
    below.parts.filter((p) => p.kind === 'door').map((p) => [p.door, n(p.x), n(p.z)]), lower.floors.map((f) => [n(f.y), ...f.poly.flat().map(n)]),
  ])
  return key(a) !== undefined && key(a) === key(b)
}
