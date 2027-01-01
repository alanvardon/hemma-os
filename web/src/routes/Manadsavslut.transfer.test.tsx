// @vitest-environment jsdom
// The transfer of a settlement: who can say that it is made, that it is only said once the
// database has it, and that a failure is told.
import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { usePersonIdentity } from '../components/usePersonIdentity'
import { defaultSettings, makeItem, type Item, type Payment } from '../lib/manadsavslut'
import * as Store from '../lib/manadsavslut-store'
import type { SettlementConfirmation } from '../lib/settlement-transfer'
import * as Transfers from '../lib/settlement-transfer-store'
import { cloudResult, openStep, press, renderMonthEnd } from '../test/monthEnd'
import { installNativeDialog } from '../test/nativeDialog'
import { identityView } from '../test/salaries'

vi.mock('../lib/manadsavslut-store')
vi.mock('@number-flow/react', () => import('../test/numberFlow'))
vi.mock('../components/usePersonIdentity')
vi.mock('../lib/settlement-transfer-store', async (original) => ({
  SettlementTransferError: (await original<typeof Transfers>()).SettlementTransferError, list: vi.fn(), confirm: vi.fn(), undo: vi.fn(), remind: vi.fn(),
}))

const AT = '2026-12-02T09:00:00Z'
const settings = { ...defaultSettings(), person_a_name: 'Alex', person_b_name: 'Sam' }
const purchase = (id: string, date: string, over: Partial<Item> = {}) =>
  ({ ...makeItem({ date_purchased: date, description: 'Fiktiv mat', enter_amount: 140.5, fronted_by: 'a' }), id, created_at: AT, ...over }) as Item
/** Sam pays Alex 70,25 kr. */
const payment: Payment = { id: 'p1', created_at: AT, from_person: 'b', to_person: 'a', amount: 70.25, item_ids: ['i1'], period_label: 'November 2026', note: '' }
const refusal = (code: string) => new Transfers.SettlementTransferError('no', code)
const mark = () => screen.queryByRole('button', { name: 'Markera som överförd' })
const box = () => document.querySelector<HTMLElement>('.ma-transfer')
const toast = async (text: string) => waitFor(() => expect(document.querySelector('.bk-toast')).toHaveTextContent(text))

/** What the database has. */
let rows: SettlementConfirmation[]
const waiting: SettlementConfirmation = { payment_id: 'p1', requested_at: AT, confirmed: null }
const made = (amount: number): SettlementConfirmation => ({ ...waiting, confirmed: { at: '2026-12-03T09:00:00Z', from: 'b', amount } })

let restore: () => void
afterEach(() => { vi.useRealTimers(); restore() })
beforeEach(() => {
  vi.clearAllMocks()
  restore = installNativeDialog()
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(new Date('2026-12-03T10:00:00+01:00'))
  rows = [waiting]
  vi.mocked(usePersonIdentity).mockReturnValue(identityView('b'))
  vi.mocked(Store.cachedSnapshot).mockReturnValue({ items: [], payments: [], settings })
  vi.mocked(Store.listItemsDetailed).mockImplementation(async () => cloudResult([purchase('i1', '2026-11-20', { paid: true, payment_id: 'p1' })]))
  vi.mocked(Store.listPayments).mockImplementation(async () => [payment])
  vi.mocked(Store.getSettings).mockResolvedValue(settings)
  vi.mocked(Transfers.list).mockImplementation(async () => new Map(rows.map((row) => [row.payment_id, row])))
  vi.mocked(Transfers.confirm).mockImplementation(async (_id, _from, amount) => { rows = [made(amount)] })
  vi.mocked(Transfers.undo).mockImplementation(async () => { rows = [waiting] })
  vi.mocked(Transfers.remind).mockResolvedValue('queued')
})

