// @vitest-environment jsdom
// Plan 111, Stage 4 — the signed-in-person "Du" treatment on Hushållsbudget.
// Proves mapped-to-A and mapped-to-B both mark the right column of the table
// (stable A-then-B order, self column marked + "Du") and that an unmapped
// household shows plain A/B names with no Du. usePersonIdentity and the stores
// are mocked; computeBudget/defaultState stay real.
import { render, screen, waitFor, within } from '@testing-library/react'
import { createMemoryRouter, RouterProvider } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { buildSubmission, defaultState } from '../lib/hushallsbudget'
import * as budgetStore from '../lib/hushallsbudget-store'
import * as salaryStore from '../lib/salary-store'
import * as draftsStore from '../lib/salary-drafts-store'
import * as transferStore from '../lib/salary-transfer-store'
import { usePersonIdentity } from '../components/usePersonIdentity'
import type { PersonIdentityView } from '../components/usePersonIdentity'
import Hushallsbudget from './Hushallsbudget'

vi.mock('../lib/hushallsbudget-store')
vi.mock('../lib/mortgage-store', () => ({ loadMortgageSyncSnapshot: () => Promise.resolve(null) }))
vi.mock('../lib/salary-store')
vi.mock('../lib/salary-drafts-store')
vi.mock('../lib/salary-transfer-store')
vi.mock('../components/usePersonIdentity')
vi.mock('@number-flow/react', () => import('../test/numberFlow'))

const PA = { id: 'p-a', slot: 'a' as const, display_name: 'Alex', assigned_email: null }
const PB = { id: 'p-b', slot: 'b' as const, display_name: 'Sam', assigned_email: null }

function identityView(slot: 'a' | 'b' | null): PersonIdentityView {
  const bound = slot !== null
  return {
    status: 'ready', identity: null, configured: bound, people: bound ? [PA, PB] : [],
    myPerson: slot === 'a' ? PA : slot === 'b' ? PB : null,
    personFor: (tool, s) => (bound && tool === 'hushallsbudget' ? (s === 'a' ? PA : PB) : null),
    isMe: (tool, s) => bound && tool === 'hushallsbudget' && s === slot,
    myToolSlot: (tool) => (tool === 'hushallsbudget' ? slot : null),
    refresh: async () => {},
  }
}

function renderRoute(view = '') {
  const router = createMemoryRouter([
    { path: '/hushallsbudget', element: <Hushallsbudget /> },
    { path: '/', element: <div>Home</div> },
  ], { initialEntries: ['/hushallsbudget' + view] })
  return render(<RouterProvider router={router} />)
}

beforeEach(() => {
  vi.clearAllMocks()
  const state = { ...defaultState(), people: ['Alex', 'Sam'] }
  vi.mocked(budgetStore.loadBudget).mockResolvedValue(state)
  vi.mocked(budgetStore.saveBudget).mockResolvedValue(undefined)
  vi.mocked(salaryStore.list).mockResolvedValue([])
  vi.mocked(draftsStore.listDrafts).mockResolvedValue([])
})

async function compareHead(pos: 0 | 1) {
  const table = await screen.findByRole('table')
  return within(table).getAllByRole('columnheader')[pos]
}

describe('Hushållsbudget — signed-in person treatment', () => {
  it('unmapped household shows plain A/B names and no Du', async () => {
    vi.mocked(usePersonIdentity).mockReturnValue(identityView(null))
    renderRoute()
    expect((await compareHead(0)).textContent).toContain('Alex')
    expect((await compareHead(1)).textContent).toContain('Sam')
    expect(screen.queryByText('Du')).not.toBeInTheDocument()
  })

  it('mapped to A marks the A column, keeps A first', async () => {
    vi.mocked(usePersonIdentity).mockReturnValue(identityView('a'))
    renderRoute()
    const a = await compareHead(0)
    const b = await compareHead(1)
    expect(a.className).toContain('is-self')
    expect(a.textContent).toContain('Alex')
    expect(a.textContent).toContain('Du')
    expect(b.className).not.toContain('is-self')
    expect(b.textContent).toContain('Sam')
    expect(b.textContent).not.toContain('Du')
    expect(a.querySelector('.person-avatar')).not.toBeInTheDocument()
    expect(b.querySelector('.person-avatar')).not.toBeInTheDocument()
  })

  it('mapped to B marks the B column with the same treatment, no column move', async () => {
    vi.mocked(usePersonIdentity).mockReturnValue(identityView('b'))
    renderRoute()
    const a = await compareHead(0)
    const b = await compareHead(1)
    // A is still first and unmarked; B is the self column.
    expect(a.textContent).toContain('Alex')
    expect(a.className).not.toContain('is-self')
    expect(b.className).toContain('is-self')
    expect(b.textContent).toContain('Sam')
    expect(b.textContent).toContain('Du')
  })
})

