import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { AnimatePresence, motion, useReducedMotion } from 'motion/react'
import { ChevronRight, EllipsisVertical, Pencil, Settings2, TriangleAlert, X } from 'lucide-react'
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
import ThemeToggle from '../components/ThemeToggle'
import { usePersonNames } from '../components/usePersonNames'
import { usePersonIdentity } from '../components/usePersonIdentity'
import { openHouseholdDialog } from '../components/HouseholdMenu'
import { useSaveFlash } from '../components/useSaveFlash'
import { useToast } from '../components/useToast'
import { useConfirm } from '../components/useConfirm'
import { persistenceErrorMessage } from '../lib/persistence-error'
import { normalizeMonthEndItemDate } from '../lib/persistence-schema'
import { IMPORT_ACCEPT, readTabular, UnsupportedFileError, type TabularResult } from '../lib/tabular'
import { importSource, sourceLabel } from '../lib/import-source'
import ItemDialog from './manadsavslut/ItemDialog'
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
      if (await renewBankLink(account)) return
      setBankDlg({ open: true, renewFor: account.fronted_by })
    } catch (err) {
      showToast(bankErrorMessage(err))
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
  const duName = (p: Person | null | undefined) => (maSelf && p === maSelf ? `${nameOf(p)} (du)` : nameOf(p))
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
  useEffect(() => { document.title = 'Månadsavslut — Hemma·OS' }, [])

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
      showToast(err instanceof UnsupportedFileError ? err.message : 'Kunde inte läsa filen.')
      return
    }
    if (seq !== readSeq.current) return
    if (!parsed.headers.length || !parsed.rows.length) { showToast('That file has no rows to import.'); return }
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
  // Those are only a hint, so a failed read falls back to item history alone.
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
    const parts = [add + ' item' + (add === 1 ? '' : 's') + ' to add']
    if (refundIncl) parts.push(refundIncl + ' refund' + (refundIncl === 1 ? '' : 's') + ' included')
    if (pend) parts.push(pend + ' to ask later')
    if (dup) parts.push(dup + ' possible duplicate' + (dup === 1 ? '' : 's'))
    if (excl) parts.push(excl + ' excluded')
    if (invalidAmount) parts.push(invalidAmount + ' without an amount')
    if (invalidDate) parts.push(invalidDate + ' with an invalid date')
    if (importCfg.origin === 'bank' && importCfg.skipped) parts.push(importCfg.skipped === 1 ? '1 transaktion kunde inte läsas' : importCfg.skipped + ' transaktioner kunde inte läsas')
    return parts.join(' · ')
  }, [importCfg, monthFilter]) // eslint-disable-line react-hooks/exhaustive-deps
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
    if (importCfg.mapping.enter_amount == null) { showToast('Pick the amount column first.'); return }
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
        description: clean(cellAt(row, importCfg.mapping.description)) || '(no description)',
        enter_amount: t.charge, split: fields.split, pending: fields.pending, fronted_by: importCfg.frontedBy, owed_by: fields.owed_by, source: importSource(importCfg.file.name, importCfg.parsed),
      }))
    })
    if (!drafts.length) { showToast('Nothing selected to add.'); return }
    try {
      const savedRows = await Store.addItems(drafts)
      cancelImport(); await refresh(); flashSaved()
      showToast('Added ' + savedRows.length + ' item' + (savedRows.length === 1 ? '' : 's') + '.')
    } catch (err) { saveErr(err) }
  }

  // Bank feed commit (plan 169). Order matters: the items are written FIRST and
  // the inbox rows are only marked decided once that succeeded. If addItems
  // throws, nothing about the inbox changed and the triage stays open. If it
  // succeeds but the inbox update fails, the items are saved and the rows stay
  // 'new': the next fetch re-offers them, and flagDuplicates pre-excludes them
  // against the items just saved, so this is not a double-charge path.
  async function confirmBankImport(cfg: BankImportCfg) {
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
        date_purchased: r.date_purchased, description: clean(r.description) || '(no description)',
        enter_amount: t.charge, split: fields.split, pending: fields.pending, fronted_by: r.frontedBy, owed_by: fields.owed_by,
        source: 'bank:' + r.inboxId,
      }))
    })
    let n = 0
    try {
      if (drafts.length) n = (await Store.addItems(drafts)).length
    } catch (err) { saveErr(err); return }
    let marked = true
    try {
      await Bank.markInbox(includedIds, 'imported')
      await Bank.markInbox(excludedIds, 'dismissed')
    } catch { marked = false }
    cancelImport(); await refresh(); flashSaved()
    showToast(marked
      ? (n ? 'Added ' + n + ' item' + (n === 1 ? '' : 's') + '.' : 'Inga poster lades till.')
      : 'Sparat, men banklistan kunde inte uppdateras')
  }

  // ── Bank feed: fetch ─────────────────────────────────────────────────────
  async function fetchBank() {
    if (bankBusy) return
    setBankBusy(true)
    try {
      // "since" refers to the last successful fetch BEFORE this one.
      const prevSync = ownBankAccounts.map(a => a.last_sync_at).filter((d): d is string => !!d).sort().pop()
      const results = await Bank.syncBanks()
      const accounts = await Bank.listBankAccounts()
      setBankAccounts(accounts)
      const nameOf = (id: string) => accounts.find(a => a.id === id)?.display_name ?? 'kontot'
      setBankNotices(results.filter(r => r.error).map(r => ({ accountId: r.id, name: nameOf(r.id), error: r.error! })))
      const skipped = results.reduce((s, r) => s + (r.skipped || 0), 0)
      const inbox = await Bank.listNewInbox()
      const skippedNote = skipped ? ' · ' + (skipped === 1 ? '1 transaktion' : skipped + ' transaktioner') + ' kunde inte läsas' : ''
      if (!inbox.length) {
        showToast('Inga nya transaktioner' + (prevSync ? ' sedan ' + prevSync.slice(0, 10) : '') + skippedNote)
        return
      }
      const rows: BankTriageRow[] = inbox.map(r => ({ inboxId: r.id, accountId: r.account_id, date_purchased: r.date_purchased, description: r.description, charge: r.charge, frontedBy: r.frontedBy }))
      const history = await loadTreatmentHistory()
      historyRef.current = history
      const triage: TriageRow[] = deriveBankTriage(rows, items, history).map(d => ({ ...d, classification: startingClass(d, defaultClass) }))
      setImportCfg({ origin: 'bank', rows, triage, skipped })
    } catch (err) {
      showToast(bankErrorMessage(err))
    } finally {
      setBankBusy(false)
    }
  }

  // ── Derived ────────────────────────────────────────────────────────────────
  // "Ask later" items have no agreed split yet, so they're excluded from the
  // balance and the settle scope, and only surfaced as an "awaiting a decision" count.
  const open = useMemo(() => items.filter(it => !it.paid && !it.pending), [items])
  const pendingCount = useMemo(() => items.filter(it => !it.paid && it.pending).length, [items])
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
    const reasonLabels: Record<Store.MonthEndItemReadReasonCode, string> = {
      invalid_array: 'ogiltig lista',
      invalid_boolean: 'ogiltigt ja/nej-värde',
      invalid_date: 'ogiltigt datum',
      invalid_datetime: 'ogiltig skapad tid',
      invalid_number: 'ogiltigt tal',
      invalid_object: 'ogiltig post',
      invalid_reference: 'ogiltig koppling',
      invalid_string: 'ogiltig text',
      duplicate_id: 'dubblett',
      invalid_value: 'ogiltigt värde',
    }
    const reasons = [...new Set(itemRead.diagnostics.map((diagnostic) => {
      const label = diagnostic.code === 'invalid_date' && diagnostic.fieldPath.endsWith('.date_purchased')
        ? 'ogiltigt köpdatum'
        : reasonLabels[diagnostic.code]
      return diagnostic.shape ? `${label} (${diagnostic.shape})` : label
    }))]
    return itemRead.rejectedRowCount + ' ' + (itemRead.rejectedRowCount === 1 ? 'post' : 'poster') + ' avvisades' + (reasons.length ? ' · ' + reasons.join(', ') : '')
  }, [itemRead])
  const authoritativeEmpty = itemRead?.source === 'cloud' && !itemRead.degraded && itemRead.rows.length === 0
  const showImport = items.length > 0 || authoritativeEmpty

  // ── Handlers ───────────────────────────────────────────────────────────────
  // A failed cloud write now throws (the pre-Supabase store never did); report it
  // via a toast instead of leaving an unhandled rejection + a half-updated UI.
  function saveErr(err: unknown) {
    showToast(persistenceErrorMessage(err))
  }
  async function handleSaveItem(rec: Omit<Item, 'id' | 'created_at'>) {
    try {
      if (itemDlg.id) await Store.updateItem(itemDlg.id, { date_purchased: rec.date_purchased, description: rec.description, enter_amount: rec.enter_amount, split: rec.split, amount: rec.amount, fronted_by: rec.fronted_by, owed_by: rec.owed_by, note: rec.note, personal_items: rec.personal_items, personal_a: rec.personal_a, personal_b: rec.personal_b })
      else await Store.addItem(rec)
      await refresh(); flashSaved(); setItemDlg({ open: false, id: null }); showToast(itemDlg.id ? 'Item updated.' : 'Item added.')
    } catch (err) { saveErr(err) }
  }
  async function deleteItem(id: string) { if (!(await confirm({ title: 'Delete this item?' }))) return; try { await Store.removeItem(id); await refresh(); flashSaved(); showToast('Item deleted.') } catch (err) { saveErr(err) } }
  // Picking a side both sets the type AND resolves any pending flag in one write.
  async function toggleType(it: Item, split: boolean) { try { await Store.updateItem(it.id, { split, amount: computeOwed(it.enter_amount, split, it.fronted_by, it.personal_a, it.personal_b), pending: false }); await refresh(); flashSaved() } catch (err) { saveErr(err) } }
  // Park a decided item as "ask later" (the existing-item flag path).
  async function flagPending(it: Item) { try { await Store.updateItem(it.id, { pending: true }); await refresh(); flashSaved() } catch (err) { saveErr(err) } }
  async function clearOpen() {
    const openItems = items.filter(it => !it.paid)
    const openIds = openItems.map(it => it.id)
    if (!openIds.length) { showToast('No open items to delete.'); return }
    const pend = openItems.filter(it => it.pending).length
    const pendNote = pend ? ' (including ' + pend + ' “ask later” item' + (pend === 1 ? '' : 's') + ')' : ''
    if (!(await confirm({
      title: 'Delete all ' + openIds.length + ' open item' + (openIds.length === 1 ? '' : 's') + '?',
      message: 'Settled items are kept.' + pendNote + ' This can’t be undone.',
    }))) return
    try { const n = await Store.removeItems(openIds); await refresh(); flashSaved(); showToast('Deleted ' + n + ' open item' + (n === 1 ? '' : 's') + '.') } catch (err) { saveErr(err) }
  }
  async function confirmSettle(draft: Omit<Payment, 'id' | 'created_at'>) {
    try {
      const p = await Store.settle(draft); setSettleDlg(false); await refresh(); flashSaved()
      showToast(p.amount > 0 ? 'Settled — ' + fmtMoney(p.amount) + ' closed.' : 'Items closed.')
    } catch (err) { saveErr(err) }
  }
  async function reopen(id: string) { if (!(await confirm({ title: 'Reopen this settlement?', message: 'Its items become open again.', confirmLabel: 'Öppna igen', danger: false }))) return; try { await Store.removePayment(id); await refresh(); flashSaved(); showToast('Settlement reopened.') } catch (err) { saveErr(err) } }
  async function handleSaveSettings(patch: Partial<MonthEndSettings>) { try { await Store.saveSettings(patch); await refresh(); flashSaved(); setSettingsDlg(false); showToast('Settings saved.') } catch (err) { saveErr(err) } }

  async function handleExport() {
    const text = await Store.exportJSON()
    const blob = new Blob([text], { type: 'application/json' })
    const url = URL.createObjectURL(blob); const a = document.createElement('a'); a.href = url; a.download = 'manadsavslut-backup-' + todayISO() + '.json'; a.click(); URL.revokeObjectURL(url)
    showToast('Backup downloaded.')
  }
  async function handleImport(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0]; if (!file) return
    try { const added = await Store.importJSON(await file.text()); await refresh(); flashSaved(); showToast('Imported ' + added.items + ' item' + (added.items === 1 ? '' : 's') + ' and ' + added.payments + ' settlement' + (added.payments === 1 ? '' : 's') + '.') }
    catch (err) { showToast((err as Error).message || 'Could not import that file.') }
    e.target.value = ''
  }

  // ── Balance display ──────────────────────────────────────────────────────
  const pendingNote = pendingCount ? ' · ' + pendingCount + ' awaiting a decision' : ''
  // balValue null → render an em-dash; a number → an animated figure.
  let balLabel: string, balValue: number | null, balSub: string
  if (!open.length && pendingCount) { balLabel = 'Nothing to settle yet'; balValue = null; balSub = pendingCount + ' awaiting a decision' }
  else if (!open.length) { balLabel = 'All settled'; balValue = null; balSub = 'Nothing outstanding.' }
  else if (!bal.from || bal.amount <= 0) { balLabel = 'Even'; balValue = 0; balSub = open.length + ' open item' + (open.length === 1 ? '' : 's') + ' · they cancel out' + pendingNote }
  else { balLabel = duName(bal.from) + ' owes ' + duName(bal.to); balValue = bal.amount; balSub = 'across ' + open.length + ' open item' + (open.length === 1 ? '' : 's') + pendingNote }

  // ── Render ────────────────────────────────────────────────────────────────
  return (
    <div className={'ma-root' + (active ? ' vt-page' : '')}>
      <PageHeader
        backTo="/manadsavslut"
        title="Månadsavslut"
        tagline="Reconcile shared spending and settle up — the month-end close"
        saveVisible={saved}
        actions={<>
          <button className="btn btn-ghost theme-toggle-btn" onClick={() => setSettingsDlg(true)} title="Settings" aria-label="Settings"><Icon icon={Settings2} size={18} /></button>
          <ThemeToggle />
        </>}
      />

      <main className="wrap">

        {!itemRead && (
          <section className="card" role="status" aria-live="polite">
            <p className="empty">
              {items.length
                ? 'Visar den senast sparade kopian medan posterna kontrolleras mot molnet…'
                : 'Läser in sparade poster…'}
            </p>
          </section>
        )}

        {itemRead?.degraded && (
          <section className="card" role="alert">
            <div className="card-head"><h2>Poster behöver kontrolleras</h2></div>
            {itemRead.allCloudRowsRejected ? (
              <>
                <p>Sparade poster finns i molnet men kunde inte läsas säkert.</p>
                <p className="empty">
                  {itemRead.source === 'cache' && items.length
                    ? 'Den senast läsbara kopian visas tills molnposterna kan läsas igen.'
                    : 'Inga poster visas förrän de kan läsas utan att osäkra värden släpps igenom.'}
                </p>
              </>
            ) : itemRead.source === 'cache' ? (
              <>
                <p>Molnet kunde inte nås. Poster från den senast sparade kopian visas och är inte bekräftade som aktuella.</p>
                {!items.length && <p className="empty">Den lokala kopian är tom, men molnläget kunde inte bekräftas.</p>}
              </>
            ) : itemRead.source === 'unavailable' ? (
              <p>Kunde inte hämta sparade poster. Försök igen för att avgöra vilka poster som finns.</p>
            ) : (
              <p>{itemRead.rejectedRowCount === 1 ? 'En sparad post' : itemRead.rejectedRowCount + ' sparade poster'} kunde inte läsas säkert. Övriga poster visas.</p>
            )}
            {readDiagnostic && <p className="empty">Diagnos: {readDiagnostic}.</p>}
            <button type="button" className="btn btn-primary" onClick={() => void refresh()} disabled={itemsLoading}>
              {itemsLoading ? 'Försöker…' : 'Försök igen'}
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
          <button type="button" className="btn btn-primary balance-settle" disabled={!open.length} onClick={() => setSettleDlg(true)}>Settle up</button>
        </section>
        )}

        {/* ── Import a card statement ── */}
        {showImport && (
        <section className="card import-card">
          <div className="card-head">
            <h2>Importera kontoutdrag <span className="card-en">· Import a statement</span></h2>
            {!importCfg && ownBankAccounts.length > 0 && (
              <div className="card-actions">
                <button type="button" className="btn btn-ghost ma-bank-fetch" onClick={() => void fetchBank()} disabled={bankBusy} aria-busy={bankBusy}>
                  {bankBusy ? 'Hämtar…' : 'Hämta nya transaktioner'}
                </button>
              </div>
            )}
          </div>
          {!importCfg && expiringBankAccounts.length > 0 && (
            <ul className="ma-bank-notices" aria-label="Bankkopplingar som går ut">
              {expiringBankAccounts.map(a => {
                const date = formatConsentDate(a.consent_valid_until)
                const expired = consentStatus(a.consent_valid_until, Date.now()).state === 'expired'
                return (
                  <li key={a.id} className="ma-bank-notice">
                    <span className="ma-bank-notice-text">
                      <Icon icon={TriangleAlert} size={15} />
                      {`Bankkopplingen till ${a.display_name} ${expired ? 'gick ut' : 'går ut'} ${date}`}
                    </span>
                    <button type="button" className="btn btn-ghost" disabled={renewingBank !== null} aria-busy={renewingBank === a.id}
                      aria-label={'Förnya kopplingen till ' + a.display_name} onClick={() => void renewBank(a.id)}>
                      {renewingBank === a.id ? 'Öppnar banken…' : 'Förnya'}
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
                  <span>{n.error === 'consent_expired' ? `Kopplingen till ${n.name} har gått ut`
                    : n.error === 'bank_unavailable' ? 'Banken svarar inte just nu — försök igen senare eller ladda upp en CSV'
                    : `Något gick fel vid hämtningen från ${n.name}`}</span>
                  {n.error === 'consent_expired' && (
                    <button type="button" className="btn btn-ghost" disabled={renewingBank !== null} aria-busy={renewingBank === n.accountId} onClick={() => void renewBank(n.accountId)}>{renewingBank === n.accountId ? 'Öppnar banken…' : 'Förnya'}</button>
                  )}
                </li>
              ))}
            </ul>
          )}
          {!importCfg ? (
            <>
            <FileDropzone isDragging={isDragging} onDragChange={setIsDragging} inputRef={fileInputRef}
              onFiles={files => { if (files[0]) handleFile(files[0]) }} accept={IMPORT_ACCEPT}>
              <p className="dropzone-lead">Drop a card-statement <strong>.csv</strong> or <strong>.xlsx</strong> here, or <span className="link-btn">browse</span>.</p>
              <p className="dropzone-hint">Swedish or English headers · comma, semicolon or Excel · we map the columns for you.</p>
            </FileDropzone>
            {!items.length && (
              <div className="import-secondary">
                <span className="import-or">or</span>
                <button type="button" className="btn btn-ghost" onClick={() => setItemDlg({ open: true, id: null })}>+ Add item manually</button>
              </div>
            )}
            </>
          ) : (
            <div className="import-config">
              {fileCfg && (<>
              <div className="import-filebar">
                <span className="file-pill">{fileCfg.file.name} · {fileCfg.parsed.rows.length} rows · {sourceLabel(fileCfg.parsed)}</span>
                <button type="button" className="link-btn" onClick={cancelImport}>Choose a different file</button>
              </div>
              <div className="config-grid">
                {fileCfg.parsed.sheets.length > 1 && (
                  <div className="config-field">
                    <label htmlFor="ma-import-sheet">Vilket blad?</label>
                    <select id="ma-import-sheet" className="select" value={fileCfg.parsed.sheet ?? ''}
                      onChange={e => handleFile(fileCfg.file, e.target.value)}>
                      {fileCfg.parsed.sheets.map(s => <option key={s} value={s}>{s}</option>)}
                    </select>
                  </div>
                )}
                {([['date_purchased', 'Date column'], ['description', 'Description column'], ['enter_amount', 'Amount column']] as const).map(([k, lbl]) => (
                  <div key={k} className="config-field">
                    <label htmlFor={'ma-map-' + k}>{lbl}</label>
                    <select id={'ma-map-' + k} className="select" value={fileCfg.mapping[k] ?? ''} onChange={e => reDerive({ mapping: { ...fileCfg.mapping, [k]: e.target.value !== '' ? Number(e.target.value) : null } })}>
                      <option value="">— none —</option>
                      {fileCfg.parsed.headers.map((h, i) => <option key={i} value={i}>{h || 'Column ' + (i + 1)}</option>)}
                    </select>
                  </div>
                ))}
              </div>
              <div className="config-grid">
                <div className="config-field">
                  <label>Whose card is this?</label>
                  <Segmented value={fileCfg.frontedBy} onChange={v => reDerive({ frontedBy: v })} options={[{ v: "a" as Person, label: duName("a") }, { v: "b" as Person, label: duName("b") }]} />
                  <p className="config-note">{duName(otherPerson(fileCfg.frontedBy))} owes their share of the split / “owes all” rows.</p>
                </div>
              </div>
              </>)}
              {bankCfg && (
                <div className="import-filebar">
                  <span className="file-pill">Bank · {bankCfg.rows.length} transaktion{bankCfg.rows.length === 1 ? '' : 'er'}</span>
                  <button type="button" className="link-btn" onClick={cancelImport}>Avbryt</button>
                </div>
              )}
              {triageMonths.length > 0 && (
                <div className="config-grid">
                  <div className="config-field">
                    <label htmlFor="ma-triage-month">Månad</label>
                    <select id="ma-triage-month" className="select" value={monthFilter} onChange={e => setMonthChoice(e.target.value)}>
                      <option value="all">Alla månader</option>
                      {triageMonths.map(mk => <option key={mk} value={mk}>{monthLabel(mk).toLowerCase()}</option>)}
                    </select>
                    {hiddenCount > 0 && (
                      <p className="config-note">{bankCfg
                        ? (hiddenCount === 1 ? '1 transaktion i andra månader visas inte — den ligger kvar till nästa gång' : hiddenCount + ' transaktioner i andra månader visas inte — de ligger kvar till nästa gång')
                        : (hiddenCount === 1 ? '1 rad i andra månader importeras inte' : hiddenCount + ' rader i andra månader importeras inte')}</p>
                    )}
                  </div>
                </div>
              )}
              <div className="config-grid">
                <div className="config-field config-field-treatment">
                  <label>Default treatment per row</label>
                  <Segmented responsive value={defaultClass} onChange={v => { setDefaultClass(v); setAllClass(v) }} options={[{ v: 'split' as Treatment, label: 'Split 50/50' }, { v: 'full' as Treatment, label: 'Owes all' }, { v: 'pending' as Treatment, label: 'Ask later' }, { v: 'exclude' as Treatment, label: 'Exclude' }]} />
                  <p className="config-note">Set per row below, or change them all at once.</p>
                </div>
              </div>
              <div className="triage-bar">
                <span className="triage-summary">{triageSummary}</span>
                <span className="triage-hint">Tip: change “Default treatment” to set every row at once.</span>
              </div>
              <div className="table-wrap triage-wrap">
                <table className="data-table table-cards triage-table">
                  <thead><tr><th className="col-treat">Treatment</th><th className="col-date">Date</th><th>Description</th><th className="num">Amount</th></tr></thead>
                  <tbody>
                    {importCfg.triage.map((t, i) => {
                      if (!rowVisible(i)) return null
                      const bankRow = bankCfg ? bankCfg.rows[i] : null
                      const row = fileCfg ? fileCfg.parsed.rows[i] : []
                      const date = bankRow ? bankRow.date_purchased : fileCfg ? canonicalImportDate(row, fileCfg.mapping) : null
                      const isAmt = t.kind === 'charge' || t.kind === 'refund'
                      const rowClass = date === null || !isAmt ? 'is-excluded' : t.duplicate ? 'is-dup' : t.classification === 'exclude' ? 'is-excluded' : t.classification === 'pending' ? 'is-pending' : ''
                      return (
                        <tr key={i} className={rowClass}>
                          <td className="col-treat">
                            {date === null ? <span className="treat-na">invalid date</span> : isAmt ? (
                              <Segmented small responsive value={t.classification} onChange={v => setImportCfg(cfg => cfg ? { ...cfg, triage: cfg.triage.map((r, j) => j === i ? { ...r, classification: v } : r) } : cfg)}
                                options={[{ v: 'split' as Treatment, label: 'Split' }, { v: 'full' as Treatment, label: 'All' }, { v: 'pending' as Treatment, label: 'Ask later' }, { v: 'exclude' as Treatment, label: 'Skip' }]} />
                            ) : <span className="treat-na">no amount</span>}
                          </td>
                          <td className="col-date">{date ?? 'Ogiltigt datum'}</td>
                          <td className="col-desc">
                            {bankRow ? bankRow.description : fileCfg ? cellAt(row, fileCfg.mapping.description) : ''}
                            {bankRow && <span className="row-flag ma-person-pill">{duName(bankRow.frontedBy)}</span>}
                            {t.kind === 'refund' && <span className="row-flag row-flag-refund">refund</span>}
                            {isAmt && t.classification === 'pending' && <span className="row-flag row-flag-pending">ask later</span>}
                            {isAmt && !t.duplicate && t.suggested !== null && t.classification === t.suggested && (
                              <span className="row-flag row-flag-suggest" title="Samma val som förra gången för den här butiken på det här kortet">Förslag</span>
                            )}
                            {isAmt && t.duplicate && <span className="row-flag">possible duplicate</span>}
                          </td>
                          <td className={'num col-amt' + (t.kind === 'refund' ? ' is-neg' : '')}>{isAmt ? fmtMoney(t.charge) : '—'}</td>
                        </tr>
                      )
                    })}
                  </tbody>
                </table>
              </div>
              <div className="import-actions">
                <button type="button" className="btn btn-ghost" onClick={cancelImport}>Cancel</button>
                <button type="button" className="btn btn-primary" disabled={bankCfg ? visibleCount === 0 : (addCount === 0 || fileCfg?.mapping.enter_amount == null)} onClick={confirmImport}>{addCount ? 'Add ' + addCount + ' item' + (addCount === 1 ? '' : 's') : bankCfg ? 'Avfärda alla' : 'Nothing to add'}</button>
              </div>
            </div>
          )}
        </section>
        )}

        {items.length > 0 && (<>
        {/* ── Items ── */}
        <section className="card">
          <div className="card-head">
            <h2>Poster <span className="card-en">· Items</span></h2>
            <span className="count-pill">{filteredItems.length}</span>
            <div className="card-actions">
              <Segmented value={currentFilter} onChange={setCurrentFilter} ariaLabel="Filter items"
                options={[{ v: 'open' as const, label: 'Open' }, { v: 'pending' as const, label: 'Ask later' }, { v: 'all' as const, label: 'All' }, { v: "a" as const, label: duName("a") }, { v: "b" as const, label: duName("b") }]} />
              <button type="button" className="btn btn-ghost" onClick={() => setItemDlg({ open: true, id: null })}>+ Add item</button>
              <DropdownMenu.Root>
                <DropdownMenu.Trigger className="icon-btn" aria-label="More item actions" title="More actions">
                  <Icon icon={EllipsisVertical} size={16} />
                </DropdownMenu.Trigger>
                <DropdownMenu.Portal>
                  <DropdownMenu.Content className="kebab-menu" align="end" sideOffset={6}>
                    <DropdownMenu.Item className="kebab-item kebab-danger" disabled={!items.some(it => !it.paid)} onSelect={clearOpen}>
                      Delete all open
                    </DropdownMenu.Item>
                  </DropdownMenu.Content>
                </DropdownMenu.Portal>
              </DropdownMenu.Root>
            </div>
          </div>
          <motion.div key={currentFilter} initial={{ opacity: 0, y: 4 }} animate={{ opacity: 1, y: 0 }}
            transition={{ duration: reduceMotion ? 0 : 0.13, ease: [0.22, 1, 0.36, 1] }}>
            {!filteredItems.length ? (
              <p className="empty">{items.length ? 'No items match this filter.' : 'No items yet. Import a statement above, or add one manually.'}</p>
            ) : (
              <div className="table-wrap">
                <table className="data-table table-cards items-table">
                  <thead><tr><th className="col-date">Date</th><th>Item</th><th>Paid by</th><th>Owes</th><th>Type</th><th className="num">Charge</th><th className="num">Owed</th><th>Status</th><th className="col-act"></th></tr></thead>
                  <tbody>
                    {filteredItems.map(it => (
                      <tr key={it.id} className={it.paid ? 'is-settled' : it.pending ? 'is-pending' : ''}>
                        <td className="col-date">{it.date_purchased}</td>
                        <td className="col-desc">{it.description}{it.note && <span className="row-note"> {it.note}</span>}{it.personal_items?.length > 0 && <span className="personal-flag" title="Has personal items carved out before the split">• personal</span>}</td>
                        <td className="col-payer">{duName(it.fronted_by)}</td>
                        <td className="col-owes">{duName(it.owed_by)}</td>
                        <td className="col-type">
                          {it.paid ? (it.split ? 'Split' : 'All') : (
                            // Pending → toggle shows NEITHER side active (a choice is owed); picking
                            // either resolves it. A decided open row also gets an ⏰ to re-park it.
                            <>
                              <Segmented small value={it.pending ? '' : (it.split ? 'split' : 'full')} onChange={v => toggleType(it, v === 'split')} options={[{ v: 'split' as const, label: 'Split' }, { v: 'full' as const, label: 'All' }]} />
                              {!it.pending && <button type="button" className="icon-btn ask-btn" title="Ask later" aria-label="Ask later" onClick={() => flagPending(it)}>⏰</button>}
                            </>
                          )}
                        </td>
                        <td className="num col-charge">{fmtMoney(it.enter_amount)}</td>
                        <td className="num col-owed">{fmtMoney(it.amount)}</td>
                        <td className="col-status">{it.paid ? <span className="tag tag-settled">Settled</span> : it.pending ? <span className="tag tag-pending">Ask later</span> : <span className="tag tag-open">Open</span>}</td>
                        <td className="col-act">
                          {it.paid
                            ? <span className="row-lock" title="Settled — reopen its settlement to edit">🔒</span>
                            : <>
                                <button type="button" className="icon-btn" title="Edit" aria-label="Edit" onClick={() => setItemDlg({ open: true, id: it.id })}><Icon icon={Pencil} /></button>
                                <button type="button" className="icon-btn" data-del title="Delete" aria-label="Delete" onClick={() => deleteItem(it.id)}><Icon icon={X} /></button>
                              </>}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </motion.div>
        </section>

        {/* ── Insights ── */}
        <section className="card">
          <div className="card-head">
            <h2>Insikter <span className="card-en">· Insights</span></h2>
            <div className="card-actions">
              <Segmented value={insightsPeriod} onChange={setInsightsPeriod} ariaLabel="Insights period"
                options={[{ v: 'month' as const, label: 'This month' }, { v: '3m' as const, label: '3 mo' }, { v: 'all' as const, label: 'All' }]} />
            </div>
          </div>
          {!periodItems.length ? (
            <p className="empty">{items.length ? 'No spending in this period.' : 'No spending to analyse yet. Import a statement to see where the money goes.'}</p>
          ) : (
            <>
              {groc && groc.total > 0 && (
                <div className="insight-highlight">
                  <span className="ih-icon" aria-hidden="true">🛒</span>
                  <div className="ih-main">
                    <span className="ih-label">Groceries</span>
                    <span className="ih-amount">{M(groc.total)}</span>
                    <span className="ih-sub">{grocPct}% of shared spending · {groc.count} purchase{groc.count === 1 ? '' : 's'}</span>
                  </div>
                </div>
              )}
              <h3 className="insight-h">Spending by category</h3>
              <div className="bars">
                {cats.map((c, i) => {
                  const max = cats.length ? cats[0].total : 0
                  const pct = max > 0 ? Math.max(2, Math.round(c.total / max * 100)) : 0
                  // Colour by rank from the shared data-viz ramp — largest is the
                  // strongest green, stepping down the staircase; never plain grey
                  // for real data (plan 63). cats is already sorted largest-first.
                  const barColor = 'var(--cat-' + (Math.min(i, 7) + 1) + ')'
                  return (
                    <div key={c.key} className="bar-row">
                      <span className="bar-label">{c.label}</span>
                      <span className="bar-track"><span className="bar-fill" style={{ width: pct + '%', background: barColor }} /></span>
                      <span className="bar-val num">{M(c.total)}</span>
                    </div>
                  )
                })}
              </div>
              {byMonth.length > 1 && (
                <>
                  <h3 className="insight-h">Groceries by month</h3>
                  <GroceryTrendChart data={byMonth} formatMoney={fmtMoney} />
                </>
              )}
            </>
          )}
        </section>
        </>)}

        {/* ── Settlement history ── */}
        <section className="card">
          <div className="card-head">
            <h2>Tidigare avslut <span className="card-en">· History</span></h2>
            <span className="count-pill">{payments.length}</span>
          </div>
          {!payments.length && <p className="empty">No settlements yet. Once you settle a month’s shared spending, it’s archived here.</p>}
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
                    <span className="history-transfer">{p.from_person && p.amount > 0 ? <>{duName(p.from_person)} → {duName(p.to_person)} · <strong>{fmtMoney(p.amount)}</strong></> : 'Even — no transfer'}</span>
                    <span className="history-meta">{linked.length} item{linked.length === 1 ? '' : 's'} · {fmtMoney(gross)}</span>
                  </button>
                  <Collapse open={isOpen}>
                  <ul className="history-list">
                    {linked.map(it => {
                      const entries = it.personal_items || []
                      const psums = personalSums(entries)
                      const rowInner = (
                        <>
                          <span className="hl-date">{it.date_purchased || when}</span>
                          <span className="hl-desc">{it.description}</span>
                          <span className="hl-payer">{duName(it.fronted_by)} paid {fmtMoney(it.enter_amount)}</span>
                          {entries.length > 0 && (
                            <span className="hl-personal">(personal: {psums.a > 0 && (duName('a') + ' ' + fmtMoney(psums.a))}{psums.a > 0 && psums.b > 0 ? ' · ' : ''}{psums.b > 0 && (duName('b') + ' ' + fmtMoney(psums.b))})</span>
                          )}
                          <span className="hl-arrow">→</span>
                          <span className="hl-amt num">{duName(it.owed_by)} owes {fmtMoney(it.amount)}</span>
                          <span className="hl-type">{it.split ? 'Split' : 'All'}</span>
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
                  <div className="history-actions"><button type="button" className="link-btn" onClick={() => reopen(p.id)}>Reopen settlement</button></div>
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
