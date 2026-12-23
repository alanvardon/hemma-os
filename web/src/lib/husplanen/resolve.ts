// Resolves a saved plan to plain numbers for the Blender scripts, by calling
// the app's own geometry functions. Nothing here re-implements that maths.
import { ceilAt, deriveGeometry, slopePoint, type Geometry } from './attic'
import { PARTITION_DOOR_W, PARTITION_T } from './doors'
import { belowLayout, FF, oldStairs, oldStairsDetail } from './below'
import { closetGeom, furnitureChecks, railContext, skyHolesOk, skyRect, storageGeom } from './items'
import { bedsideScale, BEDROOM_LAMP } from './lamps'
import { floorsBelow } from './roomWalk'
import { sanitizePlan, type Item, type PlanV2 } from './plan'
import { isUpStair, planOf, railSegments, stairHoles, toWorld, type Pt, type UpStair } from './stairs'
import { solarPosition, stockholmWallTimeToUtc, sunVector } from './sun'
import { furnWarnings, wallInfo } from './warnings'

type Furniture = Extract<Item, { type: 'bed' | 'nightstand' | 'dresser' | 'rug' | 'wardrobe' | 'desk' | 'sofa' }>
const FURNITURE = new Set(['bed', 'nightstand', 'dresser', 'rug', 'wardrobe', 'desk', 'sofa'])
const isFurniture = (it: Item): it is Furniture => FURNITURE.has(it.type)

/** Approved moves, by item id. Only positions may differ from the saved plan. */
export type Moves = Record<string, { x?: number; z?: number }>
/** Swedish wall-clock moments, e.g. { clear: '2026-06-21 12:00' }. */
export type Moments = Record<string, string>

export const DEFAULT_MOMENTS: Moments = {
  overcast: '2026-05-10 09:00',
  midday: '2026-06-21 12:00',
  golden: '2026-09-22 08:30',
  night: '2026-11-15 21:00',
}

function overlap(a: [number, number][], b: [number, number][]) {
  // Quarter turns only: axis-aligned boxes.
  const box = (p: [number, number][]) => [0, 1].map((k) => [Math.min(...p.map((q) => q[k])), Math.max(...p.map((q) => q[k]))])
  const [A, B] = [box(a), box(b)]
  return [0, 1].every((k) => Math.min(A[k][1], B[k][1]) - Math.max(A[k][0], B[k][0]) > 0.001)
}

function furniture(geo: Geometry, plan: PlanV2, it: Furniture) {
  const { w, d, h, checks } = furnitureChecks(it)
  const corners = ([[-1, -1], [1, -1], [1, 1], [-1, 1]] as const).map(([a, b]) => toWorld(it, (a * w) / 2, (b * d) / 2) as [number, number])
  return {
    id: it.id, type: it.type, x: it.x, z: it.z, rot: it.rot, w, d, h, corners,
    warnings: furnWarnings(geo, plan, it, checks).warn.map((v) => v.code as string),
    ...(it.type === 'nightstand' ? { lampScale: bedsideScale(geo, plan.options.board, it, BEDROOM_LAMP) } : {}),
  }
}

/** Stairs up from the floor below, in the attic's coordinates: heights count from the attic floor. */
function upStair(geo: Geometry, plan: PlanV2, it: UpStair) {
  const P = planOf(plan.options.below, it)
  const at = (lx: number, y: number, lz: number) => {
    const [x, z] = toWorld(it, lx, lz)
    return [x, y - P.F, z] as [number, number, number]
  }
  const last = P.treads.filter((t) => !t.landing).at(-1)!, k = last.poly.length
  const back = last.straight ? (last.dir ? [2, 3] : [1, 2]) : [k - 1, 0]
  return {
    id: it.id, type: it.type, drop: P.F, rise: P.r, going: P.g, post: toWorld(it, ...P.pivot),
    opening: P.opening.map(([x, z]) => toWorld(it, x, z)), arrive: P.arrive,
    top: back.map((i) => toWorld(it, ...last.poly[i])), // where the last step meets the attic floor
    treads: P.treads.filter((t) => !t.landing).map((t) => {
      const poly = t.poly.map(([x, z]) => toWorld(it, x, z))
      // The edge you meet first on the way up: across the flight, or the winder's leading line
      return { y: t.t - P.F, poly, front: t.straight && !t.dir ? [poly[3], poly[0]] : [poly[0], poly[1]] }
    }),
    rails: railSegments(geo, plan, it, P, railContext(geo, plan)).map((p) => (p.kind === 'bar'
      ? { kind: p.kind, from: at(...p.p), to: at(...p.q), w: p.w, h: p.h }
      : { kind: p.kind, at: at(p.x, p.y, p.z), w: p.w, h: p.h })),
  }
}

