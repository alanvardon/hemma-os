import { describe, expect, it } from 'vitest'
import { examplePlan, type PlanV2 } from './plan'
import { resolvePlan } from './resolve'

// A fictional attic: a 160 bed pushed under the north slope, one table beside it.
function plan(): PlanV2 {
  const p = examplePlan()
  p.options.board = [0, 1, 2, 3, 4, 5, 6]
  p.items = [
    { id: 'bed', type: 'bed', size: '160×200', x: 1.2, z: -0.8, rot: 90 },
    { id: 'table', type: 'nightstand', x: 0.25, z: 1.1, rot: 90, w: 0.45, d: 0.4, h: 0.5 },
    { id: 'win', type: 'skylight', slope: 'S', bay: 1, size: '78×118', bottom: 1 },
    { id: 'wall', type: 'wall', x: 4.9, door: true, doorZ: 0, hinge: 'N', swingTo: 'E' },
  ]
  return p
}

describe('resolvePlan', () => {
  it('reports a clash, and clears it with an approved move without touching the plan', () => {
    const p = plan()
    expect(resolvePlan(p).furniture[0].warnings).toContain('furn-roof-clash')
    const r = resolvePlan(p, { bed: { x: 1.02, z: 0 } })
    expect(r.furniture[0].warnings).toEqual([])
    expect(r.clashes).toEqual([])
    expect(r.moved).toEqual(['bed bed: (1.200, -0.800) -> (1.020, 0.000)'])
    expect(p.items[0]).toMatchObject({ x: 1.2, z: -0.8 })
  })

  it('finds overlapping furniture', () => {
    expect(resolvePlan(plan(), { table: { z: 0 } }).clashes).toEqual(['bed/table'])
  })

  it('measures finished heights under the plasterboard', () => {
    const r = resolvePlan(plan())
    expect(r.ceiling.ridge).toBeCloseTo(2.2898, 3)
    expect(r.ceiling.knee).toBeCloseTo(0.6316, 3)
    // A 2.0 m door 0.8 m wide does not fit under it, although the app's own check passes
    expect(r.partitions[0].doorH).toBe(2)
    expect(r.partitions[0].ceilingAtCorner).toBeCloseTo(1.8276, 3)
  })

  it('places a roof window opening in both the roof and the ceiling', () => {
    const [w] = resolvePlan(plan()).windows
    expect(w.x1 - w.x0).toBeCloseTo(0.78)
    expect(w.s1 - w.s0).toBeCloseTo(1.18)
    expect(w.roof[0][1]).toBeCloseTo(1)
    expect(Math.hypot(...w.roof[0].map((v, i) => v - w.ceiling[0][i]))).toBeCloseTo(0.203)
  })

  it('turns the site bearing into the sun direction', () => {
    const p = plan()
    p.options.site = { lat: 59.3, lon: 18, ridgeBearing: 50 }
    const { direction, altitude } = resolvePlan(p, {}, { noon: '2026-06-21 12:00' }).suns.noon
    expect(altitude * 180 / Math.PI).toBeCloseTo(53.1, 0)
    expect(direction[0]).toBeCloseTo(-0.21, 1)
    expect(direction[2]).toBeCloseTo(0.56, 1)
  })

  it('gives the stairs in attic coordinates, down to the floor below', () => {
    const p = plan()
    p.options.below = { ...p.options.below, ceil: 2.4, slab: 0.3 }
    p.items.push({ id: 'up', type: 'curved', x: 5.7, z: -0.8, rot: 0, turn: 'R', a: 5, w: 0.7, risers: 13 })
    const r = resolvePlan(p)
    const [s] = r.stairs
    expect(s.drop).toBeCloseTo(2.7)
    expect(s.treads).toHaveLength(12)
    // First tread one rise above the hallway floor, last one a rise below the attic
    expect(s.treads[0].y).toBeCloseTo(-2.7 + 2.7 / 13)
    expect(s.treads[11].y).toBeCloseTo(-2.7 / 13)
    expect(s.treads[0].front).toEqual([[5.7, expect.closeTo(-1.15)], [5.7, expect.closeTo(-0.45)]])
    // The winders and the top flight start at the post, on the line before
    expect(s.post).toEqual([expect.closeTo(6.9), expect.closeTo(-0.45)])
    expect(s.treads[5].front[0]).toEqual(s.post)
    expect(s.treads[8].front.map((q) => q[1])).toEqual([expect.closeTo(-0.45), expect.closeTo(-0.45)])
    // The railing stands on the attic floor and its top is 0.9 m above it
    const guard = s.rails.filter((q) => q.kind === 'bar' && q.from![1] === q.to![1])
    expect(guard.length).toBeGreaterThan(0)
    guard.forEach((q) => expect(q.from![1] + q.h / 2).toBeCloseTo(0.895))
    expect(r.below).toMatchObject({ ceil: 2.4, slab: 0.3 })
  })

  it('continues the old stairs from the hallway to the ground floor', () => {
    const p = plan()
    p.options.below = { ...p.options.below, ceil: 2.4, slab: 0.3, ground: 2.6, oldN: 13 }
    const { oldStairs: s, below } = resolvePlan(p)
    expect(s.foot).toBeCloseTo(-2.7 - 2.6)
    expect(s.treads).toHaveLength(12)
    expect(s.treads[0].y).toBeCloseTo(-5.3 + 0.2)
    expect(s.treads[11].y).toBeCloseTo(-2.7 - 0.2)
    // It arrives inside the stairwell, and the handrail follows it 0.9 m or so above the steps
    s.nosing.forEach(([x]) => { expect(x).toBeGreaterThanOrEqual(below.sw.x0); expect(x).toBeLessThanOrEqual(below.sw.x1) })
    const ys = s.rail.points.map((q) => q[1])
    expect(Math.min(...ys)).toBeGreaterThan(-5.3 + 0.7)
    expect(Math.max(...ys)).toBeLessThan(-2.7 + 1.1)
  })

  it('measures the finished ceiling over the storage and closet doors', () => {
    const p = plan()
    p.items.push(
      { id: 'st', type: 'storage', side: 'N', x: 5.6, z: 0, w: 1.2, d: 0.9, door: 'slide', wrap: false, rot: 0 },
      { id: 'cl', type: 'closet', wall: 'E', side: 'N', fit: false, d: 0.7, len: 1 },
    )
    const r = resolvePlan(p)
    expect(r.storage[0]).toMatchObject({ door: 'slide', dc: 5.6 })
    // The app measures to the roof; the plasterboard hangs lower
    expect(r.storage[0].clear).toBeLessThan(r.storage[0].hF)
    expect(r.closets[0].clear).toBeLessThan(r.closets[0].hD)
  })

  it('rejects unknown ids, malformed moments and unusable plans', () => {
    expect(() => resolvePlan(plan(), { nope: { x: 1 } })).toThrow('No furniture')
    expect(() => resolvePlan(plan(), {}, { a: 'noon' })).toThrow('Bad moment')
    expect(() => resolvePlan(null)).toThrow()
  })
})
