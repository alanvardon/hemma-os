// @vitest-environment jsdom
// Plan 213 — everyday deletes have no question but an undo. The store is the real
// one, on an in-memory cloud, so that these tests also see what is sent and what
// the page shows from the device while offline.
import { act, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { createMemoryRouter, RouterProvider } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { LanguageProvider } from '../components/LanguageProvider'
import { ConfirmProvider } from '../components/useConfirm'
import type { Lang } from '../lib/i18n/lang'
import { activateSyncIdentity, syncCoordinator } from '../lib/sync'
import { createSupabaseMock } from '../lib/testSupabaseMock'
import Bolanekoll from './Bolanekoll'
import { choose, chooseAgreement, openFigure, openLedger, openPanel, openPart as openPartPanel, openView } from '../test/bolanekoll'
import { installNativeDialog } from '../test/nativeDialog'

const holder = vi.hoisted(() => ({ current: undefined as unknown as ReturnType<typeof createSupabaseMock> }))
vi.mock('../lib/supabase', () => {
  holder.current = createSupabaseMock()
  return { supabase: holder.current.supabase }
})
vi.mock('../lib/hushallsbudget-store', () => ({ loadBudget: vi.fn(async () => null) }))
vi.mock('../components/ThemeToggle', () => ({ default: () => null }))
vi.mock('@number-flow/react', () => ({ default: ({ value }: { value: number }) => <span>{value}</span> }))
vi.mock('../lib/riksbank', async (importOriginal) => ({
  ...await importOriginal<typeof import('../lib/riksbank')>(),
  fetchPolicyRate: vi.fn().mockRejectedValue(new Error('no network in tests')),
}))
vi.mock('../components/usePersonIdentity', () => ({
  usePersonIdentity: () => ({ personFor: () => null, isMe: () => false, myToolSlot: () => null }),
}))

type Row = Record<string, unknown>
const cloud = () => holder.current
const rows = (table: string): Row[] => cloud().tables[table] ?? []
const ids = (table: string) => rows(table).map((row) => row.id)
const without = (row: Row, ...keys: string[]) => Object.fromEntries(Object.entries(row).filter(([key]) => !keys.includes(key)))

const CREATED = '2026-01-01T10:00:00.000Z'
const TABLES = [
  'mortgage_banks', 'mortgages', 'mortgage_loan_parts', 'mortgage_payments', 'mortgage_rate_periods',
  'mortgage_valuations', 'mortgage_bank_catalog', 'tool_state', 'sync_apply_tool_state',
]
const part = (id: string, over: Row = {}) => ({
  id, created_at: CREATED, label: 'Del ' + id, loan_number: '', start_balance: 1_000_000, start_date: '2026-01-01',
  archived: false, mortgage_id: 'm1', original_balance: 1_000_000, original_date: '2026-01-01', planned_amortization: null,
  planned_amortization_start: null, planned_amortization_end: null, revision: 1, ...over,
})
const payment = (id: string, over: Row = {}) => ({
  id, created_at: `2026-02-01T10:00:00.${id.padStart(3, '0').slice(-3).replace(/\D/g, '1')}Z`, loan_part_id: 'p1', date: '2026-05-31', kind: 'payment',
  description: 'Avi', amount: 5_000, balance_after: null, paid_by: 'joint', source: 'bank.csv', is_insats: false,
  paid_split: null, mortgage_id: null, revision: 2, ...over,
})
const period = (id: string, over: Row = {}) => ({
  id, created_at: CREATED, loan_part_id: 'p1', start_date: '2026-01-01', end_date: null, rate: 3, rate_type: 'rörlig', revision: 1, ...over,
})

/** The extra payment that most tests delete: it changes the debt, the split and the next charge. */
const EXTRA = payment('extra', {
  date: '2026-06-10', kind: 'amortization', is_insats: true, amount: 100_000, balance_after: 890_000,
  paid_by: 'a', paid_split: { a: 70_000, b: 30_000 }, description: 'Bonus', source: 'manual',
})

function seed() {
  const { tables, control } = cloud()
  for (const name of Object.keys(tables)) delete tables[name]
  control.failing.clear()
  setOnline(true)
  Object.assign(tables, {
    mortgage_banks: [{ id: 'b1', created_at: CREATED, label: 'Min bank', revision: 1, year_basis: 360, year_basis_source: 'declared', billing: 'month-end', billing_source: 'declared', charge_basis: 'days', charge_basis_source: 'declared', catalog_id: null }],
    mortgages: [
      { id: 'm0', created_at: '2020-01-01T10:00:00.000Z', bank_id: 'b1', label: 'Gammalt', start_date: '2020-01-01', archived: true, end_date: '2025-12-31', income_surcharge: null, revision: 1 },
      { id: 'm1', created_at: CREATED, bank_id: 'b1', label: 'Bolån', start_date: '2026-01-01', archived: false, end_date: null, income_surcharge: null, revision: 1 },
    ],
    mortgage_loan_parts: [part('p1'), part('p2'), part('p3')],
    mortgage_rate_periods: [
      period('r-a', { end_date: '2026-02-28' }), period('r-b', { start_date: '2026-03-01', end_date: '2026-04-30', rate: 2.5, rate_type: 'bunden' }),
      period('r-c', { start_date: '2026-05-01' }), period('r-2', { loan_part_id: 'p2' }), period('r-3', { loan_part_id: 'p3' }),
    ],
    mortgage_payments: [
      payment('i1', { kind: 'interest', amount: 2_500, balance_after: 990_000 }),
      payment('i2', { kind: 'interest', amount: 2_500, loan_part_id: 'p2', balance_after: 1_000_000 }),
      payment('i3', { kind: 'interest', amount: 2_500, loan_part_id: 'p3', balance_after: 1_000_000 }),
      { ...EXTRA },
      payment('dp-old', { kind: 'down_payment', loan_part_id: null, date: '2020-01-01', amount: 500_000, is_insats: true, paid_by: 'b', mortgage_id: 'm0', source: 'manual' }),
      payment('dp-legacy', { kind: 'down_payment', loan_part_id: null, date: '2019-12-01', amount: 40_000, is_insats: true, paid_by: 'a', mortgage_id: null, source: 'manual' }),
    ],
    mortgage_valuations: [
      { id: 'v1', created_at: CREATED, date: '2026-01-01', value: 4_000_000, note: 'Köp', is_purchase: true, revision: 1 },
      { id: 'v2', created_at: CREATED, date: '2026-05-01', value: 4_400_000, note: '', is_purchase: false, revision: 1 },
    ],
    tool_state: [{ tool: 'bolanekoll-settings', data: { track_contributions: true }, revision: 1 }],
  })
}
function setOnline(online: boolean) {
  const { control } = cloud()
  control.fail = !online
  for (const table of TABLES) {
    if (online) delete control.errors[table]
    else control.errors[table] = { message: 'Failed to fetch', status: 0 }
  }
}

let household = 0
beforeEach(() => installNativeDialog())
beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-06-15T10:00:00') })
  vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} })
  Element.prototype.scrollIntoView = vi.fn()
  localStorage.clear()
  seed()
  activateSyncIdentity({ userId: 'u1', householdId: `h${++household}` })
})
afterEach(() => {
  vi.restoreAllMocks()
  vi.useRealTimers()
})

