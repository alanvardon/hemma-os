import { describe, expect, it } from 'vitest'
import { ceilAt, type Geometry } from './attic'
import { FF } from './below'
import { belowDoorSwing, doorSwingConflicts } from './doors'
import { measureSteps } from './measure'
import type { PlanV2 } from './plan'
import { checkRules } from './rules'
import { isUpStair, pip, planOf, toWorld, type Pt } from './stairs'
import { FIXTURE_NAMES, goldPlan } from './testkit'
import { ruleFocus, ruleLocatable, warningFocus, type Focus } from './warningFocus'
import { curvedInfo, doorsInFront, planWarnings, stairInfo, type Warning, type WarningCode } from './warnings'
import { WARNING_CODES } from '../../routes/vindsplanen/warningText'

const xz = (p: readonly number[]): Pt => [p[0], p[2]]
const finite = (f: Focus) =>
  [...f.cam.p, ...f.cam.t, ...f.dims.flatMap((d) => [...d.a, ...d.b, d.cm]), ...f.boxes.flat(), ...f.polys.flatMap((q) => q.pts.flat())].every(Number.isFinite)

/** Every (fixture, item, warning) the fixtures produce. */
function allWarnings(): { name: string; geo: Geometry; plan: PlanV2; id: string; w: Warning }[] {
  const out: { name: string; geo: Geometry; plan: PlanV2; id: string; w: Warning }[] = []
  for (const name of FIXTURE_NAMES) {
    const { plan, geo } = goldPlan(name)
    for (const [id, ws] of Object.entries(planWarnings(geo, plan))) ws.forEach((w) => out.push({ name, geo, plan, id, w }))
  }
  return out
}
const ALL = allWarnings()
const of = (code: WarningCode) => ALL.filter((x) => x.w.code === code)

describe('warningFocus: a place for every warning', () => {
  it('every warning the fixtures raise has a focus: finite, with something to see, the camera not on its target', () => {
    for (const { name, geo, plan, id, w } of ALL) {
      const f = warningFocus(geo, plan, id, w)
      expect(f, `${name} ${id} ${w.code}`).not.toBeNull()
      const g = f as Focus
      expect(g.code).toBe(w.code)
      expect(finite(g), `${name} ${id} ${w.code} finite`).toBe(true)
      expect(g.dims.length + g.boxes.length + g.polys.length + g.hl.length, `${name} ${id} ${w.code} shows something`).toBeGreaterThan(0)
      expect(Math.hypot(g.cam.p[0] - g.cam.t[0], g.cam.p[1] - g.cam.t[1], g.cam.p[2] - g.cam.t[2])).toBeGreaterThan(0.5)
    }
  })

  it('covers every WarningCode: the fixtures raise all but stairs-steep-rise, which is located like the other step warnings', () => {
    const seen = new Set(ALL.map((x) => x.w.code))
    expect(WARNING_CODES.filter((c) => !seen.has(c))).toEqual(['stairs-steep-rise'])
    const { plan, geo } = goldPlan('straight')
    const st = plan.items.find((i) => i.type === 'stairs')
    expect(st).toBeDefined()
    const f = warningFocus(geo, plan, st!.id, { code: 'stairs-steep-rise' })
    expect(f?.dims.map((d) => d.tag)).toEqual(['rise', 'going'])
    expect(f!.dims[0].cm).toBe(+(stairInfo(geo, st as never, plan.options.board).rise * 100).toFixed(1))
  })

  it('a missing item or a warning on the wrong kind of item gives null', () => {
    const { plan, geo } = goldPlan('example')
    expect(warningFocus(geo, plan, 'nope', { code: 'up-low-head' })).toBeNull()
    const sky = plan.items.find((i) => i.type === 'skylight')!
    expect(warningFocus(geo, plan, sky.id, { code: 'up-low-head' })).toBeNull()
  })
})

