import { describe, expect, it } from 'vitest'
import { ATTIC_DEF, atticOf, deriveGeometry } from './attic'
import { BELOW_DEF } from './below'
import { railContext } from './items'
import { examplePlan, type CurvedItem } from './plan'
import { clipBox, curvedPlan, isUpStair, openSideRail, pip, planOf, railSegments, stairHoles, toWorld, type RailPart, type StairPlan } from './stairs'
import { stairInfo } from './warnings'
import { expectClose, FIXTURE_NAMES, goldPlan, type GoldMesh } from './testkit'

const planShape = (P: StairPlan) => ({
  n: P.n, r: P.r, g: P.g, F: P.F, treads: P.treads, opening: P.opening, arrive: P.arrive, turn: P.turn, pivot: P.pivot, a: P.a, wk: P.wk, landing: P.landing, spiral: !!P.spiral,
})

describe('planOf — treads and openings, parity with v41', () => {
  it.each(FIXTURE_NAMES)('%s: every curved and spiral stair', (name) => {
    const { gold, plan } = goldPlan(name)
    for (const it of plan.items.filter(isUpStair)) expectClose(planShape(planOf(plan.options.below, it)), gold.info[it.id].P, 1e-3, it.id)
  })
})

describe('stairHoles — world openings and overlap clashes', () => {
  it.each(FIXTURE_NAMES)('%s: clipped to KZ, HALF and the floor below', (name) => {
    const { gold, plan, geo } = goldPlan(name)
    for (const [k, lim] of [['KZ', geo.KZ], ['HALF', geo.HALF], ['hw', plan.options.below.hw]] as const) {
      const h = stairHoles(geo, plan, lim)
      expectClose(h.holes, gold.holes[k].holes, 1e-3, k)
      expect([...h.clash], k).toEqual(gold.holes[k].clash)
    }
  })
})

/** Rail parts as the meshes v41 draws for them (BoxGeometry size, centre, x-axis direction). */
function railMeshes(parts: RailPart[]) {
  return parts.map((p) => {
    if (p.kind === 'box') return { params: [p.w, p.h, p.d], pos: [p.x, p.y, p.z], dir: [1, 0, 0] }
    const d = [p.q[0] - p.p[0], p.q[1] - p.p[1], p.q[2] - p.p[2]]
    const len = Math.hypot(d[0], d[1], d[2])
    return { params: [len, p.h, p.w], pos: [(p.p[0] + p.q[0]) / 2, (p.p[1] + p.q[1]) / 2, (p.p[2] + p.q[2]) / 2], dir: d.map((v) => v / len) }
  })
}
const goldBoxes = (ms: GoldMesh[]) => ms.map((m) => ({ params: [m.params.width, m.params.height, m.params.depth], pos: m.pos, dir: m.dir }))