async function open(lang: Lang = 'sv') {
  const router = createMemoryRouter([{ path: '/', element: <Bolanekoll /> }])
  render(<LanguageProvider initial={lang}><ConfirmProvider><RouterProvider router={router} /></ConfirmProvider></LanguageProvider>)
  await waitFor(() => expect(document.querySelector('[data-current-debt]')).toHaveAttribute('data-current-debt', '2890000'))
  return userEvent.setup({ delay: null })
}

/** Everything the page shows: the debt, the next charge, every list. */
const page = async () => {
  const views: string[] = []
  for (const view of ['overview', 'payments', 'loan'] as const) {
    await openView(view)
    if (view === 'payments') {
      act(() => screen.getByRole('radio', { name: 'Allt' }).click())
      await openLedger()
    }
    views.push(document.querySelector('main')!.textContent!)
  }
  return views.join('\n')
}
const chargeText = () => document.querySelector('.prognos-block')!.textContent!
/** Between the two people, by today's value and by what has been paid in. */
const split = async () => {
  await openView('overview')
  const market = (await openPanel('.own-yours')).textContent!
  return market + (await openFigure('Inbetalt hittills')).textContent!
}
const debt = async () => {
  await openView('overview')
  return Number(document.querySelector('[data-current-debt]')!.getAttribute('data-current-debt'))
}
const undoToast = () => document.querySelector<HTMLElement>('.undo-toast')!
const undoButton = () => within(undoToast()).queryByRole('button', { name: 'Ångra' })
const message = () => document.querySelector('.bk-toast.show')?.textContent ?? null
const question = () => document.querySelector('.confirm-dialog[open]')
const rowWith = (selector: string, text: string) => {
  const row = [...document.querySelectorAll<HTMLElement>(selector)].find((el) => el.textContent!.replace(/\s/g, ' ').includes(text))
  if (!row) throw new Error(`No ${selector} with ${text}`)
  return row
}
const extraRow = () => rowWith('.pay-row', '2026-06-10')
const openDialog = (heading: string) => screen.getByRole('heading', { name: heading, level: 3 }).closest('dialog')!
const press = (user: ReturnType<typeof userEvent.setup>, within_: HTMLElement, name = 'Ta bort') =>
  user.click(within(within_).getByRole('button', { name }))

