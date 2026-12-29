import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { expect } from 'vitest'
import { createMemoryRouter, RouterProvider } from 'react-router-dom'
import { LanguageProvider } from '../components/LanguageProvider'
import { ConfirmProvider } from '../components/useConfirm'
import { SecondFactorProvider } from '../components/useSecondFactor'
import type { BankAccount, InboxRow } from '../lib/bank-feed-store'
import type { Lang } from '../lib/i18n/lang'
import type { Item } from '../lib/manadsavslut'
import type { MonthEndItemReadResult } from '../lib/manadsavslut-store'
import Manadsavslut from '../routes/Manadsavslut'

export const ME = 'user-me'
export const cloudResult = (rows: Item[] = []): MonthEndItemReadResult => ({
  rows, source: 'cloud', degraded: false, rejectedRowCount: 0, diagnostics: [], allCloudRowsRejected: false,
})
export const hoursAgo = (hours: number) => new Date(Date.now() - hours * 3_600_000).toISOString()
export const inDays = (days: number) => new Date(Date.now() + days * 86_400_000).toISOString()

/** A card that was checked an hour ago, so that opening the page doesn't ask the bank. */
export const bankAccount = (id: string, name: string, fronted_by: 'a' | 'b', extra: Partial<BankAccount> = {}): BankAccount => ({
  id, user_id: ME, household_id: 'h', display_name: name, masked_identifier: '•••• 1234', currency: 'SEK', fronted_by,
  synced_through: null, last_sync_at: hoursAgo(1), last_sync_error: null, aspsp_name: null, aspsp_country: null, consent_valid_until: null, ...extra,
})
export const inboxRow = (id: string, description: string, charge: number, extra: Partial<InboxRow> = {}): InboxRow =>
  ({ id, account_id: 'acc1', date_purchased: '2026-11-28', description, charge, frontedBy: 'a', accountName: 'Kort', ...extra })

type View = 'month' | 'purchases' | 'spending'
export function renderMonthEnd(view: View = 'month', lang: Lang = 'sv') {
  const router = createMemoryRouter([
    { path: '/manadsavslut', element: <Manadsavslut /> },
    { path: '/', element: <div>Home</div> },
  ], { initialEntries: ['/manadsavslut' + (view === 'month' ? '' : '?view=' + view)] })
  const page = render(
    <LanguageProvider initial={lang}><ConfirmProvider><SecondFactorProvider><RouterProvider router={router} /></SecondFactorProvider></ConfirmProvider></LanguageProvider>,
  )
  return { ...page, router }
}

export const press = async (name: string | RegExp) => userEvent.click(await screen.findByRole('button', { name }))
export const toast = () => document.querySelector('.bk-toast')!.textContent

// ── The month page ──
/** The sentence under the sum: how certain it is. */
export const status = () => document.querySelector('.ma-sum-note')?.textContent ?? ''
export const amount = () => document.querySelector('.balance-amount')
/** Which of the three it is the turn of: it opens by itself. */
export const step = () => Number(document.querySelector<HTMLElement>('.ma-step[data-now]')?.dataset.step)
/** Those that are open. */
export const openSteps = () => [...document.querySelectorAll<HTMLElement>('.ma-step')].filter((one) => one.querySelector('[aria-expanded="true"].ma-step-title')).map((one) => Number(one.dataset.step))
/** Opens one of the three steps, unless it is open. */
export async function openStep(name: 'Sortera' | 'Gemensamt' | 'Gör upp' | 'Sort' | 'Shared' | 'Settle') {
  const title = await waitFor(() => {
    const found = [...document.querySelectorAll<HTMLElement>('.ma-step-title')].find((one) => one.querySelector('span')?.textContent === name)
    if (!found) throw new Error(`No step ${name}`)
    return found
  })
  if (title.getAttribute('aria-expanded') !== 'true') await userEvent.click(title)
}
/** What one has paid, as the shared step says it: whose, the total, and each purchase with what is owed. */
export const paidBy = (payer: 'a' | 'b') => {
  const part = document.querySelector<HTMLElement>(`.ma-part[data-payer="${payer}"]`)
  return part && {
    title: part.querySelector('h3')!.textContent, total: part.querySelector('header p')!.textContent?.replace(/\s/g, ' '), highlighted: part.classList.contains('is-theirs'),
    rows: [...part.querySelectorAll<HTMLElement>('li:not([inert]) .ma-row')].map((row) => [row.querySelector('b')!.textContent, row.querySelector('.ma-row-amount')!.textContent?.replace(/\s/g, ' ')]),
  }
}

