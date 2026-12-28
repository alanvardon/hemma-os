// @vitest-environment jsdom
// Plan 159 — Löner in one language at a time.
import { screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { usePersonIdentity } from '../components/usePersonIdentity'
import * as salaryStore from '../lib/salary-store'
import * as transferStore from '../lib/salary-transfer-store'
import { installNativeDialog } from '../test/nativeDialog'
import { answerWithNothing, asMap, baseRow, firstAmount, identityView, month, panel, panelEl, press, renderSalaries, requested, THIS_MONTH, user } from '../test/salaries'

vi.mock('../lib/hushallsbudget-store')
vi.mock('../lib/salary-store')
// Keep the real typed errors (the page matches them with instanceof); mock the I/O.
vi.mock('../lib/salary-drafts-store', async (importActual) => ({
  ...await importActual<typeof import('../lib/salary-drafts-store')>(), listDrafts: vi.fn(), saveHalf: vi.fn(),
}))
vi.mock('../lib/salary-transfer-store', async (importActual) => ({
  ...await importActual<typeof import('../lib/salary-transfer-store')>(), list: vi.fn(), confirm: vi.fn(), undo: vi.fn(), resendEmail: vi.fn(),
}))
vi.mock('../lib/salary-reminder-settings-store')
vi.mock('../lib/salary-email-store')
vi.mock('../components/usePersonIdentity')
vi.mock('@number-flow/react', () => import('../test/numberFlow'))

let restoreDialog: () => void
beforeEach(() => { restoreDialog = installNativeDialog(); answerWithNothing() })
afterEach(() => restoreDialog())

beforeEach(() => {
  vi.mocked(salaryStore.list).mockResolvedValue([baseRow()])
  vi.mocked(transferStore.list).mockResolvedValue(asMap(requested))
})
const SWEDISH = /betalar|Inskickad|Redigera|Månad|Klar|hittills|åminnelse|överför|Överför|äntar|ekräfta|staplar|Ni |lönen/

describe('Löner language', () => {
  it('reads as English, the one who pays first, with no Swedish left', async () => {
    renderSalaries('now', 'en')
    expect(await month(THIS_MONTH, 'en')).toHaveTextContent(/Alex pays Sam.*4.250 kr/)
    expect(await screen.findByText('Waiting for the transfer')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Mark as transferred' })).toBeInTheDocument()
    expect(screen.getByLabelText('Import JSON file', { selector: 'input' })).toBeInTheDocument()
    expect(document.title).toBe('Salaries — Hemma·OS')
    expect(document.body.textContent).not.toMatch(SWEDISH)
  })

  it('the year and the settings too', async () => {
    renderSalaries('year', 'en')
    expect(await screen.findByText(/^Earned together so far in/)).toBeInTheDocument()
    expect(document.body.textContent).not.toMatch(SWEDISH)
    await press('More')
    await user().click(await screen.findByRole('menuitem', { name: /^Reminders and emails/ }))
    await waitFor(() => expect(panelEl()).not.toBeNull())
    expect(panel().getByText('Monthly salary reminder')).toBeInTheDocument()
    expect(panel().getByText(/The person who pays also gets a button to confirm the transfer/)).toBeInTheDocument()
    expect(document.body.textContent).not.toMatch(SWEDISH)
  })

  it('writes the panel in English, with the name’s ending and what it will come to', async () => {
    renderSalaries('now', 'en')
    await press(/^Edit Sam’s salary/)
    await firstAmount()
    expect(panel().getByText('Edit Sam’s salary')).toBeInTheDocument()
    expect(panel().getByRole('button', { name: 'Save' })).toBeInTheDocument()
    expect(panel().getByRole('button', { name: 'Close' })).toBeInTheDocument()
    expect(panel().getByText(/^With this: Alex pays Sam 4.250 kr\. Each gets 35.450 kr\.$/)).toBeInTheDocument()
  })

  it('says that a transfer is made, and reminds the one who pays, in English', async () => {
    vi.mocked(transferStore.list).mockResolvedValue(asMap({
      ...requested, confirmed_at: '2026-11-27T09:00:00.000Z', confirmed_from: 'a' as const, confirmed_amount: 4250, confirmed_via: 'email' as const,
    }))
    const { unmount } = renderSalaries('now', 'en')
    expect(await screen.findByText('Transferred · confirmed 27 Nov via email')).toBeInTheDocument()
    unmount()
    vi.mocked(transferStore.list).mockResolvedValue(asMap(requested))
    vi.mocked(transferStore.resendEmail).mockResolvedValue('queued')
    vi.mocked(usePersonIdentity).mockReturnValue(identityView('b'))
    renderSalaries('now', 'en')
    await press('Remind Alex about the transfer')
    expect(await screen.findByText('Alex will get an email reminder within a few minutes.')).toBeInTheDocument()
  })

  it('reads as Swedish otherwise', async () => {
    renderSalaries()
    expect(within(await month()).getByText(/Alex betalar Sam/)).toBeInTheDocument()
    expect(document.title).toBe('Löner — Hemma·OS')
    expect(document.body.textContent).not.toMatch(/pays|month|transfer/)
  })
})
