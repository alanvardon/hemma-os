// @vitest-environment jsdom
// Plan 139 — Löner. Per AGENTS.md ("Writes, failures, and cache/cloud
// disagreement") every save is asserted on the store calls AND on what the user
// sees: a failed save keeps the panel open with what was written and says so; a
// conflict says so; a half can only be created for your own slot (or one that
// nobody has); an emailed half shows at once with its amounts; and a change of a
// finished month shows the new transfer.
import { act, fireEvent, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { usePersonIdentity } from '../components/usePersonIdentity'
import type { SalarySubmission } from '../lib/hushallsbudget'
import { PersistenceError } from '../lib/persistence-error'
import { reportRead } from '../lib/read-status'
import * as draftsStore from '../lib/salary-drafts-store'
import * as emailStore from '../lib/salary-email-store'
import * as settingsStore from '../lib/salary-reminder-settings-store'
import * as salaryStore from '../lib/salary-store'
import { reloadApp } from '../lib/version'
import { installNativeDialog } from '../test/nativeDialog'
import {
  ALL_ON, answerWithNothing, baseRow, draft, DRAFT_AT, firstAmount, identityView, inMenu, month, page, panel, panelEl, press, pressInMenu, renderSalaries, THIS_MONTH, toast, user, writeFirst,
} from '../test/salaries'
import { monthLabel, monthTitle } from './loner-labels'

vi.mock('../lib/version', () => ({ reloadApp: vi.fn() }))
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

const PAYS = /^Alex betalar Sam 4\s250\skr$/
const SUBMIT = 'Skicka in din lön'
const MINE = /^Redigera din lön/, SAMS = /^Redigera Sams lön/
const amounts = () => panel().getAllByLabelText('Belopp, kr')
const save = () => user().click(panel().getByRole('button', { name: /^(Spara|Skicka in)$/ }))
/** "2 725 kr", with whatever spaces it is written with. */
const kr = (figure: string) => new RegExp(figure.replace(' ', '\\s') + '\\skr')

describe('Who may submit what (D2/D3)', () => {
  it('offers your own missing half, and nothing for the other person who has an account', async () => {
    renderSalaries()
    expect(await screen.findByRole('button', { name: SUBMIT })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /skicka in för/i })).not.toBeInTheDocument()
    // Sam still reads as not submitted — just without an action.
    const sam = within(await month()).getByText('Sam').closest<HTMLElement>('.lo-person')!
    expect(within(sam).getByText('Ej inskickad')).toBeInTheDocument()
    expect(sam.tagName).toBe('DIV')
  })

  it('lights your own empty place, which opens the same panel, until your salary is in', async () => {
    renderSalaries()
    const mine = await screen.findByRole('button', { name: 'Fyll i din lön' })
    expect(mine).toHaveClass('is-asked')
    expect(document.querySelectorAll('.is-asked')).toHaveLength(1)
    await user().click(mine)
    await firstAmount()
    vi.mocked(draftsStore.listDrafts).mockResolvedValue([draft('a', 42000, 'app')])
    await save()
    expect(await screen.findByRole('button', { name: MINE })).toHaveTextContent(kr('42 000'))
    expect(document.querySelector('.is-asked')).toBeNull()
    expect(screen.queryByRole('button', { name: SUBMIT })).not.toBeInTheDocument()
  })

  it('lets you submit the half of somebody without an account (D3), under their name', async () => {
    vi.mocked(usePersonIdentity).mockReturnValue(identityView('a', null))
    renderSalaries()
    // One thing at a time below: your own. Theirs is their place in the drawing.
    await press('Fyll i för Sam')
    expect(await panel().findByText('Skicka in för Sam')).toBeInTheDocument()
    await save()
    await waitFor(() => expect(draftsStore.saveHalf).toHaveBeenCalledWith(THIS_MONTH, 'b', expect.any(Array), null, null))
  })

  it('offers nothing and explains why when the account is not linked and both have accounts', async () => {
    vi.mocked(usePersonIdentity).mockReturnValue(identityView(null))
    renderSalaries()
    expect(await screen.findByText('Ditt konto är inte kopplat till en person i hushållet.')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /skicka in|lägg till/i })).not.toBeInTheDocument()
  })

  it('shows no way to submit until it is known who you are', async () => {
    vi.mocked(usePersonIdentity).mockReturnValue({ ...identityView('a'), status: 'loading' as never })
    renderSalaries()
    await month()
    expect(screen.queryByRole('button', { name: /skicka in|lägg till/i })).not.toBeInTheDocument()
    expect(page().queryByText(/inte kopplat/)).not.toBeInTheDocument()
  })
})

