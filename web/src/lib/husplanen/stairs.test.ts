import { describe, expect, it } from 'vitest'
import { ATTIC_DEF, atticOf, deriveGeometry } from './attic'
import { BELOW_DEF } from './below'
import { railContext } from './items'
import { examplePlan, type CurvedItem } from './plan'
import { clipBox, curvedPlan, isUpStair, pip, planOf, railSegments, stairHoles, toWorld, type RailPart, type StairPlan } from './stairs'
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
