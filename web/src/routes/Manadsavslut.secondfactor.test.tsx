// @vitest-environment jsdom
// Plan 170, Stage 4: what the user sees when bank purchases need a code from the
// authenticator app. Only the Supabase client is mocked, and it answers like the
// server does: the function refuses with `mfa_required`, and the inbox is EMPTY,
// without an error. So a missing question shows up here as "nothing to sort" or
// as a purchase that was saved without its row being marked.
import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { defaultSettings, type Item } from '../lib/manadsavslut'
import * as Store from '../lib/manadsavslut-store'
import { PersistenceError } from '../lib/persistence-error'
import type { createSupabaseMock } from '../lib/testSupabaseMock'
import { cloudResult, fresh, hoursAgo, importFile, inDays, openSorting, press, renderMonthEnd, review, sortAs, toast, waiting } from '../test/monthEnd'
import { redirectTo } from './manadsavslut/redirect'

const state = vi.hoisted(() => ({
  mock: undefined as unknown as ReturnType<typeof createSupabaseMock>,
  /** The actions the bank-feed function has carried out, not the refused ones. */
  done: [] as string[],
  refused: [] as string[],
}))
vi.mock('../lib/supabase', async () => {
  const { createSupabaseMock: createMock } = await import('../lib/testSupabaseMock')
  const mock = createMock()
  state.mock = mock
  const answers: Record<string, unknown> = {
    sync: { accounts: [{ id: 'acc1', inserted: 2, pending: 0, skipped: 0 }] },
    list_banks: { banks: [{ name: 'Fiktiv Bank', country: 'SE', max_validity_days: 180 }] },
    start: { url: 'https://bank.example/auth' },
    disconnect: { removed_accounts: 1 },
  }
  const invoke = async (_name: string, { body }: { body: { action: string } }) => {
    const { factors, aal } = mock.control
    if (aal !== 'aal2' && factors.some((f) => f.status === 'verified')) {
      state.refused.push(body.action)
      return { data: null, error: { name: 'FunctionsHttpError', message: 'x', context: new Response('{"error":"mfa_required"}', { status: 403 }) } }
    }
    state.done.push(body.action)
    return { data: answers[body.action], error: null }
  }
  return { supabase: { ...mock.supabase, functions: { invoke } } }
})
vi.mock('../lib/manadsavslut-store')
vi.mock('@number-flow/react', () => import('../test/numberFlow'))
vi.mock('./manadsavslut/redirect', () => ({ redirectTo: vi.fn() }))

const APP = { id: 'app', factor_type: 'totp' as const, status: 'verified' as const }
const TITLE = 'Bekräfta med din autentiseringsapp'
const settings = defaultSettings()
/** Asks for the purchases that are here but need a code to be shown. */
const showThem = () => press('Skriv koden')
const question = () => screen.findByRole('dialog', { name: TITLE })
const noQuestion = () => expect(screen.queryByRole('dialog', { name: TITLE })).not.toBeInTheDocument()
const enterCode = async (code: string) => userEvent.type(within(await question()).getByLabelText('Kod (6 siffror)'), code)
const cancel = async () => userEvent.click(within(await question()).getByRole('button', { name: 'Avbryt' }))
const reload = () => renderMonthEnd('sort')
const inboxStates = () => state.mock.tables.bank_inbox.map((r) => r.state)

beforeEach(() => {
  vi.clearAllMocks()
  localStorage.clear()
  state.done.length = 0
  state.refused.length = 0
  const { control, tables } = state.mock
  control.failing.clear()
  control.errors = {}
  control.user = { id: 'me' }
  control.factors = [{ ...APP }]
  control.aal = 'aal1'
  tables.bank_accounts = [{
    id: 'acc1', user_id: 'me', household_id: 'h', display_name: 'Kort 1', masked_identifier: null, currency: 'SEK', fronted_by: 'a',
    last_sync_at: hoursAgo(1), aspsp_name: 'Fiktiv Bank', aspsp_country: 'SE', consent_valid_until: inDays(5), created_at: '2026-11-01T00:00:00Z',
  }]
  tables.bank_inbox = [
    { id: 'r1', account_id: 'acc1', date_purchased: '2026-11-28', description: 'ICA Maxi', charge: 249, state: 'new', created_at: '2026-12-01T10:00:00Z' },
    { id: 'r2', account_id: 'acc1', date_purchased: '2026-11-29', description: 'Coop', charge: 80, state: 'new', created_at: '2026-12-01T10:00:01Z' },
  ]
  vi.mocked(Store.cachedSnapshot).mockReturnValue({ items: [], payments: [], settings })
  vi.mocked(Store.listItemsDetailed).mockResolvedValue(cloudResult())
  vi.mocked(Store.listPayments).mockResolvedValue([])
  vi.mocked(Store.getSettings).mockResolvedValue(settings)
  vi.mocked(Store.addItems).mockImplementation(async (d) => d.map((x, i) => ({ ...x, id: 'i' + i, created_at: '' }) as Item))
})