describe('Submitting your own half', () => {
  it('starts from the budget and creates the half with a null expected version', async () => {
    renderSalaries()
    await press(SUBMIT)
    // defaultState's first income for Alex.
    expect(await firstAmount()).toHaveValue('42 000')
    await save()
    await waitFor(() => expect(draftsStore.saveHalf).toHaveBeenCalledWith(
      THIS_MONTH, 'a', expect.arrayContaining([expect.objectContaining({ amount: 42000 })]), null, null,
    ))
    await waitFor(() => expect(panelEl()).toBeNull())
    expect(toast()).toBe('Inskickad. Nu väntar månaden på Sam.')
  })

  it('says that the month is complete when it was the last half', async () => {
    vi.mocked(draftsStore.listDrafts).mockResolvedValueOnce([draft('b', 31200)]).mockResolvedValue([])
    vi.mocked(draftsStore.saveHalf).mockResolvedValue({ status: 'finalized', updated_at: null })
    renderSalaries()
    await press(SUBMIT)
    await firstAmount()
    vi.mocked(salaryStore.list).mockResolvedValue([baseRow()])
    await save()
    expect(await within(await month()).findByText(PAYS)).toBeInTheDocument()
    expect(toast()).toBe('Båda är inne. Månaden är klar!')
  })

  it('on a failed save keeps the panel open with what was written, and says so in it', async () => {
    vi.mocked(draftsStore.saveHalf).mockRejectedValue(new Error('network down'))
    renderSalaries()
    await press(SUBMIT)
    await writeFirst('41000')
    await save()
    expect(await panel().findByText('Kunde inte spara — försök igen.')).toBeInTheDocument()
    expect(amounts()[0]).toHaveValue('41 000')
    // Not a success: the button is usable again.
    expect(panel().getByRole('button', { name: 'Skicka in' })).toBeEnabled()
  })

  it('says so when the server refuses the slot', async () => {
    vi.mocked(draftsStore.saveHalf).mockRejectedValue(new draftsStore.SalaryHalfForbidden())
    renderSalaries()
    await press(SUBMIT)
    await firstAmount()
    await save()
    expect(await panel().findByRole('alert')).toHaveTextContent('Du kan bara skicka in din egen lön.')
  })

  it('doesn’t save an amount that is not one, and points it out', async () => {
    renderSalaries()
    await press(SUBMIT)
    await writeFirst('41 tusen')
    expect(panel().getByText('Skriv beloppet med siffror.')).toBeInTheDocument()
    await save()
    expect(amounts()[0]).toHaveFocus()
    expect(amounts()[0]).toHaveAttribute('aria-invalid', 'true')
    expect(draftsStore.saveHalf).not.toHaveBeenCalled()
  })
})

