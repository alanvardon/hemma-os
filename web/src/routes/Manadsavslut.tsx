import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { AnimatePresence, motion, useReducedMotion } from 'motion/react'
import { ChevronRight, Clock, EllipsisVertical, Lock, Pencil, Settings2, ShoppingCart, TriangleAlert, X } from 'lucide-react'
import { DropdownMenu } from 'radix-ui'
import { useToolPageActive } from '../lib/toolTransition'
import {
  defaultSettings, otherPerson, parseCsv, autoMapColumns,
  computeOwed, personalSums, classifyToItemFields, makeItem, netBalance,
  monthKey, monthLabel, triageMonthKeys, defaultTriageMonth, stockholmTodayISO, buildTreatmentHistory,
  spendByCategory, grocerySpendByMonth, fillMonthGaps,
} from '../lib/manadsavslut'
import type { Item, Payment, MonthEndSettings, Person, Treatment, ColMapping, TreatmentHistory } from '../lib/manadsavslut'
import * as Store from '../lib/manadsavslut-store'
import { todayISO } from '../lib/date'
import Segmented from '../components/Segmented'
import Collapse from '../components/Collapse'
import FileDropzone from '../components/FileDropzone'
import GroceryTrendChart from '../components/charts/GroceryTrendChart'
import Icon from '../components/Icon'
import PageHeader from '../components/PageHeader'
import ReadFailed from '../components/ReadFailed'
import { useReadFailed } from '../components/useReadFailed'
import ThemeToggle from '../components/ThemeToggle'
import { usePersonNames } from '../components/usePersonNames'
import { usePersonIdentity } from '../components/usePersonIdentity'
import { openHouseholdDialog } from '../components/HouseholdMenu'
import { useSaveFlash } from '../components/useSaveFlash'
import { useToast } from '../components/useToast'
import { useConfirm } from '../components/useConfirm'
import { useSecondFactor } from '../components/useSecondFactor'
import { normalizeMonthEndItemDate } from '../lib/persistence-schema'
import { IMPORT_ACCEPT, readTabular, type TabularResult } from '../lib/tabular'
import { importSource } from '../lib/import-source'
import { useLang, useMessages } from '../components/LanguageProvider'
import { m as sharedM } from '../components/messages'
import { saveErrorText } from './bolanekoll/messages'
import { isQueued, PersistenceError } from '../lib/persistence-error'
import { m, NO_DESCRIPTION, readErrorText } from './manadsavslut/messages'
import ItemDialog from './manadsavslut/ItemDialog'
import AutoHeight from './manadsavslut/AutoHeight'
import SettleDialog from './manadsavslut/SettleDialog'
import SettingsDialog from './manadsavslut/SettingsDialog'
import BankConnectionsDialog from './manadsavslut/BankConnectionsDialog'
import { bankErrorMessage } from './manadsavslut/bankCopy'
import * as Bank from '../lib/bank-feed-store'
import { subscribeBankNotice, takeBankNotice } from '../lib/bank-callback'
import { consentStatus, formatConsentDate } from '../lib/bank-consent'
import { renewBankLink } from './manadsavslut/renewBank'
import { fmtMoney, M, clean, cellAt, deriveTriage, deriveBankTriage, startingClass, rebaseTriageRow, currencyState, type TriageRow, type ImportCfg, type BankImportCfg, type BankTriageRow } from './manadsavslut/shared'

function canonicalImportDate(row: string[], mapping: ColMapping): string | null {
  const parsed = normalizeMonthEndItemDate(clean(cellAt(row, mapping.date_purchased)))
  return parsed.ok ? parsed.value : null
}

// How well a candidate row reads as a statement header (plan 129): the number
// of columns autoMapColumns recognises. Three mappable columns, so the reader's
// threshold of 2 means at least "date + amount" — the minimum that makes an
// import meaningful. Only the xlsx branch uses it; CSV's header stays row 0.
function scoreHeaderRow(headers: string[]): number {
  const m = autoMapColumns(headers)
  return [m.date_purchased, m.description, m.enter_amount].filter(v => v != null).length
}

// ── Main component ─────────────────────────────────────────────────────────