/** Opens the extra payment from the ledger, and deletes it there. */
async function pressDeleteExtra(user: ReturnType<typeof userEvent.setup>, heading = 'Redigera betalning', name?: string) {
  await openLedger('Extra')
  await user.click(extraRow())
  await press(user, openDialog(heading), name)
}
async function deleteExtra(user: ReturnType<typeof userEvent.setup>) {
  await pressDeleteExtra(user)
  await waitFor(() => expect(undoButton()).toBeInTheDocument())
}

describe('a payment', () => {
  it('is deleted without a question; undo puts everything back under a new id', async () => {
    const user = await open()
    const before = await page()
    const splitBefore = await split()
    await openView('payments')
    const chargeBefore = chargeText()
    await deleteExtra(user)
    expect(question()).toBeNull()
    expect(undoToast()).toHaveTextContent('Betalning borttagen.')
    expect(message()).toBeNull()
    await waitFor(async () => expect(await debt()).toBe(2_990_000))
    expect(await split()).not.toBe(splitBefore)
    await openView('payments')
    expect(chargeText()).toBe(chargeBefore) // what was paid off before doesn't change the amortisation
    expect(ids('mortgage_payments')).not.toContain('extra')

    await user.click(undoButton()!)
    await waitFor(async () => expect(await page()).toBe(before))
    expect(await split()).toBe(splitBefore)
    expect(await debt()).toBe(2_890_000)
    expect(message()).toBe('Ångrat.')
    expect(undoButton()).toBeNull()
    const restored = rows('mortgage_payments').filter((row) => row.description === 'Bonus')
    expect(restored).toHaveLength(1)
    expect(restored[0].id).not.toBe('extra')
    // The agreement is null for the database to fill in from the loan part.
    expect(without(restored[0], 'id', 'revision')).toStrictEqual(without(EXTRA, 'id', 'revision'))
  })

  it('Ctrl+Z undoes it too, but not from a text field', async () => {
    const user = await open()
    await deleteExtra(user)
    await openView('whatif')
    await user.click(screen.getByLabelText('Snittränta i procent'))
    await user.keyboard('{Control>}z{/Control}')
    expect(rows('mortgage_payments')).toHaveLength(5)
    act(() => (document.activeElement as HTMLElement).blur())
    await user.keyboard('{Control>}z{/Control}')
    await waitFor(() => expect(rows('mortgage_payments')).toHaveLength(6))
  })

  it('two quick presses on undo add one row', async () => {
    const user = await open()
    await deleteExtra(user)
    const button = undoButton()!
    act(() => { button.click(); button.click() })
    await waitFor(async () => expect(await debt()).toBe(2_890_000))
    expect(rows('mortgage_payments')).toHaveLength(6)
  })

  it('deleted and undone offline: the page shows it at once, and online there is one row', async () => {
    const user = await open()
    const before = await page()
    setOnline(false)
    await deleteExtra(user)
    expect(undoToast()).toHaveTextContent('Betalning borttagen. Inte sparat i molnet än.')
    await waitFor(async () => expect(await debt()).toBe(2_990_000))
    await user.click(undoButton()!)
    await waitFor(async () => expect(await page()).toBe(before))
    expect(message()).toBe('Ångrat. Inte sparat i molnet än.')
    expect(ids('mortgage_payments')).toContain('extra')
    await user.keyboard('{Control>}z{/Control}')

    setOnline(true)
    await act(() => syncCoordinator.replay())
    expect(syncCoordinator.getOutbox()).toEqual([])
    const restored = rows('mortgage_payments').filter((row) => row.description === 'Bonus')
    expect(restored).toHaveLength(1)
    expect(restored[0].id).not.toBe('extra')
  })

  it('an undo that the device can not store says so, and works when it can', async () => {
    const user = await open()
    await deleteExtra(user)
    await waitFor(async () => expect(await debt()).toBe(2_990_000))
    const full = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new Error('QuotaExceededError') })
    await user.click(undoButton()!)
    await waitFor(() => expect(undoToast()).toHaveTextContent('Kunde inte ångra. Försök igen.'))
    expect(rows('mortgage_payments')).toHaveLength(5)
    full.mockRestore()
    await user.click(undoButton()!)
    await waitFor(async () => expect(await debt()).toBe(2_890_000))
    expect(rows('mortgage_payments')).toHaveLength(6)
  })

  it('a delete that the server refuses keeps the row, says so, and offers no undo', async () => {
    const user = await open()
    rows('mortgage_payments').find((row) => row.id === 'extra')!.revision = 9 // changed on another device
    await pressDeleteExtra(user)
    await waitFor(() => expect(message()).toBe('Ändringen krockade med en nyare version. Ladda om och försök igen.'))
    expect(undoButton()).toBeNull()
    expect(extraRow()).toBeInTheDocument()
    expect(ids('mortgage_payments')).toContain('extra')
    // The dialog stays open, on a phone over the whole bottom of the page.
    expect(document.querySelector('.bk-toast')!.closest('dialog')).toBe(openDialog('Redigera betalning'))
  })

  it('from its own dialog: the dialog closes and the undo can be reached', async () => {
    const user = await open()
    await openLedger('Extra')
    await user.click(extraRow())
    const dialog = openDialog('Redigera betalning')
    await press(user, dialog)
    await waitFor(() => expect(dialog.open).toBe(false))
    expect(question()).toBeNull()
    expect(undoButton()!.closest('dialog')).toBeNull()
    await user.click(undoButton()!)
    await waitFor(async () => expect(await debt()).toBe(2_890_000))
  })

  it('of a closed agreement: the undo is inside the history, which stays open, and the agreement is kept', async () => {
    const user = await open()
    await chooseAgreement('Tidigare avtal')
    await screen.findByRole('dialog', { name: 'Tidigare avtal' })
    const history = openDialog('Tidigare avtal')
    await press(user, history, 'Redigera transaktion')
    await press(user, openDialog('Redigera betalning'))
    await waitFor(() => expect(undoButton()).toBeInTheDocument())
    await waitFor(() => expect(document.querySelectorAll('dialog[open]')).toHaveLength(1))
    expect(question()).toBeNull()
    expect(undoButton()!.closest('dialog')).toBe(history)
    expect(history.open).toBe(true)

    await user.click(undoButton()!)
    await waitFor(() => expect(within(history).getByRole('button', { name: 'Redigera transaktion' })).toBeInTheDocument())
    const restored = rows('mortgage_payments').find((row) => row.amount === 500_000)!
    expect(restored).toMatchObject({ mortgage_id: 'm0', paid_by: 'b', date: '2020-01-01' })
    expect(restored.id).not.toBe('dp-old')
  })

  it('says it in English', async () => {
    const user = await open('en')
    await pressDeleteExtra(user, 'Edit payment', 'Delete')
    await waitFor(() => expect(undoToast()).toHaveTextContent('Payment deleted.'))
    await user.click(within(undoToast()).getByRole('button', { name: 'Undo' }))
    await waitFor(() => expect(message()).toBe('Undone.'))
  })
})

