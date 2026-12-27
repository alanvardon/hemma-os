import { useEffect, useLayoutEffect, useRef, useState, type ComponentProps } from 'react'
import { useReducedMotion } from 'motion/react'
import { FileUp, House, Percent, Plus, ReceiptText, Settings2, SlidersHorizontal, Trash2, Undo2 } from 'lucide-react'
import { useLocation, useNavigate } from 'react-router-dom'
import type { MenuEntry } from '../components/ActionMenu'
import ReadFailed from '../components/ReadFailed'
import { useReadFailed } from '../components/useReadFailed'
import { SHEET_QUERY } from '../components/sheetQuery'
import ToolBar, { type ToolBarTab } from '../components/ToolBar'
import UndoToast from '../components/UndoToast'
import { openHouseholdDialog } from '../components/HouseholdMenu'
import { useConfirm } from '../components/useConfirm'
import { useDisplayMenu } from '../components/useDisplayMenu'
import { shortcutLabel } from '../lib/shortcut'
import { useToolPageActive } from '../lib/toolTransition'
import { useMedia } from '../lib/useMedia'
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
import ImportSection from './bolanekoll/sections/ImportSection'
import PolicyRateSection from './bolanekoll/sections/PolicyRateSection'
import ExplainPanel, { type Explained } from './bolanekoll/views/ExplainPanel'
import LoanRatesView from './bolanekoll/views/LoanRatesView'
import OverviewView from './bolanekoll/views/OverviewView'
import PaymentsView from './bolanekoll/views/PaymentsView'
import WhatIfView from './bolanekoll/views/WhatIfView'
import { parseScenarioRate } from './bolanekoll/format'
import { interestIn, type BridgePeriod } from './bolanekoll/growth'
import { fmtMoney, currencyState, type TriageRow, type ImportCfg } from './bolanekoll/shared'
import { useLang, useMessages } from '../components/LanguageProvider'
import { m as bk, readErrorText } from './bolanekoll/messages'
import { useFileDrop } from './bolanekoll/useFileDrop'
import { useLedgerView } from './bolanekoll/useLedgerView'
import { useMortgageFigures } from './bolanekoll/useMortgageFigures'
import { useMortgageWorkspace } from './bolanekoll/useMortgageWorkspace'
import { useNoticeHeight } from './bolanekoll/useNoticeHeight'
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

const VIEWS = ['overview', 'payments', 'loan', 'whatif'] as const
type View = typeof VIEWS[number]

