// @vitest-environment jsdom
// Plan 172, Stage 4 — Löner's transfer confirmation (display state, D8).
// Per AGENTS.md ("Writes, failures, and cache/cloud disagreement"): a failed
// confirm/undo must be SEEN (a toast) and the previous status must stay; a
// confirm that races an edit (40001) reloads and says so; and confirm/undo
// never change a kronor figure on the page.
import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { createMemoryRouter, RouterProvider } from 'react-router-dom'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { buildSubmission, defaultState } from '../lib/hushallsbudget'
import type { SalarySubmission } from '../lib/hushallsbudget'
import type { SalaryTransferConfirmation } from '../lib/loner'
import * as budgetStore from '../lib/hushallsbudget-store'
import * as salaryStore from '../lib/salary-store'
import * as draftsStore from '../lib/salary-drafts-store'
import * as emailStore from '../lib/salary-email-store'
import * as settingsStore from '../lib/salary-reminder-settings-store'
import * as transferStore from '../lib/salary-transfer-store'
import { usePersonIdentity } from '../components/usePersonIdentity'
import type { PersonIdentityView } from '../components/usePersonIdentity'
import Loner from './Loner'
import { currentMonth } from './loner-labels'
import { m as lonerMessages } from './Loner.messages'

vi.mock('../lib/hushallsbudget-store')
vi.mock('../lib/salary-store')
vi.mock('../lib/salary-drafts-store', async (importActual) => {
  const actual = await importActual<typeof import('../lib/salary-drafts-store')>()
  return { ...actual, listDrafts: vi.fn(), saveHalf: vi.fn(), discardDrafts: vi.fn() }
})
vi.mock('../lib/salary-reminder-settings-store')
vi.mock('../lib/salary-email-store')
vi.mock('../lib/salary-transfer-store', async (importActual) => {
  const actual = await importActual<typeof import('../lib/salary-transfer-store')>()
  return { ...actual, list: vi.fn(), confirm: vi.fn(), undo: vi.fn(), resendEmail: vi.fn() }
})
vi.mock('../components/usePersonIdentity')
const confirmDialog = vi.hoisted(() => vi.fn())
vi.mock('../components/useConfirm', () => ({ useConfirm: () => confirmDialog }))

const THIS_MONTH = currentMonth()
const CONFIRMED_AT = '2026-11-27T09:00:00.000Z'

function person(slot: 'a' | 'b', name: string, assigned: string | null) {
  return { id: `p-${slot}`, slot, display_name: name, assigned_email: assigned }
}
function identityView(mine: 'a' | 'b'): PersonIdentityView {
  const PA = person('a', 'Alex', 'alex@example.com')
  const PB = person('b', 'Sam', 'sam@example.com')
  const me = mine === 'a' ? PA : PB
  return {
    status: 'ready',
    identity: { householdId: 'h1', myPersonId: me.id, myProfileName: null, people: [PA, PB] },
    configured: true, people: [PA, PB], myPerson: me,
    personFor: () => null, isMe: () => false, myToolSlot: () => null, refresh: async () => {},
  }
}

// A 39 700, B 31 200 → Alex pays Sam 4 250; each takes home 35 450.
function row(overrides: Partial<SalarySubmission> = {}): SalarySubmission {
  return {
    ...buildSubmission({
      month: THIS_MONTH,
      incomesA: [{ label: 'Lön', amount: 38450 }, { label: 'Barnbidrag', amount: 1250 }],
      incomesB: [{ label: 'Lön', amount: 31200 }],
      personAName: 'Alex', personBName: 'Sam',
    }),
    id: 'sub-1', created_at: '2026-09-01T10:00:00.000Z', updated_at: '2026-09-01T10:00:00.000Z',
    ...overrides,
  }
}

const requested: SalaryTransferConfirmation = {
  submission_id: 'sub-1', requested_at: '2026-11-25T08:00:00Z', confirmed_at: null,
  confirmed_from: null, confirmed_amount: null, confirmed_via: null,
}
const confirmedAs = (amount: number): SalaryTransferConfirmation => ({
  ...requested, confirmed_at: CONFIRMED_AT, confirmed_from: 'a', confirmed_amount: amount, confirmed_via: 'app',
})
const withConfirmation = (c: SalaryTransferConfirmation) => new Map([[c.submission_id, c]])

function renderRoute() {
  const router = createMemoryRouter([
    { path: '/loner', element: <Loner /> },
    { path: '/', element: <div>Home</div> },
  ], { initialEntries: ['/loner'] })
  return render(<RouterProvider router={router} />)
}

// Every "<number> kr" on the page, in order — the kronor figures D8 says never move.
const kronor = () => (document.body.textContent ?? '').match(/\d[\d\s ]*\skr/g) ?? []
const card = () => document.querySelector('.ln-card') as HTMLElement

