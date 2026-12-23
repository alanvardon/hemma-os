// @vitest-environment jsdom
// Plan 204: an import that stops half-way. The page and both stores are real, on
// the in-memory Supabase, so what is shown is what this device has kept.
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { createMemoryRouter, RouterProvider } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { LanguageProvider } from '../components/LanguageProvider'
import { ConfirmProvider } from '../components/useConfirm'
import type { Lang } from '../lib/i18n/lang'
import { activateSyncIdentity, quarantineSyncIdentity, syncCoordinator } from '../lib/sync'
import type { createSupabaseMock } from '../lib/testSupabaseMock'
import Manadsavslut from './Manadsavslut'

const cloud = vi.hoisted(() => ({ current: undefined as unknown as ReturnType<typeof createSupabaseMock>, marks: 0, failMark: 0 }))
vi.mock('../lib/supabase', async () => {
  const { createSupabaseMock: create } = await import('../lib/testSupabaseMock')
  cloud.current = create()
  const from = (table: string) => {
    const builder = cloud.current.supabase.from(table)
    const byIds = builder.in.bind(builder)
    builder.in = (col: string, ids: unknown[]) => {
      cloud.marks += 1
      if (cloud.marks === cloud.failMark) cloud.current.control.failing.add(table)
      return byIds(col, ids)
    }
    return builder
  }
  return { supabase: { ...cloud.current.supabase, from, functions: { invoke: async () => ({ data: { accounts: [] }, error: null }) } } }
})

const CREATED = '2026-12-01T10:00:00.000Z'
const item = (id: string, over: Record<string, unknown> = {}) => ({
  id, created_at: CREATED, date_purchased: '2026-11-28', description: `Vara ${id}`, enter_amount: 100, split: true, amount: 50,
  fronted_by: 'a', owed_by: 'b', paid: false, pending: false, payment_id: null, note: '', personal_items: [], personal_a: 0, personal_b: 0, ...over,
})
const inboxRow = (n: number, over: Record<string, unknown> = {}) => ({
  id: `r${n}`, user_id: 'me', account_id: 'acc1', date_purchased: '2026-11-28', description: `Köp ${n}`, charge: 100 + n,
  state: 'new', created_at: CREATED, decided_at: null, ...over,
})
const OFFLINE = { sv: 'Ingen anslutning. Ändringen sparades inte i molnet.', en: 'No connection. The change wasn’t saved to the cloud.' }

/** Saves stop working after `count` of them; reads go on. */
function offlineAfter(count: number) {
  let saves = 0
  const { control } = cloud.current
  control.onRpc = (name) => {
    if (!name.startsWith('sync_') || ++saves <= count) return
    control.failing.add(name)
    control.errors[name] = { message: 'Failed to fetch', status: 0 }
  }
}
function online() {
  const { control } = cloud.current
  control.onRpc = null
  control.failing.clear()
  control.errors = {}
}

function renderPage(lang: Lang = 'sv') {
  const router = createMemoryRouter([{ path: '/manadsavslut', element: <Manadsavslut /> }], { initialEntries: ['/manadsavslut'] })
  return render(<LanguageProvider initial={lang}><ConfirmProvider><RouterProvider router={router} /></ConfirmProvider></LanguageProvider>)
}
function textFile(text: string, name: string, type: string) {
  const file = new File([text], name, { type })
  Object.defineProperty(file, 'text', { value: () => Promise.resolve(text) })
  return file
}
const importBackup = (backup: string) => {
  const input = document.querySelector('dialog input[type="file"][accept*="json"]')!
  fireEvent.change(input, { target: { files: [textFile(backup, 'backup.json', 'application/json')] } })
}
const shown = () => Array.from(document.querySelectorAll('table.items-table td.col-desc')).map((td) => td.textContent)
const triage = () => document.querySelector<HTMLTableElement>('table.triage-table')
const cloudItems = () => (cloud.current.tables.monthend_items ?? []).map((row) => row.description)

beforeEach(() => {
  localStorage.clear()
  Object.keys(cloud.current.tables).forEach((table) => delete cloud.current.tables[table])
  online()
  cloud.marks = cloud.failMark = 0
  cloud.current.control.user = { id: 'me' }
  cloud.current.tables.bank_accounts = [{
    id: 'acc1', user_id: 'me', household_id: 'h', display_name: 'Kort', masked_identifier: null, currency: 'SEK', fronted_by: 'a', created_at: CREATED,
  }]
  activateSyncIdentity({ userId: 'me', householdId: 'h' })
})
afterEach(() => { vi.restoreAllMocks(); quarantineSyncIdentity() })

