// @vitest-environment jsdom
// Handling the furniture, through the route: the keyboard for the selected
// thing, dragging a new one in from the Add tray, the distances while something
// moves, taking back a delete, and a finish seen before it is chosen. What is
// only shown must never reach the plan or the store. The 3D scene is mocked
// down to its SceneHandle, the store to its calls; the pure core is real.
import { act, fireEvent, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { useImperativeHandle, type Ref } from 'react'
import { createMemoryRouter, RouterProvider } from 'react-router-dom'
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { ConfirmProvider } from '../components/useConfirm'
import { examplePlan, type Item, type PlanV2 } from '../lib/husplanen/plan'
import * as store from '../lib/husplanen-store'
import { render } from './husplanen/renderEn'
import type { SceneHandle, SceneProps } from './husplanen/scene/Scene'
import Husplanen from './Husplanen'

const h = vi.hoisted(() => ({
  props: null as null | SceneProps,
  floor: null as null | { x: number; z: number },
  pose: { p: [4, 5, 9], t: [4, 0, 0] },
}))
vi.mock('./husplanen/scene/Scene', () => ({
  default: function MockScene(props: SceneProps & { ref?: Ref<SceneHandle> }) {
    h.props = props
    useImperativeHandle(props.ref, () => ({
      getPose: () => h.pose as never,
      floorAt: () => h.floor,
      flyTo: () => {}, setAside: () => {}, itemScreenBox: () => null, itemBox: () => null, setFov: () => {}, snapshot: () => true,
      getCamera: () => null, getCanvas: () => null, setOrbitEnabled: () => {}, setFrameHook: () => {},
      startPhoto: () => {}, stopPhoto: () => {}, savePhoto: () => Promise.resolve(),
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
  onConflictChange: vi.fn(() => () => {}),
  newPlanRow: vi.fn(),
  copyName: vi.fn((name: string) => name),
  duplicatePlanRow: vi.fn(),
  normalizePlanName: vi.fn((s: string) => s.trim() || null),
}))
const savePlan = vi.mocked(store.savePlan)

async function open(plan: PlanV2 = examplePlan()) {
  vi.mocked(store.loadPlans).mockResolvedValue({
    rows: [{ id: 'row-1', name: 'Husplanen', schema_version: 2, plan, created_at: '2026-11-25T10:00:00.000Z' }], fromCache: false, invalid: [],
  })
  const router = createMemoryRouter([{ path: '/husplanen', element: <Husplanen /> }], { initialEntries: ['/husplanen'] })
  render(<ConfirmProvider><RouterProvider router={router} /></ConfirmProvider>)
  await screen.findByTestId('scene', undefined, { timeout: 5000 })
}
/** What the 3D view shows; the same as the plan unless something is only being tried. */
const plan = () => h.props!.plan
const item = (id: string) => plan().items.find((i) => i.id === id) as Item & { x: number; z: number; rot: number }
const dock = (name: RegExp) => within(screen.getByRole('navigation', { name: 'Menu' })).getByRole('button', { name })
const tool = (name: string) => within(screen.getByRole('group', { name: 'Tools' })).getByRole('button', { name }) as HTMLButtonElement
const bar = (name: string) => screen.queryByRole('toolbar', { name: `${name}, selected` })
const select = (id: string | null) => act(() => h.props!.onSelect(id))
const press = (key: string, init: KeyboardEventInit = {}, on: Element = document.body) => fireEvent.keyDown(on, { key, ...init })
const cm = () => h.props!.highlights?.dims.map((d) => d.cm)
const thing = (name: string) => within(screen.getByRole('region', { name: 'Add' })).getByRole('button', { name })
/** Past the quiet time after which an edit is one undo step, and past the wait before saving. */
const settle = (ms = 400) => act(() => new Promise((r) => setTimeout(r, ms)))

beforeAll(() => {
  HTMLDialogElement.prototype.showModal = function () { this.open = true }
  HTMLDialogElement.prototype.close = function () { this.open = false }
})
beforeEach(() => {
  vi.clearAllMocks()
  Object.assign(h, { props: null, floor: null, pose: { p: [4, 5, 9], t: [4, 0, 0] } })
  localStorage.clear()
  HTMLCanvasElement.prototype.getContext = (() => ({})) as never
  savePlan.mockResolvedValue(undefined)
})
afterEach(() => document.documentElement.classList.remove('vp-is-placing'))

describe('The keyboard for the selected thing', () => {
  it('arrows move it as seen on screen, Shift further, and a run of them is one undo step', async () => {
    await open()
    select('k1')
    const { x, z } = item('k1')
    press('ArrowLeft')
    press('ArrowLeft')
    press('ArrowUp', { shiftKey: true })
    expect(item('k1').x).toBeCloseTo(x - 0.1, 9)
    expect(item('k1').z).toBeCloseTo(z - 0.25, 9)
    await settle()
    await userEvent.click(tool('Undo'))
    expect(item('k1')).toMatchObject({ x, z })
    expect(tool('Undo')).toBeDisabled()
    // from the other side of the house, left is east
    h.pose = { p: [4, 5, -9], t: [4, 0, 0] }
    press('ArrowLeft')
    expect(item('k1').x).toBeCloseTo(x + 0.05, 9)
  })

  it('R turns it a quarter, Shift-R back, Cmd-D makes a copy, Delete takes it away', async () => {
    await open()
    const n = plan().items.length
    select('k1')
    press('r')
    expect(item('k1').rot).toBe(180)
    press('R', { shiftKey: true })
    expect(item('k1').rot).toBe(90)
    expect(press('d', { metaKey: true })).toBe(false) // the browser's own bookmark dialog is kept out
    expect(plan().items).toHaveLength(n + 1)
    expect(h.props!.selectedId).not.toBe('k1')
    press('Delete')
    expect(plan().items).toHaveLength(n)
    expect(item('k1')).toBeTruthy()
    select('k1')
    press('Backspace')
    expect(item('k1')).toBeUndefined()
  })

  it('Esc lets go of it, after closing what is open', async () => {
    await open()
    select('b1')
    await userEvent.click(within(bar('Bed')!).getByRole('button', { name: 'Adjust' }))
    await userEvent.keyboard('{Escape}')
    expect(bar('Bed')).toBeInTheDocument()
    await userEvent.keyboard('{Escape}')
    expect(h.props!.selectedId).toBeNull()
    await waitFor(() => expect(document.activeElement).toBe(screen.getByRole('button', { name: 'More' })))
  })

  it('leaves the keys to a field, an open menu and the browser', async () => {
    await open()
    const before = JSON.stringify(plan())
    select('b1')
    press('Delete', {}, within(bar('Bed')!).getByRole('combobox'))
    press('r', { metaKey: true })
    press('ArrowLeft', { altKey: true })
    await userEvent.click(within(bar('Bed')!).getByRole('button', { name: 'Adjust' }))
    const field = within(screen.getByRole('region', { name: 'Bed' })).getAllByRole('textbox')[0]
    press('Backspace', {}, field)
    press('ArrowUp', {}, field)
    expect(JSON.stringify(plan())).toBe(before)
  })

  it('changes nothing while the furniture is locked, or in the show', async () => {
    localStorage.clear()
    await open()
    await userEvent.click(dock(/^View/))
    await userEvent.click(screen.getByRole('switch', { name: 'Lock furniture' }))
    await userEvent.keyboard('{Escape}')
    const before = JSON.stringify(plan())
    select('b1')
    for (const k of ['ArrowLeft', 'r', 'Delete']) press(k)
    expect(JSON.stringify(plan())).toBe(before)
    expect(h.props!.pickable).toBe(true)
    await userEvent.click(dock(/^Show/))
    expect(h.props!.pickable).toBe(false)
    press('Delete')
    expect(plan().items).toHaveLength(JSON.parse(before).items.length)
  })
})

describe('Distances to the walls', () => {
  it('show while a thing is dragged and are gone when it is let go', async () => {
    await open()
    select('k1')
    expect(h.props!.highlights ?? null).toBeNull()
    act(() => h.props!.onMoveItem('k1', { x: 7, z: 0 }))
    // the desk is turned: 60 cm along the attic. To the gable 8.5 − 7.3, to the partition wall 6.7 − 4.85
    expect(cm()).toEqual(expect.arrayContaining([120, 185]))
    act(() => h.props!.onDragEnd())
    expect(h.props!.highlights ?? null).toBeNull()
  })

  it('show for a moment after an arrow key', async () => {
    await open()
    select('k1')
    press('ArrowLeft')
    expect(cm()).toContain(10) // was 5 cm from the gable
    await settle(1600)
    expect(h.props!.highlights ?? null).toBeNull()
  })
})

describe('Dragging a new thing into the room', () => {
  const from = { pointerId: 1, button: 0, pointerType: 'mouse', clientX: 300, clientY: 700 }
  const grab = async (name: string, init = {}) => {
    await userEvent.click(dock(/^Add/))
    fireEvent.pointerDown(thing(name), { ...from, ...init })
  }
  const moveTo = (x: number, z: number) => {
    h.floor = { x, z }
    fireEvent.pointerMove(window, { ...from, clientX: 500, clientY: 300 })
  }

  it('is only shown until it is let go; then it is in the plan, selected, as one undo step', async () => {
    await open()
    const n = plan().items.length
    await grab('Nightstand')
    moveTo(6.52, 0.31)
    expect(screen.queryByRole('region', { name: 'Add' })).toBeNull()
    expect(plan().items).toHaveLength(n + 1)
    expect(plan().items.at(-1)).toMatchObject({ type: 'nightstand', x: expect.closeTo(6.5, 6), z: expect.closeTo(0.3, 6) })
    expect(cm()).toHaveLength(4)
    expect(tool('Undo')).toBeDisabled() // nothing has happened to the plan
    moveTo(7, 0.3)
    fireEvent.pointerUp(window, from)
    expect(plan().items).toHaveLength(n + 1)
    expect(item(h.props!.selectedId!)).toMatchObject({ type: 'nightstand', x: expect.closeTo(7, 6) })
    expect(bar('Nightstand')).toBeInTheDocument()
    await userEvent.click(tool('Undo'))
    expect(plan().items).toHaveLength(n)
    expect(tool('Undo')).toBeDisabled()
  })

  it.each([
    ['Esc', () => press('Escape')],
    ['letting go outside the house', () => { moveTo(40, 40); fireEvent.pointerUp(window, from) }],
    ['the browser taking the pointer', () => fireEvent.pointerCancel(window, from)],
  ])('%s leaves no trace, and nothing is saved', async (_name, end) => {
    await open()
    const before = JSON.stringify(plan())
    await grab('Sofa')
    moveTo(6.5, 0)
    expect(JSON.stringify(plan())).not.toBe(before)
    act(end)
    expect(JSON.stringify(plan())).toBe(before)
    expect(h.props!.selectedId).toBeNull()
    // the listeners are gone with it
    moveTo(3, 0)
    fireEvent.pointerUp(window, from)
    await settle(1800)
    expect(JSON.stringify(plan())).toBe(before)
    expect(savePlan).not.toHaveBeenCalled()
  })

  it('a shaky press, a finger and what has a place of its own are left to the click', async () => {
    await open()
    const n = plan().items.length
    await grab('Desk')
    h.floor = { x: 6, z: 0 }
    fireEvent.pointerMove(window, { ...from, clientX: 303, clientY: 702 })
    expect(plan().items).toHaveLength(n)
    fireEvent.pointerUp(window, from)
    fireEvent.pointerDown(thing('Desk'), { ...from, pointerType: 'touch' })
    moveTo(6, 0)
    expect(plan().items).toHaveLength(n)
    fireEvent.pointerDown(thing('Roof window'), from)
    moveTo(6, 0)
    expect(plan().items).toHaveLength(n)
  })
})

describe('A click in the Add tray', () => {
  it('puts the thing where it stands free', async () => {
    await open()
    const problems = screen.getByRole('button', { name: /^\d+ problems?$/ }).textContent
    await userEvent.click(dock(/^Add/))
    await userEvent.click(thing('Sofa'))
    expect(within(bar('Sofa')!).getByText('Fits')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /^\d+ problems?$/ }).textContent).toBe(problems)
    const { x } = item(h.props!.selectedId!)
    expect(Math.abs(x - 4.8)).toBeGreaterThan(1.04) // clear of the partition wall
  })

  it('says so when there is no room for it', async () => {
    const full = Array.from({ length: 9 }, (_, i): Item => ({ id: `d${i}`, type: 'desk', x: i + 0.25, z: 0, rot: 0, w: 1, d: 2.8, h: 0.7 }))
    await open({ ...examplePlan(), items: full })
    await userEvent.click(dock(/^Add/))
    await userEvent.click(thing('Wardrobe'))
    expect(plan().items).toHaveLength(10)
    expect(screen.getByText('No free space is big enough. Move it to where you want it.')).toBeInTheDocument()
  })
})

describe('Undo in the message after a delete', () => {
  it('brings the thing back and selects it; gone once something else has changed', async () => {
    await open()
    const before = item('k1')
    select('k1')
    press('Delete')
    const undo = () => screen.getAllByRole('status').flatMap((s) => within(s).queryAllByRole('button', { name: 'Undo' }))[0]
    await userEvent.click(undo())
    expect(item('k1')).toEqual(before)
    expect(h.props!.selectedId).toBe('k1')
    expect(screen.getByText('It’s back.')).toBeInTheDocument()

    press('Delete')
    expect(undo()).toBeTruthy()
    select('b1')
    press('ArrowUp')
    expect(undo()).toBeUndefined() // it would take back the wrong thing
  })
})

describe('A finish before it is chosen', () => {
  const swatch = (name: string) => within(screen.getByRole('region', { name: 'Finishes' })).getByRole('button', { name })
  const over = (el: Element, pointerType = 'mouse') => fireEvent.pointerEnter(el, { pointerType })

  it('is seen in the room under the mouse, and never saved', async () => {
    await open()
    await userEvent.click(dock(/^Finishes/))
    over(swatch('Smoked oak'))
    expect(plan().materials.floor).toBe('smoked')
    expect(swatch('White-oiled oak')).toHaveAttribute('aria-pressed', 'true')
    fireEvent.pointerLeave(swatch('Oak').parentElement!)
    expect(plan().materials.floor).toBe('whiteoak')
    over(swatch('Smoked oak'))
    await userEvent.keyboard('{Escape}')
    expect(plan().materials.floor).toBe('whiteoak')
    await settle(1800)
    expect(savePlan).not.toHaveBeenCalled()
    expect(tool('Undo')).toBeDisabled()
  })

  it('works from the keyboard, ends with the tab, and a click chooses it', async () => {
    await open()
    await userEvent.click(dock(/^Finishes/))
    act(() => swatch('Pine boards').focus())
    expect(plan().materials.floor).toBe('pine')
    fireEvent.click(screen.getByRole('tab', { name: 'Walls' }))
    expect(plan().materials.floor).toBe('whiteoak')
    fireEvent.click(screen.getByRole('tab', { name: 'Floor' }))
    await userEvent.click(swatch('Oak'))
    expect(plan().materials.floor).toBe('oak')
    await userEvent.click(tool('Undo'))
    expect(plan().materials.floor).toBe('whiteoak')
  })
})
