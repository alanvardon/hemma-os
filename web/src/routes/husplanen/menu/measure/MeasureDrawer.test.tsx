// @vitest-environment jsdom
// Measure (plan 212): the four drawings and their lists, the form of one
// measurement, and the doors on the floor below. The drawer's title, the
// flights and Undo belong to the page: Husplanen.measure.test.tsx.
import { useState } from 'react'
import { cleanup, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { deriveGeometry } from '../../../../lib/husplanen/attic'
import { removeDoor } from '../../../../lib/husplanen/doorEdits'
import { measureSteps } from '../../../../lib/husplanen/measure'
import { examplePlan, type BelowDoor, type PlanV2 } from '../../../../lib/husplanen/plan'
import { render } from '../../renderEn'
import MeasureDrawer from './MeasureDrawer'

afterEach(cleanup)

const door = (extra: Partial<BelowDoor> = {}): BelowDoor => ({ wall: 'N', at: 2.5, w: 0.9, kind: 'door', flip: false, swing: 'room', ...extra })
const withBelow = (patch: Partial<PlanV2['options']['below']>, measured = {}): PlanV2 => {
  const p = examplePlan()
  return { ...p, options: { ...p.options, measured, below: { ...p.options.below, ...patch } } }
}

let now: PlanV2
const toast = vi.fn()
function Harness({ start, step = null }: { start: PlanV2; step?: string | null }) {
  const [plan, setPlan] = useState(start)
  const [active, setActive] = useState(step)
  const geo = deriveGeometry(plan.options.attic)
  now = plan
  return (
    <MeasureDrawer
      geo={geo} plan={plan} steps={measureSteps(geo, plan)} activeCode={active} onOpen={setActive} onEdit={setPlan} onToast={toast}
      onRemoveDoor={(i) => { setPlan((p) => removeDoor(p, i)); setActive(null) }}
    />
  )
}
const show = (start = examplePlan(), step?: string) => render(<Harness start={start} step={step} />)
const below = () => now.options.below
const page = (name: RegExp) => userEvent.click(screen.getByRole('tab', { name }))
const drawing = () => within(screen.getByRole('toolbar'))
const rows = () => Array.from(document.querySelectorAll<HTMLElement>('.vp-markrow'))
const button = (name: string | RegExp) => screen.getByRole('button', { name })
const pressed = (group: string) => within(screen.getByRole('group', { name: group })).getAllByRole('button').filter((b) => b.getAttribute('aria-pressed') === 'true').map((b) => b.textContent)
async function fill(label: string | RegExp, text: string) {
  const input = screen.getByLabelText(label)
  await userEvent.clear(input)
  if (text) await userEvent.type(input, text)
  return input
}

describe('The drawings and the lists', () => {
  it('each page has a drawing with every one of its measurements, and the same as a list', async () => {
    show()
    const steps = measureSteps(deriveGeometry(now.options.attic), now)
    for (const [tab, letter, name] of [[/^Attic/, 'A', 'attic'], [/^Floor below/, 'B', 'floor below'], [/^Windows/, 'W', 'windows'], [/^Doors/, 'D', 'doors']] as const) {
      await page(tab)
      const codes = steps.map((s) => s.code).filter((c) => c[0] === letter)
      expect(screen.getByRole('toolbar', { name: `Drawing of the ${name}` })).toBeTruthy()
      expect(rows().map((r) => r.dataset.row)).toEqual(codes)
      const marks = drawing().getAllByRole('button')
      expect(marks.map((b) => b.getAttribute('data-mark')).sort()).toEqual([...codes].sort())
      // both say the same, with the value
      expect(new Set(marks.map((b) => b.getAttribute('aria-label')))).toEqual(new Set(rows().map((r) => r.getAttribute('aria-label'))))
    }
  })

  it('tells what is measured from an estimate in words and with a tick, in the list and on the drawing', () => {
    show(withBelow({}, { A1: '2026-12-01' }))
    expect(rows()[0].textContent).toContain('✓ 850 cm')
    expect(rows()[1].textContent).toContain('≈ 287 cm')
    const [a1, a2] = drawing().getAllByRole('button', { name: /^A[12], / }).sort((a, b) => a.dataset.mark!.localeCompare(b.dataset.mark!))
    expect([a1.textContent, a2.textContent]).toEqual(['✓ A1', 'A2'])
    expect(a1.getAttribute('aria-label')).not.toBe(a2.getAttribute('aria-label'))
    expect(a1.getAttribute('aria-label')).toMatch(/850 cm, measured$/)
    expect(a2.getAttribute('aria-label')).toMatch(/287 cm, estimate$/)
    expect(screen.getByRole('tab', { name: 'Attic 1/8' })).toBeTruthy()
    expect(screen.getByText('1 of 26 measured')).toBeTruthy()
  })

  it('the drawing works with the keyboard: one stop, arrows between the marks, Enter opens', async () => {
    show()
    const marks = drawing().getAllByRole('button')
    expect(marks.filter((b) => b.getAttribute('tabindex') === '0')).toHaveLength(1)
    marks[0].focus()
    await userEvent.keyboard('{ArrowRight}{ArrowRight}{ArrowLeft}')
    expect(document.activeElement).toBe(marks[1])
    await userEvent.keyboard('{End}')
    expect(document.activeElement).toBe(marks.at(-1))
    const code = marks.at(-1)!.dataset.mark!
    await userEvent.keyboard('{Enter}')
    expect(screen.getByText(/^\d+ of 26$/)).toBeTruthy()
    expect(document.querySelector('.vp-mark[aria-pressed="true"]')!.getAttribute('data-mark')).toBe(code)
    // and back: the list has that row, with the focus on it
    await userEvent.click(button('Attic'))
    expect(document.activeElement).toBe(document.querySelector(`[data-row="${code}"]`))
  })

  it('the pages work with the arrow keys', async () => {
    show()
    screen.getByRole('tab', { name: /^Attic/ }).focus()
    await userEvent.keyboard('{ArrowRight}')
    expect(document.activeElement).toBe(screen.getByRole('tab', { name: /^Floor below/ }))
    expect(rows()[0].dataset.row).toBe('B1')
    await userEvent.keyboard('{ArrowLeft}{ArrowLeft}')
    expect(rows()[0].dataset.row).toBe('D1')
  })

  it('"Measure next" goes to the first one left on this page, and copying the list has every step', async () => {
    const write = vi.fn<(text: string) => Promise<void>>().mockResolvedValue()
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: write } })
    show(withBelow({ doors: [door({ name: 'Bathroom' })] }, { A1: '2026-12-01', B1: '2026-12-01' }))
    expect(button('Measure next: width between the knee walls')).toBeTruthy()
    await page(/^Floor below/)
    expect(button(/^Measure next: floor to floor/i)).toBeTruthy()
    await page(/^Doors/)
    expect(button('Measure next: Bathroom')).toBeTruthy()
    await userEvent.click(button('Copy the list'))
    const text = write.mock.calls[0][0]
    expect(text.split('\n\n')).toHaveLength(20)
    expect(text).toMatch(/D1 .*Bathroom/)
    expect(toast).toHaveBeenLastCalledWith(expect.stringMatching(/copied/i))
  })

  it('the stairwell: its side, and the five numbers without a step', async () => {
    show()
    await page(/^Floor below/)
    expect(screen.queryByRole('group', { name: 'The stairwell is on the' })).toBeNull()
    await userEvent.click(button('More measurements by the stairwell'))
    await userEvent.click(button('South side'))
    expect(below().side).toBe('S')
    await userEvent.click(button('North side'))
    expect(below().side).toBe('N')
    for (const [label, key, cm] of [[/^Half the house/, 'hw', 205], [/^Landing, from the top step/, 'east', 180], [/^Stairwell to the long wall/, 'off', 12], [/^Railing out/, 'ret', 40], [/^Floor added/, 'fill', 15]] as const) {
      await userEvent.type(await fill(label, String(cm)), '{Enter}')
      expect(below()[key]).toBeCloseTo(cm / 100, 6)
    }
    // held to what a stored plan can hold
    await userEvent.type(await fill(/^Half the house/, '999'), '{Enter}')
    expect(below().hw).toBe(2.4)
  })
})

