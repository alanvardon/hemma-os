import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ChangeEvent } from 'react'
import { ArrowLeftRight, CalendarCheck, ChartPie, Check, CircleHelp, FileUp, Landmark, Lightbulb, Lock, Plus, ReceiptText, RefreshCw, Settings2, Trash2, Undo2 } from 'lucide-react'
import type { MenuEntry } from '../components/ActionMenu'
import { GuidePanel } from '../components/Explain'
import { m as explainM } from '../components/Explain.messages'
import { openHouseholdDialog } from '../components/HouseholdMenu'
import { useMessages } from '../components/LanguageProvider'
import { m as sharedM } from '../components/messages'
import { SHEET_QUERY } from '../components/sheetQuery'
import ToolBar, { type ToolBarAction, type ToolBarTab } from '../components/ToolBar'
import UndoToast from '../components/UndoToast'
import { useConfirm } from '../components/useConfirm'
import { useDisplayMenu } from '../components/useDisplayMenu'
import { useExplanations } from '../components/useExplanations'
import { useNoticeHeight } from '../components/useNoticeHeight'
import { usePersonIdentity } from '../components/usePersonIdentity'
import { usePersonNames } from '../components/usePersonNames'
import { useReadFailed } from '../components/useReadFailed'
import { useFigureAway, useToolView } from '../components/useToolView'
import { subscribeBankNotice, takeBankNotice } from '../lib/bank-callback'
import { stockholmTodayISO, todayISO } from '../lib/date'
import { inScope, monthKey, monthsLeft, netBalance, otherPerson, type Item, type Payment, type Person, type Treatment } from '../lib/manadsavslut'
import * as Store from '../lib/manadsavslut-store'
import { closedMonths, dayIn, monthTabs, nextMonth, openingMonth, settledMonths } from '../lib/month-end-page'
import { isCalm, rippleOn } from '../lib/page-motion'
import { PersistenceError } from '../lib/persistence-error'
import { shortcutLabel } from '../lib/shortcut'
import { useToolPageActive } from '../lib/toolTransition'
import { useMedia } from '../lib/useMedia'
import { useFileDrop } from './bolanekoll/useFileDrop'
import BankConnectionsDialog from './manadsavslut/BankConnectionsDialog'
import ItemDialog from './manadsavslut/ItemDialog'
import { m } from './manadsavslut/messages'
import PaymentPanel from './manadsavslut/PaymentPanel'
import SettingsDialog from './manadsavslut/SettingsDialog'
import { currencyState, fmtMoney } from './manadsavslut/shared'
import { useBankFeed } from './manadsavslut/useBankFeed'
import { useFileImport } from './manadsavslut/useFileImport'
import { useMonthEnd, type ItemDraft, type SettlementDraft } from './manadsavslut/useMonthEnd'
import { usePartnerLeft } from './manadsavslut/usePartnerLeft'
import { useSettlementTransfers } from './manadsavslut/useSettlementTransfers'
import { useSorting, type Purchase } from './manadsavslut/useSorting'
import ImportReview from './manadsavslut/views/ImportReview'
import { vm } from './manadsavslut/views/messages'
import MonthView from './manadsavslut/views/MonthView'
import PurchasesView, { type PurchaseFilter } from './manadsavslut/views/PurchasesView'
import ReadState from './manadsavslut/views/ReadState'
import type { Closing } from './manadsavslut/views/SettleStep'
import SpendingView from './manadsavslut/views/SpendingView'
import { useTriage } from './manadsavslut/views/useTriage'

// An address with a view that was here before (settle, sort) shows the first one.
const VIEWS = ['month', 'purchases', 'spending'] as const
const RIPPLES = '.btn-go, .btn-quiet, .ma-choice, .ma-kind, .ma-label, .tool-bar-tab, .tool-bar-add, .tool-bar-plus'