describe('An emailed half', () => {
  it('shows at once with its amount and where it came from, and no transfer while the month waits', async () => {
    vi.mocked(draftsStore.listDrafts).mockResolvedValue([draft('b', 38900)])
    renderSalaries()
    const line = await screen.findByRole('button', { name: SAMS })
    expect(line).toHaveTextContent(kr('38 900'))
    // Who the month is waiting on.
    expect(within(await month()).getByText('Väntar på dig')).toBeInTheDocument()
    // Never a transfer or a share for a waiting month.
    expect(page().queryByText(/betalar/)).not.toBeInTheDocument()
    expect(page().queryByText(/kr var$/)).not.toBeInTheDocument()
    await user().click(line)
    await firstAmount()
    expect(panel().getByText('Inskickad via e-post · 3 okt')).toBeInTheDocument()
  })

  it('is changed against the exact version it was read with', async () => {
    vi.mocked(draftsStore.listDrafts).mockResolvedValue([draft('b', 38900, 'email', 'bonus')])
    renderSalaries()
    await press(SAMS)
    expect(await firstAmount()).toHaveValue('38 900')
    expect(panel().getByLabelText(/Anteckning/)).toHaveValue('bonus')
    await save()
    await waitFor(() => expect(draftsStore.saveHalf).toHaveBeenCalledWith(THIS_MONTH, 'b', [{ label: 'Lön', amount: 38900 }], 'bonus', DRAFT_AT))
  })

  it('on a conflict keeps the panel open with what was written, and offers to read it again', async () => {
    vi.mocked(draftsStore.listDrafts).mockResolvedValue([draft('b', 38900)])
    vi.mocked(draftsStore.saveHalf).mockRejectedValue(new draftsStore.SalaryHalfConflict())
    renderSalaries()
    await press(SAMS)
    await writeFirst('40000')
    await save()
    expect(await panel().findByRole('alert')).toHaveTextContent('Någon annan ändrade precis den här lönen. Ladda om och försök igen.')
    expect(amounts()[0]).toHaveValue('40 000')

    vi.mocked(draftsStore.listDrafts).mockResolvedValue([{ ...draft('b', 39500), updated_at: '2026-10-04T09:00:00.654321+00:00' }])
    await user().click(panel().getByRole('button', { name: 'Ladda om' }))
    await waitFor(() => expect(amounts()[0]).toHaveValue('39 500'))
    expect(panel().queryByRole('alert')).not.toBeInTheDocument()
  })

  it('when the month was finished meanwhile, opens as a change of the finished month with what was written', async () => {
    vi.mocked(draftsStore.saveHalf).mockResolvedValue({ status: 'already_logged', updated_at: null })
    renderSalaries()
    await press(SUBMIT)
    await writeFirst('42000')
    // Between opening and saving, the other person completed the month.
    vi.mocked(salaryStore.list).mockResolvedValue([baseRow()])
    await save()
    expect(await panel().findByText('Månaden blev klar under tiden — dina ändringar ligger nu på den färdiga månaden')).toBeInTheDocument()
    expect(panel().getByText('Redigera din lön')).toBeInTheDocument()
    expect(amounts()[0]).toHaveValue('42 000')
    // Saving now changes the finished month — never creates a second one.
    await save()
    await waitFor(() => expect(salaryStore.update).toHaveBeenCalledWith(expect.objectContaining({ id: 'sub-1', income_a: 42000 })))
  })
})

describe('A complete month', () => {
  it('shows the transfer, and changing Sam’s half recomputes it (golden values) and says that it was changed', async () => {
    let rows: SalarySubmission[] = [baseRow()]
    vi.mocked(salaryStore.list).mockImplementation(async () => rows)
    vi.mocked(salaryStore.update).mockImplementation(async (record) => {
      rows = [{ ...record, updated_at: new Date().toISOString() }]
      return rows[0]
    })
    renderSalaries()
    // Alex pays Sam 4 250 kr, and each gets 35 450 kr.
    expect(await month()).toHaveTextContent('Alex betalar Sam')
    expect(await month()).toHaveTextContent(kr('4 250'))
    expect(within(await month()).getByText(/^Ni får 35\s450\skr var$/)).toBeInTheDocument()
    // The drawing has what each earned, what is given, and what both end up with.
    const written = [...document.querySelectorAll('main .lo-split :is(p, .lo-gives > b)')].map((one) => one.textContent!.replace(/\s/g, ' '))
    expect(written).toEqual(['Alex ger Sam', '4 250 kr', '35 450 krvar till er båda'])
    expect(screen.getByRole('button', { name: MINE })).toHaveTextContent(kr('39 700'))
    expect(screen.getByRole('button', { name: SAMS })).toHaveTextContent(kr('31 200'))

    // 33 000 + 1 250 = 34 250.
    await press(SAMS)
    expect(panel().getByText('Klar 1 sep')).toBeInTheDocument()
    await writeFirst('33000')
    await user().click(panel().getByRole('button', { name: 'Lägg till inkomst' }))
    await user().type(panel().getAllByLabelText('Inkomstens namn')[1], 'Barnbidrag')
    await user().type(amounts()[1], '1250')
    // What it will come to is shown before it is saved.
    expect(panel().getByText(/^Med detta: Alex betalar Sam 2\s725\skr\. Var och en får 36\s975\skr\.$/)).toBeInTheDocument()
    await save()

    await waitFor(() => expect(salaryStore.update).toHaveBeenCalledTimes(1))
    expect(vi.mocked(salaryStore.update).mock.calls[0][0]).toMatchObject({
      id: 'sub-1', created_at: '2026-09-01T10:00:00.000Z', person_a_name: 'Alex', person_b_name: 'Sam',
      income_a: 39700, income_b: 34250, transfer_amount: 2725, transfer_from: 'a', transfer_to: 'b', equal_share: 36975,
    })
    expect(await within(await month()).findByText(/^Alex betalar Sam 2\s725\skr$/)).toBeInTheDocument()
    expect(within(await month()).getByText(/^Ni får 36\s975\skr var$/)).toBeInTheDocument()
    await press(SAMS)
    expect(panel().getByText(/^Klar 1 sep · Ändrad \d+ \w+$/)).toBeInTheDocument()
  })

  it('says that you are even when nothing has to move', async () => {
    vi.mocked(salaryStore.list).mockResolvedValue([baseRow({ income_a: 35450, income_b: 35450, transfer_amount: 0 })])
    renderSalaries()
    expect(await month()).toHaveTextContent(/Ni får 35\s450\skr var.*Ingenting behöver flyttas/)
    expect(page().queryByText(/betalar/)).not.toBeInTheDocument()
  })

  it('on a conflict keeps the panel open with what was written and says so', async () => {
    vi.mocked(salaryStore.list).mockResolvedValue([baseRow()])
    vi.mocked(salaryStore.update).mockRejectedValue(new PersistenceError('conflict'))
    renderSalaries()
    await press(SAMS)
    await writeFirst('33000')
    await save()
    expect(await panel().findByRole('alert')).toHaveTextContent('Någon annan ändrade precis den här lönen. Ladda om och försök igen.')
    expect(amounts()[0]).toHaveValue('33 000')
  })

  it('on any other failure keeps the panel open and says so in it', async () => {
    vi.mocked(salaryStore.list).mockResolvedValue([baseRow()])
    vi.mocked(salaryStore.update).mockRejectedValue(new Error('boom'))
    renderSalaries()
    await press(MINE)
    await firstAmount()
    await save()
    expect(await panel().findByText('Kunde inte spara — försök igen.')).toBeInTheDocument()
  })
})

