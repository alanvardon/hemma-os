// The tour that "Show" plays (plan 212): the house from outside with its lamps
// on, the bedroom, the roof windows, the stairs, any other room, the evening,
// and the plan from above. Pure: from the geometry and the plan to an ordered
// list of shots, each a slow move from one pose to another. What the plan has
// none of is left out, and every pose inside stays under the roof, clear of
// tall furniture, whatever the plan is.

import { clamp, roofY, type Geometry } from './attic'
import { PARTITION_T } from './doors'
import { closetGeom, furnitureChecks, skyHolesOk, skyRect, storageGeom } from './items'
import type { Camera, Pt3 } from './measure'
import { footprintHalf, isFurniture } from './placement'
import type { Item, PlanV2 } from './plan'
import { isUpStair, planOf, stairCorners, stairsInside, toWorld } from './stairs'
import { computeZones, type Zones } from './zones'

export type ShotId = 'house' | 'bedroom' | 'windows' | 'stairs' | 'room' | 'evening' | 'above'

/** What a shot is about: the words over it are made from this. Metres and square metres. */
export interface ShotAbout {
  itemId?: string
  /** Which room from the west, from 1; left out when there is only one. */
  room?: number
  /** The whole floor. */
  area?: number
  /** The room's living area, and how much of that has standing height. */
  boa?: number
  stand?: number
  /** Roof windows, and their size when they all have the same. */
  count?: number
  size?: string
  /** The floor between the gables and between the knee walls. */
  length?: number
  width?: number
}

export interface Shot {
  id: ShotId
  from: Camera
  to: Camera
  /** Field of view in degrees; null for the 3D view's own. */
  fov: number | null
  /** How long the move takes. */
  ms: number
  /** Daylight, or dark out with the lamps on. */
  light: 'day' | 'night'
  /** The camera is in the attic. */
  inside: boolean
  about: ShotAbout
}

export interface TourOptions {
  /** The window is taller than wide: stand further off outside, and see wider inside. */
  tall?: boolean
  /** The plan's zones, when they are at hand. */
  zones?: Zones
}

/** How far down the camera may tilt up from (the 3D view's own limit is a little further). */
export const MAX_POLAR = Math.PI * 0.61

const MS = 7600
/** The length of house the outside poses were made for. */
const LENGTH = 8.5
const REACH = 26
const RISE = 1 / Math.tan(Math.PI - MAX_POLAR)
/** Smaller rooms than this are not worth a shot of their own, m² of living area. */
const ROOM_MIN = 4
const WALL_GAP = 0.3

interface Room { a: number; b: number; boa: number; stand: number }
interface Box { x0: number; x1: number; z0: number; z1: number; h: number }
/** A camera move before it is fitted to the attic: poses at the start and the end. */
interface Move { from: Camera; to: Camera }

/** What the camera could end up inside, or behind. */
function tallThings(geo: Geometry, plan: PlanV2): Box[] {
  const box = (x0: number, x1: number, z0: number, z1: number, h: number): Box => ({ x0: Math.min(x0, x1), x1: Math.max(x0, x1), z0: Math.min(z0, z1), z1: Math.max(z0, z1), h })
  return plan.items.flatMap((it): Box[] => {
    if (isFurniture(it)) {
      const { h } = furnitureChecks(it)
      const half = footprintHalf(it)
      return h > 1.1 ? [box(it.x - half.x, it.x + half.x, it.z - half.z, it.z + half.z, h)] : []
    }
    if (it.type === 'storage') {
      const s = storageGeom(geo, plan, it)
      return [box(s.x0, s.xe, s.zf, s.zb, geo.H)]
    }
    if (it.type === 'closet') {
      const c = closetGeom(geo, plan, it)
      return [box(c.x0, c.x1, c.zd, c.zb, geo.H)]
    }
    return []
  })
}

const within = (b: Box, [x, y, z]: Pt3, gap: number) => x > b.x0 - gap && x < b.x1 + gap && z > b.z0 - gap && z < b.z1 + gap && y < b.h + gap / 2
const lerp = (a: Pt3, b: Pt3, k: number): Pt3 => [a[0] + (b[0] - a[0]) * k, a[1] + (b[1] - a[1]) * k, a[2] + (b[2] - a[2]) * k]

/** Whether the move goes through something tall, or has it in the way of what it looks at. */
function blocked(m: Move, boxes: readonly Box[]): boolean {
  for (let i = 0; i <= 4; i++) {
    const p = lerp(m.from.p, m.to.p, i / 4)
    const t = lerp(m.from.t, m.to.t, i / 4)
    for (const b of boxes) {
      if (within(b, p, 0.2)) return true
      if (within(b, t, 0)) continue // that is what it looks at
      for (let k = 0.1; k < 0.95; k += 0.1) if (within(b, lerp(p, t, k), 0)) return true
    }
  }
  return false
}

