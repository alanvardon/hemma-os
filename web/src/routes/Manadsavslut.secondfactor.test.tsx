// @vitest-environment jsdom
// Plan 170, Stage 4: what the user sees when bank purchases need a code from the
// authenticator app. Only the Supabase client is mocked, and it answers like the
// server does: the function refuses with `mfa_required`, and the inbox is EMPTY,
// without an error. So a missing question shows up here as "Inga nya
// transaktioner" or as an import that marked nothing.
import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { createMemoryRouter, RouterProvider } from 'react-router-dom'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { ConfirmProvider } from '../components/useConfirm'
import { SecondFactorProvider } from '../components/useSecondFactor'
import { defaultSettings, type Item } from '../lib/manadsavslut'
import * as Store from '../lib/manadsavslut-store'
import { PersistenceError } from '../lib/persistence-error'
import type { createSupabaseMock } from '../lib/testSupabaseMock'
import Manadsavslut from './Manadsavslut'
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
vi.mock('./manadsavslut/redirect', () => ({ redirectTo: vi.fn() }))

const APP = { id: 'app', factor_type: 'totp' as const, status: 'verified' as const }
const TITLE = 'Bekräfta med din autentiseringsapp'
const settings = defaultSettings()
const inDays = (d: number) => new Date(Date.now() + d * 86_400_000).toISOString()

function renderRoute() {
  const router = createMemoryRouter([
    { path: '/manadsavslut', element: <Manadsavslut /> },
    { path: '/', element: <div>Home</div> },
  ], { initialEntries: ['/manadsavslut'] })
  render(<ConfirmProvider><SecondFactorProvider><RouterProvider router={router} /></SecondFactorProvider></ConfirmProvider>)
  return router
}

const click = async (name: string) => userEvent.click(await screen.findByRole('button', { name }))
const fetchNew = () => click('Hämta nya transaktioner')
const question = () => screen.findByRole('dialog', { name: TITLE })
const noQuestion = () => expect(screen.queryByRole('dialog', { name: TITLE })).not.toBeInTheDocument()
const enterCode = async (code: string) => userEvent.type(within(await question()).getByLabelText('Kod (6 siffror)'), code)
const cancel = async () => userEvent.click(within(await question()).getByRole('button', { name: 'Avbryt' }))
const review = () => document.querySelector('table.triage-table')
const toast = () => document.querySelector('.ma-toast')!.textContent
const inboxStates = () => state.mock.tables.bank_inbox.map((r) => r.state)

beforeEach(() => {
  vi.clearAllMocks()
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
    last_sync_at: '2026-12-01T08:00:00Z', aspsp_name: 'Fiktiv Bank', aspsp_country: 'SE', consent_valid_until: inDays(5), created_at: '2026-11-01T00:00:00Z',
  }]
  tables.bank_inbox = [
    { id: 'r1', account_id: 'acc1', date_purchased: '2026-11-28', description: 'ICA Maxi', charge: 249, state: 'new', created_at: '2026-12-01T10:00:00Z' },
    { id: 'r2', account_id: 'acc1', date_purchased: '2026-11-29', description: 'Coop', charge: 80, state: 'new', created_at: '2026-12-01T10:00:01Z' },
  ]
  vi.mocked(Store.cachedSnapshot).mockReturnValue({ items: [], payments: [], settings })
  vi.mocked(Store.listItemsDetailed).mockResolvedValue({ rows: [], source: 'cloud', degraded: false, rejectedRowCount: 0, diagnostics: [], allCloudRowsRejected: false })
  vi.mocked(Store.listPayments).mockResolvedValue([])
  vi.mocked(Store.getSettings).mockResolvedValue(settings)
  vi.mocked(Store.addItems).mockImplementation(async (d) => d.map((x, i) => ({ ...x, id: 'i' + i, created_at: '' }) as Item))
})

