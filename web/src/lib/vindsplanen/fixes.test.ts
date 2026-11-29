// Suggested fixes (plan 152). Golden fixes per family on the v41 fixtures
// (fictional plans), and the guarantees every suggested fix must keep: the
// issue is gone, no item gets a warning it did not have, no rules row starts
// failing, the result is deterministic, the search stays within its budget
// and time, and nothing — searching or previewing — changes the plan.

import { describe, expect, it } from 'vitest'
import { deriveGeometry, type Geometry } from './attic'
import {
  applyFix, applyFixAll, BUDGET, fixPreview, MAX_FIXES, planHash, suggestFixes, suggestFixesCached,
  type Fix, type FixResult, type FixTarget,
} from './fixes'
import { withFittedClosets } from './items'
import { examplePlan, type PlanV2 } from './plan'
import { checkRules } from './rules'
import { FIXTURE_NAMES, goldPlan, type FixtureName } from './testkit'
import { INFO_CODES, planWarnings, type WarningCode } from './warnings'

const realCodes = (geo: Geometry, plan: PlanV2): Map<string, Set<WarningCode>> =>
  new Map(Object.entries(planWarnings(geo, plan)).map(([id, ws]) => [id, new Set(ws.filter((w) => !INFO_CODES.has(w.code)).map((w) => w.code))]))
const fails = (geo: Geometry, plan: PlanV2): Set<string> =>
  new Set(checkRules(geo, plan).filter((r) => r.status === 'fail').map((r) => `${r.itemId ?? r.params?.window}:${r.id}`))

/** The guarantees, checked from scratch with the app's own planWarnings and checkRules. */
function expectSound(geo: Geometry, plan: PlanV2, target: FixTarget, fix: Fix) {
  const label = `${target.itemId} ${target.code ?? target.rule} ${fix.key}`
  expect(JSON.stringify(fix.plan), `${label}: the plan is the change applied`).toBe(JSON.stringify(withFittedClosets(geo, applyFixAll(plan, fix))))
  const before = realCodes(geo, plan)
  const after = realCodes(geo, fix.plan)
  if (target.code) expect(after.get(target.itemId)?.has(target.code), `${label}: target gone`).toBe(false)
  else {
    const row = checkRules(geo, fix.plan).find((r) => r.id === target.rule && r.itemId === target.itemId)
    expect(row?.status, `${label}: rule passes`).toBe('ok')
  }
  for (const [id, codes] of after) for (const c of codes) expect(before.get(id)?.has(c), `${label}: no new ${c} on ${id}`).toBe(true)
  const was = fails(geo, plan)
  for (const k of fails(geo, fix.plan)) expect(was.has(k), `${label}: no new rules fail ${k}`).toBe(true)
}

const patches = (r: FixResult) => r.fixes.map((f) => f.changes.map((c) => c.patch))

describe('suggestFixes: every fix the fixtures get is sound', () => {
  it.each(FIXTURE_NAMES as unknown as FixtureName[])('%s: every warning and failed rules row', (name) => {
    const { plan, geo } = goldPlan(name)
    const targets: FixTarget[] = []
    for (const [id, ws] of Object.entries(planWarnings(geo, plan))) for (const w of ws) if (!INFO_CODES.has(w.code)) targets.push({ itemId: id, code: w.code })
    for (const r of checkRules(geo, plan)) if (r.status === 'fail' && r.itemId && r.id === 'stair-free-height') targets.push({ itemId: r.itemId, rule: r.id })
    expect(targets.length).toBeGreaterThan(0)
    for (const t of targets) {
      const t0 = performance.now()
      const res = suggestFixes(geo, plan, t)
      const ms = performance.now() - t0
      expect(res.present).toBe(true)
      expect(res.fixes.length).toBeLessThanOrEqual(MAX_FIXES)
      // bounded: the evaluation budgets hold, and a generous wall-clock bound (≲ 250 ms on a laptop; CI is slower)
      expect(res.evaluated.full).toBeLessThanOrEqual(2 * BUDGET.full)
      expect(ms, `${name} ${t.itemId} ${t.code ?? t.rule}`).toBeLessThan(1500)
      // smallest change first
      res.fixes.forEach((f, i) => i && expect(f.cost).toBeGreaterThanOrEqual(res.fixes[i - 1].cost))
      for (const f of res.fixes) expectSound(geo, plan, t, f)
    }
  }, 60_000)

  it('is deterministic', () => {
    const { plan, geo } = goldPlan('straight')
    for (const t of [{ itemId: 'c6', code: 'up-low-head' }, { itemId: 'st1', code: 'stairs-low-head' }, { itemId: 'b2', code: 'door-swing-blocked' }] as FixTarget[]) {
      const a = suggestFixes(geo, plan, t)
      const b = suggestFixes(geo, plan, t)
      expect(JSON.stringify(b)).toBe(JSON.stringify(a))
    }
  })
})

