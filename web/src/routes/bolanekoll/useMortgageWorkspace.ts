import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useSaveFlash } from '../../components/useSaveFlash'
import { useToast } from '../../components/useToast'
import { useUndo } from '../../components/useUndo'
import { useLang, useMessages } from '../../components/LanguageProvider'
import { money } from '../../lib/format'
import {
  hasChargeInMonth,
  makeBank,
  makePayment,
  proposeRatePeriodTransition,
  ratePeriodNeighbours,
  type Bank,
  type CatalogBank,
  type Contribution,
  type ExpectedCharge,
  type LoanPart,
  type Mortgage,
  type MortgageSettings,
  type Payment,
  type RatePeriod,
  type Valuation,
} from '../../lib/mortgage'
import * as Store from '../../lib/mortgage-store'
import { cannotBeRestored, withoutId } from '../../lib/mortgage-undo'
import { isQueued, toPersistenceError } from '../../lib/persistence-error'
import type { CreateAgreementInput } from './AgreementDialog'
import type { BankProfileSaveInput } from './BankProfileDialog'
import type { BankChangeResult } from './BankChangeWizard'
import type { BankSelection } from './BankPicker'
import { predecessorCloseFailedMessage, ratePeriodInvalidMessage } from './ratePeriodCopy'
import { m, saveErrorText, type BolanekollMessages } from './messages'

export type PendingChargeKind = 'interest' | 'payment' | 'amortization'

// Plan 128 §3 — the one-time, non-modal account of an auto-persisted bank
// profile. It states ONLY the conventions this write actually determined (a
// field the owner already declared is untouched and must not be re-announced)
// and the replay evidence it was proven on, so the owner can see both what
// changed and why it was trusted.
function autoFitMessage(fitted: Store.BankProfileAutoFit, t: BolanekollMessages): string {
  const determined: string[] = []
  if (fitted.written.year_basis) determined.push(t.toast.autoFitYear(fitted.written.year_basis))
  if (fitted.written.charge_basis) determined.push(t.toast.autoFitCharge[fitted.written.charge_basis])
  if (fitted.written.billing) determined.push(t.toast.autoFitBilling[fitted.written.billing])
  return t.toast.autoFit(fitted.bank.label, determined.join(', '), fitted.fit.covered, money(fitted.fit.residual))
}

/**
 * A save that the caller must be able to act on: the rate-period dialog stays
 * open with the draft intact and renders `message` inline, because a paired
 * write can fail halfway and leave a repair the owner has to perform by hand
 * (plan 127 §3).
 */
export type SavePeriodResult = { ok: true } | { ok: false; message: string }

/** Queued, but the server said no: it is sent again only if the user asks for it. */
function isRefused(error: unknown): boolean {
  return ['conflict', 'validation'].includes(toPersistenceError(error).category)
}

interface WorkspaceState {
  banks: Bank[]
  catalogBanks: CatalogBank[]
  mortgages: Mortgage[]
  parts: LoanPart[]
  payments: Payment[]
  valuations: Valuation[]
  periods: RatePeriod[]
  contributions: Contribution[]
  settings: MortgageSettings
}

/**
 * Owns Bolånekoll's persisted workspace boundary: synchronous cached seeding,
 * cloud refreshes, entity state, and the mutation sequences that must refresh
 * that state without weakening mortgage-store's cache/outbox semantics.
 *
 * CSV parsing, mapping, reconciliation, and commit remain in the route as a
 * separate workflow. Financial calculations remain pure in lib/mortgage.
 */