export function tour(geo: Geometry, plan: PlanV2, { tall = false, zones = computeZones(geo, plan) }: TourOptions = {}): Shot[] {
  const { L, KZ, SLOPE } = geo
  const { items } = plan
  const k = Math.max(1, L / LENGTH)
  const boxes = tallThings(geo, plan)
  const rooms: Room[] = zones.segs.map((s) => ({ a: s.a, b: s.b, boa: s.boa * zones.cellArea, stand: s.stand * zones.cellArea }))
  const roomAt = (x: number): Room => rooms.find((r) => x >= r.a && x <= r.b) ?? rooms[0]
  const roomFacts = (r: Room): ShotAbout => ({ ...(rooms.length > 1 && { room: rooms.indexOf(r) + 1 }), boa: r.boa, stand: r.stand })
  const biggest = (list: readonly Room[]): Room | undefined => list.reduce<Room | undefined>((best, r) => (best && best.boa >= r.boa ? best : r), undefined)
  /** Where in the room a camera may stand along x. */
  const span = (r: Room): [number, number] => {
    const a = r.a > 0 ? r.a + PARTITION_T / 2 : 0
    const b = r.b < L ? r.b - PARTITION_T / 2 : L
    const gap = Math.min(WALL_GAP, Math.max(0, b - a) / 2)
    return [a + gap, Math.max(a + gap, b - gap)]
  }

  // Under the roof, as low as it is in an insulated bay. That space is convex:
  // a straight move between two points in it stays in it.
  const ceiling = roofY(geo, 0) - geo.BOARD_DY
  const zMax = clamp((ceiling - Math.min(1.35, ceiling * 0.8)) / SLOPE, 0, KZ - 0.15)
  const under = ([x, y, z]: Pt3, r: Room): Pt3 => {
    const [a, b] = span(r)
    const zz = clamp(z, -zMax, zMax)
    return [clamp(clamp(x, a, b), 0.1, L - 0.1), clamp(y, 0.3, Math.max(0.3, ceiling - Math.abs(zz) * SLOPE - 0.12)), zz]
  }
  /** The pose with its camera in the room, something ahead to look at (`dir` along x) and no steeper up than the view allows. */
  const fit = (c: Camera, r: Room, dir: number): Camera => {
    const p = under(c.p, r)
    const t: Pt3 = [...c.t]
    if ((t[0] - p[0]) * dir < 0.5 && Math.hypot(t[0] - p[0], t[2] - p[2]) < 0.5) t[0] = p[0] + dir * 0.5
    t[1] = Math.min(t[1], p[1] + Math.hypot(t[0] - p[0], t[2] - p[2]) * RISE * 0.95)
    return { p, t }
  }
  /**
   * The move as it was meant, or if something tall is in the way: from the
   * other side of the middle, along the middle, or from closer by.
   */
  const inside = (m: Move, r: Room, dir: number): Move => {
    const tries: Move[] = []
    for (const near of [1, 0.7, 0.45]) {
      for (const side of [1, -1, 0]) {
        const move = (c: Camera): Camera => fit({ p: [c.t[0] + (c.p[0] - c.t[0]) * near, c.p[1], c.p[2] * side], t: c.t }, r, dir)
        tries.push({ from: move(m.from), to: move(m.to) })
      }
    }
    return tries.find((t) => !blocked(t, boxes)) ?? tries[0]
  }

  const seen = new Set<Room>()
  const shots: Shot[] = []
  const add = (id: ShotId, m: Move, fov: number | null, light: Shot['light'], about: ShotAbout, room?: Room) => {
    if (room) seen.add(room)
    shots.push({ id, ...m, fov: fov && fov + (tall ? 16 : 0), ms: MS, light, inside: !!room, about })
  }
  /** From one end of a room along it. */
  const along = (id: ShotId, r: Room, light: Shot['light'], dir: number) => {
    const [a, b] = span(r)
    const start = dir > 0 ? a : b
    const go = Math.min(1.2, (b - a) * 0.3)
    const t = (y: number): Pt3 => [start + dir * Math.max(2.4, b - a), y, 0]
    add(id, inside({ from: { p: [start, 1.58, 0.4], t: t(1.05) }, to: { p: [start + dir * go, 1.5, 0.15], t: t(0.95) } }, r, dir), 62, light, roomFacts(r), r)
  }

  // outside
  const out = (dx: number, dy: number, dz: number): Pt3 => {
    const s = Math.min(k, REACH / Math.hypot(dx, dy, dz))
    return [L / 2 + dx * s, 0.55 + dy * s, dz * s]
  }
  const middle: Pt3 = [L / 2, 0.55, 0]
  // across the house, or in an upright window from above one end, so that its length runs up the picture
  const [start, end] = tall ? [out(13.1, 14.9, 7), out(10.9, 12.4, 5.8)] : [out(5.4, 5.75, 8.4), out(3.4, 4.45, 6.3)]
  add('house', { from: { p: start, t: middle }, to: { p: end, t: middle } }, tall ? 44 : null, 'night', { area: zones.floor * zones.cellArea })

  // the bed, from where there is most room to stand back
  const bed = items.find((i) => i.type === 'bed')
  const atBed = (id: ShotId, light: Shot['light'], far: number, closer: number, z: [number, number], ys: [number, number]) => {
    if (!bed) return
    const r = roomAt(bed.x)
    const [a, b] = span(r)
    const back = b - bed.x >= bed.x - a ? 1 : -1
    const d = Math.max(0.6, Math.min(far, back > 0 ? b - bed.x : bed.x - a))
    const pose = (dist: number, y: number, zz: number, ty: number): Camera => ({ p: [bed.x + back * dist, y, zz], t: [bed.x - back * 0.4, ty, clamp(bed.z, -zMax, zMax) * 0.6] })
    const near = d - Math.min(closer, d * 0.32)
    const [d0, d1] = light === 'day' ? [d, near] : [near, d]
    add(id, inside({ from: pose(d0, ys[0], z[0], 0.75), to: pose(d1, ys[1], z[1], 0.72) }, r, -back), 60, light, { itemId: bed.id, ...roomFacts(r) }, r)
  }
  const main = biggest(rooms)
  if (bed) atBed('bedroom', 'day', 3.3, 1.05, [0.75, 0.45], [1.5, 1.3])
  else if (main) along('room', main, 'day', 1)

  // the roof windows that are drawn, by the first of them
  const holesOk = skyHolesOk(geo, items)
  const windows = items.filter((i) => i.type === 'skylight').filter((i) => holesOk.has(i.id))
  if (windows.length) {
    const it = windows[0]
    const rect = skyRect(geo, it)
    const s = (rect.s0 + rect.s1) / 2
    const side = it.slope === 'S' ? 1 : -1
    const c: Pt3 = [(rect.x0 + rect.x1) / 2, s * geo.SIN, side * (geo.HALF - s * geo.COS)]
    const r = roomAt(c[0])
    const [a, b] = span(r)
    const to = b - c[0] >= 1.3 || b - c[0] >= c[0] - a ? 1 : -1
    const size = windows.every((w) => w.size === it.size) ? it.size : undefined
    add('windows', inside({
      from: { p: [c[0] + to * 1.3, 1.05, -side * 0.95], t: [c[0] - to * 0.1, c[1] - 0.15, c[2]] },
      to: { p: [c[0] + to * 0.75, 1.2, -side * 0.7], t: c },
    }, r, -to), 62, 'day', { itemId: it.id, count: windows.length, ...(size && { size }) }, r)
  }

  // the stairs, down through the opening in the floor
  const stairs = items.find((i): i is Extract<Item, { type: 'stairs' | 'curved' | 'spiral' }> => (i.type === 'stairs' && stairsInside(geo, i)) || isUpStair(i))
  if (stairs) {
    const hole = stairs.type === 'stairs' ? stairCorners(stairs) : planOf(plan.options.below, stairs).opening.map(([x, z]) => toWorld(stairs, x, z))
    const xs = hole.map(([x]) => clamp(x, 0, L))
    const zs = hole.map(([, z]) => clamp(z, -KZ, KZ))
    const [x0, x1] = [Math.min(...xs), Math.max(...xs)]
    const cx = (x0 + x1) / 2
    const cz = (Math.min(...zs) + Math.max(...zs)) / 2
    const r = roomAt(cx)
    const [a, b] = span(r)
    const back = x0 - a >= 0.9 || x0 - a >= b - x1 ? -1 : 1
    const edge = back < 0 ? x0 : x1
    const side = cz > 0 ? -1 : 1
    const t = (y: number): Pt3 => [cx - back * 0.2, y, cz * 0.65]
    add('stairs', inside({
      from: { p: [edge + back * 1.5, 1.65, side * 0.55], t: t(0.45) },
      to: { p: [edge + back * 0.7, 1.55, side * 0.35], t: t(0.2) },
    }, r, -back), 64, 'day', { itemId: stairs.id }, r)
  }

  // a room that nothing above has shown
  const other = biggest(rooms.filter((r) => !seen.has(r) && r.boa >= ROOM_MIN))
  if (other) along('room', other, 'day', 1)

  if (bed) atBed('evening', 'night', 2.9, 0.7, [-0.75, -0.5], [1.35, 1.5])
  else if (main) along('evening', main, 'night', -1)

  // from above, the house's length along the window's
  const up = (y: number): Camera => ({ p: tall ? [L / 2 + 0.02, Math.min(REACH, y * k * 1.1), 0] : [L / 2, Math.min(REACH, y * k), 0.02], t: [L / 2, 0, 0] })
  add('above', { from: up(13), to: up(11) }, null, 'day', { length: L, width: 2 * KZ })
  return shots
}