// ── To sort ──
export const queue = () => document.querySelector<HTMLElement>('.ma-queue')
/** Names in the list, those on their way out not included. */
const names = (selector: string) => [...document.querySelectorAll<HTMLElement>(selector)].filter((one) => !one.closest('[inert]')).map((row) => row.querySelector('b')?.textContent ?? '')
/** All from the bank that are to be decided and are not like a saved one. */
export const fresh = () => names('.ma-queue-list .ma-row')
/** Those that have a last time, and those that have not. */
export const known = () => names('.ma-queue-list .ma-row[data-last]')
export const unknown = () => names('.ma-queue-list .ma-row:not([data-last])')
/** Those that may be there already. */
export const pairs = () => names('.ma-queue-list .ma-compare')
export const toTalkAbout = () => names('.ma-talk .ma-row')
/** How many the page says there are to sort. */
export const waiting = () => Number.parseInt(document.querySelector('.ma-queue .ma-left')?.textContent ?? '0')
/** The purchases to sort, as a list. */
export async function openSorting() {
  await waitFor(() => expect(queue()).not.toBeNull())
  const list = within(queue()!).queryByRole('button', { name: 'Visa som lista' })
  if (list) await userEvent.click(list)
  // What was shown before is on its way out, and can't be pressed.
  await waitFor(() => { expect(queue()!.querySelector('.ma-queue-list')).not.toBeNull(); expect(queue()!.querySelector('.ma-stage[inert]')).toBeNull() })
}
export async function renderSorting() {
  const page = renderMonthEnd()
  await openSorting()
  return page
}
/** The "Undo" beside the purchases, or in the message when none is left. */
export const undoButton = () => {
  const button = (queue() ?? document.querySelector('.undo-toast'))?.querySelector<HTMLButtonElement>('button[aria-label="Ångra"], .undo-toast button')
    ?? screen.getByRole('button', { name: 'Ångra' })
  return button
}
/** Undoes the latest answer. */
export const takeBack = async () => {
  await waitFor(() => expect(undoButton()).toBeEnabled())
  await userEvent.click(undoButton())
}
export const purchase = async (name: string) => waitFor(() => {
  const row = [...document.querySelectorAll<HTMLElement>('li:not([inert]) .ma-row[data-row]')].find((one) => !one.closest('[inert]') && one.querySelector('b')?.textContent === name)
  if (!row) throw new Error(`${name} is not there to sort`)
  return row
})
/** A purchase with its choices shown. */
export async function opened(name: string) {
  const row = await purchase(name)
  if (row.querySelector('[aria-expanded="false"]')) await userEvent.click(row.querySelector('button')!)
  return row
}
/** Presses one of the choices of a purchase. */
export const sortAs = async (name: string, how: string | RegExp) => userEvent.click(within(await opened(name)).getByRole('button', { name: how }))
/** What was chosen last time, as it is marked for a purchase. */
export const lastTime = async (name: string) => (await opened(name)).querySelector('.ma-choice[data-last]')?.textContent ?? null

// ── A file ──
export const review = () => document.querySelector<HTMLTableElement>('table.triage-table')
export const reviewRows = () => [...(review()?.querySelectorAll<HTMLElement>('tbody tr') ?? [])]
export const reviewed = () => reviewRows().map((row) => row.querySelector('td.col-desc')!.firstChild?.textContent ?? '')
/** Opens the import from the menu "Lägg till" or, with nothing saved, the first screen. */
export async function openImport() {
  const start = await waitFor(() => screen.queryByRole('button', { name: /^(Importera en fil|Import a file)$/ }) ?? screen.getByRole('button', { name: /^(Lägg till|Add)$/ }))
  await userEvent.click(start)
  if (/^(Lägg till|Add)$/.test(start.textContent ?? '')) await userEvent.click(await screen.findByRole('menuitem', { name: /^(Importera en fil|Import a file)/ }))
  return waitFor(() => {
    const input = document.querySelector<HTMLInputElement>('.dropzone input[type="file"], input[type="file"][accept^=".csv"]')
    if (!input) throw new Error('The import is not open')
    return input
  })
}
export async function importFile(file: File) {
  fireEvent.change(await openImport(), { target: { files: [file] } })
}
