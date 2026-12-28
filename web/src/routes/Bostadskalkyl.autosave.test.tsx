// @vitest-environment jsdom
// Plan 206 — an edit to a saved scenario waits for a pause before it is sent.
// These tests hold the calculator to never losing that edit: the real route,
// store, storage and sync coordinator run, and only the Supabase client is a stand-in.
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { RouterProvider } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const holder = vi.hoisted(() => ({
  current: undefined as unknown as ReturnType<typeof import('../lib/testSupabaseMock').createSupabaseMock>,
}))
vi.mock('../lib/supabase', async () => {
  const { createSupabaseMock } = await import('../lib/testSupabaseMock')
  holder.current = createSupabaseMock()
  return { supabase: holder.current.supabase }
})
vi.mock('../lib/mortgage-store')
vi.mock('../lib/hushallsbudget-store')
vi.mock('@number-flow/react', () => import('../test/numberFlow'))

import PersistenceNotice from '../components/PersistenceNotice'
import { LanguageProvider } from '../components/LanguageProvider'
import { DEFAULT_CONSTANTS, DEFAULT_INPUTS, type Inputs } from '../lib/calc'
import * as BudgetStore from '../lib/hushallsbudget-store'
import type { Lang } from '../lib/i18n/lang'
import * as MortgageStore from '../lib/mortgage-store'
import { PERSISTENCE_ERROR_EVENT } from '../lib/persistence-error'
import { activateSyncIdentity, quarantineSyncIdentity, syncCoordinator } from '../lib/sync'
import { flushScenarioSave, SAVE_DEBOUNCE_MS, useStore } from '../store/useStore'
import { openFigures, purchaseRouter } from '../test/homePurchase'
import { installNativeDialog } from '../test/nativeDialog'

const HOUSE = { userId: 'autosave-user', householdId: 'autosave-house' }
const CLOUD = 6_000_000
const EDITED = 7_250_000

const cloudRow = () => holder.current.tables.scenarios.find((row) => row.id === 'villa')!
const cloudPrice = () => (cloudRow().inputs as Inputs).newPrice
/** The new price in every scenario save waiting in the outbox, oldest first. */
const queuedPrices = () => syncCoordinator.getOutbox().map((operation) =>
  (operation.payload as { rows: { inputs: Inputs }[] }).rows[0].inputs.newPrice)
const priceField = () => screen.getByRole<HTMLInputElement>('textbox', { name: /^(Den nya bostadens pris|Price of the new home)$/ })
const saved = () => document.querySelector('.bo-saved')?.textContent
const typePrice = (value: string) => fireEvent.change(priceField(), { target: { value } })
const settle = () => act(async () => { await syncCoordinator.waitForIdle() })
const pause = () => act(async () => { await vi.advanceTimersByTimeAsync(SAVE_DEBOUNCE_MS) })

function setVisibility(value: DocumentVisibilityState) {
  Object.defineProperty(document, 'visibilityState', { configurable: true, value })
  document.dispatchEvent(new Event('visibilitychange'))
}

async function openCalculator(path = '/bostadskalkyl/villa', lang: Lang = 'sv') {
  const router = purchaseRouter(path)
  const view = render(
    <LanguageProvider initial={lang}>
      <RouterProvider router={router} />
      <PersistenceNotice />
    </LanguageProvider>,
  )
  await waitFor(() => expect(useStore.getState().hydrated).toBe(true))
  await act(async () => {}) // the route binds to the scenario once it is loaded
  return view
}

let removeDialog = () => {}
beforeEach(() => {
  removeDialog = installNativeDialog()
  localStorage.clear()
  const { tables, control } = holder.current
  Object.keys(tables).forEach((key) => delete tables[key])
  control.failing.clear()
  control.errors = {}
  tables.scenarios = [{
    id: 'villa', name: 'Villa', saved_at: '2026-07-01T00:00:00.000Z', revision: 1,
    inputs: { ...DEFAULT_INPUTS, newPrice: CLOUD }, constants: DEFAULT_CONSTANTS,
  }]
  activateSyncIdentity(HOUSE)
  useStore.setState({
    inputs: DEFAULT_INPUTS, constants: DEFAULT_CONSTANTS, mode: 'draft', activeScenarioId: null, scenarios: [],
    draftInputs: null, draftConstants: null, hydrated: false, savePending: false,
  })
  vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} })
  vi.mocked(MortgageStore.loadActiveMortgageCostSnapshot).mockResolvedValue(null)
  vi.mocked(BudgetStore.loadBudget).mockResolvedValue(null)
  // Timers the test controls, but still running, so that findBy* works.
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'], shouldAdvanceTime: true })
})

// The waiting save is module state: with the household gone, flushing drops it.
afterEach(async () => {
  removeDialog()
  quarantineSyncIdentity()
  flushScenarioSave()
  setVisibility('visible')
  vi.useRealTimers()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  await syncCoordinator.waitForIdle()
})

describe('the home’s heading while an edit waits', () => {
  it.each([
    ['sv', 'Sparat', 'Sparar…'],
    ['en', 'Saved', 'Saving…'],
  ] as const)('says so in %s until the save has run', async (lang, done, saving) => {
    await openCalculator('/bostadskalkyl/villa', lang)
    expect(saved()).toBe(done)

    typePrice(String(EDITED))
    expect(saved()).toBe(saving)
    expect(cloudPrice()).toBe(CLOUD)

    await pause()
    expect(saved()).toBe(done)
    expect(cloudPrice()).toBe(EDITED)
  })
})