export function useMortgageWorkspace() {
  const [workspace, setWorkspace] = useState<WorkspaceState>(() => {
    const seed = Store.cachedSnapshot()
    return {
      banks: seed.banks,
      catalogBanks: [],
      mortgages: seed.mortgages,
      parts: seed.loan_parts,
      payments: seed.payments,
      valuations: seed.valuations,
      periods: seed.rate_periods,
      contributions: seed.contributions,
      settings: seed.settings,
    }
  })
  // False until the first cloud refresh resolves. Cached rows may render
  // immediately, but a cold cache must not flash the genuinely-empty state.
  const [loaded, setLoaded] = useState(false)
  const { toast, showToast: openToast } = useToast()
  const { saveVisible: saved, flashSaved } = useSaveFlash()
  const t = useMessages(m)
  const { lang } = useLang()
  // The background auto-fit toast fires from `refresh`, whose identity must not
  // change with the language (that would re-run the cloud read); read the
  // current copy through a ref instead.
  const tRef = useRef(t)
  useEffect(() => { tRef.current = t }, [t])

  const undo = useUndo({
    failedMessage: t.toast.undoFailed,
    onUndone: async queuedError => {
      showToast(queuedError == null ? t.toast.undone
        : isRefused(queuedError) ? saveErrorText(queuedError, lang)
          : t.toast.notInCloud(t.toast.undone))
      await refresh()
      if (queuedError == null) flashSaved()
    },
    onLost: () => showToast(t.toast.undoLost),
  })
  const { dismiss: dismissUndoToast } = undo
  // One message at a time: this one takes the place of the undo toast. The
  // action itself can still be undone.
  const showToast = useCallback((message: string) => {
    dismissUndoToast()
    openToast(message)
  }, [dismissUndoToast, openToast])

  // Nobody asked for this message, so it must not take an undo toast away.
  const [notice, setNotice] = useState<string | null>(null)
  useEffect(() => {
    if (notice === null || undo.open) return
    showToast(notice)
    setNotice(null)
  }, [notice, undo.open, showToast])

  const refresh = useCallback(async () => {
    const [parts, payments, valuations, periods, contributions, settings, banks, mortgages] = await Promise.all([
      Store.listLoanParts(),
      Store.listPayments(),
      Store.listValuations(),
      Store.listRatePeriods(),
      Store.listContributions(),
      Store.getSettings(),
      Store.listBanks(),
      Store.listMortgages(),
    ])
    setWorkspace(current => ({
      ...current,
      banks,
      mortgages,
      parts,
      payments,
      valuations,
      periods,
      contributions,
      settings,
    }))
    // Plan 128 §3 — auto-persist any bank profile the ledger now proves. This
    // is a background write the owner did not ask for, so it is fire-and-forget
    // like the catalogue read below: it must not delay the page, and a failure
    // is safe to lose (nothing was stored, so the next load simply retries).
    // Deliberately NOT flashSaved() — that pulse means "your save landed", and
    // firing it on load, when the owner did nothing, would misreport the write.
    Promise.resolve()
      .then(() => Store.autoFitBankProfiles(banks, mortgages, parts, periods, payments))
      .then(fitted => {
        if (!fitted?.length) return
        // Patch the freshly-written banks into state so the profile the UI
        // reads is the stored one immediately, without a second refresh.
        setWorkspace(current => ({
          ...current,
          banks: current.banks.map(bank => fitted.find(result => result.bank.id === bank.id)?.bank ?? bank),
        }))
        // One toast holds one message, so several banks share one string.
        setNotice(fitted.map(f => autoFitMessage(f, tRef.current)).join(' '))
      })
      .catch(() => { /* nothing was written; the next load retries */ })
    // The shared catalogue is best-effort and never blocks the household
    // workspace. Its store keeps a defensive cache of the last good result.
    Store.listCatalogBanks()
      .then(catalogBanks => setWorkspace(current => ({ ...current, catalogBanks })))
      .catch(() => setWorkspace(current => ({ ...current, catalogBanks: [] })))
    setLoaded(true)
  }, [])

  useEffect(() => { refresh() }, [refresh])

  // Preserve the route's legacy-tolerant selection: when every agreement is
  // archived, still surface the first one rather than making its rows vanish.
  const activeMortgage = useMemo<Mortgage | null>(
    () => workspace.mortgages.find(mortgage => mortgage && !mortgage.archived) ?? workspace.mortgages[0] ?? null,
    [workspace.mortgages],
  )
  const activeBank = useMemo<Bank | null>(
    () => activeMortgage?.bank_id
      ? (workspace.banks.find(bank => bank.id === activeMortgage.bank_id) ?? null)
      : null,
    [activeMortgage, workspace.banks],
  )

  function saveError(error: unknown): void {
    showToast(saveErrorText(error, lang))
  }

  /**
   * Every write that can't be undone goes through here. Once it is stored or
   * queued, the earlier action can't be undone any more: the rows may differ.
   */
  async function write<T>(run: () => Promise<T>): Promise<T> {
    try {
      const result = await run()
      undo.clear()
      return result
    } catch (error) {
      if (isQueued(error)) undo.clear()
      throw error
    }
  }

  /**
   * One press on Save, which can be several writes. The store also throws when a
   * change is kept on this device to be sent later. That is saved: a form that
   * stayed open would add its row once more.
   */
  function startSave() {
    const waiting: unknown[] = []
    async function keep(run: () => Promise<unknown>, alsoRefused: boolean): Promise<void> {
      try {
        await write(run)
      } catch (error) {
        if (!isQueued(error) || (isRefused(error) && !alsoRefused)) throw error
        waiting.push(error)
      }
    }
    return {
      /** A new row. It is on this device also when the server refuses it. */
      add: (run: () => Promise<unknown>) => keep(run, true),
      /** A changed row. Refused, it can be corrected and saved again without harm. */
      change: (run: () => Promise<unknown>) => keep(run, waiting.some(isRefused)),
      /** Shows the rows, and says where they are. */
      async done(message: string): Promise<void> {
        await refresh()
        if (!waiting.length) flashSaved()
        const refused = waiting.find(isRefused)
        showToast(refused ? saveErrorText(refused, lang) : waiting.length ? t.toast.notInCloud(message) : message)
      },
    }
  }
  type Save = ReturnType<typeof startSave>

  // A second press can come before the form has closed.
  const saving = useRef(false)
  async function once(run: () => Promise<boolean>): Promise<boolean> {
    if (saving.current) return false
    saving.current = true
    try {
      return await run()
    } catch (error) {
      saveError(error)
      return false
    } finally {
      saving.current = false
    }
  }

  // Without a question first, a second press can come before the row is gone.
  // A deleted id never comes back, so it stays here.
  const removed = useRef(new Set<string>())

  /** `restore` is null for a row that can't be put back. */
  async function removeRow(
    id: string,
    remove: () => Promise<unknown>,
    message: string,
    restore: (() => Promise<unknown>) | null,
  ): Promise<boolean> {
    if (removed.current.has(id)) return false
    removed.current.add(id)
    let done = message
    try {
      await remove()
    } catch (error) {
      if (!isQueued(error) || isRefused(error)) {
        removed.current.delete(id)
        if (isQueued(error)) undo.clear()
        saveError(error)
        return false
      }
      // Gone on this device and sent later, so it must be undoable too.
      done = t.toast.notInCloud(message)
    }
    if (restore) undo.offer(done, restore)
    else {
      undo.clear()
      showToast(done)
    }
    await refresh()
    if (done === message) flashSaved()
    return true
  }

  async function savePart(
    data: Omit<LoanPart, 'id' | 'created_at'>,
    existingId: string | null,
  ): Promise<boolean> {
    return once(async () => {
      const save = startSave()
      if (existingId) await save.change(() => Store.updateLoanPart(existingId, data))
      else await save.add(() => Store.addLoanPart({ ...data, mortgage_id: activeMortgage?.id ?? null }))
      await save.done(existingId ? t.toast.partUpdated : t.toast.partAdded)
      return true
    })
  }

  async function removePart(id: string): Promise<boolean> {
    try {
      await write(() => Store.removeLoanPart(id))
      await refresh()
      flashSaved()
      showToast(t.toast.partDeleted)
      return true
    } catch (error) {
      saveError(error)
      return false
    }
  }

  /** A new bank's id is only in the device's copy when the bank is not in the cloud yet. */
  async function addBank(record: Omit<Bank, 'id' | 'created_at'>, save: Save): Promise<string | null> {
    const known = new Set(Store.cachedSnapshot().banks.map(bank => bank.id))
    let id: string | null = null
    await save.add(async () => { id = (await Store.addBank(record)).id })
    return id ?? Store.cachedSnapshot().banks.find(bank => !known.has(bank.id))?.id ?? null
  }

  async function resolveBankSelection(selection: BankSelection, current: Bank | null, save: Save): Promise<string | null> {
    if (!selection) return current?.id ?? null
    if (selection.kind === 'existing') return selection.bankId
    if (selection.kind === 'catalog') {
      const existing = workspace.banks.find(bank => bank.catalog_id === selection.catalogId)
      if (existing) return existing.id
      return addBank(makeBank({ label: selection.label, catalog_id: selection.catalogId }), save)
    }
    return addBank(makeBank({ label: selection.label.trim() || t.defaults.ownBank }), save)
  }

  // These dialog-owned writes deliberately reject. The dialogs catch the
  // rejection, keep their form open, and render the stable persistence error.
  async function saveBankProfile(input: BankProfileSaveInput): Promise<void> {
    const save = startSave()
    const bankId = await resolveBankSelection(input.selection, activeBank, save)
    if (activeMortgage && bankId && activeMortgage.bank_id !== bankId) {
      await save.change(() => Store.updateMortgage(activeMortgage.id, { bank_id: bankId }))
    }
    const targetBankId = bankId ?? activeBank?.id ?? null
    if (targetBankId) {
      // Only a field the owner actually touched appears on `input` at all
      // (BankProfileDialog diffs against what each control opened on) — an
      // absent key must stay absent from the patch, not become an explicit
      // null, or this save would erase a sibling field's undeclared 'detected'
      // value the owner never meant to touch (plan 128 write-once).
      const patch: Partial<Bank> = {}
      if ('year_basis' in input) { patch.year_basis = input.year_basis; patch.year_basis_source = input.year_basis == null ? null : 'declared' }
      if ('billing' in input) { patch.billing = input.billing; patch.billing_source = input.billing == null ? null : 'declared' }
      if ('charge_basis' in input) { patch.charge_basis = input.charge_basis; patch.charge_basis_source = input.charge_basis == null ? null : 'declared' }
      if (Object.keys(patch).length) await save.change(() => Store.updateBank(targetBankId, patch))
    }
    await save.done(t.toast.profileSaved)
  }

  async function saveIncomeSurcharge(mortgageId: string, value: boolean | null): Promise<void> {
    await write(() => Store.updateMortgage(mortgageId, { income_surcharge: value }))
    await refresh()
    flashSaved()
    showToast(t.toast.settingsSaved)
  }

  async function createAgreement(input: CreateAgreementInput): Promise<void> {
    const save = startSave()
    const bankId = await resolveBankSelection(input.selection, null, save)
    await save.add(() => Store.addMortgage({
      bank_id: bankId,
      label: input.label || t.defaults.mortgage,
      start_date: input.start_date || null,
      archived: false,
      end_date: null,
    }))
    await save.done(t.toast.agreementCreated)
  }

  // Atomic agreement transitions surface both through the route toast and by
  // rejection, so the wizard/history dialog can also stay open with its alert.
  async function changeBank(result: BankChangeResult): Promise<void> {
    if (!activeMortgage) throw new Error('no active agreement')
    try {
      const save = startSave()
      const bankId = await resolveBankSelection(result.selection, null, save)
      if (!bankId) throw new Error('no bank selected')
      await save.add(() => Store.changeMortgageBank({
        old_mortgage_id: activeMortgage.id,
        bank_id: bankId,
        label: result.label,
        parts: result.parts,
        effective_date: result.effective_date,
      }))
      await save.done(t.toast.bankChanged)
    } catch (error) {
      saveError(error)
      throw error
    }
  }

  async function revertBankChange(): Promise<void> {
    if (!activeMortgage) throw new Error('no active agreement')
    try {
      await write(() => Store.revertMortgageBankChange(activeMortgage.id))
      await refresh()
      flashSaved()
      showToast(t.toast.bankReverted)
    } catch (error) {
      saveError(error)
      throw error
    }
  }

  // Plan 127 §3. Creating a rate period is the one workspace write that may
  // have to touch a SECOND row — the predecessor it supersedes — so it reports
  // a result rather than a bare boolean: the dialog has to stay open with the
  // draft intact and show which repair is outstanding.
  async function savePeriod(
    partId: string,
    data: Omit<RatePeriod, 'id' | 'created_at'>,
    existingId?: string,
  ): Promise<SavePeriodResult> {
    // Both paths run the same pure proposal, but an edit is a correction of one
    // row and deliberately keeps today's plain update path (plan 127 §1): with
    // an empty timeline the proposal applies exactly the date/rate rules and no
    // neighbour rules, so an edit is validated without re-resolving neighbours.
    const proposal = proposeRatePeriodTransition(partId, existingId ? [] : workspace.periods, data)
    if (proposal.status === 'invalid') {
      const neighbours = existingId ? null : ratePeriodNeighbours(partId, workspace.periods, data.start_date)
      const message = ratePeriodInvalidMessage(proposal.reason, neighbours, t)
      showToast(message)
      return { ok: false, message }
    }

    const save = startSave()
    if (existingId) {
      try {
        await save.change(() => Store.updateRatePeriod(existingId, data))
        await save.done(t.periodCopy.updated)
        return { ok: true }
      } catch (error) {
        saveError(error)
        return { ok: false, message: saveErrorText(error, lang) }
      }
    }

    const { successor, close } = proposal.transition

    // Step 1 — insert. Nothing is written yet, so a failure here leaves the
    // stored timeline exactly as it was.
    try {
      await save.add(() => Store.addRatePeriod(successor))
    } catch (error) {
      saveError(error)
      return { ok: false, message: saveErrorText(error, lang) }
    }

    // Step 2 — close the predecessor. Deliberately NOT atomic: plan 127 Fix 3
    // cut the security-definer RPC (migration, row locking, server-side
    // revalidation, replay idempotence) because this is a low-frequency
    // single-user write whose failure mode is a visible, repairable overlap —
    // plan 126's strict resolution renders an overlapping timeline as "no
    // current rate" on a named part, never as a wrong figure. The price of that
    // cut is this branch: the owner must be told the exact date to set by hand.
    if (close) {
      try {
        await save.change(() => Store.updateRatePeriod(close.id, { end_date: close.end_date }))
      } catch {
        // The new period IS persisted, so refresh anyway — the page has to show
        // the overlap the owner is being asked to repair. A refresh that itself
        // fails must not swallow the repair instruction.
        await refresh().catch(() => {})
        const message = predecessorCloseFailedMessage(close.end_date, t)
        showToast(message)
        return { ok: false, message }
      }
    }

    await save.done(t.periodCopy.created)
    return { ok: true }
  }

  async function removePeriod(id: string): Promise<boolean> {
    const before = workspace.periods.find(period => period.id === id)
    if (!before) return false
    // Not savePeriod: it would close the period before this one.
    return removeRow(id, () => Store.removeRatePeriod(id), t.toast.periodDeleted,
      () => Store.addRatePeriod(withoutId(before)))
  }

  async function enableContributionTracking(): Promise<boolean> {
    try {
      await write(() => Store.saveSettings({ track_contributions: true }))
      await refresh()
      flashSaved()
      showToast(t.toast.trackingOn)
      return true
    } catch (error) {
      saveError(error)
      return false
    }
  }

  async function saveValuation(
    data: Omit<Valuation, 'id' | 'created_at'>,
    existingId: string | null,
  ): Promise<boolean> {
    return once(async () => {
      const save = startSave()
      if (existingId) await save.change(() => Store.updateValuation(existingId, data))
      else await save.add(() => Store.addValuation(data))
      try {
        for (const valuation of data.is_purchase ? workspace.valuations : []) {
          if (valuation.id !== existingId && valuation.is_purchase) {
            await save.change(() => Store.updateValuation(valuation.id, { is_purchase: false }))
          }
        }
      } catch (error) {
        if (existingId) throw error
        // The new value is saved, so the form must not add it again.
        await refresh()
        saveError(error)
        return true
      }
      await save.done(data.is_purchase ? t.toast.purchaseSet : t.toast.valuationSaved)
      return true
    })
  }

  async function removeValuation(id: string): Promise<boolean> {
    const before = workspace.valuations.find(valuation => valuation.id === id)
    if (!before) return false
    return removeRow(id, () => Store.removeValuation(id), t.toast.valuationDeleted,
      () => Store.addValuation(withoutId(before)))
  }

  async function savePayment(
    data: Omit<Payment, 'id' | 'created_at'>,
    existingId: string | null,
  ): Promise<boolean> {
    return once(async () => {
      const save = startSave()
      if (existingId) await save.change(() => Store.updatePayment(existingId, data))
      else await save.add(() => Store.addPayment(data))
      await save.done(t.toast.paymentSaved)
      return true
    })
  }

  async function removePayment(id: string): Promise<boolean> {
    const before = workspace.payments.find(payment => payment.id === id)
    if (!before) return false
    // Not makePayment: it drops mortgage_id, and a closed agreement's down
    // payment would move to the active one.
    return removeRow(id, () => Store.removePayment(id), t.toast.paymentDeleted,
      cannotBeRestored(before, workspace.parts) ? null : () => Store.addPayment(withoutId(before)))
  }

  async function copyPayment(source: Payment, targetIds: string[]): Promise<boolean> {
    return once(async () => {
      const save = startSave()
      await save.add(() => Store.addPayments(targetIds.map(partId => makePayment({
        ...source,
        loan_part_id: partId,
        balance_after: null,
      }))))
      await save.done(t.toast.copied(targetIds.length))
      return true
    })
  }

  async function saveSettings(patch: Partial<MortgageSettings>): Promise<boolean> {
    try {
      await write(() => Store.saveSettings(patch))
      await refresh()
      flashSaved()
      showToast(t.toast.settingsSaved)
      return true
    } catch (error) {
      saveError(error)
      return false
    }
  }

  /**
   * The rate in the what-if. True when it is kept, also when only on this device:
   * it is sent later, and trying again would queue it twice.
   */
  async function saveWhatIfRate(rate: number | null): Promise<boolean> {
    try {
      await write(() => Store.saveSettings({ what_if_rate_pct: rate }))
    } catch (error) {
      if (!isQueued(error) || isRefused(error)) {
        saveError(error)
        return false
      }
      await refresh()
      showToast(t.toast.notInCloud(t.toast.whatIfRateSet))
      return true
    }
    await refresh()
    flashSaved()
    showToast(t.toast.settingsSaved)
    return true
  }

  // Charges being approved now. A second press before the page shows the rows
  // would add them twice, and an undo would then take back only one of them.
  const approving = useRef(new Set<string>())

  async function logPredicted(
    entries: Array<{ charge: ExpectedCharge; kind: PendingChargeKind; amount: number }>,
  ): Promise<boolean> {
    const keyOf = (entry: typeof entries[number]) => JSON.stringify([entry.charge.loan_part_id, entry.charge.next_date, entry.kind])
    const toLog = entries.filter(entry =>
      entry.amount > 0
      && !approving.current.has(keyOf(entry))
      && !hasChargeInMonth(
        workspace.payments,
        entry.charge.loan_part_id,
        entry.charge.next_date,
        entry.kind,
      ))
    if (!toLog.length) return false
    const keys = toLog.map(keyOf)
    keys.forEach(key => approving.current.add(key))
    try {
      const saved = await Store.addPayments(toLog.map(entry => makePayment({
        loan_part_id: entry.charge.loan_part_id,
        date: entry.charge.next_date,
        kind: entry.kind,
        description: t.defaults.approvedForecast,
        amount: entry.amount,
        balance_after: entry.charge.balance - entry.charge.amortization,
        source: 'predicted',
      })))
      const ids = saved.map(payment => payment.id)
      undo.offer(t.toast.logged(toLog.length), () => Store.removePayments(ids))
      await refresh()
      flashSaved()
      return true
    } catch (error) {
      saveError(error)
      if (isQueued(error)) {
        // The error has no ids to undo with. The rows are on this device: show
        // them, so they can be deleted one by one and not be approved again.
        undo.clear()
        await refresh()
      }
      return false
    } finally {
      keys.forEach(key => approving.current.delete(key))
    }
  }

  // Plan 126 §5 — there is deliberately NO refreshPredicted here. A row the
  // owner approved (source: 'predicted', "Godkänd prognos") is frozen forever;
  // the only thing that may replace it is the bank's next real import. Adding a
  // model-driven rewrite back would breach the acceptance boundary.

  async function clearPayments(payments: Payment[]): Promise<boolean> {
    if (!payments.length) return false
    try {
      for (const payment of payments) await write(() => Store.removePayment(payment.id))
      await refresh()
      flashSaved()
      showToast(t.toast.paymentsDeleted)
      return true
    } catch (error) {
      saveError(error)
      return false
    }
  }

  return {
    state: { ...workspace, loaded },
    selection: { activeMortgage, activeBank },
    feedback: {
      toast: { ...toast, show: toast.show && !undo.open },
      undo,
      saved,
      showToast,
      flashSaved,
      showError: saveError,
    },
    actions: {
      refresh,
      write,
      parts: { save: savePart, remove: removePart, savePeriod, removePeriod },
      agreements: { saveBankProfile, saveIncomeSurcharge, create: createAgreement, changeBank, revertBankChange },
      valuations: { save: saveValuation, remove: removeValuation },
      payments: { save: savePayment, remove: removePayment, copy: copyPayment, logPredicted, clear: clearPayments },
      settings: { save: saveSettings, saveWhatIfRate, enableContributionTracking },
    },
  }
}