describe('The year', () => {
  const REMOVE = `Ta bort ${monthLabel(THIS_MONTH, 'sv')}`
  const pickMonth = (index = 0) => screen.findAllByRole('button', { name: new RegExp('^' + monthLabel(THIS_MONTH, 'sv')) }).then((all) => user().click(all[index]))

  it('sums the year, and shows a month sent in twice as two, each under its own id', async () => {
    vi.mocked(salaryStore.list).mockResolvedValue([baseRow(), baseRow({ id: 'sub-0', created_at: '2026-08-01T10:00:00.000Z' })])
    renderSalaries('year')
    expect(await screen.findByText(kr('141 800'))).toBeInTheDocument()
    const months = screen.getAllByRole('button', { name: new RegExp('^' + monthLabel(THIS_MONTH, 'sv')) })
    expect(months).toHaveLength(2)
    expect(months.filter((one) => /Dubblett/.test(one.getAttribute('aria-label')!))).toHaveLength(1)
    // Each opens its own row. The one that doesn't count says what it is.
    await user().click(months.find((one) => /Dubblett/.test(one.getAttribute('aria-label')!))!)
    expect(await screen.findByText('Dubblett.')).toBeInTheDocument()
    await pressInMenu('Skicka resultatet igen')
    expect(emailStore.requestResultsEmail).toHaveBeenCalledWith('sub-0')
  })

  it('removes a month only after a question', async () => {
    vi.mocked(salaryStore.list).mockResolvedValue([baseRow()])
    vi.mocked(salaryStore.remove).mockResolvedValue(0)
    renderSalaries('year')
    await pickMonth()
    await pressInMenu(REMOVE)
    await user().click(await screen.findByRole('button', { name: 'Avbryt' }))
    expect(salaryStore.remove).not.toHaveBeenCalled()

    await pressInMenu(REMOVE)
    vi.mocked(salaryStore.list).mockResolvedValue([])
    await user().click(await screen.findByRole('button', { name: 'Ta bort' }))
    expect(salaryStore.remove).toHaveBeenCalledWith('sub-1')
    expect(await screen.findByText('Ingen har skickat in än')).toBeInTheDocument()
    expect(toast()).toBe(`Lönerna för ${monthLabel(THIS_MONTH, 'sv')} är borttagna`)
  })

  it('keeps a month that couldn’t be removed, and says so', async () => {
    vi.mocked(salaryStore.list).mockResolvedValue([baseRow()])
    vi.mocked(salaryStore.remove).mockRejectedValue(new Error('offline'))
    renderSalaries()
    await month()
    await pressInMenu(REMOVE)
    await user().click(await screen.findByRole('button', { name: 'Ta bort' }))
    await waitFor(() => expect(toast()).toBe('Kunde inte ta bort — du kanske är offline.'))
    expect(await month()).toHaveTextContent(kr('4 250'))
  })
})

