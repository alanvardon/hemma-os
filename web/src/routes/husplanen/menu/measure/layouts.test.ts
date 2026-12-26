// The drawings under Measure: every measurement has its mark, and the marks
// stay inside the drawing and off each other, for the example plan and for the
// smallest and largest house a plan can hold.
import { describe, expect, it } from 'vitest'
import { ATTIC_DEF, atticOf, deriveGeometry } from '../../../../lib/husplanen/attic'
import { measureSteps } from '../../../../lib/husplanen/measure'
import { examplePlan, sanitizeShape, type BelowDoor, type PlanV2 } from '../../../../lib/husplanen/plan'
import { chipWidth, textWidth } from './fit'
import { atticLayout, belowLayout, doorsLayout, DRAWING_W, windowsLayout, type Layout } from './layouts'

const never = () => false
const ex = examplePlan()

function houseWith(attic: Partial<typeof ATTIC_DEF>, below: Partial<PlanV2['options']['below']> = {}): PlanV2 {
  const p = examplePlan(atticOf({ ...ATTIC_DEF, ...attic }))
  return sanitizeShape({ ...p, options: { ...p.options, below: { ...p.options.below, ...below } } })!
}
const long: BelowDoor[] = Array.from({ length: 20 }, (_, i) => ({ wall: (['N', 'S', 'W'] as const)[i % 3], at: 0.4 + (i % 7) * 1.1, w: i % 5 ? 0.8 : 2, kind: 'door', flip: i % 2 === 0, swing: 'room', name: `Rum nummer ${i} med långt namn` }))
const houses: Record<string, PlanV2> = {
  example: ex,
  small: houseWith({ len: 4, knee: 1, kneeH: 0, ridge: 1.8, rn: 1, r0: 0.05 }, { hallLen: 1, len: 0.6, sw: 0.6, hall: 0.6, ceil: 1.8, screen: 0, doors: [] }),
  large: houseWith({ len: 15, knee: 4.4, kneeH: 1.6, ridge: 4, rn: 20, cc: 0.3, r0: 0.05 }, { hallLen: 8.5, len: 5, sw: 2, hall: 3, ceil: 3.2, slab: 0.6, hw: 2.4, doors: long }),
  south: houseWith({}, { side: 'S', doors: long.slice(0, 9) }),
}
const layouts = (p: PlanV2): Record<string, Layout> => {
  const geo = deriveGeometry(p.options.attic)
  return { A: atticLayout(geo), B: belowLayout(geo, p), W: windowsLayout(geo, p), D: doorsLayout(geo, p, never) }
}

describe('the drawings under Measure', () => {
  for (const [name, plan] of Object.entries(houses)) {
    it(`${name}: a mark for every measurement, inside the drawing, with numbers everywhere`, () => {
      const all = layouts(plan)
      const steps = measureSteps(deriveGeometry(plan.options.attic), plan)
      for (const [group, l] of Object.entries(all)) {
        expect(l.marks.map((m) => m.code).sort()).toEqual(steps.map((s) => s.code).filter((c) => c[0] === group).sort())
        expect(l.w).toBe(DRAWING_W)
        expect(l.h).toBeLessThanOrEqual(310)
        expect(JSON.stringify(l)).not.toMatch(/NaN|Infinity|null/)
        for (const m of l.marks) {
          expect([group, m.code, m.x >= 0 && m.x <= l.w, m.y >= 0 && m.y <= l.h]).toEqual([group, m.code, true, true])
        }
      }
    })
  }

  it('the pills of the attic and the floor below never cover each other', () => {
    for (const p of [houses.example, houses.south, houses.large]) {
      const { A, B } = layouts(p)
      for (const l of [A, B]) {
        for (const a of l.marks) {
          for (const b of l.marks) {
            if (a.code >= b.code) continue
            const apart = Math.abs(a.x - b.x) >= (chipWidth(a.code) + chipWidth(b.code)) / 2 || Math.abs(a.y - b.y) >= 17
            expect([a.code, b.code, apart]).toEqual([a.code, b.code, true])
          }
        }
      }
    }
  })

  it('a named door shows its name outside its own wall, cut to the room there is', () => {
    const names = ['Badrum', undefined, 'Ett mycket långt namn på ett rum', 'Kök', 'Kontoret', '🛁 Städ', undefined]
    const doors = ex.options.below.doors.map((d, i) => (names[i] ? { ...d, name: names[i] } : d))
    const geo = deriveGeometry(ex.options.attic)
    const plan = { options: { ...ex.options, below: { ...ex.options.below, doors } } }
    const l = doorsLayout(geo, plan, never)
    const label = (i: number) => l.marks[i].label
    expect(label(0)!.text).toBe('Badrum')
    expect(label(0)!.y).toBeGreaterThan(l.marks[0].y)
    expect(label(1)).toBeUndefined()
    expect(label(2)!.text).toMatch(/^Ett .*…$/)
    expect(label(2)!.y).toBeLessThan(l.marks[2].y)
    expect(label(4)).toMatchObject({ anchor: 'end', text: 'Kontoret' })
    // also with the larger text of a narrow screen
    for (const size of [1, 1.15, 1.4]) {
      const sized = doorsLayout(geo, plan, never, { size })
      expect(sized.h).toBeLessThanOrEqual(320)
      for (const m of sized.marks) {
        if (!m.label) continue
        const w = textWidth(m.label.text, 11 * size)
        const from = m.label.anchor === 'end' ? m.label.x - w : m.label.x - w / 2
        expect([m.code, size, from >= 0, from + w <= sized.w, m.label.y - 9 * size > 0 && m.label.y + 3 * size <= sized.h]).toEqual([m.code, size, true, true, true])
      }
    }
    // names on the same wall keep clear of each other
    const crowd = doorsLayout(deriveGeometry(houses.large.options.attic), houses.large, never)
    const south = crowd.marks.filter((_, i) => i % 3 === 1).flatMap((m) => (m.label ? [m.label] : []))
    for (const a of south) for (const b of south) if (a !== b) expect(Math.abs(a.x - b.x)).toBeGreaterThanOrEqual(Math.min(6, (textWidth(a.text, 11) + textWidth(b.text, 11)) / 2))
  })

  it('a door that swings into something is marked, the others are not', () => {
    const l = doorsLayout(deriveGeometry(ex.options.attic), ex, (i) => i === 2)
    expect(l.marks.filter((m) => m.cls === 'is-bad').map((m) => m.code)).toEqual(['D3'])
  })

  it('a gable without a window keeps its mark, shown as missing', () => {
    const p = { ...ex, options: { ...ex.options, gable: { ...ex.options.gable, on: false } } }
    expect(windowsLayout(deriveGeometry(ex.options.attic), p).marks.find((m) => m.code === 'W2')!.cls).toBe('is-off')
  })
})