describe('a value', () => {
  it('that is the purchase price comes back as the purchase price', async () => {
    const user = await open()
    const before = await page()
    const [original] = rows('mortgage_valuations').map((row) => ({ ...row }))
    await user.click(rowWith('.value-row', 'Köp'))
    await press(user, openDialog('Redigera bostadens värde'))
    await waitFor(() => expect(undoToast()).toHaveTextContent('Värdering borttagen.'))
    expect(question()).toBeNull()
    await waitFor(async () => expect(await page()).not.toBe(before))
    await user.click(undoButton()!)
    await waitFor(async () => expect(await page()).toBe(before))
    const restored = rows('mortgage_valuations').filter((row) => row.is_purchase)
    expect(restored).toHaveLength(1)
    expect(restored[0].id).not.toBe('v1')
    expect(without(restored[0], 'id')).toStrictEqual(without(original, 'id'))
  })

  it('a refused delete says so inside the dialog, which stays open', async () => {
    const user = await open()
    await openView('loan')
    await user.click(rowWith('.value-row', 'Köp'))
    rows('mortgage_valuations').find((row) => row.id === 'v1')!.revision = 9
    const dialog = openDialog('Redigera bostadens värde')
    await press(user, dialog)
    await waitFor(() => expect(message()).toBe('Ändringen krockade med en nyare version. Ladda om och försök igen.'))
    expect(document.querySelector('.bk-toast')!.closest('dialog')).toBe(dialog)
    expect(dialog.open).toBe(true)
  })

  it('from its own dialog: the dialog closes and the undo can be reached', async () => {
    const user = await open()
    await openView('loan')
    await user.click(rowWith('.value-row', 'Köp'))
    const dialog = openDialog('Redigera bostadens värde')
    await press(user, dialog)
    await waitFor(() => expect(dialog.open).toBe(false))
    expect(undoButton()!.closest('dialog')).toBeNull()
  })
})

