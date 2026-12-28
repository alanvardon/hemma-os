import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { CalendarDays, Calculator, CircleHelp, Copy, House, KeyRound, Lightbulb, PiggyBank, Plus, Rows3, Settings2, SlidersHorizontal, Trash2, TrendingUp, Undo2, Wallet } from 'lucide-react'
import type { MenuEntry } from '../components/ActionMenu'
import { GuidePanel } from '../components/Explain'
import { m as explainM } from '../components/Explain.messages'
import { useMessages } from '../components/LanguageProvider'
import ReadFailed from '../components/ReadFailed'
import { SHEET_QUERY } from '../components/sheetQuery'
import ToolBar, { type ToolBarTab } from '../components/ToolBar'
import UndoToast from '../components/UndoToast'
import { useDisplayMenu } from '../components/useDisplayMenu'
import { useExplanations } from '../components/useExplanations'
import { useNoticeHeight } from '../components/useNoticeHeight'
import { useReadFailed } from '../components/useReadFailed'
import { useSaveFlash } from '../components/useSaveFlash'
import { useToast } from '../components/useToast'
import { useFigureAway } from '../components/useToolView'
import { useUndo } from '../components/useUndo'
import YearlyFiguresNotice from '../components/YearlyFiguresNotice'
import { DEFAULT_INPUTS, derive, withCurrentRules, type Constants } from '../lib/calc'
import { stockholmYear } from '../lib/date'
import { cheapest, homesOf } from '../lib/home-purchase'
import { boxOf, burst, rippleOn } from '../lib/page-motion'
import { failedReads } from '../lib/read-status'
import { shortcutLabel } from '../lib/shortcut'
import type { Scenario } from '../lib/storage'
import { useToolPageActive } from '../lib/toolTransition'
import { useMedia } from '../lib/useMedia'
import { flushScenarioSave, useStore } from '../store/useStore'
import CompareView from './bostadskalkyl/CompareView'
import FiguresPanel, { type FiguresTarget } from './bostadskalkyl/FiguresPanel'
import HomeHead from './bostadskalkyl/HomeHead'
import HomePanel, { type HomeTarget } from './bostadskalkyl/HomePanel'
import { RunningPanel, SavingsPanel } from './bostadskalkyl/ItemsPanels'
import MonthView from './bostadskalkyl/MonthView'
import type { Lump } from './bostadskalkyl/OverTime'
import PayoffPanel from './bostadskalkyl/PayoffPanel'
import RulesNotice from './bostadskalkyl/RulesNotice'
import SettingsPanel from './bostadskalkyl/SettingsPanel'
import { kr, type OpenFigures, type Shown } from './bostadskalkyl/shared'
import UpfrontView from './bostadskalkyl/UpfrontView'
import { addressOf, usePurchaseView } from './bostadskalkyl/usePurchaseView'
import { useTodaysCosts } from './bostadskalkyl/useTodaysCosts'
import { m } from './Bostadskalkyl.messages'

const RIPPLES = '.btn-go, .btn-quiet, .tool-bar-tab, .tool-bar-add, .tool-bar-plus, .bo-step'
type Panel = 'running' | 'savings' | 'settings' | 'payoff' | 'guide'

