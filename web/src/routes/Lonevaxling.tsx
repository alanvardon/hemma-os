import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { ArrowLeftRight, Building2, CircleHelp, ListOrdered, Percent, PiggyBank, RotateCcw, SlidersHorizontal, TriangleAlert, Undo2, Lightbulb } from 'lucide-react'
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
import { useToast } from '../components/useToast'
import { useToolInputs } from '../components/useToolInputs'
import { useFigureAway, useToolView } from '../components/useToolView'
import { useUndo } from '../components/useUndo'
import YearlyFiguresNotice from '../components/YearlyFiguresNotice'
import { stockholmYear } from '../lib/date'
import { computeLonevaxling, defaultInputs, type LonevaxlingInputs } from '../lib/lonevaxling'
import * as store from '../lib/lonevaxling-store'
import { boxOf, burst, rippleOn } from '../lib/page-motion'
import { shortcutLabel } from '../lib/shortcut'
import { churchInKommun, feeRates } from '../lib/municipal-fees'
import { kommunRate } from '../lib/municipal-tax'
import { useToolPageActive } from '../lib/toolTransition'
import { useMedia } from '../lib/useMedia'
import { swedishFigures } from '../lib/yearly-figures'
import CalcView from './lonevaxling/CalcView'
import RatesPanel from './lonevaxling/RatesPanel'
import { kr, pct } from './lonevaxling/shared'
import StepsView from './lonevaxling/StepsView'
import { m } from './Lonevaxling.messages'

const VIEWS = ['calc', 'steps'] as const
const TAB_ICONS = { calc: SlidersHorizontal, steps: ListOrdered }
const RIPPLES = '.btn-go, .btn-quiet, .tool-bar-tab'

