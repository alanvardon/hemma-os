// Walking inside one baked attic room: walls, furniture and the sloping
// ceiling. The layout is the one the light was baked for, not the open plan.

export interface RoomLayout {
  geo: { KZ: number }
  ceiling: { ridge: number; knee: number }
  partitions: { x: number; t: number }[]
  furniture: { type: string; corners: number[][] }[]
  windows: { slope: string; x0: number; x1: number; s0: number; s1: number }[]
  materials: Record<string, string>
}
export interface Room {
  end: number
  kz: number
  ridge: number
  knee: number
  /** x0, x1, z0, z1 of each piece of furniture */
  blocks: [number, number, number, number][]
}
export interface Walker { x: number; z: number; vx: number; vz: number; yaw: number; pitch: number; eye: number; goal: { x: number; z: number } | null }
/** f: forward, s: right, turn: left, each -1..1 */
export interface Steps { f: number; s: number; turn: number; fast?: boolean }

export const EYE_HEIGHT = 1.62
const SHOULDER = 0.2
const LOWEST = 1.25

export function roomFrom(plan: RoomLayout): Room {
  const wall = plan.partitions.reduce((a, b) => (b.x < a.x ? b : a)) // the bedroom runs from the west gable to the first wall
  return {
    end: wall.x - wall.t / 2,
    kz: plan.geo.KZ,
    ridge: plan.ceiling.ridge,
    knee: plan.ceiling.knee,
    blocks: plan.furniture.filter((f) => f.type !== 'rug').map((f) => {
      const x = f.corners.map((c) => c[0]), z = f.corners.map((c) => c[1])
      return [Math.min(...x), Math.max(...x), Math.min(...z), Math.max(...z)]
    }),
  }
}

export const ceilingAt = (r: Room, z: number): number => r.ridge - ((r.ridge - r.knee) * Math.abs(z)) / r.kz

export function canStand(r: Room, x: number, z: number): boolean {
  if (x < 0.25 || x > r.end - 0.3 || ceilingAt(r, z) < LOWEST) return false
  return !r.blocks.some((b) => x > b[0] - SHOULDER && x < b[1] + SHOULDER && z > b[2] - SHOULDER && z < b[3] + SHOULDER)
}

/** Where to start: the free spot nearest the door end, facing the bed. */
export function startWalk(r: Room): Walker {
  for (let x = r.end - 0.6; x > 0.3; x -= 0.05) {
    for (const z of [0, 0.1, -0.1, 0.2, -0.2, 0.4, -0.4]) {
      if (canStand(r, x, z)) return { x, z, vx: 0, vz: 0, yaw: Math.PI / 2, pitch: -0.08, eye: EYE_HEIGHT, goal: null }
    }
  }
  return { x: r.end / 2, z: 0, vx: 0, vz: 0, yaw: Math.PI / 2, pitch: -0.08, eye: EYE_HEIGHT, goal: null }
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