beforeEach(() => {
  vi.clearAllMocks()
  confirmDialog.mockResolvedValue(true)
  vi.mocked(budgetStore.loadBudget).mockResolvedValue({ ...defaultState(), people: ['Alex', 'Sam'] })
  vi.mocked(salaryStore.list).mockResolvedValue([row()])
  vi.mocked(salaryStore.exportJSON).mockResolvedValue('{}')
  vi.mocked(usePersonIdentity).mockReturnValue(identityView('a'))
  vi.mocked(draftsStore.listDrafts).mockResolvedValue([])
  vi.mocked(settingsStore.loadSalaryReminderSettings).mockResolvedValue({
    settings: { enabled: true, send_day: 25, notify_partner: true, email_results: true, request_transfer_confirm: true }, unknown: false,
  })
  vi.mocked(emailStore.listResultsEmailStatus).mockResolvedValue(new Map())
  vi.mocked(transferStore.list).mockResolvedValue(withConfirmation(requested))
})

describe('Status on the month card', () => {
  it('awaiting: shows the status and the payer button', async () => {
    renderRoute()
    expect(await within(card()).findByText('Väntar på överföring')).toBeInTheDocument()
    expect(within(card()).getByRole('button', { name: 'Markera som överförd' })).toBeInTheDocument()
  })

  it('the payee sees the status but no payer button', async () => {
    vi.mocked(usePersonIdentity).mockReturnValue(identityView('b'))
    renderRoute()
    expect(await within(card()).findByText('Väntar på överföring')).toBeInTheDocument()
    expect(within(card()).queryByRole('button', { name: 'Markera som överförd' })).not.toBeInTheDocument()
  })

  it('confirmed: "✓ Överfört · bekräftat 27 nov"', async () => {
    vi.mocked(transferStore.list).mockResolvedValue(withConfirmation(confirmedAs(4250)))
    renderRoute()
    expect(await within(card()).findByText('✓ Överfört · bekräftat 27 nov')).toBeInTheDocument()
    expect(within(card()).queryByRole('button', { name: /överförd|belopp/i })).not.toBeInTheDocument()
  })

  it('stale: both figures and the "confirm new amount" button', async () => {
    vi.mocked(transferStore.list).mockResolvedValue(withConfirmation(confirmedAs(4000)))
    renderRoute()
    expect(await within(card()).findByText(/Bekräftat 4\s000\skr — beloppet är nu 4\s250\skr/)).toBeInTheDocument()
    expect(within(card()).getByRole('button', { name: 'Bekräfta nytt belopp' })).toBeInTheDocument()
  })

  it('untracked (no row): only a quiet payer button, no status text', async () => {
    vi.mocked(transferStore.list).mockResolvedValue(new Map())
    renderRoute()
    expect(await within(card()).findByRole('button', { name: 'Markera som överförd' })).toBeInTheDocument()
    expect(within(card()).queryByText('Väntar på överföring')).not.toBeInTheDocument()
  })

  it('none needed (an even month): nothing at all', async () => {
    vi.mocked(salaryStore.list).mockResolvedValue([row({ transfer_amount: 0.2 })])
    renderRoute()
    await within(card()).findByText(/Jämnt — ingen överföring/)
    expect(within(card()).queryByRole('button', { name: /överförd/ })).not.toBeInTheDocument()
    expect(within(card()).queryByText(/överföring$/)).not.toBeInTheDocument()
  })

  it('if the confirmations fail to load, NO status or chip is shown (never a misleading "Väntar…")', async () => {
    vi.mocked(transferStore.list).mockRejectedValue(new Error('offline'))
    renderRoute()
    await within(card()).findByText(/Alex betalar Sam/)
    await waitFor(() => expect(transferStore.list).toHaveBeenCalled())
    expect(screen.queryByText('Väntar på överföring')).not.toBeInTheDocument()
    expect(screen.queryByText('väntar')).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Markera som överförd' })).not.toBeInTheDocument()
    expect(screen.queryByText(/väntar på bekräftad överföring/)).not.toBeInTheDocument()
  })
})

