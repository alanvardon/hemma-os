import { act, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'

const VIEWS = {
  overview: { name: /^(Översikt|Overview)/, shown: '.own' },
  payments: { name: /^(Betalningar|Payments)/, shown: '#betalningar' },
  loan: { name: /^(Lån & räntor|Loan & rates)/, shown: '.agreement-summary' },
  whatif: { name: /^(Tänk om|What if)/, shown: '#extraAmort' },
}

/** Opens one of Bolånekoll's four views by its tab. */
export async function openView(view: keyof typeof VIEWS) {
  const tab = await screen.findByRole('link', { name: VIEWS[view].name })
  act(() => tab.click())
  await waitFor(() => { if (!document.querySelector(VIEWS[view].shown)) throw new Error(`The view ${view} is not open`) })
}

/** Presses a row in one of the menus: "Lägg till", "Mer" or "Avtal …". */
export async function choose(menu: string, item: string | RegExp) {
  const user = userEvent.setup({ delay: null })
  await user.click(await screen.findByRole('button', { name: menu }))
  await user.click(await screen.findByRole('menuitem', { name: item }))
}

/** Opens Payments and folds out every year and month of the ledger. */
export async function openLedger(kind?: 'Kontantinsats' | 'Extra' | 'Down payment') {
  if (!document.querySelector('#betalningar')) await openView('payments')
  if (kind) {
    const radio = within(document.querySelector<HTMLElement>('#betalningar')!).getByRole('radio', { name: kind })
    act(() => radio.click())
  }
  unfoldLedger()
}

/** The years first: the months are inside them. */
export function unfoldLedger() {
  for (const toggle of ['.year-toggle', '.month-toggle']) {
    act(() => document.querySelectorAll<HTMLElement>(`${toggle}[aria-expanded="false"]`).forEach((button) => button.click()))
  }
}

/** The payments that the ledger shows. */
export const ledgerRows = () => [...document.querySelectorAll<HTMLElement>('.pay-row')]
/** One payment in the ledger, which opens its panel. */
export const paymentRow = (id: string) => {
  const row = document.querySelector<HTMLElement>(`.pay-row[data-payment-id="${id}"]`)
  if (!row) throw new Error(`No payment ${id} in the list`)
  return row
}

/** Presses what the selector finds on the page, and gives the panel it opens. */
export async function openPanel(selector: string) {
  await waitFor(() => { if (!document.querySelector(selector)) throw new Error(`No ${selector}`) })
  act(() => document.querySelector<HTMLElement>(selector)!.click())
  const panel = document.querySelector<HTMLDialogElement>('dialog.bk-explain')!
  await waitFor(() => { if (!panel.open) throw new Error('The panel is not open') })
  return panel
}
/** The panel of a loan part, from Loan & rates. */
export const openPart = (id: string) => openPanel(`.lt[data-part="${id}"] .lt-who`)
/** The panel of the next charge for a loan part (the first one if none is named), from Payments. */
export async function openCharge(partId?: string) {
  if (!document.querySelector('#betalningar')) await openView('payments')
  return openPanel('.charge-line' + (partId ? `[data-part="${partId}"]` : ''))
}
/** The panel behind one of the Overview's figures. */
export async function openFigure(name: string) {
  if (!document.querySelector('.own')) await openView('overview')
  await screen.findByText(name, { selector: '.fig small' })
  document.querySelectorAll('.fig').forEach((fig) => fig.toggleAttribute('data-wanted', !!fig.textContent?.includes(name)))
  return openPanel('.fig[data-wanted]')
}
/** Presses a row in the "Avtal …" menu on Loan & rates. */
export async function chooseAgreement(item: string) {
  if (!document.querySelector('.agreement-summary')) await openView('loan')
  await choose('Avtal …', new RegExp('^' + item))
}
/** The import's file input. Settings has one too, for a backup. */
export async function openImport() {
  await choose('Lägg till', /^Importera från banken/)
  return waitFor(() => {
    const input = document.querySelector<HTMLInputElement>('#import input[type="file"]')
    if (!input) throw new Error('The import is not open')
    return input
  })
}