describe('Hämta when a code is needed', () => {
  it('asks for the code instead of saying that there is nothing new, and goes on with the right one', async () => {
    renderRoute()
    await fetchNew()
    const dialog = await question()
    expect(dialog).toHaveTextContent('Öppna appen och skriv koden som visas för Hemma OS.')
    expect(within(dialog).getByLabelText('Kod (6 siffror)')).toHaveFocus()
    expect(toast()).toBe('')
    expect(review()).toBeNull()

    await enterCode('123456')
    await waitFor(() => expect(review()).toHaveTextContent('ICA Maxi'))
    noQuestion()
    expect(state.refused).toEqual(['sync'])
    expect(state.done).toEqual(['sync'])
  })

  it('says that a wrong code is wrong, stays open, and takes the next one', async () => {
    renderRoute()
    await fetchNew()
    await enterCode('000000')
    const dialog = await question()
    expect(await within(dialog).findByRole('alert')).toHaveTextContent('Koden stämmer inte. Vänta på nästa kod i appen och försök igen.')
    const field = within(dialog).getByLabelText('Kod (6 siffror)')
    expect(field).toHaveValue('')
    expect(field).toHaveFocus()
    expect(field).toHaveAccessibleDescription(/Koden stämmer inte/)
    expect(review()).toBeNull()

    await enterCode('123456')
    await waitFor(() => expect(review()).not.toBeNull())
  })

  it('stops without an error when the user cancels, and asks again next time', async () => {
    renderRoute()
    await fetchNew()
    await cancel()
    await waitFor(noQuestion)
    expect(toast()).toBe('')
    expect(review()).toBeNull()
    const button = screen.getByRole('button', { name: 'Hämta nya transaktioner' })
    expect(button).toBeEnabled()
    await waitFor(() => expect(button).toHaveFocus())

    await fetchNew()
    expect(within(await question()).getByLabelText('Kod (6 siffror)')).toHaveValue('')
  })

  it('sends a complete code once, also when Enter follows', async () => {
    const verify = vi.spyOn(state.mock.supabase.auth.mfa, 'challengeAndVerify')
    renderRoute()
    await fetchNew()
    await enterCode('123456{Enter}')
    await waitFor(() => expect(review()).not.toBeNull())
    expect(verify).toHaveBeenCalledTimes(1)
    verify.mockRestore()
  })

  it('does not ask on another page when the user has left while it was fetching', async () => {
    let answer = () => {}
    const slow = vi.spyOn(state.mock.supabase.auth.mfa, 'getAuthenticatorAssuranceLevel')
      .mockReturnValueOnce(new Promise((resolve) => { answer = () => resolve({ data: { currentLevel: 'aal1', nextLevel: 'aal1', currentAuthenticationMethods: [] }, error: null } as never) }))
    // The function lets this one through, so that the inbox check is what refuses.
    state.mock.control.factors = []
    const router = renderRoute()
    await fetchNew()
    await waitFor(() => expect(slow).toHaveBeenCalled())
    state.mock.control.factors = [{ ...APP }]
    await router.navigate('/')
    await screen.findByText('Home')
    answer()
    await new Promise((resolve) => setTimeout(resolve, 20))
    noQuestion()
    slow.mockRestore()
  })

  it('closes the question when the user leaves the page, and fetches nothing', async () => {
    const router = renderRoute()
    await fetchNew()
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
    renderRoute()
    await fetchNew()
    await waitFor(() => expect(review()).not.toBeNull())
    noQuestion()
  })
})