describe('suggestFixes: golden fixes per family', () => {
  it('curved stairs, low headroom: move, narrow and steps before the turn (5 cm grid)', () => {
    const { plan, geo } = goldPlan('straight')
    const r = suggestFixes(geo, plan, { itemId: 'c6', code: 'up-low-head' })
    expect(patches(r)[0]).toEqual([{ x: 7.4, a: 4 }])
    expect(r.fixes[0].effect).toEqual({ metric: 'head', before: 115, after: 201 })
    // every change is on the editor's grid: 5 cm and whole steps
    for (const f of r.fixes) for (const v of Object.values(f.changes[0].patch)) if (typeof v === 'number') expect(Math.abs(v * 20 - Math.round(v * 20))).toBeLessThan(1e-9)
  })

  it('a headroom warning on stairs that fail the 2,00 m rule: one fix meets the rule too', () => {
    const { plan, geo } = goldPlan('attic-custom')
    const r = suggestFixes(geo, plan, { itemId: 'c1', code: 'up-low-head' })
    expect(r.fixes.length).toBe(3)
    expect(patches(r)[0]).toEqual([{ z: 1.3, w: 0.75 }])
    const rule = r.fixes.filter((f) => f.clears.includes('stair-free-height'))
    expect(rule.length).toBeGreaterThanOrEqual(1)
    for (const f of rule) expect(checkRules(geo, f.plan).find((x) => x.id === 'stair-free-height' && x.itemId === 'c1')?.status).toBe('ok')
  })

  it('the free-height rules row itself (example plan): turning stairs moved and narrowed', () => {
    const plan = examplePlan()
    const geo = deriveGeometry(plan.options.attic)
    const r = suggestFixes(geo, plan, { itemId: 'c1', rule: 'stair-free-height' })
    expect(r.fixes.length).toBeGreaterThan(0)
    expect(r.fixes[0].effect?.metric).toBe('head')
    expect(r.fixes[0].effect?.before).toBe(164)
    expect(r.fixes[0].effect!.after).toBeGreaterThanOrEqual(200)
    expect(r.fixes[0].clears).toEqual(['stair-free-height'])
  })

  it('too steep a rise: one more step', () => {
    const { plan, geo } = goldPlan('owner-like')
    const r = suggestFixes(geo, plan, { itemId: 'c1', code: 'up-steep-rise' })
    expect(patches(r)).toEqual([[{ risers: 13 }]])
    expect(r.fixes[0].effect).toEqual({ metric: 'rise', before: 21.5, after: 19.8 })
  })

  it('spiral stairs: wider, a shorter turn, more steps', () => {
    const { plan, geo } = goldPlan('spiral')
    expect(patches(suggestFixes(geo, plan, { itemId: 'sp2', code: 'spiral-shallow' }))[0]).toEqual([{ d: 1.45, deg: 270 }])
    expect(patches(suggestFixes(geo, plan, { itemId: 'sp3', code: 'spiral-landing-head' }))[0]).toEqual([{ risers: 14, deg: 360 }])
  })

  it('straight stairs: a longer opening for too steep a flight; a move for low headroom', () => {
    const { plan, geo } = goldPlan('straight')
    expect(patches(suggestFixes(geo, plan, { itemId: 'st1', code: 'stairs-too-steep' }))).toEqual([[{ run: 3.1 }]])
    const head = suggestFixes(geo, plan, { itemId: 'st4', code: 'stairs-low-head' })
    expect(patches(head)[0]).toEqual([{ z: 0, w: 0.7 }])
    expect(head.fixes[0].effect).toEqual({ metric: 'head', before: 116, after: 220 })
  })

  it('a door swinging into an item: turn the door first (a partition door here)', () => {
    const { plan, geo } = goldPlan('owner-like')
    const r = suggestFixes(geo, plan, { itemId: 'st1', code: 'door-swing-blocked' })
    expect(r.fixes[0].changes).toEqual([{ kind: 'item', itemId: 'w1', patch: { swingTo: 'W' } }])
    // a door fix changes the door, not the item it hit
    expect(r.fixes[0].before).toMatchObject({ id: 'w1', type: 'wall' })
  })

  it('two doors below swinging into straight stairs: both doors change, as one fix', () => {
    const { plan, geo } = goldPlan('straight')
    const r = suggestFixes(geo, plan, { itemId: 'st4', code: 'door-swing-blocked' })
    expect(r.fixes[0].changes.every((c) => c.kind === 'below-door')).toBe(true)
    expect(r.fixes[0].changes.length).toBe(2)
  })

  it('furniture into the roof: lower it, or move it toward the middle', () => {
    const { plan, geo } = goldPlan('owner-like')
    expect(patches(suggestFixes(geo, plan, { itemId: 'd1', code: 'furn-roof-clash' }))).toEqual([[{ h: 0.65 }], [{ z: 1.04 }], [{ d: 0.2 }]])
    expect(patches(suggestFixes(geo, plan, { itemId: 'b1', code: 'furn-outside' }))[0]).toEqual([{ x: 1 }])
  })

  it('partition door too low: toward the middle', () => {
    const { plan, geo } = goldPlan('attic-custom')
    const r = suggestFixes(geo, plan, { itemId: 'w5', code: 'wall-door-low' })
    expect(patches(r)).toEqual([[{ doorZ: -0.2 }]])
    expect(r.fixes[0].effect).toEqual({ metric: 'door', before: 161, after: 191 })
  })

  it('roof windows: a narrower size, or another bay and a lower bottom', () => {
    const { plan, geo } = goldPlan('straight')
    expect(patches(suggestFixes(geo, plan, { itemId: 'sk1', code: 'sky-wider-than-bay' }))[0]).toEqual([{ size: '114×118' }])
    expect(patches(suggestFixes(geo, plan, { itemId: 'sk4', code: 'sky-reaches-ridge' }))[0]).toEqual([{ bottom: 1.2 }])
    expect(patches(suggestFixes(geo, plan, { itemId: 'sk3', code: 'sky-overlap' }))[0]).toEqual([{ bay: 3, bottom: 1.2 }])
  })

  it('storage room and closet: deeper, or slid along', () => {
    const { plan, geo } = goldPlan('spiral')
    const front = suggestFixes(geo, plan, { itemId: 'sr2', code: 'storage-low-front' })
    expect(patches(front)).toEqual([[{ d: 0.75 }]])
    expect(front.fixes[0].effect).toEqual({ metric: 'front', before: 152, after: 181 })
    expect(patches(suggestFixes(geo, plan, { itemId: 'cl2', code: 'closet-shallow' }))[0]).toEqual([{ d: 0.45 }])
  })

  it('no simple fix: an empty list, the issue still present', () => {
    const plan = examplePlan()
    const geo = deriveGeometry(plan.options.attic)
    const r = suggestFixes(geo, plan, { itemId: 'c1', code: 'up-steep-rise' })
    expect(r).toMatchObject({ present: true, fixes: [] })
  })

  it('an issue that is not on the plan, or a missing item: present false, no fixes', () => {
    const plan = examplePlan()
    const geo = deriveGeometry(plan.options.attic)
    expect(suggestFixes(geo, plan, { itemId: 'c1', code: 'up-low-head' })).toMatchObject({ present: false, fixes: [] })
    expect(suggestFixes(geo, plan, { itemId: 'nope', code: 'furn-roof-clash' })).toMatchObject({ present: false, fixes: [] })
    expect(suggestFixes(geo, plan, { itemId: 'b1', rule: 'stair-free-height' })).toMatchObject({ present: false, fixes: [] })
  })
})

