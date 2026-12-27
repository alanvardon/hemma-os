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
    onSelect: (id: string | null) => void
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

/** The bar on the right: a toast and the line in a drawer have an Undo of their own. */
const tool = (name: string) => within(screen.getByRole('group', { name: 'Tools' })).getByRole('button', { name }) as HTMLButtonElement
const dock = (name: RegExp) => userEvent.click(within(screen.getByRole('navigation', { name: 'Menu' })).getByRole('button', { name }))
/** Opens "…" and picks a row. */
async function more(name: RegExp) {
  await userEvent.click(tool('More'))
  await userEvent.click(within(screen.getByRole('region', { name: 'More' })).getByRole('button', { name }))
}
/** Finds a thing in the list, and opens Adjust for it from its bar. */
async function adjust(name: RegExp) {
  await dock(/^Add/)
  await userEvent.click(screen.getByRole('button', { name: /items in the plan/ }))
  await userEvent.click(within(screen.getByRole('region', { name: 'In the plan' })).getAllByRole('button', { name })[0])
  await userEvent.click(screen.getByRole('button', { name: 'Adjust' }))
}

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

      await userEvent.click(tool('Undo'))
      expect(bed().x).toBe(x0)
      await userEvent.click(tool('Redo'))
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
    await more(/^Copies of the plan/)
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
    expect(tool('Undo').disabled).toBe(true)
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
    await more(/^Copies of the plan/)
    fireEvent.change(screen.getByLabelText('Paste a copied plan here'), { target: { value: JSON.stringify(ownerLike.input) } })
    await userEvent.click(screen.getByRole('button', { name: 'Load plan' }))
    await userEvent.click(await screen.findByRole('button', { name: 'Replace the plan' }))
    await waitFor(() => expect(h.props!.plan.items).toHaveLength(ownerLike.input.items.length))
    await waitFor(() => expect(savePlan).toHaveBeenCalledTimes(1))
    await userEvent.click(tool('Undo'))
    await waitFor(() => expect(h.props!.plan.items).toHaveLength(11))
  })

  it('keeps the panels working, with a notice, when WebGL is unavailable', async () => {
    HTMLCanvasElement.prototype.getContext = (() => null) as never
    renderRoute()
    expect(await screen.findByText('The 3D view cannot be shown in this browser')).toBeTruthy()
    expect(screen.queryByTestId('scene')).toBeNull()
    await dock(/^Add/)
    await userEvent.click(screen.getByRole('button', { name: 'Bed' }))
    // its bar has nothing to stand beside, and is there all the same
    await userEvent.click(within(screen.getByRole('toolbar', { name: 'Bed, selected' })).getByRole('button', { name: 'Adjust' }))
    expect(screen.getByRole('region', { name: 'Bed' })).toBeTruthy()
    hide()
    await waitFor(() => expect(savePlan).toHaveBeenCalledTimes(1))
  })

  it('lists things with how many problems each has, and the item’s own bar opens them at its first', async () => {
    const r = ownerLike.input
    loadPlans.mockResolvedValue({ rows: [row(importOwnerLike(r))], fromCache: false, invalid: [] })
    renderRoute()
    await screen.findByTestId('scene')
    // the button in the corner counts what the list shows, thing by thing
    const all = parseInt(screen.getByRole('button', { name: /^\d+ problems$/ }).textContent!, 10)
    await dock(/^Add/)
    await userEvent.click(screen.getByRole('button', { name: /^See all/ }))
    const list = within(screen.getByRole('region', { name: 'In the plan' }))
    const counts = Array.from(document.querySelectorAll('.vp-listrow em')).map((e) => parseInt(e.textContent!, 10))
    expect(all).toBeGreaterThan(0)
    expect(counts.reduce((a, b) => a + b, 0)).toBe(all)
    await userEvent.click(list.getAllByRole('button', { name: /^Bed.*problem/ })[0])
    await userEvent.click(within(screen.getByRole('toolbar', { name: 'Bed, selected' })).getByRole('button', { name: /problem/ }))
    expect(screen.getByRole('region', { name: /^Bed \d+ of \d+$/ })).toBeTruthy()
    expect(screen.getByText('Sticks out behind a knee wall or through a gable.')).toBeTruthy()
  })

  it('persists view preferences per device in vp-view-v2', async () => {
    renderRoute()
    await screen.findByTestId('scene')
    await dock(/^View/)
    await userEvent.click(screen.getByRole('switch', { name: 'Rafters' }))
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
      await dock(/^View/)
      await userEvent.click(screen.getByRole('switch', { name: 'Rafters' }))
      expect(screen.getByRole('switch', { name: 'Rafters' }).getAttribute('aria-checked')).toBe('false')
    } finally {
      get.mockRestore()
      set.mockRestore()
    }
  })

  it('a measurement without a step of its own is under Measure, and updates the plan', async () => {
    renderRoute()
    await screen.findByTestId('scene')
    await dock(/^Measure/)
    await userEvent.click(screen.getByRole('tab', { name: /^Floor below/ }))
    await userEvent.click(screen.getByRole('button', { name: 'More measurements by the stairwell' }))
    const east = screen.getByLabelText(/^Landing, from the top step/)
    await userEvent.clear(east)
    await userEvent.type(east, '210')
    await userEvent.tab()
    expect(h.props!.plan.options.below.east).toBe(2.1)
    expect(tool('Undo').disabled).toBe(false)
  })

  it('opens a measure step, validates the input and records it as measured', async () => {
    renderRoute()
    await screen.findByTestId('scene')
    await dock(/^Measure/)
    await userEvent.click(within(screen.getByRole('list')).getByRole('button', { name: /^A4, Ridge height/ }))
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
  const planButton = () => screen.getByRole('button', { name: /^Plan:/ })
  const openName = () => document.querySelector('.vp-planname-text')!.textContent
  /** The plan menu, opened if it is not. */
  async function menu() {
    if (planButton().getAttribute('aria-expanded') !== 'true') await userEvent.click(planButton())
    return within(screen.getByRole('region', { name: 'Plan variants' }))
  }
  const pick = async (name: string) => userEvent.click((await menu()).getByRole('button', { name }))
  const names = async () => {
    await menu()
    return Array.from(document.querySelectorAll('.vp-plans .vp-menurow-name')).map((e) => e.textContent)
  }

  beforeEach(() => {
    loadPlans.mockResolvedValue({ rows: [rowA, rowB], fromCache: false, invalid: [] })
  })

  it('opens the variant this device chose, and the oldest (remembered) when that one is gone', async () => {
    localStorage.setItem('vp-active-plan-v1', 'row-b')
    const first = renderRoute()
    await screen.findByTestId('scene')
    expect(openName()).toBe('Plan B')
    expect(h.props!.plan.items).toHaveLength(3)
    first.unmount()

    localStorage.setItem('vp-active-plan-v1', 'row-gone')
    renderRoute()
    await screen.findByTestId('scene')
    expect(openName()).toBe('Plan A')
    expect(localStorage.getItem('vp-active-plan-v1')).toBe('row-a')
  })

  it('switching saves the previous variant\'s pending edit first, then opens the other with a fresh history', async () => {
    renderRoute()
    await screen.findByTestId('scene')
    dragBed(2.05, 0.5)
    expect(savePlan).not.toHaveBeenCalled() // still inside the debounce
    await pick('Plan B')
    await waitFor(() => expect(h.props!.plan.items).toHaveLength(3))
    expect(savePlan).toHaveBeenCalledTimes(1)
    const sent = savePlan.mock.calls[0][0]
    expect(sent.id).toBe('row-a')
    expect((sent.plan.items.find((i) => i.id === 'b1') as { x: number }).x).toBe(2.05)
    expect(localStorage.getItem('vp-active-plan-v1')).toBe('row-b')
    expect(screen.queryByRole('region', { name: 'Plan variants' })).toBeNull() // picking closed the menu
    expect(tool('Undo').disabled).toBe(true)
    // conflicts are watched for the open variant only
    expect(vi.mocked(store.onConflictChange)).toHaveBeenLastCalledWith(expect.any(Function), 'row-b')
    // back again: the saved edit is what Plan A shows
    await pick('Plan A')
    await waitFor(() => expect(bed().x).toBe(2.05))
  })

  it('stays on a variant whose pending edit could not be saved', async () => {
    savePlan.mockRejectedValueOnce(new PersistenceError('offline'))
    renderRoute()
    await screen.findByTestId('scene')
    dragBed(2.05, 0.5)
    await pick('Plan B')
    expect(await screen.findByText(/not saved yet/)).toBeTruthy()
    expect(openName()).toBe('Plan A')
    expect(bed().x).toBe(2.05)
  })

  it('"New copy of this plan" saves a copy of the open variant and opens it', async () => {
    renderRoute()
    await screen.findByTestId('scene')
    dragBed(2.05, 0.5)
    await pick('New copy of this plan')
    await waitFor(() => expect(openName()).toBe('Plan A (copy)'))
    expect(await names()).toEqual(['Plan A', 'Plan B', 'Plan A (copy)'])
    // the open variant's edit lands first, then the copy (with that edit)
    expect(savePlan.mock.calls.map((c) => c[0].id)).toEqual(['row-a', 'copy-1'])
    expect((savePlan.mock.calls[1][0].plan.items.find((i) => i.id === 'b1') as { x: number }).x).toBe(2.05)
    expect(bed().x).toBe(2.05)
  })

  it('renames the open variant with a trimmed name, refuses an empty one, and Esc cancels', async () => {
    renderRoute()
    await screen.findByTestId('scene')
    await pick('Rename')
    const input = screen.getByLabelText('Plan name')
    await userEvent.clear(input)
    await userEvent.type(input, '   {Enter}')
    expect(screen.getByRole('alert').textContent).toBe('Give the plan a name of 1–80 characters.')
    expect(input.getAttribute('aria-invalid')).toBe('true')
    expect(savePlan).not.toHaveBeenCalled()

    await userEvent.type(input, '{Escape}')
    expect(screen.queryByLabelText('Plan name')).toBeNull()
    expect(await names()).toEqual(['Plan A', 'Plan B'])
    expect(savePlan).not.toHaveBeenCalled()

    await pick('Rename')
    await userEvent.clear(screen.getByLabelText('Plan name'))
    await userEvent.type(screen.getByLabelText('Plan name'), '  Two rooms  {Enter}')
    await waitFor(() => expect(savePlan).toHaveBeenCalledTimes(1))
    expect(savePlan.mock.calls[0][0]).toMatchObject({ id: 'row-a', name: 'Two rooms' })
    expect(await names()).toEqual(['Two rooms', 'Plan B'])
  })

  it('deletes the open variant after confirming: it leaves the list and the other one opens', async () => {
    renderRoute()
    await screen.findByTestId('scene')
    await pick('Delete this plan')
    expect(await screen.findByText('Delete “Plan A”?')).toBeTruthy()
    expect(screen.getByText('This can’t be undone.')).toBeTruthy()
    await userEvent.click(screen.getByRole('button', { name: 'Delete plan' }))
    await waitFor(() => expect(deletePlan).toHaveBeenCalledWith('row-a'))
    await waitFor(() => expect(openName()).toBe('Plan B'))
    expect(await names()).toEqual([]) // one plan: nothing to switch to
    expect(h.props!.plan.items).toHaveLength(3)
    expect(await screen.findByText('“Plan A” deleted.')).toBeTruthy()
    // one variant left: delete is no longer offered
    expect((await menu()).queryByRole('button', { name: 'Delete this plan' })).toBeNull()
  })

  it('cancelling the confirmation deletes nothing', async () => {
    renderRoute()
    await screen.findByTestId('scene')
    await pick('Delete this plan')
    await userEvent.click(await screen.findByRole('button', { name: 'Cancel' }))
    expect(deletePlan).not.toHaveBeenCalled()
    expect(await names()).toEqual(['Plan A', 'Plan B'])
  })

  it('shows a failed delete as a toast and keeps the variant listed', async () => {
    deletePlan.mockRejectedValueOnce(new PersistenceError('offline'))
    renderRoute()
    await screen.findByTestId('scene')
    await pick('Plan B')
    await waitFor(() => expect(openName()).toBe('Plan B'))
    await pick('Delete this plan')
    await userEvent.click(await screen.findByRole('button', { name: 'Delete plan' }))
    expect(await screen.findByText('No connection. The change wasn’t saved to the cloud.')).toBeTruthy()
    expect(deletePlan).toHaveBeenCalledWith('row-b')
    expect(await names()).toEqual(['Plan A', 'Plan B'])
    expect((await menu()).getByRole('button', { name: 'Delete this plan' })).toBeTruthy()
  })

  it('words a refused delete (server without the delete arm) and a conflicted one in English', async () => {
    deletePlan.mockRejectedValueOnce(new PersistenceError('validation')).mockRejectedValueOnce(new PersistenceError('conflict'))
    renderRoute()
    await screen.findByTestId('scene')
    await pick('Delete this plan')
    await userEvent.click(await screen.findByRole('button', { name: 'Delete plan' }))
    expect(await screen.findByText('This plan can’t be deleted right now. Nothing was removed.')).toBeTruthy()
    await pick('Delete this plan')
    await userEvent.click(await screen.findByRole('button', { name: 'Delete plan' }))
    expect(await screen.findByText('Someone else changed this plan — reload and try again.')).toBeTruthy()
    expect(await names()).toEqual(['Plan A', 'Plan B'])
  })

  it('does not offer delete with a single variant, nor for a list served from the cache', async () => {
    loadPlans.mockResolvedValue({ rows: [rowA], fromCache: false, invalid: [{ id: 'row-x', raw: {} }] })
    const first = renderRoute()
    await screen.findByTestId('scene')
    // a plan that can't be read is marked on the name without opening anything, and spelled out in the menu
    expect(within(planButton()).getByText('1 saved plan can’t be read and is left untouched.')).toBeTruthy()
    const one = await menu()
    expect(one.getByText('1 saved plan can’t be read and is left untouched.')).toBeTruthy()
    expect(one.getByRole('button', { name: 'New copy of this plan' })).toBeTruthy()
    expect(one.queryByRole('button', { name: 'Compare plans' })).toBeNull()
    expect(one.queryByRole('button', { name: 'Delete this plan' })).toBeNull()
    first.unmount()

    loadPlans.mockResolvedValue({ rows: [rowA, rowB], fromCache: true, invalid: [] })
    renderRoute()
    await screen.findByTestId('scene')
    expect(within(planButton()).queryByText(/can’t be read/)).toBeNull()
    expect((await menu()).queryByRole('button', { name: 'Delete this plan' })).toBeNull()
  })

  it('compares the plans side by side', async () => {
    renderRoute()
    await screen.findByTestId('scene')
    await pick('Compare plans')
    const table = screen.getByRole('group', { name: 'Compare plans' })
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
    await adjust(/^Dresser/)
    await userEvent.click(screen.getByRole('button', { name: ROOF }))
    const editor = screen.getByRole('region', { name: 'Dresser' })
    return within(editor)
  }

  it('lists the fixes under the warning: description and effect, smallest first', async () => {
    const ed = await showRoofClash()
    await ed.findByRole('button', { name: 'Apply fix 1' })
    const items = within(ed.getByRole('region', { name: 'Suggested fixes' })).getAllByRole('listitem')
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

  it('Apply makes one undo step: the toast offers Undo, the drawer says Fixed, one Undo restores the plan', async () => {
    const ed = await showRoofClash()
    const before = JSON.stringify(h.props!.plan)
    await userEvent.click(await ed.findByRole('button', { name: 'Apply fix 1' }))
    expect(dresser().h).toBe(0.65)
    expect(h.props!.ghost ?? null).toBeNull()
    expect(await screen.findByText(/^Fixed: Where it hits the roof/)).toBeTruthy()
    expect(document.querySelector('.vp-toast')?.textContent).toContain('Fix applied')
    // keyboard focus lands on Undo beside it; the warning is gone
    await waitFor(() => expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Undo the fix' })))
    expect(screen.queryByRole('button', { name: ROOF })).toBeNull()
    // exactly one history step: one undo restores the plan and leaves nothing to undo
    await userEvent.click(tool('Undo'))
    expect(JSON.stringify(h.props!.plan)).toBe(before)
    expect(tool('Undo').disabled).toBe(true)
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
    await adjust(/^Turning stairs/)
    await userEvent.click(screen.getByRole('button', { name: /Show where: Each step is/ }))
    expect(await screen.findAllByText('No simple fix found — try moving it by hand.')).not.toHaveLength(0)
  })
})

describe('Viewing: lock and full screen', () => {
  it('Lock furniture stops items being dragged, is remembered per device and never saves the plan', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    try {
      renderRoute()
      await screen.findByTestId('scene')
      await dock(/^View/)
      const lock = screen.getByRole('switch', { name: 'Lock furniture' })
      expect(lock.getAttribute('aria-checked')).toBe('false')
      await userEvent.click(lock)
      expect(lock.getAttribute('aria-checked')).toBe('true')
      // the scene reads the lock from its view prop
      expect(h.props!.view).toMatchObject({ locked: true })
      expect(JSON.parse(localStorage.getItem('vp-view-v2')!)).toMatchObject({ locked: true })

      const before = { ...bed() }
      dragBed(before.x + 0.5, before.z)
      expect(bed()).toEqual(before)
      await act(async () => { await vi.advanceTimersByTimeAsync(1600) })
      expect(savePlan).not.toHaveBeenCalled()
      expect(tool('Undo').disabled).toBe(true)

      await userEvent.click(lock)
      expect(lock.getAttribute('aria-checked')).toBe('false')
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
    await dock(/^View/)
    expect(screen.getByRole('switch', { name: 'Lock furniture' }).getAttribute('aria-checked')).toBe('true')
  })

  it('a locked item says so on its bar, which unlocks', async () => {
    localStorage.setItem('vp-view-v1', JSON.stringify({ locked: true }))
    renderRoute()
    await screen.findByTestId('scene')
    act(() => h.props!.onSelect('b1'))
    await userEvent.click(screen.getByRole('button', { name: 'Locked. Unlock to move' }))
    expect(h.props!.view).toMatchObject({ locked: false })
    expect(within(screen.getByRole('toolbar', { name: 'Bed, selected' })).getByText('Fits')).toBeTruthy()
  })

  describe('full screen', () => {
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

    it('asks the browser for it, and the same row leaves it, also after the browser left on its own', async () => {
      doc.requestFullscreen = vi.fn(async () => { fsEl = html; document.dispatchEvent(new Event('fullscreenchange')) })
      const exit = vi.fn(async () => { fsEl = null; document.dispatchEvent(new Event('fullscreenchange')) })
      ;(document as { exitFullscreen?: unknown }).exitFullscreen = exit
      const { unmount } = renderRoute()
      await screen.findByTestId('scene')
      await more(/^Full screen$/)
      expect(doc.requestFullscreen).toHaveBeenCalledTimes(1)
      expect(screen.queryByRole('region', { name: 'More' })).toBeNull() // the menu made way

      // the browser leaves full screen on its own (its Esc): the row offers it again
      act(() => { fsEl = null; document.dispatchEvent(new Event('fullscreenchange')) })
      await more(/^Full screen$/)
      await waitFor(() => expect(fsEl).toBe(html))
      await more(/^Leave full screen/)
      expect(exit).toHaveBeenCalledTimes(1)
      expect(fsEl).toBeNull()

      // leaving the page leaves it too
      await more(/^Full screen$/)
      await waitFor(() => expect(fsEl).toBe(html))
      unmount()
      expect(exit).toHaveBeenCalledTimes(2)
    })

    it('is not offered by a browser without it (iPhone): the 3D view fills the window anyway', async () => {
      renderRoute()
      await screen.findByTestId('scene')
      await userEvent.click(tool('More'))
      expect(screen.getByRole('button', { name: 'Light or dark' })).toBeTruthy()
      expect(screen.queryByRole('button', { name: 'Full screen' })).toBeNull()
    })

    it('a refused request changes nothing', async () => {
      doc.requestFullscreen = vi.fn(() => Promise.reject(new Error('denied')))
      renderRoute()
      await screen.findByTestId('scene')
      await more(/^Full screen$/)
      await act(async () => {})
      await userEvent.click(tool('More'))
      expect(screen.getByRole('button', { name: 'Full screen' })).toBeTruthy()
    })
  })
})
