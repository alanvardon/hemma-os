// @vitest-environment jsdom
// Plan 204 — when the homes cannot be read and none are saved on this device,
// the pages must not say that there are none. The real routes, store and storage
// run; only the Supabase client and the page reload are stand-ins.
import { act, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { RouterProvider } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const holder = vi.hoisted(() => ({
  current: undefined as unknown as ReturnType<typeof import('../lib/testSupabaseMock').createSupabaseMock>,
  reload: vi.fn(),
}))
vi.mock('../lib/supabase', async () => {
  const { createSupabaseMock } = await import('../lib/testSupabaseMock')
  holder.current = createSupabaseMock()
  return { supabase: holder.current.supabase }
})
vi.mock('../lib/version', async (importOriginal) => ({
  ...await importOriginal<typeof import('../lib/version')>(), reloadApp: holder.reload,
}))
vi.mock('../lib/mortgage-store')
vi.mock('../lib/hushallsbudget-store')
vi.mock('@number-flow/react', () => import('../test/numberFlow'))

import { LanguageProvider } from '../components/LanguageProvider'
import { DEFAULT_CONSTANTS, DEFAULT_INPUTS } from '../lib/calc'
import * as BudgetStore from '../lib/hushallsbudget-store'
import type { Lang } from '../lib/i18n/lang'
import * as MortgageStore from '../lib/mortgage-store'
import { reportRead, setReadOwner } from '../lib/read-status'
import { activateSyncIdentity, quarantineSyncIdentity, syncCoordinator } from '../lib/sync'
import { useStore } from '../store/useStore'
import { choose } from '../test/bolanekoll'
import { purchaseRouter } from '../test/homePurchase'

const START_SCREEN = /Lägg till den första bostaden|Add the first home/
const LIST_FAILED = 'Kunde inte hämta dina bostäder.'
const ONE_FAILED = 'Kunde inte hämta bostaden.'

function renderAt(path: string, lang: Lang = 'sv') {
  const router = purchaseRouter(path)
  render(<LanguageProvider initial={lang}><RouterProvider router={router} /></LanguageProvider>)
  return router
}

const failReads = () => holder.current.control.failing.add('scenarios')
const loaded = async () => {
  await waitFor(() => expect(useStore.getState().hydrated).toBe(true))
  await act(async () => {})
}

beforeEach(() => {
  localStorage.clear()
  const { tables, control } = holder.current
  Object.keys(tables).forEach((key) => delete tables[key])
  control.failing.clear()
  control.inTransit = null
  tables.scenarios = [{
    id: 'villa', name: 'Villa', saved_at: '2026-07-01T00:00:00.000Z', revision: 1,
    inputs: DEFAULT_INPUTS, constants: DEFAULT_CONSTANTS,
  }]
  setReadOwner(null)
  activateSyncIdentity({ userId: 'read-user', householdId: 'read-house' })
  useStore.setState({
    inputs: DEFAULT_INPUTS, constants: DEFAULT_CONSTANTS, mode: 'draft', activeScenarioId: null, scenarios: [],
    draftInputs: null, draftConstants: null, hydrated: false, savePending: false,
  })
  holder.reload.mockClear()
  vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} })
  vi.mocked(MortgageStore.loadActiveMortgageCostSnapshot).mockResolvedValue(null)
  vi.mocked(BudgetStore.loadBudget).mockResolvedValue(null)
})

afterEach(async () => {
  quarantineSyncIdentity()
  await syncCoordinator.waitForIdle()
})

