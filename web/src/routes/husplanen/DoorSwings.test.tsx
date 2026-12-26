// @vitest-environment jsdom
// Door swings: the floor-below doors' "Opens into" select under Measure (with
// its warning when a swing hits the stairwell), and the partition wall's "Door
// opens toward" / "Hinge on". Showing the swings in 3D is a switch in the View
// tray (menu/ViewTray.test.tsx).
import { useState } from 'react'
import { cleanup, screen } from '@testing-library/react'
import { render } from './renderEn'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it } from 'vitest'
import { deriveGeometry } from '../../lib/husplanen/attic'
import { examplePlan, type PlanV2, type WallItem } from '../../lib/husplanen/plan'
import ItemEditor from './ItemEditor'
import RoomPanel from './RoomPanel'

afterEach(cleanup)

const geo = deriveGeometry(examplePlan().options.attic)

function RoomHarness({ start = examplePlan(), seen }: { start?: PlanV2; seen: { plan?: PlanV2 } }) {
  const [plan, setPlan] = useState(start)
  return (
    <RoomPanel
      geo={geo}
      plan={plan}
      onChange={(p) => {
        setPlan(p)
        seen.plan = p
      }}
    />
  )
}

describe('Doors on the floor below: which way they open', () => {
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
