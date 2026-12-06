// @vitest-environment jsdom
// Plan 156: the Husplanen route in Swedish (the default language). One render
// of the main page and its tabs: chrome, panels and the Save tab speak
// Swedish, and the document title follows. The English copy is covered by
// Husplanen.test.tsx and the other component tests, which render in English.
import { render, screen, waitFor } from '@testing-library/react'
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
  it('shows the page, the tabs and the panels in Swedish', async () => {
    const router = createMemoryRouter([{ path: '/husplanen', element: <Husplanen /> }, { path: '/', element: <div>Home</div> }], { initialEntries: ['/husplanen'] })
    render(<ConfirmProvider><RouterProvider router={router} /></ConfirmProvider>)
    await screen.findByTestId('scene', {}, { timeout: 10000 })

    expect(document.title).toBe('Husplanen — Hemma·OS')
    expect(screen.getByText('Planera huset i 3D')).toBeTruthy()
    expect(screen.getByRole('button', { name: /Ångra/ })).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Gå runt' })).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Fotoläge' })).toBeTruthy()
    expect(screen.getByRole('group', { name: 'Kamera' })).toBeTruthy()
    expect(screen.getByRole('radiogroup', { name: 'Avsnitt' })).toBeTruthy()
    expect(screen.getByText('I planen')).toBeTruthy()
    expect(screen.getByText('Regelkontroll')).toBeTruthy()
    expect(screen.getByText('m² med ståhöjd')).toBeTruthy()
    expect(screen.queryByText('In the plan')).toBeNull()

    await userEvent.click(screen.getByRole('radio', { name: 'Rum' }))
    expect(await screen.findByText('Ljus och vy')).toBeTruthy()
    expect(screen.getByText('Knävästar')).toBeTruthy()
    await userEvent.click(screen.getByRole('radio', { name: 'Spara' }))
    await waitFor(() => expect(screen.getByText('Ändringar sparas automatiskt för hela hushållet.')).toBeTruthy())
    expect(screen.getByRole('button', { name: 'Skriv ut ritning' })).toBeTruthy()
  })
})
