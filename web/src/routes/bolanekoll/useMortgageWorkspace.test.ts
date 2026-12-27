// @vitest-environment jsdom
import { act, renderHook, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { defaultSettings, type Bank, type ExpectedCharge, type LoanPart, type Mortgage, type Payment, type RatePeriod, type Valuation } from '../../lib/mortgage'
import * as Store from '../../lib/mortgage-store'
import { PersistenceError } from '../../lib/persistence-error'
import { useMortgageWorkspace } from './useMortgageWorkspace'

vi.mock('../../lib/mortgage-store')

const cachedPart: LoanPart = {
  id: 'cached-part',
  created_at: '2026-01-01',
  label: 'Cached part',
  loan_number: '',
  start_balance: 500_000,
  start_date: '2026-01-01',
  archived: false,
  mortgage_id: 'm1',
}
const cloudPart: LoanPart = { ...cachedPart, id: 'cloud-part', label: 'Cloud part' }
const activeMortgage: Mortgage = {
  id: 'm1',
  created_at: '2026-01-01',
  bank_id: 'b1',
  label: 'Bolån',
  start_date: '2026-01-01',
  archived: false,
  end_date: null,
}
const oldBank: Bank = {
  id: 'b1',
  created_at: '2026-01-01',
  label: 'Old bank',
  year_basis: null,
  year_basis_source: null,
  billing: null,
  billing_source: null,
  catalog_id: null,
}
const newBank: Bank = { ...oldBank, id: 'b2', label: 'New bank' }

function seedReads(parts: LoanPart[] | Promise<LoanPart[]> = [cloudPart], periods: RatePeriod[] = []) {
  vi.mocked(Store.cachedSnapshot).mockReturnValue({
    version: 6,
    banks: [oldBank, newBank],
    mortgages: [activeMortgage],
    loan_parts: [cachedPart],
    payments: [],
    valuations: [],
    rate_periods: periods,
    contributions: [],
    settings: defaultSettings(),
  })
  vi.mocked(Store.listLoanParts).mockImplementation(() => Promise.resolve(parts))
  vi.mocked(Store.listPayments).mockResolvedValue([])
  vi.mocked(Store.listValuations).mockResolvedValue([])
  vi.mocked(Store.listRatePeriods).mockResolvedValue(periods)
  vi.mocked(Store.listContributions).mockResolvedValue([])
  vi.mocked(Store.getSettings).mockResolvedValue(defaultSettings())
  vi.mocked(Store.listBanks).mockResolvedValue([oldBank, newBank])
  vi.mocked(Store.listMortgages).mockResolvedValue([activeMortgage])
  vi.mocked(Store.listCatalogBanks).mockResolvedValue([])
  // Plan 128 §3 — the load-time profile write. Nothing proven by default: the
  // steady state, once every bank is fitted, is an empty result.
  vi.mocked(Store.autoFitBankProfiles).mockResolvedValue([])
}

beforeEach(() => {
  vi.clearAllMocks()
  seedReads()
})

describe('useMortgageWorkspace', () => {
  it('renders the synchronous cache seed while cloud hydration is pending, then replaces it with the refreshed workspace', async () => {
    let resolveParts!: (parts: LoanPart[]) => void
    const pendingParts = new Promise<LoanPart[]>(resolve => { resolveParts = resolve })
    seedReads(pendingParts)
    vi.mocked(Store.listCatalogBanks).mockResolvedValue([
      { id: 'catalog-1', slug: 'bank', label: 'Catalogue bank', year_basis: null, billing: null },
    ])

    const { result } = renderHook(() => useMortgageWorkspace())

    expect(result.current.state.loaded).toBe(false)
    expect(result.current.state.parts).toEqual([cachedPart])
    expect(result.current.selection.activeMortgage?.id).toBe('m1')
    expect(result.current.selection.activeBank?.id).toBe('b1')

    await act(async () => { resolveParts([cloudPart]) })

    await waitFor(() => expect(result.current.state.loaded).toBe(true))
    expect(result.current.state.parts).toEqual([cloudPart])
    await waitFor(() => expect(result.current.state.catalogBanks).toHaveLength(1))
  })

  it('turns an ordinary workspace write rejection into a failed result and visible route toast', async () => {
    vi.mocked(Store.addLoanPart).mockRejectedValueOnce({ message: 'Failed to fetch' })
    const { result } = renderHook(() => useMortgageWorkspace())
    await waitFor(() => expect(result.current.state.loaded).toBe(true))

    let saved = true
    await act(async () => {
      saved = await result.current.actions.parts.save({
        label: 'New part',
        loan_number: '',
        start_balance: 400_000,
        start_date: '2026-02-01',
        archived: false,
      }, null)
    })

    expect(saved).toBe(false)
    expect(Store.addLoanPart).toHaveBeenCalledWith(expect.objectContaining({ mortgage_id: 'm1' }))
    expect(result.current.feedback.toast).toEqual({
      msg: 'Ingen anslutning. Ändringen sparades inte i molnet.',
      show: true,
    })
  })

  it('surfaces and rethrows an atomic bank-change failure so the wizard can stay open', async () => {
    vi.mocked(Store.changeMortgageBank).mockRejectedValueOnce({ message: 'Failed to fetch' })
    const { result } = renderHook(() => useMortgageWorkspace())
    await waitFor(() => expect(result.current.state.loaded).toBe(true))

    await act(async () => {
      await expect(result.current.actions.agreements.changeBank({
        selection: { kind: 'existing', bankId: 'b2' },
        label: 'New mortgage',
        effective_date: '2026-02-01',
        parts: [{ label: 'Part', balance: 500_000, planned_amortization: null }],
      })).rejects.toMatchObject({ message: 'Failed to fetch' })
    })

    expect(result.current.feedback.toast.msg).toBe('Ingen anslutning. Ändringen sparades inte i molnet.')
    expect(Store.changeMortgageBank).toHaveBeenCalledWith(expect.objectContaining({
      old_mortgage_id: 'm1',
      bank_id: 'b2',
    }))
  })

  // Plan 126 §5, the acceptance boundary. A row the owner approved
  // (source: 'predicted', "Godkänd prognos") is frozen FOREVER — only the
  // bank's next real import may replace it. The workspace used to expose
  // `payments.refreshPredicted`, which rewrote exactly those rows from a newer
  // model; it is removed rather than merely unwired, so the route cannot
  // reintroduce the write by calling it. This pins the absence at the store
  // layer, where the mutation lived.
  it('exposes no predicted-row rewrite action — approved rows are frozen', async () => {
    const { result } = renderHook(() => useMortgageWorkspace())
    await waitFor(() => expect(result.current.state.loaded).toBe(true))

    const payments = result.current.actions.payments as Record<string, unknown>
    expect(payments).not.toHaveProperty('refreshPredicted')
    expect(Object.keys(payments).sort())
      .toEqual(['clear', 'copy', 'logPredicted', 'remove', 'save'])
  })
})

// ── Plan 128 §3 — the auto-persisted bank profile ────────────────────────────
// A background write the owner did not ask for. It must reach the rendered
// workspace immediately (the UI has to read the STORED profile, not a re-derived
// one), be accounted for exactly once in Swedish, state only the conventions it
// actually determined, and stay silent when nothing was written.
function autoFit(over: Partial<Store.BankProfileAutoFit> = {}): Store.BankProfileAutoFit {
  return {
    bank: {
      ...oldBank,
      year_basis: 360, year_basis_source: 'detected',
      billing: 'month-end', billing_source: 'detected',
      charge_basis: 'days', charge_basis_source: 'detected',
    },
    written: { year_basis: 360, billing: 'month-end', charge_basis: 'days' },
    fit: {
      year_basis: 360, charge_basis: 'days', billing: 'month-end',
      covered: 7, residual: 2, runner_up_residual: 300, proven: true,
    },
    ...over,
  }
}

describe('useMortgageWorkspace — auto-persisted bank profile', () => {
  it('patches the written bank into the workspace and accounts for it once, in Swedish', async () => {
    vi.mocked(Store.autoFitBankProfiles).mockResolvedValue([autoFit()])
    const result = await mountWorkspace()

    await waitFor(() => expect(result.current.state.banks[0].year_basis).toBe(360))
    // The stored profile is visible without a second refresh…
    expect(result.current.state.banks[0]).toMatchObject({
      id: 'b1', year_basis_source: 'detected', billing: 'month-end', charge_basis: 'days',
    })
    // …and the untouched bank is left exactly as the cloud returned it.
    expect(result.current.state.banks[1]).toEqual(newBank)
    expect(result.current.feedback.toast).toEqual({
      msg: 'Bankprofil för Old bank fastställd: bankår 360, ränta per dag, avisering månadsslut. '
        + 'Återskapar bankens 7 senaste debiteringar inom 2 kr.',
      show: true,
    })
    expect(Store.autoFitBankProfiles).toHaveBeenCalledWith([oldBank, newBank], [activeMortgage], [cloudPart], [], [])
  })

  it('names only the conventions it actually wrote, never a field the owner already declared', async () => {
    vi.mocked(Store.autoFitBankProfiles).mockResolvedValue([autoFit({
      bank: { ...oldBank, year_basis: 365, year_basis_source: 'declared', charge_basis: 'days', charge_basis_source: 'detected' },
      written: { charge_basis: 'days' },
    })])
    const result = await mountWorkspace()

    await waitFor(() => expect(result.current.feedback.toast.show).toBe(true))
    expect(result.current.feedback.toast.msg).toBe(
      'Bankprofil för Old bank fastställd: ränta per dag. '
      + 'Återskapar bankens 7 senaste debiteringar inom 2 kr.',
    )
    // The declared year basis is neither re-announced nor implied.
    expect(result.current.feedback.toast.msg).not.toContain('bankår')
  })

  it('combines several fitted banks into the one toast the route can show', async () => {
    vi.mocked(Store.autoFitBankProfiles).mockResolvedValue([
      autoFit(),
      autoFit({
        bank: { ...newBank, charge_basis: 'monthly', charge_basis_source: 'detected' },
        written: { charge_basis: 'monthly' },
        fit: { year_basis: 365, charge_basis: 'monthly', billing: 'fixed', covered: 5, residual: 0, runner_up_residual: 400, proven: true },
      }),
    ])
    const result = await mountWorkspace()

    await waitFor(() => expect(result.current.feedback.toast.show).toBe(true))
    expect(result.current.feedback.toast.msg).toContain('Bankprofil för Old bank fastställd')
    expect(result.current.feedback.toast.msg).toContain(
      'Bankprofil för New bank fastställd: fast månadsränta. Återskapar bankens 5 senaste debiteringar inom 0 kr.',
    )
    await waitFor(() => expect(result.current.state.banks[1].charge_basis).toBe('monthly'))
  })

  it('says nothing and flashes no save when nothing was written', async () => {
    const result = await mountWorkspace()

    expect(Store.autoFitBankProfiles).toHaveBeenCalled()
    expect(result.current.feedback.toast).toEqual({ msg: '', show: false })
    // The "saved" pulse means "your save landed"; the owner saved nothing here.
    expect(result.current.feedback.saved).toBe(false)
    expect(result.current.state.banks).toEqual([oldBank, newBank])
  })

  it('never lets a failed profile write reach the page', async () => {
    vi.mocked(Store.autoFitBankProfiles).mockRejectedValue(new Error('offline'))
    const result = await mountWorkspace()

    expect(result.current.state.loaded).toBe(true)
    expect(result.current.state.banks).toEqual([oldBank, newBank])
    // Nothing was stored, so the owner is told nothing — not even an error.
    expect(result.current.feedback.toast).toEqual({ msg: '', show: false })
  })
})

// ── Plan 127 §3 — the sequential rate-period write ───────────────────────────
// Creating a rate period is the one workspace write that touches two rows: the
// new period, then the predecessor it supersedes. The atomic RPC was cut
// deliberately (plan 127 Fix 3), so the whole safety argument rests on step 2
// failing LOUDLY and naming the repair. These pin the order of the writes, that
// nothing is written when the draft is rejected, and that a half-completed
// transition comes back as a specific, dated instruction rather than
// "kunde inte spara".
function ratePeriod(p: Partial<RatePeriod>): RatePeriod {
  return {
    id: 'rp-prev', created_at: '2026-05-01T00:00:00Z', loan_part_id: 'part-1',
    start_date: '2026-05-01', end_date: null, rate: 3.93, rate_type: 'rörlig', ...p,
  }
}
const newRate = {
  loan_part_id: 'part-1', start_date: '2026-08-01', end_date: null,
  rate: 4.29, rate_type: 'rörlig' as const,
}

async function mountWorkspace() {
  const { result } = renderHook(() => useMortgageWorkspace())
  await waitFor(() => expect(result.current.state.loaded).toBe(true))
  return result
}

describe('useMortgageWorkspace.savePeriod — sequential create with a visible failure', () => {
  it('inserts the new period first, then closes the predecessor on the day before', async () => {
    seedReads([cloudPart], [ratePeriod({ id: 'rp-prev', end_date: null })])
    const result = await mountWorkspace()

    let outcome!: Awaited<ReturnType<typeof result.current.actions.parts.savePeriod>>
    await act(async () => { outcome = await result.current.actions.parts.savePeriod('part-1', newRate) })

    expect(outcome).toEqual({ ok: true })
    expect(Store.addRatePeriod).toHaveBeenCalledWith({
      loan_part_id: 'part-1', start_date: '2026-08-01', end_date: null, rate: 4.29, rate_type: 'rörlig',
    })
    expect(Store.updateRatePeriod).toHaveBeenCalledWith('rp-prev', { end_date: '2026-07-31' })
    // The insert must land before the close: the reverse order would leave the
    // part with no rate at all if the second write failed.
    expect(vi.mocked(Store.addRatePeriod).mock.invocationCallOrder[0])
      .toBeLessThan(vi.mocked(Store.updateRatePeriod).mock.invocationCallOrder[0])
    expect(result.current.feedback.toast).toEqual({ msg: 'Ny räntesats sparad.', show: true })
  })

  it('reports the exact date to set by hand when closing the predecessor fails', async () => {
    seedReads([cloudPart], [ratePeriod({ id: 'rp-prev', end_date: null })])
    vi.mocked(Store.updateRatePeriod).mockRejectedValueOnce({ message: 'Failed to fetch' })
    const result = await mountWorkspace()
    const readsBeforeSave = vi.mocked(Store.listRatePeriods).mock.calls.length

    let outcome!: Awaited<ReturnType<typeof result.current.actions.parts.savePeriod>>
    await act(async () => { outcome = await result.current.actions.parts.savePeriod('part-1', newRate) })

    expect(outcome).toEqual({
      ok: false,
      message: 'Den nya perioden sparades, men den föregående kunde inte avslutas. '
        + 'Perioderna överlappar — öppna föregående period och sätt slutdatum 2026-07-31.',
    })
    // Not the generic persistence copy: that would hide the outstanding repair.
    expect(outcome.ok === false && outcome.message).not.toBe('Ingen anslutning. Ändringen sparades inte i molnet.')
    // The new period IS persisted; only the close is missing.
    expect(Store.addRatePeriod).toHaveBeenCalledTimes(1)
    expect(result.current.feedback.toast.msg).toContain('sätt slutdatum 2026-07-31')
    // Refreshed anyway, so the page shows the overlap the owner must repair.
    expect(vi.mocked(Store.listRatePeriods).mock.calls.length).toBeGreaterThan(readsBeforeSave)
  })

  it('writes nothing further when the insert itself fails', async () => {
    seedReads([cloudPart], [ratePeriod({ id: 'rp-prev', end_date: null })])
    vi.mocked(Store.addRatePeriod).mockRejectedValueOnce({ message: 'Failed to fetch' })
    const result = await mountWorkspace()

    let outcome!: Awaited<ReturnType<typeof result.current.actions.parts.savePeriod>>
    await act(async () => { outcome = await result.current.actions.parts.savePeriod('part-1', newRate) })

    expect(outcome).toEqual({ ok: false, message: 'Ingen anslutning. Ändringen sparades inte i molnet.' })
    expect(Store.updateRatePeriod).not.toHaveBeenCalled()
  })

  it('performs exactly one write when the predecessor is already contiguous', async () => {
    seedReads([cloudPart], [ratePeriod({ id: 'rp-prev', end_date: '2026-07-31' })])
    const result = await mountWorkspace()

    let outcome!: Awaited<ReturnType<typeof result.current.actions.parts.savePeriod>>
    await act(async () => { outcome = await result.current.actions.parts.savePeriod('part-1', newRate) })

    expect(outcome).toEqual({ ok: true })
    expect(Store.addRatePeriod).toHaveBeenCalledTimes(1)
    expect(Store.updateRatePeriod).not.toHaveBeenCalled()
  })

  it('writes nothing at all when the draft leaves a gap after the predecessor', async () => {
    seedReads([cloudPart], [ratePeriod({ id: 'rp-prev', end_date: '2026-07-31' })])
    const result = await mountWorkspace()

    let outcome!: Awaited<ReturnType<typeof result.current.actions.parts.savePeriod>>
    await act(async () => {
      outcome = await result.current.actions.parts.savePeriod('part-1', { ...newRate, start_date: '2026-08-05' })
    })

    expect(outcome).toEqual({
      ok: false,
      message: 'Perioderna lämnar ett glapp. Den nya perioden måste börja 2026-08-01 '
        + 'eller så behöver den föregående perioden korrigeras.',
    })
    expect(Store.addRatePeriod).not.toHaveBeenCalled()
    expect(Store.updateRatePeriod).not.toHaveBeenCalled()
  })

  it('writes nothing at all when the draft duplicates an existing start date', async () => {
    seedReads([cloudPart], [ratePeriod({ id: 'rp-prev', start_date: '2026-08-01', end_date: null })])
    const result = await mountWorkspace()

    let outcome!: Awaited<ReturnType<typeof result.current.actions.parts.savePeriod>>
    await act(async () => { outcome = await result.current.actions.parts.savePeriod('part-1', newRate) })

    expect(outcome.ok).toBe(false)
    expect(outcome.ok === false && outcome.message).toContain('Redigera den befintliga perioden')
    expect(Store.addRatePeriod).not.toHaveBeenCalled()
    expect(Store.updateRatePeriod).not.toHaveBeenCalled()
  })

  it('writes nothing at all when the rate is missing', async () => {
    seedReads([cloudPart], [])
    const result = await mountWorkspace()

    let outcome!: Awaited<ReturnType<typeof result.current.actions.parts.savePeriod>>
    await act(async () => {
      outcome = await result.current.actions.parts.savePeriod('part-1', { ...newRate, rate: null })
    })

    expect(outcome).toEqual({ ok: false, message: 'Ange en räntesats i procent, noll eller högre.' })
    expect(Store.addRatePeriod).not.toHaveBeenCalled()
  })

  it('keeps editing on the plain update path without re-resolving neighbours', async () => {
    // The predecessor overlaps the edited row on purpose: an edit must not
    // silently close it (plan 127 §1 cut that deliberately).
    seedReads([cloudPart], [
      ratePeriod({ id: 'rp-prev', end_date: null }),
      ratePeriod({ id: 'rp-edit', start_date: '2026-08-01', end_date: null, rate: 4.29 }),
    ])
    const result = await mountWorkspace()

    let outcome!: Awaited<ReturnType<typeof result.current.actions.parts.savePeriod>>
    await act(async () => {
      outcome = await result.current.actions.parts.savePeriod('part-1', { ...newRate, rate: 4.35 }, 'rp-edit')
    })

    expect(outcome).toEqual({ ok: true })
    expect(Store.updateRatePeriod).toHaveBeenCalledTimes(1)
    expect(Store.updateRatePeriod).toHaveBeenCalledWith('rp-edit', { ...newRate, rate: 4.35 })
    expect(Store.addRatePeriod).not.toHaveBeenCalled()
    expect(result.current.feedback.toast).toEqual({ msg: 'Ränteperioden uppdaterad.', show: true })
  })

  it('rejects an edit whose villkorsändringsdag precedes its start date', async () => {
    seedReads([cloudPart], [ratePeriod({ id: 'rp-edit', start_date: '2026-08-01', end_date: null })])
    const result = await mountWorkspace()

    let outcome!: Awaited<ReturnType<typeof result.current.actions.parts.savePeriod>>
    await act(async () => {
      outcome = await result.current.actions.parts.savePeriod(
        'part-1', { ...newRate, end_date: '2026-07-01' }, 'rp-edit',
      )
    })

    expect(outcome).toEqual({ ok: false, message: 'Villkorsändringsdagen kan inte infalla före startdatumet.' })
    expect(Store.updateRatePeriod).not.toHaveBeenCalled()
  })
})

// ── Plan 213 — undo instead of a question ────────────────────────────────────
describe('useMortgageWorkspace — undo', () => {
  const payment = {
    id: 'pay-1', created_at: '2026-01-31T10:00:00Z', loan_part_id: 'cloud-part', date: '2026-01-31', kind: 'payment',
    description: 'Avi', amount: 7_500, balance_after: 495_000, paid_by: 'joint', source: 'csv', is_insats: false,
    paid_split: null, mortgage_id: 'm1',
  } as Payment
  const closedDownPayment = {
    ...payment, id: 'pay-2', loan_part_id: null, kind: 'down_payment', is_insats: true, paid_by: 'a',
    paid_split: { a: 300_000, b: 100_000 }, amount: 400_000, balance_after: null, mortgage_id: 'm-closed',
  } as Payment
  const legacyDownPayment = { ...closedDownPayment, id: 'pay-3', mortgage_id: null } as Payment
  const valuation: Valuation = { id: 'val-1', created_at: '2026-01-02T10:00:00Z', date: '2026-01-02', value: 4_000_000, note: 'Köp', is_purchase: true }
  const middle = ratePeriod({ id: 'rp-2', created_at: '2026-03-01T00:00:00Z', loan_part_id: 'cloud-part', start_date: '2026-03-01', end_date: '2026-04-30', rate_type: 'bunden' })
  const charge = (part: string) => ({
    loan_part_id: part, next_date: '2026-07-31', balance: 500_000, amortization: 1_000,
  } as ExpectedCharge)
  const entries = ['p1', 'p2', 'p3'].map(part => ({ charge: charge(part), kind: 'payment' as const, amount: 2_500 }))

  const queued = () => new PersistenceError('offline', { queued: true })
  const without = <T extends { id: string }>({ id: _id, ...rest }: T) => rest

  beforeEach(() => {
    seedReads([cloudPart], [middle])
    vi.mocked(Store.listPayments).mockResolvedValue([payment, closedDownPayment, legacyDownPayment])
    vi.mocked(Store.listValuations).mockResolvedValue([valuation])
    // clearAllMocks keeps implementations, so each write starts again as a success.
    for (const name of ['removePayment', 'removeValuation', 'removeRatePeriod', 'removePayments'] as const) vi.mocked(Store[name]).mockReset().mockResolvedValue(0)
    vi.mocked(Store.addPayment).mockReset().mockResolvedValue(payment)
    vi.mocked(Store.addValuation).mockReset().mockResolvedValue(valuation)
    vi.mocked(Store.addRatePeriod).mockReset().mockResolvedValue(middle)
    vi.mocked(Store.addPayments).mockReset().mockImplementation(async rows => rows.map((row, i) => ({ ...row, id: 'new-' + i, created_at: '' } as Payment)))
  })

  type Workspace = Awaited<ReturnType<typeof mountWorkspace>>['current']
  const deletes = [
    { name: 'a payment', run: (w: Workspace) => w.actions.payments.remove('pay-1'), remove: 'removePayment', add: 'addPayment', row: payment, message: 'Betalning borttagen.' },
    { name: 'a closed agreement\'s down payment', run: (w: Workspace) => w.actions.payments.remove('pay-2'), remove: 'removePayment', add: 'addPayment', row: closedDownPayment, message: 'Betalning borttagen.' },
    { name: 'the purchase price', run: (w: Workspace) => w.actions.valuations.remove('val-1'), remove: 'removeValuation', add: 'addValuation', row: valuation, message: 'Värdering borttagen.' },
    { name: 'a rate period', run: (w: Workspace) => w.actions.parts.removePeriod('rp-2'), remove: 'removeRatePeriod', add: 'addRatePeriod', row: middle, message: 'Ränteperiod borttagen.' },
  ] as const

  it.each(deletes)('$name: one message, and the undo adds the same row without its id', async ({ run, add, row, message }) => {
    const result = await mountWorkspace()
    await act(async () => { expect(await run(result.current)).toBe(true) })
    expect(result.current.feedback.undo).toMatchObject({ open: true, canUndo: true, message })
    expect(result.current.feedback.toast.show).toBe(false)

    await act(() => result.current.feedback.undo.undo())
    expect(Store[add]).toHaveBeenCalledTimes(1)
    expect(vi.mocked(Store[add]).mock.calls[0][0]).toStrictEqual(without(row))
    expect(Store.updateRatePeriod).not.toHaveBeenCalled()
    expect(Store.updateValuation).not.toHaveBeenCalled()
    expect(result.current.feedback.undo).toMatchObject({ open: false, canUndo: false })
    expect(result.current.feedback.toast).toEqual({ msg: 'Ångrat.', show: true })
  })

  it.each(deletes)('$name, queued offline: reads the rows again, says it is not in the cloud, and can be undone', async ({ run, remove, add, message }) => {
    vi.mocked(Store[remove]).mockRejectedValue(queued())
    const result = await mountWorkspace()
    const reads = vi.mocked(Store.listPayments).mock.calls.length
    await act(async () => { expect(await run(result.current)).toBe(true) })
    expect(vi.mocked(Store.listPayments).mock.calls.length).toBeGreaterThan(reads)
    expect(result.current.feedback.undo).toMatchObject({ open: true, message: message + ' Inte sparat i molnet än.' })

    vi.mocked(Store[add]).mockRejectedValue(queued())
    await act(() => result.current.feedback.undo.undo())
    await act(() => result.current.feedback.undo.undo())
    expect(Store[add]).toHaveBeenCalledTimes(1)
    expect(result.current.feedback.undo.canUndo).toBe(false)
    expect(result.current.feedback.toast).toEqual({ msg: 'Ångrat. Inte sparat i molnet än.', show: true })
    expect(result.current.feedback.saved).toBe(false)
  })

  it.each([
    ['not stored on the device', new PersistenceError('unknown'), 'Kunde inte spara ändringen. Försök igen.'],
    ['refused by the server', new PersistenceError('conflict', { queued: true }), 'Ändringen krockade med en nyare version. Ladda om och försök igen.'],
  ])('a delete that is %s keeps the row and offers no undo, and can be tried again', async (_name, error, message) => {
    vi.mocked(Store.removePayment).mockRejectedValueOnce(error)
    const result = await mountWorkspace()
    await act(async () => { expect(await result.current.actions.payments.remove('pay-1')).toBe(false) })
    expect(result.current.state.payments).toContainEqual(payment)
    expect(result.current.feedback.undo).toMatchObject({ open: false, canUndo: false })
    expect(result.current.feedback.toast).toEqual({ msg: message, show: true })
    await act(async () => { expect(await result.current.actions.payments.remove('pay-1')).toBe(true) })
  })

  it('a refused undo says so, keeps the action, and works the second time', async () => {
    vi.mocked(Store.addPayment).mockRejectedValueOnce(new PersistenceError('auth'))
    const result = await mountWorkspace()
    await act(async () => { await result.current.actions.payments.remove('pay-1') })
    await act(() => result.current.feedback.undo.undo())
    expect(result.current.feedback.undo).toMatchObject({ open: true, canUndo: true, message: 'Kunde inte ångra. Försök igen.' })
    await act(() => result.current.feedback.undo.undo())
    expect(Store.addPayment).toHaveBeenCalledTimes(2)
    expect(result.current.feedback.undo.canUndo).toBe(false)
  })

  it('an undo that is queued but refused by the server shows why, and is not repeated', async () => {
    vi.mocked(Store.addPayment).mockRejectedValue(new PersistenceError('validation', { queued: true }))
    const result = await mountWorkspace()
    await act(async () => { await result.current.actions.payments.remove('pay-1') })
    await act(() => result.current.feedback.undo.undo())
    await act(() => result.current.feedback.undo.undo())
    expect(Store.addPayment).toHaveBeenCalledTimes(1)
    expect(result.current.feedback.toast).toEqual({ msg: 'Ändringen kunde inte sparas. Kontrollera uppgifterna och försök igen.', show: true })
  })

  it('a second press on delete, before the row is gone, deletes once', async () => {
    const result = await mountWorkspace()
    const { payments } = result.current.actions
    await act(async () => { await Promise.all([payments.remove('pay-1'), payments.remove('pay-1')]) })
    expect(Store.removePayment).toHaveBeenCalledTimes(1)
  })

  it('a down payment without an agreement is deleted without an undo, and ends the one before it', async () => {
    const result = await mountWorkspace()
    await act(async () => { await result.current.actions.payments.remove('pay-1') })
    await act(async () => { expect(await result.current.actions.payments.remove('pay-3')).toBe(true) })
    expect(result.current.feedback.undo).toMatchObject({ open: false, canUndo: false })
    expect(result.current.feedback.toast).toEqual({ msg: 'Betalning borttagen.', show: true })
  })

  it('undoing an approval removes exactly the rows it added', async () => {
    const result = await mountWorkspace()
    await act(async () => { await result.current.actions.payments.logPredicted(entries) })
    expect(result.current.feedback.undo).toMatchObject({ open: true, message: '3 rader godkända och tillagda i Betalningar.' })
    await act(() => result.current.feedback.undo.undo())
    expect(Store.removePayments).toHaveBeenCalledExactlyOnceWith(['new-0', 'new-1', 'new-2'])
  })

  it('an approval that is queued offers no undo, but shows the rows and today\'s message', async () => {
    const result = await mountWorkspace()
    await act(async () => { await result.current.actions.payments.remove('pay-1') })
    vi.mocked(Store.addPayments).mockRejectedValue(queued())
    const reads = vi.mocked(Store.listPayments).mock.calls.length
    await act(async () => { expect(await result.current.actions.payments.logPredicted(entries)).toBe(false) })
    expect(vi.mocked(Store.listPayments).mock.calls.length).toBeGreaterThan(reads)
    expect(result.current.feedback.undo.canUndo).toBe(false)
    expect(result.current.feedback.toast).toEqual({ msg: 'Ingen anslutning. Ändringen sparades inte i molnet.', show: true })
  })

  it('two quick presses on approve add the rows once', async () => {
    const result = await mountWorkspace()
    const { logPredicted } = result.current.actions.payments
    await act(async () => { await Promise.all([logPredicted(entries), logPredicted(entries.slice(0, 1))]) })
    expect(Store.addPayments).toHaveBeenCalledTimes(1)
  })

  const { id: _id, created_at: _created, ...paymentData } = payment
  const writes: { name: string; run: (w: Workspace) => Promise<unknown>; store: keyof typeof Store }[] = [
    { name: 'a payment', run: w => w.actions.payments.save(paymentData, null), store: 'addPayment' },
    { name: 'a changed payment', run: w => w.actions.payments.save(paymentData, 'pay-2'), store: 'updatePayment' },
    { name: 'copies', run: w => w.actions.payments.copy(payment, ['p2']), store: 'addPayments' },
    { name: 'all payments deleted', run: w => w.actions.payments.clear([closedDownPayment]), store: 'removePayment' },
    { name: 'a value', run: w => w.actions.valuations.save({ date: '2026-02-01', value: 1, note: '', is_purchase: false }, null), store: 'addValuation' },
    { name: 'a rate', run: w => w.actions.parts.savePeriod('part-1', newRate), store: 'addRatePeriod' },
    { name: 'a loan part', run: w => w.actions.parts.save(cachedPart, 'cloud-part'), store: 'updateLoanPart' },
    { name: 'a deleted loan part', run: w => w.actions.parts.remove('cloud-part'), store: 'removeLoanPart' },
    { name: 'settings', run: w => w.actions.settings.save({ ranteavdrag: false }), store: 'saveSettings' },
    { name: 'tracking', run: w => w.actions.settings.enableContributionTracking(), store: 'saveSettings' },
    { name: 'the bank profile', run: w => w.actions.agreements.saveBankProfile({ selection: null, year_basis: 360 }), store: 'updateBank' },
    { name: 'the surcharge answer', run: w => w.actions.agreements.saveIncomeSurcharge('m1', true), store: 'updateMortgage' },
    { name: 'an agreement', run: w => w.actions.agreements.create({ selection: { kind: 'existing', bankId: 'b1' }, label: '', start_date: '' }), store: 'addMortgage' },
    { name: 'a bank change', run: w => w.actions.agreements.changeBank({ selection: { kind: 'existing', bankId: 'b2' }, label: '', effective_date: '2026-02-01', parts: [] }), store: 'changeMortgageBank' },
    { name: 'a reverted bank change', run: w => w.actions.agreements.revertBankChange(), store: 'revertMortgageBankChange' },
    { name: 'an import in the route', run: w => w.actions.write(() => Store.importJSON('{}')), store: 'importJSON' },
  ]

  describe.each(writes)('another write: $name', ({ run, store }) => {
    const fail = (error: unknown) => (Store[store] as unknown as ReturnType<typeof vi.fn>).mockRejectedValueOnce(error)

    it.each([
      ['saved', null, false],
      ['queued', queued(), false],
      ['not saved', new PersistenceError('unknown'), true],
    ])('%s', async (_name, error, canUndo) => {
      const result = await mountWorkspace()
      await act(async () => { await result.current.actions.payments.remove('pay-1') })
      expect(result.current.feedback.undo.canUndo).toBe(true)
      vi.mocked(Store.removePayment).mockClear()
      if (error) fail(error)
      await act(async () => { await run(result.current).catch(() => {}) })
      expect(Store[store]).toHaveBeenCalled()
      expect(result.current.feedback.undo).toMatchObject(canUndo ? { canUndo } : { canUndo, open: false })
    })
  })

  it('the bank profile message waits until the undo toast has closed', async () => {
    const result = await mountWorkspace()
    vi.mocked(Store.autoFitBankProfiles).mockResolvedValue([autoFit()])
    await act(async () => { await result.current.actions.payments.remove('pay-1') })
    await waitFor(() => expect(result.current.state.banks[0].year_basis).toBe(360))
    expect(result.current.feedback.undo.open).toBe(true)
    expect(result.current.feedback.toast.show).toBe(false)
    act(() => result.current.feedback.undo.dismiss())
    expect(result.current.feedback.undo.canUndo).toBe(true)
    expect(result.current.feedback.toast).toMatchObject({ show: true, msg: expect.stringContaining('Bankprofil för Old bank') })
  })
})

// A save that is kept on the device throws too. A form that stays open then adds
// the row once more when Save is pressed again.
describe('a save that is kept on this device', () => {
  const offline = () => new PersistenceError('offline', { queued: true })
  const refused = () => new PersistenceError('validation', { queued: true })
  const REFUSED = 'Ändringen kunde inte sparas. Kontrollera uppgifterna och försök igen.'
  type Workspace = Awaited<ReturnType<typeof mountWorkspace>>['current']
  const partData = { label: 'Del', loan_number: '', start_balance: 400_000, start_date: '2026-02-01', archived: false }
  const paymentData = { loan_part_id: 'cloud-part', date: '2026-07-01', kind: 'interest', amount: 2_500, paid_by: 'joint', source: 'manual', description: '', balance_after: null } as Omit<Payment, 'id' | 'created_at'>
  const valueData = { date: '2026-07-01', value: 4_400_000, note: '', is_purchase: false }
  const rateData = { loan_part_id: 'cloud-part', start_date: '2026-08-01', end_date: null, rate: 4.29, rate_type: 'rörlig' as const }
  const change = { selection: { kind: 'custom' as const, label: 'Nya banken' }, label: 'Nytt', effective_date: '2026-02-01', parts: [{ label: 'Del', balance: 400_000, planned_amortization: null }] }
  const agreement = { selection: { kind: 'custom' as const, label: 'Nya banken' }, label: 'Nytt', start_date: '2026-02-01' }
  const WRITES = ['addPayment', 'updatePayment', 'addPayments', 'addValuation', 'updateValuation', 'addRatePeriod', 'updateRatePeriod', 'addLoanPart', 'updateLoanPart', 'addBank', 'updateBank', 'addMortgage', 'updateMortgage', 'changeMortgageBank'] as const

  beforeEach(() => { for (const name of WRITES) vi.mocked(Store[name]).mockReset().mockResolvedValue({ id: 'new' } as never) })

  const adds = [
    { name: 'a payment', run: (w: Workspace) => w.actions.payments.save(paymentData, null), write: 'addPayment', done: 'Betalning sparad.' },
    { name: 'a copied payment', run: (w: Workspace) => w.actions.payments.copy({ ...paymentData, id: 'x', created_at: '' }, ['a', 'b']), write: 'addPayments', done: 'Kopierad till 2 delar.' },
    { name: 'a value', run: (w: Workspace) => w.actions.valuations.save(valueData, null), write: 'addValuation', done: 'Värdering sparad.' },
    { name: 'a loan part', run: (w: Workspace) => w.actions.parts.save(partData, null), write: 'addLoanPart', done: 'Lånedel tillagd.' },
    { name: 'a rate', run: async (w: Workspace) => (await w.actions.parts.savePeriod('cloud-part', rateData)).ok, write: 'addRatePeriod', done: 'Ny räntesats sparad.' },
    { name: 'an agreement', run: async (w: Workspace) => { await w.actions.agreements.create({ ...agreement, selection: { kind: 'existing', bankId: 'b2' } }); return true }, write: 'addMortgage', done: 'Bolåneavtal skapat.' },
    { name: 'a bank change', run: async (w: Workspace) => { await w.actions.agreements.changeBank({ ...change, selection: { kind: 'existing', bankId: 'b2' } }); return true }, write: 'changeMortgageBank', done: 'Bankbyte genomfört. Lägg till räntevillkor för de nya lånedelarna.' },
  ] as const

  it.each(adds)('$name, offline: the form closes, the rows are read again, and the message says where it is', async ({ run, write, done }) => {
    vi.mocked(Store[write]).mockRejectedValue(offline())
    const result = await mountWorkspace()
    const reads = vi.mocked(Store.listPayments).mock.calls.length
    await act(async () => { expect(await run(result.current)).toBe(true) })
    expect(Store[write]).toHaveBeenCalledTimes(1)
    expect(vi.mocked(Store.listPayments).mock.calls.length).toBeGreaterThan(reads)
    expect(result.current.feedback.toast).toEqual({ msg: done + ' Inte sparat i molnet än.', show: true })
    expect(result.current.feedback.saved).toBe(false)
  })

  it.each(adds)('$name that the server refuses: the row is on this device, so the form closes and the message says why', async ({ run, write }) => {
    vi.mocked(Store[write]).mockRejectedValue(refused())
    const result = await mountWorkspace()
    await act(async () => { expect(await run(result.current)).toBe(true) })
    expect(result.current.feedback.toast).toEqual({ msg: REFUSED, show: true })
    expect(result.current.feedback.saved).toBe(false)
  })

  it.each(adds)('$name that the device can not keep: the form stays open', async ({ run, write }) => {
    vi.mocked(Store[write]).mockRejectedValue(new PersistenceError('unknown'))
    const result = await mountWorkspace()
    await act(async () => { expect(await run(result.current).catch(() => false)).toBe(false) })
    expect(result.current.feedback.saved).toBe(false)
  })

  const edits = [
    { name: 'a payment', run: (w: Workspace) => w.actions.payments.save(paymentData, 'x'), write: 'updatePayment', done: 'Betalning sparad.' },
    { name: 'a value', run: (w: Workspace) => w.actions.valuations.save(valueData, 'x'), write: 'updateValuation', done: 'Värdering sparad.' },
    { name: 'a loan part', run: (w: Workspace) => w.actions.parts.save(partData, 'x'), write: 'updateLoanPart', done: 'Lånedel uppdaterad.' },
    { name: 'a rate', run: async (w: Workspace) => (await w.actions.parts.savePeriod('cloud-part', rateData, 'x')).ok, write: 'updateRatePeriod', done: 'Ränteperioden uppdaterad.' },
  ] as const

  it.each(edits)('a change of $name: closes offline, stays open when refused', async ({ run, write, done }) => {
    vi.mocked(Store[write]).mockRejectedValueOnce(offline()).mockRejectedValueOnce(refused())
    const result = await mountWorkspace()
    await act(async () => { expect(await run(result.current)).toBe(true) })
    expect(result.current.feedback.toast.msg).toBe(done + ' Inte sparat i molnet än.')
    await act(async () => { expect(await run(result.current)).toBe(false) })
    expect(result.current.feedback.toast.msg).toBe(REFUSED)
  })

  it('a rate offline also closes the one before it', async () => {
    seedReads([cloudPart], [ratePeriod({ id: 'rp-prev', loan_part_id: 'cloud-part', end_date: null })])
    vi.mocked(Store.addRatePeriod).mockRejectedValue(offline())
    vi.mocked(Store.updateRatePeriod).mockRejectedValue(offline())
    const result = await mountWorkspace()
    await act(async () => { expect(await result.current.actions.parts.savePeriod('cloud-part', rateData)).toEqual({ ok: true }) })
    expect(Store.updateRatePeriod).toHaveBeenCalledWith('rp-prev', { end_date: '2026-07-31' })
    expect(result.current.feedback.toast.msg).toBe('Ny räntesats sparad. Inte sparat i molnet än.')
  })

  it('a new purchase price takes the place of the old one offline, and is not added again when that fails', async () => {
    const old: Valuation = { id: 'val-1', created_at: '', date: '2026-01-02', value: 4_000_000, note: '', is_purchase: true }
    vi.mocked(Store.listValuations).mockResolvedValue([old])
    vi.mocked(Store.addValuation).mockRejectedValue(offline())
    vi.mocked(Store.updateValuation).mockRejectedValueOnce(offline()).mockRejectedValueOnce(new PersistenceError('unknown'))
    const result = await mountWorkspace()
    const save = () => result.current.actions.valuations.save({ ...valueData, is_purchase: true }, null)
    await act(async () => { expect(await save()).toBe(true) })
    expect(Store.updateValuation).toHaveBeenCalledWith('val-1', { is_purchase: false })
    expect(result.current.feedback.toast.msg).toBe('Köpeskilling sparad. Inte sparat i molnet än.')
    await act(async () => { expect(await save()).toBe(true) })
    expect(result.current.feedback.toast.msg).toBe('Kunde inte spara ändringen. Försök igen.')
  })

  it.each([
    ['an agreement', 'addMortgage', (w: Workspace) => w.actions.agreements.create(agreement), 'bank_id'],
    ['a bank change', 'changeMortgageBank', (w: Workspace) => w.actions.agreements.changeBank(change), 'bank_id'],
  ] as const)('%s with a new bank, offline: one bank, and the agreement has it', async (_name, write, run, key) => {
    vi.mocked(Store.addBank).mockImplementation(async (bank) => {
      const before = vi.mocked(Store.cachedSnapshot)()
      vi.mocked(Store.cachedSnapshot).mockReturnValue({ ...before, banks: [...before.banks, { ...bank, id: 'b-new', created_at: '' } as Bank] })
      throw offline()
    })
    vi.mocked(Store[write]).mockRejectedValue(offline())
    const result = await mountWorkspace()
    await act(() => run(result.current))
    expect(Store.addBank).toHaveBeenCalledTimes(1)
    expect(Store[write]).toHaveBeenCalledTimes(1)
    expect(vi.mocked(Store[write]).mock.calls[0][0]).toMatchObject({ [key]: 'b-new' })
  })

  it('a bank profile with a new bank, offline: everything is kept and the dialog closes', async () => {
    vi.mocked(Store.addBank).mockImplementation(async (bank) => {
      const before = vi.mocked(Store.cachedSnapshot)()
      vi.mocked(Store.cachedSnapshot).mockReturnValue({ ...before, banks: [...before.banks, { ...bank, id: 'b-new', created_at: '' } as Bank] })
      throw offline()
    })
    vi.mocked(Store.updateMortgage).mockRejectedValue(offline())
    vi.mocked(Store.updateBank).mockRejectedValue(offline())
    const result = await mountWorkspace()
    await act(() => result.current.actions.agreements.saveBankProfile({ selection: { kind: 'custom', label: 'Nya banken' }, year_basis: 360 }))
    expect(Store.updateMortgage).toHaveBeenCalledWith('m1', { bank_id: 'b-new' })
    expect(Store.updateBank).toHaveBeenCalledWith('b-new', { year_basis: 360, year_basis_source: 'declared' })
    expect(result.current.feedback.toast.msg).toBe('Bankprofil sparad. Inte sparat i molnet än.')
  })

  it.each(adds.slice(0, 4))('$name: a second press while it is being saved does nothing', async ({ run, write }) => {
    let finish!: () => void
    vi.mocked(Store[write]).mockReturnValue(new Promise<never>((resolve) => { finish = () => resolve([] as never) }))
    const result = await mountWorkspace()
    const first = run(result.current)
    await act(async () => { expect(await run(result.current)).toBe(false) })
    await act(async () => { finish(); expect(await first).toBe(true) })
    expect(Store[write]).toHaveBeenCalledTimes(1)
  })
})