describe('a rate period between two others', () => {
  const openPart = async (user: ReturnType<typeof userEvent.setup>) => {
    await openView('loan')
    await press(user, await openPartPanel('p1'), 'Redigera')
    return openDialog('Redigera lånedel')
  }
  const checkPeriods = (original: Row[]) => {
    const now = rows('mortgage_rate_periods')
    expect(now.filter((row) => row.id !== 'r-b' && original.some((o) => o.id === row.id)))
      .toStrictEqual(original.filter((row) => row.id !== 'r-b'))
    const restored = now.filter((row) => row.rate === 2.5)
    expect(restored).toHaveLength(1)
    expect(restored[0].id).not.toBe('r-b')
    expect(without(restored[0], 'id')).toStrictEqual(without(original.find((row) => row.id === 'r-b')!, 'id'))
  }

  it('deleted from the loan part, which stays open: the undo is inside it, and the neighbours are untouched', async () => {
    const user = await open()
    const before = await page()
    const original = rows('mortgage_rate_periods').map((row) => ({ ...row }))
    const dialog = await openPart(user)
    await press(user, rowWith('.rate-list li', '2026-03-01'))
    await waitFor(() => expect(undoToast()).toHaveTextContent('Ränteperiod borttagen.'))
    expect(question()).toBeNull()
    expect(dialog.open).toBe(true)
    expect(undoButton()!.closest('dialog')).toBe(dialog)
    await waitFor(() => expect(dialog.querySelectorAll('.rate-list li')).toHaveLength(2))
    await user.click(undoButton()!)
    await waitFor(() => expect(dialog.querySelectorAll('.rate-list li')).toHaveLength(3))
    checkPeriods(original)
    act(() => within(dialog).getByRole('button', { name: 'Avbryt' }).click())
    expect(await page()).toBe(before)
  })

  it('from its own dialog: the dialog closes and the undo can be reached', async () => {
    const user = await open()
    const original = rows('mortgage_rate_periods').map((row) => ({ ...row }))
    await openPart(user)
    await press(user, rowWith('.rate-list li', '2026-03-01'), 'Redigera')
    const dialog = openDialog('Redigera ränteperiod')
    await press(user, dialog)
    await waitFor(() => expect(dialog.open).toBe(false))
    expect(undoButton()!.closest('dialog')).toBeNull()
    await user.click(undoButton()!)
    await waitFor(() => expect(rows('mortgage_rate_periods')).toHaveLength(5))
    checkPeriods(original)
  })

  it('a refused delete leaves its dialog open', async () => {
    const user = await open()
    await openPart(user)
    await press(user, rowWith('.rate-list li', '2026-03-01'), 'Redigera')
    rows('mortgage_rate_periods').find((row) => row.id === 'r-b')!.revision = 9
    const dialog = openDialog('Redigera ränteperiod')
    await press(user, dialog)
    await waitFor(() => expect(message()).toBe('Ändringen krockade med en nyare version. Ladda om och försök igen.'))
    expect(dialog.open).toBe(true)
    expect(document.querySelector('.bk-toast')!.closest('dialog')).toBe(dialog)
    expect(undoButton()).toBeNull()
  })
})