describe('importing the reviewed purchases when a code is needed', () => {
  // Fetched while no code was needed; then this session has to enter one.
  async function openReview() {
    state.mock.control.aal = 'aal2'
    renderRoute()
    await fetchNew()
    await screen.findByRole('button', { name: 'Lägg till 2 poster' })
    state.mock.control.aal = 'aal1'
  }

  it('asks before anything is saved, and cancelling saves nothing and keeps the review', async () => {
    await openReview()
    await click('Lägg till 2 poster')
    await question()
    expect(Store.addItems).not.toHaveBeenCalled()
    await cancel()
    await waitFor(noQuestion)
    expect(Store.addItems).not.toHaveBeenCalled()
    expect(inboxStates()).toEqual(['new', 'new'])
    expect(review()).toHaveTextContent('ICA Maxi')
    expect(toast()).toBe('')
    expect(screen.getByRole('button', { name: 'Lägg till 2 poster' })).toBeEnabled()
  })

  it('saves the items once and marks the rows after the right code', async () => {
    await openReview()
    await click('Lägg till 2 poster')
    await enterCode('123456')
    await waitFor(() => expect(review()).toBeNull())
    expect(Store.addItems).toHaveBeenCalledTimes(1)
    expect(inboxStates()).toEqual(['imported', 'imported'])
    expect(toast()).toBe('Lade till 2 poster.')
  })

  // As before plan 170: not being able to check is no reason to refuse the import.
  function noAnswerFromAuth() {
    state.mock.control.failing.add('listFactors')
    state.mock.control.errors.listFactors = Object.assign({ message: 'Failed to fetch', status: 0 }, { name: 'AuthRetryableFetchError' })
  }

  it.each([
    ['without a factor', []],
    ['with a factor', [APP]],
  ])('saves the items when the check gets no answer, and says that the rows are not marked: %s', async (_who, factors) => {
    await openReview()
    state.mock.control.factors = [...factors]
    noAnswerFromAuth()
    await click('Lägg till 2 poster')
    await waitFor(() => expect(review()).toBeNull())
    noQuestion()
    expect(Store.addItems).toHaveBeenCalledTimes(1)
    expect(inboxStates()).toEqual(['new', 'new'])
    expect(toast()).toBe('Sparat, men banklistan kunde inte uppdateras')
  })

  it('keeps the items on the device without a connection, and closes the review', async () => {
    await openReview()
    noAnswerFromAuth()
    vi.mocked(Store.addItems).mockRejectedValue(new PersistenceError('offline', { queued: true }))
    await click('Lägg till 2 poster')
    await waitFor(() => expect(review()).toBeNull())
    noQuestion()
    expect(Store.addItems).toHaveBeenCalledTimes(1)
    expect(inboxStates()).toEqual(['new', 'new'])
  })

  it('saves the items once when the button is pressed twice while it checks', async () => {
    await openReview()
    state.mock.control.factors = []
    const button = screen.getByRole('button', { name: 'Lägg till 2 poster' })
    await userEvent.dblClick(button)
    await waitFor(() => expect(review()).toBeNull())
    expect(Store.addItems).toHaveBeenCalledTimes(1)
  })

  it('saves nothing when the review is closed while it checks', async () => {
    await openReview()
    state.mock.control.factors = []
    const list = state.mock.supabase.auth.mfa.listFactors
    let answer = () => {}
    const slow = vi.spyOn(state.mock.supabase.auth.mfa, 'listFactors').mockImplementation(async () => {
      await new Promise<void>((resolve) => { answer = resolve })
      return list()
    })
    await click('Lägg till 2 poster')
    await waitFor(() => expect(slow).toHaveBeenCalled())
    await userEvent.click(screen.getAllByRole('button', { name: 'Avbryt' })[0]) // both close the review
    await waitFor(() => expect(review()).toBeNull())
    answer()
    await new Promise((resolve) => setTimeout(resolve, 20))
    expect(Store.addItems).not.toHaveBeenCalled()
    expect(inboxStates()).toEqual(['new', 'new'])
    slow.mockRestore()
  })
})

describe('the rest of the bank feed when a code is needed', () => {
  it('Förnya on the page goes to the bank after the code', async () => {
    renderRoute()
    await click('Förnya kopplingen till Kort 1')
    await question()
    expect(redirectTo).not.toHaveBeenCalled()
    await enterCode('123456')
    await waitFor(() => expect(redirectTo).toHaveBeenCalledWith('https://bank.example/auth'))
  })

  it('Förnya can be pressed again after the question was cancelled, and nothing opened', async () => {
    renderRoute()
    await click('Förnya kopplingen till Kort 1')
    await cancel()
    await waitFor(() => expect(screen.getByRole('button', { name: 'Förnya kopplingen till Kort 1' })).toBeEnabled())
    expect(redirectTo).not.toHaveBeenCalled()
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    expect(toast()).toBe('')
  })

  it('reading a file never asks: the skipped purchases are only a hint', async () => {
    renderRoute()
    await screen.findByRole('button', { name: 'Hämta nya transaktioner' })
    const csv = new File(['Datum;Text;Belopp\n2026-11-05;Spotify;119\n'], 'kort.csv', { type: 'text/csv' })
    await userEvent.upload(document.querySelector<HTMLInputElement>('input[type="file"][accept^=".csv"]')!, csv)
    await waitFor(() => expect(review()).toHaveTextContent('Spotify'))
    noQuestion()
  })
})
