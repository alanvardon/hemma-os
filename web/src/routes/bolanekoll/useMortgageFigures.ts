import { useMemo } from 'react'
import type { EquityPoint } from '../../components/charts/EquityStackChart'
import { useLang, useMessages } from '../../components/LanguageProvider'
import { usePersonIdentity } from '../../components/usePersonIdentity'
import { usePersonNames } from '../../components/usePersonNames'
import {
  parseAmount,
  totalBalance, totalAmortized, totalInterest, ranteavdrag, resolvePartBalance,
  propertyValue, equity, loanToValue,
  purchasePrice, costBasisEquity, costBasisOwnedPct, costBasisSplit, marketEquitySplit, derivedDeposit,
  groupLoanParts, weightedAvgRate, amorteringskravStatus,
  partsForMortgage, paymentsForMortgage, partsMissingRateTerms, partsMissingCurrentRateTerms,
  activeAgreementParts as activeAgreementPartsScope, activeAgreementPayments as activeAgreementPaymentsScope,
  equityTimeline, projectMilestones, monthlyAmortizationRate, monthlyCost, rateWhatIf,
  expectedCharges, forecastInterest, hasChargeInMonth, pendingChargeSeries, stalePredictedRows,
  reconcileBalance,
  bankForPart, suggestBankProfile, effectiveBankProfile, fitBankProfile,
  upcomingRatePeriods,
} from '../../lib/mortgage'
import type { Owner, ExpectedCharge, Mortgage, CatalogBank, EffectiveBankProfile } from '../../lib/mortgage'
import { parseScenarioRate } from './format'
import { m as bk } from './messages'
import { fmtPct, monthLabelFor } from './shared'
import type { PendingChargeKind, useMortgageWorkspace } from './useMortgageWorkspace'

/**
 * Every value Bolånekoll derives from the stored workspace. It only reads: no
 * writes and no view state. What the page itself owns (the day, the what-if
 * inputs) comes in as arguments. The formulas are in lib/mortgage.
 */
