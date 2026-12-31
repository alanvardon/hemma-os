import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { createMemoryRouter, RouterProvider } from 'react-router-dom'
import { expect, vi } from 'vitest'
import { LanguageProvider } from '../components/LanguageProvider'
import { ConfirmProvider } from '../components/useConfirm'
import { usePersonIdentity, type PersonIdentityView } from '../components/usePersonIdentity'
import { buildSubmission, defaultState, type SalarySubmission } from '../lib/hushallsbudget'
import * as budgetStore from '../lib/hushallsbudget-store'
import type { Lang } from '../lib/i18n/lang'
import type { SalaryTransferConfirmation } from '../lib/loner'
import * as draftsStore from '../lib/salary-drafts-store'
import * as emailStore from '../lib/salary-email-store'
import * as settingsStore from '../lib/salary-reminder-settings-store'
import * as salaryStore from '../lib/salary-store'
import * as transferStore from '../lib/salary-transfer-store'
import Loner from '../routes/Loner'
import { currentMonth, monthTitle } from '../routes/loner-labels'

export const THIS_MONTH = currentMonth()
export const DRAFT_AT = '2026-10-03T08:00:00.123456+00:00'
export const ALL_ON = { enabled: true, send_day: 25, notify_partner: true, email_results: true }

const person = (slot: 'a' | 'b', name: string, assigned: string | null) => ({ id: `p-${slot}`, slot, display_name: name, assigned_email: assigned })
/** Alex and Sam, signed in as `mine` (null = the account is not linked to a person). */
export function identityView(mine: 'a' | 'b' | null, bAssigned: string | null = 'sam@example.com'): PersonIdentityView {
  const people = [person('a', 'Alex', 'alex@example.com'), person('b', 'Sam', bAssigned)]
  const me = people.find((one) => one.slot === mine) ?? null
  return {
    status: 'ready',
    identity: { householdId: 'h1', myPersonId: me?.id ?? null, myProfileName: null, people },
    configured: true, people, myPerson: me,
    personFor: () => null, isMe: () => false, myToolSlot: () => null, refresh: async () => {},
  }
}

/** 38 450 + 1 250 = 39 700 against 31 200: Alex pays Sam 4 250, and each gets 35 450. */
export const baseRow = (extra: Partial<SalarySubmission> = {}): SalarySubmission => ({
  ...buildSubmission({
    month: THIS_MONTH,
    incomesA: [{ label: 'Lön', amount: 38450 }, { label: 'Barnbidrag', amount: 1250 }],
    incomesB: [{ label: 'Lön', amount: 31200 }],
    personAName: 'Alex', personBName: 'Sam',
  }),
  id: 'sub-1', created_at: '2026-09-01T10:00:00.000Z', updated_at: '2026-09-01T10:00:00.000Z', ...extra,
})
export const draft = (slot: 'a' | 'b', amount: number, via: 'email' | 'app' = 'email', note: string | null = null): draftsStore.SalaryDraft => (
  { month: THIS_MONTH, slot, income_items: [{ label: 'Lön', amount }], note, submitted_via: via, updated_at: DRAFT_AT })
export const requested: SalaryTransferConfirmation = {
  submission_id: 'sub-1', requested_at: '2026-11-25T08:00:00Z', confirmed_at: null, confirmed_from: null, confirmed_amount: null, confirmed_via: null,
}
export const asMap = <T extends { submission_id: string }>(...all: T[]) => new Map(all.map((one) => [one.submission_id, one]))

/** Every store answers, with nothing sent in. Call in beforeEach, with the stores mocked. */
export function answerWithNothing() {
  vi.clearAllMocks()
  localStorage.clear()
  vi.mocked(budgetStore.loadBudget).mockResolvedValue({ ...defaultState(), people: ['Alex', 'Sam'] })
  vi.mocked(salaryStore.list).mockResolvedValue([])
  vi.mocked(usePersonIdentity).mockReturnValue(identityView('a'))
  vi.mocked(draftsStore.listDrafts).mockResolvedValue([])
  vi.mocked(draftsStore.saveHalf).mockResolvedValue({ status: 'pending', updated_at: DRAFT_AT })
  vi.mocked(settingsStore.loadSalaryReminderSettings).mockResolvedValue({ settings: ALL_ON, unknown: false })
  vi.mocked(settingsStore.saveSalaryReminderSettings).mockResolvedValue(undefined)
  vi.mocked(emailStore.listResultsEmailStatus).mockResolvedValue(new Map())
  vi.mocked(emailStore.requestResultsEmail).mockResolvedValue('queued')
  vi.mocked(transferStore.list).mockResolvedValue(new Map())
}

export function renderSalaries(view: 'now' | 'year' = 'now', lang: Lang = 'sv') {
  const router = createMemoryRouter([
    { path: '/loner', element: <Loner /> }, { path: '/', element: <div>Home</div> },
  ], { initialEntries: ['/loner' + (view === 'year' ? '?view=year' : '')] })
  return render(<LanguageProvider initial={lang}><ConfirmProvider><RouterProvider router={router} /></ConfirmProvider></LanguageProvider>)
}

export const user = () => userEvent.setup()
/** The month on the page: the drawing, and what is left to do. */
export const month = (ym = THIS_MONTH, lang: Lang = 'sv') => screen.findByRole('region', { name: monthTitle(ym, lang) })
export const press = async (name: string | RegExp) => user().click(await screen.findByRole('button', { name }))
/** Something in the ⋯ menu. */
export const inMenu = async (name: string | RegExp, menu = 'Mer') => { await press(menu); return screen.findByRole('menuitem', { name }) }
export const pressInMenu = async (name: string | RegExp, menu = 'Mer') => user().click(await inMenu(name, menu))
/** Without the panels, which are there while they are closed. */
export const page = () => within(screen.getByRole('main'))
/** The panel or question that is open. */
export const panelEl = () => document.querySelector<HTMLDialogElement>('dialog[open]')
export const panel = () => within(panelEl()!)
export const toast = () => document.querySelector('.bk-toast.show')?.textContent ?? null
/** The first amount, once the panel has selected it: what is typed before that is lost. */
export async function firstAmount(): Promise<HTMLElement> {
  await waitFor(() => expect(panelEl()).not.toBeNull())
  const amount = (await panel().findAllByLabelText(/^(Belopp|Amount), kr$/))[0]
  await waitFor(() => expect(amount).toHaveFocus())
  return amount
}
export async function writeFirst(amount: string) {
  const field = await firstAmount()
  await user().clear(field)
  await user().type(field, amount)
}