describe('Hushållsbudget — whose money a phone starts with', () => {
  const real = window.matchMedia
  const onPhone = () => { window.matchMedia = ((query: string) => ({ ...real(query), matches: query.includes('max-width: 820px'), addEventListener() {}, removeEventListener() {} })) as typeof window.matchMedia }
  afterEach(() => { window.matchMedia = real })
  const chosen = async () => (await screen.findAllByRole('radio')).find((one) => one.getAttribute('aria-checked') === 'true')!.textContent

  it('the signed-in person’s on a phone, and both on a computer', async () => {
    vi.mocked(usePersonIdentity).mockReturnValue(identityView('b'))
    const wide = renderRoute()
    expect(await chosen()).toBe('Båda')
    wide.unmount()
    onPhone()
    renderRoute()
    expect(await chosen()).toBe('Sam')
  })

  it('both when nobody has said who they are', async () => {
    onPhone()
    vi.mocked(usePersonIdentity).mockReturnValue(identityView(null))
    renderRoute()
    expect(await chosen()).toBe('Båda')
  })
})

// Plan 139: salaries moved to Löner; Hushållsbudget keeps a compact status row.
describe('Hushållsbudget — Löner link row', () => {
  it('links to /loner with the month status and no longer hosts the salary modal, history or reminder card', async () => {
    vi.mocked(usePersonIdentity).mockReturnValue(identityView(null))
    renderRoute('?view=income')
    const row = (await screen.findByText(/^Löner för /)).closest('.salary-link-row') as HTMLElement
    expect(within(row).getByText('Ej inskickad')).toBeInTheDocument()
    expect(within(row).getByText('Öppna Löner')).toBeInTheDocument()
    expect(row).toHaveAttribute('href', '/loner')
    expect(screen.queryByRole('button', { name: /submit this month/i })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'History' })).not.toBeInTheDocument()
    expect(screen.queryByText(/monthly salary reminder/i)).not.toBeInTheDocument()
  })

  it('shows who the month is waiting on once one half is in, never a transfer figure', async () => {
    vi.mocked(usePersonIdentity).mockReturnValue(identityView(null))
    vi.mocked(draftsStore.listDrafts).mockResolvedValue([{
      month: new Date().toISOString().slice(0, 7), slot: 'b', income_items: [{ label: 'Lön', amount: 38900 }],
      note: null, submitted_via: 'email', updated_at: '2026-10-03T08:00:00.123456+00:00',
    }])
    renderRoute('?view=income')
    const row = (await screen.findByText(/^Löner för /)).closest('.salary-link-row') as HTMLElement
    expect(within(row).getByText('Väntar på Alex')).toBeInTheDocument()
  })

  // Plan 172: an awaiting month gets " · väntar på överföring"; nothing else changes.
  describe('transfer confirmation suffix', () => {
    const month = new Date().toISOString().slice(0, 7)
    const completeRow = {
      ...buildSubmission({
        month, incomesA: [{ label: 'Lön', amount: 39700 }], incomesB: [{ label: 'Lön', amount: 31200 }],
        personAName: 'Alex', personBName: 'Sam',
      }),
      id: 'sub-1',
    }
    const requested = {
      submission_id: 'sub-1', requested_at: '2026-11-25T08:00:00Z', confirmed_at: null,
      confirmed_from: null, confirmed_amount: null, confirmed_via: null,
    }

    it('awaiting: appended to the complete-month status', async () => {
      vi.mocked(usePersonIdentity).mockReturnValue(identityView(null))
      vi.mocked(salaryStore.list).mockResolvedValue([completeRow])
      vi.mocked(transferStore.list).mockResolvedValue(new Map([['sub-1', requested]]))
      renderRoute('?view=income')
      const row = (await screen.findByText(/^Löner för /)).closest('.salary-link-row') as HTMLElement
      await within(row).findByText('Klar · väntar på överföring')
    })

    it('confirmed, or confirmations unreadable: plain "Klar"', async () => {
      vi.mocked(usePersonIdentity).mockReturnValue(identityView(null))
      vi.mocked(salaryStore.list).mockResolvedValue([completeRow])
      vi.mocked(transferStore.list).mockRejectedValue(new Error('offline'))
      renderRoute('?view=income')
      const row = (await screen.findByText(/^Löner för /)).closest('.salary-link-row') as HTMLElement
      await within(row).findByText('Klar')
      await waitFor(() => expect(transferStore.list).toHaveBeenCalled())
      expect(within(row).queryByText(/väntar på överföring/)).not.toBeInTheDocument()
    })
  })
})
