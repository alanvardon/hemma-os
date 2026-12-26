// @vitest-environment jsdom
// Plan 140, Stage 4 — the Husplanen route. Per AGENTS.md ("Writes, failures,
// and cache/cloud disagreement") the save paths are asserted on the store calls
// AND on what the user sees: a failed save shows a toast and keeps the edit for
// replay; an unreadable cloud row shows the read-error state and is never
// saved over; a cleared sync conflict reloads the plan. The 3D scene (three.js)
// and the store are mocked; the pure core is real.
import { act, fireEvent, screen, waitFor, within } from '@testing-library/react'
import { render } from './husplanen/renderEn'
import userEvent from '@testing-library/user-event'
import { createMemoryRouter, RouterProvider } from 'react-router-dom'
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { ConfirmProvider } from '../components/useConfirm'
import { PersistenceError } from '../lib/persistence-error'
import ownerLike from '../lib/husplanen/__fixtures__/owner-like.json'
import { importV1 } from '../lib/husplanen/legacy'
import { examplePlan, type PlanV2 } from '../lib/husplanen/plan'
import * as store from '../lib/husplanen-store'
import Husplanen from './Husplanen'

const h = vi.hoisted(() => ({
  props: null as null | {
    plan: PlanV2
    view: { locked: boolean }
    onMoveItem: (id: string, patch: { x: number; z?: number }) => void
    onDragEnd: () => void
    ghost?: { itemId: string | null; plan: PlanV2 } | null
  },
  listener: null as null | ((c: unknown) => void),
  copies: 0,
}))

