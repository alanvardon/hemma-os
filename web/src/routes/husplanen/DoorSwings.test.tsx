// @vitest-environment jsdom
// Door swings: the Room tab's "Show door swings" view toggle, the floor-below
// door editor's "Opens into" select (with its warning when a swing hits the
// stairwell), and the partition wall's "Door opens toward" / "Hinge on".
import { useState } from 'react'
import { cleanup, screen } from '@testing-library/react'
import { render } from './renderEn'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it } from 'vitest'
import { deriveGeometry } from '../../lib/husplanen/attic'
import { defaultViewPrefs, examplePlan, type PlanV2, type ViewPrefs, type WallItem } from '../../lib/husplanen/plan'
import ItemEditor from './ItemEditor'
import RoomPanel from './RoomPanel'

afterEach(cleanup)

const geo = deriveGeometry(examplePlan().options.attic)

function RoomHarness({ start = examplePlan(), seen }: { start?: PlanV2; seen: { plan?: PlanV2; view?: ViewPrefs } }) {
  const [plan, setPlan] = useState(start)
  const [view, setView] = useState<ViewPrefs>(defaultViewPrefs())
  return (
    <RoomPanel
      geo={geo}
      plan={plan}
      view={view}
      onView={(v) => {
        setView(v)
        seen.view = v
      }}
      onChange={(p) => {
        setPlan(p)
        seen.plan = p
      }}
      onMeasure={() => {}}
    />
  )
}

describe('Room tab: door swings', () => {
  it('"Show door swings" is off by default and turns the view preference on and off', async () => {
    const seen: { view?: ViewPrefs } = {}
    render(<RoomHarness seen={seen} />)
    const box = screen.getByLabelText('Show door swings') as HTMLInputElement
    expect(box.checked).toBe(false)
    await userEvent.click(box)
    expect(seen.view?.doorSwings).toBe(true)
    expect(box.checked).toBe(true)
    expect(screen.getByText(/Swings that hit something are orange/)).toBeInTheDocument()
    await userEvent.click(box)
    expect(seen.view?.doorSwings).toBe(false)
  })

  it('each door has "Opens into"; the defaults are the room for doors and the hallway for the cupboard', async () => {
    const seen: { plan?: PlanV2 } = {}
    render(<RoomHarness seen={seen} />)
    const first = screen.getByLabelText('Door 1, opens into') as HTMLSelectElement
    expect(first.value).toBe('room')
    expect((screen.getByLabelText('Door 6, opens into') as HTMLSelectElement).value).toBe('hall')
    await userEvent.selectOptions(first, 'hall')
    expect(seen.plan?.options.below.doors[0].swing).toBe('hall')
    expect(seen.plan?.options.below.doors[1].swing).toBe('room') // the others untouched
  })

  it('changing a door to a cupboard gives it the cupboard swing', async () => {
    const seen: { plan?: PlanV2 } = {}
    render(<RoomHarness seen={seen} />)
    await userEvent.selectOptions(screen.getByLabelText('Door 1, type'), 'panel')
    expect(seen.plan?.options.below.doors[0]).toMatchObject({ kind: 'panel', swing: 'hall' })
  })

  it('warns at the door when opening it into the hallway would swing it over the stairwell', async () => {
    // north-wall door 2.5 m from the east wall: its 90 cm swing reaches 25 cm past the stairwell's west end (doors.test.ts)
    const p = examplePlan()
    const start: PlanV2 = { ...p, options: { ...p.options, below: { ...p.options.below, doors: [{ wall: 'N', at: 2.5, w: 0.9, kind: 'door', flip: false, swing: 'room' }] } } }
    render(<RoomHarness start={start} seen={{}} />)
    expect(screen.queryByText(/swings over the stairwell/)).toBeNull()
    await userEvent.selectOptions(screen.getByLabelText('Door 1, opens into'), 'hall')
    expect(screen.getByText(/Opening fully, it swings over the stairwell/)).toBeInTheDocument()
  })
})

describe('Partition wall editor: door swing', () => {
  function WallHarness({ seen }: { seen: Record<string, unknown>[] }) {
    const plan = examplePlan()
    const [wall, setWall] = useState(plan.items.find((i) => i.type === 'wall') as WallItem)
    return (
      <ItemEditor
        geo={geo}
        plan={plan}
        item={wall}
        warnings={[]}
        holesOk={new Set()}
        onPatch={(patch) => {
          seen.push(patch)
          setWall((w) => ({ ...w, ...patch }))
        }}
        onDone={() => {}}
        onDuplicate={() => {}}
        onDelete={() => {}}
      />
    )
  }

  it('shows "Door opens toward" and "Hinge on" with the defaults, and patches the wall', async () => {
    const seen: Record<string, unknown>[] = []
    render(<WallHarness seen={seen} />)
    const to = screen.getByLabelText('Door opens toward') as HTMLSelectElement
    const hinge = screen.getByLabelText('Hinge on') as HTMLSelectElement
    expect([to.value, hinge.value]).toEqual(['E', 'N'])
    await userEvent.selectOptions(to, 'W')
    await userEvent.selectOptions(hinge, 'S')
    expect(seen).toEqual([{ swingTo: 'W' }, { hinge: 'S' }])
  })

  it('hides them when the wall has no door', async () => {
    render(<WallHarness seen={[]} />)
    await userEvent.click(screen.getByLabelText('Door opening'))
    expect(screen.queryByLabelText('Door opens toward')).toBeNull()
    expect(screen.queryByLabelText('Hinge on')).toBeNull()
  })
})