describe('Reminders and emails', () => {
  const REMIND = /månatlig lönepåminnelse/i, NOTIFY = /mejla när den andra har skickat in/i, RESULTS = /mejla resultatet när månaden är klar/i
  const DAY = { name: /skicka på dag/i }
  const openSettings = async (name = /^Påminnelser och mejl/) => {
    renderSalaries()
    await pressInMenu(name)
    // The panel opens when the menu has closed.
    await waitFor(() => expect(panelEl()).not.toBeNull())
  }
  const theSwitch = (name: RegExp) => panel().getByRole('switch', { name })
  const day = () => panel().getByRole('combobox', DAY)

  it('says in the menu when the reminder is sent, and saves another day', async () => {
    await openSettings(/^Påminnelser och mejl.*Påminnelse dag 25 varje månad/)
    await user().selectOptions(day(), '10')
    expect(settingsStore.saveSalaryReminderSettings).toHaveBeenCalledWith({ ...ALL_ON, send_day: 10 })
    await user().click(panel().getByRole('button', { name: 'Stäng' }))
    expect(await inMenu(/Påminnelse dag 10 varje månad/)).toBeInTheDocument()
  })

  it('a failed save puts the switch back and says so', async () => {
    vi.mocked(settingsStore.saveSalaryReminderSettings).mockRejectedValue(new Error('network'))
    await openSettings()
    await user().click(theSwitch(REMIND))
    await waitFor(() => expect(theSwitch(REMIND)).toBeChecked())
    expect(toast()).toBe('Kunde inte spara påminnelsen — försök igen.')
    await user().click(theSwitch(RESULTS))
    await waitFor(() => expect(theSwitch(RESULTS)).toBeChecked())
    expect(toast()).toBe('Kunde inte spara inställningen — försök igen.')
  })

  it('with the reminder off, the day can’t be chosen but still shows; turning it on brings it back', async () => {
    vi.mocked(settingsStore.loadSalaryReminderSettings).mockResolvedValue({ settings: { ...ALL_ON, enabled: false, send_day: 12 }, unknown: false })
    await openSettings()
    expect(theSwitch(REMIND)).not.toBeChecked()
    expect(day()).toBeDisabled()
    expect(day()).toHaveValue('12')
    await user().click(theSwitch(REMIND))
    expect(day()).toBeEnabled()
    expect(settingsStore.saveSalaryReminderSettings).toHaveBeenCalledWith({ ...ALL_ON, send_day: 12 })
  })

  it('claims nothing while the settings are read', async () => {
    vi.mocked(settingsStore.loadSalaryReminderSettings).mockReturnValue(new Promise(() => {}))
    await openSettings()
    expect(day()).toHaveValue('')
    for (const name of [REMIND, NOTIFY, RESULTS]) {
      expect(theSwitch(name)).toBeDisabled()
      expect(theSwitch(name)).not.toBeChecked()
      expect(theSwitch(name).closest('[aria-busy]')).toHaveAttribute('aria-busy', 'true')
    }
    await user().click(panel().getByRole('button', { name: 'Stäng' }))
    expect(await inMenu(/^Påminnelser och mejl/)).not.toHaveTextContent(/Påminnelse dag|avstängd/)
  })

  it('says so when they couldn’t be read', async () => {
    vi.mocked(settingsStore.loadSalaryReminderSettings).mockResolvedValue({ settings: ALL_ON, unknown: true })
    await openSettings()
    expect(panel().getByText(/Kunde inte läsa inställningen/)).toBeInTheDocument()
  })

  it('a switch saves all of the settings with only that one changed', async () => {
    await openSettings()
    await user().click(theSwitch(NOTIFY))
    expect(settingsStore.saveSalaryReminderSettings).toHaveBeenCalledWith({ ...ALL_ON, notify_partner: false })
    expect(theSwitch(NOTIFY)).not.toBeChecked()
    expect(theSwitch(RESULTS)).toBeChecked()
  })

  it('one switch covers the results email and its button to confirm the transfer', async () => {
    await openSettings()
    expect(panel().getByText(/Den som ska betala får också en knapp för att bekräfta överföringen/)).toBeInTheDocument()
    expect(panel().getAllByRole('switch')).toHaveLength(3)
  })
})