describe('One measurement', () => {
  it('saves the value, marks it as measured and goes on; Skip changes nothing', async () => {
    show(examplePlan(), 'A1')
    await fill('West gable to east gable', '900')
    await userEvent.click(button('Save and continue'))
    expect(now.options.attic.len).toBe(9)
    expect(now.options.measured.A1).toMatch(/^\d{4}-\d{2}-\d{2}$/)
    expect(screen.getByText('2 of 26')).toBeTruthy()
    const before = now
    await userEvent.click(button('Skip'))
    expect(screen.getByText('3 of 26')).toBeTruthy()
    expect(now).toBe(before)
  })

  it('an impossible number or text stays in its box with a message, and nothing is saved', async () => {
    show(examplePlan(), 'W1')
    const before = now
    const boxes = () => screen.getAllByRole('textbox') as HTMLInputElement[]
    await userEvent.clear(boxes()[1])
    await userEvent.type(boxes()[1], 'about 110')
    await userEvent.clear(boxes()[2])
    await userEvent.type(boxes()[2], '125')
    await userEvent.keyboard('{Enter}')
    expect(now).toBe(before)
    expect(screen.getByRole('alert').textContent).toContain('Enter a number')
    // both boxes keep what was typed, and only the wrong one is marked
    expect(boxes().slice(1, 3).map((b) => b.value)).toEqual(['about 110', '125'])
    expect(boxes().slice(1, 3).map((b) => b.getAttribute('aria-invalid'))).toEqual(['true', null])
    await userEvent.clear(boxes()[1])
    await userEvent.type(boxes()[1], '112,5{Enter}')
    expect(now.options.below).toMatchObject({ winW: 1.125, winH: 1.25 })
  })

  it('a measured value can go back to being an estimate', async () => {
    show(withBelow({}, { A1: '2026-12-01' }), 'A1')
    await userEvent.click(button('Mark as an estimate again'))
    expect(now.options.measured).toEqual({})
    expect(screen.queryByRole('button', { name: 'Mark as an estimate again' })).toBeNull()
  })

  it('the gable window goes away and comes back, and with none there is nothing to measure', async () => {
    show(examplePlan(), 'W2')
    const on = screen.getByRole('switch', { name: 'There is a window in the attic gable' })
    expect(on).toHaveAttribute('aria-checked', 'true')
    await userEvent.click(on)
    expect(now.options.gable.on).toBe(false)
    expect(screen.getByText(/the vent that is there today/)).toBeTruthy()
    expect(screen.queryAllByRole('textbox')).toEqual([])
    await userEvent.click(button('Save and continue'))
    expect(now.options.measured).toEqual({})
    await userEvent.click(button('Doors'))
    await page(/^Windows/)
    expect(rows()[1].textContent).toContain('no window')
    await userEvent.click(rows()[1])
    await userEvent.click(screen.getByRole('switch'))
    expect(now.options.gable.on).toBe(true)
  })

  it('says when the gable window does not fit under the roof', () => {
    const p = examplePlan()
    show({ ...p, options: { ...p.options, gable: { ...p.options.gable, w: 2, h: 1.6 } } }, 'W2')
    expect(screen.getByText(/^This size does not fit under the roof/)).toBeTruthy()
  })
})