vi.mock('./husplanen/scene/Scene', () => ({
  default: (props: NonNullable<typeof h.props>) => {
    h.props = props
    return <div data-testid="scene" />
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
  newPlanRow: vi.fn((plan: PlanV2) => ({ id: 'row-1', name: 'Husplanen', schema_version: 2, plan, created_at: '2026-11-25T10:00:00.000Z' })),
  copyName: vi.fn((name: string, suffix = ' (copy)') => name + suffix),
  duplicatePlanRow: vi.fn((src: { name: string; plan: PlanV2 }, name = `${src.name} (copy)`) => ({
    id: `copy-${++h.copies}`, name, schema_version: 2, plan: structuredClone(src.plan), created_at: '2026-11-26T10:00:00.000Z',
  })),
  normalizePlanName: vi.fn((s: string) => {
    const t = s.trim()
    return t && t.length <= 80 ? t : null
  }),
}))

const loadPlans = vi.mocked(store.loadPlans)
const deletePlan = vi.mocked(store.deletePlan)
const savePlan = vi.mocked(store.savePlan)

const row = (plan: PlanV2): store.AtticPlanRow => ({ id: 'row-1', name: 'Husplanen', schema_version: 2, plan, created_at: '2026-11-25T10:00:00.000Z' })
const bed = () => h.props!.plan.items.find((i) => i.id === 'b1') as { x: number; z: number }

function renderRoute() {
  const router = createMemoryRouter(
    [{ path: '/husplanen', element: <Husplanen /> }, { path: '/', element: <div>Home</div> }],
    { initialEntries: ['/husplanen'] },
  )
  return render(<ConfirmProvider><RouterProvider router={router} /></ConfirmProvider>)
}

/** Move the example bed and end the drag, as the scene does. */
function dragBed(x: number, z: number) {
  act(() => h.props!.onMoveItem('b1', { x, z }))
  act(() => h.props!.onDragEnd())
}
const hide = () => act(() => { window.dispatchEvent(new Event('pagehide')) })

beforeAll(() => {
  HTMLDialogElement.prototype.showModal = function () { this.open = true }
  HTMLDialogElement.prototype.close = function () { this.open = false }
})

beforeEach(() => {
  vi.clearAllMocks()
  h.props = null
  h.listener = null
  h.copies = 0
  localStorage.clear()
  HTMLCanvasElement.prototype.getContext = (() => ({})) as never // WebGL "available"
  loadPlans.mockResolvedValue({ rows: [row(examplePlan())], fromCache: false, invalid: [] })
  savePlan.mockResolvedValue(undefined)
  deletePlan.mockResolvedValue(undefined)
})

describe('Husplanen route', () => {
  it('shows a failed save as a toast, keeps the edit and replays it on retry', async () => {
    savePlan.mockRejectedValueOnce(new PersistenceError('offline'))
    renderRoute()
    await screen.findByTestId('scene')

    dragBed(2.05, 0.5)
    hide()

    expect(await screen.findByText('No connection. The change wasn’t saved to the cloud.')).toBeTruthy()
    expect(savePlan).toHaveBeenCalledTimes(1)
    // the edit is still in the document the user sees
    expect(bed()).toMatchObject({ x: 2.05, z: 0.5 })
    expect(screen.getByText('The latest change is not saved.')).toBeTruthy()

    await userEvent.click(screen.getByRole('button', { name: 'Try again' }))
    await waitFor(() => expect(savePlan).toHaveBeenCalledTimes(2))
    const sent = savePlan.mock.calls[1][0]
    expect(sent.id).toBe('row-1')
    expect((sent.plan.items.find((i) => i.id === 'b1') as { x: number }).x).toBe(2.05)
    await waitFor(() => expect(screen.queryByText('The latest change is not saved.')).toBeNull())
  })

  it('saves a committed edit after the debounce, and undo/redo walk the history', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    try {
      renderRoute()
      await screen.findByTestId('scene')
      const x0 = bed().x
      dragBed(2.05, 0.5)
      expect(savePlan).not.toHaveBeenCalled()
      await act(async () => { await vi.advanceTimersByTimeAsync(1600) })
      expect(savePlan).toHaveBeenCalledTimes(1)

      await userEvent.click(screen.getByRole('button', { name: /Undo/ }))
      expect(bed().x).toBe(x0)
      await userEvent.click(screen.getByRole('button', { name: /Redo/ }))
      expect(bed().x).toBe(2.05)
    } finally {
      vi.useRealTimers()
    }
  })

  it('undoes with Ctrl-Z, but not while typing in a field', async () => {
    renderRoute()
    await screen.findByTestId('scene')
    const x0 = bed().x
    dragBed(2.05, 0.5)
    await userEvent.click(screen.getByRole('radio', { name: 'Save' }))
    const box = screen.getByLabelText('Paste a copied plan here')
    fireEvent.keyDown(box, { key: 'z', ctrlKey: true })
    expect(bed().x).toBe(2.05)
    fireEvent.keyDown(document.body, { key: 'z', ctrlKey: true })
    await waitFor(() => expect(bed().x).toBe(x0))
    fireEvent.keyDown(document.body, { key: 'z', ctrlKey: true, shiftKey: true })
    await waitFor(() => expect(bed().x).toBe(2.05))
  })

  it('shows the read-error state for an invalid cloud row and never saves', async () => {
    loadPlans.mockResolvedValue({ rows: [], fromCache: false, invalid: [{ id: 'row-1', raw: { v: 2, junk: true } }] })
    renderRoute()
    expect(await screen.findByText('The plan could not be read')).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Download raw data (JSON)' })).toBeTruthy()
    expect(screen.queryByTestId('scene')).toBeNull()
    expect(screen.queryByRole('button', { name: 'Start with the example' })).toBeNull()
    hide()
    document.dispatchEvent(new Event('visibilitychange'))
    expect(savePlan).not.toHaveBeenCalled()
  })

  it('never flashes the empty state while a saved plan is still being prepared', async () => {
    let flashed = false
    const obs = new MutationObserver(() => { if (document.body.textContent?.includes('No plan yet')) flashed = true })
    obs.observe(document.body, { childList: true, subtree: true, characterData: true })
    renderRoute()
    await screen.findByTestId('scene')
    obs.disconnect()
    expect(flashed).toBe(false)
  })

  it('does not offer a first plan when the cloud could not be read', async () => {
    loadPlans.mockResolvedValue({ rows: [], fromCache: true, invalid: [] })
    renderRoute()
    expect(await screen.findByText('The plan could not be fetched')).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'Start with the example' })).toBeNull()
    expect(screen.queryByText('No plan yet')).toBeNull()
    expect(screen.getByRole('button', { name: 'Try again' })).toBeTruthy()
    hide()
    expect(savePlan).not.toHaveBeenCalled()
  })

  it('reloads the plan, with a fresh undo history, when a sync conflict clears', async () => {
    const theirs: PlanV2 = { ...examplePlan(), items: examplePlan().items.slice(0, 2) }
    renderRoute()
    await screen.findByTestId('scene')
    expect(h.props!.plan.items).toHaveLength(11)
    expect(h.listener).toBeTruthy()

    loadPlans.mockResolvedValue({ rows: [row(theirs)], fromCache: false, invalid: [] })
    act(() => h.listener!({ id: 'op-1', resource: 'attic_plans' }))
    expect(loadPlans).toHaveBeenCalledTimes(1) // nothing reloaded while the conflict is open
    act(() => h.listener!(null))

    await waitFor(() => expect(h.props!.plan.items).toHaveLength(2))
    expect(loadPlans).toHaveBeenCalledTimes(2)
    expect((screen.getByRole('button', { name: /Undo/ }) as HTMLButtonElement).disabled).toBe(true)
  })

  it('keeps edits made after a conflict appeared (and saves them) when it clears', async () => {
    renderRoute()
    await screen.findByTestId('scene')
    act(() => h.listener!({ id: 'op-1', resource: 'attic_plans' }))
    dragBed(2.05, 0.5)
    act(() => h.listener!(null))
    expect(loadPlans).toHaveBeenCalledTimes(1)
    expect(bed().x).toBe(2.05)
    hide()
    await waitFor(() => expect(savePlan).toHaveBeenCalledTimes(1))
  })

  it('never re-saves the edit that conflicted: after "Ladda molnversionen" the cloud plan is shown and nothing is written', async () => {
    const theirs: PlanV2 = { ...examplePlan(), items: examplePlan().items.slice(0, 2) }
    renderRoute()
    await screen.findByTestId('scene')
    dragBed(2.05, 0.5)
    act(() => h.listener!({ id: 'op-1', resource: 'attic_plans' }))
    loadPlans.mockResolvedValue({ rows: [row(theirs)], fromCache: false, invalid: [] })
    act(() => h.listener!(null))
    await waitFor(() => expect(h.props!.plan.items).toHaveLength(2))
    hide()
    expect(savePlan).not.toHaveBeenCalled()
  })

  describe('empty household', () => {
    beforeEach(() => { loadPlans.mockResolvedValue({ rows: [], fromCache: false, invalid: [] }) })

    it('offers import first, example second, and creates the plan from the example', async () => {
      renderRoute()
      expect(await screen.findByRole('button', { name: 'Import plan' })).toBeTruthy()
      await userEvent.click(screen.getByRole('button', { name: 'Start with the example' }))
      await screen.findByTestId('scene')
      await waitFor(() => expect(savePlan).toHaveBeenCalledTimes(1))
      const sent = savePlan.mock.calls[0][0]
      expect(sent.plan.v).toBe(2)
      expect(sent.plan.items).toHaveLength(11)
    })

    it('imports a v41 export and saves it', async () => {
      renderRoute()
      await userEvent.click(await screen.findByRole('button', { name: 'Import plan' }))
      fireEvent.change(screen.getByLabelText('Paste a copied plan here'), { target: { value: JSON.stringify(ownerLike.input) } })
      await userEvent.click(screen.getByRole('button', { name: 'Load plan' }))
      await screen.findByTestId('scene')
      expect(h.props!.plan.items).toHaveLength(ownerLike.input.items.length)
      await waitFor(() => expect(savePlan).toHaveBeenCalledTimes(1))
      expect(savePlan.mock.calls[0][0].plan.v).toBe(2)
    })

    it('rejects a pre-v11 export with the instruction, and saves nothing', async () => {
      const old = structuredClone(ownerLike.input) as { options: { below: { v: number } } }
      old.options.below.v = 10
      renderRoute()
      await userEvent.click(await screen.findByRole('button', { name: 'Import plan' }))
      fireEvent.change(screen.getByLabelText('Paste a copied plan here'), { target: { value: JSON.stringify(old) } })
      await userEvent.click(screen.getByRole('button', { name: 'Load plan' }))
      expect(await screen.findByText('This plan is from an early version of the old House plan. Open it there first and copy it again.')).toBeTruthy()
      expect(screen.queryByTestId('scene')).toBeNull()
      expect(savePlan).not.toHaveBeenCalled()
    })

    it('rejects text that is not a plan', async () => {
      renderRoute()
      await userEvent.click(await screen.findByRole('button', { name: 'Import plan' }))
      fireEvent.change(screen.getByLabelText('Paste a copied plan here'), { target: { value: 'hej' } })
      await userEvent.click(screen.getByRole('button', { name: 'Load plan' }))
      expect(await screen.findByText(/This text is not a Husplanen plan/)).toBeTruthy()
    })
  })

  it('replaces an existing plan on import only after confirming, and it can be undone', async () => {
    renderRoute()
    await screen.findByTestId('scene')
    await userEvent.click(screen.getByRole('radio', { name: 'Save' }))
    fireEvent.change(screen.getByLabelText('Paste a copied plan here'), { target: { value: JSON.stringify(ownerLike.input) } })
    await userEvent.click(screen.getByRole('button', { name: 'Load plan' }))
    await userEvent.click(await screen.findByRole('button', { name: 'Replace the plan' }))
    await waitFor(() => expect(h.props!.plan.items).toHaveLength(ownerLike.input.items.length))
    await waitFor(() => expect(savePlan).toHaveBeenCalledTimes(1))
    await userEvent.click(screen.getByRole('button', { name: /Undo/ }))
    await waitFor(() => expect(h.props!.plan.items).toHaveLength(11))
  })

  it('keeps the panels working, with a notice, when WebGL is unavailable', async () => {
    HTMLCanvasElement.prototype.getContext = (() => null) as never
    renderRoute()
    expect(await screen.findByText('The 3D view cannot be shown in this browser')).toBeTruthy()
    expect(screen.queryByTestId('scene')).toBeNull()
    expect(screen.getByText('In the plan')).toBeTruthy()
    await userEvent.click(screen.getByRole('button', { name: '+ Bed' }))
    expect(screen.getByRole('region', { name: 'Edit bed' })).toBeTruthy()
    hide()
    await waitFor(() => expect(savePlan).toHaveBeenCalledTimes(1))
  })

  it('lists items with their warning counts and English warning text', async () => {
    const r = ownerLike.input
    loadPlans.mockResolvedValue({ rows: [row(importOwnerLike(r))], fromCache: false, invalid: [] })
    renderRoute()
    await screen.findByTestId('scene')
    expect(document.querySelectorAll('.vp-badge').length).toBeGreaterThan(0)
    await userEvent.click(screen.getAllByRole('button', { name: /^Bed/ })[0])
    expect(screen.getByText('Sticks out behind a knee wall or through a gable.')).toBeTruthy()
  })

  it('persists view preferences per device in vp-view-v2', async () => {
    renderRoute()
    await screen.findByTestId('scene')
    await userEvent.click(screen.getByRole('radio', { name: 'Room' }))
    await userEvent.click(screen.getByLabelText('Show rafters'))
    expect(JSON.parse(localStorage.getItem('vp-view-v2')!)).toMatchObject({ rafters: false })
    // the plan itself is untouched by a view change
    expect(savePlan).not.toHaveBeenCalled()
  })

  it('survives blocked localStorage', async () => {
    const get = vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => { throw new Error('blocked') })
    const set = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new Error('blocked') })
    try {
      renderRoute()
      await screen.findByTestId('scene')
      await userEvent.click(screen.getByRole('radio', { name: 'Room' }))
      await userEvent.click(screen.getByLabelText('Show rafters'))
      expect(screen.getByText('Attic measurements')).toBeTruthy()
    } finally {
      get.mockRestore()
      set.mockRestore()
    }
  })

  it('changing an attic measurement updates the plan without a reload', async () => {
    renderRoute()
    await screen.findByTestId('scene')
    await userEvent.click(screen.getByRole('radio', { name: 'Room' }))
    const len = screen.getByLabelText('A1 · Attic length, gable to gable')
    await userEvent.clear(len)
    await userEvent.type(len, '900')
    await userEvent.tab()
    expect(h.props!.plan.options.attic.len).toBe(9)
  })

  it('opens a measure step, validates the input and records it as measured', async () => {
    renderRoute()
    await screen.findByTestId('scene')
    await userEvent.click(screen.getByRole('radio', { name: 'Measure' }))
    await userEvent.click(screen.getByRole('button', { name: /^A4, Ridge height/ }))
    const input = screen.getByLabelText('Floor to ceiling at the top')
    await userEvent.clear(input)
    await userEvent.type(input, '9999')
    await userEvent.click(screen.getByRole('button', { name: 'Save and continue' }))
    expect(screen.getByRole('alert').textContent).toContain('Enter a number')
    expect(h.props!.plan.options.measured.A4).toBeUndefined()
    await userEvent.clear(input)
    await userEvent.type(input, '260')
    await userEvent.click(screen.getByRole('button', { name: 'Save and continue' }))
    expect(h.props!.plan.options.measured.A4).toMatch(/^\d{4}-\d{2}-\d{2}$/)
  })
})