export default function Bolanekoll() {
  const active = useToolPageActive('/bolanekoll')
  const t = useMessages(bk)
  const { lang } = useLang()
  const c = t.common
  useLayoutEffect(() => { document.documentElement.classList.remove('calc-layout') }, [])
  useNoticeHeight()
  const displayMenu = useDisplayMenu()
  const sheet = useMedia(SHEET_QUERY)

  // The view is in the address (D6): it survives a reload, and Back leaves the tool.
  // Not useSearchParams: no other page needs it, and it would be added to the
  // JavaScript that Home waits for (e2e/route-pages.spec.ts).
  const { search } = useLocation()
  const navigate = useNavigate()
  const asked = new URLSearchParams(search).get('view')
  const view: View = VIEWS.find(v => v === asked) ?? 'overview'
  const addressOf = (v: View) => {
    const next = new URLSearchParams(search)
    if (v === 'overview') next.delete('view')
    else next.set('view', v)
    return next.toString()
  }
  const showView = (v: View) => { if (v !== view) navigate({ search: addressOf(v) }, { replace: true }) }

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
  const ledgerView = useLedgerView()
  const [isDragging, setIsDragging] = useState(false)
  // Whether the import is on the page: with a file to review, or waiting for one.
  const [importOpen, setImportOpen] = useState(false)
  const [importCfg, setImportCfg] = useState<ImportCfg | null>(null)
  const importNow = useRef(importCfg)
  useEffect(() => { importNow.current = importCfg })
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
  const [payDlg, setPayDlg] = useState<{ open: boolean; id: string | null; preset?: ComponentProps<typeof PaymentDialog>['preset'] }>({ open: false, id: null })
  const [copyDlg, setCopyDlg] = useState<{ open: boolean; source: Payment | null }>({ open: false, source: null })
  const [closedOpen, setClosedOpen] = useState(false)
  const [explained, setExplained] = useState<{ open: boolean; what: Explained | null }>({ open: false, what: null })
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
  // ── Derived data ───────────────────────────────────────────────────────────
  const figures = useMortgageFigures({ workspace, today, valuesUnknown, extraAmort, whatIfRate, householdCosts })
  const {
    activeViewParts, activeViewPayments, activeParts, activeAgreementParts, partNameById,
    estimatedPaymentIds, hypRate, prognos, effectiveProfile, bankSuggestion, agreementCount, activeBankFit,
    canRevertBankChange, identityView, mappedSlot, ownerName,
  } = figures

  // A part that has been closed or deleted can no longer be chosen.
  const ledger = activeParts.some(p => p.id === ledgerView.part) ? ledgerView : { ...ledgerView, part: 'all' }
  const interest = interestIn(bridgePeriod, payments, today)
  const hasLoan = !loansUnknown && parts.length > 0

  // ── Moving between the views ───────────────────────────────────────────────
  const main = useRef<HTMLElement>(null)
  const shownView = useRef(view)
  /** A section to go to once its view is there. */
  const [goTo, setGoTo] = useState<string | null>(null)
  useEffect(() => {
    const changed = shownView.current !== view
    shownView.current = view
    if (changed) setExplained(e => (e.open ? { ...e, open: false } : e))
    const target = goTo && document.getElementById(goTo)
    // Not there: its view is still on its way.
    if (goTo && (target || changed)) setGoTo(null)
    if (target) {
      target.scrollIntoView({ behavior: changed || reduceMotion ? 'auto' : 'smooth', block: 'start' })
      target.focus({ preventScroll: true })
      return
    }
    if (!changed) return
    window.scrollTo(0, 0)
    // A tab keeps the focus. A button in the old view is gone, and took it along.
    if (!document.activeElement || document.activeElement === document.body) main.current?.focus({ preventScroll: true })
  }, [view, goTo, reduceMotion])

  const explain = (what: Explained) => setExplained({ open: true, what })
  const closeExplained = () => setExplained(e => ({ ...e, open: false }))
  /** One panel or dialog at a time: what an explanation leads to takes its place. */
  const instead = <A extends unknown[]>(open: (...args: A) => void) => (...args: A) => { closeExplained(); open(...args) }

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
    // Files dropped during a review wait for their turn.
    if (importNow.current) {
      setImportCfg(p => (p ? { ...p, queue: [...p.queue, ...arr] } : p))
      showToast(t.imp.queued(arr.length))
      showView('payments')
      return
    }
    const seq = ++readSeq.current
    try {
      const cfg = await loadFile(arr[0])
      if (seq !== readSeq.current) return
      setImportCfg({ ...cfg, queue: arr.slice(1), qIdx: 0 })
      openImport()
    } catch (err) {
      if (seq === readSeq.current) failRead(err)
    }
  }
  function openImport() {
    setImportOpen(true)
    showView('payments')
    setGoTo('import')
  }
  function closeImport() {
    setImportOpen(false)
    setImportCfg(null)
    if (fileInputRef.current) fileInputRef.current.value = ''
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
    const queue = importNow.current?.queue ?? []
    if (queue.length) {
      const seq = ++readSeq.current
      try {
        const cfg = await loadFile(queue[0])
        if (seq === readSeq.current) setImportCfg({ ...cfg, queue: importNow.current?.queue.slice(1) ?? [], qIdx: importCfg.qIdx + 1 })
      } catch (err) { if (seq === readSeq.current) failRead(err) }
    } else closeImport()
  }

  const dropping = useFileDrop(hasLoan, handleFiles)

  // ── Handlers ─────────────────────────────────────────────────────────────
  const openPart = (id: string | null) => setPartDlg({ open: true, id })
  const openValuation = (id: string | null) => setValDlg({ open: true, id })
  const openPayment = (id: string | null) => setPayDlg({ open: true, id })
  /** From the ledger, a new payment starts as what the list is filtered on. */
  const addToLedger = () => setPayDlg({
    open: true, id: null,
    preset: {
      entryType: ledger.kind === 'down' ? 'down_payment' : ledger.kind === 'extra' ? 'extra_amortization' : 'payment',
      partId: ledger.part === 'all' ? null : ledger.part,
    },
  })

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

  /** The payments whose interest is missing, folded out. */
  function showEstimated() {
    ledger.showMonths([...new Set(payments.filter(p => estimatedPaymentIds.has(p.id)).map(p => monthKey(p.date)).filter(Boolean))])
    showView('payments')
    setGoTo('betalningar')
  }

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

  async function approve(entries: typeof figures.pendingEntries) {
    if (!(await workspaceActions.payments.logPredicted(entries))) return
    // The part has nothing left for that month: its panel would go on to the next
    // one, and the same button would approve that too.
    const last = figures.pendingEntries.every(e => entries.includes(e) || e.charge.loan_part_id !== entries[0].charge.loan_part_id)
    if (last) setExplained(e => (e.what?.what === 'charge' && e.open ? { ...e, open: false } : e))
  }

  const clearScope = ledger.part === 'all' ? activeViewPayments : activeViewPayments.filter(p => p.loan_part_id === ledger.part)
  async function clearPayments() {
    if (!clearScope.length) return
    if (!(await confirm({
      title: t.page.clearTitle(clearScope.length),
      message: t.page.cannotUndo,
      lines: [
        ledger.part === 'all' ? t.menu.deleteAllScope : t.menu.deletePartScope(partNameById(ledger.part)),
        ...(ledger.kind === 'all' ? [] : [t.menu.deleteHidden]),
        ...(ledger.part === 'all' && activeViewPayments.length < payments.length ? [t.menu.deleteOld] : []),
      ],
    }))) return
    await workspaceActions.payments.clear(clearScope)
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
  // open after a delete, and on a phone the explanation after an approval, so the
  // messages are shown inside them.
  const toastHost = partDlg.open ? 'part' : historyDlg ? 'history' : explained.open && sheet ? 'explained' : 'page'
  const toasts = (<>
    <div className={'bk-toast' + (toast.show ? ' show' : '')} role="status" aria-live="polite">{toast.msg}</div>
    <UndoToast open={undo.open} message={undo.message} onUndo={undo.undo} onHold={undo.hold} />
  </>)
  const tabs: ToolBarTab[] = !hasLoan ? [] : [
    { id: 'overview', label: t.views.overview, icon: House, to: { search: addressOf('overview') } },
    { id: 'payments', label: t.views.payments, icon: ReceiptText, to: { search: addressOf('payments') }, note: importCfg ? t.views.importOpen : undefined },
    { id: 'loan', label: t.views.loan, icon: Percent, to: { search: addressOf('loan') } },
    { id: 'whatif', label: t.views.whatif, icon: SlidersHorizontal, to: { search: addressOf('whatif') } },
  ]
  const add: MenuEntry[] = !hasLoan ? [] : [
    { id: 'import', label: t.menu.import, hint: t.menu.importHint, icon: FileUp, onSelect: openImport },
    'separator',
    { id: 'payment', label: t.menu.payment, icon: Plus, onSelect: () => (view === 'payments' ? addToLedger() : openPayment(null)) },
    { id: 'value', label: t.menu.value, icon: House, onSelect: () => openValuation(null) },
    { id: 'part', label: t.menu.part, icon: Percent, onSelect: () => openPart(null) },
  ]
  const more: MenuEntry[] = [
    { id: 'undo', label: t.menu.undo, hint: undo.canUndo ? undo.message : undefined, icon: Undo2, shortcut: shortcutLabel('Z'), disabled: !undo.canUndo, onSelect: () => void undo.undo() },
    'separator',
    ...displayMenu,
    { id: 'settings', label: t.settings, icon: Settings2, onSelect: () => setSettingsDlg(true) },
    ...(hasLoan && view === 'payments' ? ['separator', {
      id: 'delete-all', danger: true, icon: Trash2, disabled: !clearScope.length, onSelect: () => void clearPayments(),
      label: ledger.part === 'all' ? t.menu.deleteAll : t.menu.deletePart(partNameById(ledger.part)),
    }] satisfies MenuEntry[] : []),
  ]
  return (
    <div className={'bk-root panel-room' + (active ? ' vt-page' : '')}>
      <ToolBar path="/bolanekoll" title={settings.property_name || t.toolName} tabs={tabs} current={view}
        add={add} more={more} saveVisible={saved} />

      <main className="views" ref={main} tabIndex={-1} aria-label={hasLoan ? t.views[view] : undefined}>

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

        {view === 'overview' && (
          <OverviewView figures={figures} parts={parts} payments={payments} periods={periods} valuations={valuations} policy={policy}
            hasAgreement={!!activeMortgage} loaded={loaded} valuesUnknown={valuesUnknown}
            bridgePeriod={bridgePeriod} setBridgePeriod={setBridgePeriod} interest={interest}
            onExplain={what => explain({ what })} onOpenValuation={openValuation} onOpenPart={openPart}
            onShowEstimated={showEstimated} onShowRates={() => showView('loan')} onApprove={approve} />
        )}
        {view === 'payments' && (
          <PaymentsView figures={figures} settings={settings} ledger={ledger}
            importSection={(importOpen || importCfg) && (
              <ImportSection figures={figures} importCfg={importCfg} setImportCfg={setImportCfg}
                isDragging={isDragging} setIsDragging={setIsDragging} fileInputRef={fileInputRef}
                onFiles={handleFiles} onSwitchSheet={switchSheet} onReTriage={reTriage}
                onChooseOther={() => { readSeq.current++; setImportCfg(null); if (fileInputRef.current) fileInputRef.current.value = '' }}
                onCancel={closeImport} onConfirm={confirmImport} />
            )}
            onApprove={approve} onExplainPart={partId => explain({ what: 'charge', partId })}
            onOpenPayment={openPayment} onAdd={addToLedger} onImport={openImport} />
        )}
        {view === 'loan' && (
          <LoanRatesView figures={figures} payments={payments} periods={periods} valuations={valuations}
            activeMortgage={activeMortgage} activeBank={activeBank} loaded={loaded} valuesUnknown={valuesUnknown}
            closedOpen={closedOpen} setClosedOpen={setClosedOpen}
            policySection={!policy.rateFailed && <PolicyRateSection rate={policy} reduceMotion={reduceMotion} />}
            onExplainPart={partId => explain({ what: 'part', partId })} onOpenPart={openPart}
            onNewRate={partId => handleEditPeriod(partId, null)} onEditPeriod={handleEditPeriod}
            onOpenProfile={() => setProfileDlg(true)} onOpenSurcharge={setSurchargeFor}
            onChangeBank={() => setChangeDlg(true)} onOpenHistory={() => setHistoryDlg(true)} onOpenValuation={openValuation} />
        )}
        {view === 'whatif' && (
          <WhatIfView figures={figures} parts={parts} valuations={valuations} settings={settings}
            extraAmort={extraAmort} setExtraAmort={setExtraAmort} setWhatIfRate={setWhatIfRate} whatIfRateRef={whatIfRateRef}
            scenarioRateError={scenarioRateError} setScenarioRateError={setScenarioRateError}
            commitScenarioRate={commitScenarioRate} adjustScenarioRate={adjustScenarioRate} />
        )}

        </>)}

      </main>

      {dropping && <div className="drop-veil" aria-hidden="true"><p>{t.views.dropHere}</p></div>}

      {/* ── Dialogs ── */}
      {/* First, so that focus is back on the page before what it leads to opens. */}
      <ExplainPanel open={explained.open} explained={explained.what} onClose={closeExplained}
        figures={figures} payments={payments} periods={periods} valuations={valuations} settings={settings}
        activeMortgage={activeMortgage} bridgePeriod={bridgePeriod} interest={interest}
        onEnableTracking={handleEnableTracking} onAskSurcharge={instead(setSurchargeFor)} onApprove={approve}
        onEditPart={instead(openPart)} onNewRate={instead(partId => handleEditPeriod(partId, null))} onOpenValuation={instead(openValuation)}
        toasts={toastHost === 'explained' && toasts} />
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
        preset={payDlg.preset} onSave={handleSavePay} onDelete={handleDeletePay} onClose={() => setPayDlg({ open: false, id: null })}
        onCopy={source => { setPayDlg({ open: false, id: null }); setCopyDlg({ open: true, source }) }} />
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
