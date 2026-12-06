// @vitest-environment jsdom
// Plan 159 Stage 3 — Månadsavslut in English and Swedish. The settlement
// direction wording follows the owed_by = debtor model: the DEBTOR is named
// first ("X owes Y" / "X är skyldig Y"), and the net-transfer line "X → Y"
// runs debtor → creditor. Both languages must say the same thing.
import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { createMemoryRouter, RouterProvider } from 'react-router-dom'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { defaultSettings, type Item, type Payment } from '../lib/manadsavslut'
import * as Store from '../lib/manadsavslut-store'
import { usePersonIdentity } from '../components/usePersonIdentity'
import type { PersonIdentityView } from '../components/usePersonIdentity'
import { LanguageProvider } from '../components/LanguageProvider'
import type { Lang } from '../lib/i18n/lang'
import { ConfirmProvider } from '../components/useConfirm'
import Manadsavslut from './Manadsavslut'

vi.mock('../lib/manadsavslut-store')
// NumberFlow's custom element is not implemented in jsdom; keep the figure as text.
vi.mock('../components/AnimatedNumber', async (importActual) => {
  const actual = await importActual<typeof import('../components/AnimatedNumber')>()
  return { ...actual, Money: ({ value }: { value: number }) => <strong>{String(value)}</strong> }
})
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

function renderRoute(lang: Lang) {
  const router = createMemoryRouter([
    { path: '/manadsavslut', element: <Manadsavslut /> },
    { path: '/', element: <div>Home</div> },
  ], { initialEntries: ['/manadsavslut'] })
  return render(<LanguageProvider initial={lang}><ConfirmProvider><RouterProvider router={router} /></ConfirmProvider></LanguageProvider>)
}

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
  it('reads as English with the debtor first: Sam owes Alex 120', async () => {
    renderRoute('en')
    expect(await screen.findByText('Sam owes Alex (you)', { selector: '.balance-label' })).toBeInTheDocument()
    expect(screen.getByText('Settle up', { selector: '.balance-settle' })).toBeInTheDocument()
    expect(screen.getByRole('heading', { name: 'Import a statement' })).toBeInTheDocument()
    expect(screen.getByRole('heading', { name: 'Items' })).toBeInTheDocument()
    expect(screen.getByRole('heading', { name: 'Insights' })).toBeInTheDocument()
    expect(screen.getByRole('heading', { name: 'History' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Settings' })).toBeInTheDocument()
    expect(document.title).toBe('Month-end settlement — Hemma·OS')
    // Net transfer line: debtor → creditor, in history.
    expect(screen.getByText(/Sam → Alex \(you\)/)).toBeInTheDocument()
    const text = document.body.textContent ?? ''
    for (const swedish of ['Importera', 'Poster', 'Insikter', 'Tidigare', 'är skyldig', 'Gör upp', 'Betalad av']) {
      expect(text).not.toContain(swedish)
    }
  })

  it('reads as Swedish with the same direction: Sam är skyldig Alex', async () => {
    renderRoute('sv')
    expect(await screen.findByText('Sam är skyldig Alex (du)', { selector: '.balance-label' })).toBeInTheDocument()
    expect(screen.getByText('Gör upp', { selector: '.balance-settle' })).toBeInTheDocument()
    expect(screen.getByRole('heading', { name: 'Importera kontoutdrag' })).toBeInTheDocument()
    expect(screen.getByRole('heading', { name: 'Tidigare avslut' })).toBeInTheDocument()
    expect(screen.getByText(/Sam → Alex \(du\)/)).toBeInTheDocument()
    expect(document.title).toBe('Månadsavslut — Hemma·OS')
    const text = document.body.textContent ?? ''
    for (const english of ['Import a statement', 'Items', 'Insights', 'History', 'owes', 'Settle up']) {
      expect(text).not.toContain(english)
    }
  })

  it('opens the item dialog in English and states the debt direction in the hint', async () => {
    renderRoute('en')
    const user = userEvent.setup()
    await user.click(await screen.findByRole('button', { name: '+ Add item' }))
    const dialog = within(openDialog())
    expect(dialog.getByText('Add item', { selector: '.dialog-title' })).toBeInTheDocument()
    await user.type(dialog.getByLabelText('Charge — minus for a refund'), '100')
    // Alex (the payer) fronted the charge, so Sam will owe half.
    expect(dialog.getByText('Sam will owe 50 kr (half of 100 kr)', { selector: '.form-hint' })).toBeInTheDocument()
    await user.clear(dialog.getByLabelText('Charge — minus for a refund'))
    await user.type(dialog.getByLabelText('Charge — minus for a refund'), '-100')
    expect(dialog.getByText('Sam is credited 50 kr (half of 100 kr)', { selector: '.form-hint' })).toBeInTheDocument()
  })

  it('opens the item dialog in Swedish with the same direction', async () => {
    renderRoute('sv')
    const user = userEvent.setup()
    await user.click(await screen.findByRole('button', { name: '+ Lägg till post' }))
    const dialog = within(openDialog())
    await user.type(dialog.getByLabelText('Debiterat belopp — minus för en återbetalning'), '100')
    expect(dialog.getByText('Sam blir skyldig 50 kr (hälften av 100 kr)', { selector: '.form-hint' })).toBeInTheDocument()
  })

  it('settle dialog states the transfer debtor → creditor in both languages', async () => {
    for (const [lang, settle, even] of [['en', 'Settle up', 'Settle which month?'], ['sv', 'Gör upp', 'Vilken månad ska göras upp?']] as const) {
      const { unmount } = renderRoute(lang)
      const user = userEvent.setup()
      await user.click(await screen.findByText(settle, { selector: '.balance-settle' }))
      const dialog = within(openDialog())
      expect(dialog.getByText(even)).toBeInTheDocument()
      expect(dialog.getByText(/Sam → Alex/, { selector: '.settle-line' })).toBeInTheDocument()
      unmount()
    }
  })
})
