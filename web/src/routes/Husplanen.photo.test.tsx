// @vitest-environment jsdom
// Plan 143 — photo mode through the route, with the 3D scene mocked down to
// its SceneHandle: "Photo" in the show brings the status pill as the scene
// reports its phase and samples, Exit / Esc / the scene ending it go back to
// the show, and a failed save tells the user.
import { act, fireEvent, screen, waitFor, within } from '@testing-library/react'
import { render } from './husplanen/renderEn'
import userEvent from '@testing-library/user-event'
import { useImperativeHandle, type Ref } from 'react'
import { createMemoryRouter, RouterProvider } from 'react-router-dom'
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { ConfirmProvider } from '../components/useConfirm'
import { examplePlan, type PlanV2 } from '../lib/husplanen/plan'
import * as store from '../lib/husplanen-store'
import type { PhotoStartOptions, SceneHandle } from './husplanen/scene/Scene'
import Husplanen from './Husplanen'

const h = vi.hoisted(() => ({
  opts: null as null | PhotoStartOptions,
  starts: 0,
  stops: 0,
  save: null as null | (() => Promise<void>),
}))

vi.mock('./husplanen/scene/Scene', () => ({
  default: function MockScene(props: { ref?: Ref<SceneHandle> }) {
    useImperativeHandle(props.ref, () => ({
      getPose: () => null,
      itemBox: () => null,
      itemScreenBox: () => null,
      setAside: () => {},
      setFov: () => {},
      snapshot: () => false,
      getCamera: () => null,
      getCanvas: () => null,
      flyTo: () => {},
      floorAt: () => null,
      setOrbitEnabled: () => {},
      setFrameHook: () => {},
      startPhoto: (o) => { h.starts++; h.opts = o; o.onPhase('preparing'); o.onSamples(0, 400) },
      stopPhoto: () => { h.stops++; h.opts?.onPhase('off') },
      savePhoto: () => h.save!(),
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

const show = () => screen.queryByRole('region', { name: 'Tour of the plan' })
/** Pressed while the first picture is still behind black: the photo waits for it. */
async function photo() {
  const before = h.starts
  await userEvent.click(within(show()!).getByRole('button', { name: 'Photo' }))
  await waitFor(() => {
    expect(h.starts).toBe(before + 1)
    expect(document.querySelector('[role=group][aria-label="Photo mode"]')).toContainElement(document.activeElement as HTMLElement)
  }, { timeout: 3000 })
}
async function enter() {
  renderRoute()
  await screen.findByTestId('scene')
  await userEvent.click(within(screen.getByRole('navigation', { name: 'Menu' })).getByRole('button', { name: /^Show/ }))
  await photo()
}

beforeAll(() => {
  HTMLDialogElement.prototype.showModal = function () { this.open = true }
  HTMLDialogElement.prototype.close = function () { this.open = false }
})

beforeEach(() => {
  vi.clearAllMocks()
  Object.assign(h, { opts: null, starts: 0, stops: 0, save: () => Promise.resolve() })
  localStorage.clear()
  HTMLCanvasElement.prototype.getContext = (() => ({})) as never // WebGL "available"
  vi.mocked(store.loadPlans).mockResolvedValue({ rows: [row(examplePlan())], fromCache: false, invalid: [] })
  vi.mocked(store.savePlan).mockResolvedValue(undefined)
})

describe('Photo mode', () => {
  it('shows the phase and samples in place of everything else, and Exit goes back to the show, paused', async () => {
    await enter()
    expect(h.starts).toBe(1)
    const pill = screen.getByRole('group', { name: 'Photo mode' })
    expect(pill.textContent).toContain('Preparing…')
    expect((screen.getByRole('button', { name: 'Save image' }) as HTMLButtonElement).disabled).toBe(true)
    expect(screen.queryByRole('navigation', { name: 'Menu' })).toBeNull()
    expect(show()).toBeNull()
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Exit' }))

    act(() => { h.opts!.onPhase('rendering'); h.opts!.onSamples(120, 400) })
    expect(pill.textContent).toContain('Rendering…')
    expect(pill.textContent).toContain('120 / 400 samples')
    expect((screen.getByRole('button', { name: 'Save image' }) as HTMLButtonElement).disabled).toBe(false)
    act(() => { h.opts!.onSamples(400, 400); h.opts!.onPhase('done') })
    expect(pill.textContent).toContain('Done · 400 samples')

    await userEvent.click(screen.getByRole('button', { name: 'Exit' }))
    expect(h.stops).toBe(1)
    expect(screen.queryByRole('group', { name: 'Photo mode' })).toBeNull()
    expect(document.activeElement).toBe(within(show()!).getByRole('button', { name: 'Photo' }))
    expect(within(show()!).getByRole('button', { name: 'Play the tour' })).toBeTruthy()
  })

  it('Esc exits, and so does the scene ending it (a press on the view, a plan change)', async () => {
    await enter()
    // not the Esc of a dialog over it, such as two versions of the plan to choose from
    const dialog = document.body.appendChild(document.createElement('dialog'))
    dialog.open = true
    fireEvent.keyDown(dialog, { key: 'Escape' })
    expect(h.stops).toBe(0)
    dialog.remove()
    fireEvent.keyDown(document, { key: 'Escape' })
    expect(h.stops).toBe(1)
    expect(screen.queryByRole('group', { name: 'Photo mode' })).toBeNull()
    expect(show()).toBeTruthy() // the same Esc does not leave the show as well

    await photo()
    expect(screen.getByRole('group', { name: 'Photo mode' })).toBeTruthy()
    act(() => h.opts!.onPhase('off'))
    expect(screen.queryByRole('group', { name: 'Photo mode' })).toBeNull()
    expect(show()).toBeTruthy()
  })

  it('a tracer that cannot start leaves photo mode with a notice', async () => {
    await enter()
    act(() => h.opts!.onPhase('failed'))
    expect(screen.queryByRole('group', { name: 'Photo mode' })).toBeNull()
    expect(screen.getByText('Photo mode couldn’t start in this browser.')).toBeTruthy()
  })

  it('saves through the scene, and a failed save shows a toast and stays in photo mode', async () => {
    await enter()
    act(() => { h.opts!.onPhase('rendering'); h.opts!.onSamples(60, 400) })
    const save = vi.fn(() => Promise.resolve())
    h.save = save
    await userEvent.click(screen.getByRole('button', { name: 'Save image' }))
    expect(save).toHaveBeenCalledTimes(1)
    expect(screen.queryByText('Couldn’t save the image.')).toBeNull()

    h.save = () => Promise.reject(new Error('toBlob returned no image'))
    await userEvent.click(screen.getByRole('button', { name: 'Save image' }))
    expect(await screen.findByText('Couldn’t save the image.')).toBeTruthy()
    expect(screen.getByRole('group', { name: 'Photo mode' })).toBeTruthy()
  })

  it('is never taken with a measuring step open: the show it is in closes the step', async () => {
    renderRoute()
    await screen.findByTestId('scene')
    await userEvent.click(within(screen.getByRole('navigation', { name: 'Menu' })).getByRole('button', { name: /^Measure/ }))
    await userEvent.click(within(screen.getByRole('list')).getByRole('button', { name: /^A1, / }))
    expect(screen.getByRole('button', { name: 'Save and continue' })).toBeTruthy()
    expect(screen.queryByRole('button', { name: /^Photo/ })).toBeNull()
    await userEvent.click(within(screen.getByRole('navigation', { name: 'Menu' })).getByRole('button', { name: /^Show/ }))
    expect(screen.queryByRole('button', { name: 'Save and continue' })).toBeNull()
    expect(within(show()!).getByRole('button', { name: 'Photo' })).toBeTruthy()
  })
})
