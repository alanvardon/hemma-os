import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { useReducedMotion } from 'motion/react'
import { Settings2 } from 'lucide-react'
import Icon from '../components/Icon'
import PageHeader from '../components/PageHeader'
import ReadFailed from '../components/ReadFailed'
import { useReadFailed } from '../components/useReadFailed'
import ThemeToggle from '../components/ThemeToggle'
import UndoToast from '../components/UndoToast'
import { openHouseholdDialog } from '../components/HouseholdMenu'
import { useConfirm } from '../components/useConfirm'
import { useToolPageActive } from '../lib/toolTransition'
import {
  parseCsv, parseAmount, autoMapColumns, classifyKind,
  makePayment, flagDuplicates, assignPaymentsToPart,
  reconcileCharge, matchPredictedRows, monthKey,
  paymentsToCsv, headerSignature, mappingToNames, applyPreset,
  todayISO,
} from '../lib/mortgage'
import { isImportableFile, readTabular } from '../lib/tabular'
import { importSource } from '../lib/import-source'
import type { LoanPart, Payment, CsvResult, ColMapping, Mortgage } from '../lib/mortgage'
import * as Store from '../lib/mortgage-store'
import { cannotBeRestored } from '../lib/mortgage-undo'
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
import AgreementSection from './bolanekoll/sections/AgreementSection'
import DashboardSection from './bolanekoll/sections/DashboardSection'
import DownPaymentsSection from './bolanekoll/sections/DownPaymentsSection'
import ExtraAmortisationsSection from './bolanekoll/sections/ExtraAmortisationsSection'
import ImportSection from './bolanekoll/sections/ImportSection'
import InsightsSection, { type BridgePeriod } from './bolanekoll/sections/InsightsSection'
import NextChargeSection from './bolanekoll/sections/NextChargeSection'
import OwnershipChartSection from './bolanekoll/sections/OwnershipChartSection'
import PaymentsSection from './bolanekoll/sections/PaymentsSection'
import PolicyRateSection from './bolanekoll/sections/PolicyRateSection'
import ProjectionSection from './bolanekoll/sections/ProjectionSection'
import ValuationsSection from './bolanekoll/sections/ValuationsSection'
import { parseScenarioRate } from './bolanekoll/format'
import { fmtMoney, currencyState, type TriageRow, type ImportCfg } from './bolanekoll/shared'
import { useLang, useMessages } from '../components/LanguageProvider'
import { m as bk, readErrorText } from './bolanekoll/messages'
import { useMortgageFigures } from './bolanekoll/useMortgageFigures'
import { useMortgageWorkspace } from './bolanekoll/useMortgageWorkspace'
import { usePolicyRate } from './bolanekoll/usePolicyRate'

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

  const workspace = useMortgageWorkspace()
  const {
    state: { banks, catalogBanks, mortgages, parts, payments, valuations, periods, settings, loaded },
    selection: { activeMortgage, activeBank },
    feedback: { toast, undo, saved, showToast, flashSaved, showError: saveErr },
    actions: workspaceActions,
  } = workspace
  const { refresh, write, settings: settingsActions } = workspaceActions
  // After a failed read these are the copies saved here, and an empty one says
  // nothing. The loan lists fail together, but older versions of the app saved
  // them one by one; without its payments or rates a loan would look unpaid or free.
  const loansUnknown = useReadFailed('mortgage_loan_parts') && !(parts.length && payments.length && periods.length)
  const valuesUnknown = useReadFailed('mortgage_valuations') && !valuations.length
  const confirm = useConfirm()
  const [bridgePeriod, setBridgePeriod] = useState<BridgePeriod>('ytd')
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

  const today = todayISO()
  const policy = usePolicyRate(today)

  currencyState.current = settings.currency || 'SEK'

  useEffect(() => { document.title = (settings.property_name || t.toolName) + ' · Hemma·OS' }, [settings.property_name, t])
  useEffect(() => { savedScenarioRateRef.current = settings.what_if_rate_pct }, [settings.what_if_rate_pct])
  // Pull the household's shared-cost total from Hushållsbudget once, for the
  // rate what-if's "total per month" chips. Read-only: never writes the budget.
  useEffect(() => { let live = true; loadBudget().then(b => { if (live && b) setHouseholdCosts(computeBudget(b).costsJoint) }); return () => { live = false } }, [])
  // Collapse the ledger back to just the newest month whenever the part filter changes.
  useEffect(() => { setPayMonthsShown(1) }, [paymentFilter])

  // ── Derived data ───────────────────────────────────────────────────────────
  const figures = useMortgageFigures({ workspace, today, valuesUnknown, extraAmort, whatIfRate, householdCosts })
  const {
    activeViewParts, activeViewPayments, activeParts, activeAgreementParts, partNameById,
    loanGroups, hypRate, prognos, effectiveProfile, bankSuggestion, agreementCount, activeBankFit,
    canRevertBankChange, identityView, mappedSlot, ownerName,
  } = figures

  useEffect(() => {
    if (groupsSeeded.current || !loanGroups.length) return
    groupsSeeded.current = true
    setExpandedGroups(new Set(loanGroups.filter(g => g.is_catchall || g.expired).map(g => g.key)))
  }, [loanGroups])

  function toggleGroup(key: string) {
    setExpandedGroups(prev => { const s = new Set(prev); s.has(key) ? s.delete(key) : s.add(key); return s })
  }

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

  const [showFuture, setShowFuture] = useState(false)
  // Loan-part filter for the expected-charge block — only the parts that
  // actually have an upcoming charge appear as options (a part with nothing
  // pending would filter to an empty list).
  const [prognosFilter, setPrognosFilter] = useState<string>('all')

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
      await write(() => Store.saveSettings({ import_presets: { ...settings.import_presets, [sig]: mappingToNames(importCfg.parsed.headers, importCfg.mapping) } }))
      if (predictedIds.length) await write(() => Store.removePayments(predictedIds))
      adding = true
      const savedRows = await write(() => Store.addPayments(drafts))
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

  // ── Handlers ─────────────────────────────────────────────────────────────
  const openPart = (id: string | null) => setPartDlg({ open: true, id })
  const openValuation = (id: string | null) => setValDlg({ open: true, id })
  const openPayment = (id: string | null) => setPayDlg({ open: true, id })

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
  async function handleDeletePeriodFromDialog(id: string) {
    if (await handleDeletePeriod(id)) closePeriodDlg()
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
    const payment = payments.find(p => p.id === id)
    if (payment && cannotBeRestored(payment, parts)
      && !(await confirm({ title: c.deletePaymentTitle, message: t.page.cannotUndo }))) return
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
    try { const text = await file.text(); const added = await write(() => Store.importJSON(text)); await refresh(); flashSaved(); showToast(t.page.restored(Object.values(added).reduce((a, b) => a + b, 0))) }
    catch (err) { saveErr(err); await refresh() }
    e.target.value = ''
  }

  // ── Render ────────────────────────────────────────────────────────────────
  // While a modal dialog is open, nothing outside it can be used. These two stay
  // open after a delete, so the messages are shown inside them.
  const toastHost = partDlg.open ? 'part' : historyDlg ? 'history' : 'page'
  const toasts = (<>
    <div className={'bk-toast' + (toast.show ? ' show' : '')} role="status" aria-live="polite">{toast.msg}</div>
    <UndoToast open={undo.open} message={undo.message} onUndo={undo.undo} onHold={undo.hold} />
  </>)
  return (
    <div className={'bk-root panel-room' + (active ? ' vt-page' : '')}>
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

        <DashboardSection figures={figures} parts={parts} settings={settings} loaded={loaded} valuesUnknown={valuesUnknown}
          onOpenValuation={openValuation} onEnableTracking={handleEnableTracking} />

        {!valuesUnknown && <OwnershipChartSection figures={figures} valuations={valuations} onOpenValuation={openValuation} />}

        {!valuesUnknown && <InsightsSection figures={figures} parts={parts} payments={payments} valuations={valuations}
          settings={settings} activeMortgage={activeMortgage}
          bridgePeriod={bridgePeriod} setBridgePeriod={setBridgePeriod} onAskSurcharge={setSurchargeFor} />}

        {!policy.rateFailed && <PolicyRateSection rate={policy} reduceMotion={reduceMotion} />}

        <ProjectionSection figures={figures} parts={parts} valuations={valuations} settings={settings}
          extraAmort={extraAmort} setExtraAmort={setExtraAmort} setWhatIfRate={setWhatIfRate} whatIfRateRef={whatIfRateRef}
          scenarioRateError={scenarioRateError} setScenarioRateError={setScenarioRateError}
          commitScenarioRate={commitScenarioRate} adjustScenarioRate={adjustScenarioRate} />

        <ImportSection figures={figures} parts={parts} importCfg={importCfg} setImportCfg={setImportCfg}
          isDragging={isDragging} setIsDragging={setIsDragging} fileInputRef={fileInputRef}
          onFiles={handleFiles} onSwitchSheet={switchSheet} onReTriage={reTriage}
          onChooseOther={() => { readSeq.current++; setImportCfg(null); if (fileInputRef.current) fileInputRef.current.value = '' }}
          onCancel={() => { setImportCfg(null); if (fileInputRef.current) fileInputRef.current.value = '' }}
          onConfirm={confirmImport} onOpenPart={openPart} />

        <AgreementSection figures={figures} parts={parts} payments={payments} periods={periods}
          activeMortgage={activeMortgage} activeBank={activeBank} reduceMotion={reduceMotion}
          expandedGroups={expandedGroups} toggleGroup={toggleGroup}
          kommandeOpen={kommandeOpen} setKommandeOpen={setKommandeOpen}
          avslutadeOpen={avslutadeOpen} setAvslutadeOpen={setAvslutadeOpen}
          onOpenPart={openPart} onDeletePart={handleDeletePart}
          onNewRate={partId => setPeriodDlg({ open: true, partId, id: null })} onEditPeriod={handleEditPeriod}
          onOpenProfile={() => setProfileDlg(true)} onOpenSurcharge={setSurchargeFor}
          onChangeBank={() => setChangeDlg(true)} onOpenHistory={() => setHistoryDlg(true)} />

        <ValuationsSection valuations={valuations} loaded={loaded} valuesUnknown={valuesUnknown}
          onOpenValuation={openValuation} onDeleteValuation={handleDeleteVal} />

        {/* ── Payments: one card, led by the charges the rows come from ── */}
        <section className="card">
          <NextChargeSection figures={figures} showFuture={showFuture} setShowFuture={setShowFuture}
            prognosFilter={prognosFilter} setPrognosFilter={setPrognosFilter} onApprove={handleLogPredicted} />
          <PaymentsSection figures={figures} parts={parts} payments={payments} settings={settings} reduceMotion={reduceMotion}
            paymentFilter={paymentFilter} setPaymentFilter={setPaymentFilter}
            payMonthsShown={payMonthsShown} setPayMonthsShown={setPayMonthsShown}
            expandedPays={expandedPays} toggleExpandPay={toggleExpandPay}
            onOpenPayment={openPayment} onCopyPayment={source => setCopyDlg({ open: true, source })}
            onDeletePayment={handleDeletePay} onClearPayments={clearPayments} />
        </section>

        <DownPaymentsSection figures={figures} onShowPayments={openPayments}
          onOpenPayment={openPayment} onDeletePayment={handleDeletePay} />

        <ExtraAmortisationsSection figures={figures} settings={settings} onShowPayments={openPayments}
          onOpenPayment={openPayment} onDeletePayment={handleDeletePay} />

        </>)}

      </main>

      {/* ── Dialogs ── */}
      <PartDialog open={partDlg.open} id={partDlg.id} parts={parts} periods={periods} payments={payments}
        onSave={handleSavePart} onDelete={handleDeletePart} onClose={() => setPartDlg({ open: false, id: null })}
        onEditPeriod={handleEditPeriod} onDeletePeriod={handleDeletePeriod}
        toasts={toastHost === 'part' && toasts} />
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
        onClose={() => setHistoryDlg(false)} toasts={toastHost === 'history' && toasts} />

      {toastHost === 'page' && toasts}
    </div>
  )
}