describe('warningFocus: the numbers are the warning’s own', () => {
  it('up-low-head: the line stands on the tightest tread’s centroid and is exactly curvedInfo’s head', () => {
    expect(of('up-low-head').length).toBeGreaterThan(0)
    for (const { geo, plan, id, w } of of('up-low-head')) {
      const it = plan.items.find((i) => i.id === id)!
      if (!isUpStair(it)) throw new Error('not an up stair')
      const c = curvedInfo(geo, plan, it, new Set())
      const f = warningFocus(geo, plan, id, w)!
      expect(f.below).toBe(false)
      expect(f.dims).toHaveLength(1)
      const d = f.dims[0]
      expect(d.tag).toBe('head')
      expect(d.cm).toBe(w.params.head)
      expect(d.b[1] - d.a[1]).toBeCloseTo(c.head, 9)
      expect(d.b[1]).toBeCloseTo(ceilAt(geo, plan.options.board, d.a[0], d.a[2]), 12)
      // the tread outlined is the one the line stands on, at its top
      expect(f.polys[0].pts.every((q) => Math.abs(q[1] - d.a[1]) < 1e-12)).toBe(true)
      expect(pip(f.polys[0].pts.map(xz), d.a[0], d.a[2])).toBe(true)
    }
  })

  it('stairs-low-head: the line from the tightest tread corner to the finished ceiling is exactly stairInfo’s minHead', () => {
    expect(of('stairs-low-head').length).toBeGreaterThan(0)
    for (const { geo, plan, id, w } of of('stairs-low-head')) {
      const it = plan.items.find((i) => i.id === id)!
      if (it.type !== 'stairs') throw new Error('not straight stairs')
      const s = stairInfo(geo, it, plan.options.board)
      const d = warningFocus(geo, plan, id, w)!.dims[0]
      expect(d.cm).toBe(w.params.head)
      expect(d.b[1] - d.a[1]).toBeCloseTo(s.minHead, 9)
      expect(d.b[1]).toBe(ceilAt(geo, plan.options.board, d.a[0], d.a[2]))
    }
  })

  it('up-down-head: the line stands where the new tread is over an old one, and is exactly curvedInfo’s downHead', () => {
    expect(of('up-down-head').length).toBeGreaterThan(0)
    for (const { geo, plan, id, w } of of('up-down-head')) {
      const it = plan.items.find((i) => i.id === id)!
      if (!isUpStair(it)) throw new Error('not an up stair')
      const c = curvedInfo(geo, plan, it, new Set())
      const f = warningFocus(geo, plan, id, w)!
      expect(f.below).toBe(true)
      const d = f.dims[0]
      expect(d.tag).toBe('below')
      expect(d.cm).toBe(w.params.head)
      expect(d.b[1] - d.a[1]).toBeCloseTo(c.downHead, 9)
      // the overlap region, the new tread and the old tread: the line is inside all three
      expect(f.polys).toHaveLength(3)
      for (const q of f.polys) expect(pip(q.pts.map(xz), d.a[0], d.a[2])).toBe(true)
      // the line runs from the old tread's top (the hallway floor at −FF, minus the old tread's drop) up
      expect(d.a[1]).toBeLessThanOrEqual(-FF(plan.options.below) + 1e-9)
      // and the camera is on the floor below
      expect(f.cam.p[1]).toBeLessThan(0)
    }
  })

  it('up-walkway-narrow: the free runs across the narrowest strip add up to the reported free width', () => {
    expect(of('up-walkway-narrow').length).toBeGreaterThan(0)
    for (const { geo, plan, id, w } of of('up-walkway-narrow')) {
      const it = plan.items.find((i) => i.id === id)!
      if (!isUpStair(it)) throw new Error('not an up stair')
      const c = curvedInfo(geo, plan, it, new Set())
      const f = warningFocus(geo, plan, id, w)!
      expect(f.below).toBe(true)
      const total = f.dims.reduce((s, d) => s + Math.abs(d.b[2] - d.a[2]), 0)
      expect(total).toBeCloseTo(c.minFree, 6)
      if (f.dims.length === 1) expect(f.dims[0].cm).toBe(w.params.free)
      // every run is across the hallway at one x, on the floor below
      for (const d of f.dims) {
        expect(d.a[0]).toBe(d.b[0])
        expect(d.a[1]).toBeLessThan(0)
      }
    }
  })

  it('up-door-blocked: each listed door, its swing (doors.ts sector) and the zone in front; the camera is the Measure door step’s', () => {
    expect(of('up-door-blocked').length).toBeGreaterThan(0)
    for (const { geo, plan, id, w } of of('up-door-blocked')) {
      const it = plan.items.find((i) => i.id === id)!
      if (!isUpStair(it)) throw new Error('not an up stair')
      const idx = doorsInFront(geo, plan.options.below, it)
      expect(idx.length).toBe(w.params.count)
      const f = warningFocus(geo, plan, id, w)!
      expect(f.below).toBe(true)
      for (const i of idx) {
        const s = belowDoorSwing(geo, plan, plan.options.below.doors[i], i)
        expect(f.polys.some((q) => q.pts.length === s.sector.length && q.pts.every((p, k) => p[0] === s.sector[k][0] && p[2] === s.sector[k][1]))).toBe(true)
      }
      expect(f.cam).toEqual(measureSteps(geo, plan).find((s) => s.code === 'D' + (idx[0] + 1))!.cam)
    }
  })

  it('door-swing-blocked: the sectors are exactly the swings doorSwingConflicts finds hitting the item', () => {
    expect(of('door-swing-blocked').length).toBeGreaterThan(0)
    for (const { geo, plan, id, w } of of('door-swing-blocked')) {
      const f = warningFocus(geo, plan, id, w)!
      const hitting = doorSwingConflicts(geo, plan).filter((c) => c.hits.some((h) => h.kind === 'item' && h.id === id))
      const sectors = f.polys.filter((q) => hitting.some((c) => q.pts.length === c.door.sector.length && q.pts.every((p, k) => p[0] === c.door.sector[k][0] && p[2] === c.door.sector[k][1])))
      expect(sectors.length).toBe(w.params.count)
    }
  })

  it('furn-roof-clash: each line stops at the ceiling, below the corner’s height', () => {
    expect(of('furn-roof-clash').length).toBeGreaterThan(0)
    for (const { geo, plan, id, w } of of('furn-roof-clash')) {
      const f = warningFocus(geo, plan, id, w)!
      expect(f.dims.length).toBeGreaterThan(0)
      f.dims.forEach((d, k) => {
        expect(d.tag).toBe('ceiling')
        expect(d.a[1]).toBe(0)
        expect(d.b[1]).toBe(ceilAt(geo, plan.options.board, d.a[0], d.a[2]))
        expect(f.boxes[k][3]).toBeGreaterThan(f.boxes[k][2]) // the part above the ceiling
      })
    }
  })

  it('spiral-landing-head: the line from the step to the landing’s underside is curvedInfo’s landingHead', () => {
    expect(of('spiral-landing-head').length).toBeGreaterThan(0)
    for (const { geo, plan, id, w } of of('spiral-landing-head')) {
      const it = plan.items.find((i) => i.id === id)!
      if (!isUpStair(it)) throw new Error('not an up stair')
      const c = curvedInfo(geo, plan, it, new Set())
      const d = warningFocus(geo, plan, id, w)!.dims[0]
      expect(d.cm).toBe(w.params.head)
      expect(d.b[1] - d.a[1]).toBeCloseTo(c.landingHead, 9)
    }
  })

  it('up-over-well: the line from the stairwell’s west end to the first step’s far edge reads the warning’s reach', () => {
    for (const { geo, plan, id, w } of of('up-over-well')) {
      const d = warningFocus(geo, plan, id, w)!.dims[0]
      expect(d.cm).toBe(w.params.reach)
      const it = plan.items.find((i) => i.id === id)!
      if (!isUpStair(it)) throw new Error('not an up stair')
      const P = planOf(plan.options.below, it)
      expect(d.b[0]).toBe(Math.max(...P.treads[0].poly.map(([a, b]) => toWorld(it, a, b)[0])))
    }
  })
})

