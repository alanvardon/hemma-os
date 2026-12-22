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

  it('rejects unknown ids, malformed moments and unusable plans', () => {
    expect(() => resolvePlan(plan(), { nope: { x: 1 } })).toThrow('No furniture')
    expect(() => resolvePlan(plan(), {}, { a: 'noon' })).toThrow('Bad moment')
    expect(() => resolvePlan(null)).toThrow()
  })
})
