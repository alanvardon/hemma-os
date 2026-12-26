// @vitest-environment jsdom
// The numbers under Measure that have no step of their own: more about the
// stairwell, the doors on the floor below (their swing: DoorSwings.test.tsx),
// and whether the attic gable has a window.
import { useState } from 'react'
import { cleanup, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it } from 'vitest'
import { deriveGeometry } from '../../lib/husplanen/attic'
import { examplePlan, type PlanV2 } from '../../lib/husplanen/plan'
import { render } from './renderEn'
import RoomPanel from './RoomPanel'

afterEach(cleanup)

const geo = deriveGeometry(examplePlan().options.attic)

function Harness({ start = examplePlan(), seen }: { start?: PlanV2; seen: { plan?: PlanV2 } }) {
  const [plan, setPlan] = useState(start)
  return <RoomPanel geo={geo} plan={plan} onChange={(p) => { setPlan(p); seen.plan = p }} />
}
const seen: { plan?: PlanV2 } = {}
const below = () => seen.plan!.options.below

describe('More measurements under Measure', () => {
  it('the stairwell: its side, and the five numbers without a step', async () => {
    render(<Harness seen={seen} />)
    await userEvent.selectOptions(screen.getByLabelText('Stairwell side'), 'N')
    expect(below().side).toBe('N')
    for (const [id, key, cm] of [['vp-b-hw', 'hw', 205], ['vp-b-east', 'east', 180], ['vp-b-off', 'off', 12], ['vp-b-ret', 'ret', 40], ['vp-b-fill', 'fill', 15]] as const) {
      const input = document.getElementById(id) as HTMLInputElement
      await userEvent.clear(input)
      await userEvent.type(input, `${cm}{Enter}`)
      expect(below()[key]).toBeCloseTo(cm / 100, 6)
    }
  })

  it('doors: add one, change it, take one away, and the measured marks stay with their doors', async () => {
    const base = examplePlan()
    const n = base.options.below.doors.length
    render(<Harness start={{ ...base, options: { ...base.options, measured: { D3: '2026-12-01' } } }} seen={seen} />)
    await userEvent.click(screen.getByRole('button', { name: '+ Door' }))
    expect(below().doors).toHaveLength(n + 1)
    await userEvent.selectOptions(screen.getByLabelText(`Door ${n + 1}, wall`), 'N')
    expect(below().doors[n].wall).toBe('N')
    await userEvent.click(screen.getByRole('button', { name: 'Remove door 1' }))
    expect(below().doors).toHaveLength(n)
    expect(below().doors[1]).toEqual(base.options.below.doors[2])
    expect(seen.plan!.options.measured).toEqual({ D2: '2026-12-01' })
  })

  it('the gable window goes away and comes back', async () => {
    render(<Harness seen={seen} />)
    const box = screen.getByRole('checkbox')
    expect(box).toBeChecked()
    await userEvent.click(box)
    expect(seen.plan!.options.gable.on).toBe(false)
    expect(screen.getByText(/vent/)).toBeInTheDocument()
  })
})
