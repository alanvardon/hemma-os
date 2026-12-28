import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ChangeEvent } from 'react'
import { ArrowLeftRight, ChartPie, Check, CircleHelp, FileUp, Inbox, Landmark, Lightbulb, Lock, Plus, ReceiptText, Scale, Settings2, Trash2, Undo2 } from 'lucide-react'
import type { MenuEntry } from '../components/ActionMenu'
import { GuidePanel } from '../components/Explain'
import { m as explainM } from '../components/Explain.messages'
import { openHouseholdDialog } from '../components/HouseholdMenu'
import { useLang, useMessages } from '../components/LanguageProvider'
import { m as sharedM } from '../components/messages'
import { SHEET_QUERY } from '../components/sheetQuery'
import ToolBar, { type ToolBarTab } from '../components/ToolBar'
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
import { formatConsentDate } from '../lib/bank-consent'
import { stockholmTodayISO, todayISO } from '../lib/date'
import { inScope, monthKey, monthsLeft, monthToClose, netBalance, otherPerson, type Item, type Payment, type Person, type Treatment } from '../lib/manadsavslut'
import * as Store from '../lib/manadsavslut-store'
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
import SettleDialog from './manadsavslut/SettleDialog'
import { currencyState, fmtMoney } from './manadsavslut/shared'
import { useBankFeed } from './manadsavslut/useBankFeed'
import { useFileImport } from './manadsavslut/useFileImport'
import { useMonthEnd, type ItemDraft } from './manadsavslut/useMonthEnd'
import { useSorting, type Purchase } from './manadsavslut/useSorting'
import type { Closing } from './manadsavslut/views/Balance'
import BankBox from './manadsavslut/views/BankBox'
import ImportReview from './manadsavslut/views/ImportReview'
import { vm } from './manadsavslut/views/messages'
import PurchasesView, { type PurchaseFilter } from './manadsavslut/views/PurchasesView'
import ReadState from './manadsavslut/views/ReadState'
import SettleView from './manadsavslut/views/SettleView'
import SortScreen from './manadsavslut/views/SortScreen'
import SortView from './manadsavslut/views/SortView'
import SpendingView from './manadsavslut/views/SpendingView'
import { useMonthName } from './manadsavslut/views/usePurchaseWords'
import { useTriage } from './manadsavslut/views/useTriage'

const VIEWS = ['settle', 'sort', 'purchases', 'spending'] as const
const RIPPLES = '.btn-go, .btn-quiet, .ma-choice, .ma-kind, .ma-label, .tool-bar-tab, .tool-bar-add, .tool-bar-plus'