describe('ruleFocus', () => {
  it('rows with a place get one; rows without (tread gaps, handrails, storey area, …) are not locatable', () => {
    for (const name of FIXTURE_NAMES) {
      const { plan, geo } = goldPlan(name)
      for (const r of checkRules(geo, plan)) {
        const f = ruleFocus(geo, plan, r)
        if (!ruleLocatable(r)) expect(f).toBeNull()
        else if (r.id !== 'stair-free-height' || r.params?.limit !== 'below') expect(f, `${name} ${r.id} ${r.itemId}`).not.toBeNull()
        if (f) expect(finite(f)).toBe(true)
      }
    }
  })

  it('free height shows the limit the row reports, with the row’s own number', () => {
    for (const name of FIXTURE_NAMES) {
      const { plan, geo } = goldPlan(name)
      for (const r of checkRules(geo, plan)) {
        if (r.id !== 'stair-free-height' || typeof r.have !== 'number') continue
        const f = ruleFocus(geo, plan, r)!
        const tag = { roof: 'head', landing: 'landing', below: 'below' }[String(r.params?.limit)]
        expect(f.dims[0].tag).toBe(tag)
        expect(f.dims[0].b[1] - f.dims[0].a[1]).toBeCloseTo(r.have, 9)
      }
    }
  })

  it('escape-window sill: the line from the floor up to the window’s lower edge', () => {
    const { plan, geo } = goldPlan('example')
    const rows = checkRules(geo, plan).filter((r) => r.id === 'escape-window-sill' && r.itemId)
    expect(rows.length).toBeGreaterThan(0)
    for (const r of rows) {
      const sky = plan.items.find((i) => i.id === r.itemId)!
      if (sky.type !== 'skylight') throw new Error('not a roof window')
      const d = ruleFocus(geo, plan, r)!.dims[0]
      expect(d.tag).toBe('sill')
      expect(d.a[1]).toBe(0)
      expect(d.b[1]).toBe(sky.bottom)
    }
  })
})
