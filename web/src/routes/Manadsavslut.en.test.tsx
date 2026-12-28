// @vitest-environment jsdom
// Plan 159 Stage 3 — Månadsavslut in English and Swedish. The settlement
// direction wording follows the owed_by = debtor model: the DEBTOR is named
// first ("X owes Y" / "X är skyldig Y"), and the net-transfer line "X → Y"
// runs debtor → creditor. Both languages must say the same thing.
import { screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { defaultSettings, type Item, type Payment } from '../lib/manadsavslut'
import * as Store from '../lib/manadsavslut-store'
import { usePersonIdentity } from '../components/usePersonIdentity'
import type { PersonIdentityView } from '../components/usePersonIdentity'
import { renderMonthEnd } from '../test/monthEnd'

vi.mock('../lib/manadsavslut-store')
vi.mock('@number-flow/react', () => import('../test/numberFlow'))
vi.mock('../components/usePersonIdentity')

const PA = { id: 'p-a', slot: 'a' as const, display_name: 'Alex', assigned_email: null }
const PB = { id: 'p-b', slot: 'b' as const, display_name: 'Sam', assigned_email: null }
const identity: PersonIdentityView = {
  status: 'ready', identity: null, configured: true, people: [PA, PB], myPerson: PA,
  personFor: (tool, s) => (tool === 'manadsavslut' ? (s === 'a' ? PA : PB) : null),
  isMe: () => false, myToolSlot: (tool) => (tool === 'manadsavslut' ? 'a' : null), refresh: async () => {},
}
const settings = { ...defaultSettings(), person_a_name: 'Alex', person_b_name: 'Sam' }

// Alex's card paid 240; split 50/50, so Sam (the debtor) owes Alex 120.
const openItem: Item = {
  id: 'it-1', created_at: '2026-07-17T10:00:00.000Z', date_purchased: '2026-07-16',
  description: 'Fiktiv mat', enter_amount: 240, split: true, amount: 120,
  fronted_by: 'a', owed_by: 'b', paid: false, pending: false, payment_id: null,
  note: '', personal_items: [], personal_a: 0, personal_b: 0, source: 'manual',
}
const settledItem: Item = { ...openItem, id: 'it-2', description: '(no description)', paid: true, payment_id: 'pay-1' }
const payment: Payment = {
  id: 'pay-1', created_at: '2026-06-30T10:00:00.000Z', period_label: 'Juni 2026', note: '',
  from_person: 'b', to_person: 'a', amount: 120, item_ids: ['it-2'],
} as Payment

const openDialog = () => Array.from(document.querySelectorAll('dialog.ma-dialog')).find(d => d.hasAttribute('open')) as HTMLElement

beforeEach(() => {
  vi.clearAllMocks()
  vi.mocked(usePersonIdentity).mockReturnValue(identity)
  vi.mocked(Store.cachedSnapshot).mockReturnValue({ items: [], payments: [], settings })
  vi.mocked(Store.listItemsDetailed).mockResolvedValue({
    rows: [openItem, settledItem], source: 'cloud', degraded: false, rejectedRowCount: 0,
    diagnostics: [], allCloudRowsRejected: false,
  })
  vi.mocked(Store.listPayments).mockResolvedValue([payment])
  vi.mocked(Store.getSettings).mockResolvedValue(settings)
})

describe('Månadsavslut language', () => {
  const words = () => document.querySelector('.ma-root')!.textContent ?? ''
  const SWEDISH = ['Importera', 'Köp', 'Utgifter', 'Så funkar', 'är skyldig', 'Gör upp', 'betalade', 'betalar', 'Räknas', 'Delas']
  const ENGLISH = ['Import a', 'Purchases', 'Spending', 'How it', 'owes', 'Settle', 'paid', 'Split', 'Not counted']

  it('reads as English with the debtor first: Sam owes Alex 120', async () => {
    renderMonthEnd('settle', 'en')
    expect(await screen.findByText(/^Sam owes Alex for [A-Z][a-z]+$/, { selector: '.balance-label' })).toBeInTheDocument()
    expect(document.querySelector('.balance-amount')).toHaveTextContent('120 kr')
    expect(screen.getByRole('button', { name: 'Settle July' })).toBeInTheDocument()
    expect(screen.getByText('Sam owes for what Alex paid')).toBeInTheDocument()
    expect(screen.getByRole('heading', { name: 'Settled months' })).toBeInTheDocument()
    // The settled transfer runs debtor → creditor as well.
    expect(screen.getByRole('button', { name: /Juni 2026.*Sam paid Alex/ })).toBeInTheDocument()
    expect(document.title).toBe('Month-end settlement — Hemma·OS')
  })

  it('reads as Swedish with the same direction: Sam är skyldig Alex', async () => {
    renderMonthEnd('settle', 'sv')
    expect(await screen.findByText(/^Sam är skyldig Alex för [a-z]+$/, { selector: '.balance-label' })).toBeInTheDocument()
    expect(screen.getByText('Sam är skyldig för det Alex har betalat')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /Juni 2026.*Sam betalade Alex/ })).toBeInTheDocument()
    expect(document.title).toBe('Månadsavslut — Hemma·OS')
  })

  it.each(['settle', 'sort', 'purchases', 'spending'] as const)('has no word of the other language: %s', async (view) => {
    for (const [lang, others] of [['en', SWEDISH], ['sv', ENGLISH]] as const) {
      const { unmount } = renderMonthEnd(view, lang)
      await screen.findByRole('link', { name: lang === 'en' ? /^To sort/ : /^Att sortera/ })
      expect(words().length).toBeGreaterThan(200)
      for (const word of others) expect(words()).not.toContain(word)
      unmount()
    }
  })

  it('opens the item dialog in English and states the debt direction in the hint', async () => {
    renderMonthEnd('settle', 'en')
    const user = userEvent.setup()
    await user.click(await screen.findByRole('button', { name: 'Add' }))
    await user.click(await screen.findByRole('menuitem', { name: 'Purchase' }))
    const dialog = within(openDialog())
    expect(dialog.getByRole('heading', { name: 'Add item' })).toBeInTheDocument()
    await user.type(dialog.getByLabelText('Charge — minus for a refund'), '100')
    // Alex (the payer) fronted the charge, so Sam will owe half.
    expect(dialog.getByText('Sam will owe 50 kr (half of 100 kr)', { selector: '.form-hint' })).toBeInTheDocument()
    await user.clear(dialog.getByLabelText('Charge — minus for a refund'))
    await user.type(dialog.getByLabelText('Charge — minus for a refund'), '-100')
    expect(dialog.getByText('Sam is credited 50 kr (half of 100 kr)', { selector: '.form-hint' })).toBeInTheDocument()
  })

  it('opens the item dialog in Swedish with the same direction', async () => {
    renderMonthEnd('settle', 'sv')
    const user = userEvent.setup()
    await user.click(await screen.findByRole('button', { name: 'Lägg till' }))
    await user.click(await screen.findByRole('menuitem', { name: 'Köp' }))
    const dialog = within(openDialog())
    await user.type(dialog.getByLabelText('Debiterat belopp — minus för en återbetalning'), '100')
    expect(dialog.getByText('Sam blir skyldig 50 kr (hälften av 100 kr)', { selector: '.form-hint' })).toBeInTheDocument()
  })

  it('settle panel states the transfer debtor → creditor in both languages', async () => {
    for (const [lang, what, text] of [['en', 'What do you want to settle?', /^Sam sends this to Alex/], ['sv', 'Vad vill ni göra upp?', /^Sam skickar det här till Alex/]] as const) {
      const { unmount } = renderMonthEnd('settle', lang)
      await userEvent.click(await screen.findByText(lang === 'en' ? /^Settle/ : /^Gör upp/, { selector: '.balance-settle' }))
      const dialog = within(openDialog())
      expect(dialog.getByLabelText(what)).toHaveDisplayValue(lang === 'en' ? /^July 2026/ : /^juli 2026/i)
      expect(dialog.getByText(text)).toBeInTheDocument()
      expect(openDialog().querySelector('.ma-send > p')).toHaveTextContent(lang === 'en' ? 'Sam→Alex (you)' : 'Sam→Alex (du)')
      expect(openDialog().querySelector('.settle-amount')).toHaveTextContent('120 kr')
      unmount()
    }
  })
})