describe('railSegments — guard and banister, parity with v41 stairRails', () => {
  // v41 left the edge beside the top flight open, where the banister dips below
  // the attic floor. The guards of the two edges that meet at the post, and the
  // top flight's balusters, are ours: see the next test.
  it.each(FIXTURE_NAMES)('%s: all but the two edges at the post', (name) => {
    const { gold, plan, geo } = goldPlan(name)
    const ctx = railContext(geo, plan)
    for (const it of plan.items) {
      if (it.type !== 'curved') continue
      const P = planOf(plan.options.below, it)
      const [px, pz] = P.pivot, side = Math.sign(P.opening[P.arrive][1] - pz)
      const ours = (m: { params: number[]; pos: number[] }) => {
        const [x, y, z] = m.pos
        const guard = y > P.F && Math.abs(z - (pz + side * 0.04)) < 0.02 && x < px + 0.02 // beside the lower flight
        const beside = Math.abs(x - (px - 0.04)) < 0.02 && y > P.F // beside the top flight
        const top = Math.abs(x - (px + 0.04)) < 0.002 && m.params[0] === 0.025 // balusters on the top flight
        return guard || beside || top
      }
      const rest = <T extends { params: number[]; pos: number[] }>(ms: T[]) => ms.filter((m) => !ours(m))
      const parts = railSegments(geo, plan, it, P, ctx)
      expectClose(rest(railMeshes(parts)), rest(goldBoxes(gold.info[it.id].rails as GoldMesh[]) as { params: number[]; pos: number[] }[]), 1e-3, it.id)
    }
  })

  it.each(['L', 'R'] as const)('guards the attic floor along the top flight, turning %s', (turn) => {
    const plan = examplePlan()
    plan.options.board = [0, 1, 2, 3, 4, 5, 6]
    // Placed so that the roof is high enough all along the edge
    const it: CurvedItem = { id: 'c', type: 'curved', x: 4, z: turn === 'R' ? -0.5 : 0.5, rot: 0, turn, a: 4, w: 0.65, risers: 13 }
    plan.items = [it]
    const geo = deriveGeometry(atticOf(plan.options.attic)), P = planOf(plan.options.below, it)
    const parts = railSegments(geo, plan, it, P, railContext(geo, plan))
    const [px, pz] = P.pivot, last = P.opening[P.arrive][1]
    const level = parts.filter((p) => p.kind === 'bar').find((p) => p.p[1] === p.q[1] && Math.abs(p.p[0] - p.q[0]) < 1e-9 && Math.abs(p.p[0] - px) < 0.1)!
    // On the floor, 4 cm from the edge, 0.9 m high, from the corner post to the top step
    expect(level.p[0]).toBeCloseTo(px - 0.04)
    expect(level.p[1] + level.h / 2).toBeCloseTo(P.F + 0.895)
    const corner = pz + 0.04 * Math.sign(last - pz)
    expect([level.p[2], level.q[2]].sort((a, b) => a - b)).toEqual([corner, last].sort((a, b) => a - b).map((v) => expect.closeTo(v)))
    // Nothing wider than 10 cm passes between its uprights
    const up = parts.filter((p) => p.kind === 'box').filter((p) => Math.abs(p.x - (px - 0.04)) < 1e-6 && p.y > P.F).map((p) => [p.z - p.d / 2, p.z + p.d / 2]).sort((a, b) => a[0] - b[0])
    up.slice(1).forEach((u, i) => expect(u[0] - up[i][1]).toBeLessThan(0.1))
    // The two guards share one corner post
    const posts = parts.filter((p) => p.kind === 'box').filter((p) => p.w === 0.07 && Math.hypot(p.x - px, p.z - pz) < 0.1)
    expect(posts).toHaveLength(1)
    // The banister stays, and has balusters only where one could fall through under the floor
    const [step] = parts.filter((p) => p.kind === 'bar').filter((p) => Math.abs(p.p[0] - (px + 0.04)) < 1e-9)
    expect(step.q[1]).toBeCloseTo(P.F + 0.9)
    const low = parts.filter((p) => p.kind === 'box').filter((p) => Math.abs(p.x - (px + 0.04)) < 1e-9)
    expect(low.length).toBeGreaterThan(3)
    low.forEach((p) => expect(p.y - p.h / 2).toBeLessThan(P.F - plan.options.below.slab))
  })
})

