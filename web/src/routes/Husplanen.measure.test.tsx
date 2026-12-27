// @vitest-environment jsdom
// Plan 212 — Measure and Adjust through the route: what a door is called shows
// everywhere, each value is one step back with Undo, and what is typed is what
// is saved. The 3D scene is mocked down to its SceneHandle, the store to its
// calls; the pure core and the history are real.
import { act, fireEvent, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { useImperativeHandle, type Ref } from 'react'
import { createMemoryRouter, RouterProvider } from 'react-router-dom'
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { ConfirmProvider } from '../components/useConfirm'
import { deriveGeometry } from '../lib/husplanen/attic'
import { distancesOf, type Placeable } from '../lib/husplanen/placement'
import { examplePlan, type PlanV2 } from '../lib/husplanen/plan'
import * as store from '../lib/husplanen-store'
import { render } from './husplanen/renderEn'
import type { SceneHandle, SceneProps } from './husplanen/scene/Scene'
import Husplanen from './Husplanen'

const POSE = { p: [9, 9, 9], t: [0, 0, 0] } as const
const h = vi.hoisted(() => ({
  props: null as null | SceneProps,
  flights: [] as unknown[],
  aside: [] as boolean[],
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
      floorAt: () => null,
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
const item = (id: string) => plan().items.find((i) => i.id === id) as Placeable
const dock = (name: RegExp) => within(screen.getByRole('navigation', { name: 'Menu' })).getByRole('button', { name })
const tool = (name: string) => within(screen.getByRole('group', { name: 'Tools' })).getByRole('button', { name }) as HTMLButtonElement
const region = (name: string) => screen.queryByRole('region', { name })
const bar = (name: string) => screen.queryByRole('toolbar', { name: `${name}, selected` })
const select = (id: string | null) => act(() => h.props!.onSelect(id))

beforeAll(() => {
  HTMLDialogElement.prototype.showModal = function () { this.open = true }
  HTMLDialogElement.prototype.close = function () { this.open = false }
})

beforeEach(() => {
  vi.clearAllMocks()
  Object.assign(h, { props: null, flights: [], aside: [], listener: null })
  localStorage.clear()
  HTMLCanvasElement.prototype.getContext = (() => ({})) as never // WebGL "available"
  loadPlans.mockResolvedValue({ rows: [row(examplePlan())], fromCache: false, invalid: [] })
  savePlan.mockResolvedValue(undefined)
})


const door = (i: number) => plan().options.below.doors[i]
const measured = () => plan().options.measured
const row_ = (code: string) => document.querySelector<HTMLElement>(`[data-row="${code}"]`)!
const mark = (code: string) => document.querySelector<HTMLElement>(`.vp-mark[data-mark="${code}"]`)!
const button = (name: string | RegExp) => screen.getByRole('button', { name })
const undo = () => userEvent.click(tool('Undo'))
async function openDoor(code: string) {
  await userEvent.click(dock(/^Measure/))
  await userEvent.click(screen.getByRole('tab', { name: /^Doors/ }))
  await userEvent.click(row_(code))
}
async function adjust(id: string, name: string) {
  select(id)
  await userEvent.click(within(bar(name)!).getByRole('button', { name: 'Adjust' }))
  return region(name)!
}
async function type(label: string | RegExp, text: string) {
  const input = screen.getByLabelText(label)
  await userEvent.clear(input)
  await userEvent.type(input, text)
  await userEvent.tab()
}

describe('Measure', () => {
  it('a door’s name is the title of its step, and is on the drawing, in the list and in what is saved', async () => {
    await open()
    await openDoor('D3')
    expect(region('Door 3, north wall')).toBeTruthy()
    expect(h.props!.highlights).toMatchObject({ code: 'D3' })
    await userEvent.type(screen.getByLabelText('Name'), 'Bathroom{Enter}')
    expect(region('Bathroom')).toBeTruthy()
    expect(document.activeElement).toBe(screen.getByLabelText('Name')) // the focus is not taken away
    await userEvent.click(button('Doors'))
    expect(region('Measure')).toBeTruthy()
    expect(row_('D3').textContent).toContain('Bathroom')
    expect(mark('D3').getAttribute('aria-label')).toMatch(/^D3, Bathroom: /)
    act(() => { document.dispatchEvent(new Event('pagehide')); window.dispatchEvent(new Event('pagehide')) })
    await vi.waitFor(() => expect(savePlan).toHaveBeenCalled(), 3000)
    expect(savePlan.mock.calls.at(-1)![0].plan.options.below.doors[2].name).toBe('Bathroom')
  })

  it('removing a door says so with a way back, for as long as nothing else has changed', async () => {
    const p = examplePlan()
    const start = { ...p, options: { ...p.options, measured: { D3: '2026-12-02', D5: '2026-12-03' } } }
    loadPlans.mockResolvedValue({ rows: [row(start)], fromCache: false, invalid: [] })
    await open()
    await openDoor('D3')
    await userEvent.click(button('Remove this door'))
    expect(region('Measure')).toBeTruthy()
    expect(plan().options.below.doors).toHaveLength(6)
    expect(measured()).toEqual({ D4: '2026-12-03' })
    const toast = () => within(document.querySelector<HTMLElement>('.vp-toast')!)
    await userEvent.click(toast().getByRole('button', { name: 'Undo' }))
    expect(plan().options.below.doors).toEqual(start.options.below.doors)
    expect(measured()).toEqual(start.options.measured)
    expect(toast().getByText('The door is back.')).toBeTruthy()

    await userEvent.click(row_('D3'))
    await userEvent.click(button('Remove this door'))
    await userEvent.click(button('Add a door'))
    expect(toast().getByText('Door removed')).toBeTruthy()
    expect(toast().queryByRole('button')).toBeNull() // it would take the new door away
  })

  it('undoing a new door takes its form away too, and one Esc then closes Measure', async () => {
    await open()
    await userEvent.click(dock(/^Measure/))
    await userEvent.click(screen.getByRole('tab', { name: /^Doors/ }))
    await userEvent.click(button('Add a door'))
    expect(region('Door 8, south wall')).toBeInTheDocument()
    await undo()
    expect(region('Measure')).toBeInTheDocument()
    await userEvent.keyboard('{Escape}')
    expect(region('Measure')).toBeNull()
  })

  it('each value is one step back with Undo', async () => {
    await open()
    const start = plan()
    await openDoor('D3')
    await userEvent.type(screen.getByLabelText('Name'), 'Bathroom{Enter}')
    await userEvent.click(within(screen.getByRole('group', { name: 'Wall' })).getByRole('button', { name: 'South wall' }))
    await userEvent.click(button(/^Into hallway.*handle left$/))
    await type('Opening width', '95')
    await userEvent.click(button('Save and continue'))
    expect(door(2)).toMatchObject({ name: 'Bathroom', wall: 'S', swing: 'hall', flip: true, w: 0.95 })
    expect(Object.keys(measured())).toEqual(['D3'])
    await undo()
    expect(door(2)).toMatchObject({ wall: 'S', swing: 'hall', w: start.options.below.doors[2].w })
    expect(measured()).toEqual({})
    await undo()
    expect(door(2)).toMatchObject({ name: 'Bathroom', wall: 'S', swing: 'room' })
    await undo()
    expect(door(2)).toMatchObject({ name: 'Bathroom', wall: 'N' })
    await undo()
    expect(plan().options).toEqual(start.options)
    expect(tool('Undo').disabled).toBe(true)
  })

  it('past the last one a card says what is left, and leads back to the list', async () => {
    await open()
    await openDoor('D7')
    await userEvent.click(button('Skip'))
    expect(region('End of the list')).toBeTruthy()
    expect(screen.getByText('26 left to measure')).toBeTruthy()
    expect(h.props!.highlights).toBeNull()
    await userEvent.click(button('To the list'))
    expect(region('Measure')).toBeTruthy()
  })
})

describe('Adjust', () => {
  const desk = examplePlan().items.find((i) => i.type === 'desk')!
  const east = () => distancesOf(deriveGeometry(plan().options.attic), plan(), item(desk.id)).e

  it('12 cm to the east gable, and one step back with Undo', async () => {
    await open()
    await adjust(desk.id, 'Desk')
    await type('East gable', '12')
    expect(east()).toBeCloseTo(0.12, 6)
    await type('Height', '80')
    await undo()
    expect(item(desk.id)).toMatchObject({ h: 0.75 })
    expect(east()).toBeCloseTo(0.12, 6)
    await undo()
    expect(item(desk.id)).toEqual(desk)
  })

  it('keeps a number that was typed when another thing is picked in the 3D view', async () => {
    await open()
    const desk = plan().items.find((i) => i.type === 'desk')!.id
    const form = await adjust(desk, 'Desk')
    const width = within(form).getByLabelText('Width')
    await userEvent.clear(width)
    await userEvent.type(width, '131')
    // the scene picks at the press itself, before the browser moves the focus
    const canvas = screen.getByTestId('scene')
    canvas.addEventListener('pointerdown', () => h.props!.onSelect('b1'), { once: true })
    fireEvent.pointerDown(canvas)
    expect(region('Bed')).toBeInTheDocument()
    expect(plan().items.find((i) => i.id === desk)).toMatchObject({ w: 1.31 })
  })

  it('does not come back by itself for the next thing, after Undo took its own away', async () => {
    await open()
    await userEvent.click(dock(/^Add/))
    await userEvent.click(button('Sofa'))
    await userEvent.click(within(bar('Sofa')!).getByRole('button', { name: 'Adjust' }))
    await undo()
    expect(region('Sofa')).toBeNull()
    select('b1')
    expect(region('Bed')).toBeNull()
    expect(bar('Bed')).toBeInTheDocument()
  })

  it('a slider is one step back however far it was dragged', async () => {
    await open()
    await adjust(desk.id, 'Desk')
    for (const v of ['105', '120', '135']) fireEvent.change(screen.getByLabelText('Rotation'), { target: { value: v } })
    expect(item(desk.id).rot).toBe(135)
    await undo()
    expect(item(desk.id)).toEqual(desk)
  })

  it('locked furniture stays where a hand would drag it, but can be placed by typing', async () => {
    localStorage.setItem('vp-view-v2', JSON.stringify({ v: 2, locked: true }))
    await open()
    expect(h.props!.view.locked).toBe(true)
    await adjust(desk.id, 'Desk')
    await type('East gable', '12')
    expect(east()).toBeCloseTo(0.12, 6)
  })

  it('duplicate and delete are under the form', async () => {
    await open()
    const drawer = await adjust(desk.id, 'Desk')
    const n = plan().items.length
    await userEvent.click(within(drawer).getByRole('button', { name: 'Duplicate' }))
    expect(plan().items).toHaveLength(n + 1)
    await userEvent.click(within(region('Desk')!).getByRole('button', { name: 'Delete' }))
    expect(plan().items).toHaveLength(n)
    expect(region('Desk')).toBeNull()
  })
})