describe('Confirming', () => {
  it('sends the figure the user saw, then shows the server state — and changes no kronor figure (D8)', async () => {
    vi.mocked(transferStore.confirm).mockResolvedValue({ status: 'confirmed', confirmed_at: CONFIRMED_AT })
    renderRoute()
    const button = await within(card()).findByRole('button', { name: 'Markera som överförd' })
    const before = kronor()
    expect(before.length).toBeGreaterThan(0)
    vi.mocked(transferStore.list).mockResolvedValue(withConfirmation(confirmedAs(4250)))
    await userEvent.setup().click(button)
    expect(transferStore.confirm).toHaveBeenCalledWith('sub-1', 'a', 4250)
    expect(await within(card()).findByText('✓ Överfört · bekräftat 27 nov')).toBeInTheDocument()
    expect(kronor()).toEqual(before)
  })

  it('a failed confirm shows a toast and the status stays "Väntar på överföring"', async () => {
    vi.mocked(transferStore.confirm).mockRejectedValue(new Error('network'))
    renderRoute()
    await userEvent.setup().click(await within(card()).findByRole('button', { name: 'Markera som överförd' }))
    expect(await screen.findByText('Kunde inte bekräfta — försök igen.')).toBeInTheDocument()
    expect(within(card()).getByText('Väntar på överföring')).toBeInTheDocument()
    expect(within(card()).queryByText(/✓ Överfört/)).not.toBeInTheDocument()
    // The button is usable again for a retry.
    expect(within(card()).getByRole('button', { name: 'Markera som överförd' })).toBeEnabled()
  })

  it('40001 (the figure changed): reloads the months and confirmations, then says so', async () => {
    vi.mocked(transferStore.confirm).mockRejectedValue(new transferStore.SalaryTransferError('changed', '40001'))
    renderRoute()
    const button = await within(card()).findByRole('button', { name: 'Markera som överförd' })
    const salaryReads = vi.mocked(salaryStore.list).mock.calls.length
    const confirmationReads = vi.mocked(transferStore.list).mock.calls.length
    vi.mocked(salaryStore.list).mockResolvedValue([row({ transfer_amount: 4500 })])
    await userEvent.setup().click(button)
    expect(await screen.findByText('Beloppet har ändrats — kontrollera och bekräfta igen.')).toBeInTheDocument()
    expect(vi.mocked(salaryStore.list).mock.calls.length).toBeGreaterThan(salaryReads)
    expect(vi.mocked(transferStore.list).mock.calls.length).toBeGreaterThan(confirmationReads)
    expect(await within(card()).findByText('Alex betalar Sam 4 500 kr', { exact: false })).toBeInTheDocument()
  })

  it('42501 (not the payer) says only the payer can confirm', async () => {
    vi.mocked(transferStore.confirm).mockRejectedValue(new transferStore.SalaryTransferError('nope', '42501'))
    renderRoute()
    await userEvent.setup().click(await within(card()).findByRole('button', { name: 'Markera som överförd' }))
    expect(await screen.findByText('Bara den som betalar kan bekräfta överföringen.')).toBeInTheDocument()
  })
})

