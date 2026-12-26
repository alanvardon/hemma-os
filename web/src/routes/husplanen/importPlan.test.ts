// Door names (plan 212) through export and import: the text "Copy" and
// "Download" produce, pasted back in.
import { describe, expect, it } from 'vitest'
import exampleV1 from '../../lib/husplanen/__fixtures__/example.json'
import { examplePlan, type PlanV2 } from '../../lib/husplanen/plan'
import { parsePlanText } from './importPlan'
import { m } from './messages'

const words = m.sv.save

function named(names: unknown[]): PlanV2 {
  const plan = examplePlan()
  const doors = plan.options.below.doors.map((d, i) => (i < names.length ? { ...d, name: names[i] } : d))
  return { ...plan, options: { ...plan.options, below: { ...plan.options.below, doors: doors as PlanV2['options']['below']['doors'] } } }
}

describe('parsePlanText: door names', () => {
  it('come back exactly as they were exported', () => {
    const plan = named(['Badrum', 'Kök', 'Lillans rum 🧸'])
    const r = parsePlanText(JSON.stringify(plan, null, 2), words)
    expect(r).toEqual({ ok: true, plan })
  })

  it('junk names in a pasted plan are dropped, and the doors kept', () => {
    const r = parsePlanText(JSON.stringify(named([7, { sv: 'Kök' }, '   ', null, ['Badrum'], true])), words)
    if (!r.ok) throw new Error(r.message)
    expect(r.plan.options.below.doors).toEqual(examplePlan().options.below.doors)
    expect(r.plan.options.below.doors.some((d) => 'name' in d)).toBe(false)
  })

  it('an export from the old version has no names, and gets none', () => {
    const r = parsePlanText(JSON.stringify(exampleV1.input), words)
    if (!r.ok) throw new Error(r.message)
    expect(r.plan.options.below.doors.some((d) => 'name' in d)).toBe(false)
  })
})