describe('a backup', () => {
  const backup = JSON.stringify({ version: 1, items: [item('i1'), item('i2')], payments: [], settings: { person_a_name: 'Alex', person_b_name: 'Sam' } })

  it.each(['sv', 'en'] as const)('offline: shows the rows that wait on this device and the save error (%s)', async (lang) => {
    renderPage(lang)
    await waitFor(() => expect(cloud.current.tables.bank_accounts).toHaveLength(1))
    offlineAfter(0)
    importBackup(backup)
    expect(await screen.findByText(OFFLINE[lang])).toBeInTheDocument()
    await waitFor(() => expect(shown().sort()).toEqual(['Vara i1', 'Vara i2']))
    expect(cloudItems()).toEqual([])

    online()
    await syncCoordinator.replay()
    expect(cloudItems()).toEqual(['Vara i1', 'Vara i2'])
    importBackup(backup)
    expect(await screen.findByText(lang === 'sv' ? /^Importerade 0/ : /^Imported 0/)).toBeInTheDocument()
    expect(cloudItems()).toHaveLength(2)
  })

  it('on a full device: a save error, and never the browser\'s own text', async () => {
    renderPage('en')
    await screen.findByRole('heading', { name: 'Month-end settlement' })
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new DOMException('exceeded the quota', 'QuotaExceededError') })
    importBackup(backup)
    expect(await screen.findByText('Couldn’t save the change. Try again.')).toBeInTheDocument()
    expect(syncCoordinator.getOutbox()).toEqual([])
  })

  it('keeps the text for a file that is not a backup', async () => {
    renderPage()
    await screen.findByRole('heading', { name: /Importera kontoutdrag/ })
    importBackup('inte json')
    expect(await screen.findByText('That file isn’t valid JSON.')).toBeInTheDocument()
  })
})

describe('a statement', () => {
  const statement = textFile('Datum;Beskrivning;Belopp\n2026-11-28;Fiktiv butik;-120\n2026-11-29;Fiktiv kiosk;-30\n', 'utdrag.csv', 'text/csv')
  async function openStatement(container: HTMLElement) {
    fireEvent.change(container.querySelector('.dropzone input[type="file"], input[type="file"][accept*="csv"]')!, { target: { files: [statement] } })
    await waitFor(() => expect(triage()).not.toBeNull())
  }

  it('offline: the rows are shown as saved here, and can\'t be added once more', async () => {
    const { container } = renderPage()
    await screen.findByRole('heading', { name: /Importera kontoutdrag/ })
    await openStatement(container)
    offlineAfter(0)
    await userEvent.click(screen.getByRole('button', { name: 'Lägg till 2 poster' }))
    expect(await screen.findByText(OFFLINE.sv)).toBeInTheDocument()
    await waitFor(() => expect(shown().sort()).toEqual(['Fiktiv butik', 'Fiktiv kiosk']))
    expect(triage()).toBeNull()

    // The same file again: both rows are recognised.
    await openStatement(container)
    expect(within(triage()!).getAllByText('möjlig dubblett')).toHaveLength(2)

    online()
    await syncCoordinator.replay()
    expect(cloudItems()).toEqual(['Fiktiv butik', 'Fiktiv kiosk'])
  })
})

describe('purchases from the bank', () => {
  const fetchAndAdd = async (count: number) => {
    await userEvent.click(await screen.findByRole('button', { name: 'Hämta nya transaktioner' }))
    await userEvent.click(await screen.findByRole('button', { name: `Lägg till ${count} poster` }))
  }

  it('offline while the rows are saved: they are shown, the inbox is left alone, and a new fetch skips them', async () => {
    cloud.current.tables.bank_inbox = [inboxRow(1), inboxRow(2)]
    renderPage()
    offlineAfter(0)
    await fetchAndAdd(2)
    expect(await screen.findByText(OFFLINE.sv)).toBeInTheDocument()
    await waitFor(() => expect(shown().sort()).toEqual(['Köp 1', 'Köp 2']))
    expect(triage()).toBeNull()
    expect(cloud.marks).toBe(0)

    await userEvent.click(screen.getByRole('button', { name: 'Hämta nya transaktioner' }))
    await waitFor(() => expect(triage()).not.toBeNull())
    expect(within(triage()!).getAllByText('möjlig dubblett')).toHaveLength(2)
  })

  it('an error while the second hundred are marked: those are offered again, already excluded', async () => {
    cloud.current.tables.bank_inbox = Array.from({ length: 150 }, (_, n) => inboxRow(n))
    cloud.failMark = 2
    renderPage()
    await fetchAndAdd(150)
    expect(await screen.findByText('Sparat, men banklistan kunde inte uppdateras')).toBeInTheDocument()
    expect(cloudItems()).toHaveLength(150)
    expect(cloud.current.tables.bank_inbox.filter((row) => row.state === 'imported')).toHaveLength(100)

    online()
    await userEvent.click(screen.getByRole('button', { name: 'Hämta nya transaktioner' }))
    await waitFor(() => expect(triage()?.querySelectorAll('tbody tr')).toHaveLength(50))
    expect(within(triage()!).getAllByText('möjlig dubblett')).toHaveLength(50)
    await userEvent.click(screen.getByRole('button', { name: 'Avfärda alla' }))
    await waitFor(() => expect(cloud.current.tables.bank_inbox.filter((row) => row.state === 'new')).toEqual([]))
    expect(cloudItems()).toHaveLength(150)
  }, 20_000)
})