describe('openSideRail — a banister where no wall closes the outer side', () => {
  // The hallway below spans z −2.1 … 0.2 and ends at x = 8.5
  const build = (over: Partial<CurvedItem> = {}) => {
    const plan = examplePlan()
    const it: CurvedItem = { id: 'c', type: 'curved', x: 5.7, z: -0.8, rot: 0, turn: 'R', a: 5, w: 0.7, risers: 13, ...over }
    plan.items = [it]
    const geo = deriveGeometry(atticOf(plan.options.attic)), B = plan.options.below, P = planOf(B, it)
    const parts = openSideRail(geo, it, P, B, railContext(geo, plan))
    const m = it.turn === 'R' ? -1 : 1, x1 = P.pivot[0] + it.w, z1 = (it.w / 2) * m
    // Distance along the outer edge: up the first flight, round the corner, up the last
    const along = (x: number, z: number) => (Math.abs(z - z1) < 0.03 && x < x1 - 0.03 ? x : x1 + Math.abs(z - z1))
    const fronts = P.treads.map((t) => ({ y: t.t, s: Math.min(...t.poly.filter(([x, z]) => Math.abs(z - z1) < 1e-9 || Math.abs(x - x1) < 1e-9).map(([x, z]) => (Math.abs(z - z1) < 1e-9 ? x : x1 + Math.abs(z - z1)))) }))
    return { it, P, parts, along, fronts, x1, z1, ceil: P.F - B.slab }
  }
  const bars = (parts: RailPart[]) => parts.filter((p) => p.kind === 'bar')
  const uprights = (parts: RailPart[]) => parts.filter((p) => p.kind === 'box').filter((p) => p.h > p.w && p.h > p.d)

  it('follows the first flight 0.9 m above the tread fronts until the attic floor stops it', () => {
    const { parts, fronts, x1, ceil } = build()
    const [rail, ...more] = bars(parts)
    expect(more).toEqual([])
    const top = (x: number) => rail.p[1] + ((x - rail.p[0]) * (rail.q[1] - rail.p[1])) / (rail.q[0] - rail.p[0]) + rail.h / 2
    // 13 rises of 2.58 / 13 m, going 0.24: at the middle of the first tread the line of the fronts is 1.5 rises up
    expect(rail.p[0]).toBeCloseTo(0.12)
    expect(top(0.12)).toBeCloseTo(1.5 * (2.58 / 13) + 0.9)
    for (const f of fronts.filter((f) => f.s > 0.12 && f.s < rail.q[0])) expect(top(f.s) - f.y).toBeGreaterThanOrEqual(0.9 - 1e-9)
    expect(rail.q[0]).toBeLessThan(x1)
    expect(rail.q[1]).toBeGreaterThan(ceil - 0.06)
    parts.forEach((p) => expect(p.kind === 'bar' ? Math.max(p.p[1], p.q[1]) : p.y + p.h / 2).toBeLessThanOrEqual(ceil + 1e-9))
  })

  it.each([['R', -0.8, 5], ['R', -0.8, 2], ['R', -0.8, 0]] as const)('leaves no gap a 10 cm ball could pass, turning %s from z %d after %d steps', (turn, z, a) => {
    const { parts, along, fronts, ceil } = build({ turn, z, a })
    const up = uprights(parts).map((p) => ({ s: along(p.x, p.z), half: Math.max(p.w, p.d) / 2, lo: p.y - p.h / 2, hi: p.y + p.h / 2 })).sort((p, q) => p.s - q.s)
    up.slice(1).forEach((u, i) => expect(u.s - u.half - (up[i].s + up[i].half)).toBeLessThan(0.1))
    // Each stands on its step, and past the last of them the step is within 10 cm of the rail under the ceiling
    const step = (s: number) => fronts.filter((f) => f.s <= s + 1e-9).at(-1)!.y
    up.filter((u) => u.half < 0.02).forEach((u) => expect(u.lo).toBeCloseTo(step(u.s)))
    expect(ceil - 0.035 - step(up.at(-1)!.s + 0.1)).toBeLessThan(0.1)
  })

  it('takes the handrail round the corner when the turn comes first', () => {
    const { parts, along, fronts, ceil } = build({ a: 2 })
    const [first, second] = bars(parts)
    expect(second.p).toEqual(first.q.map((v) => expect.closeTo(v)))
    expect(second.q[1]).toBeGreaterThan(ceil - 0.06)
    for (const r of [first, second]) {
      const s0 = along(r.p[0], r.p[2]), s1 = r === first ? r.q[0] : along(r.q[0], r.q[2])
      for (const f of fronts.filter((f) => f.s > s0 && f.s < s1)) expect(r.p[1] + ((f.s - s0) * (r.q[1] - r.p[1])) / (s1 - s0) + r.h / 2 - f.y).toBeGreaterThanOrEqual(0.9 - 1e-9)
    }
  })

  it('starts at the corner where the first flight runs along a wall', () => {
    const { parts, z1, x1 } = build({ z: -1.7 }) // outer edge 5 cm from the wall
    expect(parts.length).toBeGreaterThan(0)
    parts.forEach((p) => p.kind === 'box' && expect(Math.abs(p.z - z1) > 0.05 || Math.abs(p.x - x1) < 0.05).toBe(true))
  })

  it('ends at the corner where the last flight runs along the end wall', () => {
    const { parts, x1, z1 } = build({ x: 6.55 }) // 8.5 − (6.55 + 1.2 + 0.7) = 5 cm
    expect(bars(parts)).toHaveLength(1)
    parts.forEach((p) => p.kind === 'box' && expect(Math.abs(p.z - z1) < 0.05 && p.x <= x1).toBe(true))
  })

  it('draws nothing between two walls, nor for straight and spiral stairs', () => {
    expect(build({ x: 6.55, z: -1.7 }).parts).toEqual([])
    expect(build({ turn: 'N' }).parts).toEqual([])
    const plan = examplePlan(), geo = deriveGeometry(atticOf(plan.options.attic)), B = plan.options.below
    const it = { id: 's', type: 'spiral', x: 6, z: -1, rot: 0, d: 1.4, deg: 330, dir: 'cw', risers: 13 } as const
    expect(openSideRail(geo, it, planOf(B, it), B, railContext(geo, plan))).toEqual([])
  })

  it('is mirrored for a left turn', () => {
    const plan = examplePlan(), geo = deriveGeometry(atticOf(plan.options.attic)), B = plan.options.below
    const side = (turn: 'L' | 'R') => {
      const it: CurvedItem = { id: 'c', type: 'curved', x: 5.7, z: 0, rot: 0, turn, a: 5, w: 0.7, risers: 13 }
      return openSideRail(geo, it, planOf(B, it), B, { obstacles: [], hall: { xw: 0, za: -2, zb: 2 } })
    }
    const flip = (p: RailPart): RailPart => (p.kind === 'box' ? { ...p, z: -p.z } : { ...p, p: [p.p[0], p.p[1], -p.p[2]], q: [p.q[0], p.q[1], -p.q[2]] })
    expectClose(side('L').map(flip), side('R'), 1e-9)
    expect(side('L').length).toBeGreaterThan(10)
  })
})

