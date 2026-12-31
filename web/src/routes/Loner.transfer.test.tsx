// @vitest-environment jsdom
// Plan 172 — Löner's transfer confirmation (only shown, D8). Per AGENTS.md
// ("Writes, failures, and cache/cloud disagreement"): a failed confirm or undo
// is SEEN and what was shown stays; one that races a change (40001) reads again
// and says so; and confirming never changes a sum on the page.
import { screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { usePersonIdentity } from '../components/usePersonIdentity'
import * as salaryStore from '../lib/salary-store'
import * as transferStore from '../lib/salary-transfer-store'
import { monthsToChoose } from '../lib/salary-year'
import { installNativeDialog } from '../test/nativeDialog'
import { answerWithNothing, asMap, baseRow, identityView, inMenu, month, page, panel, press, pressInMenu, renderSalaries, requested, THIS_MONTH, toast, user } from '../test/salaries'
import { monthLabel } from './loner-labels'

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

const CONFIRMED_AT = '2026-11-27T09:00:00.000Z'
const confirmedAs = (amount: number, via: 'app' | 'email' = 'app') => (
  { ...requested, confirmed_at: CONFIRMED_AT, confirmed_from: 'a' as const, confirmed_amount: amount, confirmed_via: via })
const MARK = 'Markera som överförd', UNDO = 'Ångra bekräftelse', RESEND = /^Skicka bekräftelsemejlet igen/, WAITS = 'Väntar på överföring'
const DONE = 'Överfört 27 nov'
/** Every "<number> kr" on the page, in order: the figures that never move (D8). */
const kronor = () => (document.body.textContent ?? '').match(/\d[\d\s]*\skr/g) ?? []
const button = async (name: string | RegExp) => within(await month()).queryByRole('button', { name })
const readAgain = (...rows: Parameters<typeof asMap>) => vi.mocked(transferStore.list).mockResolvedValue(asMap(...rows) as never)

beforeEach(() => {
  vi.mocked(salaryStore.list).mockResolvedValue([baseRow()])
  readAgain(requested)
})

describe('What the month says', () => {
  it('waits: says so, and the one who pays can mark it', async () => {
    renderSalaries()
    expect(await within(await month()).findByText(WAITS)).toBeInTheDocument()
    expect(await button(MARK)).toBeEnabled()
  })

  it('the one who gets it sees that it waits, but can’t mark it', async () => {
    vi.mocked(usePersonIdentity).mockReturnValue(identityView('b'))
    renderSalaries()
    expect(await within(await month()).findByText(WAITS)).toBeInTheDocument()
    expect(await button(MARK)).not.toBeInTheDocument()
  })

  it('made: when, however it was confirmed', async () => {
    readAgain(confirmedAs(4250))
    const { unmount } = renderSalaries()
    expect(await within(await month()).findByText(DONE)).toBeInTheDocument()
    expect(await button(/överförd|belopp/i)).not.toBeInTheDocument()
    unmount()
    readAgain(confirmedAs(4250, 'email'))
    renderSalaries()
    expect(await screen.findByText(DONE)).toBeInTheDocument()
  })

  it('changed since: both figures, and a button to confirm the new one', async () => {
    readAgain(confirmedAs(4000))
    renderSalaries()
    expect(await within(await month()).findByText(/^Bekräftat 4\s000\skr — beloppet är nu 4\s250\skr$/)).toBeInTheDocument()
    expect(await button('Bekräfta nytt belopp')).toBeInTheDocument()
  })

  it('from before this could be said: only a quiet button for the one who pays', async () => {
    readAgain()
    const { unmount } = renderSalaries()
    expect(await screen.findByRole('button', { name: MARK })).toHaveClass('btn-quiet')
    expect(page().queryByText(WAITS)).not.toBeInTheDocument()
    unmount()
    vi.mocked(usePersonIdentity).mockReturnValue(identityView('b'))
    renderSalaries()
    await month()
    expect(await button(MARK)).not.toBeInTheDocument()
  })

  it('an even month: nothing at all', async () => {
    vi.mocked(salaryStore.list).mockResolvedValue([baseRow({ transfer_amount: 0.2 })])
    renderSalaries()
    expect(await month()).toHaveTextContent('Ingenting behöver flyttas')
    await waitFor(() => expect(transferStore.list).toHaveBeenCalled())
    expect(await button(/överförd/)).not.toBeInTheDocument()
    expect(page().queryByText(WAITS)).not.toBeInTheDocument()
  })

  it('claims nothing when the confirmations can’t be read', async () => {
    vi.mocked(transferStore.list).mockRejectedValue(new Error('offline'))
    renderSalaries()
    expect(await month()).toHaveTextContent('Alex betalar Sam')
    await waitFor(() => expect(transferStore.list).toHaveBeenCalled())
    expect(page().queryByText(/väntar/i)).not.toBeInTheDocument()
    expect(await button(MARK)).not.toBeInTheDocument()
  })
})

describe('Confirming', () => {
  it('sends the figure that was seen, shows what the server says, and changes no sum (D8)', async () => {
    vi.mocked(transferStore.confirm).mockResolvedValue({ status: 'confirmed', confirmed_at: CONFIRMED_AT })
    renderSalaries()
    await screen.findByRole('button', { name: MARK })
    const before = kronor()
    expect(before.length).toBeGreaterThan(0)
    readAgain(confirmedAs(4250))
    await press(MARK)
    expect(transferStore.confirm).toHaveBeenCalledWith('sub-1', 'a', 4250)
    expect(await screen.findByText(DONE)).toBeInTheDocument()
    expect(kronor()).toEqual(before)
  })

  it('can be undone right away from the message', async () => {
    vi.mocked(transferStore.confirm).mockResolvedValue({ status: 'confirmed', confirmed_at: CONFIRMED_AT })
    vi.mocked(transferStore.undo).mockResolvedValue('undone')
    renderSalaries()
    await screen.findByRole('button', { name: MARK })
    readAgain(confirmedAs(4250))
    await press(MARK)
    expect(await screen.findByText('Markerad som överförd')).toBeInTheDocument()
    readAgain(requested)
    await user().click(within(document.querySelector<HTMLElement>('.undo-toast')!).getByRole('button', { name: 'Ångra' }))
    expect(transferStore.undo).toHaveBeenCalledWith('sub-1')
    expect(await screen.findByText(WAITS)).toBeInTheDocument()
  })

  it('says so when that undo fails, and the month stays confirmed', async () => {
    vi.mocked(transferStore.confirm).mockResolvedValue({ status: 'confirmed', confirmed_at: CONFIRMED_AT })
    vi.mocked(transferStore.undo).mockRejectedValue(new Error('network'))
    renderSalaries()
    await screen.findByRole('button', { name: MARK })
    readAgain(confirmedAs(4250))
    await press(MARK)
    await screen.findByText('Markerad som överförd')
    await user().click(within(document.querySelector<HTMLElement>('.undo-toast')!).getByRole('button', { name: 'Ångra' }))
    expect(await screen.findByText('Kunde inte ångra — försök igen.')).toBeInTheDocument()
    expect(screen.getByText(DONE)).toBeInTheDocument()
  })

  it('a failure says so, and the month still waits', async () => {
    vi.mocked(transferStore.confirm).mockRejectedValue(new Error('network'))
    renderSalaries()
    await press(MARK)
    await waitFor(() => expect(toast()).toBe('Kunde inte bekräfta — försök igen.'))
    expect(screen.getByText(WAITS)).toBeInTheDocument()
    expect(screen.queryByText(/^Överfört/)).not.toBeInTheDocument()
    expect(await button(MARK)).toBeEnabled()
  })

  it('40001 (the figure changed): reads the months and confirmations again, and says so', async () => {
    vi.mocked(transferStore.confirm).mockRejectedValue(new transferStore.SalaryTransferError('changed', '40001'))
    renderSalaries()
    await screen.findByRole('button', { name: MARK })
    const reads = () => [salaryStore.list, transferStore.list].map((read) => vi.mocked(read).mock.calls.length)
    const before = reads()
    vi.mocked(salaryStore.list).mockResolvedValue([baseRow({ transfer_amount: 4500 })])
    await press(MARK)
    await waitFor(() => expect(toast()).toBe('Beloppet har ändrats — kontrollera och bekräfta igen.'))
    reads().forEach((count, i) => expect(count).toBeGreaterThan(before[i]))
    expect(await month()).toHaveTextContent(/4\s500\skr/)
  })

  it('42501 (not the one who pays) says who can', async () => {
    vi.mocked(transferStore.confirm).mockRejectedValue(new transferStore.SalaryTransferError('nope', '42501'))
    renderSalaries()
    await press(MARK)
    await waitFor(() => expect(toast()).toBe('Bara den som betalar kan bekräfta överföringen.'))
  })
})

describe('Taking it back, and emails', () => {
  it('asks first, and then changes no sum', async () => {
    readAgain(confirmedAs(4250))
    vi.mocked(transferStore.undo).mockResolvedValue('undone')
    renderSalaries()
    await screen.findByText(DONE)
    const before = kronor()
    await press(UNDO)
    expect(panel().getByText('Månaden visas som ej överförd igen.')).toBeInTheDocument()
    expect(transferStore.undo).not.toHaveBeenCalled()
    readAgain(requested)
    await user().click(panel().getByRole('button', { name: UNDO }))
    expect(transferStore.undo).toHaveBeenCalledWith('sub-1')
    expect(await screen.findByText(WAITS)).toBeInTheDocument()
    expect(kronor()).toEqual(before)
  })

  it('does nothing when the question is answered with no', async () => {
    readAgain(confirmedAs(4250))
    renderSalaries()
    await press(UNDO)
    await user().click(panel().getByRole('button', { name: 'Avbryt' }))
    expect(transferStore.undo).not.toHaveBeenCalled()
  })

  it('a failure says so, and the month stays confirmed', async () => {
    readAgain(confirmedAs(4250))
    vi.mocked(transferStore.undo).mockRejectedValue(new Error('network'))
    renderSalaries()
    await press(UNDO)
    await user().click(panel().getByRole('button', { name: UNDO }))
    await waitFor(() => expect(toast()).toBe('Kunde inte ångra — försök igen.'))
    expect(screen.getByText(DONE)).toBeInTheDocument()
  })

  it('the one who gets it can’t take it back, but can remind the one who pays (S15)', async () => {
    vi.mocked(usePersonIdentity).mockReturnValue(identityView('b'))
    vi.mocked(transferStore.resendEmail).mockResolvedValue('queued')
    readAgain(confirmedAs(4250))
    const { unmount } = renderSalaries()
    await screen.findByText(DONE)
    expect(await button(UNDO)).not.toBeInTheDocument()
    unmount()
    readAgain(requested)
    renderSalaries()
    await press('Påminn Alex om överföringen')
    expect(transferStore.resendEmail).toHaveBeenCalledWith('sub-1')
    await waitFor(() => expect(toast()).toBe('Alex får en påminnelse via mejl inom några minuter.'))
    await inMenu(/^Skicka resultatet igen/)
    expect(screen.queryByRole('menuitem', { name: RESEND })).not.toBeInTheDocument()
  })

  it('the one who pays gets their own email again, and is told when that fails', async () => {
    vi.mocked(transferStore.resendEmail).mockResolvedValueOnce('queued').mockRejectedValueOnce(new Error('network'))
    renderSalaries()
    await screen.findByRole('button', { name: MARK })
    await pressInMenu(RESEND)
    expect(await button(/Påminn/)).not.toBeInTheDocument()
    expect(transferStore.resendEmail).toHaveBeenCalledWith('sub-1')
    await waitFor(() => expect(toast()).toBe('Bekräftelsemejlet skickas till den som betalar inom några minuter.'))
    await pressInMenu(RESEND)
    await waitFor(() => expect(toast()).toBe('Kunde inte skicka — försök igen.'))
  })
})

describe('An earlier month', () => {
  const earlier = monthsToChoose(THIS_MONTH).filter((one) => one < THIS_MONTH)[0]
  const tab = (waits: boolean) => screen.findByRole('button', { name: monthLabel(earlier, 'sv') + (waits ? ', något väntar' : '') })
  beforeEach(() => { vi.mocked(salaryStore.list).mockResolvedValue([baseRow({ month: earlier })]) })

  it('has a dot while its transfer waits, and can be marked from there', async () => {
    vi.mocked(transferStore.confirm).mockResolvedValue({ status: 'confirmed', confirmed_at: CONFIRMED_AT })
    renderSalaries()
    const waiting = await tab(true)
    expect(waiting.querySelector('i')).not.toBeNull()
    expect(screen.getByRole('link', { name: /Året.*1 tidigare månad väntar/ })).toBeInTheDocument()
    await user().click(waiting)
    expect(within(await month(earlier)).getByText(WAITS)).toBeInTheDocument()
    readAgain(confirmedAs(4250))
    await user().click(within(await month(earlier)).getByRole('button', { name: MARK }))
    expect(transferStore.confirm).toHaveBeenCalledWith('sub-1', 'a', 4250)
    expect(await screen.findByText(DONE)).toBeInTheDocument()
    expect(screen.queryByRole('link', { name: /väntar/ })).not.toBeInTheDocument()
  })

  it('opens from the year', async () => {
    renderSalaries('year')
    await press(new RegExp(`^${monthLabel(earlier, 'sv')}, Alex 39\\s700\\skr.*Alex betalar Sam 4\\s250\\skr, något väntar$`))
    expect(within(await month(earlier)).getByText(WAITS)).toBeInTheDocument()
  })

  it('has a dot when the figure was changed after it was confirmed', async () => {
    readAgain(confirmedAs(4000))
    renderSalaries()
    await user().click(await tab(true))
    expect(within(await month(earlier)).getByRole('button', { name: 'Bekräfta nytt belopp' })).toBeInTheDocument()
  })

  it('has none when it is from before this could be said, once it is made, or when that isn’t known', async () => {
    const without = async () => {
      const { unmount } = renderSalaries()
      await month()
      await waitFor(() => expect(transferStore.list).toHaveBeenCalled())
      expect((await tab(false)).querySelector('i')).toBeNull()
      unmount()
      vi.mocked(transferStore.list).mockClear()
    }
    readAgain()
    await without()
    readAgain(confirmedAs(4250))
    await without()
    vi.mocked(transferStore.list).mockRejectedValue(new Error('offline'))
    await without()
  })
})
