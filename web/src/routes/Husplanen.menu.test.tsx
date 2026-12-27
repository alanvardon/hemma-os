// @vitest-environment jsdom
// Plan 212 — the menus over the 3D view, through the route: one thing open at
// a time, reached and left with the keyboard, focus going back to where it
// came from; trouble with saving never hidden by any of it; and what each menu
// does to the plan. The 3D scene is mocked down to its SceneHandle, the store
// to its calls; the pure core is real.
import { act, fireEvent, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { useImperativeHandle, type Ref } from 'react'
import { createMemoryRouter, RouterProvider } from 'react-router-dom'
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { ConfirmProvider } from '../components/useConfirm'
import { PersistenceError } from '../lib/persistence-error'
import { examplePlan, type Item, type PlanV2 } from '../lib/husplanen/plan'
import * as store from '../lib/husplanen-store'
import { render } from './husplanen/renderEn'
import type { SceneHandle, SceneProps } from './husplanen/scene/Scene'
import Husplanen from './Husplanen'

const POSE = { p: [9, 9, 9], t: [0, 0, 0] } as const
const h = vi.hoisted(() => ({
  props: null as null | SceneProps,
  flights: [] as unknown[],
  aside: [] as boolean[],
  floor: null as null | { x: number; z: number },
  listener: null as null | ((c: unknown) => void),
}))

vi.mock('./husplanen/scene/Scene', () => ({
  default: function MockScene(props: SceneProps & { ref?: Ref<SceneHandle> }) {
    h.props = props
    useImperativeHandle(props.ref, () => ({
      getPose: () => POSE as never,
      flyTo: (cam) => { h.flights.push(cam) },
      setAside: (on) => { h.aside.push(on) },
      itemScreenBox: () => ({ x0: 400, y0: 400, x1: 500, y1: 500 }),
      itemBox: () => null,
      setFov: () => {},
      snapshot: () => true,
      getCamera: () => null,
      getCanvas: () => null,
      floorAt: () => h.floor,
      setOrbitEnabled: () => {},
      setFrameHook: () => {},
      startPhoto: () => {},
      stopPhoto: () => {},
      savePhoto: () => Promise.resolve(),
    }), [])
    return <canvas data-testid="scene" />
  },
}))
vi.mock('../lib/husplanen-store', () => ({
  MAX_PLAN_NAME: 80,
  loadPlans: vi.fn(),
  savePlan: vi.fn(),
  deletePlan: vi.fn(),
  pendingConflict: vi.fn(() => null),
  onConflictChange: vi.fn((l: (c: unknown) => void) => {
    h.listener = l
    return () => {}
  }),
  newPlanRow: vi.fn(),
  copyName: vi.fn((name: string, suffix = ' (copy)') => name + suffix),
  duplicatePlanRow: vi.fn(),
  normalizePlanName: vi.fn((s: string) => s.trim() || null),
}))

const savePlan = vi.mocked(store.savePlan)
const loadPlans = vi.mocked(store.loadPlans)
const row = (plan: PlanV2, id = 'row-1', name = 'Husplanen'): store.AtticPlanRow => ({ id, name, schema_version: 2, plan, created_at: '2026-11-25T10:00:00.000Z' })

async function open() {
  const router = createMemoryRouter([{ path: '/husplanen', element: <Husplanen /> }, { path: '/', element: <div>Home</div> }], { initialEntries: ['/husplanen'] })
  render(<ConfirmProvider><RouterProvider router={router} /></ConfirmProvider>)
  await screen.findByTestId('scene')
}
const plan = () => h.props!.plan
const item = (id: string) => plan().items.find((i) => i.id === id) as Item & { rot: number; size: string }
const dock = (name: RegExp) => within(screen.getByRole('navigation', { name: 'Menu' })).getByRole('button', { name })
const tool = (name: string) => within(screen.getByRole('group', { name: 'Tools' })).getByRole('button', { name }) as HTMLButtonElement
const problems = () => screen.getByRole('button', { name: /^\d+ problems?$/ })
/** The list of what is in the plan, from the Add tray. */
async function openList() {
  await userEvent.click(dock(/^Add/))
  await userEvent.click(screen.getByRole('button', { name: /^See all \d+ items in the plan/ }))
}
const planButton = () => screen.getByRole('button', { name: /^Plan:/ })
const region = (name: string) => screen.queryByRole('region', { name })
const bar = (name: string) => screen.queryByRole('toolbar', { name: `${name}, selected` })
/** Everything that can be open; there is never more than one. */
const opened = () => Array.from(document.querySelectorAll('.vp-menu, .vp-tray, .vp-drawer'))
const select = (id: string | null) => act(() => h.props!.onSelect(id))

beforeAll(() => {
  HTMLDialogElement.prototype.showModal = function () { this.open = true }
  HTMLDialogElement.prototype.close = function () { this.open = false }
})

beforeEach(() => {
  vi.clearAllMocks()
  Object.assign(h, { props: null, flights: [], aside: [], floor: null, listener: null })
  localStorage.clear()
  HTMLCanvasElement.prototype.getContext = (() => ({})) as never // WebGL "available"
  loadPlans.mockResolvedValue({ rows: [row(examplePlan())], fromCache: false, invalid: [] })
  savePlan.mockResolvedValue(undefined)
})

describe('Opening and closing', () => {
  it('the keyboard opens each of them, focus moves in, and Esc gives it back to the button', async () => {
    await open()
    const all: [() => HTMLElement, string][] = [
      [planButton, 'Plan variants'],
      [() => tool('More'), 'More'],
      [problems, 'Turning stairs 1 of 5'],
      [() => dock(/^Add/), 'Add'],
      [() => dock(/^Finishes/), 'Finishes'],
      [() => dock(/^View/), 'View'],
      [() => dock(/^Measure/), 'Measure'],
    ]
    for (const [button, name] of all) {
      button().focus()
      await userEvent.keyboard('{Enter}')
      expect(opened()).toEqual([region(name)])
      expect(document.activeElement).toBe(region(name))
      await userEvent.keyboard('{Escape}')
      expect(opened()).toEqual([])
      expect(document.activeElement).toBe(button())
    }
  })

  it('opening one closes the other, and the same button closes it again', async () => {
    await open()
    await userEvent.click(dock(/^Finishes/))
    expect(dock(/^Finishes/)).toHaveAttribute('aria-expanded', 'true')
    await userEvent.click(dock(/^View/))
    expect(opened()).toEqual([region('View')])
    expect(dock(/^Finishes/)).toHaveAttribute('aria-expanded', 'false')
    await userEvent.click(tool('More'))
    expect(opened()).toEqual([region('More')])
    await userEvent.click(tool('More'))
    expect(opened()).toEqual([])
  })

  it('a drawer opened from the "…" menu gives focus back to that button', async () => {
    await open()
    await userEvent.click(tool('More'))
    await userEvent.click(screen.getByRole('button', { name: /^Quantities and cost/ }))
    expect(opened()).toEqual([region('Quantities and cost')])
    await userEvent.click(within(region('Quantities and cost')!).getByRole('button', { name: 'Close' }))
    expect(document.activeElement).toBe(tool('More'))
  })

  it('a press on the 3D view closes menus and trays, not a drawer beside it', async () => {
    await open()
    const view = screen.getByTestId('scene')
    for (const button of [planButton, () => dock(/^Add/)]) {
      await userEvent.click(button())
      expect(opened()).toHaveLength(1)
      fireEvent.pointerDown(view)
      expect(opened()).toEqual([])
    }
    await openList()
    fireEvent.pointerDown(view)
    expect(opened()).toEqual([region('In the plan')])
  })

  it('Esc closes the top thing only: the measuring step before Measure, and a dialog before anything', async () => {
    await open()
    await userEvent.click(dock(/^Measure/))
    await userEvent.click(within(screen.getByRole('list')).getByRole('button', { name: /^A1, / }))
    expect(h.props!.highlights).toMatchObject({ code: 'A1' })
    await userEvent.keyboard('{Escape}')
    expect(h.props!.highlights).toBeNull()
    expect(region('Measure')).toBeTruthy()
    // the flight to the step is taken back when Measure closes
    await userEvent.keyboard('{Escape}')
    expect(region('Measure')).toBeNull()
    expect(h.flights.at(-1)).toEqual(POSE)

    await userEvent.click(tool('More'))
    await userEvent.click(screen.getByRole('button', { name: /^Copies of the plan/ }))
    await userEvent.click(screen.getByRole('button', { name: 'Start over with the example' }))
    await screen.findByRole('button', { name: 'Replace the plan' })
    fireEvent.keyDown(document, { key: 'Escape' })
    expect(region('Copies of the plan')).toBeTruthy()
  })

  it('"Show where" in the rules flies there, Esc hides the spot first, and closing flies back', async () => {
    await open()
    await userEvent.click(tool('More'))
    await userEvent.click(screen.getByRole('button', { name: /^Building rules/ }))
    await userEvent.click(screen.getByRole('button', { name: /^Show where: .*Free height 164 cm/ }))
    expect(h.flights).toHaveLength(1)
    expect(h.props!.highlights).toBeTruthy()
    expect(h.props!.selectedId).toBe('c1')
    await userEvent.keyboard('{Escape}')
    expect(h.props!.highlights).toBeNull()
    expect(region('Building rules')).toBeTruthy()
    await userEvent.keyboard('{Escape}')
    expect(region('Building rules')).toBeNull()
    expect(h.flights.at(-1)).toEqual(POSE)
    expect(h.props!.selectedId).toBeNull() // the rules picked it, so they let go of it
  })

  it('the 3D view makes room for a drawer in a wide window only', async () => {
    const real = window.matchMedia
    window.matchMedia = ((q: string) => ({ ...real(q), matches: q.includes('min-width: 1001px') })) as never
    try {
      await open()
      await userEvent.click(dock(/^Add/))
      expect(h.aside.at(-1)).toBe(false)
      await userEvent.click(screen.getByRole('button', { name: /^See all/ }))
      expect(h.aside.at(-1)).toBe(true)
      await userEvent.keyboard('{Escape}')
      expect(h.aside.at(-1)).toBe(false)
    } finally {
      window.matchMedia = real
    }
  })
})

describe('Trouble with saving', () => {
  const FAILED = 'The latest change is not saved.'
  const pill = () => screen.getByText(FAILED).closest('[role=status]') as HTMLElement

  it('a failed save stands beside the plan’s name whatever is open, and Try again saves it', async () => {
    savePlan.mockRejectedValue(new PersistenceError('offline'))
    await open()
    act(() => h.props!.onMoveItem('b1', { x: 2.05, z: 0.5 }))
    act(() => h.props!.onDragEnd())
    act(() => { window.dispatchEvent(new Event('pagehide')) })
    expect(await screen.findByText(FAILED)).toBeTruthy()
    for (const button of [planButton, () => tool('More'), problems, () => dock(/^Add/), () => dock(/^Finishes/), () => dock(/^View/), () => dock(/^Measure/)]) {
      await userEvent.click(button())
      expect(opened()).toHaveLength(1)
      expect(pill()).toBeVisible()
      expect(opened()[0]).not.toContainElement(pill())
    }
    await userEvent.click(within(pill()).getByRole('button', { name: 'Try again' })) // still offline
    await waitFor(() => expect(savePlan).toHaveBeenCalledTimes(2))
    expect(await screen.findByText(FAILED)).toBeTruthy()
    savePlan.mockResolvedValue(undefined)
    await userEvent.click(within(pill()).getByRole('button', { name: 'Try again' }))
    await waitFor(() => expect(screen.queryByText(FAILED)).toBeNull())
    expect((savePlan.mock.lastCall![0].plan.items.find((i) => i.id === 'b1') as { x: number }).x).toBe(2.05)
  })

  it('a plan changed on another device says so, without a retry that could not help', async () => {
    await open()
    act(() => h.listener!({ id: 'op-1', resource: 'attic_plans' }))
    const note = screen.getByText('The plan was changed on another device.').closest('[role=status]') as HTMLElement
    expect(within(note).queryByRole('button')).toBeNull()
    await userEvent.click(dock(/^View/))
    expect(note).toBeVisible()
  })

  it('stored plans that cannot be read are marked on the name before anything is opened', async () => {
    loadPlans.mockResolvedValue({ rows: [row(examplePlan())], fromCache: false, invalid: [{ id: 'x', raw: {} }, { id: 'y', raw: {} }] })
    await open()
    expect(planButton().querySelector('.vp-unread-mark')).toBeVisible()
    await userEvent.click(planButton())
    expect(region('Plan variants')).toHaveTextContent('2 saved plans can’t be read and are left untouched.')
  })
})

describe('Add and the list', () => {
  it('adds a thing, selects it, and Undo takes it away again', async () => {
    await open()
    const n = plan().items.length
    await userEvent.click(dock(/^Add/))
    await userEvent.click(within(screen.getByRole('group', { name: 'Furniture' })).getByRole('button', { name: 'Sofa' }))
    expect(plan().items).toHaveLength(n + 1)
    const added = plan().items.at(-1)!
    expect(added.type).toBe('sofa')
    expect(h.props!.selectedId).toBe(added.id)
    expect(bar('Sofa')).toBeVisible()
    expect(opened()).toEqual([])
    await userEvent.click(tool('Undo'))
    expect(plan().items).toHaveLength(n)
    expect(bar('Sofa')).toBeNull()
  })

  it('offers every kind of thing once, in four groups', async () => {
    await open()
    await userEvent.click(dock(/^Add/))
    const groups = ['Furniture', 'Walls and storage', 'Stairs', 'Windows'].map((name) => within(screen.getByRole('group', { name })).getAllByRole('button').length)
    expect(groups).toEqual([7, 3, 3, 1])
  })

  it('the list tells things of a kind apart, selects them, and offers a first thing when the plan is empty', async () => {
    await open()
    await userEvent.click(dock(/^Add/))
    await userEvent.click(screen.getByRole('button', { name: `See all ${plan().items.length} items in the plan` }))
    const list = within(region('In the plan')!)
    expect(list.getByRole('button', { name: /^Nightstand.*north side/ })).toBeTruthy()
    const south = list.getByRole('button', { name: /^Nightstand.*south side/ })
    await userEvent.click(south)
    expect(south).toHaveAttribute('aria-current', 'true')
    expect((plan().items.find((i) => i.id === h.props!.selectedId) as { z: number }).z).toBeGreaterThan(0)
    expect(list.getByText('Room 2')).toBeTruthy() // the partition wall makes two rooms
  })

  it('deleting the last thing leaves the list with one way on: adding something', async () => {
    const only = examplePlan().items.filter((i) => i.type === 'bed')
    loadPlans.mockResolvedValue({ rows: [row({ ...examplePlan(), items: only })], fromCache: false, invalid: [] })
    await open()
    expect(screen.queryByRole('button', { name: /problem/ })).toBeNull()
    await userEvent.click(dock(/^Add/))
    await userEvent.click(screen.getByRole('button', { name: 'See the one item in the plan' }))
    await userEvent.click(within(region('In the plan')!).getByRole('button', { name: /^Bed/ }))
    await userEvent.click(within(bar('Bed')!).getByRole('button', { name: 'Delete' }))
    const list = within(region('In the plan')!)
    expect(await list.findByText('Nothing in the plan yet.')).toBeTruthy()
    await userEvent.click(list.getByRole('button', { name: 'Add something' }))
    expect(opened()).toEqual([region('Add')])
    expect(screen.queryByRole('button', { name: /in the plan/ })).toBeNull()
  })
})

describe('The bar beside the selected item', () => {
  it('turns by 15° and to the next quarter, and changes the size', async () => {
    await open()
    select('b1')
    const bed = within(bar('Bed')!)
    expect(bed.getByText('Fits')).toBeTruthy()
    expect(item('b1').rot).toBe(90)
    await userEvent.click(bed.getByRole('button', { name: 'Turn right 15°' }))
    expect(item('b1').rot).toBe(105)
    await userEvent.click(bed.getByRole('button', { name: /^105°\. Turn to the next quarter/ }))
    expect(item('b1').rot).toBe(180)
    await userEvent.click(bed.getByRole('button', { name: 'Turn left 15°' }))
    expect(item('b1').rot).toBe(165)
    await userEvent.selectOptions(bed.getByRole('combobox', { name: 'Bed size' }), '120×200')
    expect(item('b1').size).toBe('120×200')
  })

  it('Adjust, Esc back to the bar, duplicate and delete with focus on Undo', async () => {
    await open()
    const n = plan().items.length
    select('b1')
    await userEvent.click(within(bar('Bed')!).getByRole('button', { name: 'Adjust' }))
    expect(region('Bed')).toBeTruthy()
    await userEvent.keyboard('{Escape}')
    expect(opened()).toEqual([])
    expect(document.activeElement).toBe(within(bar('Bed')!).getByRole('button', { name: 'Adjust' }))

    await userEvent.click(within(bar('Bed')!).getByRole('button', { name: 'Duplicate' }))
    expect(plan().items).toHaveLength(n + 1)
    expect(h.props!.selectedId).not.toBe('b1')
    await userEvent.click(within(bar('Bed')!).getByRole('button', { name: 'Delete' }))
    expect(plan().items).toHaveLength(n)
    expect(bar('Bed')).toBeNull()
    await waitFor(() => expect(document.activeElement).toBe(tool('Undo')))
  })

  it('steps aside for what is about the whole house, which also lets go of the item', async () => {
    await open()
    select('b1')
    await openList()
    expect(bar('Bed')).toBeNull() // Add let go of it
    await userEvent.click(within(region('In the plan')!).getByRole('button', { name: /^Bed/ }))
    expect(bar('Bed')).toBeVisible() // the list and the bar go together
    await userEvent.click(dock(/^Finishes/))
    expect(bar('Bed')).toBeNull()
    expect(h.props!.selectedId).toBeNull()
  })

  it('on a phone, picking in the list closes the sheet that lies over the bar', async () => {
    const real = window.matchMedia
    window.matchMedia = ((q: string) => ({ ...real(q), matches: q.includes('max-width: 860px') })) as never
    try {
      await open()
      await openList()
      await userEvent.click(within(region('In the plan')!).getByRole('button', { name: /^Bed/ }))
      expect(opened()).toEqual([])
      expect(bar('Bed')).toBeVisible()
    } finally {
      window.matchMedia = real
    }
  })
})

describe('Finishes', () => {
  it('a colour is one press, and one step to undo', async () => {
    await open()
    const was = plan().materials.floor
    await userEvent.click(dock(/^Finishes/))
    expect(screen.getByRole('button', { name: 'White-oiled oak' })).toHaveAttribute('aria-pressed', String(was === 'whiteoak'))
    await userEvent.click(screen.getByRole('button', { name: 'Smoked oak' }))
    expect(plan().materials.floor).toBe('smoked')
    await userEvent.click(tool('Undo'))
    expect(plan().materials.floor).toBe(was)
  })

  it('the arrow keys go through the tabs', async () => {
    await open()
    await userEvent.click(dock(/^Finishes/))
    screen.getByRole('tab', { name: 'Floor' }).focus()
    await userEvent.keyboard('{ArrowRight}')
    expect(screen.getByRole('tab', { name: 'Ceiling panelling' })).toHaveAttribute('aria-selected', 'true')
    expect(document.activeElement).toBe(screen.getByRole('tab', { name: 'Ceiling panelling' }))
    await userEvent.keyboard('{ArrowLeft}{ArrowLeft}')
    expect(screen.getByRole('tab', { name: 'Knee walls and insulation' })).toHaveAttribute('aria-selected', 'true')
  })

  it('knee walls open and ceilings are insulated bay by bay, or all at once', async () => {
    await open()
    await userEvent.click(dock(/^Finishes/))
    await userEvent.click(screen.getByRole('tab', { name: 'Knee walls and insulation' }))
    await userEvent.click(screen.getByRole('button', { name: 'North knee wall, bay 2: Wall' }))
    expect(plan().options.knee).toMatchObject({ N: [1] })
    const north2 = screen.getByRole('button', { name: 'North knee wall, bay 2: Open' })
    expect(north2).toHaveAttribute('aria-pressed', 'true')
    await userEvent.click(north2)
    expect(plan().options.knee.N).toEqual([])
    await userEvent.click(screen.getByRole('button', { name: 'Ceiling, bay 1: As it is' }))
    expect(plan().options.board).toEqual([0])
    await userEvent.click(screen.getByRole('button', { name: 'Insulate the whole ceiling' }))
    expect(plan().options.board).toEqual([0, 1, 2, 3, 4, 5, 6])
    await userEvent.click(screen.getByRole('button', { name: 'Take away all insulation' }))
    expect(plan().options.board).toEqual([])
  })

  it('leads to the quantities, where a price is saved with the plan', async () => {
    await open()
    await userEvent.click(dock(/^Finishes/))
    await userEvent.click(screen.getByRole('button', { name: 'Quantities and cost' }))
    await userEvent.type(screen.getByLabelText('Floor'), '450,5{Enter}')
    expect(plan().prices?.floor).toBe(450.5)
  })
})

describe('View, compass and copies', () => {
  it('a camera flies there and stays marked until the view is dragged', async () => {
    await open()
    await userEvent.click(dock(/^View/))
    expect(screen.getByRole('button', { name: 'Overview' })).toHaveAttribute('aria-pressed', 'true')
    await userEvent.click(screen.getByRole('button', { name: 'Eye level' }))
    expect(h.props!.camera).toBe('eye')
    expect(screen.getByRole('button', { name: 'Eye level' })).toHaveAttribute('aria-pressed', 'true')
    fireEvent.pointerDown(screen.getByTestId('scene'))
    await userEvent.click(dock(/^View/))
    expect(document.querySelector('.vp-cams [aria-pressed=true]')).toBeNull()
  })

  it('the headroom colours are explained while they show', async () => {
    await open()
    expect(document.querySelector('.vp-legend')).toBeNull()
    await userEvent.click(dock(/^View/))
    await userEvent.click(screen.getByRole('switch', { name: 'Headroom' }))
    expect(document.querySelector('.vp-legend')).toBeVisible()
  })

  it('the real sun’s date and time stay when the tray closes', async () => {
    await open()
    await userEvent.click(dock(/^View/))
    await userEvent.click(screen.getByRole('button', { name: 'Real sun' }))
    expect(within(region('View')!).getByLabelText('Time')).toBeTruthy()
    await userEvent.keyboard('{Escape}')
    expect(screen.getAllByLabelText('Time')).toHaveLength(1)
  })

  it('the compass is behind the light, and turns the shared plan', async () => {
    await open()
    await userEvent.click(dock(/^View/))
    await userEvent.click(screen.getByRole('button', { name: 'Compass and place' }))
    fireEvent.change(screen.getByRole('slider', { name: 'The garden end points' }), { target: { value: '181' } })
    expect(plan().options.site.ridgeBearing).toBe(181)
    await userEvent.keyboard('{Escape}')
    expect(document.activeElement).toBe(dock(/^View/))
  })

  it('a copy: as text, brought in after asking, and starting over keeps what was measured in the attic', async () => {
    await open()
    const user = userEvent.setup()
    const write = vi.spyOn(navigator.clipboard, 'writeText')
    await user.click(tool('More'))
    await user.click(screen.getByRole('button', { name: /^Copies of the plan/ }))
    await user.click(screen.getByRole('button', { name: 'Copy as text' }))
    expect(JSON.parse(String(write.mock.lastCall?.[0]))).toEqual(plan())
    write.mockRejectedValueOnce(new Error('blocked'))
    await user.click(screen.getByRole('button', { name: 'Copy as text' }))
    expect(await screen.findByText(/Copying is blocked here/)).toBeTruthy()

    const copy: PlanV2 = { ...examplePlan(), items: examplePlan().items.slice(0, 2) }
    copy.options.measured = { A1: '2026-12-01', B1: '2026-12-01' }
    fireEvent.change(screen.getByLabelText('Paste a copied plan here'), { target: { value: JSON.stringify(copy) } })
    await user.click(screen.getByRole('button', { name: 'Load plan' }))
    await user.click(await screen.findByRole('button', { name: 'Replace the plan' }))
    await waitFor(() => expect(plan().items).toHaveLength(2))

    await user.click(screen.getByRole('button', { name: 'Start over with the example' }))
    await user.click(await screen.findByRole('button', { name: 'Replace the plan' }))
    await waitFor(() => expect(plan().items).toHaveLength(11))
    expect(plan().options.measured).toEqual({ A1: '2026-12-01' })
  })
})