export default function Manadsavslut() {
  const { lang } = useLang()
  const t = useMessages(m)
  const self = useMessages(sharedM).householdPeople.self
  const monthText = (mk: string) => (mk === '' ? t.noDate : monthLabel(mk, lang))
  const active = useToolPageActive('/manadsavslut')
  const reduceMotion = useReducedMotion()
  useLayoutEffect(() => { document.documentElement.classList.remove('calc-layout') }, [])

  const [items, setItems] = useState<Item[]>(() => Store.cachedSnapshot().items)
  const [payments, setPayments] = useState<Payment[]>([])
  const [settings, setSettings] = useState<MonthEndSettings>(defaultSettings())
  const [itemRead, setItemRead] = useState<Store.MonthEndItemReadResult | null>(null)
  const [itemsLoading, setItemsLoading] = useState(true)

  const { toast, showToast } = useToast()
  const confirm = useConfirm()
  // Bank purchases can need a code from the authenticator app (plan 170).
  const withSecondFactor = useSecondFactor()
  const { saveVisible: saved, flashSaved } = useSaveFlash()

  const [defaultClass, setDefaultClass] = useState<Treatment>('split')
  const [currentFilter, setCurrentFilter] = useState<'open' | 'pending' | 'all' | 'a' | 'b'>('open')
  const [insightsPeriod, setInsightsPeriod] = useState<'month' | '3m' | 'all'>('all')
  const [openSettlements, setOpenSettlements] = useState<Set<string>>(new Set())
  const [openCarveouts, setOpenCarveouts] = useState<Set<string>>(new Set())
  function toggleSettlement(id: string) {
    setOpenSettlements(prev => { const s = new Set(prev); s.has(id) ? s.delete(id) : s.add(id); return s })
  }
  function toggleCarveout(id: string) {
    setOpenCarveouts(prev => { const s = new Set(prev); s.has(id) ? s.delete(id) : s.add(id); return s })
  }

  const [isDragging, setIsDragging] = useState(false)
  const [importCfg, setImportCfg] = useState<ImportCfg | null>(null)
  // null = the owner has not chosen: follow the default (previous month, else all).
  const [monthChoice, setMonthChoice] = useState<string | null>(null)
  const fileInputRef = useRef<HTMLInputElement>(null)
  // Treatment history behind the open import's suggestions, kept so a column or
  // card change re-suggests without another read.
  const historyRef = useRef<TreatmentHistory>(new Map())
  // Bumped per read, so a slow earlier read (e.g. a sheet switch) can never
  // overwrite a later one or reopen an import the owner already cancelled.
  const readSeq = useRef(0)

  const [itemDlg, setItemDlg] = useState<{ open: boolean; id: string | null }>({ open: false, id: null })
  const [settleDlg, setSettleDlg] = useState(false)
  const [settingsDlg, setSettingsDlg] = useState(false)

  // Plan 169 bank feed. Accounts are household-visible; the inbox is per user,
  // so only the caller's own accounts can be fetched. A failed account read
  // only hides the optional "Hämta nya transaktioner" button — CSV import and
  // everything else are unaffected.
  const [bankAccounts, setBankAccounts] = useState<Bank.BankAccount[]>([])
  const [myUserId, setMyUserId] = useState<string | null>(null)
  const [bankBusy, setBankBusy] = useState(false)
  const [bankNotices, setBankNotices] = useState<{ accountId: string; name: string; error: Bank.SyncAccountError }[]>([])
  const [bankDlg, setBankDlg] = useState<{ open: boolean; renewFor: Person | null }>({ open: false, renewFor: null })
  const ownBankAccounts = useMemo(() => bankAccounts.filter(a => a.user_id === myUserId), [bankAccounts, myUserId])
  const loadBankAccounts = useCallback(async () => {
    try {
      const [accounts, uid] = await Promise.all([Bank.listBankAccounts(), Bank.currentUserId()])
      setBankAccounts(accounts); setMyUserId(uid)
    } catch { setBankAccounts([]) }
  }, [])
  useEffect(() => { void loadBankAccounts() }, [loadBankAccounts])
  // The caller's own accounts whose consent expires within 14 days (or has
  // expired), unless a sync notice already covers the account.
  const expiringBankAccounts = useMemo(() => {
    const now = Date.now()
    return ownBankAccounts.filter(a => consentStatus(a.consent_valid_until, now).warn && !bankNotices.some(n => n.accountId === a.id))
  }, [ownBankAccounts, bankNotices])
  const [renewingBank, setRenewingBank] = useState<string | null>(null)
  // One click to BankID with the account's bank; the manual picker only when
  // the bank is unknown.
  async function renewBank(accountId: string) {
    const account = bankAccounts.find(a => a.id === accountId)
    if (renewingBank) return
    if (!account) { setBankDlg({ open: true, renewFor: null }); return }
    setRenewingBank(accountId)
    try {
      const renewed = await withSecondFactor(() => renewBankLink(account))
      if (renewed.done && renewed.value) return
      if (renewed.done) setBankDlg({ open: true, renewFor: account.fronted_by })
    } catch (err) {
      showToast(bankErrorMessage(err, t))
    }
    setRenewingBank(null)
  }

  currencyState.current = settings.currency || 'SEK'
  // Plan 111: when Månadsavslut's A/B slots are bound to the household's canonical
  // people, those names display live and the signed-in slot is marked "Du". A/B
  // attribution and transfer direction never change. Unmapped/unbound = legacy
  // names, no Du.
  const identityView = usePersonIdentity()
  const maSelf = identityView.myToolSlot('manadsavslut')
  const canonA = identityView.personFor('manadsavslut', 'a')?.display_name
  const canonB = identityView.personFor('manadsavslut', 'b')?.display_name
  const toolBound = !!canonA && !!canonB
  const { a: aName, b: bName, nameOf } = usePersonNames(canonA ?? settings.person_a_name, canonB ?? settings.person_b_name)
  // Dense audit/selector form: "Alex (du)" only for the signed-in bound slot.
  const duName = (p: Person | null | undefined) => (maSelf && p === maSelf ? self(nameOf(p)) : nameOf(p))
  const displayNames = { a: aName, b: bName }


  const refresh = useCallback(async () => {
    setItemsLoading(true)
    try {
      const [read, pays, sett] = await Promise.all([Store.listItemsDetailed(), Store.listPayments(), Store.getSettings()])
      setItemRead(read); setItems(read.rows); setPayments(pays); setSettings(sett); setDefaultClass(sett.default_split ? 'split' : 'full')
    } finally {
      setItemsLoading(false)
    }
  }, [])
  useEffect(() => { refresh() }, [refresh])
  // Result of the bank-link redirect (handled in the app shell): show it once,
  // whether this page mounted before or after the result arrived.
  useEffect(() => {
    const show = () => { const m = takeBankNotice(); if (m) { showToast(m); void loadBankAccounts() } }
    show()
    return subscribeBankNotice(show)
  }, [showToast, loadBankAccounts])
  useEffect(() => { document.title = t.docTitle(t.toolName) }, [t])

  // ── Import ───────────────────────────────────────────────────────────────
  // `sheet` re-reads a multi-sheet workbook on the chosen sheet; CSV goes
  // through readTabular's CSV branch, which is exactly parseCsv(await file.text()).
  async function handleFile(file: File, sheet?: string) {
    if (!file) return
    const seq = ++readSeq.current
    let parsed: TabularResult
    try {
      parsed = await readTabular(file, { parseCsvText: text => parseCsv(text), scoreHeaderRow, sheet })
    } catch (err) {
      if (seq !== readSeq.current) return
      // No half-open config: a failed read closes any import in progress and
      // clears the picker so the same file can be chosen again.
      cancelImport()
      showToast(readErrorText(err, lang, t))
      return
    }
    if (seq !== readSeq.current) return
    if (!parsed.headers.length || !parsed.rows.length) { showToast(t.imp.noRows); return }
    const history = await loadTreatmentHistory()
    if (seq !== readSeq.current) return
    historyRef.current = history
    const mapping = autoMapColumns(parsed.headers)
    // Switching sheet keeps the card the owner already picked.
    const frontedBy: Person = sheet !== undefined && importCfg?.origin === 'file' ? importCfg.frontedBy : 'a'
    const derived = deriveTriage(parsed, mapping, frontedBy, items, history)
    const triage: TriageRow[] = derived.map(d => ({ ...d, classification: startingClass(d, defaultClass) }))
    setImportCfg({ origin: 'file', file, parsed, mapping, frontedBy, triage })
  }
  function reDerive(next: { mapping?: ColMapping; frontedBy?: Person }) {
    setImportCfg(cfg => {
      if (!cfg || cfg.origin !== 'file') return cfg
      const mapping = next.mapping ?? cfg.mapping
      const frontedBy = next.frontedBy ?? cfg.frontedBy
      const derived = deriveTriage(cfg.parsed, mapping, frontedBy, items, historyRef.current)
      return { ...cfg, mapping, frontedBy, triage: cfg.triage.map((t, i) => rebaseTriageRow(t, derived[i], defaultClass)) }
    })
  }
  // Suggestions learn from every saved item, plus this user's skipped bank rows.
  // Those are only a hint, so a failed read falls back to item history alone. The
  // same goes for a read that needs a code: a hint is not worth asking for one.
  async function loadTreatmentHistory(): Promise<TreatmentHistory> {
    const dismissed = ownBankAccounts.length ? await Bank.listDismissedInbox().catch(() => []) : []
    return buildTreatmentHistory(items, dismissed)
  }
  // Month filter: the date each triage row is shown under ('' = no valid date).
  const rowDates: string[] = importCfg
    ? (importCfg.origin === 'bank'
        ? importCfg.rows.map(r => r.date_purchased)
        : importCfg.parsed.rows.map(r => canonicalImportDate(r, importCfg.mapping) ?? ''))
    : []
  const triageMonths = useMemo(() => triageMonthKeys(rowDates), [rowDates.join('|')]) // eslint-disable-line react-hooks/exhaustive-deps
  const monthFilter = monthChoice !== null && (monthChoice === 'all' || triageMonths.includes(monthChoice))
    ? monthChoice : defaultTriageMonth(triageMonths, stockholmTodayISO())
  // Rows with an invalid date only show under "Alla månader".
  const rowVisible = (i: number) => monthFilter === 'all' || monthKey(rowDates[i]) === monthFilter
  const hiddenCount = importCfg ? importCfg.triage.reduce((n, _, i) => n + (rowVisible(i) ? 0 : 1), 0) : 0
  const visibleCount = importCfg ? importCfg.triage.length - hiddenCount : 0

  function setAllClass(c: Treatment) { setImportCfg(cfg => cfg ? { ...cfg, triage: cfg.triage.map((t, i) => rowVisible(i) ? { ...t, classification: c } : t) } : cfg) }
  function cancelImport() { readSeq.current++; setImportCfg(null); setMonthChoice(null); if (fileInputRef.current) fileInputRef.current.value = '' }

  const triageSummary = useMemo(() => {
    if (!importCfg) return ''
    let add = 0, excl = 0, refundIncl = 0, invalidAmount = 0, invalidDate = 0, dup = 0, pend = 0
    importCfg.triage.forEach((t, index) => {
      if (!rowVisible(index)) return
      if (importCfg.origin === 'file' && canonicalImportDate(importCfg.parsed.rows[index], importCfg.mapping) === null) { invalidDate++; return }
      if (t.kind === 'noamount') { invalidAmount++; return }
      if (t.classification === 'exclude') { excl++; return }
      add++; if (t.classification === 'pending') pend++; if (t.kind === 'refund') refundIncl++; if (t.duplicate) dup++
    })
    const parts = [t.imp.summary.add(add)]
    if (refundIncl) parts.push(t.imp.summary.refunds(refundIncl))
    if (pend) parts.push(t.imp.summary.askLater(pend))
    if (dup) parts.push(t.imp.summary.duplicates(dup))
    if (excl) parts.push(t.imp.summary.excluded(excl))
    if (invalidAmount) parts.push(t.imp.summary.noAmount(invalidAmount))
    if (invalidDate) parts.push(t.imp.summary.invalidDate(invalidDate))
    if (importCfg.origin === 'bank' && importCfg.skipped) parts.push(t.imp.summary.unreadable(importCfg.skipped))
    return parts.join(' · ')
  }, [importCfg, monthFilter, t]) // eslint-disable-line react-hooks/exhaustive-deps
  const addCount = importCfg ? importCfg.triage.filter((t, index) =>
    rowVisible(index) && (t.kind === 'charge' || t.kind === 'refund')
    && t.classification !== 'exclude'
    && (importCfg.origin === 'bank' || canonicalImportDate(importCfg.parsed.rows[index], importCfg.mapping) !== null),
  ).length : 0
  const fileCfg = importCfg?.origin === 'file' ? importCfg : null
  const bankCfg = importCfg?.origin === 'bank' ? importCfg : null

  async function confirmImport() {
    if (!importCfg) return
    if (importCfg.origin === 'bank') { await confirmBankImport(importCfg); return }
    if (importCfg.mapping.enter_amount == null) { showToast(t.imp.pickAmount); return }
    const drafts: Omit<Item, 'id' | 'created_at'>[] = []
    importCfg.parsed.rows.forEach((row, i) => {
      // Rows hidden by the month filter are not imported.
      if (!rowVisible(i)) return
      const t = importCfg.triage[i]
      if (t.kind !== 'charge' && t.kind !== 'refund') return
      const fields = classifyToItemFields(t.classification, importCfg.frontedBy)
      if (!fields) return
      const date = canonicalImportDate(row, importCfg.mapping)
      if (date === null) return
      drafts.push(makeItem({
        date_purchased: date,
        description: clean(cellAt(row, importCfg.mapping.description)) || NO_DESCRIPTION,
        enter_amount: t.charge, split: fields.split, pending: fields.pending, fronted_by: importCfg.frontedBy, owed_by: fields.owed_by, source: importSource(importCfg.file.name, importCfg.parsed),
      }))
    })
    if (!drafts.length) { showToast(t.imp.nothingSelected); return }
    try {
      const savedRows = await Store.addItems(drafts)
      cancelImport(); await refresh(); flashSaved()
      showToast(t.imp.added(savedRows.length))
    } catch (err) { await importFailed(err) }
  }

  // The rows can be queued on this device all the same: then they are shown, and
  // the triage closes, because adding them once more would save them twice.
  async function importFailed(err: unknown) {
    saveErr(err)
    if (isQueued(err)) cancelImport()
    await refresh()
  }

  // A code that is needed is asked for before anything is saved (plan 170).
  // Afterwards the inbox rows could not be marked, and cancelling has to leave the
  // review as it is. The check can take a moment, so a second press does nothing.
  // A check that fails stops nobody: without a connection the items wait on this
  // device, as they do for a user without a factor. Marking the rows checks again.
  const bankImporting = useRef(false)
  async function confirmBankImport(cfg: BankImportCfg) {
    if (bankImporting.current) return
    bankImporting.current = true
    try {
      const review = readSeq.current
      const allowed = await withSecondFactor(Bank.requireBankAccess).then(access => access.done, () => true)
      if (allowed && review === readSeq.current) await saveBankImport(cfg)
    } finally {
      bankImporting.current = false
    }
  }

  // Bank feed commit (plan 169). Order matters: the items are written FIRST and
  // the inbox rows are only marked decided once that succeeded. If addItems
  // throws, nothing about the inbox changed. If it succeeds but the inbox update
  // fails, or stops half-way, the items are saved and the rest of the rows stay
  // 'new'. In both cases the next fetch re-offers them, and flagDuplicates
  // pre-excludes those that are saved or queued on this device, so this is not a
  // double-charge path.
  async function saveBankImport(cfg: BankImportCfg) {
    const drafts: Omit<Item, 'id' | 'created_at'>[] = []
    const includedIds: string[] = [], excludedIds: string[] = []
    cfg.rows.forEach((r, i) => {
      // Rows hidden by the month filter are neither imported NOR dismissed: no
      // markInbox call covers them, so they stay 'new' for a later fetch.
      if (!rowVisible(i)) return
      const t = cfg.triage[i]
      const fields = t.kind === 'charge' || t.kind === 'refund' ? classifyToItemFields(t.classification, r.frontedBy) : null
      if (!fields) { excludedIds.push(r.inboxId); return }
      includedIds.push(r.inboxId)
      drafts.push(makeItem({
        date_purchased: r.date_purchased, description: clean(r.description) || NO_DESCRIPTION,
        enter_amount: t.charge, split: fields.split, pending: fields.pending, fronted_by: r.frontedBy, owed_by: fields.owed_by,
        source: 'bank:' + r.inboxId,
      }))
    })
    let n = 0
    try {
      if (drafts.length) n = (await Store.addItems(drafts)).length
    } catch (err) { await importFailed(err); return }
    let marked = true
    try {
      await Bank.markInbox(includedIds, 'imported')
      await Bank.markInbox(excludedIds, 'dismissed')
    } catch { marked = false }
    cancelImport(); await refresh(); flashSaved()
    showToast(marked
      ? (n ? t.imp.bankAdded(n) : t.imp.bankNoneAdded)
      : t.imp.bankNotMarked)
  }

  // ── Bank feed: fetch ─────────────────────────────────────────────────────
  async function fetchBank() {
    if (bankBusy) return
    setBankBusy(true)
    try {
      // "since" refers to the last successful fetch BEFORE this one.
      const prevSync = ownBankAccounts.map(a => a.last_sync_at).filter((d): d is string => !!d).sort().pop()
      const synced = await withSecondFactor(() => Bank.syncBanks())
      if (!synced.done) return
      const results = synced.value
      const accounts = await Bank.listBankAccounts()
      setBankAccounts(accounts)
      const nameOf = (id: string) => accounts.find(a => a.id === id)?.display_name ?? t.unknownAccount
      setBankNotices(results.filter(r => r.error).map(r => ({ accountId: r.id, name: nameOf(r.id), error: r.error! })))
      const skipped = results.reduce((s, r) => s + (r.skipped || 0), 0)
      const read = await withSecondFactor(() => Bank.listNewInbox())
      if (!read.done) return
      const inbox = read.value
      const skippedNote = skipped ? t.imp.skippedNote(skipped) : ''
      if (!inbox.length) {
        showToast(t.imp.noNew(prevSync ? prevSync.slice(0, 10) : '', skippedNote))
        return
      }
      const rows: BankTriageRow[] = inbox.map(r => ({ inboxId: r.id, accountId: r.account_id, date_purchased: r.date_purchased, description: r.description, charge: r.charge, frontedBy: r.frontedBy }))
      const history = await loadTreatmentHistory()
      historyRef.current = history
      const triage: TriageRow[] = deriveBankTriage(rows, items, history).map(d => ({ ...d, classification: startingClass(d, defaultClass) }))
      setImportCfg({ origin: 'bank', rows, triage, skipped })
    } catch (err) {
      showToast(bankErrorMessage(err, t))
    } finally {
      setBankBusy(false)
    }
  }

  // ── Derived ────────────────────────────────────────────────────────────────
  // "Ask later" items have no agreed split yet, so they're excluded from the
  // balance and the settle scope, and only surfaced as an "awaiting a decision" count.
  const open = useMemo(() => items.filter(it => !it.paid && !it.pending), [items])
  const pendingCount = useMemo(() => items.filter(it => !it.paid && it.pending).length, [items])
  // With nothing saved here either, we don't know that nothing has been settled.
  const historyUnknown = useReadFailed('monthend_payments') && !payments.length
  const bal = useMemo(() => netBalance(open), [open])

  const filteredItems = useMemo(() => items.filter(it => {
    if (currentFilter === 'open') return !it.paid
    if (currentFilter === 'pending') return !it.paid && it.pending
    if (currentFilter === 'a') return it.fronted_by === 'a'
    if (currentFilter === 'b') return it.fronted_by === 'b'
    return true
  }), [items, currentFilter])

  const itemsByPayment = useMemo(() => {
    const by: Record<string, Item[]> = {}
    items.forEach(it => { if (it.payment_id) (by[it.payment_id] = by[it.payment_id] || []).push(it) })
    return by
  }, [items])

  const periodItems = useMemo(() => {
    if (insightsPeriod === 'all') return items
    const n = insightsPeriod === '3m' ? 3 : 1
    const keys: Record<string, boolean> = {}, now = new Date()
    for (let k = 0; k < n; k++) { const d = new Date(now.getFullYear(), now.getMonth() - k, 1); const mo = d.getMonth() + 1; keys[d.getFullYear() + '-' + (mo < 10 ? '0' : '') + mo] = true }
    return items.filter(it => keys[monthKey(it.date_purchased)])
  }, [items, insightsPeriod])

  const cats = useMemo(() => spendByCategory(periodItems), [periodItems])
  const catTotal = cats.reduce((s, c) => s + c.total, 0)
  const groc = cats.find(c => c.key === 'groceries')
  const grocPct = catTotal > 0 && groc ? Math.round(groc.total / catTotal * 100) : 0
  const byMonth = useMemo(() => fillMonthGaps(grocerySpendByMonth(periodItems)), [periodItems])
  const readDiagnostic = useMemo(() => {
    if (!itemRead?.rejectedRowCount) return ''
    const reasonLabels: Record<Store.MonthEndItemReadReasonCode, string> = t.degraded.reasons
    const reasons = [...new Set(itemRead.diagnostics.map((diagnostic) => {
      const label = diagnostic.code === 'invalid_date' && diagnostic.fieldPath.endsWith('.date_purchased')
        ? t.degraded.reasons.invalid_purchase_date
        : reasonLabels[diagnostic.code]
      return diagnostic.shape ? `${label} (${diagnostic.shape})` : label
    }))]
    return t.degraded.rejectedCount(itemRead.rejectedRowCount, reasons.join(', '))
  }, [itemRead, t])
  const categoryName = (key: string, fallback: string) => (Object.hasOwn(t.insights.categories, key) ? t.insights.categories[key as keyof typeof t.insights.categories] : fallback)
  const byMonthLabelled = useMemo(() => byMonth.map(r => ({ ...r, label: monthText(r.month) })), [byMonth, lang]) // eslint-disable-line react-hooks/exhaustive-deps
  // The import file pill's source suffix, in the current language.
  const sourceText = (parsed: TabularResult) => parsed.format === 'csv'
    ? t.imp.delimited(parsed.delimiter === '\t' ? t.imp.tab : parsed.delimiter)
    : (parsed.sheet ?? '') + (parsed.headerRow > 0 ? t.imp.headerRow(parsed.headerRow + 1) : '')
  const authoritativeEmpty = itemRead?.source === 'cloud' && !itemRead.degraded && itemRead.rows.length === 0
  const showImport = items.length > 0 || authoritativeEmpty

  // ── Handlers ───────────────────────────────────────────────────────────────
  // A failed cloud write now throws (the pre-Supabase store never did); report it
  // via a toast instead of leaving an unhandled rejection + a half-updated UI.
  function saveErr(err: unknown) {
    showToast(saveErrorText(err, lang))
  }
  async function handleSaveItem(rec: Omit<Item, 'id' | 'created_at'>) {
    try {
      if (itemDlg.id) await Store.updateItem(itemDlg.id, { date_purchased: rec.date_purchased, description: rec.description, enter_amount: rec.enter_amount, split: rec.split, amount: rec.amount, fronted_by: rec.fronted_by, owed_by: rec.owed_by, note: rec.note, personal_items: rec.personal_items, personal_a: rec.personal_a, personal_b: rec.personal_b })
      else await Store.addItem(rec)
      await refresh(); flashSaved(); setItemDlg({ open: false, id: null }); showToast(itemDlg.id ? t.items.updated : t.items.addedOne)
    } catch (err) { saveErr(err) }
  }
  async function deleteItem(id: string) { if (!(await confirm({ title: t.items.confirmDelete }))) return; try { await Store.removeItem(id); await refresh(); flashSaved(); showToast(t.items.deleted) } catch (err) { saveErr(err) } }
  // Picking a side both sets the type AND resolves any pending flag in one write.
  async function toggleType(it: Item, split: boolean) { try { await Store.updateItem(it.id, { split, amount: computeOwed(it.enter_amount, split, it.fronted_by, it.personal_a, it.personal_b), pending: false }); await refresh(); flashSaved() } catch (err) { saveErr(err) } }
  // Park a decided item as "ask later" (the existing-item flag path).
  async function flagPending(it: Item) { try { await Store.updateItem(it.id, { pending: true }); await refresh(); flashSaved() } catch (err) { saveErr(err) } }
  async function clearOpen() {
    const openItems = items.filter(it => !it.paid)
    const openIds = openItems.map(it => it.id)
    if (!openIds.length) { showToast(t.items.noneOpen); return }
    const pend = openItems.filter(it => it.pending).length
    if (!(await confirm({
      title: t.items.confirmClearTitle(openIds.length),
      message: t.items.confirmClearMessage(pend),
    }))) return
    try { const n = await Store.removeItems(openIds); await refresh(); flashSaved(); showToast(t.items.clearedOpen(n)) } catch (err) { saveErr(err) }
  }
  async function confirmSettle(draft: Omit<Payment, 'id' | 'created_at'>) {
    try {
      const p = await Store.settle(draft); setSettleDlg(false); await refresh(); flashSaved()
      showToast(p.amount > 0 ? t.history.settled(fmtMoney(p.amount)) : t.history.itemsClosed)
    } catch (err) { saveErr(err) }
  }
  async function reopen(id: string) { if (!(await confirm({ title: t.history.confirmReopenTitle, message: t.history.confirmReopenMessage, confirmLabel: t.history.confirmReopen, danger: false }))) return; try { await Store.removePayment(id); await refresh(); flashSaved(); showToast(t.history.reopened) } catch (err) { saveErr(err) } }
  async function handleSaveSettings(patch: Partial<MonthEndSettings>) { try { await Store.saveSettings(patch); await refresh(); flashSaved(); setSettingsDlg(false); showToast(t.toast.settingsSaved) } catch (err) { saveErr(err) } }

  async function handleExport() {
    const text = await Store.exportJSON()
    const blob = new Blob([text], { type: 'application/json' })
    const url = URL.createObjectURL(blob); const a = document.createElement('a'); a.href = url; a.download = 'manadsavslut-backup-' + todayISO() + '.json'; a.click(); URL.revokeObjectURL(url)
    showToast(t.toast.backupDownloaded)
  }
  async function handleImport(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0]; if (!file) return
    try { const added = await Store.importJSON(await file.text()); await refresh(); flashSaved(); showToast(t.toast.imported(added.items, added.payments)) }
    catch (err) {
      // Any other error is about the file, and brings its own text.
      if (err instanceof PersistenceError) { saveErr(err); await refresh() }
      else showToast((err as Error).message || t.toast.importFailed)
    }
    e.target.value = ''
  }

  // ── Balance display ──────────────────────────────────────────────────────
  const pendingNote = pendingCount ? ' · ' + t.balance.awaiting(pendingCount) : ''
  // balValue null → render an em-dash; a number → an animated figure.
  let balLabel: string, balValue: number | null, balSub: string
  if (!open.length && pendingCount) { balLabel = t.balance.nothingYet; balValue = null; balSub = t.balance.awaiting(pendingCount) }
  else if (!open.length) { balLabel = t.balance.allSettled; balValue = null; balSub = t.balance.nothingOutstanding }
  else if (!bal.from || bal.amount <= 0) { balLabel = t.balance.even; balValue = 0; balSub = t.balance.cancelOut(open.length) + pendingNote }
  else { balLabel = t.balance.owes(duName(bal.from), duName(bal.to)); balValue = bal.amount; balSub = t.balance.across(open.length) + pendingNote }

  // ── Render ────────────────────────────────────────────────────────────────
  return (
    <div className={'ma-root' + (active ? ' vt-page' : '')}>
      <PageHeader
        backTo="/manadsavslut"
        title={t.toolName}
        tagline={t.tagline}
        saveVisible={saved}
        actions={<>
          <button className="btn btn-ghost theme-toggle-btn" onClick={() => setSettingsDlg(true)} title={t.common.settings} aria-label={t.common.settings}><Icon icon={Settings2} size={18} /></button>
          <ThemeToggle />
        </>}
      />

      <main className="wrap">

        {!itemRead && (
          <section className="card" role="status" aria-live="polite">
            <p className="empty">
              {items.length
                ? t.loading.cached
                : t.loading.reading}
            </p>
          </section>
        )}

        {itemRead?.degraded && (
          <section className="card" role="alert">
            <div className="card-head"><h2>{t.degraded.title}</h2></div>
            {itemRead.allCloudRowsRejected ? (
              <>
                <p>{t.degraded.allRejected}</p>
                <p className="empty">
                  {itemRead.source === 'cache' && items.length
                    ? t.degraded.cacheShown
                    : t.degraded.noneShown}
                </p>
              </>
            ) : itemRead.source === 'cache' ? (
              <>
                <p>{t.degraded.cloudDown}</p>
                {!items.length && <p className="empty">{t.degraded.cacheEmpty}</p>}
              </>
            ) : itemRead.source === 'unavailable' ? (
              <p>{t.degraded.unavailable}</p>
            ) : (
              <p>{t.degraded.someRejected(itemRead.rejectedRowCount)}</p>
            )}
            {readDiagnostic && <p className="empty">{t.degraded.diagnosis(readDiagnostic)}</p>}
            <button type="button" className="btn btn-primary" onClick={() => void refresh()} disabled={itemsLoading}>
              {itemsLoading ? t.degraded.retrying : t.degraded.retry}
            </button>
          </section>
        )}

        {/* ── Outstanding balance + settle ── */}
        {items.length > 0 && (
        <section className="card balance-card">
          <div className="balance-main">
            <p className="balance-label">{balLabel}</p>
            <p className="balance-amount">{balValue == null ? '—' : M(balValue)}</p>
            <p className="balance-sub">{balSub}</p>
          </div>
          <button type="button" className="btn btn-primary balance-settle" disabled={!open.length} onClick={() => setSettleDlg(true)}>{t.balance.settleUp}</button>
        </section>
        )}

        {/* ── Import a card statement ── */}
        {showImport && (
        <section className="card import-card">
          <div className="card-head">
            <h2>{t.imp.heading}</h2>
            {!importCfg && ownBankAccounts.length > 0 && (
              <div className="card-actions">
                <button type="button" className="btn btn-ghost ma-bank-fetch" onClick={() => void fetchBank()} disabled={bankBusy} aria-busy={bankBusy}>
                  {bankBusy ? t.imp.fetching : t.imp.fetch}
                </button>
              </div>
            )}
          </div>
          {!importCfg && expiringBankAccounts.length > 0 && (
            <ul className="ma-bank-notices" aria-label={t.imp.expiringAria}>
              {expiringBankAccounts.map(a => {
                const date = formatConsentDate(a.consent_valid_until, lang)
                const expired = consentStatus(a.consent_valid_until, Date.now()).state === 'expired'
                return (
                  <li key={a.id} className="ma-bank-notice">
                    <span className="ma-bank-notice-text">
                      <Icon icon={TriangleAlert} size={15} />
                      {t.imp.expiring(a.display_name, expired, date)}
                    </span>
                    <button type="button" className="btn btn-ghost" disabled={renewingBank !== null} aria-busy={renewingBank === a.id}
                      aria-label={t.imp.renewAria(a.display_name)} onClick={() => void renewBank(a.id)}>
                      {renewingBank === a.id ? t.imp.opening : t.imp.renew}
                    </button>
                  </li>
                )
              })}
            </ul>
          )}
          {bankNotices.length > 0 && (
            <ul className="ma-bank-notices" role="alert">
              {bankNotices.map(n => (
                <li key={n.accountId} className="ma-bank-notice">
                  <span>{n.error === 'consent_expired' ? t.imp.consentExpired(n.name)
                    : n.error === 'bank_unavailable' ? t.imp.bankUnavailable
                    : t.imp.fetchFailed(n.name)}</span>
                  {n.error === 'consent_expired' && (
                    <button type="button" className="btn btn-ghost" disabled={renewingBank !== null} aria-busy={renewingBank === n.accountId} onClick={() => void renewBank(n.accountId)}>{renewingBank === n.accountId ? t.imp.opening : t.imp.renew}</button>
                  )}
                </li>
              ))}
            </ul>
          )}
          {!importCfg ? (
            <>
            <FileDropzone isDragging={isDragging} onDragChange={setIsDragging} inputRef={fileInputRef}
              onFiles={files => { if (files[0]) handleFile(files[0]) }} accept={IMPORT_ACCEPT}>
              <p className="dropzone-lead">{t.imp.dropPre}<strong>.csv</strong>{t.imp.dropMid}<strong>.xlsx</strong>{t.imp.dropPost}<span className="link-btn">{t.imp.browse}</span>{t.imp.dropEnd}</p>
              <p className="dropzone-hint">{t.imp.dropHint}</p>
            </FileDropzone>
            {!items.length && (
              <div className="import-secondary">
                <span className="import-or">{t.imp.or}</span>
                <button type="button" className="btn btn-ghost" onClick={() => setItemDlg({ open: true, id: null })}>{t.imp.addManually}</button>
              </div>
            )}
            </>
          ) : (
            <div className="import-config">
              {fileCfg && (<>
              <div className="import-filebar">
                <span className="file-pill">{t.imp.filePill(fileCfg.file.name, fileCfg.parsed.rows.length, sourceText(fileCfg.parsed))}</span>
                <button type="button" className="link-btn" onClick={cancelImport}>{t.imp.chooseOther}</button>
              </div>
              <div className="config-grid">
                {fileCfg.parsed.sheets.length > 1 && (
                  <div className="config-field">
                    <label htmlFor="ma-import-sheet">{t.imp.whichSheet}</label>
                    <select id="ma-import-sheet" className="select" value={fileCfg.parsed.sheet ?? ''}
                      onChange={e => handleFile(fileCfg.file, e.target.value)}>
                      {fileCfg.parsed.sheets.map(s => <option key={s} value={s}>{s}</option>)}
                    </select>
                  </div>
                )}
                {([['date_purchased', t.imp.dateCol], ['description', t.imp.descCol], ['enter_amount', t.imp.amountCol]] as const).map(([k, lbl]) => (
                  <div key={k} className="config-field">
                    <label htmlFor={'ma-map-' + k}>{lbl}</label>
                    <select id={'ma-map-' + k} className="select" value={fileCfg.mapping[k] ?? ''} onChange={e => reDerive({ mapping: { ...fileCfg.mapping, [k]: e.target.value !== '' ? Number(e.target.value) : null } })}>
                      <option value="">{t.imp.none}</option>
                      {fileCfg.parsed.headers.map((h, i) => <option key={i} value={i}>{h || t.imp.column(i + 1)}</option>)}
                    </select>
                  </div>
                ))}
              </div>
              <div className="config-grid">
                <div className="config-field">
                  <label>{t.imp.whoseCard}</label>
                  <Segmented value={fileCfg.frontedBy} onChange={v => reDerive({ frontedBy: v })} options={[{ v: "a" as Person, label: duName("a") }, { v: "b" as Person, label: duName("b") }]} />
                  <p className="config-note">{t.imp.owesShare(duName(otherPerson(fileCfg.frontedBy)))}</p>
                </div>
              </div>
              </>)}
              {bankCfg && (
                <div className="import-filebar">
                  <span className="file-pill">{t.imp.bankPill(bankCfg.rows.length)}</span>
                  <button type="button" className="link-btn" onClick={cancelImport}>{t.common.cancel}</button>
                </div>
              )}
              {triageMonths.length > 0 && (
                <div className="config-grid">
                  <div className="config-field">
                    <label htmlFor="ma-triage-month">{t.imp.month}</label>
                    <select id="ma-triage-month" className="select" value={monthFilter} onChange={e => setMonthChoice(e.target.value)}>
                      <option value="all">{t.imp.allMonths}</option>
                      {triageMonths.map(mk => <option key={mk} value={mk}>{monthText(mk).toLowerCase()}</option>)}
                    </select>
                    {hiddenCount > 0 && (
                      <p className="config-note">{bankCfg ? t.imp.hiddenBank(hiddenCount) : t.imp.hiddenFile(hiddenCount)}</p>
                    )}
                  </div>
                </div>
              )}
              <div className="config-grid">
                <div className="config-field config-field-treatment">
                  <label>{t.imp.defaultTreatment}</label>
                  <Segmented responsive value={defaultClass} onChange={v => { setDefaultClass(v); setAllClass(v) }} options={[{ v: 'split' as Treatment, label: t.treat.split5050 }, { v: 'full' as Treatment, label: t.treat.owesAll }, { v: 'pending' as Treatment, label: t.treat.askLater }, { v: 'exclude' as Treatment, label: t.treat.exclude }]} />
                  <p className="config-note">{t.imp.defaultNote}</p>
                </div>
              </div>
              <div className="triage-bar">
                <span className="triage-summary">{triageSummary}</span>
                <span className="triage-hint">{t.imp.tip}</span>
              </div>
              <div className="table-wrap triage-wrap">
                <table className="data-table table-cards triage-table">
                  <thead><tr><th className="col-treat">{t.imp.colTreatment}</th><th className="col-date">{t.imp.colDate}</th><th>{t.imp.colDescription}</th><th className="num">{t.imp.colAmount}</th></tr></thead>
                  <tbody>
                    {importCfg.triage.map((tr, i) => {
                      if (!rowVisible(i)) return null
                      const bankRow = bankCfg ? bankCfg.rows[i] : null
                      const row = fileCfg ? fileCfg.parsed.rows[i] : []
                      const date = bankRow ? bankRow.date_purchased : fileCfg ? canonicalImportDate(row, fileCfg.mapping) : null
                      const isAmt = tr.kind === 'charge' || tr.kind === 'refund'
                      const rowClass = date === null || !isAmt ? 'is-excluded' : tr.duplicate ? 'is-dup' : tr.classification === 'exclude' ? 'is-excluded' : tr.classification === 'pending' ? 'is-pending' : ''
                      return (
                        <tr key={i} className={rowClass}>
                          <td className="col-treat">
                            {date === null ? <span className="treat-na">{t.imp.invalidDateNa}</span> : isAmt ? (
                              <Segmented small responsive value={tr.classification} onChange={v => setImportCfg(cfg => cfg ? { ...cfg, triage: cfg.triage.map((r, j) => j === i ? { ...r, classification: v } : r) } : cfg)}
                                options={[{ v: 'split' as Treatment, label: t.treat.split }, { v: 'full' as Treatment, label: t.treat.all }, { v: 'pending' as Treatment, label: t.treat.askLater }, { v: 'exclude' as Treatment, label: t.treat.skip }]} />
                            ) : <span className="treat-na">{t.imp.noAmountNa}</span>}
                          </td>
                          <td className="col-date">{date ?? t.imp.invalidDateCell}</td>
                          <td className="col-desc">
                            {bankRow ? bankRow.description : fileCfg ? cellAt(row, fileCfg.mapping.description) : ''}
                            {bankRow && <span className="row-flag ma-person-pill">{duName(bankRow.frontedBy)}</span>}
                            {tr.kind === 'refund' && <span className="row-flag row-flag-refund">{t.imp.refund}</span>}
                            {isAmt && tr.classification === 'pending' && <span className="row-flag row-flag-pending">{t.imp.askLaterFlag}</span>}
                            {isAmt && !tr.duplicate && tr.suggested !== null && tr.classification === tr.suggested && (
                              <span className="row-flag row-flag-suggest" title={t.imp.suggestedTitle}>{t.imp.suggested}</span>
                            )}
                            {isAmt && tr.duplicate && <span className="row-flag">{t.imp.duplicate}</span>}
                          </td>
                          <td className={'num col-amt' + (tr.kind === 'refund' ? ' is-neg' : '')}>{isAmt ? fmtMoney(tr.charge) : '—'}</td>
                        </tr>
                      )
                    })}
                  </tbody>
                </table>
              </div>
              <div className="import-actions">
                <button type="button" className="btn btn-ghost" onClick={cancelImport}>{t.common.cancel}</button>
                <button type="button" className="btn btn-primary" disabled={bankCfg ? visibleCount === 0 : (addCount === 0 || fileCfg?.mapping.enter_amount == null)} onClick={confirmImport}>{addCount ? t.imp.add(addCount) : bankCfg ? t.imp.dismissAll : t.imp.nothingToAdd}</button>
              </div>
            </div>
          )}
        </section>
        )}

        {items.length > 0 && (<>
        {/* ── Items ── */}
        <section className="card">
          <div className="card-head">
            <h2>{t.items.heading}</h2>
            <span className="count-pill">{filteredItems.length}</span>
            <div className="card-actions">
              <Segmented value={currentFilter} onChange={setCurrentFilter} ariaLabel={t.items.filterAria}
                options={[{ v: 'open' as const, label: t.items.open }, { v: 'pending' as const, label: t.items.askLater }, { v: 'all' as const, label: t.items.all }, { v: "a" as const, label: duName("a") }, { v: "b" as const, label: duName("b") }]} />
              <button type="button" className="btn btn-ghost" onClick={() => setItemDlg({ open: true, id: null })}>{t.items.add}</button>
              <DropdownMenu.Root>
                <DropdownMenu.Trigger className="icon-btn" aria-label={t.items.moreAria} title={t.items.moreTitle}>
                  <Icon icon={EllipsisVertical} size={16} />
                </DropdownMenu.Trigger>
                <DropdownMenu.Portal>
                  <DropdownMenu.Content className="kebab-menu" align="end" sideOffset={6}>
                    <DropdownMenu.Item className="kebab-item kebab-danger" disabled={!items.some(it => !it.paid)} onSelect={clearOpen}>
                      {t.items.deleteAllOpen}
                    </DropdownMenu.Item>
                  </DropdownMenu.Content>
                </DropdownMenu.Portal>
              </DropdownMenu.Root>
            </div>
          </div>
          <AutoHeight>
          <motion.div key={currentFilter} initial={{ opacity: 0, y: 4 }} animate={{ opacity: 1, y: 0 }}
            transition={{ duration: reduceMotion ? 0 : 0.13, ease: [0.22, 1, 0.36, 1] }}>
            {!filteredItems.length ? (
              <p className="empty">{items.length ? t.items.noMatch : t.items.none}</p>
            ) : (
              <div className="table-wrap">
                <table className="data-table table-cards items-table">
                  <thead><tr><th className="col-date">{t.items.colDate}</th><th>{t.items.colItem}</th><th>{t.items.colPaidBy}</th><th>{t.items.colOwes}</th><th>{t.items.colType}</th><th className="num">{t.items.colCharge}</th><th className="num">{t.items.colOwed}</th><th>{t.items.colStatus}</th><th className="col-act"></th></tr></thead>
                  <tbody>
                    {filteredItems.map(it => (
                      <tr key={it.id} className={it.paid ? 'is-settled' : it.pending ? 'is-pending' : ''}>
                        <td className="col-date">{it.date_purchased}</td>
                        <td className="col-desc">{it.description === NO_DESCRIPTION ? t.noDescription : it.description}{it.note && <span className="row-note"> {it.note}</span>}{it.personal_items?.length > 0 && <span className="personal-flag" title={t.items.personalTitle}>{t.items.personalFlag}</span>}</td>
                        <td className="col-payer">{duName(it.fronted_by)}</td>
                        <td className="col-owes">{duName(it.owed_by)}</td>
                        <td className="col-type">
                          {it.paid ? (it.split ? t.treat.split : t.treat.all) : (
                            // Pending → toggle shows NEITHER side active (a choice is owed); picking
                            // either resolves it. A decided open row also gets a clock button to re-park it.
                            <>
                              <Segmented small value={it.pending ? '' : (it.split ? 'split' : 'full')} onChange={v => toggleType(it, v === 'split')} options={[{ v: 'split' as const, label: t.treat.split }, { v: 'full' as const, label: t.treat.all }]} />
                              {!it.pending && <button type="button" className="icon-btn ask-btn" title={t.items.askLaterTitle} aria-label={t.items.askLaterTitle} onClick={() => flagPending(it)}><Icon icon={Clock} /></button>}
                            </>
                          )}
                        </td>
                        <td className="num col-charge">{fmtMoney(it.enter_amount)}</td>
                        <td className="num col-owed" data-label={t.items.colOwed}>{fmtMoney(it.amount)}</td>
                        <td className="col-status">{it.paid ? <span className="tag tag-settled">{t.items.statusSettled}</span> : it.pending ? <span className="tag tag-pending">{t.items.askLater}</span> : <span className="tag tag-open">{t.items.statusOpen}</span>}</td>
                        <td className="col-act">
                          {it.paid
                            ? <span className="row-lock" role="img" title={t.items.lockTitle} aria-label={t.items.lockTitle}><Icon icon={Lock} size={14} /></span>
                            : <>
                                <button type="button" className="icon-btn" title={t.items.edit} aria-label={t.items.edit} onClick={() => setItemDlg({ open: true, id: it.id })}><Icon icon={Pencil} /></button>
                                <button type="button" className="icon-btn" data-del title={t.items.delete} aria-label={t.items.delete} onClick={() => deleteItem(it.id)}><Icon icon={X} /></button>
                              </>}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </motion.div>
          </AutoHeight>
        </section>

        {/* ── Insights ── */}
        <section className="card">
          <div className="card-head">
            <h2>{t.insights.heading}</h2>
            <div className="card-actions">
              <Segmented value={insightsPeriod} onChange={setInsightsPeriod} ariaLabel={t.insights.periodAria}
                options={[{ v: 'month' as const, label: t.insights.thisMonth }, { v: '3m' as const, label: t.insights.threeMonths }, { v: 'all' as const, label: t.insights.all }]} />
            </div>
          </div>
          {!periodItems.length ? (
            <p className="empty">{items.length ? t.insights.noneInPeriod : t.insights.noneYet}</p>
          ) : (
            <>
              {groc && groc.total > 0 && (
                <div className="insight-highlight">
                  <span className="ih-icon" aria-hidden="true"><Icon icon={ShoppingCart} size={22} /></span>
                  <div className="ih-main">
                    <span className="ih-label">{t.insights.groceries}</span>
                    <span className="ih-amount">{M(groc.total)}</span>
                    <span className="ih-sub">{t.insights.share(grocPct, groc.count)}</span>
                  </div>
                </div>
              )}
              <h3 className="insight-h">{t.insights.byCategory}</h3>
              <div className="bars">
                {cats.map((c, i) => {
                  const max = cats.length ? cats[0].total : 0
                  const pct = max > 0 ? Math.max(2, Math.round(c.total / max * 100)) : 0
                  // Colour by rank in ONE hue: the largest category is the full
                  // accent green and each next rank steps lighter. Alternating
                  // green/copper implied a category difference that isn't there;
                  // still never plain grey for real data (plan 63). cats is
                  // already sorted largest-first.
                  const barColor = i === 0 ? 'var(--cat-1)' : 'color-mix(in oklch, var(--cat-1) ' + Math.max(35, 100 - i * 13) + '%, transparent)'
                  return (
                    <div key={c.key} className="bar-row">
                      <span className="bar-label">{categoryName(c.key, c.label)}</span>
                      <span className="bar-track"><span className="bar-fill" style={{ width: pct + '%', background: barColor }} /></span>
                      <span className="bar-val num">{M(c.total)}</span>
                    </div>
                  )
                })}
              </div>
              {byMonth.length > 1 && (
                <>
                  <h3 className="insight-h">{t.insights.groceriesByMonth}</h3>
                  <GroceryTrendChart data={byMonthLabelled} formatMoney={fmtMoney} />
                </>
              )}
            </>
          )}
        </section>
        </>)}

        {/* ── Settlement history ── */}
        <section className="card">
          <div className="card-head">
            <h2>{t.history.heading}</h2>
            {!historyUnknown && <span className="count-pill">{payments.length}</span>}
          </div>
          {historyUnknown
            // Nothing until this page's own read is in: saved ones may still come.
            ? itemRead && <ReadFailed className="empty" text={t.history.readFailed} />
            : !payments.length && <p className="empty">{t.history.none}</p>}
          {/* Settling and reopening add/remove whole entries — animate the row
              in/out so the section doesn't jump when the list changes. */}
          <AnimatePresence initial={false}>
            {payments.map(p => {
              const linked = itemsByPayment[p.id] || []
              const when = (p.created_at || '').slice(0, 10)
              const gross = linked.reduce((s, it) => s + (it.enter_amount ?? 0), 0)
              const isOpen = openSettlements.has(p.id)
              return (
                <motion.div
                  key={p.id}
                  className="history-anim"
                  initial={{ height: 0, opacity: 0 }}
                  animate={{ height: 'auto', opacity: 1 }}
                  exit={{ height: 0, opacity: 0 }}
                  transition={reduceMotion ? { duration: 0 } : { duration: 0.28, ease: [0.22, 1, 0.36, 1] }}
                >
                <div className={'history-item' + (isOpen ? ' is-open' : '')}>
                  <button type="button" className="history-summary" aria-expanded={isOpen} onClick={() => toggleSettlement(p.id)}>
                    <span className="history-period">{when && p.period_label ? <>{when} · {p.period_label}</> : p.period_label || when}</span>
                    <span className="history-transfer">{p.from_person && p.amount > 0 ? <>{duName(p.from_person)} → {duName(p.to_person)} · <strong>{fmtMoney(p.amount)}</strong></> : t.history.even}</span>
                    <span className="history-meta">{t.history.meta(linked.length, fmtMoney(gross))}</span>
                  </button>
                  <Collapse open={isOpen}>
                  <ul className="history-list">
                    {linked.map(it => {
                      const entries = it.personal_items || []
                      const psums = personalSums(entries)
                      const rowInner = (
                        <>
                          <span className="hl-date">{it.date_purchased || when}</span>
                          <span className="hl-desc">{it.description === NO_DESCRIPTION ? t.noDescription : it.description}</span>
                          <span className="hl-payer">{t.history.paid(duName(it.fronted_by), fmtMoney(it.enter_amount))}</span>
                          {entries.length > 0 && (
                            <span className="hl-personal">({t.history.personal}{psums.a > 0 && (duName('a') + ' ' + fmtMoney(psums.a))}{psums.a > 0 && psums.b > 0 ? ' · ' : ''}{psums.b > 0 && (duName('b') + ' ' + fmtMoney(psums.b))})</span>
                          )}
                          <span className="hl-arrow">→</span>
                          <span className="hl-amt num">{t.history.owes(duName(it.owed_by), fmtMoney(it.amount))}</span>
                          <span className="hl-type">{it.split ? t.treat.split : t.treat.all}</span>
                        </>
                      )
                      const isCarveOpen = openCarveouts.has(it.id)
                      return entries.length > 0 ? (
                        // Has a carve-out: collapse to the overview row; click to reveal each entry.
                        <li key={it.id} className={'hl-has-personal' + (isCarveOpen ? ' is-open' : '')}>
                          <button type="button" className="hl-row hl-toggle" aria-expanded={isCarveOpen} onClick={() => toggleCarveout(it.id)}>
                            {rowInner}
                            <motion.span
                              className="hl-expand"
                              aria-hidden
                              animate={{ rotate: isCarveOpen ? 90 : 0 }}
                              transition={{ duration: reduceMotion ? 0 : 0.15 }}
                            ><Icon icon={ChevronRight} size={12} /></motion.span>
                          </button>
                          <Collapse open={isCarveOpen}>
                            <ul className="hl-sub">
                              {entries.map((e, i) => (
                                <li key={i}>
                                  <span className="pe-person">{duName(e.person)}</span>
                                  <span className="pe-amount num">{fmtMoney(e.amount)}</span>
                                  {e.note && <span className="pe-note">{e.note}</span>}
                                </li>
                              ))}
                            </ul>
                          </Collapse>
                        </li>
                      ) : (
                        <li key={it.id} className="hl-row">{rowInner}</li>
                      )
                    })}
                  </ul>
                  {p.note && <p className="history-note">{p.note}</p>}
                  <div className="history-actions"><button type="button" className="link-btn" onClick={() => reopen(p.id)}>{t.history.reopen}</button></div>
                  </Collapse>
                </div>
                </motion.div>
              )
            })}
          </AnimatePresence>
        </section>

      </main>

      <ItemDialog open={itemDlg.open} id={itemDlg.id} items={items} settings={settings} defaultClass={defaultClass} displayNames={displayNames} selfSlot={maSelf} onSave={handleSaveItem} onClose={() => setItemDlg({ open: false, id: null })} />
      <SettleDialog open={settleDlg} openItems={open} pendingCount={pendingCount} settings={settings} displayNames={displayNames} selfSlot={maSelf} onConfirm={confirmSettle} onClose={() => setSettleDlg(false)} />
      <SettingsDialog open={settingsDlg} settings={settings} bound={toolBound} boundNames={displayNames} onManagePeople={openHouseholdDialog} onSave={handleSaveSettings} onClose={() => setSettingsDlg(false)} onExport={handleExport} onImport={handleImport} onOpenBank={() => { setSettingsDlg(false); setBankDlg({ open: true, renewFor: null }) }} />
      <BankConnectionsDialog open={bankDlg.open} presetPerson={bankDlg.renewFor} selfSlot={maSelf} accounts={bankAccounts} myUserId={myUserId} displayNames={displayNames} duName={duName}
        onChanged={() => void loadBankAccounts()} onClose={() => setBankDlg({ open: false, renewFor: null })} onToast={showToast} />

      <div className={'ma-toast' + (toast.show ? ' show' : '')} role="status" aria-live="polite">{toast.msg}</div>
    </div>
  )
}
