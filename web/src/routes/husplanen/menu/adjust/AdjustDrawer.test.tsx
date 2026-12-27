// @vitest-environment jsdom
// Adjust (plan 212): everything that can be set on each kind of thing. "Show
// where" is in WarningFocus.test.tsx; Undo and locked furniture belong to the
// page: Husplanen.measure.test.tsx.
import { useState } from 'react'
import { cleanup, fireEvent, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { deriveGeometry } from '../../../../lib/husplanen/attic'
import { makeItem } from '../../../../lib/husplanen/items'
import { distancesOf, type Placeable } from '../../../../lib/husplanen/placement'
import { examplePlan, type Item, type PlanV2 } from '../../../../lib/husplanen/plan'
import { patchItem } from '../../planOps'
import { render } from '../../renderEn'
import AdjustDrawer from './AdjustDrawer'

afterEach(cleanup)

const geo = deriveGeometry(examplePlan().options.attic)
const patches: { patch: Record<string, unknown>; by: 'value' | 'slider' }[] = []
let now: PlanV2
function Harness({ start, id }: { start: PlanV2; id: string }) {
  const [plan, setPlan] = useState(start)
  now = plan
  const change = (by: 'value' | 'slider') => (patch: Record<string, unknown>) => {
    patches.push({ patch, by })
    setPlan((p) => patchItem(p, id, patch))
  }
  return (
    <AdjustDrawer
      geo={geo} plan={plan} item={plan.items.find((i) => i.id === id)!} warnings={[]} holesOk={new Set()} locatedCode={null}
      onPatch={change('value')} onSlide={change('slider')} onDuplicate={vi.fn()} onDelete={vi.fn()} onLocate={vi.fn()}
    />
  )
}
function show(start: PlanV2, id: string) {
  patches.length = 0
  render(<Harness start={start} id={id} />)
}
const base = examplePlan()
const first = (type: Item['type']) => base.items.find((i) => i.type === type)!
const item = <T extends Item>(id: string) => now.items.find((i) => i.id === id) as T
const alone = (it: Item): PlanV2 => ({ ...base, items: [it] })
const button = (name: string | RegExp) => screen.getByRole('button', { name })
async function type(label: string | RegExp, text: string) {
  const input = screen.getByLabelText(label)
  await userEvent.clear(input)
  await userEvent.type(input, text)
  await userEvent.tab()
  return input as HTMLInputElement
}

describe('Where furniture stands', () => {
  it('typing the distance to a wall moves it there: 12 cm to the east gable', async () => {
    const desk = first('desk') as Placeable
    show(base, desk.id)
    expect((screen.getByLabelText('Partition wall') as HTMLInputElement).value).toBe('300')
    await type('East gable', '12')
    expect(distancesOf(geo, now, item<Placeable>(desk.id)).e).toBeCloseTo(0.12, 6)
    expect(patches).toEqual([{ patch: { x: expect.any(Number) }, by: 'value' }])
    // nothing else about it changed
    expect({ ...item(desk.id), x: 0 }).toEqual({ ...desk, x: 0 })
    await type('North knee wall', '40,5')
    expect(distancesOf(geo, now, item<Placeable>(desk.id)).n).toBeCloseTo(0.405, 6)
  })

  it('text that is no number changes nothing and stays there with a message', async () => {
    const desk = first('desk')
    show(base, desk.id)
    const input = await type('East gable', 'twelve')
    expect(patches).toEqual([])
    expect(input.value).toBe('twelve')
    expect(input).toHaveAttribute('aria-invalid', 'true')
    expect(input).toHaveAccessibleDescription('That isn’t a number, so nothing has changed.')
    expect(screen.getAllByRole('alert')).toHaveLength(1)
    await type('East gable', '12')
    expect(screen.queryByRole('alert')).toBeNull()
    expect(patches).toHaveLength(1)
  })

  it('without a partition wall the gables are what limits it', () => {
    show(alone(first('desk')), first('desk').id)
    expect(screen.queryByLabelText('Partition wall')).toBeNull()
    expect(screen.getByLabelText('West gable')).toBeTruthy()
    expect(screen.getByLabelText('East gable')).toBeTruthy()
  })
})

describe('What can be set on each kind', () => {
  /** Every setting the editor before plan 212 had, by the name it goes by now. */
  const all: [Item['type'], string[]][] = [
    ['bed', ['North knee wall', 'West gable', 'East gable', 'South knee wall', 'Bed size', 'Rotation']],
    ['desk', ['North knee wall', 'West gable', 'East gable', 'South knee wall', 'Width', 'Depth', 'Height', 'Rotation']],
    ['rug', ['North knee wall', 'West gable', 'East gable', 'South knee wall', 'Width', 'Depth', 'Rotation']],
    ['wall', ['Along the attic', 'Doorway', 'How it opens', 'Door across the attic']],
    ['skylight', ['Side of the roof', 'Between which rafters, from the west', 'Size, width × height in cm', 'Bottom edge above the floor']],
    ['closet', ['Against', 'Side', 'Fit around the stairs and the window']],
    ['storage', ['Along the attic', 'Against', 'Length along the wall', 'Depth from the knee wall', 'Door', 'Fill the corner by the stairs']],
    ['spiral', ['Along the attic', 'Across the attic', 'Bottom step faces', 'Goes up', 'Total turn', 'Number of steps', 'Diameter']],
    ['curved', ['Along the attic', 'Across the attic', 'Climbs toward', 'Turn', 'Number of steps', 'Steps before the turn', 'Width']],
    ['stairs', ['Along the attic', 'Across the attic', 'Arrives facing', 'Width', 'Length of opening', 'Floor-to-floor height']],
  ]
  it.each(all)('%s', (kind, names) => {
    const it_ = base.items.find((i) => i.type === kind) ?? makeItem(geo, base, kind, 'new')
    show(alone(it_), it_.id)
    const named = Array.from(document.querySelectorAll('.vp-adjust :is(input, select, [role=switch], [role=group])'))
      .map((el) => (el as HTMLInputElement).labels?.[0]?.textContent || el.getAttribute('aria-label') || document.getElementById(el.getAttribute('aria-labelledby') ?? '')?.textContent || el.textContent)
    expect(named).toEqual(names)
    expect(screen.queryByRole('spinbutton')).toBeNull()
  })

  it('sizes are typed in cm and held to what a plan can hold; a slider says it is one', async () => {
    const desk = first('desk')
    show(base, desk.id)
    await type('Width', '142,5')
    await type('Height', '900')
    fireEvent.change(screen.getByLabelText('Rotation'), { target: { value: '45' } })
    expect(patches).toEqual([
      { patch: { w: 1.425 }, by: 'value' },
      { patch: { h: 2.6 }, by: 'value' },
      { patch: { rot: 45 }, by: 'slider' },
    ])
  })

  it('a partition wall’s door: which way it opens and where the hinge is, only while there is a door', async () => {
    const wall = first('wall')
    show(base, wall.id)
    expect(button(/^To the east.*hinge north$/)).toHaveAttribute('aria-pressed', 'true')
    await userEvent.click(button(/^To the west.*hinge south$/))
    expect(patches).toEqual([{ patch: { swingTo: 'W', hinge: 'S' }, by: 'value' }])
    await userEvent.click(screen.getByRole('switch', { name: 'Doorway' }))
    expect(item<Item & { door: boolean }>(wall.id).door).toBe(false)
    expect(screen.queryByRole('group', { name: 'How it opens' })).toBeNull()
    expect(screen.queryByLabelText('Door across the attic')).toBeNull()
  })

  it('a closet has its own depth and length when it is not fitted to the window', async () => {
    const closet = makeItem(geo, base, 'closet', 'new')
    show(alone(closet), closet.id)
    await userEvent.click(screen.getByRole('switch', { name: 'Fit around the stairs and the window' }))
    await type('Depth from the gable', '75')
    await type('Length from the eaves', '180')
    expect(item(closet.id)).toMatchObject({ fit: false, d: 0.75, len: 1.8 })
  })

  it('the number of steps goes one at a time, or is worked out from the height', async () => {
    const stairs = first('curved') as Item & { risers: number }
    show(alone({ ...stairs, risers: 0 } as Item), stairs.id)
    const n = parseInt(document.querySelector('.vp-stepper output')!.textContent!, 10)
    expect(button('Choose for me')).toBeDisabled()
    await userEvent.click(button('More steps'))
    expect(item<typeof stairs>(stairs.id).risers).toBe(n + 1)
    await userEvent.click(button('Choose for me'))
    expect(item<typeof stairs>(stairs.id).risers).toBe(0)
    expect(parseInt(document.querySelector('.vp-stepper output')!.textContent!, 10)).toBe(n)
  })

  it('what is good to know, as numbers', () => {
    const sky = first('skylight')
    show(base, sky.id)
    const facts = within(screen.getByRole('region', { name: 'Good to know' }))
    expect(facts.getByText('Gap between rafters here').nextElementSibling!.textContent).toBe('117,5 cm')
    expect(facts.getByText('Top edge above the floor').nextElementSibling!.textContent).toBe('189 cm')
  })
})