describe('Sending the results again (D8)', () => {
  const RESEND = /^Skicka resultatet igen/
  const resend = () => inMenu(RESEND)
  const closeMenu = () => user().keyboard('{Escape}')
  const sentAt = (last_sent_at: string, queued = false) => new Map([['sub-1', { submission_id: 'sub-1', last_sent_at, queued }]])
  beforeEach(() => {
    vi.mocked(salaryStore.list).mockResolvedValue([baseRow()])
    vi.mocked(salaryStore.update).mockResolvedValue(baseRow())
  })

  it('asks for that month’s email, says so, and reads the status again', async () => {
    renderSalaries()
    await pressInMenu(RESEND)
    await waitFor(() => expect(toast()).toBe('Resultatet mejlas till er båda inom några minuter.'))
    expect(emailStore.requestResultsEmail).toHaveBeenCalledWith('sub-1')
    // Once to begin with, once after the request.
    await waitFor(() => expect(emailStore.listResultsEmailStatus).toHaveBeenCalledTimes(2))
  })

  it('says so when an email is already on its way, and when it failed', async () => {
    vi.mocked(emailStore.requestResultsEmail).mockResolvedValueOnce('already_queued').mockRejectedValueOnce(new Error('boom'))
    renderSalaries()
    await pressInMenu(RESEND)
    await waitFor(() => expect(toast()).toBe('Ett mejl är redan på väg.'))
    await pressInMenu(RESEND)
    await waitFor(() => expect(toast()).toBe('Kunde inte skicka — försök igen.'))
    expect(await resend()).not.toHaveAttribute('aria-disabled')
  })

  it('can’t be pressed again while it is sent', async () => {
    let finish: (answer: 'queued') => void = () => {}
    vi.mocked(emailStore.requestResultsEmail).mockReturnValue(new Promise((resolve) => { finish = resolve }))
    renderSalaries()
    await pressInMenu(RESEND)
    expect(await resend()).toHaveAttribute('aria-disabled', 'true')
    finish('queued')
    await waitFor(() => expect(screen.getByRole('menuitem', { name: RESEND })).not.toHaveAttribute('aria-disabled'))
  })

  it('shows when it was last sent, or that one is on its way', async () => {
    vi.mocked(emailStore.listResultsEmailStatus).mockResolvedValue(sentAt('2026-10-05T08:00:00.000Z'))
    const { unmount } = renderSalaries()
    await month()
    expect(await resend()).toHaveTextContent('Senast mejlat 5 okt')
    await closeMenu()
    unmount()
    vi.mocked(emailStore.listResultsEmailStatus).mockResolvedValue(sentAt('2026-10-05T08:00:00.000Z', true))
    renderSalaries()
    await month()
    expect(await resend()).toHaveTextContent('Ett mejl är på väg')
  })

  it('calls for it when the month was changed after the last one', async () => {
    vi.mocked(salaryStore.list).mockResolvedValue([baseRow({ updated_at: '2026-10-10T10:00:00.000Z' })])
    vi.mocked(emailStore.listResultsEmailStatus).mockResolvedValue(sentAt('2026-10-05T08:00:00.000Z'))
    renderSalaries()
    expect(await screen.findByText('Månaden har ändrats sedan senaste mejlet')).toBeInTheDocument()
    await press('Mejla igen')
    expect(emailStore.requestResultsEmail).toHaveBeenCalledWith('sub-1')
    await waitFor(() => expect(toast()).toBe('Resultatet mejlas till er båda inom några minuter.'))
  })

  it('is quiet, and claims nothing, for a month without a known email', async () => {
    renderSalaries()
    await month()
    expect(page().queryByText(/har ändrats/)).not.toBeInTheDocument()
    expect(await resend()).not.toHaveTextContent(/Senast mejlat|Ett mejl är på väg/)
  })

  it('after a change of a complete month, offers to email the new result', async () => {
    renderSalaries()
    await press(MINE)
    await firstAmount()
    await save()
    expect(await screen.findByRole('button', { name: 'Mejla det nya resultatet' })).toBeInTheDocument()
    expect(emailStore.requestResultsEmail).not.toHaveBeenCalled()
    await press('Mejla det nya resultatet')
    expect(emailStore.requestResultsEmail).toHaveBeenCalledWith('sub-1')
    await waitFor(() => expect(toast()).toBe('Resultatet mejlas till er båda inom några minuter.'))
  })

  it('doesn’t offer it after a half of a month that still waits', async () => {
    vi.mocked(salaryStore.list).mockResolvedValue([])
    renderSalaries()
    await press(SUBMIT)
    await firstAmount()
    await save()
    await waitFor(() => expect(draftsStore.saveHalf).toHaveBeenCalled())
    await waitFor(() => expect(panelEl()).toBeNull())
    expect(screen.queryByRole('button', { name: 'Mejla det nya resultatet' })).not.toBeInTheDocument()
  })
})