describe('Plan variants (plan 149)', () => {
  const planA = examplePlan()
  const planB: PlanV2 = { ...examplePlan(), items: examplePlan().items.slice(0, 3) }
  const rowA: store.AtticPlanRow = { ...row(planA), id: 'row-a', name: 'Plan A' }
  const rowB: store.AtticPlanRow = { id: 'row-b', name: 'Plan B', schema_version: 2, plan: planB, created_at: '2026-11-25T11:00:00.000Z' }
  const picker = () => screen.getByLabelText('Plan') as HTMLSelectElement
  const optionNames = () => Array.from(picker().options).map((o) => o.textContent)

  beforeEach(() => {
    loadPlans.mockResolvedValue({ rows: [rowA, rowB], fromCache: false, invalid: [] })
  })

  it('opens the variant this device chose, and the oldest (remembered) when that one is gone', async () => {
    localStorage.setItem('vp-active-plan-v1', 'row-b')
    const first = renderRoute()
    await screen.findByTestId('scene')
    expect(picker().value).toBe('row-b')
    expect(h.props!.plan.items).toHaveLength(3)
    first.unmount()

    localStorage.setItem('vp-active-plan-v1', 'row-gone')
    renderRoute()
    await screen.findByTestId('scene')
    expect(picker().value).toBe('row-a')
    expect(localStorage.getItem('vp-active-plan-v1')).toBe('row-a')
  })

  it('switching saves the previous variant\'s pending edit first, then opens the other with a fresh history', async () => {
    renderRoute()
    await screen.findByTestId('scene')
    dragBed(2.05, 0.5)
    expect(savePlan).not.toHaveBeenCalled() // still inside the debounce
    await userEvent.selectOptions(picker(), 'row-b')
    await waitFor(() => expect(h.props!.plan.items).toHaveLength(3))
    expect(savePlan).toHaveBeenCalledTimes(1)
    const sent = savePlan.mock.calls[0][0]
    expect(sent.id).toBe('row-a')
    expect((sent.plan.items.find((i) => i.id === 'b1') as { x: number }).x).toBe(2.05)
    expect(localStorage.getItem('vp-active-plan-v1')).toBe('row-b')
    expect((screen.getByRole('button', { name: /Undo/ }) as HTMLButtonElement).disabled).toBe(true)
    // conflicts are watched for the open variant only
    expect(vi.mocked(store.onConflictChange)).toHaveBeenLastCalledWith(expect.any(Function), 'row-b')
    // back again: the saved edit is what Plan A shows
    await userEvent.selectOptions(picker(), 'row-a')
    await waitFor(() => expect(bed().x).toBe(2.05))
  })

  it('stays on a variant whose pending edit could not be saved', async () => {
    savePlan.mockRejectedValueOnce(new PersistenceError('offline'))
    renderRoute()
    await screen.findByTestId('scene')
    dragBed(2.05, 0.5)
    await userEvent.selectOptions(picker(), 'row-b')
    expect(await screen.findByText(/not saved yet/)).toBeTruthy()
    expect(picker().value).toBe('row-a')
    expect(bed().x).toBe(2.05)
  })

  it('"New copy" saves a copy of the open variant and opens it', async () => {
    renderRoute()
    await screen.findByTestId('scene')
    dragBed(2.05, 0.5)
    await userEvent.click(screen.getByRole('button', { name: 'New copy' }))
    await waitFor(() => expect(picker().value).toBe('copy-1'))
    expect(optionNames()).toEqual(['Plan A', 'Plan B', 'Plan A (copy)'])
    // the open variant's edit lands first, then the copy (with that edit)
    expect(savePlan.mock.calls.map((c) => c[0].id)).toEqual(['row-a', 'copy-1'])
    expect((savePlan.mock.calls[1][0].plan.items.find((i) => i.id === 'b1') as { x: number }).x).toBe(2.05)
    expect(bed().x).toBe(2.05)
  })

  it('renames the open variant with a trimmed name, refuses an empty one, and Esc cancels', async () => {
    renderRoute()
    await screen.findByTestId('scene')
    await userEvent.click(screen.getByRole('button', { name: 'Rename' }))
    const input = screen.getByLabelText('Plan name')
    await userEvent.clear(input)
    await userEvent.type(input, '   {Enter}')
    expect(screen.getByRole('alert').textContent).toBe('Give the plan a name of 1–80 characters.')
    expect(input.getAttribute('aria-invalid')).toBe('true')
    expect(savePlan).not.toHaveBeenCalled()

    await userEvent.type(input, '{Escape}')
    expect(screen.queryByLabelText('Plan name')).toBeNull()
    expect(optionNames()).toEqual(['Plan A', 'Plan B'])
    expect(savePlan).not.toHaveBeenCalled()

    await userEvent.click(screen.getByRole('button', { name: 'Rename' }))
    await userEvent.clear(screen.getByLabelText('Plan name'))
    await userEvent.type(screen.getByLabelText('Plan name'), '  Two rooms  {Enter}')
    await waitFor(() => expect(savePlan).toHaveBeenCalledTimes(1))
    expect(savePlan.mock.calls[0][0]).toMatchObject({ id: 'row-a', name: 'Two rooms' })
    expect(optionNames()).toEqual(['Two rooms', 'Plan B'])
  })

  it('deletes the open variant after confirming: it leaves the list and the other one opens', async () => {
    renderRoute()
    await screen.findByTestId('scene')
    await userEvent.click(screen.getByRole('button', { name: 'Delete' }))
    expect(await screen.findByText('Delete “Plan A”?')).toBeTruthy()
    expect(screen.getByText('This can’t be undone.')).toBeTruthy()
    await userEvent.click(screen.getByRole('button', { name: 'Delete plan' }))
    await waitFor(() => expect(deletePlan).toHaveBeenCalledWith('row-a'))
    await waitFor(() => expect(optionNames()).toEqual(['Plan B']))
    expect(picker().value).toBe('row-b')
    expect(h.props!.plan.items).toHaveLength(3)
    expect(await screen.findByText('“Plan A” deleted.')).toBeTruthy()
    // one variant left: delete is no longer offered
    expect(screen.queryByRole('button', { name: 'Delete' })).toBeNull()
  })

  it('cancelling the confirmation deletes nothing', async () => {
    renderRoute()
    await screen.findByTestId('scene')
    await userEvent.click(screen.getByRole('button', { name: 'Delete' }))
    await userEvent.click(await screen.findByRole('button', { name: 'Cancel' }))
    expect(deletePlan).not.toHaveBeenCalled()
    expect(optionNames()).toEqual(['Plan A', 'Plan B'])
  })

  it('shows a failed delete as a toast and keeps the variant listed', async () => {
    deletePlan.mockRejectedValueOnce(new PersistenceError('offline'))
    renderRoute()
    await screen.findByTestId('scene')
    await userEvent.selectOptions(picker(), 'row-b')
    await waitFor(() => expect(picker().value).toBe('row-b'))
    await userEvent.click(screen.getByRole('button', { name: 'Delete' }))
    await userEvent.click(await screen.findByRole('button', { name: 'Delete plan' }))
    expect(await screen.findByText('No connection. The change wasn’t saved to the cloud.')).toBeTruthy()
    expect(deletePlan).toHaveBeenCalledWith('row-b')
    expect(optionNames()).toEqual(['Plan A', 'Plan B'])
    expect(screen.getByRole('button', { name: 'Delete' })).toBeTruthy()
  })

  it('words a refused delete (server without the delete arm) and a conflicted one in English', async () => {
    deletePlan.mockRejectedValueOnce(new PersistenceError('validation')).mockRejectedValueOnce(new PersistenceError('conflict'))
    renderRoute()
    await screen.findByTestId('scene')
    await userEvent.click(screen.getByRole('button', { name: 'Delete' }))
    await userEvent.click(await screen.findByRole('button', { name: 'Delete plan' }))
    expect(await screen.findByText('This plan can’t be deleted right now. Nothing was removed.')).toBeTruthy()
    await userEvent.click(screen.getByRole('button', { name: 'Delete' }))
    await userEvent.click(await screen.findByRole('button', { name: 'Delete plan' }))
    expect(await screen.findByText('Someone else changed this plan — reload and try again.')).toBeTruthy()
    expect(optionNames()).toEqual(['Plan A', 'Plan B'])
  })

  it('does not offer delete with a single variant, nor for a list served from the cache', async () => {
    loadPlans.mockResolvedValue({ rows: [rowA], fromCache: false, invalid: [{ id: 'row-x', raw: {} }] })
    const first = renderRoute()
    await screen.findByTestId('scene')
    expect(screen.getByRole('button', { name: 'New copy' })).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'Delete' })).toBeNull()
    expect(screen.getByText('1 saved plan can’t be read and is left untouched.')).toBeTruthy()
    first.unmount()

    loadPlans.mockResolvedValue({ rows: [rowA, rowB], fromCache: true, invalid: [] })
    renderRoute()
    await screen.findByTestId('scene')
    expect(screen.queryByRole('button', { name: 'Delete' })).toBeNull()
  })

  it('compares the variants side by side on the Save tab', async () => {
    renderRoute()
    await screen.findByTestId('scene')
    await userEvent.click(screen.getByRole('radio', { name: 'Save' }))
    const table = screen.getByRole('region', { name: 'Compare variants' })
    const heads = Array.from(table.querySelectorAll('thead th')).map((t) => t.textContent)
    expect(heads).toEqual(['Plan Aopen', 'Plan B'])
    const windows = Array.from(table.querySelectorAll('tbody tr')).find((tr) => tr.textContent?.startsWith('Roof windows'))!
    expect(Array.from(windows.querySelectorAll('td')).map((td) => td.textContent)).toEqual(['3', '0'])
  })
})