describe('hand-verified stairs', () => {
  it('the owner-like old stairs: 14 rises, 5 straight + 7 winders + 1 straight', () => {
    const { gold } = goldPlan('owner-like')
    const P = gold.below.old as { P: { n: number; a: number; wk: number; treads: { straight?: boolean; dir?: string }[] }; it: { b: number } }
    expect(P.P.n).toBe(14)
    expect([P.P.a, P.P.wk, P.it.b]).toEqual([5, 7, 1])
    expect(P.P.treads).toHaveLength(13) // 13 steps before the landing
  })

  it('a quarter turn of three winders: 30° / 60° splits, mirrored for a right turn', () => {
    const B = { ...BELOW_DEF }
    const L = curvedPlan(B, { x: 0, z: 0, rot: 0, turn: 'L', a: 2, w: 0.9, risers: 12 })
    const R = curvedPlan(B, { x: 0, z: 0, rot: 0, turn: 'R', a: 2, w: 0.9, risers: 12 })
    expect(L.n).toBe(12)
    expect(L.r).toBeCloseTo(2.58 / 12, 12)
    expect(L.treads).toHaveLength(11)
    const k = Math.tan(Math.PI / 6) * 0.9
    expect(L.treads[2].poly[2][0]).toBeCloseTo(2 * 0.24 + k, 12)
    expectClose(R.treads.map((t) => t.poly.map(([x, z]) => [x, -z])), L.treads.map((t) => t.poly), 1e-12)
    expect(L.arrive).toBe(2)
  })

  it('the 5 cm opening rule: opening starts where the floor underside comes within 2.0 m of a head', () => {
    // F = 2.58, slab 0.28: a tread counts once its top is above 0.30 m
    const P = curvedPlan({ ...BELOW_DEF }, { x: 0, z: 0, rot: 0, turn: 'N', a: 0, w: 0.9, risers: 12 })
    expect(P.opening[0][0]).toBeCloseTo(0.24, 12) // tread 2 (t = 0.43) is the first above 0.30 → xs = 1 · g
  })

  it('a straight flight: Blondel 2·rise + going, warning only outside 59–66 cm', () => {
    const geo = deriveGeometry(ATTIC_DEF)
    const s = stairInfo(geo, { id: 's', type: 'stairs', x: 4.25, z: 0, rot: 0, w: 0.9, run: 3.6, drop: 2.58 }, [])
    expect(s.n).toBe(14)
    expect(s.blondel).toBeCloseTo((2 * 2.58) / 14 + 3.6 / 14, 12)
    expect(s.warn.map((w) => w.code)).toEqual([])
  })

  it('a rise over 20 cm is flagged (only reachable below the 1.8 m drop sanitize allows)', () => {
    const geo = deriveGeometry(ATTIC_DEF)
    const s = stairInfo(geo, { id: 's', type: 'stairs', x: 4.25, z: 0, rot: 0, w: 0.9, run: 1.2, drop: 0.62 }, [])
    expect(s.n).toBe(3)
    expect(s.warn.find((w) => w.code === 'stairs-steep-rise')?.params).toEqual({ rise: 20.7 })
  })
})

describe('geometry primitives', () => {
  it('toWorld rotates local x toward −z for a positive rotation', () => {
    const [x, z] = toWorld({ x: 1, z: 1, rot: 90 }, 1, 0)
    expect(x).toBeCloseTo(1, 12)
    expect(z).toBeCloseTo(0, 12)
  })

  it('pip and clipBox', () => {
    const sq: [number, number][] = [[0, 0], [2, 0], [2, 2], [0, 2]]
    expect(pip(sq, 1, 1)).toBe(true)
    expect(pip(sq, 3, 1)).toBe(false)
    expect(clipBox(sq, 1, 3, -1, 1)).toEqual([[1, 0], [2, 0], [2, 1], [1, 1]])
    expect(clipBox(sq, 5, 6, 0, 1)).toBeNull()
  })
})