export default function Manadsavslut() {
  const { lang } = useLang()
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
  /** For what ends later: somebody who has gone to another view meanwhile stays there. */
  const viewNow = useRef(view)
  useEffect(() => { viewNow.current = view }, [view])

  const monthEnd = useMonthEnd()
  const { items, payments, settings, read, loading, toast, showToast, undo, saved } = monthEnd
  const feed = useBankFeed({ showToast })
  const sorting = useSorting(monthEnd, feed)
  const file = useFileImport({ monthEnd, history: sorting.history, onAdded: () => { if (viewNow.current === 'sort') showView('settle') } })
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
  // "Ask later" items have no agreed split yet, so they're left out of the balance
  // and of a settlement, and only counted as something to sort.
  const open = useMemo(() => items.filter((item) => !item.paid && !item.pending), [items])
  const openNow = useMemo(() => sorting.itemsNow.filter((item) => !item.paid && !item.pending), [sorting.itemsNow])
  const news = useMemo(() => [...sorting.fresh, ...sorting.duplicates], [sorting.fresh, sorting.duplicates])
  const unsorted = news.length + sorting.talk.length
  // One month for the whole tool: what is sorted, the sum, and what is settled.
  const [chosenMonth, setChosenMonth] = useState<string | null>(null)
  const left = useMemo(() => monthsLeft([...openNow, ...news, ...sorting.talk].map((one) => one.date_purchased)), [openNow, news, sorting.talk])
  // While a month closes on screen, it is still the one that is shown.
  const [closing, setClosing] = useState<{ items: Item[]; month: string; months: string[]; state: Closing } | null>(null)
  const months = closing?.months ?? left
  const month = closing?.month ?? monthToClose(left, chosenMonth, stockholmTodayISO())
  const waiting = { bank: inScope(news, month).length, talk: inScope(sorting.talk, month).length }
  const triage = useTriage({ sorting, feed, monthEnd, nameOf, month, setMonth: setChosenMonth })
  /** The app can't see whether the other one has sorted everything. */
  const partner = selfSlot ? nameOf(otherPerson(selfSlot)) : null
  // Said on the first view too: a sum with purchases missing looks like any other.
  const { ended, ending } = feed.needs
  const bankNeeds = ended.length ? v.bank.ended(ended[0].display_name) + '.' : feed.code ? v.bank.code + '.'
    : ending.length ? t.imp.expiring(ending[0].display_name, false, formatConsentDate(ending[0].consent_valid_until, lang)) + '.' : null
  // With nothing saved here either, we don't know that nothing has been settled.
  const historyUnknown = useReadFailed('monthend_payments') && !payments.length
  const itemsOf = useCallback((payment: Payment) => items.filter((item) => item.payment_id === payment.id), [items])
  const cloudEmpty = read?.source === 'cloud' && !read.degraded && !items.length
  const hasSomething = items.length > 0 || payments.length > 0 || unsorted > 0 || feed.own.length > 0 || file.open || historyUnknown

  // ── Panels ──
  const [itemDlg, setItemDlg] = useState<{ open: boolean; id: string | null }>({ open: false, id: null })
  const [settleDlg, setSettleDlg] = useState(false)
  const [settingsDlg, setSettingsDlg] = useState(false)
  const [guide, setGuide] = useState(false)
  const [paymentDlg, setPaymentDlg] = useState<{ open: boolean; id: string | null }>({ open: false, id: null })
  const [bankDlg, setBankDlg] = useState<{ open: boolean; renewFor: Person | null }>({ open: false, renewFor: null })
  const [filter, setFilter] = useState<PurchaseFilter>({ kind: 'all', payer: 'both', month: 'all' })
  const closeSide = () => { setGuide(false); setPaymentDlg((now) => ({ ...now, open: false })) }
  const openItem = (id: string | null) => { closeSide(); setItemDlg({ open: true, id }) }
  const openGuide = () => { closeSide(); setGuide(true) }
  const openPayment = (id: string) => { closeSide(); setPaymentDlg({ open: true, id }) }
  /** To where the new purchases are decided. With none, to what there is to talk about. */
  const goSort = () => { if (waiting.bank && !file.open) { closeSide(); triage.start() } else showView('sort') }
  const purchaseActions = {
    onRelabel: (purchase: Purchase, how: Treatment, message: string) => void sorting.relabel(purchase, how, message),
    onOpen: openItem, onOpenPayment: openPayment,
    onSort: (purchase: Purchase) => { if (file.open) showView('sort'); else { closeSide(); triage.start(monthKey(purchase.date_purchased)) } },
  }
  const openBank = (renewFor: Person | null = null) => { closeSide(); setBankDlg({ open: true, renewFor }) }
  const openImport = () => { closeSide(); file.start(); showView('sort') }

  // The result of the bank-link redirect (handled in the app shell): shown once,
  // whether this page mounted before or after it arrived. The new card's purchases
  // come in at once.
  const { open: openFeed } = feed
  useEffect(() => {
    const show = () => { const notice = takeBankNotice(); if (notice) { showToast(notice); void openFeed(true) } }
    show()
    return subscribeBankNotice(show)
  }, [showToast, openFeed])

  const monthName = useMonthName()
  const root = useRef<HTMLDivElement>(null)
  useEffect(() => (root.current ? rippleOn(root.current, RIPPLES) : undefined), [])

  // The big figure moves up into the top bar when it has been scrolled away.
  const [setFigure, figureAway] = useFigureAway()

  const dropping = useFileDrop(hasSomething || cloudEmpty, (files) => { if (files[0]) { closeSide(); showView('sort'); void file.read(files[0]) } })

  // ── Settling ──
  // The two sides take each other out on screen, from a copy of how it was.
  const [settledCount, setSettledCount] = useState(0)
  const timers = useRef<ReturnType<typeof setTimeout>[]>([])
  useEffect(() => () => timers.current.forEach(clearTimeout), [])
  async function settle(draft: Omit<Payment, 'id' | 'created_at'>): Promise<boolean> {
    const calm = isCalm()
    if (!calm) setClosing({ items, month, months, state: { ids: new Set(), step: 1 } })
    const kept = await monthEnd.settle(draft)
    if (kept) setSettleDlg(false)
    if (!kept || calm) { setClosing(null); return kept }
    const ids = new Set(draft.item_ids)
    const at = (ms: number, run: () => void) => timers.current.push(setTimeout(run, ms))
    // The panel goes first.
    at(300, () => setClosing({ items, month, months, state: { ids, step: 1 } }))
    at(1100, () => setClosing({ items, month, months, state: { ids, step: 2 } }))
    at(1950, () => { setClosing(null); setSettledCount((n) => n + 1) })
    return kept
  }
  async function reopen(id: string) {
    const sure = await confirm({ title: t.history.confirmReopenTitle, message: t.history.confirmReopenMessage, confirmLabel: t.history.confirmReopen, danger: false })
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
  const monthBalance = netBalance(inScope(openNow, month))
  // The end of the sorting is about what was sorted there.
  const sortedOpen = inScope(openNow, triage.scope)
  const tabs: ToolBarTab[] = !hasSomething ? [] : [
    { id: 'settle', label: v.tabs.settle, icon: Scale, to: addressOf('settle') },
    { id: 'sort', label: v.tabs.sort, icon: Inbox, to: addressOf('sort'), count: unsorted, note: unsorted ? v.waiting(unsorted) : undefined },
    { id: 'purchases', label: v.tabs.purchases, icon: ReceiptText, to: addressOf('purchases') },
    { id: 'spending', label: v.tabs.spending, icon: ChartPie, to: addressOf('spending') },
  ]
  const connected = feed.own.length > 0
  const add: MenuEntry[] = !hasSomething ? [] : [
    connected
      ? { id: 'bank', label: v.menu.check, hint: v.menu.checkHint, icon: Landmark, disabled: feed.checking, onSelect: () => { showView('sort'); void feed.check() } }
      : { id: 'bank', label: v.menu.connect, hint: v.menu.connectHint, icon: Landmark, onSelect: () => openBank() },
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
  const toastHost = itemDlg.open ? 'item' : settleDlg ? 'settle' : triage.open ? 'sort' : sheet && paymentDlg.open ? 'payment' : 'page'
  const toasts = (<>
    <div className={'bk-toast' + (toast.show ? ' show' : '')} role="status" aria-live="polite">{toast.msg}</div>
    <UndoToast open={undo.open} message={undo.message} onUndo={() => void undo.undo()} onHold={undo.hold} />
  </>)

  return (
    <div ref={root} className={'ma-root tool-page panel-room' + (active ? ' vt-page' : '')}>
      <ToolBar path="/manadsavslut" title={t.toolName} tabs={tabs} current={view} add={add} more={more} saveVisible={saved}
        figure={view === 'settle' && figureAway && monthBalance.amount > 0 ? fmtMoney(Math.round(monthBalance.amount)) : null} />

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
          {view === 'settle' && (
            <SettleView items={closing?.items ?? sorting.itemsNow} month={month} months={months} elsewhere={openNow.length + unsorted - inScope(openNow, month).length - waiting.bank - waiting.talk} onMonth={setChosenMonth} partner={partner} closing={closing?.state ?? null} figure={setFigure} payments={payments} itemsOf={itemsOf}
              historyUnknown={historyUnknown} historyRead={!!read} waiting={waiting} checking={feed.checking} bankNeeds={bankNeeds} known={feed.known} settledCount={settledCount} busy={sorting.saving}
              explain={explain} nameOf={nameOf} onSettle={() => { closeSide(); setChosenMonth(month); setSettleDlg(true) }} onSort={goSort} onBank={() => showView('sort')}
              onOpen={openItem} onOpenPayment={openPayment} onGuide={openGuide} />
          )}
          {view === 'sort' && (
            <SortView triage={triage} talk={sorting.talk} feed={feed} read={!!read} saving={sorting.saving} explain={explain} nameOf={nameOf} onGuide={openGuide} onSettle={() => showView('settle')}
              onDecide={(item, how, message) => void sorting.relabel(sorting.purchases.find((one) => one.item?.id === item.id)!, how, message)}
              importSection={file.open ? <ImportReview file={file} duName={duName} /> : null}
              bank={(<>
                <BankBox feed={feed} onRenew={(id) => void feed.renew(id, openBank)} onConnect={() => openBank()} />
                {feed.loaded && !connected && <p className="ma-or-file">{v.bank.orFile} <button type="button" className="link-btn" onClick={openImport}>{v.bank.file}</button></p>}
              </>)} />
          )}
          {view === 'purchases' && (
            <PurchasesView purchases={sorting.purchases} filter={filter} setFilter={setFilter} explain={explain} nameOf={nameOf}
              ownMissing={connected && (feed.code || feed.decidedRead === 'failed')} onRetryOwn={() => void (feed.code ? feed.enterCode() : feed.readDecided())} actions={purchaseActions} onGuide={openGuide} />
          )}
          {view === 'spending' && <SpendingView items={items} explain={explain} onGuide={openGuide} />}
        </>)}
      </main>
      {dropping && <div className="drop-veil" aria-hidden="true"><p>{v.drop}</p></div>}

      <SortScreen triage={triage} balance={netBalance(sortedOpen)} when={monthName(triage.scope, sortedOpen)} talk={sorting.talk.length} nameOf={nameOf} actions={purchaseActions} toasts={toastHost === 'sort' && toasts} />
      <ItemDialog open={itemDlg.open} id={itemDlg.id} items={items} settings={settings} defaultClass={settings.default_split ? 'split' : 'full'} displayNames={names} selfSlot={selfSlot}
        onSave={saveItem} onDelete={(item) => void deleteItem(item)} onClose={() => setItemDlg((now) => ({ ...now, open: false }))} toasts={toastHost === 'item' && toasts} />
      <SettleDialog month={month} onMonth={setChosenMonth} partner={partner} open={settleDlg} openItems={open} waiting={waiting} settings={settings} displayNames={names} selfSlot={selfSlot} onConfirm={settle} onClose={() => setSettleDlg(false)} toasts={toastHost === 'settle' && toasts} />
      <PaymentPanel open={paymentDlg.open} payment={payments.find((one) => one.id === paymentDlg.id) ?? null} items={items.filter((item) => item.payment_id === paymentDlg.id)} nameOf={duName}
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