function importOwnerLike(input: unknown): PlanV2 {
  const r = importV1(input)
  if (!r.ok) throw new Error('fixture must import')
  return r.plan
}

describe('Suggested fixes (plan 152)', () => {
  // owner-like (fictional): the dresser d1 hits the roof slope; the smallest
  // fixes are 65 cm tall, or 15 cm toward the middle
  const dresser = () => h.props!.plan.items.find((i) => i.id === 'd1') as { h: number; z: number }
  const ROOF = /Show where: Hits the roof slope/

  async function showRoofClash() {
    loadPlans.mockResolvedValue({ rows: [row(importOwnerLike(ownerLike.input))], fromCache: false, invalid: [] })
    renderRoute()
    await screen.findByTestId('scene')
    await userEvent.click(screen.getAllByRole('button', { name: /^Dresser/ })[0])
    await userEvent.click(screen.getByRole('button', { name: ROOF }))
    const editor = screen.getByRole('region', { name: 'Edit dresser' })
    return within(editor)
  }

  it('lists the fixes under the warning: description and effect, smallest first', async () => {
    const ed = await showRoofClash()
    await ed.findByRole('button', { name: 'Apply fix 1' })
    const items = ed.getAllByRole('listitem')
    expect(items.map((li) => li.querySelector('.vp-fix-text')?.textContent)).toEqual(['Make it 65 cm tall', 'Move 15 cm toward the middle', 'Make it 20 cm deep'])
    expect(items[0].querySelector('.vp-fix-effect')?.textContent).toBe('Clears the warning')
  })

  it('Preview toggles a ghost of the changed item and never changes the plan', async () => {
    const ed = await showRoofClash()
    const h0 = dresser().h
    const before = JSON.stringify(h.props!.plan)
    const btn = await ed.findByRole('button', { name: 'Preview fix 1' })
    await userEvent.click(btn)
    expect(btn.getAttribute('aria-pressed')).toBe('true')
    expect(h.props!.ghost?.itemId).toBe('d1')
    expect((h.props!.ghost!.plan.items.find((i) => i.id === 'd1') as { h: number }).h).toBe(0.65)
    expect(JSON.stringify(h.props!.plan)).toBe(before)
    expect(dresser().h).toBe(h0)
    await userEvent.click(btn)
    expect(btn.getAttribute('aria-pressed')).toBe('false')
    expect(h.props!.ghost ?? null).toBeNull()
  })

  it('Apply makes one undo step: the toast offers Undo, the pill says Fixed, one Undo restores the plan', async () => {
    const ed = await showRoofClash()
    const before = JSON.stringify(h.props!.plan)
    await userEvent.click(await ed.findByRole('button', { name: 'Apply fix 1' }))
    expect(dresser().h).toBe(0.65)
    expect(h.props!.ghost ?? null).toBeNull()
    expect(await screen.findByText(/^Fixed: Where it hits the roof/)).toBeTruthy()
    expect(document.querySelector('.vp-toast')?.textContent).toContain('Fix applied')
    // keyboard focus lands on the pill's Undo; the warning is gone
    await waitFor(() => expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Undo the fix' })))
    expect(screen.queryByRole('button', { name: ROOF })).toBeNull()
    // exactly one history step: one undo restores the plan and leaves nothing to undo
    await userEvent.click(screen.getByRole('button', { name: /↶ Undo/ }))
    expect(JSON.stringify(h.props!.plan)).toBe(before)
    expect((screen.getByRole('button', { name: /↶ Undo/ }) as HTMLButtonElement).disabled).toBe(true)
    // the warning is back, still shown in 3D
    expect(await screen.findByRole('button', { name: ROOF })).toBeTruthy()
    await waitFor(() => expect(screen.queryByText(/^Fixed:/)).toBeNull())
  })

  it('the toast offers Undo too', async () => {
    const ed = await showRoofClash()
    const z0 = dresser().z
    await userEvent.click(await ed.findByRole('button', { name: 'Apply fix 2' }))
    expect(dresser().z).toBe(1.04)
    await userEvent.click(within(document.querySelector('.vp-toast') as HTMLElement).getByRole('button', { name: 'Undo' }))
    expect(dresser().z).toBe(z0)
  })

  it('says so when no simple fix is found', async () => {
    renderRoute()
    await screen.findByTestId('scene')
    await userEvent.click(screen.getAllByRole('button', { name: /^Turning stairs/ })[0])
    await userEvent.click(screen.getByRole('button', { name: /Show where: Each step is/ }))
    expect(await screen.findAllByText('No simple fix found — try moving it by hand.')).not.toHaveLength(0)
  })
})

describe('Viewing: lock and full screen', () => {
  it('Lock stops items being dragged, is remembered per device and never saves the plan', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    try {
      renderRoute()
      await screen.findByTestId('scene')
      const lock = screen.getByRole('button', { name: 'Lock items in place' })
      expect(lock.getAttribute('aria-pressed')).toBe('false')
      await userEvent.click(lock)
      expect(lock.getAttribute('aria-pressed')).toBe('true')
      // the scene reads the lock from its view prop
      expect(h.props!.view).toMatchObject({ locked: true })
      expect(JSON.parse(localStorage.getItem('vp-view-v2')!)).toMatchObject({ locked: true })

      const before = { ...bed() }
      dragBed(before.x + 0.5, before.z)
      expect(bed()).toEqual(before)
      await act(async () => { await vi.advanceTimersByTimeAsync(1600) })
      expect(savePlan).not.toHaveBeenCalled()
      expect((screen.getByRole('button', { name: /Undo/ }) as HTMLButtonElement).disabled).toBe(true)

      await userEvent.click(lock)
      expect(lock.getAttribute('aria-pressed')).toBe('false')
      dragBed(2.05, before.z)
      expect(bed().x).toBe(2.05)
    } finally {
      vi.useRealTimers()
    }
  })

  it('starts locked when this device locked it last time', async () => {
    localStorage.setItem('vp-view-v1', JSON.stringify({ locked: true }))
    renderRoute()
    await screen.findByTestId('scene')
    expect(screen.getByRole('button', { name: 'Lock items in place' }).getAttribute('aria-pressed')).toBe('true')
  })

  describe('full screen', () => {
    const root = () => document.querySelector('.vp-root')!
    // jsdom has no Fullscreen API: each test adds (or leaves out) its own
    const html = document.documentElement
    const doc = html as unknown as { requestFullscreen?: () => Promise<void> }
    let fsEl: Element | null = null
    beforeEach(() => {
      fsEl = null
      Object.defineProperty(document, 'fullscreenElement', { configurable: true, get: () => fsEl })
    })
    afterEach(() => {
      delete doc.requestFullscreen
      delete (document as { exitFullscreen?: unknown }).exitFullscreen
    })

    it('fills the window, asks the browser for fullscreen, and leaves with the browser (Esc there)', async () => {
      doc.requestFullscreen = vi.fn(async () => { fsEl = html; document.dispatchEvent(new Event('fullscreenchange')) })
      const exit = vi.fn(async () => { fsEl = null; document.dispatchEvent(new Event('fullscreenchange')) })
      ;(document as { exitFullscreen?: unknown }).exitFullscreen = exit
      renderRoute()
      await screen.findByTestId('scene')
      const btn = screen.getByRole('button', { name: 'Full screen' })
      await userEvent.click(btn)
      expect(root().classList.contains('vp-full')).toBe(true)
      expect(btn.getAttribute('aria-pressed')).toBe('true')
      expect(doc.requestFullscreen).toHaveBeenCalledTimes(1)

      // the browser leaves fullscreen on its own (its Esc): so do we
      act(() => { fsEl = null; document.dispatchEvent(new Event('fullscreenchange')) })
      expect(root().classList.contains('vp-full')).toBe(false)
      expect(exit).not.toHaveBeenCalled()

      // the button leaves both
      await userEvent.click(btn)
      await waitFor(() => expect(fsEl).toBe(html))
      await userEvent.click(btn)
      expect(root().classList.contains('vp-full')).toBe(false)
      expect(exit).toHaveBeenCalledTimes(1)
    })

    it('without browser fullscreen (iPhone) it still fills the window, and Esc leaves', async () => {
      renderRoute()
      await screen.findByTestId('scene')
      await userEvent.click(screen.getByRole('button', { name: 'Full screen' }))
      expect(root().classList.contains('vp-full')).toBe(true)
      // undo, lock and the cameras are still there
      expect(screen.getByRole('button', { name: 'Lock items in place' })).toBeTruthy()
      expect(screen.getByRole('button', { name: /Undo/ })).toBeTruthy()
      await userEvent.keyboard('{Escape}')
      expect(root().classList.contains('vp-full')).toBe(false)
    })

    it('a refused fullscreen request still fills the window', async () => {
      doc.requestFullscreen = vi.fn(() => Promise.reject(new Error('denied')))
      renderRoute()
      await screen.findByTestId('scene')
      await userEvent.click(screen.getByRole('button', { name: 'Full screen' }))
      await act(async () => {})
      expect(root().classList.contains('vp-full')).toBe(true)
    })
  })
})