/** All three addresses: the homes side by side, one of them, and the draft (`/new`). */
export default function Bostadskalkyl() {
  const t = useMessages(m)
  const x = useMessages(explainM)
  const active = useToolPageActive('/bostadskalkyl')
  useLayoutEffect(() => { document.documentElement.classList.remove('calc-layout') }, [])
  useNoticeHeight()
  useEffect(() => { document.title = t.docTitle }, [t])
  const sheet = useMedia(SHEET_QUERY)
  const displayMenu = useDisplayMenu()
  const [explain, toggleExplain] = useExplanations()
  const { toast, showToast } = useToast()
  const { saveVisible, flashSaved } = useSaveFlash()
  const undo = useUndo({ failedMessage: t.home.undoFailed, onUndone: () => showToast(t.home.undone) })
  const [thisYear] = useState(() => stockholmYear())

  // ── Store ──
  const { inputs, constants, mode, scenarios, activeScenarioId, draftInputs, draftConstants, globalConstants, hydrated, savePending, savingsItems } = useStore()
  const { setField, setConstants, setGlobalConstants, hydrate, openScenario, openDraft, saveDraftAsScenario, renameScenario, duplicateScenario, deleteScenario, restoreScenario, addScenario, discardDraft, restoreDraft } = useStore.getState()
  const readFailed = useReadFailed('scenarios')

  // ── Views and panels ──
  const main = useRef<HTMLElement>(null)
  const [panel, setPanel] = useState<Panel | null>(null)
  const [figuresAt, setFiguresAt] = useState<FiguresTarget | null>(null)
  const [homeAt, setHomeAt] = useState<HomeTarget | null>(null)
  const opened = useRef(0)
  const open = (next: { panel?: Panel; figures?: Omit<FiguresTarget, 'key'>; home?: { mode: 'new' | 'save' } | { mode: 'rename'; scenario: Scenario } }) => {
    const key = ++opened.current
    setPanel(next.panel ?? null)
    setFiguresAt(next.figures ? { ...next.figures, key } : null)
    setHomeAt(next.home ? { ...next.home, key } : null)
  }
  const { home, view, toCompare, toHome } = usePurchaseView(main, () => open({}))
  const [setFigure, figureAway] = useFigureAway()
  const root = useRef<HTMLDivElement>(null)
  useEffect(() => (root.current ? rippleOn(root.current, RIPPLES) : undefined), [])

  // The home in the address is the one the store edits. A waiting edit belongs to
  // the one before, and is sent before it is let go of.
  const latest = useRef({ toCompare, undo })
  useEffect(() => { latest.current = { toCompare, undo } })
  /** The latest undo is about the home that is open, so it goes when that does. */
  const undoIsLocal = useRef(false)
  useEffect(() => {
    let left = false
    void hydrate().then(() => {
      if (left || !home) return
      if (home === 'new') openDraft()
      // Not found after a failed read is not the same as deleted: the home may only
      // be missing from the copy on this device.
      else if (!openScenario(home) && !failedReads().has('scenarios')) latest.current.toCompare()
    })
    return () => {
      left = true
      flushScenarioSave()
      if (undoIsLocal.current) { undoIsLocal.current = false; latest.current.undo.clear() }
    }
  }, [home, hydrate, openDraft, openScenario])
  useEffect(() => {
    const onHide = () => { if (document.visibilityState === 'hidden') flushScenarioSave() }
    document.addEventListener('visibilitychange', onHide)
    window.addEventListener('pagehide', flushScenarioSave)
    return () => {
      document.removeEventListener('visibilitychange', onHide)
      window.removeEventListener('pagehide', flushScenarioSave)
    }
  }, [])

  // ── What is shown ──
  const scenario = home && home !== 'new' ? scenarios.find((one) => one.id === home) ?? null : null
  const ready = hydrated && (home === null || (home === 'new' ? mode === 'draft' : mode === 'bound' && activeScenarioId === home && !!scenario))
  const unfetched = hydrated && readFailed && home !== null && home !== 'new' && !scenario
  const shown: Shown = useMemo(() => ({
    id: home === 'new' ? null : home, inputs, constants, figures: derive(inputs, constants), setField,
  }), [home, inputs, constants, setField])
  const savings = useMemo(() => savingsItems.reduce((sum, item) => sum + (item.amount || 0), 0), [savingsItems])
  const best = useMemo(() => cheapest(homesOf(scenarios, globalConstants)), [scenarios, globalConstants])
  const costs = useTodaysCosts(home !== null)
  // Extra payments are tried on one home, and forgotten with it.
  const [lumps, setLumps] = useState<{ home: string | null; list: Lump[] }>({ home: null, list: [] })
  const tried = lumps.home === home ? lumps.list : []

  // Which home the other tabs lead to: the one last open, or the cheapest.
  const lastOpen = mode === 'bound' && scenarios.some((one) => one.id === activeScenarioId) ? activeScenarioId : draftInputs ? 'new' : null
  const next = home ?? lastOpen ?? best?.home.scenario.id ?? 'new'

  // Undo for "update to today's rules". It may only write back to the home it came
  // from, and never over a later edit, so it is forgotten as soon as the home or
  // the settings differ from what the update left.
  const [rulesUndo, setRulesUndo] = useState<{ previous: Constants; applied: Constants; scenarioId: string | null } | null>(null)
  if (rulesUndo && (rulesUndo.applied !== constants || rulesUndo.scenarioId !== activeScenarioId)) setRulesUndo(null)
  useEffect(() => {
    if (!rulesUndo) return
    const timer = setTimeout(() => setRulesUndo(null), 6000)
    return () => clearTimeout(timer)
  }, [rulesUndo])
  const updateRules = () => {
    const applied = withCurrentRules(constants)
    setConstants(applied)
    setRulesUndo({ previous: constants, applied, scenarioId: activeScenarioId })
  }
  const undoRules = () => { if (rulesUndo) setConstants(rulesUndo.previous); setRulesUndo(null) }

  // ── Homes ──
  const nameOf = (name: string) => name.trim() || t.untitled
  const openHome = (to: string) => toHome(to, view === 'upfront' ? { view } : undefined)
  const add = (name: string, price: number, from: string) => {
    const base = scenarios.find((one) => one.id === from)
    const id = addScenario(name, { ...DEFAULT_INPUTS, ...base?.inputs, newPrice: price }, base?.constants)
    open({})
    showToast(t.home.added(nameOf(name)))
    flashSaved()
    if (home) toHome(id)
  }
  const saveDraft = (name: string) => {
    const id = saveDraftAsScenario(name || t.untitled)
    open({})
    showToast(t.home.added(nameOf(name)))
    flashSaved()
    setTimeout(() => burst(boxOf(main.current?.querySelector('.bo-name')), 20), 250)
    toHome(id, { view: view === 'upfront' ? view : undefined, replace: true })
  }
  const duplicate = (one: Scenario) => {
    const id = duplicateScenario(one.id, nameOf(one.name) + t.copySuffix)
    if (!id) return
    showToast(t.home.copied)
    if (home) openHome(id)
  }
  const remove = (one: Scenario) => {
    if (home) toCompare()
    const info = deleteScenario(one.id)
    if (info) undo.offer(t.home.deleted(nameOf(one.name)), async () => { restoreScenario(info) })
  }
  const discard = () => {
    if (!draftInputs) return
    const kept = [draftInputs, draftConstants] as const
    discardDraft()
    undo.offer(t.compare.discarded, async () => { restoreDraft(...kept) })
  }
  /** A change to the open home that can be taken back while it is open. */
  const offerLocal = (message: string, run: () => void) => { undoIsLocal.current = true; undo.offer(message, async () => { run() }) }
  const openFigures: OpenFigures = (part, field) => open({ figures: { part, field } })

  // ── Render ──
  const unread = hydrated && readFailed && !scenarios.length
  const tabs: ToolBarTab[] = !hydrated ? [] : [
    { id: 'compare', label: t.tabs.compare, icon: Rows3, to: '/bostadskalkyl' },
    { id: 'month', label: t.tabs.month, icon: CalendarDays, to: addressOf(next) },
    { id: 'upfront', label: t.tabs.upfront, icon: KeyRound, to: addressOf(next, 'upfront') },
  ]
  const addMenu: MenuEntry[] = !hydrated ? [] : [
    { id: 'add', label: t.menu.add, hint: t.menu.addHint, icon: House, onSelect: () => open({ home: { mode: 'new' } }) },
    ...(home === 'new' ? [] : [{ id: 'try', label: draftInputs ? t.menu.continueDraft : t.menu.tryOut, icon: Calculator, onSelect: () => toHome('new') }]),
  ]
  const more: MenuEntry[] = [
    { id: 'undo', label: t.menu.undo, hint: undo.canUndo ? undo.message : undefined, icon: Undo2, shortcut: shortcutLabel('Z'), disabled: !undo.canUndo, onSelect: () => void undo.undo() },
    'separator',
    { id: 'guide', label: x.more, icon: CircleHelp, onSelect: () => open({ panel: 'guide' }) },
    { id: 'help', label: explain ? x.hide : x.show, icon: Lightbulb, onSelect: toggleExplain },
    ...(hydrated ? [{ id: 'savings', label: t.menu.savings, icon: PiggyBank, onSelect: () => open({ panel: 'savings' }) }] : []),
    ...(hydrated && ready ? [{ id: 'settings', label: t.menu.settings, icon: Settings2, onSelect: () => open({ panel: 'settings' }) }] : []),
    ...(scenario && ready ? [
      'separator' as const,
      { id: 'duplicate', label: t.menu.duplicate, icon: Copy, onSelect: () => duplicate(scenario) },
      { id: 'delete', label: t.menu.remove, icon: Trash2, danger: true, onSelect: () => remove(scenario) },
    ] : []),
    'separator',
    ...displayMenu,
  ]
  const { figures: f } = shown
  const left = f.cashBalance + savings
  const away = home === null ? best?.home.figures.effectiveMonthly : view === 'month' ? f.effectiveMonthly : left

  // A panel that covers the page shows the messages itself.
  const toasts = (<>
    <div className={'bk-toast' + (toast.show ? ' show' : '')} role="status" aria-live="polite">{toast.msg}</div>
    <UndoToast open={undo.open && !rulesUndo} message={undo.message} onUndo={() => void undo.undo()} onHold={undo.hold} />
    <UndoToast open={rulesUndo !== null} message={t.home.rulesUpdated} onUndo={undoRules} />
  </>)
  const covering = sheet ? (homeAt ? 'home' : figuresAt ? 'figures' : panel) : homeAt && 'home'
  const at = (which: typeof covering) => covering === which && toasts
  const close = () => open({})
  const inHome = home !== null && ready
  const shared = { explain, figure: setFigure, onGuide: () => open({ panel: 'guide' }) }
  const yearly = (value: Constants, onChange: (value: Constants) => void) => (
    <YearlyFiguresNotice tool="housing" year={thisYear} fastighetsavgiftCap={value.fastighetsavgiftCap} onUpdate={(fastighetsavgiftCap) => onChange({ ...value, fastighetsavgiftCap })} />
  )

  return (
    <div ref={root} className={'bo-root tool-page panel-room' + (active ? ' vt-page' : '')}>
      <ToolBar path="/bostadskalkyl" title={t.toolName} tabs={tabs} current={view} add={addMenu} more={more} saveVisible={saveVisible} figure={ready && figureAway && away !== undefined ? kr(away) : null} />

      <main className="views" ref={main} tabIndex={-1} aria-label={ready ? t.tabs[view] : undefined}>
        {!ready && !unfetched && <p className="view-reading" role="status">{t.reading}</p>}
        {unfetched && <section><ReadFailed className="view-empty" text={t.readFailedOne} /></section>}
        {ready && !home && (
          <CompareView {...shared} scenarios={scenarios} draft={draftInputs && { inputs: draftInputs, constants: draftConstants ?? globalConstants }}
            common={globalConstants} savings={savings} unread={unread}
            onAdd={() => open({ home: { mode: 'new' } })} onOpen={(one) => toHome(one)} onDuplicate={duplicate}
            onRename={(one) => open({ home: { mode: 'rename', scenario: one } })} onDelete={remove} onDiscard={discard} />
        )}
        {inHome && (
          <HomeHead scenario={scenario} others={scenarios.filter((one) => one !== scenario)} hasDraft={draftInputs !== null} saving={savePending}
            onRename={(name) => { if (scenario) renameScenario(scenario.id, name) }} onOpen={openHome}
            onFigures={() => openFigures(view === 'upfront' ? 'sale' : 'buy')} onSave={() => open({ home: { mode: 'save' } })} />
        )}
        {inHome && (
          <div className="bo-notices">
            <RulesNotice constants={constants} onUpdate={updateRules} />
            {yearly(constants, setConstants)}
          </div>
        )}
        {inHome && view === 'month' && (
          <MonthView key={home} {...shared} shown={shown} costs={costs} lumps={tried} onRunning={() => open({ panel: 'running' })} onPayoff={() => open({ panel: 'payoff' })} onFigures={openFigures}
            onRate={(bank, rate) => {
              const field = bank === 'a' ? 'interestRateA' : 'interestRateB'
              const before = inputs[field]
              setField(field, rate)
              offerLocal(t.rate.changed, () => setField(field, before))
            }} />
        )}
        {inHome && view === 'upfront' && <UpfrontView key={home} {...shared} shown={shown} savings={savings} onSavings={() => open({ panel: 'savings' })} onFigures={openFigures} />}
      </main>

      <HomePanel target={homeAt} scenarios={scenarios} from={scenario?.id ?? lastOpen?.replace('new', '') ?? best?.home.scenario.id ?? ''} onAdd={add} onSave={saveDraft}
        onRename={(id, name) => { renameScenario(id, name); close(); flashSaved() }} onClose={close} toasts={at('home')} />
      {inHome && (<>
        <FiguresPanel target={figuresAt} shown={shown} onClose={close} onRunning={() => open({ panel: 'running' })} toasts={at('figures')} />
        <RunningPanel open={panel === 'running'} onClose={close} toasts={at('running')} />
        <PayoffPanel open={panel === 'payoff'} inputs={inputs} lumps={tried} onLumps={(list) => setLumps({ home, list })} onClose={close} toasts={at('payoff')} />
      </>)}
      <SavingsPanel open={panel === 'savings'} onClose={close} toasts={at('savings')} />
      {ready && (home
        ? (
          <SettingsPanel key={home} open={panel === 'settings'} about={scenario ? 'home' : 'draft'} value={constants} onChange={setConstants} onClose={close} toasts={at('settings')}
            onReset={(value) => { const before = constants; setConstants(value); offerLocal(t.settings.reseted, () => setConstants(before)) }} />
        ) : (
          <SettingsPanel key="common" open={panel === 'settings'} about="new" value={globalConstants} onChange={setGlobalConstants} onClose={close} toasts={at('settings')}
            onReset={(value) => { const before = globalConstants; setGlobalConstants(value); undo.offer(t.settings.reseted, async () => setGlobalConstants(before)) }}
            notice={<>
              <RulesNotice constants={globalConstants} onUpdate={() => setGlobalConstants(withCurrentRules(globalConstants))} />
              {yearly(globalConstants, setGlobalConstants)}
            </>} />
        ))}
      <GuidePanel open={panel === 'guide'} onClose={close} title={t.guide.title} steps={[
        [Plus, t.guide.add, t.guide.addText], [SlidersHorizontal, t.guide.tryIt, t.guide.tryText],
        [TrendingUp, t.guide.rate, t.guide.rateText], [Wallet, t.guide.cash, t.guide.cashText],
      ]} />
      {!covering && toasts}
    </div>
  )
}