describe('When the salaries can’t be read (plan 204)', () => {
  const FAILED = 'Kunde inte hämta lönerna.'
  const answer = (source: 'cloud' | 'failed', rows: SalarySubmission[] = []) => async () => {
    reportRead('salary_submissions', source)
    return rows
  }
  const shownMonth = () => screen.queryByRole('region', { name: monthTitle(THIS_MONTH, 'sv') })
  afterEach(() => { reportRead('salary_submissions', 'cloud') })

  it('says so instead of claiming that nothing is sent in, until a later read is good', async () => {
    vi.mocked(salaryStore.list).mockImplementation(answer('failed'))
    renderSalaries()
    expect(await screen.findByText(FAILED)).toBeInTheDocument()
    expect(shownMonth()).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /skicka in|lägg till/i })).not.toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Försök igen' }))
    expect(reloadApp).toHaveBeenCalledTimes(1)

    act(() => { reportRead('salary_submissions', 'cloud') })
    expect(screen.getByText('Ingen har skickat in än')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: SUBMIT })).toBeInTheDocument()
    expect(screen.queryByText(FAILED)).not.toBeInTheDocument()
  })

  it('doesn’t call the year empty either', async () => {
    vi.mocked(salaryStore.list).mockImplementation(answer('failed'))
    renderSalaries('year')
    expect(await screen.findByText(FAILED)).toBeInTheDocument()
    expect(page().queryByText(/^Inga månader/)).not.toBeInTheDocument()
  })

  it('keeps showing a half sent by email, next to the message that the rest is missing', async () => {
    vi.mocked(salaryStore.list).mockImplementation(answer('failed'))
    vi.mocked(draftsStore.listDrafts).mockResolvedValue([draft('b', 38900)])
    renderSalaries()
    expect(await screen.findByText(FAILED)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: SAMS })).toHaveTextContent(kr('38 900'))
    expect(shownMonth()).toBeInTheDocument()
  })

  it('shows the normal start after a good, empty read', async () => {
    vi.mocked(salaryStore.list).mockImplementation(answer('cloud'))
    renderSalaries()
    expect(await screen.findByText('Ingen har skickat in än')).toBeInTheDocument()
    expect(screen.queryByText(FAILED)).not.toBeInTheDocument()
  })

  it('shows the months saved on this device after a failed read', async () => {
    vi.mocked(salaryStore.list).mockImplementation(answer('failed', [baseRow()]))
    renderSalaries()
    expect(await month()).toHaveTextContent(kr('4 250'))
    expect(screen.queryByText(FAILED)).not.toBeInTheDocument()
  })
})

describe('Importing a backup', () => {
  const pick = (container: HTMLElement) => {
    const file = new File(['{}'], 'backup.json', { type: 'application/json' })
    fireEvent.change(container.querySelector('input[type="file"]')!, { target: { files: [file] } })
  }

  it('that stops half-way shows the months that wait on this device, and the save error', async () => {
    const { container } = renderSalaries()
    await waitFor(() => expect(salaryStore.list).toHaveBeenCalled())
    vi.mocked(salaryStore.importJSON).mockImplementation(async () => {
      vi.mocked(salaryStore.list).mockResolvedValue([baseRow()])
      throw new PersistenceError('offline', { queued: true })
    })
    pick(container)
    await waitFor(() => expect(toast()).toBe('Ingen anslutning. Ändringen sparades inte i molnet.'))
    expect(await within(await month()).findByText(PAYS)).toBeInTheDocument()
  })

  it('that can’t be read keeps its own text', async () => {
    vi.mocked(salaryStore.importJSON).mockRejectedValue(new Error('No submissions found in that file.'))
    const { container } = renderSalaries()
    await waitFor(() => expect(salaryStore.list).toHaveBeenCalled())
    pick(container)
    await waitFor(() => expect(toast()).toBe('Importen misslyckades: No submissions found in that file.'))
  })
})