describe('the one who pays', () => {
  it('says that it is made, to the öre, and takes it back', async () => {
    renderMonthEnd()
    await press('Markera som överförd')
    expect(Transfers.confirm).toHaveBeenCalledWith('p1', 'b', 70.25)
    await waitFor(() => expect(box()).toHaveTextContent('Överfört 3 dec'))
    expect(mark()).toBeNull()
    await userEvent.click(within(box()!).getByRole('button', { name: 'Ångra bekräftelse' }))
    await userEvent.click(within(await screen.findByRole('dialog', { name: 'Ångra bekräftelsen?' })).getByRole('button', { name: 'Ångra bekräftelse' }))
    await waitFor(() => expect(mark()).toBeInTheDocument())
    expect(Transfers.undo).toHaveBeenCalledWith('p1')
  })
  it('a failure is told, and nothing is said to be made', async () => {
    vi.mocked(Transfers.confirm).mockRejectedValue(new Error('offline'))
    renderMonthEnd()
    await press('Markera som överförd')
    await toast('Kunde inte bekräfta — försök igen.')
    expect(mark()).toBeEnabled()
    expect(screen.queryByText(/^Överfört/)).toBeNull()
  })
  it('when the figure has changed since it was seen, it is read again', async () => {
    vi.mocked(Transfers.confirm).mockRejectedValue(refusal('40001'))
    renderMonthEnd()
    await screen.findByRole('button', { name: 'Markera som överförd' })
    const before = vi.mocked(Store.listPayments).mock.calls.length
    await press('Markera som överförd')
    await toast('Beloppet har ändrats')
    expect(vi.mocked(Store.listPayments).mock.calls.length).toBeGreaterThan(before)
  })
  it('another figure than the one confirmed has to be confirmed again', async () => {
    rows = [made(60)]
    renderMonthEnd()
    await press('Bekräfta nytt belopp')
    expect(Transfers.confirm).toHaveBeenCalledWith('p1', 'b', 70.25)
  })
  it('gets the email again', async () => {
    renderMonthEnd()
    await press('Skicka bekräftelsemejlet igen')
    await toast('Bekräftelsemejlet skickas till dig')
  })
  it('one from before this could be said: only the button', async () => {
    rows = []
    renderMonthEnd()
    await waitFor(() => expect(mark()).toBeInTheDocument())
    expect(box()).not.toHaveTextContent('Väntar')
  })
})

describe('the other one', () => {
  beforeEach(() => { vi.mocked(usePersonIdentity).mockReturnValue(identityView('a')) })
  it('sees that it waits and can remind, but not say that it is made', async () => {
    renderMonthEnd()
    await press('Påminn Sam om överföringen')
    expect(box()).toHaveTextContent('Väntar på överföring')
    expect(mark()).toBeNull()
    await toast('Sam får en påminnelse')
  })
  it('sees that it is made, without a way to undo it', async () => {
    rows = [made(70.25)]
    renderMonthEnd()
    await waitFor(() => expect(box()).toHaveTextContent('Överfört 3 dec'))
    expect(within(box()!).queryByRole('button')).toBeNull()
  })
  it('says it for somebody without an account, who gets no email', async () => {
    vi.mocked(usePersonIdentity).mockReturnValue(identityView('a', null))
    renderMonthEnd()
    await waitFor(() => expect(mark()).toBeInTheDocument())
    expect(screen.queryByRole('button', { name: /Påminn|bekräftelsemejlet/ })).toBeNull()
  })
})

it('nothing is said when it could not be read', async () => {
  vi.mocked(Transfers.list).mockRejectedValue(new Error('offline'))
  renderMonthEnd()
  await screen.findByRole('heading', { name: 'November är uppgjord' })
  await waitFor(() => expect(Transfers.list).toHaveBeenCalled())
  expect(box()).toBeNull()
})

it('opening a month again says that the mark goes too', async () => {
  rows = [made(70.25)]
  renderMonthEnd()
  await waitFor(() => expect(box()).toHaveTextContent('Överfört'))
  await press('Visa eller öppna igen')
  const panel = document.querySelector<HTMLElement>('dialog.ma-dialog[open]')!
  expect(panel).toHaveTextContent('Överfört 3 dec')
  await userEvent.click(within(panel).getByRole('button', { name: 'Öppna uppgörelsen igen' }))
  expect(await screen.findByText(/Överföringen är markerad som gjord/)).toBeInTheDocument()
})

describe('what a settlement is called', () => {
  const settledAs = async (label: string) => waitFor(() => expect(Store.settle).toHaveBeenCalledWith(expect.objectContaining({ period_label: label })))
  beforeEach(() => {
    vi.mocked(Store.listPayments).mockResolvedValue([])
    vi.mocked(Store.settle).mockRejectedValue(new Error('offline'))
  })
  it('with several months: the one that ended last, here one without a purchase', async () => {
    vi.mocked(Store.listItemsDetailed).mockResolvedValue(cloudResult([purchase('i1', '2026-09-20'), purchase('i2', '2026-10-20')]))
    renderMonthEnd()
    await openStep('Gör upp')
    await userEvent.click(await screen.findByRole('radio', { name: 'Allt som är öppet' }))
    await openStep('Gör upp')
    await press(/^Gör upp (?!$)/)
    await settledAs('November 2026')
  })
  it('one older month: that month, not the one it is now', async () => {
    vi.mocked(Store.listItemsDetailed).mockResolvedValue(cloudResult([purchase('i1', '2026-09-20')]))
    renderMonthEnd()
    await openStep('Gör upp')
    await press('Gör upp september')
    await settledAs('September 2026')
  })
})
