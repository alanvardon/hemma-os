// @vitest-environment jsdom
// Plan 140, Stage 5 — walk mode and the measuring walkthrough, through the
// route with the 3D scene mocked down to its SceneHandle: walking, from the
// show, takes the camera (orbit off, a frame hook driving it from the pure
// walker) and Esc gives it back; the Measure steps fly the camera to each step, forwards and back.
import { act, fireEvent, screen, within } from '@testing-library/react'
import { render } from './husplanen/renderEn'
import userEvent from '@testing-library/user-event'
import { useImperativeHandle, type Ref } from 'react'
import { createMemoryRouter, RouterProvider } from 'react-router-dom'
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import * as THREE from 'three'
import { ConfirmProvider } from '../components/useConfirm'
import { deriveGeometry } from '../lib/husplanen/attic'
import { measureSteps } from '../lib/husplanen/measure'
import { examplePlan, type PlanV2 } from '../lib/husplanen/plan'
import * as store from '../lib/husplanen-store'
import type { SceneHandle } from './husplanen/scene/Scene'
import Husplanen from './Husplanen'

const h = vi.hoisted(() => ({
  camera: null as null | THREE.PerspectiveCamera,
  hook: null as null | ((dt: number, camera: THREE.PerspectiveCamera) => void),
  orbit: [] as boolean[],
  flights: [] as { p: number[]; t: number[]; instant?: boolean }[],
  props: null as null | { highlights?: unknown; shellToday?: boolean; plan: PlanV2 },
}))

