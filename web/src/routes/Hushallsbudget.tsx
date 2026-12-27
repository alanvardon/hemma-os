import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { ArrowLeftRight, ChartPie, CircleHelp, HandCoins, Landmark, Lightbulb, PiggyBank, ReceiptText, RotateCcw, Undo2, Users, Wallet } from 'lucide-react'
import type { MenuEntry } from '../components/ActionMenu'
import { GuidePanel } from '../components/Explain'
import { m as explainM } from '../components/Explain.messages'
import { openHouseholdDialog } from '../components/HouseholdMenu'
import { useMessages } from '../components/LanguageProvider'
import ReadFailed from '../components/ReadFailed'
import { SHEET_QUERY } from '../components/sheetQuery'
import ToolBar, { type ToolBarTab } from '../components/ToolBar'
import UndoToast from '../components/UndoToast'
import { useConfirm } from '../components/useConfirm'
import { useDisplayMenu } from '../components/useDisplayMenu'
import { useExplanations } from '../components/useExplanations'
import { useNoticeHeight } from '../components/useNoticeHeight'
import { usePersonIdentity } from '../components/usePersonIdentity'
import { useToast } from '../components/useToast'
import { useFigureAway, useToolView } from '../components/useToolView'
import { useUndo } from '../components/useUndo'
import { applyMortgageSync, computeBudget, defaultState, type Owner } from '../lib/hushallsbudget'
import type { BudgetList, Place } from '../lib/hushallsbudget-edit'
import { boxOf, burst, rippleOn } from '../lib/page-motion'
import { shortcutLabel } from '../lib/shortcut'
import { useToolPageActive } from '../lib/toolTransition'
import { useMedia } from '../lib/useMedia'
import { m } from './Hushallsbudget.messages'
import CostsView from './hushallsbudget/CostsView'
import FlowView from './hushallsbudget/FlowView'
import IncomeView from './hushallsbudget/IncomeView'
import { bm } from './hushallsbudget/messages'
import { AddPanel, PeoplePanel, StreamPanel } from './hushallsbudget/panels'
import SavingsView from './hushallsbudget/SavingsView'
import { kr } from './hushallsbudget/shared'
import { useBudget } from './hushallsbudget/useBudget'
import { groupKey, useLines } from './hushallsbudget/useLines'
import { useSalaryStatus } from './hushallsbudget/useSalaryStatus'

const VIEWS = ['flow', 'income', 'costs', 'savings'] as const
const VIEW_OF = { incomes: 'income', costs: 'costs', savings: 'savings' } as const
const RIPPLES = '.btn-go, .btn-quiet, .tool-bar-tab, .tool-bar-add, .tool-bar-plus, .fig, .bu-name'

