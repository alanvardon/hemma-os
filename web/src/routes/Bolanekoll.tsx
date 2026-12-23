import { Fragment, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { AnimatePresence, motion, useReducedMotion } from 'motion/react'
import { Check, ChevronRight, Copy, EllipsisVertical, Pencil, Percent, Settings2, TriangleAlert, X } from 'lucide-react'
import { DropdownMenu } from 'radix-ui'
import EquityStackChart, { type EquityPoint } from '../components/charts/EquityStackChart'
import RiksbankChart from '../components/charts/RiksbankChart'
import Collapse from '../components/Collapse'
import FileDropzone from '../components/FileDropzone'
import Icon from '../components/Icon'
import PageHeader from '../components/PageHeader'
import ReadFailed from '../components/ReadFailed'
import { useReadFailed } from '../components/useReadFailed'
import ThemeToggle from '../components/ThemeToggle'
import Segmented from '../components/Segmented'
import { usePersonNames } from '../components/usePersonNames'
import { usePersonIdentity } from '../components/usePersonIdentity'
import { PersonLabel } from '../components/PersonBadge'
import { openHouseholdDialog } from '../components/HouseholdMenu'
import { useConfirm } from '../components/useConfirm'
import { useToolPageActive } from '../lib/toolTransition'
import {
  parseCsv, parseAmount, autoMapColumns, classifyKind,
  makePayment, flagDuplicates, assignPaymentsToPart,
  partBalance, totalBalance, totalAmortized, totalInterest, ranteavdrag, resolvePartBalance,
  propertyValue, equity, loanToValue,
  purchasePrice, costBasisEquity, costBasisOwnedPct, costBasisSplit, marketEquitySplit, derivedDeposit,
  effectiveRatePeriod, groupLoanParts, weightedAvgRate, amorteringskravStatus,
  partsForMortgage, paymentsForMortgage, partsMissingRateTerms, partsMissingCurrentRateTerms,
  activeAgreementParts as activeAgreementPartsScope, activeAgreementPayments as activeAgreementPaymentsScope,
  equityTimeline, equityBridge, projectMilestones, monthlyAmortizationRate, monthlyCost, rateWhatIf,
  expectedCharges, forecastInterest, reconcileCharge, matchPredictedRows, hasChargeInMonth, pendingChargeSeries, monthKey, stalePredictedRows,
  paymentsToCsv, headerSignature, mappingToNames, applyPreset, reconcileBalance,
  todayISO,
  bankForPart, suggestBankProfile, effectiveBankProfile, fitBankProfile,
  isExtraAmortering, extraAmorteringAllocation,
  upcomingRatePeriods,
} from '../lib/mortgage'
import { IMPORT_ACCEPT, isImportableFile, readTabular } from '../lib/tabular'
import { importSource } from '../lib/import-source'
import type { LoanPart, LoanPartGroup, Payment, CsvResult, ColMapping, Owner, ExpectedCharge, Mortgage, CatalogBank, EffectiveBankProfile } from '../lib/mortgage'
import {
  fetchPolicyRate, nextDecision, lastDecision, decisionOutcome,
  detectChange, currentPoint, readAcknowledged, acknowledge, readSessionHidden, hideForSession,
  type PolicyRateData, type Acknowledged,
} from '../lib/riksbank'
import { daysUntil } from '../lib/date'
import * as Store from '../lib/mortgage-store'
import { isQueued } from '../lib/persistence-error'
import { loadBudget } from '../lib/hushallsbudget-store'
import { computeBudget } from '../lib/hushallsbudget'
import PartDialog from './bolanekoll/PartDialog'
import PeriodDialog from './bolanekoll/PeriodDialog'
import ValuationDialog from './bolanekoll/ValuationDialog'
import PaymentDialog from './bolanekoll/PaymentDialog'
import CopyToPartsDialog from './bolanekoll/CopyToPartsDialog'
import SettingsDialog from './bolanekoll/SettingsDialog'
import BankProfileDialog from './bolanekoll/BankProfileDialog'
import SurchargeDialog from './bolanekoll/SurchargeDialog'
import AgreementDialog from './bolanekoll/AgreementDialog'
import BankChangeWizard from './bolanekoll/BankChangeWizard'
import AgreementHistoryDialog from './bolanekoll/AgreementHistoryDialog'
import { CellReveal, kindLabel, buildPayBuckets, monthLabelFor, periodFrom, monthsToWhen, fmtMoney, fmtPct, M, P, currencyState, type TriageRow, type ImportCfg } from './bolanekoll/shared'
import { useLang, useMessages } from '../components/LanguageProvider'
import { m as bk, dateLocale, readErrorText, type BolanekollMessages } from './bolanekoll/messages'
import type { Lang } from '../lib/i18n/lang'
import type { TabularResult } from '../lib/tabular'
import { useMortgageWorkspace, type PendingChargeKind } from './bolanekoll/useMortgageWorkspace'

// The hero reprice notice appears only inside the final month before the
// villkorsändring — before that, the date lives in the Lånedelar ledger.
const REPRICE_NOTICE_DAYS = 31

/** "17 jun", or "1 okt 2025" when the date isn't in the current year — a bare
 * day+month for a past year reads as upcoming. Strips the trailing period
 * sv-SE puts on most abbreviated months ("1 okt.") so callers can add their
 * own sentence-final punctuation without doubling it. */
function fmtRateDate(iso: string, lang: Lang): string {
  const d = new Date(iso + 'T00:00:00')
  const opts: Intl.DateTimeFormatOptions = { day: 'numeric', month: 'short' }
  if (d.getFullYear() !== new Date().getFullYear()) opts.year = 'numeric'
  return d.toLocaleDateString(dateLocale(lang), opts).replace(/\.( \d{4})?$/, '$1')
}

/** Month-and-year label for a not-yet-logged expected charge — the bank sets
 * the exact billing date, so a specific day would be false precision, but the
 * month alone is ambiguous across years. "sep 2026". Once the row is logged,
 * the ledger shows it with a concrete date. */
function fmtChargeMonth(iso: string, lang: Lang): string {
  const d = new Date(iso + 'T00:00:00')
  return d
    .toLocaleDateString(dateLocale(lang), { month: 'short', year: 'numeric' })
    .replace(/\./g, '')
}

/** Enumeration for a short list of names: "A", "A och B", "A, B och C"
 * (English: "and"). Display formatting only — the list itself is decided in
 * lib/mortgage. */
function listJoin(names: string[], and: string): string {
  if (names.length <= 1) return names[0] ?? ''
  return names.slice(0, -1).join(', ') + and + names[names.length - 1]
}

/** The import file pill's source suffix (plan 129's sourceLabel, in the
 * current language): the CSV delimiter, or the xlsx sheet plus the detected
 * header row when it isn't row 1. */
function sourceText(p: Pick<TabularResult, 'format' | 'delimiter' | 'sheet' | 'headerRow'>, t: BolanekollMessages): string {
  if (p.format === 'csv') return t.imp.delimited(p.delimiter === '\t' ? t.imp.tab : p.delimiter)
  return (p.sheet ?? '') + (p.headerRow > 0 ? t.imp.headerRow(p.headerRow + 1) : '')
}

/** The rate input is deliberately stricter than parseAmount(): a trailing
 * decimal separator is normal while typing, but must not become 0 % (or a
 * silently truncated saved value) when the field loses focus. */
function parseScenarioRate(raw: string): number | null {
  const normalized = raw.trim().replace(',', '.')
  if (!/^\d+(?:\.\d+)?$/.test(normalized)) return null
  const value = Number(normalized)
  return Number.isFinite(value) && value >= 0 ? value : null
}

// The change banner is a nudge about NEWS — after this many days the new rate
// is just "the rate" and the banner stays quiet even if never dismissed
// (a first visit shouldn't announce a nine-month-old cut).
const RATE_CHANGE_NEWS_DAYS = 60

// ── Main component ─────────────────────────────────────────────────────────

// How well a candidate row reads as a statement header (plan 129): the number of
// columns autoMapColumns recognises. Only the xlsx branch uses it; CSV's header
// stays row 0.
//
// Known limitation: a loan number typed into Excel as a NUMBER (12345) has lost
// any leading zeros the part is stored with (0012345), so loanPartByNumber will
// not match it. This degrades safely: assignPaymentsToPart falls back to the
// selected loan part and marks the row partMatched:false, which the triage
// table already surfaces. Matching is deliberately NOT loosened here — doing so
// would change financial routing.
function scoreHeaderRow(headers: string[]): number {
  const m = autoMapColumns(headers)
  return [m.date, m.specification, m.amount, m.balance, m.loan_number].filter(v => v != null).length
}

export default function Bolanekoll() {
  const active = useToolPageActive('/bolanekoll')
  const t = useMessages(bk)
  const { lang } = useLang()
  const c = t.common
  useLayoutEffect(() => { document.documentElement.classList.remove('calc-layout') }, [])

  const {
    state: { banks, catalogBanks, mortgages, parts, payments, valuations, periods, contributions, settings, loaded },
    selection: { activeMortgage, activeBank },
    feedback: { toast, saved, showToast, flashSaved, showError: saveErr },
    actions: workspaceActions,
  } = useMortgageWorkspace()
  const { refresh, settings: settingsActions } = workspaceActions
  // After a failed read these are the copies saved here, and an empty one says
  // nothing. The loan lists fail together, but older versions of the app saved
  // them one by one; without its payments or rates a loan would look unpaid or free.
  const loansUnknown = useReadFailed('mortgage_loan_parts') && !(parts.length && payments.length && periods.length)
  const valuesUnknown = useReadFailed('mortgage_valuations') && !valuations.length
  const confirm = useConfirm()
  const [bridgePeriod, setBridgePeriod] = useState<'ytd' | '12m' | 'all'>('ytd')
  const [extraAmort, setExtraAmort] = useState('')
  // Rate what-if: null means no local draft. The display then follows the saved
  // household assumption, or the live blended prefill when that is also null.
  const [whatIfRate, setWhatIfRate] = useState<string | null>(null)
  const [scenarioRateError, setScenarioRateError] = useState('')
  // Whole-household shared costs (joint costs only) pulled from Hushållsbudget,
  // for the rate what-if's "total per month" chips. null until loaded / no budget.
  const [householdCosts, setHouseholdCosts] = useState<number | null>(null)
  const [paymentFilter, setPaymentFilter] = useState('all')
  // Betalningar discloses one calendar month at a time (plan 115): 1 = only
  // the newest populated month, 'all' = every bucket, N = the N newest buckets.
  const [payMonthsShown, setPayMonthsShown] = useState<number | 'all'>(1)
  const [isDragging, setIsDragging] = useState(false)
  const [importCfg, setImportCfg] = useState<ImportCfg | null>(null)
  // Bumped per read so a slow earlier read can never overwrite a later one.
  const readSeq = useRef(0)
  const fileInputRef = useRef<HTMLInputElement>(null)
  const whatIfRateRef = useRef<HTMLInputElement>(null)
  const savedScenarioRateRef = useRef<number | null>(settings.what_if_rate_pct)
  const scenarioRateSavingRef = useRef<number | null>(null)

  const [partDlg, setPartDlg] = useState<{ open: boolean; id: string | null }>({ open: false, id: null })
  // Plan 127 §2 — the ONE standalone PeriodDialog instance for the whole page:
  // a row's percent action and PartDialog's rate-history editor both target
  // this same state, so a correction never stacks on top of another dialog.
  const [periodDlg, setPeriodDlg] = useState<{ open: boolean; partId: string | null; id: string | null }>({ open: false, partId: null, id: null })
  const [valDlg, setValDlg] = useState<{ open: boolean; id: string | null }>({ open: false, id: null })
  const [payDlg, setPayDlg] = useState<{ open: boolean; id: string | null }>({ open: false, id: null })
  const [copyDlg, setCopyDlg] = useState<{ open: boolean; source: Payment | null }>({ open: false, source: null })
  const [expandedPays, setExpandedPays] = useState<Set<string>>(new Set())
  const [expandedGroups, setExpandedGroups] = useState<Set<string>>(new Set())
  const groupsSeeded = useRef(false)
  const [avslutadeOpen, setAvslutadeOpen] = useState(false)
  // Plan 127 §4 — the Kommande band starts collapsed, same as Avslutade.
  const [kommandeOpen, setKommandeOpen] = useState(false)
  const reduceMotion = useReducedMotion()
  const [settingsDlg, setSettingsDlg] = useState(false)
  const [profileDlg, setProfileDlg] = useState(false)
  // Plan 202 — the agreement the surcharge dialog was opened for, as it was then.
  const [surchargeFor, setSurchargeFor] = useState<Mortgage | null>(null)
  const [createDlg, setCreateDlg] = useState(false)
  const [changeDlg, setChangeDlg] = useState(false)
  const [historyDlg, setHistoryDlg] = useState(false)

  // ── Riksbank policy-rate watcher (plan 70) ──────────────────────────────
  // Best-effort only: the fetch never blocks the calculator, and a failure
  // just quietly drops the strip/banner/chart rather than surfacing an error.
  const [policyRate, setPolicyRate] = useState<PolicyRateData | null>(null)
  const [rateFailed, setRateFailed] = useState(false)
  const [rateAck, setRateAck] = useState<Acknowledged | null>(() => readAcknowledged())
  const [rateHidden, setRateHidden] = useState<Acknowledged | null>(() => readSessionHidden())
  const [rateRange, setRateRange] = useState<'5y' | 'all'>('5y')
  useEffect(() => {
    let cancelled = false
    fetchPolicyRate().then((d) => { if (!cancelled) setPolicyRate(d) }).catch(() => { if (!cancelled) setRateFailed(true) })
    return () => { cancelled = true }
  }, [])
  const rateNow = useMemo(() => policyRate ? currentPoint(policyRate) : null, [policyRate])
  // Two dismissal depths (deliberately asymmetric): the easy-to-fat-finger ×
  // only hides for this session; the read-and-aim "visa inte igen" link is the
  // permanent ack. An accidental × costs one visit, never the news window.
  const hideRateChangeForNow = useCallback(() => {
    if (!rateNow) return
    hideForSession(rateNow)
    setRateHidden({ date: rateNow.date, value: rateNow.value })
  }, [rateNow])
  const dismissRateChange = useCallback(() => {
    if (!rateNow) return
    acknowledge(rateNow)
    setRateAck({ date: rateNow.date, value: rateNow.value })
  }, [rateNow])

  currencyState.current = settings.currency || 'SEK'

  useEffect(() => { document.title = (settings.property_name || t.toolName) + ' · Hemma·OS' }, [settings.property_name, t])
  useEffect(() => { savedScenarioRateRef.current = settings.what_if_rate_pct }, [settings.what_if_rate_pct])
  // Pull the household's shared-cost total from Hushållsbudget once, for the
  // rate what-if's "total per month" chips. Read-only: never writes the budget.
  useEffect(() => { let live = true; loadBudget().then(b => { if (live && b) setHouseholdCosts(computeBudget(b).costsJoint) }); return () => { live = false } }, [])
  // Collapse the ledger back to just the newest month whenever the part filter changes.
  useEffect(() => { setPayMonthsShown(1) }, [paymentFilter])

  const { nameOf } = usePersonNames(settings.owner_a_name, settings.owner_b_name)

  // ── Derived data ───────────────────────────────────────────────────────────
  const today = todayISO()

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

  const nextBesked = useMemo(() => nextDecision(today), [today])
  const nextBeskedDays = useMemo(() => nextBesked ? daysUntil(nextBesked, today) : null, [nextBesked, today])
  const rateChangeAge = rateNow ? daysUntil(today, rateNow.date) : null
  const showRateChangeBanner =
    detectChange(rateNow, rateAck) && detectChange(rateNow, rateHidden) &&
    rateChangeAge != null && rateChangeAge <= RATE_CHANGE_NEWS_DAYS

  // Senaste besked — the most recent announcement and what it did. Most
  // beskeds are holds, so this is the cell that says "they met in June and
  // did nothing", which the change-based "sedan {date}" can't express.
  const lastBesked = useMemo(() => lastDecision(today), [today])
  const lastBeskedOutcome = useMemo(() => {
    if (!lastBesked || !policyRate) return null
    const point = decisionOutcome(lastBesked, policyRate.changes)
    if (!point) return t.rate.unchanged
    const idx = policyRate.changes.findIndex((ch) => ch.date === point.date)
    const prev = policyRate.changes[idx - 1]
    const verb = !prev ? t.rate.changedTo : point.value < prev.value ? t.rate.cutTo : t.rate.raisedTo
    return verb(fmtPct(point.value))
  }, [lastBesked, policyRate, t])

  useEffect(() => {
    if (groupsSeeded.current || !loanGroups.length) return
    groupsSeeded.current = true
    setExpandedGroups(new Set(loanGroups.filter(g => g.is_catchall || g.expired).map(g => g.key)))
  }, [loanGroups])

  function toggleGroup(key: string) {
    setExpandedGroups(prev => { const s = new Set(prev); s.has(key) ? s.delete(key) : s.add(key); return s })
  }
  function repriceLabel(days: number | null, expired: boolean): string {
    if (days == null) return ''
    if (expired) return t.page.reprice.overdue(Math.abs(days))
    if (days <= 60) return t.page.reprice.inDays(days)
    return t.page.reprice.inMonths(Math.round(days / 30.44))
  }
  const repriceMeta = (g: LoanPartGroup) => (
    <span className="ld-meta">
      <span className="ld-date">{g.end_date}</span>
      {g.days_left != null && <span className={'ld-countdown' + (g.expired ? ' is-expired' : '')}>{repriceLabel(g.days_left, g.expired)}</span>}
    </span>
  )
  // Rate pill.
  const rateBadge = (rate: number | null, type: 'rörlig' | 'bunden' | null) =>
    rate == null ? null : (
      <span className={'ld-rate' + (type === 'bunden' ? ' is-bunden' : '')}>
        {fmtPct(rate)}{type ? ' · ' + (type === 'bunden' ? t.rateType.bunden : t.rateType.rörlig) : ''}
      </span>
    )
  // `active` adds the one-click "Ny räntesats" action (plan 127 §2) — only for
  // the live Lånedelar rows, never the Avslutade (archived) list, which reuses
  // this same function for its Edit/Ta bort pair.
  const partActs = (p: LoanPart, active?: boolean) => (
    <>
      {active && (
        <button type="button" className="icon-btn" title={t.page.newRate} aria-label={t.page.newRate}
          onClick={() => setPeriodDlg({ open: true, partId: p.id, id: null })}>
          <Icon icon={Percent} />
        </button>
      )}
      <button type="button" className="icon-btn" title={c.rowEdit} aria-label={c.rowEdit} onClick={() => setPartDlg({ open: true, id: p.id })}><Icon icon={Pencil} /></button>
      <button type="button" className="icon-btn" data-del-part title={c.delete} aria-label={c.delete} onClick={async () => { if (await confirm({ title: c.deletePartTitle, message: c.deletePartMessage })) handleDeletePart(p.id) }}><Icon icon={X} /></button>
    </>
  )

  const bridgeFrom = useMemo(() => {
    const from = periodFrom(bridgePeriod)
    if (from != null) return from
    const dates: string[] = []
    valuations.forEach(v => { if (v.date) dates.push(String(v.date)) })
    payments.forEach(p => { if (p.date) dates.push(String(p.date)) })
    dates.sort()
    return dates.length ? dates[0] : today
  }, [bridgePeriod, valuations, payments, today])
  const bridge = useMemo(() => equityBridge(parts, payments, valuations, bridgeFrom, today), [parts, payments, valuations, bridgeFrom, today])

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

  async function commitScenarioRate(draft: string): Promise<void> {
    const rate = parseScenarioRate(draft)
    if (rate == null) {
      setScenarioRateError(t.page.scenarioRateInvalid)
      whatIfRateRef.current?.focus()
      return
    }
    // Enter may be followed by blur. Once this exact value is persisted (or is
    // already being written), that second browser event must not create a
    // second cloud mutation or a misleading second success flash.
    if (rate === savedScenarioRateRef.current || rate === scenarioRateSavingRef.current) {
      setWhatIfRate(rate.toFixed(2))
      setScenarioRateError('')
      return
    }
    setScenarioRateError('')
    scenarioRateSavingRef.current = rate
    try {
      const saved = await settingsActions.save({ what_if_rate_pct: rate })
      if (saved) {
        savedScenarioRateRef.current = rate
        setWhatIfRate(rate.toFixed(2))
        return
      }
      // The workspace action surfaces the persistence category in its existing
      // toast. Keep this targeted message beside the draft as a retry cue.
      setScenarioRateError(t.page.scenarioRateFailed)
      whatIfRateRef.current?.focus()
    } finally {
      scenarioRateSavingRef.current = null
    }
  }

  function adjustScenarioRate(delta: number): void {
    const draft = Math.max(0, hypRate + delta).toFixed(2)
    setWhatIfRate(draft)
    setScenarioRateError('')
    void commitScenarioRate(draft)
  }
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
  const [showFuture, setShowFuture] = useState(false)
  // Loan-part filter for the expected-charge block — only the parts that
  // actually have an upcoming charge appear as options (a part with nothing
  // pending would filter to an empty list).
  const [prognosFilter, setPrognosFilter] = useState<string>('all')
  const prognosParts = useMemo(() => {
    const ids = new Set(pendingSeries.map(s => s[0].loan_part_id))
    return activeParts.filter(p => ids.has(p.id))
  }, [pendingSeries, activeParts])
  // A part can drop out once its charge is logged — fall back to All so the
  // toggle never points at a part that has vanished from the options.
  const effPrognosFilter = prognosParts.some(p => p.id === prognosFilter) ? prognosFilter : 'all'
  const shownPending = useMemo(
    () => effPrognosFilter === 'all' ? pendingEntries : pendingEntries.filter(e => e.charge.loan_part_id === effPrognosFilter),
    [pendingEntries, effPrognosFilter])
  const shownFuture = useMemo(
    () => effPrognosFilter === 'all' ? futureEntries : futureEntries.filter(e => e.charge.loan_part_id === effPrognosFilter),
    [futureEntries, effPrognosFilter])
  // The headline figure comes from the underlying charges, not the loggable
  // entries — betalning already CONTAINS the ränta, so summing the visible
  // rows would double-count it (and partial logging would wobble the total).
  const shownCharges = useMemo(
    () => effPrognosFilter === 'all' ? pendingCharges : pendingCharges.filter(r => r.loan_part_id === effPrognosFilter),
    [pendingCharges, effPrognosFilter])

  // Förväntade rows logged with an OLDER model keep their logged amounts —
  // nothing rewrites ledger rows on visit. Surface the drift with an explicit
  // one-click refresh instead (each entry carries the corrected values).
  const staleRows = useMemo(() => stalePredictedRows(activeViewParts, periods, activeViewPayments), [activeViewParts, periods, activeViewPayments])

  const reconcile = useMemo(() => reconcileBalance(activeViewParts, activeViewPayments).filter(r => {
    if (r.drift == null || r.start_balance == null) return false
    return Math.abs(r.drift) >= Math.max(r.start_balance * 0.01, 5000)
  }), [activeViewParts, activeViewPayments])

  const insightsReady = parts.length > 0 && valuations.length > 0 && payments.length > 0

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
  const ownerSplitName = (o: Owner, pct: number) => (
    <PersonLabel
      className="split-name"
      name={ownerName(o)}
      self={isSelf(o)}
      other={isOther(o)}
      suffix={<span className="split-pct"> · {fmtPct(pct)}</span>}
    />
  )
  const chartData = useMemo<EquityPoint[]>(
    () => timeline.map(r => ({
      label: lang === 'sv' ? r.label : monthLabelFor(r.month, lang, t),
      mine: Math.max(0, me === 'a' ? r.a_equity : r.b_equity),
      partner: Math.max(0, me === 'a' ? r.b_equity : r.a_equity),
      bank: Math.max(0, r.bank),
    })),
    [timeline, me, lang, t],
  )

  // ── Import ───────────────────────────────────────────────────────────────
  function buildTriage(parsed: CsvResult, mapping: ColMapping, importPart: string): TriageRow[] {
    const auto = importPart === '__auto__' && mapping.loan_number != null
    const fallback = auto ? (activeParts[0]?.id || null) : (importPart || null)
    const loanNumbers = parsed.rows.map(r => mapping.loan_number == null ? null : (r[mapping.loan_number] ?? ''))
    // Imports land on the ACTIVE agreement's parts only — a bank statement is for
    // a current loan account, never an archived old-agreement part.
    const assigns = assignPaymentsToPart(loanNumbers, activeParts, { selectedPartId: fallback, auto })
    const candidates = parsed.rows.map((row, i) => {
      const specText = (mapping.specification != null ? row[mapping.specification] : '')?.trim() || ''
      const date = (mapping.date != null ? row[mapping.date] : '')?.trim() || ''
      const amt = mapping.amount == null ? NaN : parseAmount(row[mapping.amount])
      const bal = mapping.balance == null ? NaN : parseAmount(row[mapping.balance])
      const amount = isFinite(amt) ? Math.abs(amt) : 0
      const balance_after = isFinite(bal) ? Math.abs(bal) : null
      const hasAmount = amount > 0 || balance_after != null
      const a = assigns[i]
      return { specText, date, kind: classifyKind(specText), amount, balance_after, hasAmount, loan_part_id: a?.loan_part_id ?? null, partMatched: a?.matched ?? false }
    })
    // Also the rows on this device: `payments` is from before the save when the
    // next file of a queue is read. A forecast is replaced by the real row, so it
    // doesn't make that row a duplicate.
    const known = new Map([...Store.cachedSnapshot().payments, ...payments].map(p => [p.id, p]))
    const dups = flagDuplicates([...known.values()].filter(p => p.source !== 'predicted'), candidates.map(c => c.hasAmount ? c : null))
    // Reconcile incoming interest rows against the forecast (plan 23): a row
    // that pairs with a logged predicted row gets the supersede badge; without
    // one, an interest row landing in the expected month still gets a
    // read-only ✓ matched / ⚠ drift check against expectedCharge.
    const predMatches = new Map(matchPredictedRows(payments,
      candidates.map(c => ({ loan_part_id: c.loan_part_id, date: c.date, kind: c.kind, amount: c.amount })),
    ).map(m => [m.draftIndex, m]))
    const expByPart = new Map(prognos.rows.map(r => [r.loan_part_id, r]))
    return candidates.map((c, i) => {
      let recon: TriageRow['recon'] = null
      const pm = predMatches.get(i)
      const exp = c.loan_part_id ? expByPart.get(c.loan_part_id) : undefined
      if (pm) recon = { drift: pm.recon.drift, ok: pm.recon.ok, predicted: true }
      else if (c.kind === 'interest' && c.amount > 0 && exp && exp.interest > 0 && monthKey(c.date) === monthKey(exp.next_date)) {
        const r = reconcileCharge(exp, c.amount)
        recon = { drift: r.drift, ok: r.ok, predicted: false }
      } else if (c.kind === 'payment' && c.amount > 0 && exp?.betalning != null && exp.betalning > 0 && monthKey(c.date) === monthKey(exp.next_date)) {
        // The bank's betalning row (total debit) checks against the predicted
        // betalning the same way the ränta row checks against the interest.
        const r = reconcileCharge(exp.betalning, c.amount)
        recon = { drift: r.drift, ok: r.ok, predicted: false }
      }
      return { ...c, recon, duplicate: !!dups[i], classification: (dups[i] || !c.hasAmount ? 'skip' : 'include') as 'include' | 'skip' }
    })
  }
  async function loadFile(file: File, sheet?: string): Promise<ImportCfg> {
    const parsed = await readTabular(file, { parseCsvText: text => parseCsv(text), scoreHeaderRow, sheet })
    let mapping = autoMapColumns(parsed.headers)
    const sig = headerSignature(parsed.headers)
    if (settings.import_presets[sig]) mapping = applyPreset(parsed.headers, settings.import_presets[sig])
    const importPart = mapping.loan_number != null ? '__auto__' : (activeParts[0]?.id || '')
    return { file, parsed, mapping, importPart, triage: buildTriage(parsed, mapping, importPart), queue: [], qIdx: 0 }
  }
  // A failed read closes any import in progress (no half-open config) and
  // clears the picker so the same file can be chosen again.
  function failRead(err: unknown) {
    readSeq.current++
    setImportCfg(null)
    if (fileInputRef.current) fileInputRef.current.value = ''
    showToast(readErrorText(err, lang, t))
  }
  async function handleFiles(files: FileList | File[]) {
    const dropped = Array.from(files)
    let arr = dropped.filter(isImportableFile)
    if (!arr.length) {
      // A lone legacy .xls gets readTabular's specific "save it as .xlsx" toast
      // rather than the generic one; anything else is simply not importable.
      const xls = dropped.find(f => f.name.toLowerCase().endsWith('.xls'))
      if (!xls) { showToast(t.page.onlyCsvXlsx); return }
      arr = [xls]
    }
    if (!activeParts.length) { showToast(t.page.addPartFirstToast); return }
    const seq = ++readSeq.current
    try {
      const cfg = await loadFile(arr[0])
      if (seq !== readSeq.current) return
      setImportCfg({ ...cfg, queue: arr.slice(1), qIdx: 0 })
    } catch (err) {
      if (seq === readSeq.current) failRead(err)
    }
  }
  // Re-read a multi-sheet workbook on another sheet; the queue is untouched.
  async function switchSheet(sheet: string) {
    if (!importCfg) return
    const { file, queue, qIdx } = importCfg
    const seq = ++readSeq.current
    try {
      const cfg = await loadFile(file, sheet)
      if (seq !== readSeq.current) return
      setImportCfg({ ...cfg, queue, qIdx })
    } catch (err) {
      if (seq === readSeq.current) failRead(err)
    }
  }
  function reTriage(patch: Partial<Pick<ImportCfg, 'mapping' | 'importPart'>>) {
    setImportCfg(p => {
      if (!p) return p
      const mapping = patch.mapping ?? p.mapping
      const importPart = patch.importPart ?? p.importPart
      return { ...p, mapping, importPart, triage: buildTriage(p.parsed, mapping, importPart) }
    })
  }
  async function confirmImport() {
    if (!importCfg) return
    const drafts = importCfg.triage
      .filter(t => t.hasAmount && t.classification === 'include')
      .map((t, i) => {
        const row = importCfg.parsed.rows[importCfg.triage.indexOf(t)] || importCfg.parsed.rows[i]
        return makePayment({ loan_part_id: t.loan_part_id, date: (importCfg.mapping.date != null ? row[importCfg.mapping.date] : '')?.trim() || '', kind: t.kind, description: t.specText, amount: t.amount, balance_after: t.balance_after, source: importSource(importCfg.file.name, importCfg.parsed) })
      })
    if (!drafts.length) { showToast(t.page.nothingSelected); return }
    // Supersede (plan 23): actuals always win. A predicted row matched within
    // tolerance is replaced silently; drift outside it requires an explicit
    // go-ahead — the drift itself is the alarm (rate reset, fee, extra
    // amortering) — and on confirm the actual still replaces the prediction.
    const matches = matchPredictedRows(payments, drafts)
    const drifted = matches.filter(m => !m.recon.ok)
    if (drifted.length) {
      const lines = drifted.map(m =>
        t.page.driftLine(partNameById(m.predicted.loan_part_id), fmtMoney(m.recon.expected), fmtMoney(m.recon.actual), fmtMoney(Math.abs(m.recon.drift))))
      if (!(await confirm({
        title: t.page.driftTitle,
        message: t.page.driftMessage,
        lines,
        confirmLabel: t.page.driftConfirm, cancelLabel: t.page.driftCancel, danger: false,
      }))) return
    }
    const predictedIds = [...new Set(matches.map(m => m.predicted.id))]
    let adding = false
    try {
      const sig = headerSignature(importCfg.parsed.headers)
      await Store.saveSettings({ import_presets: { ...settings.import_presets, [sig]: mappingToNames(importCfg.parsed.headers, importCfg.mapping) } })
      if (predictedIds.length) await Store.removePayments(predictedIds)
      adding = true
      const savedRows = await Store.addPayments(drafts)
      await refresh(); flashSaved()
      showToast(t.page.imported(savedRows.length, predictedIds.length, importCfg.file.name))
    } catch (err) {
      saveErr(err)
      void refresh()
      // Payments that are queued on this device are shown, and the import goes on
      // to the next file: adding them once more would save them twice.
      if (!adding || !isQueued(err)) return
    }
    // The payments are kept; a queued file that cannot be read must not be
    // reported as a save error.
    if (importCfg.queue.length) {
      const seq = ++readSeq.current
      try {
        const cfg = await loadFile(importCfg.queue[0])
        if (seq === readSeq.current) setImportCfg({ ...cfg, queue: importCfg.queue.slice(1), qIdx: importCfg.qIdx + 1 })
      } catch (err) { if (seq === readSeq.current) failRead(err) }
    } else setImportCfg(null)
  }
  const triageSummary = useMemo(() => {
    if (!importCfg) return ''
    let add = 0, skip = 0, invalid = 0, dup = 0, ints = 0, matched = 0, drifted = 0
    importCfg.triage.forEach(t => {
      if (!t.hasAmount) { invalid++; return }
      if (t.duplicate) dup++
      if (t.classification === 'skip') { skip++; return }
      add++; if (t.kind === 'interest') ints++
      if (t.recon) { if (t.recon.ok) matched++; else drifted++ }
    })
    const tr = t.page.triage
    const out = [tr.toAdd(add)]
    if (ints) out.push(tr.interest(ints))
    if (matched) out.push(tr.matched(matched))
    if (drifted) out.push(tr.drifted(drifted))
    if (dup) out.push(tr.duplicates(dup))
    if (skip) out.push(tr.skipped(skip))
    if (invalid) out.push(tr.invalid(invalid))
    return out.join(' · ')
  }, [importCfg, t])
  const addCount = importCfg ? importCfg.triage.filter(t => t.hasAmount && t.classification === 'include').length : 0

  // ── Handlers ─────────────────────────────────────────────────────────────
  async function handleSavePart(data: Omit<LoanPart, 'id' | 'created_at'>) {
    if (await workspaceActions.parts.save(data, partDlg.id)) {
      setPartDlg({ open: false, id: null })
    }
  }

  async function handleDeletePart(id: string) {
    if (await workspaceActions.parts.remove(id)) {
      setPartDlg({ open: false, id: null })
    }
  }
  const handleSaveBankProfile = workspaceActions.agreements.saveBankProfile
  const handleCreateAgreement = workspaceActions.agreements.create
  const handleChangeBank = workspaceActions.agreements.changeBank
  const handleRevertBankChange = workspaceActions.agreements.revertBankChange
  const handleSavePeriod = workspaceActions.parts.savePeriod
  const handleDeletePeriod = workspaceActions.parts.removePeriod
  const handleEnableTracking = workspaceActions.settings.enableContributionTracking
  const closePeriodDlg = () => setPeriodDlg({ open: false, partId: null, id: null })
  // Plan 127 §2 — "Ny räntesats" (a Lånedelar row action) and PartDialog's
  // rate-history editor both funnel through this: null periodId is a create,
  // a real one is a correction, and both open the SAME standalone dialog.
  function handleEditPeriod(partId: string, periodId: string | null) {
    setPartDlg({ open: false, id: null })
    setPeriodDlg({ open: true, partId, id: periodId })
  }
  function handleDeletePeriodFromDialog(id: string) {
    handleDeletePeriod(id)
    closePeriodDlg()
  }

  async function handleSaveVal(data: Parameters<typeof workspaceActions.valuations.save>[0]) {
    if (await workspaceActions.valuations.save(data, valDlg.id)) {
      setValDlg({ open: false, id: null })
    }
  }

  function toggleExpandPay(id: string) {
    setExpandedPays(prev => { const s = new Set(prev); s.has(id) ? s.delete(id) : s.add(id); return s })
  }

  const openPayments = useCallback(() => {
    const target = document.getElementById('betalningar')
    if (!target) return
    target.scrollIntoView({ behavior: reduceMotion ? 'auto' : 'smooth', block: 'start' })
    target.focus({ preventScroll: true })
  }, [reduceMotion])

  async function handleDeleteVal(id: string) {
    if (await workspaceActions.valuations.remove(id)) {
      setValDlg({ open: false, id: null })
    }
  }

  async function handleSavePay(data: Parameters<typeof workspaceActions.payments.save>[0]) {
    if (await workspaceActions.payments.save(data, payDlg.id)) {
      setPayDlg({ open: false, id: null })
    }
  }

  async function handleDeletePay(id: string) {
    if (await workspaceActions.payments.remove(id)) {
      setPayDlg({ open: false, id: null })
    }
  }

  async function handleCopyToParts(source: Payment, targetIds: string[]) {
    if (await workspaceActions.payments.copy(source, targetIds)) {
      setCopyDlg({ open: false, source: null })
    }
  }

  async function handleSaveSettings(patch: Parameters<typeof workspaceActions.settings.save>[0]) {
    if (await workspaceActions.settings.save(patch)) {
      setSettingsDlg(false)
    }
  }

  const handleLogPredicted = workspaceActions.payments.logPredicted

  async function clearPayments() {
    const scoped = paymentFilter === 'all' ? activeViewPayments : activeViewPayments.filter(p => p.loan_part_id === paymentFilter)
    if (!scoped.length) return
    if (!(await confirm({ title: t.page.clearTitle(scoped.length), message: t.page.cannotUndo }))) return
    await workspaceActions.payments.clear(scoped)
  }

  function handleExportCSV() {
    // The CSV mirrors the visible Betalningar ledger (the active agreement's
    // rows). The full backup — every agreement's history — is the JSON export.
    const csv = paymentsToCsv(activeViewPayments, activeViewParts)
    const blob = new Blob(['﻿' + csv], { type: 'text/csv;charset=utf-8;' })
    const url = URL.createObjectURL(blob); const a = document.createElement('a'); a.href = url; a.download = 'bolanekoll-betalningar.csv'; a.click(); URL.revokeObjectURL(url)
  }
  async function handleExportJSON() {
    const json = await Store.exportJSON()
    const blob = new Blob([json], { type: 'application/json' })
    const url = URL.createObjectURL(blob); const a = document.createElement('a'); a.href = url; a.download = 'bolanekoll-backup.json'; a.click(); URL.revokeObjectURL(url)
  }
  async function handleImportJSON(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0]; if (!file) return
    try { const added = await Store.importJSON(await file.text()); await refresh(); flashSaved(); showToast(t.page.restored(Object.values(added).reduce((a, b) => a + b, 0))) }
    catch (err) { saveErr(err); await refresh() }
    e.target.value = ''
  }

  // ── Derived display values ───────────────────────────────────────────────
  const dashSub = !parts.length
    ? t.page.dashSubEmpty
    : !hasValuation
      ? t.page.dashSubNoValue(fmtMoney(balance), parts.length)
      : t.page.dashSub(fmtPct(ltv), fmtMoney(balance))

  const bridgeLabel = t.page.bridge[bridgePeriod]
  const wsum = Math.abs(bridge.amortization_gain) + Math.abs(bridge.appreciation_gain)
  const pa = wsum > 0 ? Math.round(Math.abs(bridge.amortization_gain) / wsum * 100) : 0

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

  const chronVals = useMemo(() => valuations.slice().sort((a, b) => String(a.date).localeCompare(String(b.date))), [valuations])
  const maxVal = chronVals.reduce((mx, v) => Math.max(mx, Number(v.value) || 0), 0)

  const filteredPayments = paymentFilter === 'all' ? activeViewPayments : activeViewPayments.filter(p => p.loan_part_id === paymentFilter)
  // Month buckets over the already-ordered (newest-first) filtered ledger —
  // see buildPayBuckets in shared.tsx for the grouping contract.
  const payBuckets = useMemo(() => buildPayBuckets(filteredPayments, mk => monthLabelFor(mk, lang, t)), [filteredPayments, lang, t])
  const visiblePayBucketCount = payMonthsShown === 'all' ? payBuckets.length : Math.min(payMonthsShown, payBuckets.length)
  const shownPayments = useMemo(
    () => payBuckets.slice(0, visiblePayBucketCount).flatMap(b => b.rows),
    [payBuckets, visiblePayBucketCount])
  const hiddenPayBucketCount = payBuckets.length - visiblePayBucketCount
  const nextPayBucket = payBuckets[visiblePayBucketCount] ?? null
  const partNameById = (pid: string | null) => parts.find(p => p.id === pid)?.label || '—'

  // ── Render ────────────────────────────────────────────────────────────────
  return (
    <div className={'bk-root' + (active ? ' vt-page' : '')}>
      <PageHeader
        backTo="/bolanekoll"
        title={settings.property_name || t.toolName}
        tagline={t.tagline}
        saveVisible={saved}
        actions={<>
          <button className="btn btn-ghost theme-toggle-btn" onClick={() => setSettingsDlg(true)} title={t.settings} aria-label={t.settings}><Icon icon={Settings2} size={18} /></button>
          <ThemeToggle />
        </>}
      />

      <main className="wrap">

        {loansUnknown ? (
        // Nothing until this page's own read is in: saved rows may still come.
        loaded && <ReadFailed className="card" text={t.cloud.loansFailed} />
        ) : !parts.length ? (
        // Hold the empty-hero back until the cloud read has resolved: on a cold
        // cache with cloud data, showing it before `loaded` would flash the
        // first-run screen for a frame before the dashboard appears.
        !loaded ? null : (
        <section className="card">
          <div className="empty-hero">
            <p className="empty-hero-eyebrow">{t.toolName}</p>
            <h2 className="empty-hero-title">{t.empty.title}</h2>
            {/* Plan 109c — a mortgage agreement is the parent of the loan parts,
                so the first action creates the agreement (with its bank); loan
                parts can only be added once it exists. An agreement that exists
                but has no parts yet prompts for the first lånedel instead. */}
            {activeMortgage ? (
              <>
                <p className="empty-hero-text">{t.empty.agreementCreated}</p>
                <div className="empty-hero-actions">
                  <button type="button" className="btn btn-primary" onClick={() => setPartDlg({ open: true, id: null })}>{t.empty.addPart}</button>
                </div>
              </>
            ) : (
              <>
                <p className="empty-hero-text">{t.empty.createText}</p>
                <div className="empty-hero-actions">
                  <button type="button" className="btn btn-primary" onClick={() => setCreateDlg(true)}>{t.empty.createAgreement}</button>
                </div>
              </>
            )}
          </div>
        </section>
        )
        ) : (<>

        {/* ── Dashboard: one hero (market equity), cost-basis as a secondary row ── */}
        <section className="card dashboard-card">
          <div className="dash-main">
            <p className="dash-label">{t.dash.label}</p>
            {hasValuation ? (
              <>
                <p className="dash-headline" data-market-equity={String(Math.round(eq))}>{M(eq, false, true)}</p>
                <p className="dash-sub">{dashSub}</p>
              </>
            ) : valuesUnknown ? (
              loaded && <p className="dash-sub">{t.cloud.valuesFailed}</p>
            ) : (
              <div className="market-empty">
                <p className="dash-sub">{t.dash.addValueLead}</p>
                <button type="button" className="btn btn-primary" onClick={() => setValDlg({ open: true, id: null })}>{t.dash.addValue}</button>
              </div>
            )}
          </div>
          {estimatedPartIds.size > 0 && (
            <div className="payment-estimate-warning dashboard-estimate-warning" role="alert">
              <b>{t.dash.estimatedLead}</b>{t.dash.estimatedBody}
              {' '}<a href="#betalningar">{t.dash.showAffected}</a>
              <span className="dashboard-estimate-parts"> · {parts.filter(p => estimatedPartIds.has(p.id)).map(p => p.label || p.id).join(', ')}</span>
            </div>
          )}
          {/* The ownership split is ONE fact (contributionSplit) applied to two
              bases below — market equity here, cost-basis further down. Each
              card carries "NAME · %" next to its figure (same pattern as the
              Insatser cards); the head-note is the connective tying the two
              rows to the one split (plan 86). */}
          {hasValuation && settings.track_contributions && (
            <>
              <div className="split-head">
                <span className="split-head-label">{t.dash.splitLabel}</span>
                {hasPurchase && <span className="split-head-note">{t.dash.splitNote}</span>}
              </div>
              <div className="split-row">
                <div className={'split-card' + (me === 'a' ? ' is-accent' : '')}>
                  {ownerSplitName('a', marketSplit.a_pct)}
                  <span className="split-val" data-owner-market-capital="a">{M(marketSplit.a, false, true)}</span>
                  <span className="split-sub">{t.dash.equityShare}</span>
                </div>
                <div className={'split-card' + (me === 'b' ? ' is-accent' : '')}>
                  {ownerSplitName('b', marketSplit.b_pct)}
                  <span className="split-val" data-owner-market-capital="b">{M(marketSplit.b, false, true)}</span>
                  <span className="split-sub">{t.dash.equityShare}</span>
                </div>
              </div>
            </>
          )}
          {/* Front door into contribution tracking (plan 87) — a quiet CTA where
              the split would render, so the feature is discovered here (the
              decision) rather than via the ledger ★ (the data). */}
          {hasValuation && !settings.track_contributions && (
            <div className="split-head split-head-cta">
              <span className="split-head-label">{t.dash.splitLabel}</span>
              <button type="button" className="link-btn split-cta" onClick={() => handleEnableTracking()}>
                {t.dash.splitCta}
              </button>
            </div>
          )}

          {/* Cost-basis equity — what you've actually paid in. A secondary row
              inside the same card (label + number + explainer), paired with the
              market-equity headline above rather than competing with it. */}
          {!valuesUnknown && <div className="costbasis-row">
            {hasPurchase ? (
              <>
                <div className="cb-line">
                  <span className="cb-label">{t.dash.costBasis}</span>
                  <span className="cb-val">{M(costBasisEq, false, true)}</span>
                </div>
                <p className="cb-sub">{P(ownedPct, true)}{t.dash.cbOf}{M(price, false, true)}{t.dash.cbPaidIn}{M(deposit, false, true)}{t.dash.cbPlus}</p>
                {settings.track_contributions && (
                  <div className="split-row">
                    <div className={'split-card' + (me === 'a' ? ' is-accent' : '')}>
                      {ownerSplitName('a', cbSplit.a_pct)}
                      <span className="split-val" data-owner-cost-capital="a">{M(cbSplit.a, false, true)}</span>
                      <span className="split-sub">{t.dash.paidIn}</span>
                    </div>
                    <div className={'split-card' + (me === 'b' ? ' is-accent' : '')}>
                      {ownerSplitName('b', cbSplit.b_pct)}
                      <span className="split-val" data-owner-cost-capital="b">{M(cbSplit.b, false, true)}</span>
                      <span className="split-sub">{t.dash.paidIn}</span>
                    </div>
                  </div>
                )}
              </>
            ) : (
              <p className="cb-sub"><span className="cb-label">{t.dash.costBasis}</span>{t.dash.cbNoPurchase}</p>
            )}
          </div>}

          <div className="metric-row">
            <div className="metric-chip" data-current-debt={String(Math.round(balance))}><span className="metric-label">{t.dash.remainingDebt}</span><span className="metric-val">{M(balance, false, true)}</span></div>
            <div className="metric-chip"><span className="metric-label">{t.dash.propertyValue}</span><span className="metric-val">{hasValuation ? M(value, false, true) : '—'}</span></div>
            <div className="metric-chip"><span className="metric-label">{t.dash.ltv}</span><span className="metric-val">{hasValuation ? P(ltv, true) : '—'}</span></div>
            <div className="metric-chip"><span className="metric-label">{t.dash.totalAmortised}</span><span className="metric-val">{M(amortized, false, true)}</span></div>
          </div>
          {/* Reprice notice — deliberately absent until it's actionable: the
              date always lives in the Lånedelar ledger; this only surfaces in
              the hero once the villkorsändring is a month out (or overdue). */}
          {nextReprice && (nextReprice.expired || nextReprice.days_left! <= REPRICE_NOTICE_DAYS) && (
            <div className="reprice-note">
              <span className="reprice-count">{repriceLabel(nextReprice.days_left, nextReprice.expired)}</span>
              <span className="reprice-text">
                {t.dash.nextReprice} <b>{nextReprice.end_date}</b>
                {' — '}{M(nextReprice.total_balance, false, true)}
                {nextReprice.share_pct < 100 && t.dash.ofLoan(fmtPct(nextReprice.share_pct))}
                {nextReprice.rate != null && t.dash.nowAt(fmtPct(nextReprice.rate), nextReprice.rate_type ? t.rateType[nextReprice.rate_type] : '')}
                {' — '}{t.dash.rebind}
              </span>
            </div>
          )}
          {reconcile.length > 0 && (
            <div className="reconcile-banner">
              {t.dash.reconcileLead}
              <ul>{reconcile.map(r => <li key={r.loan_part_id}>{t.dash.reconcileLine(r.label || t.dash.loanPartFallback, fmtMoney(r.start_balance!), fmtMoney(r.start_saldo!), fmtMoney(Math.abs(r.drift!)))}</li>)}</ul>
            </div>
          )}
        </section>

        {/* ── Ownership vs bank over time ── */}
        {!valuesUnknown && <section className="card">
          <div className="card-head"><h2>{t.chart.title}</h2></div>
          {valuations.length === 0 ? (
            <div className="empty-stub">
              <p>{t.chart.empty}</p>
              <button type="button" className="btn btn-ghost" onClick={() => setValDlg({ open: true, id: null })}>{t.dash.addValue}</button>
            </div>
          ) : (
            <div className="chart-wrap">
              {timeline.length >= 2
                ? <EquityStackChart data={chartData}
                    mineLabel={t.chart.mine(ownerName(me)) + (mappedSlot ? t.chart.selfSuffix : '')} partnerLabel={t.chart.partner(ownerName(other))}
                    bankLabel={t.chart.bank} formatMoney={fmtMoney} />
                : <p className="chart-empty">{t.chart.needMore}</p>}
            </div>
          )}
        </section>}

        {/* ── Insights ── */}
        {!valuesUnknown && <section className="card">
          <div className="card-head">
            <h2>{t.insights.title}</h2>
            <div className="card-actions">
              <Segmented value={bridgePeriod} onChange={setBridgePeriod}
                options={[{ v: 'ytd', label: t.insights.ytd }, { v: '12m', label: t.insights.m12 }, { v: 'all', label: t.insights.all }]} />
            </div>
          </div>
          {!insightsReady ? (
            <p className="insights-empty">{t.insights.empty}</p>
          ) : (
            <>
              <div className="bridge">
                <div className="bridge-head">
                  <span className="bridge-title">{t.insights.bridgeTitle(bridgeLabel)}</span>
                  <span className={'bridge-total' + (bridge.total_gain < 0 ? ' is-neg' : '')}>{M(bridge.total_gain, true)}</span>
                </div>
                <div className="bridge-bar">
                  <span className={'bridge-seg is-amort' + (bridge.amortization_gain < 0 ? ' is-neg' : '')} style={{ width: pa + '%' }} />
                  <span className={'bridge-seg is-appr' + (bridge.appreciation_gain < 0 ? ' is-neg' : '')} style={{ width: (100 - pa) + '%' }} />
                </div>
                <div className="bridge-legend">
                  <span className="bridge-key"><span className="bridge-dot is-amort" />{t.insights.amortisation} <b>{M(bridge.amortization_gain, true)}</b></span>
                  <span className="bridge-key"><span className="bridge-dot is-appr" />{t.insights.appreciation} <b>{M(bridge.appreciation_gain, true)}</b></span>
                </div>
              </div>
              <div className="metric-row">
                {lastCost && <div className="metric-chip"><span className="metric-label">{settings.ranteavdrag ? t.insights.latestNet : t.insights.latest}</span><span className="metric-val">{M(lastCost.net)}</span></div>}
                {blended > 0 && <div className="metric-chip is-accent"><span className="metric-label">{t.insights.blended}</span><span className="metric-val">{P(blended)}</span></div>}
                {krav.has_value && <div className="metric-chip"><span className="metric-label">{t.insights.amortReq}</span><span className="metric-val">{krav.exempt ? t.insights.amortExempt : <>{krav.required_pct + ' % · '}<span className="nobr">{fmtMoney(krav.required_annual) + t.insights.perYear}</span></>}</span>{krav.surcharge === 'unanswered' && activeMortgage && <button type="button" className="link-btn krav-ask" onClick={() => setSurchargeFor(activeMortgage)}>{t.surcharge.ask}</button>}</div>}
                <div className="metric-chip"><span className="metric-label">{t.insights.interestPaid}</span><span className="metric-val">{M(interest, false, true)}</span></div>
                {settings.ranteavdrag && <div className="metric-chip"><span className="metric-label">{t.insights.deduction}</span><span className="metric-val">{M(deduction, false, true)}</span></div>}
              </div>
            </>
          )}
        </section>}

        {/* ── Styrränta (plan 70) — a small card, not a new hero: plan 64 owns
            hero hierarchy. Best-effort only — a failed fetch quietly drops the
            whole card rather than showing an error next to the calculator. */}
        {!rateFailed && (
          <section className="card rate-card">
            <div className="card-head">
              <h2>{t.rate.title}</h2>
              {policyRate && policyRate.changes.length >= 2 && (
                <div className="card-actions">
                  <Segmented value={rateRange} onChange={setRateRange}
                    options={[{ v: '5y', label: t.rate.y5 }, { v: 'all', label: t.rate.all }]} />
                </div>
              )}
            </div>
            {!policyRate || !rateNow ? (
              <p className="rate-loading">{t.rate.loading}</p>
            ) : (
              <>
                {showRateChangeBanner && (() => {
                  const prev = policyRate.changes[policyRate.changes.length - 2]
                  const verb = !prev ? t.rate.changed.changed : rateNow.value < prev.value ? t.rate.changed.cut : t.rate.changed.raised
                  return (
                    <div className="rate-change-banner">
                      <span>
                        {t.rate.banner(verb, prev ? fmtPct(prev.value) + ' → ' + fmtPct(rateNow.value) : null, fmtRateDate(rateNow.date, lang))}
                      </span>
                      <span className="rate-banner-actions">
                        <button type="button" className="link-btn rate-banner-never" onClick={dismissRateChange}>{t.rate.neverAgain}</button>
                        <button type="button" className="icon-btn rate-banner-dismiss" title={t.rate.hideNow} aria-label={t.rate.hideNow} onClick={hideRateChangeForNow}>
                          <Icon icon={X} size={14} />
                        </button>
                      </span>
                    </div>
                  )
                })()}
                <div className="rate-strip">
                  <div className="rate-strip-cell">
                    <span className="rate-strip-label">{t.rate.current}</span>
                    <span className="rate-strip-value">{fmtPct(rateNow.value)}</span>
                    <span className="rate-strip-sub">{t.rate.since(fmtRateDate(rateNow.date, lang))}</span>
                  </div>
                  {lastBesked && lastBeskedOutcome && (
                    <div className="rate-strip-cell">
                      <span className="rate-strip-label">{t.rate.latest}</span>
                      <span className="rate-strip-value">{fmtRateDate(lastBesked, lang)}</span>
                      <span className="rate-strip-sub">{lastBeskedOutcome}</span>
                    </div>
                  )}
                  <div className="rate-strip-cell">
                    <span className="rate-strip-label">{t.rate.next}</span>
                    {nextBesked ? (
                      <>
                        <span className="rate-strip-value">{fmtRateDate(nextBesked, lang)}</span>
                        {nextBeskedDays != null && nextBeskedDays >= 0 && (
                          <span className="rate-strip-sub">{t.inDays(nextBeskedDays)}</span>
                        )}
                      </>
                    ) : (
                      <span className="rate-strip-sub">{t.rate.seeRiksbank}</span>
                    )}
                  </div>
                </div>
                {policyRate.changes.length >= 2 && (
                  <div className="chart-wrap rate-chart-wrap">
                    <RiksbankChart changes={policyRate.changes} range={rateRange} reduceMotion={!!reduceMotion} />
                  </div>
                )}
              </>
            )}
          </section>
        )}

        {/* ── Projection ── */}
        <section className="card">
          <div className="card-head">
            <h2>{t.proj.title}</h2>
            <div className="card-actions">
              <label className="proj-field" htmlFor="extraAmort">{t.proj.extra}</label>
              <input type="text" id="extraAmort" className="proj-input" inputMode="decimal" autoComplete="off" placeholder="0" value={extraAmort} onChange={e => setExtraAmort(e.target.value)} />
              {whatIf && (
                <>
                  <label className="proj-field" htmlFor="whatIfRate">{t.proj.scenarioRate}</label>
                  <div className="rate-stepper">
                    <button type="button" className="rate-step" aria-label={t.proj.stepDown}
                      onMouseDown={event => event.preventDefault()}
                      onClick={() => adjustScenarioRate(-0.01)}>−</button>
                    <input type="text" id="whatIfRate" className="proj-input rate-input" inputMode="decimal" autoComplete="off"
                      ref={whatIfRateRef} value={shownScenarioRate}
                      aria-invalid={scenarioRateError ? true : undefined}
                      aria-describedby={scenarioRateError ? 'whatIfRate-error' : undefined}
                      onChange={e => { setWhatIfRate(e.target.value); setScenarioRateError('') }}
                      onBlur={e => { void commitScenarioRate(e.target.value) }}
                      onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); void commitScenarioRate(e.currentTarget.value) } }} />
                    <button type="button" className="rate-step" aria-label={t.proj.stepUp}
                      onMouseDown={event => event.preventDefault()}
                      onClick={() => adjustScenarioRate(0.01)}>+</button>
                  </div>
                  {scenarioRateError && <p id="whatIfRate-error" className="proj-note" role="alert">{scenarioRateError}</p>}
                </>
              )}
            </div>
          </div>
          {!parts.length ? (
            <p className="proj-note">{t.proj.noParts}</p>
          ) : (
            <>
              <p className="proj-note">
                {ms.flat && extra <= 0
                  ? t.proj.flat
                  : t.proj.at(fmtMoney(ms.per_month), fmtMoney(base), fmtMoney(extra))}
              </p>
              {prognos.rows.length > 0 && (
                <>
                  <p className="proj-note prognos-forward">
                    {t.proj.forward(fmtMoney(forecast.interest))}
                    {settings.ranteavdrag && t.proj.afterDeduction(fmtMoney(forecast.net))}
                    {forecast.assumed && <span className="prognos-assumed">{t.proj.assumed}</span>}
                  </p>
                  <hr className="whatif-divider" />
                </>
              )}
              <p className="whatif-group-label">{t.proj.plan}</p>
              <div className="metric-row">
                <div className={'metric-chip' + (ms.payoff_months != null ? ' is-accent' : '')}><span className="metric-label">{t.proj.payoff}</span><span className="metric-val">{ms.payoff_months == null ? t.proj.never : monthsToWhen(ms.payoff_months, lang)}</span></div>
                {valuations.length > 0 && <div className="metric-chip"><span className="metric-label">{t.proj.ltv70}</span><span className="metric-val">{monthsToWhen(ms.ltv70_months, lang)}</span></div>}
                {valuations.length > 0 && <div className="metric-chip"><span className="metric-label">{t.proj.ltv50}</span><span className="metric-val">{monthsToWhen(ms.ltv50_months, lang)}</span></div>}
              </div>
              {whatIf && (
                <>
                  <hr className="whatif-divider" />
                  <p className="whatif-group-label">{t.proj.toBank}</p>
                  <div className="metric-row whatif-row">
                    <div className="metric-chip"><span className="metric-label">{t.proj.now(fmtPct(blended))}</span>
                      <span className="metric-val">{M(whatIf.now.gross)}</span>
                      {settings.ranteavdrag && <span className="metric-sub">{t.proj.net(fmtMoney(whatIf.now.net))}</span>}</div>
                    <div className="metric-chip is-accent"><span className="metric-label">{t.proj.at2(fmtPct(hypRate))}</span>
                      <span className="metric-val">{M(whatIf.hyp.gross)}</span>
                      {settings.ranteavdrag && <span className="metric-sub">{t.proj.net(fmtMoney(whatIf.hyp.net))}</span>}</div>
                    <div className={'metric-chip' + (whatIf.delta_month > 0 ? ' is-warn' : whatIf.delta_month < 0 ? ' is-good' : '')}>
                      <span className="metric-label">{t.proj.diff}</span>
                      <span className="metric-val">{M(whatIf.delta_month, true)}{c.perMonth}</span>
                      <span className="metric-sub">{fmtMoney(whatIf.delta_year)}{c.perYear}</span></div>
                  </div>
                </>
              )}
              {whatIf?.household && (
                <>
                  <hr className="whatif-divider" />
                  <p className="whatif-group-label">{t.proj.householdShare}</p>
                  <div className="metric-row whatif-row">
                    <div className="metric-chip"><span className="metric-label">{t.proj.householdNow(fmtPct(blended))}</span>
                      <span className="metric-val">{M(whatIf.household.now / 2)}</span>
                      <span className="metric-sub">{t.proj.yourShare}</span></div>
                    <div className="metric-chip is-accent"><span className="metric-label">{t.proj.householdAt(fmtPct(hypRate))}</span>
                      <span className="metric-val">{M(whatIf.household.hyp / 2)}</span>
                      <span className="metric-sub">{t.proj.yourShare}</span></div>
                    <div className={'metric-chip' + (whatIf.delta_month > 0 ? ' is-warn' : whatIf.delta_month < 0 ? ' is-good' : '')}>
                      <span className="metric-label">{t.proj.diff}</span>
                      <span className="metric-val">{M(whatIf.delta_month / 2, true)}{c.perMonth}</span>
                      <span className="metric-sub">{fmtMoney(whatIf.delta_year / 2)}{c.perYear}</span></div>
                  </div>
                  <p className="proj-note whatif-note">{t.proj.householdNote}</p>
                </>
              )}
            </>
          )}
        </section>

        {/* ── Import payments ── */}
        <section className="card import-card">
          <div className="card-head"><h2>{t.imp.title}</h2></div>
          {!parts.length ? (
            <div className="import-guard">
              <p>{t.imp.guard}</p>
              <button type="button" className="btn btn-primary" onClick={() => setPartDlg({ open: true, id: null })}>{t.imp.addPart}</button>
            </div>
          ) : !importCfg ? (
            <FileDropzone isDragging={isDragging} onDragChange={setIsDragging} inputRef={fileInputRef}
              onFiles={handleFiles} accept={IMPORT_ACCEPT} multiple>
              <p className="dropzone-lead">{t.imp.dropLead}<strong>.csv</strong>{t.imp.dropOr}<strong>.xlsx</strong>{t.imp.dropHere}<span className="link-btn">{t.imp.browse}</span>{t.imp.dropEnd}</p>
              <p className="dropzone-hint">{t.imp.dropHint}</p>
            </FileDropzone>
          ) : (
            <div className="import-config">
              <div className="import-filebar">
                <span className="file-pill">{importCfg.file.name} · {t.imp.rows(importCfg.parsed.rows.length)} · {sourceText(importCfg.parsed, t)}</span>
                {importCfg.queue.length > 0 && <span className="queue-info">{t.imp.queued(importCfg.queue.length)}</span>}
                <button type="button" className="link-btn" onClick={() => { readSeq.current++; setImportCfg(null); if (fileInputRef.current) fileInputRef.current.value = '' }}>{t.imp.chooseOther}</button>
              </div>
              <div className="config-grid">
                {importCfg.parsed.sheets.length > 1 && (
                  <div className="config-field">
                    <label htmlFor="bk-import-sheet">{t.imp.sheet}</label>
                    <select id="bk-import-sheet" className="select" value={importCfg.parsed.sheet ?? ''}
                      onChange={e => switchSheet(e.target.value)}>
                      {importCfg.parsed.sheets.map(sh => <option key={sh} value={sh}>{sh}</option>)}
                    </select>
                  </div>
                )}
                {([['date', t.imp.dateCol], ['specification', t.imp.typeCol], ['amount', t.imp.amountCol]] as const).map(([k, lbl]) => (
                  <div key={k} className="config-field">
                    <label htmlFor={'bk-map-' + k}>{lbl}</label>
                    <select id={'bk-map-' + k} className="select" value={importCfg.mapping[k] ?? ''} onChange={e => reTriage({ mapping: { ...importCfg.mapping, [k]: e.target.value !== '' ? Number(e.target.value) : null } })}>
                      <option value="">{t.imp.none}</option>
                      {importCfg.parsed.headers.map((h, i) => <option key={i} value={i}>{h || t.imp.column(i + 1)}</option>)}
                    </select>
                  </div>
                ))}
              </div>
              <div className="config-grid">
                {([['balance', t.imp.balanceCol], ['loan_number', t.imp.loanCol]] as const).map(([k, lbl]) => (
                  <div key={k} className="config-field">
                    <label htmlFor={'bk-map-' + k}>{lbl}</label>
                    <select id={'bk-map-' + k} className="select" value={importCfg.mapping[k] ?? ''} onChange={e => reTriage({ mapping: { ...importCfg.mapping, [k]: e.target.value !== '' ? Number(e.target.value) : null } })}>
                      <option value="">{t.imp.none}</option>
                      {importCfg.parsed.headers.map((h, i) => <option key={i} value={i}>{h || t.imp.column(i + 1)}</option>)}
                    </select>
                  </div>
                ))}
                <div className="config-field">
                  <label>{t.imp.whichPart}</label>
                  <select className="select" value={importCfg.importPart} onChange={e => reTriage({ importPart: e.target.value })}>
                    {importCfg.mapping.loan_number != null && <option value="__auto__">{t.imp.autoDetect}</option>}
                    {activeParts.map(p => <option key={p.id} value={p.id}>{p.label || t.imp.partOption}</option>)}
                  </select>
                </div>
              </div>
              <div className="triage-bar">
                <span className="triage-summary">{triageSummary}</span>
                <span className="triage-toggle">
                  <button type="button" className="link-btn" onClick={() => setImportCfg(p => p ? { ...p, triage: p.triage.map(r => r.hasAmount ? { ...r, classification: 'include' } : r) } : p)}>{t.imp.includeAll}</button>
                  <span className="triage-sep" aria-hidden="true">·</span>
                  <button type="button" className="link-btn" onClick={() => setImportCfg(p => p ? { ...p, triage: p.triage.map(r => ({ ...r, classification: 'skip' })) } : p)}>{t.imp.skipAll}</button>
                </span>
              </div>
              <div className="table-wrap triage-wrap">
                <table className="data-table table-cards triage-table">
                  <thead><tr><th className="col-treat">{t.imp.treatment}</th><th className="col-date">{c.date}</th><th>{c.type}</th><th className="num">{c.amount}</th><th className="num">{c.balance}</th></tr></thead>
                  <tbody>
                    {importCfg.triage.map((tri, i) => {
                      const row = importCfg.parsed.rows[i]
                      const cls = tri.classification === 'skip' ? 'skip' : 'include'
                      const rowClass = !tri.hasAmount ? 'is-excluded' : tri.duplicate ? 'is-dup' : cls === 'skip' ? 'is-excluded' : ''
                      const auto = importCfg.importPart === '__auto__'
                      return (
                        <tr key={i} className={rowClass}>
                          <td className="col-treat">
                            {tri.hasAmount ? (
                              <Segmented small value={cls} onChange={v => setImportCfg(p => p ? { ...p, triage: p.triage.map((r, j) => j === i ? { ...r, classification: v } : r) } : p)}
                                options={[{ v: 'include', label: t.imp.include }, { v: 'skip', label: t.imp.skip }]} />
                            ) : <span className="treat-na">{t.imp.noAmount}</span>}
                          </td>
                          <td className="col-date">{importCfg.mapping.date != null ? row[importCfg.mapping.date] : ''}</td>
                          <td className="col-desc">
                            {tri.specText || kindLabel(tri.kind, t)}
                            {tri.duplicate && <span className="row-flag">{t.imp.duplicate}</span>}
                            {tri.recon && (tri.recon.ok
                              ? <span className="row-flag row-flag-match"><Icon icon={Check} size={11} className="flag-icon" />{tri.recon.predicted ? t.imp.replacesApproved : t.imp.matches}</span>
                              : <span className="row-flag row-flag-drift"><Icon icon={TriangleAlert} size={11} className="flag-icon" />{t.imp.drift(fmtMoney(Math.abs(tri.recon.drift)))}{tri.recon.predicted ? t.imp.expected(fmtMoney(tri.amount - tri.recon.drift)) : ''}</span>)}
                            {auto && tri.hasAmount && <span className={'row-flag' + (tri.partMatched ? ' row-flag-refund' : '')}>{(tri.partMatched ? '→ ' : t.imp.noLoanNo) + partNameById(tri.loan_part_id)}</span>}
                          </td>
                          <td className="num col-amt">{tri.hasAmount && tri.amount ? fmtMoney(tri.amount) : '—'}</td>
                          <td className="num col-bal">{tri.balance_after != null ? fmtMoney(tri.balance_after) : '—'}</td>
                        </tr>
                      )
                    })}
                  </tbody>
                </table>
              </div>
              <div className="import-actions">
                <button type="button" className="btn btn-ghost" onClick={() => { setImportCfg(null); if (fileInputRef.current) fileInputRef.current.value = '' }}>{c.cancel}</button>
                <button type="button" className="btn btn-primary" disabled={addCount === 0} onClick={confirmImport}>{addCount ? t.imp.add(addCount) : t.imp.nothing}</button>
              </div>
            </div>
          )}
        </section>

        {/* ── Mortgage agreement (loan parts nested beneath) ── */}
        <section className="card">
          <div className="card-head">
            <h2>{t.agreement.title}</h2>
            <span className="count-pill">{activeViewParts.length}</span>
            <div className="card-actions">
              {(activeMortgage || parts.length > 0) && (
                <button type="button" className="btn btn-ghost" onClick={() => setPartDlg({ open: true, id: null })}>{t.agreement.addPart}</button>
              )}
            </div>
          </div>
          {/* Plan 109c — the agreement is the visible parent: name, bank, and the
              relationship start ("hos banken sedan …", never binding-flavoured),
              with the bank profile, bank change and history actions. The convention
              controls moved into the Bankprofil modal; a compact drift badge is the
              only convention signal left on the page and opens that modal. */}
          {activeMortgage && (
            <div className="agreement-head">
              <div className="agreement-summary">
                <span className="agreement-name">{activeMortgage.label || c.mortgageFallback}</span>
                <span className="agreement-sep">·</span>
                <span className="agreement-bank">{activeBank?.label || c.unknownBank}</span>
                {activeMortgage.start_date && (
                  <span className="agreement-since">{t.agreement.since(activeMortgage.start_date)}</span>
                )}
                <span className="agreement-status">{t.agreement.active}</span>
                <span className="agreement-parts-count">{t.agreement.parts(activeParts.length)}</span>
                {effectiveProfile && effectiveProfile.drift.length > 0 && (
                  <button type="button" className="agreement-drift-badge" onClick={() => setProfileDlg(true)}
                    title={t.agreement.driftTitle}><Icon icon={TriangleAlert} size={11} className="flag-icon" />{t.agreement.driftBadge}</button>
                )}
              </div>
              <div className="agreement-actions">
                <button type="button" className="btn btn-ghost btn-sm" onClick={() => setProfileDlg(true)}>{t.agreement.bankProfile}</button>
                <button type="button" className="btn btn-ghost btn-sm" onClick={() => setSurchargeFor(activeMortgage)}>{t.surcharge.action}</button>
                <button type="button" className="btn btn-ghost btn-sm" onClick={() => setChangeDlg(true)}>{t.agreement.changeBank}</button>
                <button type="button" className="btn btn-ghost btn-sm" onClick={() => setHistoryDlg(true)}>{t.agreement.history}</button>
              </div>
            </div>
          )}
          {/* Plan 109c — parts without a current rate period (the state a fresh
              agreement is in right after a bank change): prompt to add räntevillkor
              so the forecast never silently reads as 0 %. Clears once every part
              has a rate period. */}
          {activeMortgage && missingRate.length > 0 && (
            <div className="missing-rate-prompt" role="status">
              <span className="missing-rate-text">
                <b>{t.agreement.missingLead}</b>{t.agreement.missingBody(missingRate.length)}
              </span>
              <span className="missing-rate-parts">
                {missingRate.map(m => (
                  <button key={m.loan_part_id} type="button" className="btn btn-ghost btn-sm"
                    onClick={() => setPartDlg({ open: true, id: m.loan_part_id })}>
                    {t.agreement.addTerms(m.label || c.partFallback)}
                  </button>
                ))}
              </span>
            </div>
          )}
          {/* Plan 126 §2 — räntevillkor exist but none covers today (a gap, a
              lapsed timeline, an all-future one, or overlapping rows). The part
              has no current rate anywhere on the page, so say so and point at
              the periods to correct. Distinct from the prompt above, which is
              for parts with no villkor at all. */}
          {activeMortgage && missingCurrentRate.length > 0 && (
            <div className="missing-rate-prompt" role="status">
              <span className="missing-rate-text">
                <b>{t.agreement.missingTodayLead}</b>{t.agreement.missingTodayBody(listJoin(missingCurrentRate.map(m => m.label || c.partFallback), t.and))}
              </span>
              <span className="missing-rate-parts">
                {missingCurrentRate.map(m => (
                  <button key={m.loan_part_id} type="button" className="btn btn-ghost btn-sm"
                    onClick={() => setPartDlg({ open: true, id: m.loan_part_id })}>
                    {t.agreement.open(m.label || c.partFallback)}
                  </button>
                ))}
              </span>
            </div>
          )}
          {/* Plan 127 §4 — Kommande: rate periods that have not started yet on
              the live Lånedelar rows. Default-collapsed, no empty state (the
              whole band renders only when something is actually upcoming),
              and structurally the same disclosure pattern as Avslutade below
              (chevron toggle + Collapse) so the two preview/archive bands
              read as one family. A SEPARATE table from Lånedelar, never a
              merged row, so Balance/Share still close to exactly 100 % once —
              these parts' balances are already counted in their current
              Lånedelar row. */}
          {upcoming.groups.length > 0 && (() => {
            const days = daysUntil(upcoming.earliestStartDate!, today)
            const n = upcoming.uniquePartCount
            return (
              <div className="kommande-section">
                <button type="button" className="kommande-toggle" aria-expanded={kommandeOpen}
                  aria-label={t.agreement.upcomingToggle(kommandeOpen)}
                  onClick={() => setKommandeOpen(v => !v)}>
                  <motion.span
                    className="expand-btn"
                    animate={{ rotate: kommandeOpen ? 90 : 0 }}
                    transition={reduceMotion ? { duration: 0 } : { duration: 0.22, ease: [0.22, 1, 0.36, 1] }}
                  ><Icon icon={ChevronRight} size={12} /></motion.span>
                  {t.agreement.upcoming}
                  {days != null && <span className="kommande-chip">{t.inDays(days)}</span>}
                  <span className="count-pill">{t.agreement.parts(n)}</span>
                </button>
                <Collapse open={kommandeOpen}>
                  <div className="table-wrap kommande-table-wrap">
                    <table className="data-table kommande-table">
                      <thead>
                        <tr>
                          <th>{t.agreement.startDate}</th><th>{t.agreement.rate}</th><th>{c.loanPart}</th><th>{t.agreement.endDate}</th><th className="col-act"></th>
                        </tr>
                      </thead>
                      <tbody>
                        {upcoming.groups.flatMap(g => g.items.map(it => (
                          <tr key={it.period.id}>
                            <td className="col-date">{fmtRateDate(g.start_date, lang)}</td>
                            <td>{rateBadge(it.period.rate, it.period.rate_type)}</td>
                            <td>{it.partLabel || c.noName}</td>
                            <td className="col-date">{it.period.end_date ? fmtRateDate(it.period.end_date, lang) : '—'}</td>
                            <td className="col-act">
                              <button type="button" className="icon-btn" title={c.edit} aria-label={t.agreement.editPeriodFor(it.partLabel || c.partFallback)}
                                onClick={() => handleEditPeriod(it.partId, it.period.id)}>
                                <Icon icon={Pencil} />
                              </button>
                            </td>
                          </tr>
                        )))}
                      </tbody>
                    </table>
                  </div>
                </Collapse>
              </div>
            )
          })()}
          {!activeViewParts.length ? (
            <p className="empty">
              {activeMortgage
                ? t.agreement.emptyParts
                : t.agreement.emptyAgreement}
            </p>
          ) : (
            <div className="table-wrap">
              <table className="data-table table-cards lanedelar-table">
                <thead><tr><th>{c.loanPart}</th><th className="num">{c.balance}</th><th className="num">{t.agreement.share}</th><th className="col-act"></th></tr></thead>
                <tbody>
                  {loanGroups.map(g => {
                    // Every date+rate group is a uniform collapsible folder — even a
                    // one-part group — so the list reads consistently.
                    const isExp = expandedGroups.has(g.key)
                    return (
                      <Fragment key={g.key}>
                        <tr className={'ld-group' + (g.expired ? ' is-expired' : '') + (g.is_catchall ? ' is-catchall' : '') + (isExp ? ' is-open' : '')}>
                          <td>
                            <button type="button" className="ld-disclose" aria-expanded={isExp} title={isExp ? t.agreement.collapse : t.agreement.expand} onClick={() => toggleGroup(g.key)}>
                              <motion.span
                                className="ld-tri"
                                animate={{ rotate: isExp ? 90 : 0 }}
                                transition={reduceMotion ? { duration: 0 } : { duration: 0.22, ease: [0.22, 1, 0.36, 1] }}
                              ><Icon icon={ChevronRight} size={12} /></motion.span>
                              {g.is_catchall
                                ? <span className="ld-needs">{t.agreement.noReprice}</span>
                                : <>{repriceMeta(g)}{rateBadge(g.rate, g.rate_type)}</>}
                              <span className="ld-count">{t.agreement.groupParts(g.parts.length)}</span>
                            </button>
                          </td>
                          <td className="num ld-sum">{fmtMoney(g.total_balance)}</td>
                          <td className="num ld-sum">{shareOf(g.total_balance)}</td>
                          <td className="col-act"></td>
                        </tr>
                        <AnimatePresence initial={false}>
                          {isExp && g.parts.map(p => {
                            const bal = partBalance(p, payments)
                            // Plan 126 §2 — the member badge shows the rate in
                            // force TODAY, not the newest one entered.
                            const per = effectiveRatePeriod(p, periods, today)
                            return (
                              <motion.tr key={p.id} className="ld-member">
                                <td>
                                  <CellReveal reduce={reduceMotion}>
                                    <span className="ld-member-label">
                                      <span className="ld-name">{p.label || c.noName}{p.loan_number && <span className="ld-loanno">#{p.loan_number}</span>}</span>
                                      {rateBadge(per?.rate ?? null, per?.rate_type ?? null)}
                                      {p.mortgage_id == null && <span className="row-flag row-flag-estimated" title={t.agreement.notLinkedTitle}><Icon icon={TriangleAlert} size={11} className="flag-icon" />{c.notLinked}</span>}
                                    </span>
                                  </CellReveal>
                                </td>
                                <td className="num"><CellReveal reduce={reduceMotion}>{fmtMoney(bal)}</CellReveal></td>
                                <td className="num"><CellReveal reduce={reduceMotion}>{shareOf(bal)}</CellReveal></td>
                                <td className="col-act"><CellReveal reduce={reduceMotion}>{partActs(p, true)}</CellReveal></td>
                              </motion.tr>
                            )
                          })}
                        </AnimatePresence>
                      </Fragment>
                    )
                  })}
                  {/* Insatt kapital closes the Share column to 100 %: the loan
                      parts above cover loan/price, this row covers the equity
                      that's already been paid in (deposit + amortised). */}
                  {insattShareActive && (
                    <tr className="ld-insatt">
                      <td>
                        <span className="ld-member-label">
                          <span className="ld-name">{t.agreement.insatt}</span>
                          <span className="ld-count">{t.agreement.paidIn}</span>
                        </span>
                      </td>
                      <td className="num ld-sum">{fmtMoney(costBasisEq)}</td>
                      <td className="num ld-sum">{shareOf(costBasisEq)}</td>
                      <td className="col-act"></td>
                    </tr>
                  )}
                </tbody>
              </table>
              {archivedParts.length > 0 && (
                <div className="avslutade-section">
                  <button type="button" className="avslutade-toggle" aria-expanded={avslutadeOpen} onClick={() => setAvslutadeOpen(v => !v)}>
                    <motion.span
                      className="expand-btn"
                      animate={{ rotate: avslutadeOpen ? 90 : 0 }}
                      transition={reduceMotion ? { duration: 0 } : { duration: 0.22, ease: [0.22, 1, 0.36, 1] }}
                    ><Icon icon={ChevronRight} size={12} /></motion.span> {t.agreement.closed} <span className="count-pill">{archivedParts.length}</span>
                  </button>
                  <Collapse open={avslutadeOpen}>
                    <table className="data-table avslutade-table">
                      <tbody>
                        {archivedParts.map(p => {
                          const bal = partBalance(p, payments)
                          return (
                            <tr key={p.id} className="is-settled">
                              <td><span className="ld-name">{p.label || c.noName}{p.loan_number && <span className="ld-loanno">#{p.loan_number}</span>}</span></td>
                              <td className="num">{fmtMoney(bal)}</td>
                              <td className="col-act">{partActs(p)}</td>
                            </tr>
                          )
                        })}
                      </tbody>
                    </table>
                  </Collapse>
                </div>
              )}
            </div>
          )}
        </section>

        {/* ── Property value ── */}
        <section className="card">
          <div className="card-head">
            <h2>{t.val.title}</h2>
            {!valuesUnknown && <>
              <span className="count-pill">{valuations.length}</span>
              <div className="card-actions"><button type="button" className="btn btn-ghost" onClick={() => setValDlg({ open: true, id: null })}>{t.val.addValue}</button></div>
            </>}
          </div>
          {valuesUnknown ? (
            loaded && <ReadFailed className="empty" text={t.cloud.valuesFailed} />
          ) : !valuations.length ? <p className="empty">{t.val.empty}</p> : (
            <>
              {chronVals.length > 1 && (
                <div className="bars">
                  {chronVals.map(v => {
                    const w = maxVal > 0 ? Math.max(2, Math.round((Number(v.value) || 0) / maxVal * 100)) : 0
                    return (
                      <div key={v.id} className="bar-row is-groceries">
                        <span className="bar-label">{v.date || '—'}</span>
                        <span className="bar-track"><span className="bar-fill" style={{ width: w + '%' }} /></span>
                        <span className="bar-val num">{fmtMoney(v.value)}</span>
                      </div>
                    )
                  })}
                </div>
              )}
              <div className="table-wrap">
                <table className="data-table table-cards valuations-table">
                  <thead><tr><th className="col-date">{c.date}</th><th className="num">{t.val.value}</th><th>{t.val.note}</th><th className="col-act"></th></tr></thead>
                  <tbody>
                    {valuations.map(v => (
                      <tr key={v.id} className={v.is_purchase ? 'is-purchase' : ''}>
                        <td className="col-date">{v.date || '—'}</td>
                        <td className="num col-amt">{fmtMoney(v.value)}</td>
                        <td className="col-note">{v.note || ''}{v.is_purchase && <span className="row-flag row-flag-kop">{t.val.purchaseFlag}</span>}</td>
                        <td className="col-act">
                          <button type="button" className="icon-btn" title={c.rowEdit} aria-label={c.rowEdit} onClick={() => setValDlg({ open: true, id: v.id })}><Icon icon={Pencil} /></button>
                          <button type="button" className="icon-btn" data-del-val title={c.delete} aria-label={c.delete} onClick={async () => { if (await confirm({ title: c.deleteValuationTitle })) handleDeleteVal(v.id) }}><Icon icon={X} /></button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </>
          )}
        </section>

        {/* ── Payments ── */}
        <section className="card">
          {/* Nästa avisering (plan 23): the upcoming charge lives with the
              transactions it becomes, and leads the card — the Betalningar
              header and its controls sit further down, directly above the
              ledger they act on. Only parts NOT yet covered by a row for that
              month show — logging (or importing) makes a part drop out. */}
          {/* Plan 126 §5, the acceptance boundary — a row the owner approved is
              frozen forever, so this banner is INFORMATIONAL only: it names the
              drift and stops there. There is deliberately no refresh action.
              Predicted provenance already makes the case self-healing: the next
              real CSV import replaces the same loan_part_id + kind + month, so
              reality supersedes a row computed under a worse model. Rewriting an
              approved row from a better *model* is the one path that is not. */}
          {staleRows.length > 0 && (
            <div className="reconcile-banner" role="status">
              {t.next.stale(staleRows.length)}
            </div>
          )}
          {pendingEntries.length > 0 && (
            <div className="prognos-block">
              <div className="card-head">
                <h2>{t.next.title}</h2>
                <span className="count-pill">{shownPending.length}</span>
                {prognosParts.length > 1 && (
                  <div className="card-actions">
                    <Segmented value={effPrognosFilter} onChange={setPrognosFilter} ariaLabel={t.next.filterAria}
                      options={[{ v: 'all', label: t.next.all }, ...prognosParts.map(p => ({ v: p.id, label: p.label || t.next.partFallback }))]} />
                  </div>
                )}
              </div>
              <div className="prognos-head">
                {/* Total = what actually leaves the account: the betalningar
                    (each already contains its ränta) plus any legacy separate
                    amortering — i.e. Σ gross per part, never entry amounts,
                    which would double-count the ränta inside betalningen. */}
                <div className="metric-chip is-accent">
                  <span className="metric-label">{t.next.metric}</span>
                  <span className="metric-val">~{fmtMoney(shownCharges.reduce((s, r) => s + r.gross, 0))}</span>
                  <span className="metric-sub">
                    {t.next.ofWhichInterest(fmtMoney(shownCharges.reduce((s, r) => s + r.interest, 0)))}
                    {t.next.amortisation}{fmtMoney(shownCharges.reduce((s, r) => s + r.amortization, 0))}
                  </span>
                </div>
                {shownPending.length > 1 && (
                  <button type="button" className="btn btn-ghost prognos-log-btn prognos-log-all" onClick={() => handleLogPredicted(shownPending)}>
                    {t.next.approveAll}
                  </button>
                )}
              </div>
              {/* Same table shell as Betalningar below: every upcoming
                  transaction is its own row — the ränta and its companion
                  (the bank's betalning, or a legacy amortering) stand alone,
                  each with its own log button and double-log guard. The
                  coming-months preview appends read-only rows to the SAME
                  tbody when expanded. */}
              <div className="table-wrap">
                <table className="data-table table-cards prognos-table">
                  <thead><tr><th className="col-date">{t.next.month}</th><th>{c.loanPart}</th><th>{c.type}</th><th className="num">{t.next.rate}</th><th className="num">{c.amount}</th><th>{t.next.status}</th><th className="col-act"></th></tr></thead>
                  <tbody>
                    {shownPending.map(e => {
                      const r = e.charge
                      const isInterest = e.kind === 'interest'
                      // Amorteringsgrad: annualized amortering as % of the loan's
                      // ORIGINAL size — amorteringskravets bas. Dividing by the
                      // current balance would drift the 1/2/3 % tiers upward as
                      // the loan amortizes.
                      const amortPct = r.original_balance > 0 ? (r.amortization / r.period_months) * 12 / r.original_balance * 100 : 0
                      const pct = isInterest ? r.rate : (amortPct > 0 ? amortPct : null)
                      return (
                        <Fragment key={r.loan_part_id + ':' + e.kind}>
                          <tr className="prognos-row">
                            <td className="col-date">{fmtChargeMonth(r.next_date, lang)}</td>
                            <td className="col-part">{partNameById(r.loan_part_id)}</td>
                            <td className="col-kind">
                              <span className={'kind-tag kind-' + e.kind}>{kindLabel(e.kind, t)}</span>
                            </td>
                            <td className="num col-rate">{pct != null ? fmtPct(pct) : '—'}</td>
                            <td className="num col-amount">~{fmtMoney(e.amount)}</td>
                            <td className="col-status">
                              {isInterest ? (
                                // Plan 126 — the rate is always the entered one; the badge now
                                // reports how well the bank's day-count conventions are known.
                                <span className={'conf-badge' + (r.confidence === 'exact' ? ' is-exact' : '')}
                                  title={r.confidence === 'exact'
                                    ? t.next.exactTitle
                                    : t.next.estTitle}>
                                  {r.confidence === 'exact' ? t.next.exact : t.next.est}
                                </span>
                              ) : r.amortization_source === 'declared' && (
                                <span className="conf-badge is-exact" title={t.next.declaredTitle}>{t.next.declared}</span>
                              )}
                            </td>
                            <td className="col-act">
                              <button type="button" className="btn btn-ghost prognos-log-btn" onClick={() => handleLogPredicted([e])}>
                                {t.next.approve}
                              </button>
                            </td>
                          </tr>
                          {/* Plan 126 removed the "listad X vs debiterad Y" row: with `rate`
                              BEING the listed rate the gap is identically zero, and the row
                              reconstructed the listed rate as rate + calibration_gap, which is
                              wrong the moment the entered rate moves. The honest calibration
                              check is predicted vs actual at import (reconcileCharge). */}
                        </Fragment>
                      )
                    })}
                    {/* Read-only preview of the coming year's avier: each month
                        priced at the rate period covering it, balance stepping
                        down by amorteringen each period. A villkorsändring the
                        owner has entered shows up here from its Gäller från.
                        Nothing here is loggable — only the next month is due. */}
                    {showFuture && shownFuture.map(e => {
                      const r = e.charge
                      const isInterest = e.kind === 'interest'
                      const amortPct = r.original_balance > 0 ? (r.amortization / r.period_months) * 12 / r.original_balance * 100 : 0
                      const pct = isInterest ? r.rate : (amortPct > 0 ? amortPct : null)
                      return (
                        <tr key={r.loan_part_id + ':' + e.kind + ':' + r.next_date} className="prognos-row is-future">
                          <td className="col-date">{fmtChargeMonth(r.next_date, lang)}</td>
                          <td className="col-part">{partNameById(r.loan_part_id)}</td>
                          <td className="col-kind">
                            <span className={'kind-tag kind-' + e.kind}>{kindLabel(e.kind, t)}</span>
                          </td>
                          <td className="num col-rate">{pct != null ? fmtPct(pct) : '—'}</td>
                          <td className="num col-amount">~{fmtMoney(e.amount)}</td>
                          <td className="col-status">
                            {!isInterest && r.amortization_source === 'declared' && (
                              <span className="conf-badge is-exact" title={t.next.declaredTitle}>{t.next.declared}</span>
                            )}
                          </td>
                          <td className="col-act" />
                        </tr>
                      )
                    })}
                  </tbody>
                </table>
              </div>
              {shownFuture.length > 0 && (
                <button type="button" className="btn btn-ghost prognos-more-btn" onClick={() => setShowFuture(v => !v)}>
                  {showFuture ? t.next.hideFuture : t.next.showFuture(shownFuture.length)}
                </button>
              )}
            </div>
          )}
          <div className="card-head" id="betalningar" tabIndex={-1}>
            <h2>{t.pay.title}</h2>
            <span className="count-pill">{filteredPayments.length}</span>
            <div className="card-actions">
              <Segmented value={paymentFilter} onChange={setPaymentFilter} ariaLabel={t.pay.filterAria}
                options={[{ v: 'all', label: t.pay.all }, ...activeParts.map(p => ({ v: p.id, label: p.label || t.pay.partFallback }))]} />
              <button type="button" className="btn btn-ghost" onClick={() => setPayDlg({ open: true, id: null })}>{t.pay.add}</button>
              <DropdownMenu.Root>
                <DropdownMenu.Trigger className="icon-btn" aria-label={t.pay.moreAria} title={t.pay.moreTitle}>
                  <Icon icon={EllipsisVertical} size={16} />
                </DropdownMenu.Trigger>
                <DropdownMenu.Portal>
                  <DropdownMenu.Content className="kebab-menu" align="end" sideOffset={6}>
                    <DropdownMenu.Item className="kebab-item kebab-danger" disabled={!filteredPayments.length} onSelect={clearPayments}>
                      {paymentFilter === 'all' ? t.pay.deleteAll : t.pay.deletePart(partNameById(paymentFilter))}
                    </DropdownMenu.Item>
                  </DropdownMenu.Content>
                </DropdownMenu.Portal>
              </DropdownMenu.Root>
            </div>
          </div>
          <p className="contrib-note">{t.pay.note}</p>
          <motion.div key={paymentFilter} initial={{ opacity: 0, y: 4 }} animate={{ opacity: 1, y: 0 }}
            transition={{ duration: reduceMotion ? 0 : 0.13, ease: [0.22, 1, 0.36, 1] }}>
            {!filteredPayments.length ? (
              <p className="empty">{payments.length ? t.pay.emptyPart : t.pay.empty}</p>
            ) : (
              <div className="table-wrap">
                <table className="data-table table-cards payments-table">
                  <thead><tr><th className="col-date">{c.date}</th><th>{c.loanPart}</th><th>{c.type}</th><th className="num">{c.amount}</th><th className="num">{c.balance}</th><th className="col-act"></th></tr></thead>
                  <tbody>
                    {shownPayments.map(p => {
                      const isExp = expandedPays.has(p.id)
                      return (
                      <Fragment key={p.id}>
                        <tr className={(p.is_insats ? 'is-insats' : '') + (isExp ? ' is-expanded' : '')}>
                          <td className="col-date">
                            {/* The chevron slot is reserved on EVERY row (empty
                                on non-insats rows) so the date text always
                                starts at the same x — insats rows no longer
                                shunt their date to the right. */}
                            <span className="pay-date-slot">
                              {p.is_insats && (
                                <motion.button
                                  type="button"
                                  className="icon-btn expand-btn"
                                  title={isExp ? t.pay.hideAlloc : t.pay.showAlloc}
                                  aria-expanded={isExp}
                                  onClick={() => toggleExpandPay(p.id)}
                                  animate={{ rotate: isExp ? 90 : 0 }}
                                  transition={{ duration: reduceMotion ? 0 : 0.22, ease: [0.22, 1, 0.36, 1] }}
                                ><Icon icon={ChevronRight} size={12} /></motion.button>
                              )}
                            </span>
                            {p.date || '—'}
                          </td>
                          <td className="col-part">{partNameById(p.loan_part_id)}</td>
                          <td className="col-kind"><span className={'kind-tag kind-' + (p.kind || 'other')}>{kindLabel(p.kind, t)}</span>{p.source === 'predicted' && <span className="row-flag row-flag-predicted">{t.pay.approvedForecast}</span>}{p.kind === 'amortization' && p.is_insats && <span className="row-flag row-flag-insats">{t.pay.extraFlag}</span>}{estimatedPaymentIds.has(p.id) && <span className="row-flag row-flag-estimated">{t.pay.estimatedFlag}</span>}</td>
                          <td className="num col-amount">{fmtMoney(p.amount)}</td>
                          <td className="num col-balance">{p.balance_after != null ? fmtMoney(p.balance_after) : '—'}</td>
                          <td className="col-act">
                            <button type="button" className="icon-btn" title={c.rowEdit} aria-label={c.rowEdit} onClick={() => setPayDlg({ open: true, id: p.id })}><Icon icon={Pencil} /></button>
                            {parts.length > 1 && (
                              <button type="button" className="icon-btn" title={t.pay.copyToParts} aria-label={t.pay.copyToParts} onClick={() => setCopyDlg({ open: true, source: p })}><Icon icon={Copy} /></button>
                            )}
                            <button type="button" className="icon-btn" data-del-pay title={c.delete} aria-label={c.delete} onClick={async () => { if (await confirm({ title: c.deletePaymentTitle })) handleDeletePay(p.id) }}><Icon icon={X} /></button>
                          </td>
                        </tr>
                        <AnimatePresence initial={false}>
                          {p.is_insats && isExp && (
                            <motion.tr key="detail" className="pay-detail">
                              <td colSpan={6}>
                                <CellReveal reduce={reduceMotion}>
                                <div className="pay-detail-inner">
                                  {isExtraAmortering(p) ? (
                                    <>
                                      {/* Extra amortering: Betald av (the bank transfer) and
                                          Fördelning (each person's paid-in capital) are two
                                          independent facts — one payer must not stand in for
                                          a two-person allocation. */}
                                      <span className="pay-detail-label">{c.paidByTransfer}</span>
                                      <span className="alloc-chip">{p.paid_by === 'joint' ? c.joint : ownerName(p.paid_by)}</span>
                                      <span className="pay-detail-label">{c.allocation}</span>
                                      {(() => {
                                        const alloc = extraAmorteringAllocation(p, settings)
                                        return (
                                          <>
                                            <span className="alloc-chip"><b>{ownerName('a')}</b> {fmtMoney(alloc.a)}</span>
                                            <span className="alloc-chip"><b>{ownerName('b')}</b> {fmtMoney(alloc.b)}</span>
                                            {alloc.provenance === 'derived' && (
                                              <span className="row-flag row-flag-estimated" title={c.derivedTitle}>{c.derived}</span>
                                            )}
                                          </>
                                        )
                                      })()}
                                    </>
                                  ) : (
                                    <>
                                      <span className="pay-detail-label">{c.paidBy}</span>
                                      {p.paid_split ? (
                                        <>
                                          <span className="alloc-chip"><b>{ownerName('a')}</b> {fmtMoney(p.paid_split.a)}</span>
                                          <span className="alloc-chip"><b>{ownerName('b')}</b> {fmtMoney(p.paid_split.b)}</span>
                                        </>
                                      ) : (
                                        <span className="alloc-chip">{p.paid_by === 'joint'
                                          ? c.jointBySplit
                                          : <><b>{ownerName(p.paid_by === 'b' ? 'b' : 'a')}</b> {fmtMoney(p.amount)}</>}</span>
                                      )}
                                    </>
                                  )}
                                  {p.description && <span className="pay-detail-note">{p.description}</span>}
                                </div>
                                </CellReveal>
                              </td>
                            </motion.tr>
                          )}
                        </AnimatePresence>
                      </Fragment>
                      )
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </motion.div>
          {/* Month disclosure (plan 115): reveal one populated month at a time,
              or all at once. Hidden entirely for a single-bucket ledger; the
              collapse action survives once more than the newest month shows. */}
          {payBuckets.length > 1 && (
            <div className="table-more">
              {hiddenPayBucketCount > 0 && nextPayBucket && (
                <>
                  <button type="button" className="btn btn-ghost" onClick={() => setPayMonthsShown(n => (n === 'all' ? n : n + 1))}>
                    {t.pay.moreMonth}
                    <span className="more-count">{t.pay.left(nextPayBucket.label, hiddenPayBucketCount)}</span>
                  </button>
                  <button type="button" className="link-btn" onClick={() => setPayMonthsShown('all')}>{t.pay.allMonths}</button>
                </>
              )}
              {visiblePayBucketCount > 1 && (
                <button type="button" className="link-btn" onClick={() => setPayMonthsShown(1)}>{t.pay.latestMonth}</button>
              )}
            </div>
          )}
        </section>

        {/* ── Linked canonical projections — neither section owns its own data. */}
        <section className="card" id="kontantinsatser">
          <div className="card-head">
            <h2>{t.insats.downTitle}</h2>
            <span className="count-pill">{downPayments.length}</span>
            <div className="card-actions"><button type="button" className="btn btn-ghost" onClick={openPayments}>{t.insats.openPayments}</button></div>
          </div>
          <p className="contrib-note">{t.insats.downNote}</p>
          {!downPayments.length ? <p className="empty">{t.insats.downEmpty}</p> : (
            <div className="table-wrap">
              <table className="data-table table-cards insats-table kontantinsats-table">
                <thead><tr><th className="col-date">{c.date}</th><th>{c.paidBy}</th><th className="num">{c.amount}</th><th className="col-act" /></tr></thead>
                <tbody>{downPayments.map(p => (
                  <tr key={p.id} data-source-payment-id={p.id}>
                    <td className="col-date">{p.date || '—'}</td>
                    <td className="col-owner">{p.paid_split ? `${ownerName('a')} ${fmtMoney(p.paid_split.a)} · ${ownerName('b')} ${fmtMoney(p.paid_split.b)}` : p.paid_by === 'joint' ? c.joint : ownerName(p.paid_by)}</td>
                    <td className="num col-amt">{fmtMoney(p.amount)}</td>
                    <td className="col-act">
                      {/* A kontantinsats belongs to a mortgage agreement, not a
                          loan part — the Lånedel column was misleading and is
                          gone; the unlinked-agreement warning it used to carry
                          moves here next to the row's own edit action. */}
                      {!p.mortgage_id && <span className="row-flag row-flag-estimated" title={t.insats.notLinkedTitle}><Icon icon={TriangleAlert} size={11} className="flag-icon" />{c.notLinked}</span>}
                      <button type="button" className="icon-btn" title={t.insats.editInPayments} aria-label={t.insats.editInPayments} onClick={() => setPayDlg({ open: true, id: p.id })}><Icon icon={Pencil} /></button>
                      <button type="button" className="icon-btn" title={c.delete} aria-label={c.delete} onClick={async () => { if (await confirm({ title: c.deletePaymentTitle })) handleDeletePay(p.id) }}><Icon icon={X} /></button>
                    </td>
                  </tr>
                ))}</tbody>
              </table>
            </div>
          )}
        </section>

        <section className="card" id="extra-amorteringar">
          <div className="card-head">
            <h2>{t.insats.extraTitle}</h2>
            <span className="count-pill">{extraAmortizationPayments.length}</span>
            <div className="card-actions"><button type="button" className="btn btn-ghost" onClick={openPayments}>{t.insats.openPayments}</button></div>
          </div>
          <p className="contrib-note">{t.insats.extraNote}</p>
          {!extraAmortizationPayments.length ? <p className="empty">{t.insats.extraEmpty}</p> : (
            <div className="table-wrap">
              <table className="data-table table-cards insats-table extra-amort-table">
                <thead><tr><th className="col-date">{c.date}</th><th>{c.paidByTransfer}</th><th>{c.allocation}</th><th>{c.loanPart}</th><th className="num">{c.amount}</th><th className="col-act" /></tr></thead>
                <tbody>{extraAmortizationPayments.map(p => {
                  // Betald av is who sent the money to the bank; Fördelning is
                  // the person-level capital allocation. One payer must never
                  // stand in for a two-person split — always resolve and show
                  // both named shares (explicit when reviewed, derived from
                  // the configured ownership split for a legacy unsplit row).
                  const alloc = extraAmorteringAllocation(p, settings)
                  return (
                  <tr key={p.id} data-source-payment-id={p.id}>
                    <td className="col-date">{p.date || '—'}</td>
                    <td className="col-owner">{p.paid_by === 'joint' ? c.joint : ownerName(p.paid_by)}</td>
                    <td className="col-alloc">
                      <span className="alloc-chip"><b>{ownerName('a')}</b> {fmtMoney(alloc.a)}</span>
                      <span className="alloc-chip"><b>{ownerName('b')}</b> {fmtMoney(alloc.b)}</span>
                      {alloc.provenance === 'derived' && (
                        <span className="row-flag row-flag-estimated" title={c.derivedTitle}>{c.derived}</span>
                      )}
                    </td>
                    <td className="col-part">{partNameById(p.loan_part_id)}</td>
                    <td className="num col-amt">{fmtMoney(p.amount)}</td>
                    <td className="col-act"><button type="button" className="icon-btn" title={t.insats.editInPayments} aria-label={t.insats.editInPayments} onClick={() => setPayDlg({ open: true, id: p.id })}><Icon icon={Pencil} /></button><button type="button" className="icon-btn" title={c.delete} aria-label={c.delete} onClick={async () => { if (await confirm({ title: c.deletePaymentTitle })) handleDeletePay(p.id) }}><Icon icon={X} /></button></td>
                  </tr>
                  )
                })}</tbody>
              </table>
            </div>
          )}
        </section>

        </>)}

      </main>

      {/* ── Dialogs ── */}
      <PartDialog open={partDlg.open} id={partDlg.id} parts={parts} periods={periods} payments={payments}
        onSave={handleSavePart} onDelete={handleDeletePart} onClose={() => setPartDlg({ open: false, id: null })}
        onEditPeriod={handleEditPeriod} onDeletePeriod={handleDeletePeriod} />
      {/* Plan 127 §2 — the ONE standalone rate-period dialog on the page: the
          Lånedelar row's "Ny räntesats" action and PartDialog's rate-history
          editor both target `periodDlg`, so a correction never opens on top of
          another dialog. */}
      <PeriodDialog open={periodDlg.open} partId={periodDlg.partId} id={periodDlg.id} periods={periods}
        onSave={data => handleSavePeriod(periodDlg.partId!, data, periodDlg.id || undefined)}
        onDelete={handleDeletePeriodFromDialog} onClose={closePeriodDlg} />
      <ValuationDialog open={valDlg.open} id={valDlg.id} valuations={valuations} onSave={handleSaveVal} onDelete={handleDeleteVal} onClose={() => setValDlg({ open: false, id: null })} />
      <PaymentDialog open={payDlg.open} id={payDlg.id} payments={payments} parts={parts} settings={settings}
        mortgages={mortgages} banks={banks} activeMortgageId={activeMortgage?.id ?? null}
        displayNames={{ a: ownerName('a'), b: ownerName('b') }} selfSlot={mappedSlot}
        onSave={handleSavePay} onDelete={handleDeletePay} onClose={() => setPayDlg({ open: false, id: null })} />
      <CopyToPartsDialog open={copyDlg.open} source={copyDlg.source} parts={parts} onConfirm={ids => copyDlg.source && handleCopyToParts(copyDlg.source, ids)} onClose={() => setCopyDlg({ open: false, source: null })} />
      <SettingsDialog open={settingsDlg} settings={settings}
        bound={mappedSlot != null || (identityView.personFor('bolanekoll', 'a') != null && identityView.personFor('bolanekoll', 'b') != null)}
        mapped={mappedSlot != null}
        boundNames={{ a: ownerName('a'), b: ownerName('b') }}
        onManagePeople={openHouseholdDialog}
        onSave={handleSaveSettings} onClose={() => setSettingsDlg(false)}
        onExportJSON={handleExportJSON} onExportCSV={handleExportCSV} onImportJSON={handleImportJSON} />

      <BankProfileDialog open={profileDlg} bank={activeBank} banks={banks} catalogBanks={catalogBanks}
        effective={effectiveProfile} suggestion={bankSuggestion} agreementCount={agreementCount} fit={activeBankFit}
        onSave={handleSaveBankProfile} onClose={() => setProfileDlg(false)} />

      <SurchargeDialog agreement={surchargeFor}
        onSave={workspaceActions.agreements.saveIncomeSurcharge} onClose={() => setSurchargeFor(null)} onLateError={saveErr} />

      <AgreementDialog open={createDlg} banks={banks} catalogBanks={catalogBanks}
        onSave={handleCreateAgreement} onClose={() => setCreateDlg(false)} />

      {activeMortgage && (
        <BankChangeWizard open={changeDlg} currentBankId={activeBank?.id ?? null}
          currentAgreementLabel={activeMortgage.label || c.mortgageFallback} banks={banks} catalogBanks={catalogBanks}
          parts={activeAgreementParts} payments={payments}
          onConfirm={handleChangeBank} onClose={() => setChangeDlg(false)} />
      )}

      <AgreementHistoryDialog open={historyDlg} mortgages={mortgages} banks={banks}
        parts={parts} periods={periods} payments={payments}
        canRevert={canRevertBankChange} revertTargetLabel={activeMortgage?.label || c.mortgageFallback}
        onRevert={handleRevertBankChange}
        onEditPart={(id) => setPartDlg({ open: true, id })}
        onEditPayment={(id) => setPayDlg({ open: true, id })}
        onClose={() => setHistoryDlg(false)} />

      {/* ── Toast ── */}
      <div className={'bk-toast' + (toast.show ? ' show' : '')} role="status" aria-live="polite">{toast.msg}</div>
    </div>
  )
}
