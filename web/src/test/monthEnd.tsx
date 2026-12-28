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

type View = 'settle' | 'sort' | 'purchases' | 'spending'
export function renderMonthEnd(view: View = 'settle', lang: Lang = 'sv') {
  const router = createMemoryRouter([
    { path: '/manadsavslut', element: <Manadsavslut /> },
    { path: '/', element: <div>Home</div> },
  ], { initialEntries: ['/manadsavslut' + (view === 'settle' ? '' : '?view=' + view)] })
  const page = render(
    <LanguageProvider initial={lang}><ConfirmProvider><SecondFactorProvider><RouterProvider router={router} /></SecondFactorProvider></ConfirmProvider></LanguageProvider>,
  )
  return { ...page, router }
}

export const press = async (name: string | RegExp) => userEvent.click(await screen.findByRole('button', { name }))
export const toast = () => document.querySelector('.bk-toast')!.textContent

// ── To sort ──
/** The undecided purchases under one heading, those on their way out not included. */
export function group(heading: string): string[] {
  const at = [...document.querySelectorAll<HTMLElement>('.ma-group')].find((one) => !one.closest('[inert]') && one.querySelector('h2')?.textContent?.startsWith(heading))
  return [...(at?.querySelectorAll('li:not([inert]) [data-row]') ?? [])].map((row) => row.querySelector('b')?.textContent ?? '')
}
export const toChoose = () => group('Vem betalar?')
export const filled = () => group('Som förra gången')
/** All from the bank that are to be decided and are not like a saved one. */
export const fresh = () => [...toChoose(), ...filled()]
export const sorting = () => document.querySelector<HTMLDialogElement>('dialog.ma-screen')!
/** How many the page says there are to go through. */
export const waiting = () => Number(document.querySelector('.ma-call .ma-todo-count')?.textContent ?? 0)
/** Opens the screen where the purchases are gone through, as a list. */
export async function openSorting() {
  await press(/^\d+ ?ny(tt|a) köp att gå igenom/)
  const list = within(sorting()).queryByRole('radio', { name: 'Lista' })
  if (list) await userEvent.click(list)
  // What was shown before is on its way out, and can't be pressed.
  await waitFor(() => expect(sorting().querySelector('.ma-stage[inert]')).toBeNull())
}
export async function renderSorting() {
  const page = renderMonthEnd('sort')
  await openSorting()
  return page
}
/** Undoes the latest answer. */
export const takeBack = async () => {
  const button = within(sorting()).getByRole('button', { name: 'Ångra' })
  await waitFor(() => expect(button).toBeEnabled())
  await userEvent.click(button)
}
/** How many went to one of the counts at the bottom. */
export const inBin = (name: string) => Number(within(sorting()).getByRole('button', { name: new RegExp(`^\\d+ ?${name}$`) }).querySelector('b')!.textContent)
export const purchase = async (name: string) => waitFor(() => {
  const row = [...document.querySelectorAll<HTMLElement>('li:not([inert]) .ma-sort-row[data-row]')].find((one) => !one.closest('[inert]') && one.querySelector('b')?.textContent === name)
  if (!row) throw new Error(`${name} is not there to sort`)
  return row
})
/** Presses one of the choices of a purchase. */
export const sortAs = async (name: string, how: string | RegExp) => userEvent.click(within(await purchase(name)).getByRole('button', { name: how }))
/** What is filled in for a purchase. */
export const chosen = async (name: string) => within(await purchase(name)).queryByRole('button', { pressed: true })?.textContent ?? null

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