describe('purchases that need a code', () => {
  it('the page opens without asking, and says that there are some; the right code shows them', async () => {
    reload()
    expect(await screen.findByText('Skriv koden från din app för att se nya köp')).toBeInTheDocument()
    noQuestion()
    expect(waiting()).toBe(0)
    expect(screen.queryByRole('heading', { name: 'Dina köp är sorterade' })).not.toBeInTheDocument()

    await showThem()
    const dialog = await question()
    expect(dialog).toHaveTextContent('Öppna appen och skriv koden som visas för Hemma OS.')
    expect(within(dialog).getByLabelText('Kod (6 siffror)')).toHaveFocus()
    await enterCode('123456')
    await waitFor(() => expect(waiting()).toBe(2))
    noQuestion()
    expect(toast()).toBe('')
  })

  it('on the first view too', async () => {
    renderMonthEnd()
    expect(await screen.findByText(/^Skriv koden från din app för att se nya köp\./)).toBeInTheDocument()
    noQuestion()
    expect(screen.queryByText(/^Dina köp är sorterade/)).not.toBeInTheDocument()
  })

  it('a check that was due is made once the code is entered', async () => {
    state.mock.tables.bank_accounts[0].last_sync_at = hoursAgo(9)
    reload()
    await showThem()
    await enterCode('123456')
    await waitFor(() => expect(state.done).toEqual(['sync']))
    expect(waiting()).toBe(2)
  })

  it('says that a wrong code is wrong, stays open, and takes the next one', async () => {
    reload()
    await showThem()
    await enterCode('000000')
    const dialog = await question()
    expect(await within(dialog).findByRole('alert')).toHaveTextContent('Koden stämmer inte. Vänta på nästa kod i appen och försök igen.')
    const field = within(dialog).getByLabelText('Kod (6 siffror)')
    expect(field).toHaveValue('')
    expect(field).toHaveFocus()
    expect(field).toHaveAccessibleDescription(/Koden stämmer inte/)
    expect(waiting()).toBe(0)

    await enterCode('123456')
    await waitFor(() => expect(waiting()).toBe(2))
  })

  it('stops without an error when the user cancels, and asks again next time', async () => {
    reload()
    await showThem()
    await cancel()
    await waitFor(noQuestion)
    expect(toast()).toBe('')
    expect(waiting()).toBe(0)
    const button = screen.getByRole('button', { name: 'Skriv koden' })
    await waitFor(() => expect(button).toHaveFocus())

    await showThem()
    expect(within(await question()).getByLabelText('Kod (6 siffror)')).toHaveValue('')
  })

  it('sends a complete code once, also when Enter follows', async () => {
    const verify = vi.spyOn(state.mock.supabase.auth.mfa, 'challengeAndVerify')
    reload()
    await showThem()
    await enterCode('123456{Enter}')
    await waitFor(() => expect(waiting()).toBe(2))
    expect(verify).toHaveBeenCalledTimes(1)
    verify.mockRestore()
  })

  it('closes the question when the user leaves the page, and fetches nothing', async () => {
    const { router } = reload()
    await showThem()
    await question()
    await router.navigate('/') // the phone's back button
    await screen.findByText('Home')
    await waitFor(noQuestion)
    await new Promise((resolve) => setTimeout(resolve, 20))
    expect(state.done).toEqual([])
  })

  it.each([
    ['the user has no factor', [], 'aal1'],
    ['a code has been entered', [APP], 'aal2'],
  ] as const)('does not ask when %s', async (_what, factors, aal) => {
    Object.assign(state.mock.control, { factors: [...factors], aal })
    reload()
    await waitFor(() => expect(waiting()).toBe(2))
    await press('Kolla banken')
    await waitFor(() => expect(state.done).toEqual(['sync']))
    noQuestion()
  })
})