describe('an approval', () => {
  it('of three parts: undo removes exactly those rows, and they can be approved again', async () => {
    const user = await open()
    const before = await page()
    const original = ids('mortgage_payments')
    const approve = async () => {
      await openView('payments')
      await user.click(screen.getByRole('button', { name: 'Godkänn alla rader' }))
    }
    await approve()
    await waitFor(() => expect(undoToast()).toHaveTextContent(/rader godkända/))
    const added = rows('mortgage_payments').filter((row) => row.source === 'predicted')
    expect(new Set(added.map((row) => row.loan_part_id))).toEqual(new Set(['p1', 'p2', 'p3']))
    await waitFor(async () => expect(await page()).not.toBe(before))

    await user.click(undoButton()!)
    await waitFor(async () => expect(await page()).toBe(before))
    expect(ids('mortgage_payments')).toEqual(original)
    await approve()
    await waitFor(() => expect(rows('mortgage_payments')).toHaveLength(original.length + added.length))
  })

  it('offline: the rows are shown and the charge is not offered again, without an undo', async () => {
    const user = await open()
    setOnline(false)
    await openView('payments')
    const charge = chargeText()
    await user.click(screen.getByRole('button', { name: 'Godkänn alla rader' }))
    await waitFor(() => expect(message()).toBe('Ingen anslutning. Ändringen sparades inte i molnet.'))
    await waitFor(() => expect(chargeText()).not.toBe(charge))
    expect(undoButton()).toBeNull()
    await openLedger()
    expect(document.querySelectorAll('.pay-row .row-flag-predicted').length).toBeGreaterThan(0)
  })
})