/** Whether it pays to swap salary for pension, and by how much. */
export default function Lonevaxling() {
  const t = useMessages(m)
  const x = useMessages(explainM)
  const active = useToolPageActive('/lonevaxling')
  useLayoutEffect(() => { document.documentElement.classList.remove('calc-layout') }, [])
  useNoticeHeight()
  useEffect(() => { document.title = t.docTitle }, [t])
  const sheet = useMedia(SHEET_QUERY)
  const displayMenu = useDisplayMenu()
  const [explain, toggleExplain] = useExplanations()
  const { toast, showToast } = useToast()
  const undo = useUndo({ failedMessage: t.undoFailed, onUndone: () => showToast(t.undone) })

  const [thisYear] = useState(() => stockholmYear())
  // `year` is the year whose amounts are used: an earlier one when `thisYear` is not in the file.
  const [{ figures: ofYear, year }] = useState(() => swedishFigures(thisYear))
  const { inputs, status, edit, saved } = useToolInputs({ store, tool: 'lonevaxling', example: defaultInputs })
  const { kommun, church } = inputs
  const figures = useMemo(() => ({ ...ofYear, ...feeRates({ kommun, church }, thisYear) }), [ofYear, kommun, church, thisYear])
  const result = useMemo(() => computeLonevaxling(inputs, figures), [inputs, figures])
  const ready = status === 'example' || status === 'own'

  const main = useRef<HTMLElement>(null)
  const [panel, setPanel] = useState<'rates' | 'guide' | null>(null)
  const { view, addressOf, showView } = useToolView(VIEWS, main, () => setPanel(null))
  const [setFigure, figureAway] = useFigureAway()
  const root = useRef<HTMLDivElement>(null)
  useEffect(() => (root.current ? rippleOn(root.current, RIPPLES) : undefined), [])

  // Counts the times that a button, and not a hand on a slider, set the values.
  const [jump, setJump] = useState(0)
  /** An undo may never write over a later change, so that change ends it. */
  const change = (next: Partial<LonevaxlingInputs>) => { undo.clear(); edit(next) }
  const replace = (next: Partial<LonevaxlingInputs>, message: string) => {
    const before = inputs
    const set = (values: Partial<LonevaxlingInputs>) => { setJump((n) => n + 1); edit(values) }
    set(next)
    undo.offer(message, async () => { set({ kommun: undefined, church: undefined, ...before }) })
  }
  const take = (sacrificeMonthly: number) => {
    replace({ sacrificeMonthly }, t.used(kr(sacrificeMonthly)))
    setTimeout(() => burst(boxOf(main.current?.querySelector('.lv-glass')), 22), 350)
  }

  const tabs: ToolBarTab[] = !ready ? [] : VIEWS.map((id) => ({ id, label: t.tabs[id], icon: TAB_ICONS[id], to: addressOf(id) }))
  const more: MenuEntry[] = [
    { id: 'undo', label: t.menu.undo, hint: undo.canUndo ? undo.message : undefined, icon: Undo2, shortcut: shortcutLabel('Z'), disabled: !undo.canUndo, onSelect: () => void undo.undo() },
    'separator',
    { id: 'guide', label: x.more, icon: CircleHelp, onSelect: () => setPanel('guide') },
    { id: 'help', label: explain ? x.hide : x.show, icon: Lightbulb, onSelect: toggleExplain },
    ...(ready ? [
      { id: 'rates', label: t.menu.rates, icon: Percent, onSelect: () => setPanel('rates') },
      { id: 'reset', label: t.menu.reset, icon: RotateCcw, onSelect: () => replace({ kommun: undefined, church: undefined, ...defaultInputs() }, t.reseted) },
    ] : []),
    'separator',
    ...displayMenu,
  ]
  const share = Math.round(result.leveragePct)
  const away = view === 'steps' ? kr(result.netBenefit / 12) : result.netGivenUp > 0 ? (share > 0 ? '+' : '') + pct(share) : null

  // A panel that covers the page shows the messages itself.
  const toasts = (<>
    <div className={'bk-toast' + (toast.show ? ' show' : '')} role="status" aria-live="polite">{toast.msg}</div>
    <UndoToast open={undo.open} message={undo.message} onUndo={() => void undo.undo()} onHold={undo.hold} />
  </>)
  const covered = sheet && panel === 'rates'
  const shared = { inputs, result, explain, figure: setFigure, onGuide: () => setPanel('guide') }
  return (
    <div ref={root} className={'lv-root tool-page panel-room' + (active ? ' vt-page' : '')}>
      <ToolBar path="/lonevaxling" title={t.toolName} tabs={tabs} current={view} more={more} saveVisible={saved} figure={ready && figureAway ? away : null} />
      <main className="views" ref={main} tabIndex={-1} aria-label={ready ? t.tabs[view] : undefined}>
        {status === 'loading' && <p className="view-reading" role="status">{t.reading}</p>}
        {status === 'failed' && <section><ReadFailed className="view-empty" text={t.readFailed} /></section>}
        {ready && <YearlyFiguresNotice tool="salarySacrifice" year={thisYear} />}
        {ready && view === 'calc' && <CalcView {...shared} figures={figures} year={year} taxYear={thisYear} example={status === 'example'} jump={jump} onEdit={change} onUse={take} onLater={(withdrawalTaxPct) => replace({ withdrawalTaxPct }, t.usedLater(pct(withdrawalTaxPct, 2)))} onRates={() => setPanel('rates')} />}
        {ready && view === 'steps' && <StepsView {...shared} onCalc={() => showView('calc')} />}
      </main>
      {ready && <RatesPanel open={panel === 'rates'} inputs={inputs} figures={figures} year={year} taxYear={thisYear} onEdit={change} onKommun={(kommun) => replace({ ...kommunRate(kommun), ...churchInKommun(inputs.church) }, t.usedKommun(kommun.name))} onClose={() => setPanel(null)} toasts={covered && toasts} />}
      <GuidePanel open={panel === 'guide'} onClose={() => setPanel(null)} title={t.guide.title} steps={[
        [ArrowLeftRight, t.guide.swap, t.guide.swapText], [Building2, t.guide.employer, t.guide.employerText],
        [PiggyBank, t.guide.later, t.guide.laterText], [TriangleAlert, t.guide.limit, t.guide.limitText],
      ]} />
      {!covered && toasts}
    </div>
  )
}