describe('Detail view, undo and resend', () => {
  async function openDetail() {
    const toggle = await screen.findByRole('button', { name: /Alex betalar Sam/, expanded: false })
    await userEvent.setup().click(toggle)
  }
  const detail = () => document.querySelector('.history-item.open .history-detail') as HTMLElement

  it('confirmed: shows the date and channel, and undo goes through the confirm dialog', async () => {
    vi.mocked(transferStore.list).mockResolvedValue(withConfirmation(confirmedAs(4250)))
    vi.mocked(transferStore.undo).mockResolvedValue('undone')
    renderRoute()
    await openDetail()
    const d = within(detail())
    expect(d.getByText('Överföring bekräftad')).toBeInTheDocument()
    expect(d.getByText('27 nov · i appen')).toBeInTheDocument()
    const before = kronor()
    vi.mocked(transferStore.list).mockResolvedValue(withConfirmation(requested))
    await userEvent.setup().click(d.getByRole('button', { name: 'Ångra bekräftelse' }))
    expect(confirmDialog).toHaveBeenCalledWith(expect.objectContaining({
      title: 'Ångra bekräftelsen?', message: 'Månaden visas som ej överförd igen.',
    }))
    expect(transferStore.undo).toHaveBeenCalledWith('sub-1')
    expect(await within(card()).findByText('Väntar på överföring')).toBeInTheDocument()
    expect(kronor()).toEqual(before)
  })

  it('cancelling the dialog does nothing', async () => {
    confirmDialog.mockResolvedValue(false)
    vi.mocked(transferStore.list).mockResolvedValue(withConfirmation(confirmedAs(4250)))
    renderRoute()
    await openDetail()
    await userEvent.setup().click(within(detail()).getByRole('button', { name: 'Ångra bekräftelse' }))
    await waitFor(() => expect(confirmDialog).toHaveBeenCalled())
    expect(transferStore.undo).not.toHaveBeenCalled()
  })

  it('a failed undo shows a toast and the month stays confirmed', async () => {
    vi.mocked(transferStore.list).mockResolvedValue(withConfirmation(confirmedAs(4250)))
    vi.mocked(transferStore.undo).mockRejectedValue(new Error('network'))
    renderRoute()
    await openDetail()
    await userEvent.setup().click(within(detail()).getByRole('button', { name: 'Ångra bekräftelse' }))
    expect(await screen.findByText('Kunde inte ångra — försök igen.')).toBeInTheDocument()
    expect(within(card()).getByText('✓ Överfört · bekräftat 27 nov')).toBeInTheDocument()
  })

  it('the payee gets no undo, but can remind the payer by name while awaiting (S15)', async () => {
    vi.mocked(usePersonIdentity).mockReturnValue(identityView('b'))
    vi.mocked(transferStore.resendEmail).mockResolvedValue('queued')
    renderRoute()
    await openDetail()
    expect(within(detail()).queryByRole('button', { name: 'Ångra bekräftelse' })).not.toBeInTheDocument()
    expect(within(detail()).queryByRole('button', { name: 'Skicka bekräftelsemejlet igen' })).not.toBeInTheDocument()
    await userEvent.setup().click(within(detail()).getByRole('button', { name: 'Påminn Alex om överföringen' }))
    expect(transferStore.resendEmail).toHaveBeenCalledWith('sub-1')
    expect(await screen.findByText('Alex får en påminnelse via mejl inom några minuter.')).toBeInTheDocument()
  })

  it('the payer keeps the "resend the confirmation email" label and toast', async () => {
    vi.mocked(transferStore.resendEmail).mockResolvedValue('queued')
    renderRoute()
    await openDetail()
    expect(within(detail()).queryByRole('button', { name: /Påminn/ })).not.toBeInTheDocument()
    await userEvent.setup().click(within(detail()).getByRole('button', { name: 'Skicka bekräftelsemejlet igen' }))
    expect(transferStore.resendEmail).toHaveBeenCalledWith('sub-1')
    expect(await screen.findByText('Bekräftelsemejlet skickas till den som betalar inom några minuter.')).toBeInTheDocument()
  })

  it('the payee reminder copy exists in English too', () => {
    expect(lonerMessages.en.confirm.remindPayer('Alex')).toBe('Remind Alex about the transfer')
    expect(lonerMessages.en.confirm.remindQueued('Alex')).toBe('Alex will get an email reminder within a few minutes.')
  })

  it('awaiting: the payer can mark the month as transferred from its detail view (past months have no card)', async () => {
    vi.mocked(transferStore.confirm).mockResolvedValue({ status: 'confirmed', confirmed_at: CONFIRMED_AT })
    renderRoute()
    await openDetail()
    await userEvent.setup().click(within(detail()).getByRole('button', { name: 'Markera som överförd' }))
    expect(transferStore.confirm).toHaveBeenCalledWith('sub-1', 'a', 4250)
  })

  it('untracked: the payer gets a quiet mark button in the detail view, the payee none', async () => {
    vi.mocked(transferStore.list).mockResolvedValue(new Map())
    renderRoute()
    await openDetail()
    expect(within(detail()).getByRole('button', { name: 'Markera som överförd' })).toBeInTheDocument()
  })

  it('the payee gets no mark button in the detail view', async () => {
    vi.mocked(usePersonIdentity).mockReturnValue(identityView('b'))
    renderRoute()
    await openDetail()
    expect(within(detail()).queryByRole('button', { name: 'Markera som överförd' })).not.toBeInTheDocument()
  })

  it('a failed resend shows a toast', async () => {
    vi.mocked(transferStore.resendEmail).mockRejectedValue(new Error('network'))
    renderRoute()
    await openDetail()
    await userEvent.setup().click(within(detail()).getByRole('button', { name: 'Skicka bekräftelsemejlet igen' }))
    expect(await screen.findByText('Kunde inte skicka — försök igen.')).toBeInTheDocument()
  })
})

describe('History marker and the count line (D8)', () => {
  it('awaiting months get a "väntar" marker and the count line; a confirmed one gets ✓ and no line', async () => {
    renderRoute()
    expect(await screen.findByText('väntar')).toBeInTheDocument()
    expect(screen.getByText('1 månad väntar på bekräftad överföring')).toBeInTheDocument()
  })

  it('confirmed: "✓ överfört" marker and no count line', async () => {
    vi.mocked(transferStore.list).mockResolvedValue(withConfirmation(confirmedAs(4250)))
    renderRoute()
    expect(await screen.findByText('✓ överfört')).toBeInTheDocument()
    expect(screen.queryByText(/väntar på bekräftad överföring/)).not.toBeInTheDocument()
  })
})

describe('Setting', () => {
  it('"Be om bekräftad överföring" saves request_transfer_confirm', async () => {
    renderRoute()
    const toggle = await screen.findByRole('checkbox', { name: /be om bekräftad överföring/i })
    await waitFor(() => expect(toggle).not.toBeDisabled())
    expect(toggle).toBeChecked()
    await userEvent.setup().click(toggle)
    await waitFor(() => expect(settingsStore.saveSalaryReminderSettings).toHaveBeenCalledWith({
      enabled: true, send_day: 25, notify_partner: true, email_results: true, request_transfer_confirm: false,
    }))
  })
})