describe('"Kolla banken" when a code is needed', () => {
  // Opened while no code was needed; then this session has to enter one.
  async function open() {
    state.mock.control.aal = 'aal2'
    const page = reload()
    await waitFor(() => expect(waiting()).toBe(2))
    state.mock.control.aal = 'aal1'
    return page
  }

  it('asks for the code instead of saying that there is nothing new, and then checks', async () => {
    await open()
    await press('Kolla banken')
    await question()
    expect(toast()).toBe('')
    expect(state.refused).toEqual(['sync'])
    await enterCode('123456')
    await waitFor(() => expect(state.done).toEqual(['sync']))
  })

  it('does not ask on another page when the user has left while it was checking', async () => {
    const { router } = await open()
    let answer = () => {}
    const slow = vi.spyOn(state.mock.supabase.auth.mfa, 'getAuthenticatorAssuranceLevel')
      .mockReturnValueOnce(new Promise((resolve) => { answer = () => resolve({ data: { currentLevel: 'aal1', nextLevel: 'aal1', currentAuthenticationMethods: [] }, error: null } as never) }))
    // The function lets this one through, so that the inbox check is what refuses.
    state.mock.control.factors = []
    await press('Kolla banken')
    await waitFor(() => expect(slow).toHaveBeenCalled())
    state.mock.control.factors = [{ ...APP }]
    await router.navigate('/')
    await screen.findByText('Home')
    answer()
    await new Promise((resolve) => setTimeout(resolve, 20))
    noQuestion()
    slow.mockRestore()
  })

  it('sorting asks before anything is saved, and cancelling saves nothing and keeps the purchase', async () => {
    await open()
    await openSorting()
    await sortAs('ICA Maxi', 'Dela')
    await question()
    expect(Store.addItems).not.toHaveBeenCalled()
    await cancel()
    await waitFor(noQuestion)
    await waitFor(() => expect(fresh()).toEqual(['Coop', 'ICA Maxi']))
    expect(Store.addItems).not.toHaveBeenCalled()
    expect(inboxStates()).toEqual(['new', 'new'])
    expect(toast()).toBe('')
  })

  it('sorting saves the item once and marks its row after the right code', async () => {
    await open()
    await openSorting()
    await sortAs('ICA Maxi', 'Dela')
    await enterCode('123456')
    await waitFor(() => expect(inboxStates()).toEqual(['imported', 'new']))
    expect(Store.addItems).toHaveBeenCalledTimes(1)
    expect(fresh()).toEqual(['Coop'])
  })

  // As before plan 170: not being able to check is no reason to refuse.
  function noAnswerFromAuth() {
    state.mock.control.failing.add('listFactors')
    state.mock.control.errors.listFactors = Object.assign({ message: 'Failed to fetch', status: 0 }, { name: 'AuthRetryableFetchError' })
  }

  it.each([
    ['without a factor', []],
    ['with a factor', [APP]],
  ])('sorting saves the item when the check gets no answer, and says that the row is not marked: %s', async (_who, factors) => {
    await open()
    await openSorting()
    state.mock.control.factors = [...factors]
    noAnswerFromAuth()
    await sortAs('ICA Maxi', 'Dela')
    expect(await screen.findByText('Sparat, men banklistan kunde inte uppdateras')).toBeInTheDocument()
    noQuestion()
    expect(Store.addItems).toHaveBeenCalledTimes(1)
    expect(inboxStates()).toEqual(['new', 'new'])
    expect(fresh()).toEqual(['Coop'])
  })

  it('sorting keeps the item on the device without a connection, and leaves the row', async () => {
    await open()
    await openSorting()
    noAnswerFromAuth()
    vi.mocked(Store.addItems).mockImplementation(async (drafts) => {
      vi.mocked(Store.listItemsDetailed).mockResolvedValue({ ...cloudResult(drafts.map((d, i) => ({ ...d, id: 'q' + i, created_at: '' }) as Item)), source: 'cache', degraded: true })
      throw new PersistenceError('offline', { queued: true })
    })
    await sortAs('ICA Maxi', 'Dela')
    await waitFor(() => expect(Store.addItems).toHaveBeenCalledTimes(1))
    noQuestion()
    await waitFor(() => expect(fresh()).toEqual(['Coop']))
    expect(inboxStates()).toEqual(['new', 'new'])
  })
})

describe('the rest of the bank feed when a code is needed', () => {
  it('Förnya on the page goes to the bank after the code', async () => {
    reload()
    await press('Förnya kopplingen till Kort 1')
    await question()
    expect(redirectTo).not.toHaveBeenCalled()
    await enterCode('123456')
    await waitFor(() => expect(redirectTo).toHaveBeenCalledWith('https://bank.example/auth'))
  })

  it('Förnya can be pressed again after the question was cancelled, and nothing opened', async () => {
    reload()
    await press('Förnya kopplingen till Kort 1')
    await cancel()
    await waitFor(() => expect(screen.getByRole('button', { name: 'Förnya kopplingen till Kort 1' })).toBeEnabled())
    expect(redirectTo).not.toHaveBeenCalled()
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    expect(toast()).toBe('')
  })

  it('reading a file never asks: the skipped purchases are only a hint', async () => {
    reload()
    await screen.findByRole('button', { name: 'Skriv koden' })
    const csv = new File(['Datum;Text;Belopp\n2026-11-05;Spotify;119\n'], 'kort.csv', { type: 'text/csv' })
    await importFile(csv)
    await waitFor(() => expect(review()).toHaveTextContent('Spotify'))
    noQuestion()
  })
})