export function useMortgageFigures({ workspace, today, valuesUnknown, extraAmort, whatIfRate, householdCosts }: {
  workspace: Pick<ReturnType<typeof useMortgageWorkspace>, 'state' | 'selection'>
  today: string
  valuesUnknown: boolean
  extraAmort: string
  whatIfRate: string | null
  householdCosts: number | null
}) {
  const t = useMessages(bk)
  const { lang } = useLang()
  const {
    state: { banks, catalogBanks, mortgages, parts, payments, valuations, periods, contributions, settings },
    selection: { activeMortgage, activeBank },
  } = workspace

  const { nameOf } = usePersonNames(settings.owner_a_name, settings.owner_b_name)

  // Plan 103 — the active mortgage the UI surfaces (the model supports many; we
  // show one). First non-archived, else the first. Legacy data with no mortgage
  // → null, and the Lånedelar list renders flat, exactly as before. The
  // `?? mortgages[0]` fallback is deliberate legacy tolerance (plan 103): a
  // household whose only agreement predates end_date/archived semantics (and may
  // carry archived=true) still surfaces its parts rather than vanishing — so we
  // keep it rather than the stricter domain activeMortgage(), which returns null
  // when every agreement is archived.
  // Plan 109c — the ACTIVE-agreement view scope. The bank-change RPC archives the
  // AGREEMENT (mortgages.archived + end_date), never the old agreement's loan
  // parts, so filtering by a part's own `archived` flag would keep an old
  // agreement's parts in the ACTIVE ledger and merge both agreements' balances
  // (plan 109 decision 6; mortgage.ts "Agreement scoping"). Active scoping must
  // go through the mortgage link. Legacy parts with no agreement link
  // (mortgage_id null — possible via old JSON import) stay VISIBLE here in a
  // repair state with an "ej kopplad" indicator, rather than disappearing or
  // being silently adopted by the active agreement.
  const activeViewParts = useMemo(
    () => activeAgreementPartsScope(parts, activeMortgage?.id ?? null),
    [parts, activeMortgage])
  // Ledger rows in the active view: part-linked rows via the active-view parts;
  // partless rows (down payments) via their own agreement provenance, keeping
  // unlinked legacy rows visible. Old agreement transactions live in the history
  // modal, not here (plan 109 decision 6/7).
  const activeViewPayments = useMemo(
    () => activeAgreementPaymentsScope(payments, activeViewParts, activeMortgage?.id ?? null),
    [payments, activeViewParts, activeMortgage])
  // The live ledger (non-archived active-view parts) and this agreement's own
  // settled/restructured parts (its "Avslutade" list) — NOT the old bank's
  // parts, which are reached through the history modal.
  const activeParts = useMemo(() => activeViewParts.filter(p => !p.archived), [activeViewParts])
  const archivedParts = useMemo(() => activeViewParts.filter(p => p.archived), [activeViewParts])
  // Plan 127 §4 — Kommande band: future rate periods on the live Lånedelar
  // rows only (`activeParts`, never archived/other-agreement parts), grouped
  // by the day they take effect. Pure grouping/counting lives in
  // upcomingRatePeriods; this component only renders what it returns.
  const upcoming = useMemo(() => upcomingRatePeriods(activeParts, periods, today), [activeParts, periods, today])

  const balance = useMemo(() => totalBalance(activeViewParts, activeViewPayments), [activeViewParts, activeViewPayments])
  // The balance resolver is also the provenance source for the dashboard: a
  // provisional Betalning must never look like an observed Saldo result.
  const balanceResolutions = useMemo(
    () => new Map(activeParts.map(p => [p.id, resolvePartBalance(p, payments)])),
    [activeParts, payments],
  )
  const estimatedPartIds = useMemo(
    () => new Set([...balanceResolutions.entries()]
      .filter(([, result]) => result.warnings.includes('missing-interest'))
      .map(([id]) => id)),
    [balanceResolutions],
  )
  const estimatedPaymentIds = useMemo(() => new Set(payments
    .filter(p => p.kind === 'payment' && p.loan_part_id && estimatedPartIds.has(p.loan_part_id))
    .filter(p => {
      const resolution = balanceResolutions.get(p.loan_part_id!)
      if (!resolution || p.date <= resolution.anchor.date) return false
      const hasInterest = payments.some(other => other.loan_part_id === p.loan_part_id
        && other.kind === 'interest' && other.date?.slice(0, 7) === p.date?.slice(0, 7))
      return !hasInterest
    })
    .map(p => p.id)), [payments, estimatedPartIds, balanceResolutions])
  const value = useMemo(() => propertyValue(valuations), [valuations])
  const eq = useMemo(() => equity(value, balance), [value, balance])
  const ltv = useMemo(() => loanToValue(balance, value), [balance, value])
  const amortized = useMemo(() => totalAmortized(parts, payments), [parts, payments])
  const interest = useMemo(() => totalInterest(payments), [payments])
  const deduction = useMemo(() => ranteavdrag(interest), [interest])
  const hasValuation = valuations.length > 0

  // Cost-basis equity: valuation-independent, anchored on the flagged köpeskilling.
  const price = useMemo(() => purchasePrice(valuations), [valuations])
  const hasPurchase = price > 0
  const costBasisEq = useMemo(() => costBasisEquity(price, balance), [price, balance])
  const ownedPct = useMemo(() => costBasisOwnedPct(price, balance), [price, balance])
  const cbSplit = useMemo(() => costBasisSplit(price, balance, payments, contributions, settings), [price, balance, payments, contributions, settings])
  const marketSplit = useMemo(() => marketEquitySplit(value, balance, payments, contributions, settings), [value, balance, payments, contributions, settings])
  const deposit = useMemo(() => derivedDeposit(price, parts, payments), [price, parts, payments])
  const downPayments = useMemo(() => payments.filter(p => p.kind === 'down_payment'), [payments])
  const extraAmortizationPayments = useMemo(
    () => payments.filter(p => p.kind === 'amortization' && p.is_insats),
    [payments],
  )
  const timeline = useMemo(() => equityTimeline(parts, payments, valuations, settings, contributions), [parts, payments, valuations, settings, contributions])

  const loanGroups = useMemo(() => groupLoanParts(activeViewParts, periods, activeViewPayments, today), [activeViewParts, periods, activeViewPayments, today])
  // Next villkorsändring for the hero note: the soonest dated group. loanGroups
  // is already ordered expired-first then by ascending end_date, so the first
  // dated group IS the next (or most-overdue) reprice — and it carries what the
  // bare date can't: how much of the loan moves, and off which rate.
  const nextReprice = useMemo(() => loanGroups.find(g => !g.is_catchall && g.days_left != null) ?? null, [loanGroups])

  const costRows = useMemo(() => monthlyCost(payments, { ranteavdrag: settings.ranteavdrag }), [payments, settings.ranteavdrag])
  // Plan 126 §2 — the blended rate (and the Prognos "Nu (…)" label it feeds) is
  // a CURRENT figure, so it reads the periods covering `today`, the same
  // captured day the groups and member badges use. A part with no current
  // coverage contributes nothing rather than contributing a future rate.
  const blended = useMemo(() => weightedAvgRate(activeViewParts, periods, activeViewPayments, today), [activeViewParts, periods, activeViewPayments, today])
  const krav = useMemo(() => amorteringskravStatus(activeViewParts, activeViewPayments, valuations, settings, activeMortgage), [activeViewParts, activeViewPayments, valuations, settings, activeMortgage])

  const extra = Math.max(0, parseAmount(extraAmort) || 0)
  const base = useMemo(() => monthlyAmortizationRate(activeViewParts, activeViewPayments), [activeViewParts, activeViewPayments])
  const ms = useMemo(() => projectMilestones(activeViewParts, activeViewPayments, valuations, settings, { extraMonthly: extra }), [activeViewParts, activeViewPayments, valuations, settings, extra])
  // Rate what-if — derive the editable value rather than seeding via effect, so
  // an untouched null setting continues to track an async-loaded blended rate.
  // Takes `base` (observed amortization), NOT `extra`: the rate comparison
  // ignores the extra-amortering input (plan 82, decision 7).
  const savedScenarioRate = settings.what_if_rate_pct
  const fallbackScenarioRate = savedScenarioRate ?? blended
  const shownScenarioRate = whatIfRate ?? fallbackScenarioRate.toFixed(2)
  const draftScenarioRate = whatIfRate == null ? null : parseScenarioRate(whatIfRate)
  const hypRate = draftScenarioRate ?? fallbackScenarioRate
  // Amortering in the what-if = observed monthly amortering + whatever's typed in
  // "Extra amortering", so nu/vid read as the full monthly payment (interest +
  // amortering), not interest alone.
  const whatIf = useMemo(() => rateWhatIf(balance, blended, hypRate, base + extra, householdCosts ?? 0), [balance, blended, hypRate, base, extra, householdCosts])

  // Expected next charge (plan 23): arithmetic from stored data — balance ×
  // rate × days/365 — calibrated against the real charge history. Read-only
  // here; writes happen only via the explicit log button / import supersede.
  // Plan 104 — thread the bank entities (and the full part list) into the
  // forecast so a declared lock overrides detection AND the year-basis learner
  // can pool evidence across all of a bank's parts (phase 2). Plan 126 adds the
  // catalogue rows so the forecast resolves the SAME effectiveBankProfile the
  // Bankvillkor panel displays — without them a curated catalogue convention
  // would be shown in the UI but silently ignored when pricing the charge.
  const forecastOpts = useMemo(() => ({ banks, mortgages, parts: activeViewParts, catalogBanks }),
    [banks, mortgages, activeViewParts, catalogBanks])
  const prognos = useMemo(() => expectedCharges(activeViewParts, periods, activeViewPayments, forecastOpts), [activeViewParts, periods, activeViewPayments, forecastOpts])
  // Plan 104 (phase 2) — the parts on the active bank, the learner's suggestion
  // for them, and any drift between a declared lock and the fresh evidence.
  const activeBankParts = useMemo(
    () => activeBank ? parts.filter(p => bankForPart(p, mortgages, banks)?.id === activeBank.id) : [],
    [activeBank, parts, mortgages, banks])
  const bankSuggestion = useMemo(
    () => activeBank ? suggestBankProfile(activeBankParts, periods, payments) : null,
    [activeBank, activeBankParts, periods, payments])
  // Plan 109b/c — the catalogue row backing the active bank, and the resolved
  // effective profile (declared lock > confident detection > catalogue > default)
  // with any convention drift. Drift drives the card badge; the full explanation
  // lives in the bank-profile modal.
  const activeCatalog = useMemo<CatalogBank | null>(
    () => activeBank?.catalog_id ? (catalogBanks.find(c => c.id === activeBank.catalog_id) ?? null) : null,
    [activeBank, catalogBanks])
  const effectiveProfile = useMemo<EffectiveBankProfile | null>(
    () => activeBank ? effectiveBankProfile(activeBank, activeCatalog, activeBankParts, periods, payments) : null,
    [activeBank, activeCatalog, activeBankParts, periods, payments])
  // Plan 128 Stage 5 — the replay evidence behind the resolved profile, shown
  // in the Bankprofil modal so the residual is visible whether or not the fit
  // has actually been persisted.
  const activeBankFit = useMemo(
    () => activeBank ? fitBankProfile(activeBankParts, periods, payments) : null,
    [activeBank, activeBankParts, periods, payments])
  // How many agreements point at the active bank profile — so the modal can make
  // its household-wide reuse clear when a lock would affect several avtal.
  const agreementCount = useMemo(
    () => activeBank ? mortgages.filter(m => m && m.bank_id === activeBank.id).length : 0,
    [activeBank, mortgages])
  // Plan 109c — the active parts still lacking a current rate period. A fresh
  // agreement right after a bank change is entirely in this state (rates are
  // deliberately not copied); the card prompts for Lägg till räntevillkor until
  // every part has one, so the forecast never silently reads as 0 %.
  const missingRate = useMemo(() => partsMissingRateTerms(activeParts, periods), [activeParts, periods])
  // Plan 126 §2 — the other half of that split: parts that DO have räntevillkor,
  // but none covering `today` (a gap, a lapsed timeline, an all-future one, or
  // two overlapping rows). Such a part has no current rate anywhere — no Nästa
  // avisering, no group rate, catch-all placement — so it needs its own
  // explanation. Disjoint from `missingRate` by construction, so the two prompts
  // never both name the same part.
  const missingCurrentRate = useMemo(
    () => partsMissingCurrentRateTerms(activeParts, periods, today),
    [activeParts, periods, today])
  // Plan 109c — Ångra bankbyte is offered only while the new (active) agreement
  // is still pristine: no payment references its parts (or itself as a partless
  // down payment) and no rate period touches its parts. Computed client-side for
  // display; the revert RPC re-verifies before deleting anything.
  const activeAgreementParts = useMemo(
    () => activeMortgage ? partsForMortgage(parts, activeMortgage.id) : [],
    [parts, activeMortgage])
  const bankChangePredecessor = useMemo<Mortgage | null>(
    () => activeMortgage
      ? (mortgages.find(m => m && m.archived && m.id !== activeMortgage.id
          && (m.end_date ?? null) === (activeMortgage.start_date ?? null)) ?? null)
      : null,
    [mortgages, activeMortgage])
  const canRevertBankChange = useMemo(() => {
    if (!activeMortgage || !bankChangePredecessor) return false
    const partIds = new Set(activeAgreementParts.map(p => p.id))
    const hasPeriods = periods.some(pr => pr.loan_part_id && partIds.has(pr.loan_part_id))
    const hasPayments = paymentsForMortgage(payments, parts, activeMortgage.id).length > 0
    return !hasPeriods && !hasPayments
  }, [activeMortgage, bankChangePredecessor, activeAgreementParts, periods, payments, parts])
  const forecast = useMemo(() => forecastInterest(activeViewParts, periods, activeViewPayments), [activeViewParts, periods, activeViewPayments])
  // The next UNCOVERED charge per part: once a month is fully logged (or
  // imported), the Nästa avisering block rolls forward to the following month
  // rather than going quiet — there is always a next avisering to look at.
  const pendingSeries = useMemo(
    () => activeParts
      .map(p => pendingChargeSeries(p, periods, activeViewPayments, 12, forecastOpts))
      .filter(s => s.length > 0 && s[0].interest > 0),
    [activeParts, periods, activeViewPayments, forecastOpts])
  const pendingCharges = useMemo(() => pendingSeries.map(s => s[0]), [pendingSeries])
  // Flattened to ONE entry per upcoming transaction, mirroring the bank's avi:
  // per part a Ränta row and — when the ledger has betalning history — the
  // bank's Betalning row (the TOTAL debit, ränta + amortering; equal to the
  // ränta on an interest-only part). Ledgers without betalning rows keep the
  // legacy separate amortering line. Each line is individually loggable and
  // individually guarded.
  const chargeEntries = (r: ExpectedCharge): Array<{ charge: ExpectedCharge; kind: PendingChargeKind; amount: number }> => {
    const out: Array<{ charge: ExpectedCharge; kind: PendingChargeKind; amount: number }> = []
    if (r.interest > 0) out.push({ charge: r, kind: 'interest', amount: r.interest })
    if (r.betalning != null) {
      if (r.betalning > 0) out.push({ charge: r, kind: 'payment', amount: r.betalning })
    } else if (r.amortization > 0) out.push({ charge: r, kind: 'amortization', amount: r.amortization })
    return out
  }
  const pendingEntries = useMemo(() => pendingCharges.flatMap(r =>
    chargeEntries(r).filter(e => !hasChargeInMonth(payments, r.loan_part_id, r.next_date, e.kind))),
  [pendingCharges, payments])  // eslint-disable-line react-hooks/exhaustive-deps -- chargeEntries is pure
  // The months AFTER the loggable one — a read-only preview of the coming
  // year's avier (each month at the rate of the period covering it, balance
  // stepping down each period).
  const futureEntries = useMemo(() => pendingSeries.flatMap(s => s.slice(1))
    .flatMap(chargeEntries)
    .sort((a, b) => a.charge.next_date.localeCompare(b.charge.next_date)
      || a.charge.loan_part_id.localeCompare(b.charge.loan_part_id)
      || (a.kind === b.kind ? 0 : a.kind === 'interest' ? -1 : 1)),
  [pendingSeries])  // eslint-disable-line react-hooks/exhaustive-deps -- chargeEntries is pure

  // Förväntade rows logged with an OLDER model keep their logged amounts —
  // nothing rewrites ledger rows on visit. Surface the drift with an explicit
  // one-click refresh instead (each entry carries the corrected values).
  const staleRows = useMemo(() => stalePredictedRows(activeViewParts, periods, activeViewPayments), [activeViewParts, periods, activeViewPayments])

  const reconcile = useMemo(() => reconcileBalance(activeViewParts, activeViewPayments).filter(r => {
    if (r.drift == null || r.start_balance == null) return false
    return Math.abs(r.drift) >= Math.max(r.start_balance * 0.01, 5000)
  }), [activeViewParts, activeViewPayments])

  // ── Chart data (stacked area: my equity → partner → bank) ────────────────────
  // Resolve the timeline into display-ordered bands; negatives clip to 0 so the
  // stack never inverts (matches the old Chart.js Math.max(0, …)).
  // "Me" is a VIEW concern only (plan 111): when the signed-in account has a
  // Bolånekoll person binding it decides which of A/B is emphasized; an
  // unmapped account keeps the legacy `i_am` perspective, so existing
  // households look unchanged before reconciliation. A/B data, order and every
  // calculated value are person-independent and never move with this.
  const identityView = usePersonIdentity()
  const me: Owner = identityView.myToolSlot('bolanekoll') ?? (settings.i_am === 'b' ? 'b' : 'a')
  const other: Owner = me === 'a' ? 'b' : 'a'
  // The plan-111 "Du" treatment renders ONLY when the account is actually mapped
  // to a Bolånekoll slot — `mappedSlot` is null for an unmapped/unbound account,
  // so an existing household keeps today's display and no incorrect Du marker.
  const mappedSlot = identityView.myToolSlot('bolanekoll')
  const isSelf = (o: Owner) => mappedSlot === o
  const isOther = (o: Owner) => mappedSlot != null && mappedSlot !== o
  // Once bound, canonical names are the live display names; else fall back to the
  // legacy owner_a_name/owner_b_name via usePersonNames.
  const ownerName = (o: 'a' | 'b' | null | undefined) =>
    ((o === 'a' || o === 'b') ? identityView.personFor('bolanekoll', o)?.display_name : undefined) ?? nameOf(o)
  const chartData = useMemo<EquityPoint[]>(
    () => timeline.map(r => ({
      label: lang === 'sv' ? r.label : monthLabelFor(r.month, lang, t),
      mine: Math.max(0, me === 'a' ? r.a_equity : r.b_equity),
      partner: Math.max(0, me === 'a' ? r.b_equity : r.a_equity),
      bank: Math.max(0, r.bank),
    })),
    [timeline, me, lang, t],
  )

  const lastCost = costRows.length ? costRows[costRows.length - 1] : null
  const partsTotal = balance
  // Share column basis. When a köpeskilling is recorded, each loan part's Share
  // is measured against the purchase price rather than the loan alone, so the
  // parts sum to loan/price and the remainder up to 100% is Insatt kapital
  // (balance + costBasisEq ≡ price, see costBasisEquity in mortgage.ts). Without
  // a purchase price — or if the loan somehow exceeds it — fall back to the
  // loan-only basis so the column still reads 100 %.
  const insattShareActive = price > 0 && costBasisEq > 0
  const shareBasis = insattShareActive ? price : partsTotal
  const shareOf = (amount: number) =>
    valuesUnknown ? '—' : fmtPct(shareBasis > 0 ? amount / shareBasis * 100 : 0)

  const partNameById = (pid: string | null) => parts.find(p => p.id === pid)?.label || '—'

  return {
    today,
    // The active agreement's scope
    activeViewParts, activeViewPayments, activeParts, archivedParts, activeAgreementParts, partNameById,
    // Debt, value and equity
    balance, value, eq, ltv, amortized, interest, deduction, hasValuation, estimatedPartIds, estimatedPaymentIds,
    price, hasPurchase, costBasisEq, ownedPct, cbSplit, marketSplit, deposit, insattShareActive, shareOf,
    downPayments, extraAmortizationPayments, timeline, chartData, reconcile,
    // Rates and cost
    upcoming, loanGroups, nextReprice, lastCost, blended, krav, missingRate, missingCurrentRate,
    // What if
    extra, base, ms, shownScenarioRate, hypRate, whatIf,
    // Coming charges
    prognos, forecast, pendingSeries, pendingCharges, pendingEntries, futureEntries, staleRows,
    // Bank profile and bank change
    bankSuggestion, effectiveProfile, activeBankFit, agreementCount, canRevertBankChange,
    // People
    identityView, me, other, mappedSlot, isSelf, isOther, ownerName,
  }
}

export type MortgageFigures = ReturnType<typeof useMortgageFigures>