/** The old stairs, from the hallway down to the ground floor, in the attic's coordinates. */
function oldStair(geo: Geometry, plan: PlanV2) {
  const B = plan.options.below
  const { it, P } = oldStairs(geo, B)
  const D = oldStairsDetail(it, P)
  const foot = -FF(B) - P.F
  const at = (p: Pt) => toWorld(it, ...p)
  const point = ([x, z]: Pt, y: number) => [x, foot + y, z] as [number, number, number]
  return {
    foot, rise: P.r, going: P.g, width: it.w,
    treads: P.treads.filter((t) => !t.landing).map((t, i) => ({ y: foot + t.t, poly: t.poly.map(at), front: [at(D.risers[i].a), at(D.risers[i].b)] })),
    nosing: D.nosing.map(at),
    string: D.string.map((s) => ({ tread: at(s.tread), well: at(s.well), top: foot + s.top, bottom: foot + s.bottom })),
    rail: {
      points: D.rail.pts.map((q) => point(at(q.p), q.y)),
      brackets: [...D.rail.brackets, ...D.rail.returns].map((q, i) => ({ wall: point(at(q.wall), q.y), rail: point(at(q.rail), q.y), end: i >= D.rail.brackets.length })),
    },
  }
}

export function resolvePlan(raw: unknown, moves: Moves = {}, moments: Moments = DEFAULT_MOMENTS) {
  const plan = sanitizePlan(raw)
  if (!plan) throw new Error('Not a usable plan')
  const moved: string[] = []
  for (const [id, to] of Object.entries(moves)) {
    const it = plan.items.find((i) => i.id === id)
    if (!it || !isFurniture(it)) throw new Error(`No furniture with id ${id}`)
    moved.push(`${it.type} ${id}: (${it.x.toFixed(3)}, ${it.z.toFixed(3)}) -> (${(to.x ?? it.x).toFixed(3)}, ${(to.z ?? it.z).toFixed(3)})`)
    Object.assign(it, to)
  }
  const geo = deriveGeometry(plan.options.attic)
  const board = plan.options.board
  const ok = skyHolesOk(geo, plan.items)
  const items = plan.items.filter(isFurniture).map((it) => furniture(geo, plan, it))
  const clashes: string[] = []
  const solid = items.filter((i) => i.type !== 'rug')
  solid.forEach((a, i) => solid.slice(i + 1).forEach((b) => {
    if (overlap(a.corners, b.corners)) clashes.push(`${a.id}/${b.id}`)
  }))
  const windows = plan.items.flatMap((it) => {
    if (it.type !== 'skylight' || !ok.has(it.id)) return []
    const r = skyRect(geo, it)
    const at = (inset: number) => ([[r.x0, r.s0], [r.x1, r.s0], [r.x1, r.s1], [r.x0, r.s1]] as const).map(([u, v]) => slopePoint(geo, it.slope, u, v, inset))
    return [{ id: it.id, slope: it.slope, ...r, roof: at(0), ceiling: at(board.includes(it.bay) ? geo.BOARD_D : 0) }]
  })
  const partitions = plan.items.flatMap((it) => {
    if (it.type !== 'wall') return []
    const { zc, dh } = wallInfo(geo, it)
    // The finished ceiling at the leaf's top corners. wallInfo measures to the roof.
    const clear = Math.min(...[-1, 1].map((s) => ceilAt(geo, board, it.x, zc + (s * PARTITION_DOOR_W) / 2)))
    return [{ id: it.id, x: it.x, t: PARTITION_T, door: it.door, doorW: PARTITION_DOOR_W, doorZ: zc, doorH: dh, ceilingAtCorner: clear, hinge: it.hinge, swingTo: it.swingTo }]
  })
  const stairs = plan.items.filter(isUpStair).map((it) => upStair(geo, plan, it))
  const holes = stairHoles(geo, plan, geo.KZ).holes
  const below = { ceil: plan.options.below.ceil, slab: plan.options.below.slab, ...belowLayout(geo, plan) }
  const down = oldStair(geo, plan)
  const { lat, lon, ridgeBearing } = plan.options.site
  const suns = Object.fromEntries(Object.entries(moments).map(([name, when]) => {
    const m = /^(\d{4})-(\d\d)-(\d\d) (\d\d):(\d\d)$/.exec(when)
    if (!m) throw new Error(`Bad moment ${when}`)
    const [y, mo, d, hh, mm] = m.slice(1).map(Number)
    const { altitude, azimuth } = solarPosition(stockholmWallTimeToUtc(y, mo, d, hh * 60 + mm), lat, lon)
    return [name, { when, altitude, azimuth, direction: sunVector(altitude, azimuth, ridgeBearing) }]
  }))
  return {
    geo: { L: geo.L, H: geo.H, KZ: geo.KZ, HALF: geo.HALF, THETA: geo.THETA, KNEE_H: geo.KNEE_H, SLEN: geo.SLEN, BOARD_D: geo.BOARD_D, BOARD_DY: geo.BOARD_DY, ROOF_T: geo.ROOF_T },
    ceiling: { ridge: ceilAt(geo, board, 1, 0), knee: ceilAt(geo, board, 1, geo.KZ) },
    board, materials: plan.materials, site: plan.options.site,
    windows, partitions, furniture: items, clashes, moved, suns,
    storage: plan.items.flatMap((it) => {
      if (it.type !== 'storage') return []
      const s = storageGeom(geo, plan, it)
      return [{ ...s, door: it.door, clear: ceilAt(geo, board, s.dc, s.zf) }] // finished ceiling over the door
    }),
    closets: plan.items.flatMap((it) => {
      if (it.type !== 'closet') return []
      const c = closetGeom(geo, plan, it)
      return [{ ...c, clear: ceilAt(geo, board, c.dc, c.zd) }]
    }),
    stairHoles: holes, stairs, below, oldStairs: down,
    lower: floorsBelow(below, stairs, down, holes),
  }
}
