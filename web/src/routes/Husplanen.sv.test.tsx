// @vitest-environment jsdom
// Plan 156: the Husplanen route in Swedish (the default language). One render
// of the page and what opens over it: bars, menus, trays and drawers speak
// Swedish, and the document title follows. The English copy is covered by
// Husplanen.test.tsx and the other component tests, which render in English.
import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { createMemoryRouter, RouterProvider } from 'react-router-dom'
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { ConfirmProvider } from '../components/useConfirm'
import { examplePlan, type PlanV2 } from '../lib/husplanen/plan'
import * as store from '../lib/husplanen-store'
import Husplanen from './Husplanen'

vi.mock('./husplanen/scene/Scene', () => ({ default: () => <div data-testid="scene" /> }))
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

beforeAll(() => {
  HTMLDialogElement.prototype.showModal = function () { this.open = true }
  HTMLDialogElement.prototype.close = function () { this.open = false }
})

beforeEach(() => {
  vi.clearAllMocks()
  localStorage.clear()
  HTMLCanvasElement.prototype.getContext = (() => ({})) as never
  vi.mocked(store.loadPlans).mockResolvedValue({ rows: [row(examplePlan())], fromCache: false, invalid: [] })
  vi.mocked(store.savePlan).mockResolvedValue(undefined)
})

describe('Husplanen route in Swedish', () => {
  it('shows the page, the menus and what they open in Swedish', async () => {
    const router = createMemoryRouter([{ path: '/husplanen', element: <Husplanen /> }, { path: '/', element: <div>Home</div> }], { initialEntries: ['/husplanen'] })
    render(<ConfirmProvider><RouterProvider router={router} /></ConfirmProvider>)
    await screen.findByTestId('scene', {}, { timeout: 10000 })

    expect(document.title).toBe('Husplanen — Hemma·OS')
    expect(screen.getByRole('heading', { level: 1, name: 'Husplanen' })).toBeTruthy()
    const dock = within(screen.getByRole('navigation', { name: 'Meny' }))
    expect(dock.getAllByRole('button').map((b) => b.querySelector('span')!.textContent)).toEqual(['Visa', 'Lägg till', 'Ytskikt', 'Vy', 'Mät'])
    expect(screen.getByRole('button', { name: 'Ångra' })).toBeTruthy()
    expect(screen.getByRole('button', { name: /^\d+ problem$/ })).toBeTruthy()

    await userEvent.click(screen.getByRole('button', { name: /^Plan:/ }))
    expect(screen.getByText('m² med ståhöjd')).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Ny kopia av planen' })).toBeTruthy()
    await userEvent.click(dock.getByRole('button', { name: 'Vy' }))
    expect(screen.getByRole('group', { name: 'Kamera' })).toBeTruthy()
    expect(screen.getByRole('switch', { name: 'Dölj närmaste väggar' })).toBeTruthy()
    await userEvent.click(dock.getByRole('button', { name: 'Ytskikt' }))
    await userEvent.click(screen.getByRole('tab', { name: 'Knävästar och isolering' }))
    expect(screen.getByRole('button', { name: 'Isolera hela taket' })).toBeTruthy()
    await userEvent.click(screen.getByRole('button', { name: 'Mer' }))
    expect(screen.getByRole('button', { name: /^Skriv ut ritning/ })).toBeTruthy()
    await userEvent.click(screen.getByRole('button', { name: /^Byggregler/ }))
    expect(screen.getByRole('heading', { level: 2, name: 'Byggregler' })).toBeTruthy()
    await userEvent.click(screen.getByRole('button', { name: 'Mer' }))
    await userEvent.click(screen.getByRole('button', { name: /^Kopior av planen/ }))
    expect(screen.getByText('Planen sparas av sig själv.', { exact: false })).toBeTruthy()
    expect(screen.queryByText('In the plan')).toBeNull()
  })
})