export default function Hushallsbudget() {
  const s = useMessages(m)
  const t = useMessages(bm)
  const x = useMessages(explainM)
  const active = useToolPageActive('/hushallsbudget')
  useLayoutEffect(() => { document.documentElement.classList.remove('calc-layout') }, [])
  useNoticeHeight()
  useEffect(() => { document.title = s.docTitle }, [s])
  const sheet = useMedia(SHEET_QUERY)
  const displayMenu = useDisplayMenu()
  const confirm = useConfirm()
  const [explain, toggleExplain] = useExplanations()
  const { toast, showToast } = useToast()
  const undo = useUndo({ failedMessage: t.undoFailed, onUndone: () => showToast(t.undone) })

  const { state, status, mortgage, edit, saved } = useBudget()
  const salary = useSalaryStatus()
  const result = useMemo(() => computeBudget(state ?? {}), [state])

  // Plan 111: once the household has said who A and B are, those names are shown and
  // the signed-in one is marked "Du". Otherwise the budget's own names, and no "Du".
  const identity = usePersonIdentity()
  const boundA = identity.personFor('hushallsbudget', 'a')?.display_name
  const boundB = identity.personFor('hushallsbudget', 'b')?.display_name
  const bound = !!boundA && !!boundB
  const selfSlot = identity.myToolSlot('hushallsbudget')
  const nameA = (bound ? boundA : state?.people[0]) || 'A'
  const nameB = (bound ? boundB : state?.people[1]) || 'B'
  const nameOf = useCallback((owner: Owner) => (owner === 'a' ? nameA : owner === 'b' ? nameB : t.flow.joint), [nameA, nameB, t])

  // ── Views and panels ──
  const main = useRef<HTMLElement>(null)
  const [stream, setStream] = useState<string | null>(null)
  const [guide, setGuide] = useState(false)
  const [adding, setAdding] = useState<BudgetList | null>(null)
  const [people, setPeople] = useState(false)
  const closeSide = () => { setGuide(false); setStream(null) }
  const { view, addressOf, showView } = useToolView(VIEWS, main, closeSide)
  const [setFigure, figureAway] = useFigureAway()
  const openStream = (id: string) => { setGuide(false); setStream((now) => (now === id ? null : id)) }
  const openGuide = () => { setStream(null); setGuide(true) }
  const openAdd = (list: BudgetList) => { closeSide(); setAdding(list) }
  const root = useRef<HTMLDivElement>(null)
  useEffect(() => (root.current ? rippleOn(root.current, RIPPLES) : undefined), [])

  // ── Groups that are folded out: until one is pressed, the first cost group and both savings ──
  const [folded, setFolded] = useState<Record<string, boolean>>({})
  const firstGroup = state?.categories[0] ? groupKey('costs', { owner: 'joint', category: state.categories[0].id }) : ''
  const isOpen = (key: string) => folded[key] ?? (key === firstGroup || key.startsWith('savings-'))
  const toggleGroup = (key: string) => setFolded((now) => ({ ...now, [key]: !isOpen(key) }))
  const openGroup = useCallback((key: string) => setFolded((now) => ({ ...now, [key]: true })), [])

  const lines = useLines({ state, edit, undo, nameOf, onOpenGroup: openGroup })

  /** From the panel: shows the new line where it ended up. */
  function add(list: BudgetList, place: Place, label: string, amount: number) {
    const id = lines.add(list, place, label, amount)
    setAdding(null)
    showView(VIEW_OF[list])
    showToast(t.add.added(label || t.costs.noName))
    setTimeout(() => {
      const line = main.current?.querySelector(`[data-line="${CSS.escape(id)}"]`)
      line?.scrollIntoView?.({ block: 'center', behavior: 'smooth' })
      burst(boxOf(line?.querySelector('.bu-amount')), 14)
    }, 420)
  }

  // ── The mortgage's lines ──
  const hasMortgage = !!state?.costs.some((row) => row.source === 'bolanekoll')
  const setMortgageSync = (on: boolean) => {
    edit((now) => applyMortgageSync({ ...now, mortgageSyncOff: !on }, on ? mortgage.figures : null))
    if (!on) setStream((now) => (now === '_bolan' ? null : now))
  }
  function stopMortgage() {
    const rows = state?.costs.filter((row) => row.source === 'bolanekoll') ?? []
    setMortgageSync(false)
    // The lines as they were: there may be no figures for today to make new ones from.
    undo.offer(t.off, async () => edit((now) => ({ ...now, mortgageSyncOff: false, costs: [...rows, ...now.costs.filter((row) => row.source !== 'bolanekoll')] })))
  }
  const syncOff = !!state?.mortgageSyncOff
  const doubled = hasMortgage && !state?.bolanHintDismissed && state?.costs.some((row) => row.owner === 'joint' && !row.source && /bolån|mortgage/i.test(row.label))
  const gap = mortgage.gapParts > 0 && !syncOff && (
    <div className="view-note bu-note bolan-warn" role="status">
      <span><b>{s.mortgage.gapTitle}</b> {s.mortgage.gapParts(mortgage.gapParts)}</span>
      <a className="link-btn" href="#/bolanekoll">{s.mortgage.openTool}</a>
    </div>
  )
  const notices = (<>
    {gap}
    {syncOff && mortgage.figures && (
      <div className="view-note bu-note"><span>{s.mortgage.syncOff}</span><button type="button" className="link-btn" onClick={() => setMortgageSync(true)}>{s.mortgage.turnOn}</button></div>
    )}
    {doubled && (
      <div className="view-note bu-note"><span>{s.mortgage.hint}</span><button type="button" className="link-btn" onClick={() => edit((now) => ({ ...now, bolanHintDismissed: true }))}>{s.mortgage.hintDismiss}</button></div>
    )}
  </>)

  async function reset() {
    if (!state || !(await confirm({ title: s.resetConfirmTitle, message: s.resetConfirmMessage, confirmLabel: s.resetConfirmLabel }))) return
    const before = state
    closeSide()
    edit(() => defaultState())
    undo.offer(t.restored, async () => edit(() => before))
  }

  // ── Render ──
  const tabs: ToolBarTab[] = !state ? [] : [
    { id: 'flow', label: t.tabs.flow, icon: ChartPie, to: addressOf('flow') },
    { id: 'income', label: t.tabs.income, icon: Wallet, to: addressOf('income') },
    { id: 'costs', label: t.tabs.costs, icon: ReceiptText, to: addressOf('costs') },
    { id: 'savings', label: t.tabs.savings, icon: PiggyBank, to: addressOf('savings') },
  ]
  const addMenu: MenuEntry[] = !state ? [] : [
    { id: 'cost', label: t.menu.cost, icon: ReceiptText, onSelect: () => openAdd('costs') },
    { id: 'saving', label: t.menu.saving, icon: PiggyBank, onSelect: () => openAdd('savings') },
    { id: 'income', label: t.menu.income, icon: Wallet, onSelect: () => openAdd('incomes') },
  ]
  const more: MenuEntry[] = [
    { id: 'undo', label: t.menu.undo, hint: undo.canUndo ? undo.message : undefined, icon: Undo2, shortcut: shortcutLabel('Z'), disabled: !undo.canUndo, onSelect: () => void undo.undo() },
    'separator',
    { id: 'guide', label: x.more, icon: CircleHelp, onSelect: openGuide },
    { id: 'help', label: explain ? x.hide : x.show, icon: Lightbulb, onSelect: toggleExplain },
    ...(state ? [
      { id: 'people', label: t.menu.people, icon: Users, onSelect: () => { closeSide(); if (bound) openHouseholdDialog(); else setPeople(true) } },
      hasMortgage
        ? { id: 'sync', label: t.menu.syncOff, icon: Landmark, onSelect: stopMortgage }
        : { id: 'sync', label: t.menu.syncOn, hint: mortgage.figures ? undefined : t.menu.syncNone, disabled: !mortgage.figures, icon: Landmark, onSelect: () => { setMortgageSync(true); showToast(t.on) } },
    ] satisfies MenuEntry[] : []),
    'separator',
    ...displayMenu,
    ...(state ? ['separator', { id: 'reset', danger: true, icon: RotateCcw, label: t.menu.reset, onSelect: () => void reset() }] satisfies MenuEntry[] : []),
  ]
  // On a phone a panel covers the messages, so it shows them itself.
  const inPanel = sheet && stream !== null
  const toasts = (<>
    <div className={'bk-toast' + (toast.show ? ' show' : '')} role="status" aria-live="polite">{toast.msg}</div>
    <UndoToast open={undo.open} message={undo.message} onUndo={() => void undo.undo()} onHold={undo.hold} />
  </>)
  const away = { flow: Math.abs(result.surplus), income: result.totalIncome, costs: result.totalCosts, savings: result.totalSavings }[view]
  const shared = { explain, nameOf, selfSlot, figure: setFigure, onGuide: openGuide }

  return (
    <div ref={root} className={'bu-root tool-page panel-room' + (active ? ' vt-page' : '')}>
      <ToolBar path="/hushallsbudget" title={s.toolName} tabs={tabs} current={view} add={addMenu} more={more} saveVisible={saved} figure={state && figureAway ? kr(away) : null} />

      <main className="views" ref={main} tabIndex={-1} aria-label={state ? t.tabs[view] : undefined}>
        {status === 'loading' && <p className="view-reading" role="status">{t.reading}</p>}
        {status === 'failed' && <section><ReadFailed className="view-empty" text={t.readFailed} /></section>}
        {state && (<>
          {view === 'flow' && (<>
            {gap && <section>{gap}</section>}
            <FlowView {...shared} state={state} result={result} example={status === 'example'} chosen={stream} onOpen={openStream} onShow={showView}
              onAddIncome={() => openAdd('incomes')} />
          </>)}
          {view === 'income' && <IncomeView {...shared} state={state} result={result} lines={lines} salary={salary} />}
          {view === 'costs' && (
            <CostsView {...shared} state={state} result={result} lines={lines} notices={notices} isOpen={isOpen} onToggle={toggleGroup}
              onLastGroup={() => showToast(t.costs.keepOne)} onStopMortgage={stopMortgage} />
          )}
          {view === 'savings' && <SavingsView {...shared} state={state} result={result} lines={lines} isOpen={isOpen} onToggle={toggleGroup} />}
        </>)}
      </main>

      {state && (<>
        <StreamPanel stream={stream} state={state} result={result} lines={lines} nameOf={nameOf} selfSlot={selfSlot} onStopMortgage={stopMortgage} onClose={() => setStream(null)} toasts={inPanel && toasts} />
        <AddPanel list={adding} lines={lines} onAdd={add} onClose={() => setAdding(null)} />
        <PeoplePanel open={people} people={state.people} onClose={() => setPeople(false)} onSave={(names) => { edit((now) => ({ ...now, people: names })); setPeople(false) }} />
      </>)}
      <GuidePanel open={guide} onClose={() => setGuide(false)} className="bu-dialog" title={t.guide.title} steps={[
        [ArrowLeftRight, t.guide.pot, t.guide.potText], [ReceiptText, t.guide.costs, t.guide.costsText],
        [Landmark, t.guide.mortgage, t.guide.mortgageText], [HandCoins, t.guide.left, t.guide.leftText],
      ]} />
      {!inPanel && toasts}
    </div>
  )
}
