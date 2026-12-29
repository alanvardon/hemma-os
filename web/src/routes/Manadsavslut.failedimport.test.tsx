// @vitest-environment jsdom
// Plan 204: an import that stops half-way. The page and both stores are real, on
// the in-memory Supabase, so what is shown is what this device has kept.
import { act, fireEvent, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { activateSyncIdentity, quarantineSyncIdentity, syncCoordinator } from '../lib/sync'
import type { createSupabaseMock } from '../lib/testSupabaseMock'
import { fresh, hoursAgo, importFile, openSorting, pairs, press, renderMonthEnd, renderSorting, review, sortAs, status, takeBack } from '../test/monthEnd'

vi.mock('@number-flow/react', () => import('../test/numberFlow'))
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

function textFile(text: string, name: string, type: string) {
  const file = new File([text], name, { type })
  Object.defineProperty(file, 'text', { value: () => Promise.resolve(text) })
  return file
}
const importBackup = (backup: string) => {
  const input = document.querySelector('dialog input[type="file"][accept*="json"]')!
  fireEvent.change(input, { target: { files: [textFile(backup, 'backup.json', 'application/json')] } })
}
const shown = () => [...document.querySelectorAll('.lines li:not([inert]) .line-text b')].map((name) => name.textContent)
const states = () => cloud.current.tables.bank_inbox.map((row) => row.state)
const cloudItems = () => (cloud.current.tables.monthend_items ?? []).map((row) => row.description)

beforeEach(() => {
  localStorage.clear()
  Object.keys(cloud.current.tables).forEach((table) => delete cloud.current.tables[table])
  online()
  cloud.marks = cloud.failMark = 0
  cloud.current.control.user = { id: 'me' }
  cloud.current.tables.bank_accounts = [{
    id: 'acc1', user_id: 'me', household_id: 'h', display_name: 'Kort', masked_identifier: null, currency: 'SEK', fronted_by: 'a', created_at: CREATED, last_sync_at: hoursAgo(1),
  }]
  activateSyncIdentity({ userId: 'me', householdId: 'h' })
})
afterEach(() => { vi.restoreAllMocks(); quarantineSyncIdentity() })

describe('a backup', () => {
  const backup = JSON.stringify({ version: 1, items: [item('i1'), item('i2')], payments: [], settings: { person_a_name: 'Alex', person_b_name: 'Sam' } })

  it.each(['sv', 'en'] as const)('offline: shows the rows that wait on this device and the save error (%s)', async (lang) => {
    renderMonthEnd('purchases', lang)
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
    renderMonthEnd('month', 'en')
    await screen.findByRole('link', { name: 'Month' })
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new DOMException('exceeded the quota', 'QuotaExceededError') })
    importBackup(backup)
    expect(await screen.findByText('Couldn’t save the change. Try again.')).toBeInTheDocument()
    expect(syncCoordinator.getOutbox()).toEqual([])
  })

  it('keeps the text for a file that is not a backup', async () => {
    renderMonthEnd()
    await screen.findByRole('link', { name: 'Månaden' })
    importBackup('inte json')
    expect(await screen.findByText('That file isn’t valid JSON.')).toBeInTheDocument()
  })
})

describe('a statement', () => {
  const statement = textFile('Datum;Beskrivning;Belopp\n2026-11-28;Fiktiv butik;-120\n2026-11-29;Fiktiv kiosk;-30\n', 'utdrag.csv', 'text/csv')
  async function openStatement() {
    await importFile(statement)
    await waitFor(() => expect(review()).not.toBeNull())
  }

  it('offline: the rows are shown as saved here, and can\'t be added once more', async () => {
    renderMonthEnd('purchases')
    await openStatement()
    offlineAfter(0)
    await press('Lägg till 2 poster')
    expect(await screen.findByText(OFFLINE.sv)).toBeInTheDocument()
    await waitFor(() => expect(review()).toBeNull())
    act(() => screen.getByRole('link', { name: 'Köp' }).click())
    await waitFor(() => expect(shown().sort()).toEqual(['Fiktiv butik', 'Fiktiv kiosk']))

    // The same file again: both rows are recognised.
    await openStatement()
    expect(within(review()!).getAllByText('möjlig dubblett')).toHaveLength(2)

    online()
    await syncCoordinator.replay()
    expect(cloudItems()).toEqual(['Fiktiv butik', 'Fiktiv kiosk'])
  })
})

describe('purchases from the bank', () => {
  it('offline while one is saved: it is shown, its row is left alone, and it is marked once it is in the cloud', async () => {
    cloud.current.tables.bank_inbox = [inboxRow(1), inboxRow(2)]
    const first = await renderSorting()
    await waitFor(() => expect(fresh()).toHaveLength(2))
    offlineAfter(0)
    await sortAs('Köp 1', 'Dela lika')
    expect(await screen.findByText(OFFLINE.sv)).toBeInTheDocument()
    await waitFor(() => expect(fresh()).toEqual(['Köp 2']))
    expect(pairs()).toEqual([])
    expect(states()).toEqual(['new', 'new'])
    first.unmount()

    online()
    await syncCoordinator.replay()
    expect(cloudItems()).toEqual(['Köp 1'])
    renderMonthEnd()
    await waitFor(() => expect(states()).toEqual(['imported', 'new']))
    await openSorting()
    expect(fresh()).toEqual(['Köp 2'])
    expect(cloudItems()).toHaveLength(1)
  })

  it('an error while the second hundred are marked: all are saved once, and the rest are marked on the next visit', async () => {
    // Sorted in October, so all of them have a suggestion.
    cloud.current.tables.monthend_items = [item('old', { description: 'Fiktivt kafé', date_purchased: '2026-10-01', enter_amount: 1 })]
    cloud.current.tables.bank_inbox = Array.from({ length: 150 }, (_, n) => inboxRow(n, { description: 'Fiktivt kafé' }))
    cloud.failMark = 2
    const first = await renderSorting()
    await press('Som förra gången för alla 150 kända butiker')
    expect(await screen.findByText('Sparat, men banklistan kunde inte uppdateras')).toBeInTheDocument()
    expect(cloudItems()).toHaveLength(151)
    expect(states().filter((state) => state === 'imported')).toHaveLength(100)
    expect(fresh()).toEqual([])
    first.unmount()

    online()
    renderMonthEnd()
    await waitFor(() => expect(states().filter((state) => state === 'new')).toEqual([]))
    expect(cloudItems()).toHaveLength(151)
    await waitFor(() => expect(status()).toBe('Appen ser inte just nu om den andra har sorterat allt.'))
  }, 20_000)

  it('undo takes the item out of the cloud and makes the row undecided again', async () => {
    cloud.current.tables.bank_inbox = [inboxRow(1), inboxRow(2)]
    await renderSorting()
    await sortAs('Köp 1', 'Dela lika')
    await waitFor(() => expect(states()).toEqual(['imported', 'new']))
    await takeBack()
    await waitFor(() => expect(fresh()).toHaveLength(2))
    expect(states()).toEqual(['new', 'new'])
    expect(cloudItems()).toEqual([])
  })
})