vi.mock('./husplanen/scene/Scene', () => ({
  default: function MockScene(props: { ref?: Ref<SceneHandle>; plan: PlanV2; highlights?: unknown; shellToday?: boolean }) {
    h.props = props
    useImperativeHandle(props.ref, () => ({
      getCamera: () => h.camera,
      getCanvas: () => document.querySelector('[data-testid=scene]') as HTMLCanvasElement | null,
      flyTo: (c, o) => { h.flights.push({ ...c, instant: o?.instant }) },
      getPose: () => null,
      itemBox: () => null,
      itemScreenBox: () => null,
      setAside: () => {},
      setFov: () => {},
      snapshot: () => false,
      floorAt: () => null,
      setOrbitEnabled: (on) => { h.orbit.push(on) },
      setFrameHook: (fn) => { h.hook = fn },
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
  onConflictChange: vi.fn(() => () => {}),
  newPlanRow: vi.fn(),
  duplicatePlanRow: vi.fn(),
  normalizePlanName: vi.fn((s: string) => s.trim() || null),
}))

const row = (plan: PlanV2): store.AtticPlanRow => ({ id: 'row-1', name: 'Husplanen', schema_version: 2, plan, created_at: '2026-11-25T10:00:00.000Z' })

function renderRoute() {
  const router = createMemoryRouter([{ path: '/husplanen', element: <Husplanen /> }], { initialEntries: ['/husplanen'] })
  return render(<ConfirmProvider><RouterProvider router={router} /></ConfirmProvider>)
}

/** A button in the bar at the bottom; null while it is not on the page. */
const dock = (name: RegExp) => {
  const bar = screen.queryByRole('navigation', { name: 'Menu' })
  return bar && within(bar).getByRole('button', { name })
}

/** From the dock into the show, and from there into the walk. */
async function walk() {
  await userEvent.click(dock(/^Show/)!)
  await userEvent.click(within(screen.getByRole('region', { name: 'Tour of the plan' })).getByRole('button', { name: 'Walk around' }))
  await screen.findByRole('region', { name: 'Walk around' })
}

beforeAll(() => {
  HTMLDialogElement.prototype.showModal = function () { this.open = true }
  HTMLDialogElement.prototype.close = function () { this.open = false }
})

beforeEach(() => {
  vi.clearAllMocks()
  Object.assign(h, { camera: new THREE.PerspectiveCamera(48), hook: null, orbit: [], flights: [], props: null })
  localStorage.clear()
  HTMLCanvasElement.prototype.getContext = (() => ({})) as never // WebGL "available"
  vi.mocked(store.loadPlans).mockResolvedValue({ rows: [row(examplePlan())], fromCache: false, invalid: [] })
  vi.mocked(store.savePlan).mockResolvedValue(undefined)
})

describe('Walk mode', () => {
  it('takes the camera with orbit off, walks with the keys, and Esc gives the orbit camera back', async () => {
    renderRoute()
    await screen.findByTestId('scene')
    await walk()

    expect(h.orbit).toEqual([false])
    expect(h.hook).toBeTypeOf('function')
    expect(h.camera!.fov).toBe(70)
    // one frame: the camera stands at eye height in the hallway below (v41 starts downstairs)
    act(() => h.hook!(0.016, h.camera!))
    expect(h.camera!.position.y).toBeLessThan(0)
    expect(screen.getByText('Floor below · hallway')).toBeTruthy()
    expect(screen.getByText(/^Headroom \d+ cm/)).toBeTruthy()
    // the menus and the show give way to the walk's own controls
    expect(dock(/^Show/)).toBeNull()
    expect(screen.queryByRole('region', { name: 'Tour of the plan' })).toBeNull()
    expect(screen.queryByRole('button', { name: 'More' })).toBeNull()

    // W for a few frames walks forward (east, along the hallway)
    const x0 = h.camera!.position.x
    fireEvent.keyDown(document, { key: 'w' })
    act(() => { for (let i = 0; i < 10; i++) h.hook!(0.05, h.camera!) })
    fireEvent.keyUp(document, { key: 'w' })
    expect(h.camera!.position.x - x0).toBeCloseTo(0.65, 6)

    fireEvent.keyDown(document, { key: 'Escape' })
    expect(screen.queryByRole('region', { name: 'Walk around' })).toBeNull()
    expect(h.orbit).toEqual([false, true])
    expect(h.hook).toBeNull()
    expect(h.camera!.fov).toBe(48)
    // the orbit camera picks up where the walk left off, without a tween
    const exit = h.flights[h.flights.length - 1]
    expect(exit.instant).toBe(true)
    expect(exit.p[0]).toBeCloseTo(h.camera!.position.x, 6)
    // and the show comes back, with focus where the walk began
    expect(document.activeElement).toBe(within(screen.getByRole('region', { name: 'Tour of the plan' })).getByRole('button', { name: 'Walk around' }))
  })

  it('keys typed into a field do not walk, and the button leaves too', async () => {
    renderRoute()
    await screen.findByTestId('scene')
    await walk()
    act(() => h.hook!(0.016, h.camera!))
    const x0 = h.camera!.position.x
    const field = document.createElement('input')
    document.body.appendChild(field)
    fireEvent.keyDown(field, { key: 'w' })
    act(() => { for (let i = 0; i < 5; i++) h.hook!(0.05, h.camera!) })
    expect(h.camera!.position.x).toBeCloseTo(x0, 9)
    field.remove()
    await userEvent.click(screen.getByRole('button', { name: 'Back to the tour' }))
    expect(screen.queryByRole('region', { name: 'Walk around' })).toBeNull()
    expect(h.orbit).toEqual([false, true])
  })

  it('closes a measuring step on the way in: no highlight and no form while walking', async () => {
    renderRoute()
    await screen.findByTestId('scene')
    await userEvent.click(dock(/^Measure/)!)
    await userEvent.click(screen.getByRole('tab', { name: /^Floor below/ }))
    await userEvent.click(within(screen.getByRole('list')).getByRole('button', { name: /^B1, / }))
    expect(h.props!.highlights).toMatchObject({ code: 'B1' })
    await walk()
    expect(h.props!.highlights).toBeNull()
    expect(screen.queryByRole('button', { name: 'Save and continue' })).toBeNull()
  })
})

describe('Measure: the measuring walkthrough', () => {
  const steps = measureSteps(deriveGeometry(examplePlan().options.attic), examplePlan())

  it('flies to each step, back and forth, with the attic as it is today on A steps only, and ends with the end card', async () => {
    renderRoute()
    await screen.findByTestId('scene')
    await userEvent.click(dock(/^Measure/)!)
    await userEvent.click(screen.getByRole('button', { name: 'Measure next: attic length' }))

    const last = () => h.flights[h.flights.length - 1]
    expect(screen.getByText(`1 of ${steps.length}`)).toBeTruthy()
    expect(last()).toMatchObject(steps[0].cam)
    expect(h.props!.shellToday).toBe(true)
    expect(h.props!.highlights).toMatchObject({ code: 'A1' })

    await userEvent.click(screen.getByRole('button', { name: 'Skip' }))
    expect(screen.getByText(`2 of ${steps.length}`)).toBeTruthy()
    expect(last()).toMatchObject(steps[1].cam)
    // back to an earlier one: it is a mark on the drawing
    await userEvent.click(within(screen.getByRole('toolbar')).getByRole('button', { name: /^A1, / }))
    expect(screen.getByText(`1 of ${steps.length}`)).toBeTruthy()
    expect(last()).toMatchObject(steps[0].cam)

    // jump to the first floor-below step: furniture back, still highlighted
    const b1 = steps.findIndex((s) => s.code === 'B1')
    for (let i = 0; i < b1; i++) await userEvent.click(screen.getByRole('button', { name: 'Skip' }))
    expect(screen.getByText(`${b1 + 1} of ${steps.length}`)).toBeTruthy()
    expect(last()).toMatchObject(steps[b1].cam)
    expect(h.props!.shellToday).toBe(false)
    expect(h.props!.highlights).toMatchObject({ code: 'B1' })

    // past the last step: the end card, no highlights
    for (let i = b1; i < steps.length; i++) await userEvent.click(screen.getByRole('button', { name: 'Skip' }))
    expect(screen.getByRole('region', { name: 'End of the list' })).toBeTruthy()
    expect(screen.getByText(`${steps.length} left to measure`)).toBeTruthy()
    expect(h.props!.highlights).toBeNull()
    // the card's button goes back to the list; the one in the corner closes Measure
    await userEvent.click(screen.getByRole('button', { name: 'To the list' }))
    expect(screen.getByRole('button', { name: /^Measure next: / })).toBeTruthy()
  })

  it('saving an attic step stays in the walkthrough on the next step (no reload), and Esc closes it', async () => {
    renderRoute()
    await screen.findByTestId('scene')
    await userEvent.click(dock(/^Measure/)!)
    await userEvent.click(within(screen.getByRole('list')).getByRole('button', { name: /^A1, / }))
    const input = screen.getByLabelText('West gable to east gable')
    await userEvent.clear(input)
    await userEvent.type(input, '900')
    await userEvent.click(screen.getByRole('button', { name: 'Save and continue' }))
    expect(h.props!.plan.options.attic.len).toBe(9)
    expect(h.props!.plan.options.measured.A1).toMatch(/^\d{4}-\d{2}-\d{2}$/)
    expect(screen.getByText(`2 of ${steps.length}`)).toBeTruthy()
    // the flight follows the redrawn attic
    const A2 = measureSteps(deriveGeometry(h.props!.plan.options.attic), h.props!.plan)[1]
    expect(h.flights[h.flights.length - 1]).toMatchObject(A2.cam)

    fireEvent.keyDown(document, { key: 'Escape' })
    expect(screen.getByRole('button', { name: /^Measure next: / })).toBeTruthy()
  })
})