describe('Doors on the floor below', () => {
  const mark = (code: string) => document.querySelector<HTMLElement>(`.vp-mark[data-mark="${code}"]:not(.is-over)`)!

  it('a name shows on the drawing and in the list; empty takes it away again', async () => {
    show(examplePlan(), 'D3')
    const name = screen.getByLabelText('Name')
    expect(name).toHaveAttribute('placeholder', 'Door 3, north wall')
    await userEvent.type(name, 'Bathroom{Enter}')
    expect(below().doors[2].name).toBe('Bathroom')
    await userEvent.click(button('Doors'))
    expect(rows()[2].textContent).toContain('Bathroom')
    expect(rows()[2].getAttribute('aria-label')).toMatch(/^D3, Bathroom: /)
    expect(mark('D3').getAttribute('aria-label')).toMatch(/^D3, Bathroom: /)
    expect(mark('D3').querySelector('.is-name')!.textContent).toMatch(/^Bath/)

    await userEvent.click(rows()[2])
    await userEvent.clear(screen.getByLabelText('Name'))
    await userEvent.tab()
    expect(below().doors[2]).not.toHaveProperty('name')
    await userEvent.click(button('Doors'))
    expect(rows()[2].getAttribute('aria-label')).toMatch(/^D3, Door 3, north wall: /)
  })

  it('emoji, blank and very long names', async () => {
    show(examplePlan(), 'D3')
    const name = () => screen.getByLabelText('Name') as HTMLInputElement
    await userEvent.type(name(), '   {Enter}')
    expect(below().doors[2]).not.toHaveProperty('name')
    await userEvent.type(name(), '🛁 Bad{Enter}')
    expect(below().doors[2].name).toBe('🛁 Bad')
    await userEvent.clear(name())
    await userEvent.type(name(), '🛁'.repeat(40))
    // no more than a plan can hold, and never half an emoji
    expect(name().value).toBe('🛁'.repeat(30))
    await userEvent.clear(name())
    await userEvent.type(name(), 'The large room towards the garden{Enter}')
    expect([...below().doors[2].name!].length).toBeLessThanOrEqual(30)
    await userEvent.click(button('Doors'))
    // it has the whole wall to itself here; between other names it is cut (layouts.test.ts)
    expect(mark('D3').querySelector('.is-name')!.textContent).toBe('The large room towards the gar')
    expect(rows()[2].textContent).toContain('The large room towards the gar')
  })

  it('moving a door to another wall; what is typed and not saved stays', async () => {
    show(withBelow({}, { D3: '2026-12-01' }), 'D3')
    await fill('Opening width', '95')
    await userEvent.click(within(screen.getByRole('group', { name: 'Wall' })).getByRole('button', { name: 'West end' }))
    expect(below().doors[2].wall).toBe('W')
    expect(now.options.measured).toEqual({}) // measured from another corner
    expect(pressed('Wall')).toEqual(['West'])
    expect((screen.getByLabelText('Opening width') as HTMLInputElement).value).toBe('95')
    expect(screen.getByLabelText('Name')).toHaveAttribute('placeholder', 'Door 3, west end')
    await userEvent.click(button('Save and continue'))
    expect(below().doors[2].w).toBeCloseTo(0.95, 6)
  })

  it('a door becomes a cupboard and opens into the hallway, as cupboards do', async () => {
    show(examplePlan(), 'D1')
    expect(pressed('How it opens')).toEqual([expect.stringMatching(/^Into the room/)])
    await userEvent.click(button('Cupboard'))
    expect(below().doors[0]).toMatchObject({ kind: 'panel', swing: 'hall' })
    expect(below().doors[1].swing).toBe('room') // the others untouched
    await userEvent.click(button(/^Into hallway.*handle left$/))
    expect(below().doors[0]).toMatchObject({ swing: 'hall', flip: true })
  })

  it('says so at the door, in the list and on the drawing when it would swing over the stairwell', async () => {
    // north-wall door 2.5 m from the east wall: its 90 cm swing reaches 25 cm past the stairwell's west end (doors.test.ts)
    show(withBelow({ doors: [door()] }), 'D1')
    expect(screen.queryByText(/swings over the stairwell/)).toBeNull()
    await userEvent.click(button(/^Into hallway.*handle right$/))
    expect(screen.getByText(/^Fully open, it swings over the stairwell/)).toBeTruthy()
    await userEvent.click(button('Doors'))
    expect(rows()[0]).toHaveAccessibleDescription(/^Fully open, it swings over the stairwell/)
    expect(mark('D1').classList.contains('is-bad')).toBe(true)
  })

  it('adding a door opens it; at the most a plan can hold the button says why it is off', async () => {
    show(withBelow({ doors: Array.from({ length: 19 }, (_, i) => door({ at: 0.2 * i })) }))
    await page(/^Doors/)
    await userEvent.click(button('Add a door'))
    expect(below().doors).toHaveLength(20)
    expect(screen.getByLabelText('Name')).toHaveAttribute('placeholder', 'Door 20, south wall')
    await userEvent.click(button('Doors'))
    expect(button('Add a door')).toBeDisabled()
    expect(button('Add a door')).toHaveAccessibleDescription('The plan has room for 20 doors.')
  })

  it('removing door 3 of 7 keeps the measured marks with their doors', async () => {
    const start = withBelow({}, { A1: '2026-12-01', D3: '2026-12-02', D5: '2026-12-03' })
    const doors = start.options.below.doors
    expect(doors).toHaveLength(7)
    show(start, 'D3')
    await userEvent.click(button('Remove this door'))
    expect(below().doors).toEqual(doors.filter((_, i) => i !== 2))
    expect(now.options.measured).toEqual({ A1: '2026-12-01', D4: '2026-12-03' })
    expect(rows().map((r) => r.querySelector('em')!.textContent![0])).toEqual(['≈', '≈', '≈', '✓', '≈', '≈'])
  })
})