describe('searching and previewing never change the plan', () => {
  const deepFreeze = <T>(o: T): T => {
    if (o && typeof o === 'object') {
      Object.values(o).forEach(deepFreeze)
      Object.freeze(o)
    }
    return o
  }

  it('a frozen plan: search, preview and apply all work on copies', () => {
    const { plan: p, geo } = goldPlan('owner-like')
    const plan = deepFreeze(JSON.parse(JSON.stringify(p)) as PlanV2)
    const json = JSON.stringify(plan)
    for (const t of [{ itemId: 'c1', code: 'up-walkway-narrow' }, { itemId: 'st1', code: 'door-swing-blocked' }, { itemId: 'd1', code: 'furn-roof-clash' }] as FixTarget[]) {
      const r = suggestFixes(geo, plan, t)
      for (const f of r.fixes) {
        const pv = fixPreview(geo, f)
        expect(pv.plan).toBe(f.plan)
        applyFixAll(plan, f)
      }
    }
    expect(JSON.stringify(plan)).toBe(json)
  })

  it('the preview: the changed item to ghost, and the door swing after a door fix', () => {
    const { plan, geo } = goldPlan('owner-like')
    const door = suggestFixes(geo, plan, { itemId: 'st1', code: 'door-swing-blocked' }).fixes[0]
    const pv = fixPreview(geo, door)
    expect(pv.itemId).toBe('w1')
    expect(pv.sectors.length).toBe(1)
    expect(pv.sectors[0].every((p) => p.every(Number.isFinite))).toBe(true)
    const { plan: s, geo: g2 } = goldPlan('straight')
    const below = suggestFixes(g2, s, { itemId: 'st4', code: 'door-swing-blocked' }).fixes[0]
    const pb = fixPreview(g2, below)
    expect(pb.itemId).toBeNull()
    expect(pb.sectors.length).toBe(2)
  })
})