describe('all the homes', () => {
  it.each([
    ['sv', LIST_FAILED, 'Försök igen'],
    ['en', 'Could not fetch your homes.', 'Try again'],
  ] as const)('says that it could not be fetched, with a retry (%s)', async (lang, text, retry) => {
    failReads()
    renderAt('/bostadskalkyl', lang)

    expect(await screen.findByText(text)).toBeTruthy()
    expect(screen.queryByText(START_SCREEN)).toBeNull()

    await userEvent.click(screen.getByRole('button', { name: retry }))
    expect(holder.reload).toHaveBeenCalledOnce()
  })

  it('still lets the user start a new calculation after a failed read', async () => {
    failReads()
    const router = renderAt('/bostadskalkyl')
    await screen.findByText(LIST_FAILED)

    await choose('Lägg till', /^Räkna utan att spara/)
    expect(router.state.location.pathname).toBe('/bostadskalkyl/new')
  })

  it('shows neither the start screen nor an earlier failure while it is loading', async () => {
    let arrive = () => {}
    holder.current.control.inTransit = (table) => table === 'scenarios'
      ? new Promise<void>((resolve) => { arrive = resolve })
      : undefined
    reportRead('scenarios', 'failed')
    renderAt('/bostadskalkyl')
    await act(async () => {})

    expect(screen.getByText('Hämtar bostäderna…')).toBeTruthy()
    expect(screen.queryByText(START_SCREEN)).toBeNull()
    expect(screen.queryByText(LIST_FAILED)).toBeNull()

    await act(async () => { arrive() })
    expect(await screen.findByRole('button', { name: 'Villa' })).toBeTruthy()
  })

  it('still shows the start screen when there really are none', async () => {
    holder.current.tables.scenarios = []
    renderAt('/bostadskalkyl')

    expect(await screen.findByText(START_SCREEN)).toBeTruthy()
    expect(screen.queryByText(LIST_FAILED)).toBeNull()
  })

  it('shows the saved copy when there is one', async () => {
    syncCoordinator.writeScoped('bostadskalkyl_scenarios_cache_v1', JSON.stringify(
      [{ id: 'old', name: 'Sparad kopia', savedAt: '2026-01-01', inputs: DEFAULT_INPUTS }]))
    failReads()
    renderAt('/bostadskalkyl')

    expect(await screen.findByRole('button', { name: 'Sparad kopia' })).toBeTruthy()
    expect(screen.queryByText(LIST_FAILED)).toBeNull()
  })

  it('keeps an unsaved draft within reach beside the message', async () => {
    syncCoordinator.writeScoped('bostadskalkyl_draft_v1', JSON.stringify(DEFAULT_INPUTS))
    failReads()
    renderAt('/bostadskalkyl')

    expect(await screen.findByText(LIST_FAILED)).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Ny bostad' })).toBeTruthy()
  })
})

describe('one home by its address', () => {
  it.each([
    ['sv', ONE_FAILED],
    ['en', 'Could not fetch the home.'],
  ] as const)('says that it could not be fetched instead of leaving the page (%s)', async (lang, text) => {
    failReads()
    const router = renderAt('/bostadskalkyl/villa', lang)
    await loaded()

    expect(screen.getByText(text)).toBeTruthy()
    expect(router.state.location.pathname).toBe('/bostadskalkyl/villa')
    // No calculator: its fields would edit something else.
    expect(screen.queryByRole('textbox')).toBeNull()
    expect(screen.getByRole('link', { name: lang === 'sv' ? 'Jämför' : 'Compare' }).getAttribute('href')).toBe('/bostadskalkyl')
  })

  it('still goes to the list when the read worked and the scenario is gone', async () => {
    const router = renderAt('/bostadskalkyl/deleted-one')
    await loaded()

    await waitFor(() => expect(router.state.location.pathname).toBe('/bostadskalkyl'))
  })

  it('opens a scenario from the saved copy although the read failed', async () => {
    syncCoordinator.writeScoped('bostadskalkyl_scenarios_cache_v1', JSON.stringify(
      [{ id: 'villa', name: 'Villa', savedAt: '2026-01-01', inputs: DEFAULT_INPUTS }]))
    failReads()
    renderAt('/bostadskalkyl/villa')
    await loaded()

    expect(screen.queryByText(ONE_FAILED)).toBeNull()
    expect(screen.getAllByRole('textbox').length).toBeGreaterThan(0)
  })
})