describe('an edit is saved before the page can go away', () => {
  it.each([
    ['the page is hidden', () => setVisibility('hidden')],
    ['the page is closed or reloaded', () => window.dispatchEvent(new Event('pagehide'))],
  ])('when %s', async (_when, leave) => {
    await openCalculator()
    typePrice(String(EDITED))
    expect(queuedPrices()).toEqual([])

    act(leave)
    // Synchronously: a closing page runs nothing more.
    expect(queuedPrices()).toEqual([EDITED])
    await settle()
    expect(cloudPrice()).toBe(EDITED)
  })

  it.each([
    ['goes back to all the homes', 'Jämför', 'Bostäderna'],
    ['leaves the tool', 'Till Hemma', 'start page'],
  ])('when the user %s', async (_what, link, arrived) => {
    await openCalculator()
    typePrice(String(EDITED))
    fireEvent.click(screen.getByRole('link', { name: link }))
    expect(await screen.findByText(arrived)).toBeInTheDocument()
    await settle()
    expect(cloudPrice()).toBe(EDITED)
    expect(useStore.getState().savePending).toBe(false)
  })

  it('but not when the page only becomes visible again', async () => {
    await openCalculator()
    typePrice(String(EDITED))
    act(() => setVisibility('visible'))
    expect(queuedPrices()).toEqual([])
    expect(useStore.getState().savePending).toBe(true)
  })
})

describe('an edit that waits while the user resolves a failed save', () => {
  /** Like the browser: reloading fires pagehide first. Records what was queued when it did. */
  function stubReload() {
    const reload = vi.fn(() => { window.dispatchEvent(new Event('pagehide')) })
    const { href, origin, pathname, search, hash } = window.location
    vi.stubGlobal('location', { href, origin, pathname, search, hash, reload })
    return reload
  }

  it('"load cloud version" drops the waiting edit together with the conflict', async () => {
    await openCalculator()
    // Another device saved a newer version after this one was opened.
    Object.assign(cloudRow(), { inputs: { ...DEFAULT_INPUTS, newPrice: 5_000_000 }, revision: 2 })
    typePrice('7000000')
    await pause()
    const loadCloud = await screen.findByRole('button', { name: 'Ladda molnversionen' })
    typePrice(String(EDITED))
    expect(queuedPrices()).toEqual([7_000_000]) // the refused save; the new edit still waits

    const reload = stubReload()
    const resolve = syncCoordinator.reloadConflict
    let queued: number[] = []
    const reloadConflict = vi.spyOn(syncCoordinator, 'reloadConflict').mockImplementation((id) => {
      queued = queuedPrices()
      return resolve(id)
    })
    fireEvent.click(loadCloud)

    expect(queued).toEqual([7_000_000, EDITED]) // flushed first …
    expect(reloadConflict).toHaveReturnedWith(2) // … in the conflict's chain …
    expect(reload).toHaveBeenCalledTimes(1)
    expect(queuedPrices()).toEqual([]) // … and gone with it, also after pagehide.
    expect(useStore.getState().savePending).toBe(false)

    // The next page load replays the outbox, and a late timer would fire by now.
    activateSyncIdentity(HOUSE)
    await pause()
    await settle()
    expect(queuedPrices()).toEqual([])
    expect(cloudRow()).toMatchObject({ inputs: { newPrice: 5_000_000 }, revision: 2 })
  })

  it('"discard local changes" removes the failed save, but the waiting edit stays queued', async () => {
    await openCalculator()
    holder.current.control.failing.add('scenarios')
    holder.current.control.errors.scenarios = { message: 'mock: refused', code: '22023' }
    typePrice('7000000')
    await pause()
    fireEvent.click(await screen.findByRole('button', { name: 'Kasta lokala ändringar' }))
    typePrice(String(EDITED))
    expect(syncCoordinator.getOutbox()).toMatchObject([{ state: 'failed' }])

    const reload = stubReload()
    fireEvent.click(screen.getByRole('button', { name: 'Bekräfta: kasta lokala ändringar' }))
    expect(reload).toHaveBeenCalledTimes(1)
    // discardFailed() removes entries that have been refused. This one is new.
    expect(queuedPrices()).toEqual([EDITED])
  })
})

describe('typing in a new home', () => {
  it('stores only numbers that can be used, and says so in the field about the rest', async () => {
    await openCalculator('/bostadskalkyl/new')
    const errors = vi.fn()
    window.addEventListener(PERSISTENCE_ERROR_EVENT, errors)
    for (const value of ['', '-', '6', '6 5', '6,', '6,5', 'abc', '7250000']) typePrice(value)
    fireEvent.blur(priceField())
    expect(useStore.getState().draftInputs?.newPrice).toBe(EDITED)

    typePrice('9'.repeat(310)) // larger than any number can be
    fireEvent.blur(priceField())
    expect(screen.getByText('Skriv ett belopp, till exempel 2 500 000.')).toHaveAttribute('role', 'alert')
    expect(priceField()).toBeInvalid()
    expect(priceField().value).toHaveLength(310) // still there to correct
    expect(useStore.getState().draftInputs?.newPrice).toBe(EDITED)

    await openFigures('banks')
    const rate = screen.getByRole('textbox', { name: 'Ränta hos Bank A' })
    for (const value of ['', '-', '3', '3.', '3.2']) fireEvent.change(rate, { target: { value } })
    expect(useStore.getState().draftInputs?.interestRateA).toBe(3.2)
    fireEvent.change(rate, { target: { value: '101' } })
    expect(rate).toBeInvalid()
    expect(useStore.getState().draftInputs?.interestRateA).toBe(3.2)

    await settle()
    expect(errors).not.toHaveBeenCalled()
    window.removeEventListener(PERSISTENCE_ERROR_EVENT, errors)
  })
})
