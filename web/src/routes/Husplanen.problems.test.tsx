// @vitest-environment jsdom
// Plan 212 — the plan's problems one at a time, through the route: the card
// steps through them with the 3D view at each spot, a fix solves one and Undo
// brings it back, and closing leads back to where the person was. "Show where"
// from Adjust and the building rules keeps its own line in the drawer. The 3D
// scene is mocked down to its SceneHandle, the store to its calls.
import { act, fireEvent, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { useImperativeHandle, type Ref } from 'react'
import { createMemoryRouter, RouterProvider } from 'react-router-dom'
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { ConfirmProvider } from '../components/useConfirm'
import { deriveGeometry } from '../lib/husplanen/attic'
import { issuesOf } from '../lib/husplanen/issues'
import { examplePlan, type PlanV2 } from '../lib/husplanen/plan'
import { warningFocus } from '../lib/husplanen/warningFocus'
import { planWarnings } from '../lib/husplanen/warnings'
import * as store from '../lib/husplanen-store'
import { render } from './husplanen/renderEn'
import type { SceneHandle, SceneProps } from './husplanen/scene/Scene'
import Husplanen from './Husplanen'

const HOME = { p: [9, 9, 9], t: [0, 0, 0] }
const h = vi.hoisted(() => ({
  props: null as null | SceneProps,
  pose: null as unknown,
  flights: [] as unknown[],
  aside: false,
}))

vi.mock('./husplanen/scene/Scene', () => ({
  default: function MockScene(props: SceneProps & { ref?: Ref<SceneHandle> }) {
    h.props = props
    useImperativeHandle(props.ref, () => ({
      getPose: () => h.pose as never,
      flyTo: (cam) => { h.pose = cam; h.flights.push(cam) },
      setAside: (on) => { h.aside = on },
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
  onConflictChange: vi.fn(() => () => {}),
  newPlanRow: vi.fn(),
  duplicatePlanRow: vi.fn(),
  normalizePlanName: vi.fn((s: string) => s.trim() || null),
}))

/** A dresser of 80 cm against the slope hits the roof; so does its twin on the other side. Nothing else is wrong. */
function dressers(...ids: ('north' | 'south')[]): PlanV2 {
  const plan = examplePlan()
  const items = ids.map((id) => ({ id, type: 'dresser' as const, x: 3.4, z: id === 'north' ? -1.19 : 1.19, rot: 0, w: 0.8, d: 0.45, h: 1.1 }))
  return { ...plan, items: [...plan.items.filter((i) => i.type === 'bed'), ...items] }
}
const count = (plan: PlanV2) => issuesOf(plan.items, planWarnings(deriveGeometry(plan.options.attic), plan))
const spotOf = (plan: PlanV2, id: string) => warningFocus(deriveGeometry(plan.options.attic), plan, id, { code: count(plan).find((x) => x.itemId === id)!.code })!

async function open(plan: PlanV2) {
  vi.mocked(store.loadPlans).mockResolvedValue({ rows: [{ id: 'row-1', name: 'Husplanen', schema_version: 2, plan, created_at: '2026-11-25T10:00:00.000Z' }], fromCache: false, invalid: [] })
  const router = createMemoryRouter([{ path: '/husplanen', element: <Husplanen /> }], { initialEntries: ['/husplanen'] })
  render(<ConfirmProvider><RouterProvider router={router} /></ConfirmProvider>)
  await screen.findByTestId('scene')
}
const corner = () => within(screen.getByRole('group', { name: 'Tools' })).queryByRole('button', { name: /^\d+ problems?$/ })
const card = () => document.querySelector('.vp-drawer:has(.vp-problem)') as HTMLElement | null
const title = () => within(card()!).getByRole('heading', { level: 2 }).textContent
const press = (name: string | RegExp) => userEvent.click(within(card()!).getByRole('button', { name }))
const bar = (name: string) => screen.queryByRole('toolbar', { name: `${name}, selected` })
const select = (id: string | null) => act(() => h.props!.onSelect(id))
const undo = () => within(screen.getByRole('group', { name: 'Tools' })).getByRole('button', { name: 'Undo' }) as HTMLButtonElement

beforeAll(() => {
  HTMLDialogElement.prototype.showModal = function () { this.open = true }
  HTMLDialogElement.prototype.close = function () { this.open = false }
})
beforeEach(() => {
  vi.clearAllMocks()
  Object.assign(h, { props: null, pose: HOME, flights: [], aside: false })
  localStorage.clear()
  HTMLCanvasElement.prototype.getContext = (() => ({})) as never // WebGL "available"
  vi.mocked(store.savePlan).mockResolvedValue(undefined)
})

describe('The problems, one at a time', () => {
  it('steps through all of them and round again, with the 3D view at each spot', async () => {
    const plan = dressers('north', 'south')
    expect(count(plan).map((x) => x.itemId)).toEqual(['north', 'south'])
    await open(plan)
    expect(corner()).toHaveAttribute('aria-expanded', 'false')
    await userEvent.click(corner()!)
    expect(corner()).toHaveAttribute('aria-expanded', 'true')
    expect(title()).toBe('Dresser 1 of 2')
    expect(card()).toHaveTextContent('Hits the roof slope')
    expect(h.flights).toEqual([spotOf(plan, 'north').cam])
    expect(h.props!.highlights).toEqual(spotOf(plan, 'north'))
    expect(h.props!.selectedId).toBe('north')
    await press('Next')
    expect(title()).toBe('Dresser 2 of 2')
    expect(h.flights.at(-1)).toEqual(spotOf(plan, 'south').cam)
    expect(h.props!.highlights).toEqual(spotOf(plan, 'south'))
    await press('Next')
    expect(title()).toBe('Dresser 1 of 2')
    await press('Previous')
    expect(title()).toBe('Dresser 2 of 2')
  })

  it.each([
    ['Esc', () => userEvent.keyboard('{Escape}')],
    ['its close button', () => press('Close')],
    ['the button in the corner', () => userEvent.click(corner()!)],
  ])('%s closes it at once: the spot is gone, the camera flies back, the item is let go and focus returns', async (_, close) => {
    await open(dressers('north', 'south'))
    await userEvent.click(corner()!)
    await press('Next')
    await close()
    expect(card()).toBeNull()
    expect(h.props!.highlights).toBeNull()
    expect(h.flights.at(-1)).toEqual(HOME) // where it stood before the first of them, not the last spot
    expect(h.props!.selectedId).toBeNull()
    expect(document.activeElement).toBe(corner())
  })

  it('a fix can be previewed and applied; the card stays, says so, and Undo there brings the problem back', async () => {
    const plan = dressers('north', 'south')
    await open(plan)
    await userEvent.click(corner()!)
    await userEvent.click(await within(card()!).findByRole('button', { name: 'Preview fix 1' }))
    expect(h.props!.ghost?.itemId).toBe('north')
    expect(h.props!.plan).toEqual(plan)
    const flights = h.flights.length
    await press('Apply fix 1')
    expect(await within(card()!).findByText(/^Fixed: Where it hits the roof/)).toBeTruthy()
    expect(card()).toHaveTextContent('Solved. 1 left.')
    expect(title()).toBe('Dresser')
    expect(corner()).toHaveTextContent('1')
    expect(h.props!.highlights).toBeNull()
    expect(h.flights).toHaveLength(flights) // the view stays to show how it became
    const back = within(card()!).getByRole('button', { name: 'Undo the fix' })
    await waitFor(() => expect(document.activeElement).toBe(back))
    await userEvent.click(back)
    expect(h.props!.plan).toEqual(plan)
    await waitFor(() => expect(title()).toBe('Dresser 1 of 2'))
    expect(h.props!.highlights).toEqual(spotOf(plan, 'north'))
    await waitFor(() => expect(document.activeElement).toBe(card()))
  })

  it('after a fix, Next goes to the one that took its place', async () => {
    const plan = dressers('north', 'south')
    await open(plan)
    await userEvent.click(corner()!)
    await within(card()!).findByRole('button', { name: 'Apply fix 1' })
    await press('Apply fix 1')
    await within(card()!).findByText(/^Fixed/)
    await press('Next')
    expect(title()).toBe('Dresser 1 of 1')
    expect(h.props!.selectedId).toBe('south')
    expect(within(card()!).queryByRole('button', { name: 'Next' })).toBeNull() // the only one left
  })

  it('the last one solved: says there are none, how to undo, and closing lands somewhere', async () => {
    await open(dressers('south'))
    await userEvent.click(corner()!)
    expect(title()).toBe('Dresser 1 of 1')
    await within(card()!).findByRole('button', { name: 'Apply fix 1' })
    await press('Apply fix 1')
    expect(await within(card()!).findByText('No problems left.')).toBeTruthy()
    expect(within(card()!).getByText('Undo takes back the last change.')).toBeTruthy()
    expect(corner()).toBeNull()
    expect(within(card()!).queryByRole('button', { name: 'Next' })).toBeNull()
    await userEvent.keyboard('{Escape}')
    expect(card()).toBeNull()
    expect(h.flights.at(-1)).toEqual(HOME)
    expect(document.activeElement).toBe(undo()) // the button that opened it is gone
  })

  it('stays with its thing while that is dragged to where it fits, and back', async () => {
    const plan = dressers('north', 'south')
    await open(plan)
    await userEvent.click(corner()!)
    select('north')
    expect(title()).toBe('Dresser 1 of 2')
    act(() => h.props!.onMoveItem('north', { x: 3.4, z: -0.4 }))
    act(() => h.props!.onDragEnd())
    await waitFor(() => expect(card()).toHaveTextContent('Solved. 1 left.'))
    expect(within(card()!).queryByRole('button', { name: 'Undo the fix' })).toBeNull() // no fix did it
    await userEvent.click(undo())
    await waitFor(() => expect(title()).toBe('Dresser 1 of 2'))
    expect(h.props!.highlights).toEqual(spotOf(plan, 'north'))
    select(null) // a press beside it, on the way to look around
    expect(title()).toBe('Dresser 1 of 2')
    select('b1') // but another thing is another matter
    expect(card()).toBeNull()
    expect(h.props!.selectedId).toBe('b1')
    expect(h.props!.highlights).toBeNull()
  })

  it('opened from an item’s bar it starts there, and closing gives the item and its bar back', async () => {
    await open(dressers('north', 'south'))
    select('south')
    await userEvent.click(within(bar('Dresser')!).getByRole('button', { name: '1 problem' }))
    expect(title()).toBe('Dresser 2 of 2')
    expect(bar('Dresser')).toBeNull()
    await userEvent.keyboard('{Escape}')
    expect(h.props!.selectedId).toBe('south')
    expect(document.activeElement).toBe(within(bar('Dresser')!).getByRole('button', { name: '1 problem' }))
  })

  it('Adjust keeps the spot shown, and closing it still flies back to where it all began', async () => {
    const plan = dressers('north', 'south')
    await open(plan)
    await userEvent.click(corner()!)
    await press('Adjust')
    const adjust = screen.getByRole('region', { name: 'Dresser' })
    expect(within(adjust).getByRole('button', { name: /^Show where: Hits the roof/ })).toHaveAttribute('aria-pressed', 'true')
    expect(h.props!.highlights).toEqual(spotOf(plan, 'north'))
    await userEvent.keyboard('{Escape}') // hides the spot
    expect(h.props!.highlights).toBeNull()
    await userEvent.keyboard('{Escape}')
    expect(screen.queryByRole('region', { name: 'Dresser' })).toBeNull()
    expect(h.flights.at(-1)).toEqual(HOME)
  })

  it('opened again during the flight back, it still leads back to where it all began', async () => {
    await open(dressers('north'))
    await userEvent.click(corner()!)
    h.pose = { p: [1, 1, 1], t: [0, 0, 0] } // at the spot
    await userEvent.keyboard('{Escape}')
    expect(h.flights.at(-1)).toEqual(HOME)
    h.pose = { p: [5, 5, 5], t: [0, 0, 0] } // half way there
    await userEvent.click(corner()!)
    await userEvent.keyboard('{Escape}')
    expect(h.flights.at(-1)).toEqual(HOME)
  })

  it('leads to the whole list and to the building rules', async () => {
    await open(dressers('north'))
    await userEvent.click(corner()!)
    await press('Everything in the plan')
    expect(screen.getByRole('region', { name: 'In the plan' })).toBeTruthy()
    expect(h.props!.highlights).toBeNull()
    await userEvent.click(corner()!)
    await press('Building rules')
    expect(screen.getByRole('region', { name: 'Building rules' })).toBeTruthy()
  })

  it('the 3D view makes room for the card in any window, and for Adjust in a narrow one only while it shows a spot', async () => {
    await open(dressers('north')) // matchMedia matches nothing here: not a wide window
    await userEvent.click(corner()!)
    expect(h.aside).toBe(true)
    await press('Adjust')
    expect(h.aside).toBe(true)
    await userEvent.click(screen.getByRole('button', { name: 'Hide' }))
    expect(h.aside).toBe(false)
  })
})

describe('“Show where” from Adjust and the building rules', () => {
  it('Adjust: a line in the drawer names the spot, Hide takes it away, and a fix can be undone there', async () => {
    const plan = dressers('north')
    await open(plan)
    select('north')
    await userEvent.click(within(bar('Dresser')!).getByRole('button', { name: 'Adjust' }))
    const adjust = within(screen.getByRole('region', { name: 'Dresser' }))
    const warning = () => adjust.getByRole('button', { name: /^Show where: Hits the roof/ })
    await userEvent.click(warning())
    expect(adjust.getByText('Where it hits the roof')).toBeTruthy()
    expect(h.props!.highlights).toEqual(spotOf(plan, 'north'))
    await userEvent.click(adjust.getByRole('button', { name: 'Hide' }))
    expect(h.props!.highlights).toBeNull()
    expect(document.activeElement).toBe(warning())

    await userEvent.click(warning())
    await userEvent.click(await adjust.findByRole('button', { name: 'Apply fix 1' }))
    expect(await adjust.findByText('Fixed: Where it hits the roof')).toBeTruthy()
    await userEvent.click(adjust.getByRole('button', { name: 'Undo the fix' }))
    expect(h.props!.plan).toEqual(plan)
    await waitFor(() => expect(document.activeElement).toBe(adjust.getByRole('button', { name: 'Hide' })))
  })

  it('offers Undo beside "Fixed" only while the fix is the last thing that happened', async () => {
    await open(dressers('north'))
    select('north')
    await userEvent.click(within(bar('Dresser')!).getByRole('button', { name: 'Adjust' }))
    await userEvent.click(screen.getByRole('button', { name: /^Show where: Hits the roof/ }))
    await userEvent.click(await screen.findByRole('button', { name: 'Apply fix 1' }))
    await screen.findByRole('button', { name: 'Undo the fix' })
    act(() => h.props!.onMoveItem('north', { x: 3 }))
    act(() => h.props!.onDragEnd())
    expect(screen.queryByRole('button', { name: 'Undo the fix' })).toBeNull()
    expect(within(document.querySelector('.vp-toast') as HTMLElement).queryByRole('button')).toBeNull()
  })

  it('the rules: the same line, and the same way to hide it', async () => {
    await open(examplePlan())
    await userEvent.click(within(screen.getByRole('group', { name: 'Tools' })).getByRole('button', { name: 'More' }))
    await userEvent.click(screen.getByRole('button', { name: /^Building rules/ }))
    const rules = within(screen.getByRole('region', { name: 'Building rules' }))
    const line = rules.getByRole('button', { name: /^Show where: .*Free height 164 cm/ })
    await userEvent.click(line)
    expect(rules.getByText('Free height on the stairs')).toBeTruthy()
    // Esc in a dialog over it all belongs to the dialog
    const dialog = document.body.appendChild(document.createElement('dialog'))
    dialog.open = true
    fireEvent.keyDown(dialog, { key: 'Escape' })
    expect(h.props!.highlights).not.toBeNull()
    dialog.remove()
    await userEvent.click(rules.getByRole('button', { name: 'Hide' }))
    expect(h.props!.highlights).toBeNull()
    expect(document.activeElement).toBe(line)
  })
})