describe('a new row', () => {
  const fill = async (user: ReturnType<typeof userEvent.setup>) => {
    await choose('Lägg till', 'Bostadens värde')
    const dialog = await screen.findByRole('dialog', { name: 'Lägg till bostadens värde' })
    const amount = dialog.querySelector<HTMLInputElement>('input[inputmode="decimal"]')!
    await user.clear(amount)
    await user.type(amount, '4500000')
    return within(dialog).getByRole<HTMLButtonElement>('button', { name: 'Spara' })
  }
  const added = () => rows('mortgage_valuations').filter((row) => row.value === 4_500_000)

  it('saved offline closes its form and says where it is; online there is one row', async () => {
    const user = await open()
    const save = await fill(user)
    setOnline(false)
    await user.click(save)
    await waitFor(() => expect(message()).toBe('Värdering sparad. Inte sparat i molnet än.'))
    expect(document.querySelector('dialog[open]')).toBeNull()
    await openView('loan')
    expect(rowWith('.value-row', '4 500 000 kr')).toBeInTheDocument()
    expect(added()).toHaveLength(0)

    setOnline(true)
    await act(() => syncCoordinator.replay())
    expect(syncCoordinator.getOutbox()).toEqual([])
    expect(added()).toHaveLength(1)
  })

  it('two quick presses on Save add one row', async () => {
    const user = await open()
    const save = await fill(user)
    act(() => { save.click(); save.click() })
    await waitFor(() => expect(message()).toBe('Värdering sparad.'))
    expect(added()).toHaveLength(1)
  })
})

describe('another write ends the undo', () => {
  it('restoring a backup', async () => {
    const user = await open()
    await deleteExtra(user)
    const backup = JSON.stringify({ version: 6, valuations: [{ id: 'v9', created_at: CREATED, date: '2026-04-01', value: 4_100_000, note: 'Kopia', is_purchase: false }] })
    const file = new File([backup], 'backup.json', { type: 'application/json' })
    Object.defineProperty(file, 'text', { value: async () => backup })
    await user.upload(document.querySelector<HTMLInputElement>('dialog input[type="file"]')!, file)
    await waitFor(() => expect(ids('mortgage_valuations')).toContain('v9'))
    await waitFor(() => expect(undoButton()).toBeNull())
    act(() => (document.activeElement as HTMLElement).blur())
    await user.keyboard('{Control>}z{/Control}')
    expect(rows('mortgage_payments')).toHaveLength(5)
  })
})

describe('still asks first', () => {
  const answer = async (user: ReturnType<typeof userEvent.setup>, title: string, name: string) => {
    const dialog = await screen.findByRole('dialog', { name: title })
    await press(user, dialog, name)
    return dialog
  }

  it('for a down payment without an agreement; it has no undo', async () => {
    const user = await open()
    await openLedger('Kontantinsats')
    await user.click(rowWith('.pay-row', '2019-12-01'))
    const target = openDialog('Redigera betalning')
    await press(user, target)
    const dialog = await answer(user, 'Ta bort betalningen?', 'Avbryt')
    expect(dialog).toHaveTextContent('Det går inte att ångra.')
    expect(ids('mortgage_payments')).toContain('dp-legacy')

    await press(user, target)
    await answer(user, 'Ta bort betalningen?', 'Ta bort')
    await waitFor(() => expect(ids('mortgage_payments')).not.toContain('dp-legacy'))
    await waitFor(() => expect(message()).toBe('Betalning borttagen.'))
    expect(undoButton()).toBeNull()
  })

  it('for a loan part', async () => {
    const user = await open()
    await openView('loan')
    await press(user, await openPartPanel('p1'), 'Redigera')
    // The rate periods have their own.
    await user.click(within(openDialog('Redigera lånedel')).getAllByRole('button', { name: 'Ta bort' }).find((b) => !b.closest('.rate-list'))!)
    await answer(user, 'Ta bort lånedelen?', 'Avbryt')
    expect(rows('mortgage_loan_parts')).toHaveLength(3)
  })

  it('for all payments', async () => {
    await open()
    await openView('payments')
    await choose('Mer', /^Ta bort alla/)
    await waitFor(() => expect(question()).toBeInTheDocument())
    expect(rows('mortgage_payments')).toHaveLength(6)
  })
})