describe('applyFix and the memo', () => {
  it('a door below: only that door changes; a missing door or item leaves the plan alone', () => {
    const plan = examplePlan()
    const next = applyFix(plan, { kind: 'below-door', index: 0, patch: { flip: true } })
    expect(next.options.below.doors[0].flip).toBe(true)
    expect(next.options.below.doors.slice(1)).toEqual(plan.options.below.doors.slice(1))
    expect(plan.options.below.doors[0].flip).toBe(false)
    expect(applyFix(plan, { kind: 'below-door', index: 99, patch: { flip: true } })).toBe(plan)
    expect(applyFix(plan, { kind: 'item', itemId: 'nope', patch: { x: 1 } }).items).toEqual(plan.items)
  })

  it('memoised per plan JSON and issue: an equal copy hits, an edit misses', () => {
    const { plan, geo } = goldPlan('owner-like')
    const t: FixTarget = { itemId: 'd1', code: 'furn-roof-clash' }
    const a = suggestFixesCached(geo, plan, t)
    expect(suggestFixesCached(geo, JSON.parse(JSON.stringify(plan)), t)).toBe(a)
    const moved = applyFix(plan, { kind: 'item', itemId: 'd1', patch: { x: 2.5 } })
    expect(planHash(moved)).not.toBe(planHash(plan))
    expect(suggestFixesCached(geo, moved, t)).not.toBe(a)
  })
})
