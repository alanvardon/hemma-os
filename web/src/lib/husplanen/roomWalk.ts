// Walking inside the baked attic: walls, furniture and the sloping ceiling.
// The layout is the one the light was baked for, not the open plan.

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
}
/** x0, x1, z0, z1 */
type Block = [number, number, number, number]
export interface Walker { x: number; z: number; vx: number; vz: number; yaw: number; pitch: number; eye: number; goal: { x: number; z: number } | null }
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
const LOWEST = 1.25

/** What stands on the landing: the wall on both sides of its door, storage, closet and the stairs with their railing. */
function landingBlocks(plan: RoomLayout, wall: RoomLayout['partitions'][number]): { blocks: Block[]; door: Block } {
  const kz = plan.geo.KZ, west = wall.x - wall.t / 2, east = wall.x + wall.t / 2
  const from = (wall.doorZ ?? 0) - (wall.doorW ?? 0) / 2, to = (wall.doorZ ?? 0) + (wall.doorW ?? 0) / 2
  const blocks: Block[] = [[west, east, -kz, from], [west, east, to, kz]]
  const half = 0.04 // of a storage or closet wall
  const deep = (front: number, back: number): [number, number] => [Math.min(front, back) - half, Math.max(front, back) + half]
  plan.storage?.forEach((s) => blocks.push([Math.max(s.x0, east), s.xe + half, ...deep(s.zf, s.zb)]))
  plan.closets?.forEach((c) => blocks.push([c.x0 - half, c.x1 + half, ...deep(c.zd, c.zb)]))
  const steps = (v: number[]) => [...new Set(v)].sort((a, b) => a - b)
  plan.stairHoles?.forEach((hole) => {
    // The opening is square-cut: every cell between its corners is wholly inside or out
    const xs = steps(hole.map((p) => p[0])), zs = steps(hole.map((p) => p[1]))
    for (let i = 1; i < xs.length; i++) for (let j = 1; j < zs.length; j++) {
      if (pip(hole, (xs[i - 1] + xs[i]) / 2, (zs[j - 1] + zs[j]) / 2)) blocks.push([xs[i - 1] - half, xs[i] + half, zs[j - 1] - half, zs[j] + half])
    }
  })
  return { blocks, door: [west, east, from, to] }
}

/** The bedroom alone, or with the landing beyond its door. */
export function roomFrom(plan: RoomLayout, landing = false): Room {
  const wall = plan.partitions.reduce((a, b) => (b.x < a.x ? b : a)) // the bedroom runs from the west gable to the first wall
  const home = wall.x - wall.t / 2
  const more = landing && plan.geo.L ? landingBlocks(plan, wall) : undefined
  return {
    home,
    end: more ? plan.geo.L! : home,
    ...(more ? { door: more.door } : {}),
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

export function canStand(r: Room, x: number, z: number): boolean {
  if (x < 0.25 || x > r.end - 0.3 || ceilingAt(r, z) < LOWEST) return false
  const inside = (b: Block) => x > b[0] - SHOULDER && x < b[1] + SHOULDER && z > b[2] - SHOULDER && z < b[3] + SHOULDER
  return !(r.shut && r.door && inside(r.door)) && !r.blocks.some(inside)
}

/** Where to start: the free spot nearest the door end, facing the bed. */
export function startWalk(r: Room): Walker {
  for (let x = r.home - 0.6; x > 0.3; x -= 0.05) {
    for (const z of [0, 0.1, -0.1, 0.2, -0.2, 0.4, -0.4]) {
      if (canStand(r, x, z)) return { x, z, vx: 0, vz: 0, yaw: Math.PI / 2, pitch: -0.08, eye: EYE_HEIGHT, goal: null }
    }
  }
  return { x: r.home / 2, z: 0, vx: 0, vz: 0, yaw: Math.PI / 2, pitch: -0.08, eye: EYE_HEIGHT, goal: null }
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
  const speed = d ? (k.fast ? 2.2 : 1.25) * Math.min(1, goal ? 1 : d) / d : 0
  const ease = 1 - Math.exp(-dt * 9)
  const vx = w.vx + (tx * speed - w.vx) * ease, vz = w.vz + (tz * speed - w.vz) * ease
  // Slide along whatever is in the way
  const okX = canStand(r, w.x + vx * dt, w.z)
  const x = okX ? w.x + vx * dt : w.x
  const okZ = canStand(r, x, w.z + vz * dt)
  const z = okZ ? w.z + vz * dt : w.z
  if (!okX && !okZ) goal = null
  const eye = w.eye + (Math.min(EYE_HEIGHT, ceilingAt(r, z) - 0.14) - w.eye) * (1 - Math.exp(-dt * 10))
  return { ...w, x, z, vx: okX ? vx : 0, vz: okZ ? vz : 0, yaw, eye, goal }
}

export const lookBy = (w: Walker, dx: number, dy: number): Walker =>
  ({ ...w, yaw: w.yaw + dx * 0.0032, pitch: Math.max(-1.35, Math.min(1.35, w.pitch + dy * 0.0032)) })

/** Whether the door stands open: it opens before someone walking up to it, and falls to once they have left. */
export function doorOpen(r: Room, w: Walker, k: Steps, open: boolean): boolean {
  if (!r.door) return false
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