export default function Manadsavslut() {
  const t = useMessages(m)
  const v = useMessages(vm)
  const x = useMessages(explainM)
  const self = useMessages(sharedM).householdPeople.self
  const active = useToolPageActive('/manadsavslut')
  useLayoutEffect(() => { document.documentElement.classList.remove('calc-layout') }, [])
  useNoticeHeight()
  useEffect(() => { document.title = t.docTitle(t.toolName) }, [t])
  const sheet = useMedia(SHEET_QUERY)
  const displayMenu = useDisplayMenu()
  const confirm = useConfirm()
  const [explain, toggleExplain] = useExplanations()

  const main = useRef<HTMLElement>(null)
  const { view, addressOf, showView } = useToolView(VIEWS, main, () => closeSide())

  const monthEnd = useMonthEnd()
  const { items, payments, settings, read, loading, toast, showToast, undo, saved } = monthEnd
  const feed = useBankFeed({ showToast })
  const sorting = useSorting(monthEnd, feed)
  const transfers = useSettlementTransfers({ payments, undo, showToast, refresh: monthEnd.refresh })
  const file = useFileImport({ monthEnd, history: sorting.history })
  currencyState.current = settings.currency || 'SEK'

  // Plan 111: when the A/B slots are bound to the household's canonical people,
  // those names display live and the signed-in slot is marked "Du". Attribution
  // and transfer direction never change. Unmapped/unbound = legacy names, no Du.
  const identity = usePersonIdentity()
  const selfSlot = identity.myToolSlot('manadsavslut')
  const canonA = identity.personFor('manadsavslut', 'a')?.display_name
  const canonB = identity.personFor('manadsavslut', 'b')?.display_name
  const { a: aName, b: bName, nameOf } = usePersonNames(canonA ?? settings.person_a_name, canonB ?? settings.person_b_name)
  const duName = (p: Person | null | undefined) => (selfSlot && p === selfSlot ? self(nameOf(p)) : nameOf(p))
  const names = { a: aName, b: bName }

  // ── What there is ──
  const counts = usePartnerLeft(feed, monthEnd, sorting.saving)
  const news = useMemo(() => [...sorting.fresh, ...sorting.duplicates], [sorting.fresh, sorting.duplicates])
  const unsorted = news.length + sorting.talk.length
  // One month for the page: what is sorted, the sum, and what is settled. It stays when
  // nothing is left in it, once something was done there.
  const [chosenMonth, setChosenMonth] = useState<string | null>(null)
  const mine = useMemo(() => monthsLeft([...sorting.itemsNow.filter((item) => !item.paid), ...news].map((one) => one.date_purchased)), [sorting.itemsNow, news])
  // A settled month is done with, also when something waits in it. What the other one has
  // left there is not a reason to go back; when they have sorted it, it is open again.
  const closed = useMemo(() => closedMonths(sorting.itemsNow), [sorting.itemsNow])
  const todo = useMemo(() => mine.filter((key) => !closed.includes(key)), [mine, closed])
  const left = useMemo(() => monthsLeft([...mine, ...Object.keys(counts ?? {}).filter((key) => !closed.includes(key))].map((key) => key && key + '-01')), [mine, counts, closed])
  const settled = useMemo(() => settledMonths(items), [items])
  // While a month closes on screen, it is shown as it was.
  const [closing, setClosing] = useState<{ items: Item[]; month: string; left: string[]; state: Closing } | null>(null)
  const month = closing?.month ?? chosenMonth ?? openingMonth(todo.length ? todo : mine, settled, stockholmTodayISO())
  /** The month that was settled a moment ago: that is what is shown, also when something in it is left. */
  const [justSettled, setJustSettled] = useState<string | null>(null)
  const stay = () => { setChosenMonth(month); setJustSettled(null) }
  /** The month "everything open" was chosen from, to go back to. */
  const [before, setBefore] = useState<string | null>(null)
  const triage = useTriage({ sorting, feed, monthEnd, nameOf, self: selfSlot ?? null, month, onDecide: stay })
  /** Who looks at the page: also told by whose card is connected here. Only for what is shown where. */
  const viewer = selfSlot ?? (new Set(feed.own.map((account) => account.fronted_by)).size === 1 ? feed.own[0].fronted_by : null)
  const partnerName = selfSlot ? nameOf(otherPerson(selfSlot)) : v.month.theOther
  // With nothing saved here either, we don't know that nothing has been settled.
  const historyUnknown = useReadFailed('monthend_payments') && !payments.length
  const itemsOf = useCallback((payment: Payment) => items.filter((item) => item.payment_id === payment.id), [items])
  const cloudEmpty = read?.source === 'cloud' && !read.degraded && !items.length
  const hasSomething = items.length > 0 || payments.length > 0 || unsorted > 0 || feed.own.length > 0 || file.open || historyUnknown

  // ── Panels ──
  const [itemDlg, setItemDlg] = useState<{ open: boolean; id: string | null; date?: string }>({ open: false, id: null })
  const [settingsDlg, setSettingsDlg] = useState(false)
  const [guide, setGuide] = useState(false)
  const [paymentDlg, setPaymentDlg] = useState<{ open: boolean; id: string | null }>({ open: false, id: null })
  const [bankDlg, setBankDlg] = useState<{ open: boolean; renewFor: Person | null }>({ open: false, renewFor: null })
  const [filter, setFilter] = useState<PurchaseFilter>({ kind: 'all', payer: 'both', month: 'all' })
  const closeSide = () => { setGuide(false); setPaymentDlg((now) => ({ ...now, open: false })) }
  const openItem = (id: string | null, date?: string) => {
    closeSide()
    // What is changed there can't also be taken back as it was sorted.
    const purchase = id && sorting.purchases.find((one) => one.item?.id === id)
    if (purchase) triage.settled(purchase.id)
    setItemDlg({ open: true, id, date })
  }
  const openGuide = () => { closeSide(); setGuide(true) }
  const openPayment = (id: string) => { closeSide(); setPaymentDlg({ open: true, id }) }
  const showMonth = (key: string) => { closeSide(); if (key === 'all' && month !== 'all') setBefore(month); setChosenMonth(key); setJustSettled(null) }
  const purchaseActions = {
    onRelabel: (purchase: Purchase, how: Treatment, message: string) => { stay(); triage.settled(purchase.id); void sorting.relabel(purchase, how, message) },
    onOpen: (id: string) => openItem(id), onOpenPayment: openPayment,
    onSort: (purchase: Purchase) => { showMonth(monthKey(purchase.date_purchased)); showView('month') },
  }
  const openBank = (renewFor: Person | null = null) => { closeSide(); setBankDlg({ open: true, renewFor }) }
  const openImport = () => { closeSide(); file.start(); showView('month') }

  // The result of the bank-link redirect (handled in the app shell): shown once,
  // whether this page mounted before or after it arrived. The new card's purchases
  // come in at once.
  const { open: openFeed } = feed
  useEffect(() => {
    const show = () => { const notice = takeBankNotice(); if (notice) { showToast(notice); void openFeed(true) } }
    show()
    return subscribeBankNotice(show)
  }, [showToast, openFeed])

  const root = useRef<HTMLDivElement>(null)
  useEffect(() => (root.current ? rippleOn(root.current, RIPPLES) : undefined), [])

  // The big figure moves up into the top bar when it has been scrolled away.
  const [setFigure, figureAway] = useFigureAway()

  const dropping = useFileDrop(hasSomething || cloudEmpty, (files) => { if (files[0]) { closeSide(); showView('month'); void file.read(files[0]) } })

  // ── Settling ──
  // The sum goes to the settled month on screen, from a copy of how it was.
  const [settledCount, setSettledCount] = useState(0)
  const timers = useRef<ReturnType<typeof setTimeout>[]>([])
  useEffect(() => () => timers.current.forEach(clearTimeout), [])
  async function settle(draft: SettlementDraft): Promise<boolean> {
    const calm = isCalm()
    stay()
    const show = (state: Closing) => setClosing({ items: sorting.itemsNow, month, left, state })
    if (!calm) show(1)
    const kept = await monthEnd.settle(draft)
    if (kept) { triage.forget(); setJustSettled(month); setBefore(null) }
    if (!kept || calm) { setClosing(null); if (kept) setSettledCount((n) => n + 1); return kept }
    const at = (ms: number, run: () => void) => timers.current.push(setTimeout(run, ms))
    show(2)
    at(750, () => { setClosing(null); setSettledCount((n) => n + 1) })
    return kept
  }
  async function reopen(id: string) {
    const sure = await confirm({ title: t.history.confirmReopenTitle, message: transfers.isConfirmed(id) ? t.history.confirmReopenTransferred : t.history.confirmReopenMessage, confirmLabel: t.history.confirmReopen, danger: false })
    if (sure && await monthEnd.reopen(id)) setPaymentDlg((now) => ({ ...now, open: false }))
  }

  // ── Items ──
  const saveItem = (draft: ItemDraft) => monthEnd.saveItem(itemDlg.id, draft)
  async function deleteItem(item: Item) {
    if (await monthEnd.removeItem(item)) setItemDlg((now) => ({ ...now, open: false }))
  }
  async function deleteOpen() {
    const all = items.filter((item) => !item.paid)
    const sure = await confirm({ title: t.items.confirmClearTitle(all.length), message: t.items.confirmClearMessage(all.filter((item) => item.pending).length) })
    if (sure) await monthEnd.removeAllOpen()
  }

  // ── Backup ──
  async function exportBackup() {
    const url = URL.createObjectURL(new Blob([await Store.exportJSON()], { type: 'application/json' }))
    const link = Object.assign(document.createElement('a'), { href: url, download: `manadsavslut-backup-${todayISO()}.json` })
    link.click()
    URL.revokeObjectURL(url)
    showToast(t.toast.backupDownloaded)
  }
  async function importBackup(event: ChangeEvent<HTMLInputElement>) {
    const input = event.target
    const chosen = input.files?.[0]
    if (!chosen) return
    try {
      const added = await Store.importJSON(await chosen.text())
      undo.clear()
      await monthEnd.refresh()
      monthEnd.flashSaved()
      showToast(t.toast.imported(added.items, added.payments))
    } catch (error) {
      // Any other error is about the file, and brings its own text.
      if (error instanceof PersistenceError) { monthEnd.saveError(error); await monthEnd.refresh() }
      else showToast((error as Error).message || t.toast.importFailed)
    }
    input.value = ''
  }

  // ── Render ──
  // As the big figure on the first view.
  const monthBalance = netBalance(inScope(sorting.itemsNow, month).filter((item) => !item.paid && !item.pending))
  const tabs: ToolBarTab[] = !hasSomething ? [] : [
    { id: 'month', label: v.tabs.month, icon: CalendarCheck, to: addressOf('month'), count: unsorted, note: unsorted ? v.waiting(unsorted) : undefined },
    { id: 'purchases', label: v.tabs.purchases, icon: ReceiptText, to: addressOf('purchases') },
    { id: 'spending', label: v.tabs.spending, icon: ChartPie, to: addressOf('spending') },
  ]
  const connected = feed.own.length > 0
  // What the bank sends, and what it needs, is shown on the first view.
  const checkBank = () => { showView('month'); void feed.check() }
  /** On a phone this is how the bank is asked, whatever is shown. */
  const bank: ToolBarAction = feed.loaded && !connected
    ? { label: v.menu.connect, text: v.bar.connect, icon: Landmark, onSelect: () => openBank() }
    : { label: feed.checking ? v.bar.checkingLabel : v.menu.check, text: feed.checking ? v.bar.checking : v.bar.bank, icon: RefreshCw, busy: feed.checking, disabled: !feed.loaded, onSelect: checkBank }
  const add: MenuEntry[] = !hasSomething ? [] : [
    ...(sheet ? [] : [connected
      ? { id: 'bank', label: v.menu.check, hint: v.menu.checkHint, icon: Landmark, disabled: feed.checking, onSelect: checkBank }
      : { id: 'bank', label: v.menu.connect, hint: v.menu.connectHint, icon: Landmark, onSelect: () => openBank() }]),
    { id: 'file', label: v.menu.file, hint: v.menu.fileHint, icon: FileUp, onSelect: openImport },
    'separator',
    { id: 'purchase', label: v.menu.purchase, icon: Plus, onSelect: () => openItem(null) },
  ]
  const more: MenuEntry[] = [
    { id: 'undo', label: v.menu.undo, hint: undo.canUndo ? undo.message : undefined, icon: Undo2, shortcut: shortcutLabel('Z'), disabled: !undo.canUndo, onSelect: () => void undo.undo() },
    'separator',
    { id: 'guide', label: x.more, icon: CircleHelp, onSelect: openGuide },
    { id: 'help', label: explain ? x.hide : x.show, icon: Lightbulb, onSelect: toggleExplain },
    { id: 'banks', label: v.menu.banks, icon: Landmark, onSelect: () => openBank() },
    'separator',
    ...displayMenu,
    { id: 'settings', label: t.common.settings, icon: Settings2, onSelect: () => { closeSide(); setSettingsDlg(true) } },
    ...(view === 'purchases' ? ['separator', {
      id: 'delete-open', danger: true, icon: Trash2, label: v.menu.deleteOpen, disabled: !items.some((item) => !item.paid), onSelect: () => void deleteOpen(),
    }] satisfies MenuEntry[] : []),
  ]
  // A modal panel covers the messages, so the one on top shows them.
  const toastHost = itemDlg.open ? 'item' : sheet && paymentDlg.open ? 'payment' : 'page'
  const toasts = (<>
    <div className={'bk-toast' + (toast.show ? ' show' : '')} role="status" aria-live="polite">{toast.msg}</div>
    <UndoToast open={undo.open} message={undo.message} onUndo={() => void undo.undo()} onHold={undo.hold} />
  </>)

  return (
    <div ref={root} className={'ma-root tool-page panel-room' + (active ? ' vt-page' : '')}>
      <ToolBar path="/manadsavslut" title={t.toolName} tabs={tabs} current={view} add={add} more={more} action={bank} saveVisible={saved}
        figure={view === 'month' && figureAway && monthBalance.amount > 0 ? fmtMoney(Math.round(monthBalance.amount)) : null} />

      <main className="views" ref={main} tabIndex={-1} aria-label={hasSomething ? v.tabs[view] : undefined}>
        <ReadState read={read} loading={loading} hasItems={items.length > 0} onRetry={() => void monthEnd.refresh()} />

        {!hasSomething ? cloudEmpty && feed.loaded && (
          <section>
            <div className="ma-first">
              <h2>{v.empty.title}</h2>
              <p>{v.empty.text}</p>
              <div>
                <button type="button" className="btn-go is-tall" onClick={() => openBank()}>{v.empty.connect}</button>
                <button type="button" className="btn-quiet" onClick={openImport}>{v.empty.file}</button>
                <button type="button" className="btn-quiet" onClick={() => openItem(null)}>{v.empty.add}</button>
              </div>
            </div>
          </section>
        ) : (<>
          {view === 'month' && (file.open ? <section className="ma-sorting"><ImportReview file={file} duName={duName} /></section> : (
            <MonthView month={month} months={monthTabs(closing?.left ?? left, settled, month)} left={closing?.left ?? left} before={before} next={nextMonth(todo, month)} onMonth={showMonth} sorting={sorting} triage={triage} feed={feed} counts={counts}
              items={closing?.items ?? sorting.itemsNow} payments={payments} itemsOf={itemsOf} historyUnknown={historyUnknown} read={!!read} closing={closing?.state ?? null} celebrate={settledCount} justSettled={justSettled === month}
              self={selfSlot ?? null} viewer={viewer} partnerName={partnerName} undo={undo} nameOf={nameOf} figure={setFigure} actions={purchaseActions} adding={itemDlg.open} transfers={transfers} onAdd={() => openItem(null, dayIn(month, stockholmTodayISO()))}
              onSettle={settle} onRenew={(id) => void feed.renew(id, openBank)} onConnect={() => openBank()} onFile={openImport} />
          ))}
          {view === 'purchases' && (
            <PurchasesView purchases={sorting.purchases} filter={filter} setFilter={setFilter} explain={explain} nameOf={nameOf}
              ownMissing={connected && (feed.code || feed.decidedRead === 'failed')} onRetryOwn={() => void (feed.code ? feed.enterCode() : feed.readDecided())} actions={purchaseActions} onGuide={openGuide} />
          )}
          {view === 'spending' && <SpendingView items={items} explain={explain} onGuide={openGuide} />}
        </>)}
      </main>
      {dropping && <div className="drop-veil" aria-hidden="true"><p>{v.drop}</p></div>}

      <ItemDialog open={itemDlg.open} id={itemDlg.id} items={items} settings={settings} defaultClass={settings.default_split ? 'split' : 'full'} start={{ date: itemDlg.date, fronted: viewer ?? 'a' }} displayNames={names} selfSlot={selfSlot}
        onSave={saveItem} onDelete={(item) => void deleteItem(item)} onClose={() => setItemDlg((now) => ({ ...now, open: false }))} toasts={toastHost === 'item' && toasts} />
      <PaymentPanel open={paymentDlg.open} payment={payments.find((one) => one.id === paymentDlg.id) ?? null} items={items.filter((item) => item.payment_id === paymentDlg.id)} transfers={transfers} nameOf={duName}
        onReopen={(id) => void reopen(id)} onClose={() => setPaymentDlg((now) => ({ ...now, open: false }))} toasts={toastHost === 'payment' && toasts} />
      <GuidePanel open={guide} onClose={() => setGuide(false)} className="ma-dialog" title={v.guide.title} steps={[
        [Landmark, v.guide.bank, v.guide.bankText], [Lock, v.guide.private, v.guide.privateText],
        [ArrowLeftRight, v.guide.sort, v.guide.sortText], [Check, v.guide.settle, v.guide.settleText],
      ]} />
      <SettingsDialog open={settingsDlg} settings={settings} bound={!!canonA && !!canonB} boundNames={names} onManagePeople={openHouseholdDialog}
        onSave={(patch) => void monthEnd.saveSettings(patch).then((kept) => { if (kept) setSettingsDlg(false) })} onClose={() => setSettingsDlg(false)} onExport={() => void exportBackup()} onImport={(event) => void importBackup(event)}
        onOpenBank={() => { setSettingsDlg(false); openBank() }} />
      <BankConnectionsDialog open={bankDlg.open} presetPerson={bankDlg.renewFor} selfSlot={selfSlot} accounts={feed.accounts} myUserId={feed.userId} displayNames={names} duName={duName}
        onChanged={() => void feed.loadAccounts()} onClose={() => setBankDlg({ open: false, renewFor: null })} onToast={showToast} />

      {toastHost === 'page' && toasts}
    </div>
  )
}
