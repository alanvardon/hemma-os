import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { Building2, ChartSpline, CircleHelp, Clock, Lightbulb, ListOrdered, Percent, RotateCcw, SlidersHorizontal, Undo2 } from 'lucide-react'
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
import { computeContracting, defaultInputs, type KonsultInputs } from '../lib/konsult'
import * as store from '../lib/konsult-store'
import { bestSalary, type PocketKey } from '../lib/konsult-view'
import { churchInKommun, feeRates } from '../lib/municipal-fees'
import { kommunRate } from '../lib/municipal-tax'
import { boxOf, burst, rippleOn } from '../lib/page-motion'
import { shortcutLabel } from '../lib/shortcut'
import { useToolPageActive } from '../lib/toolTransition'
import { useMedia } from '../lib/useMedia'
import { swedishFigures } from '../lib/yearly-figures'
import CalcView from './konsultkalkyl/CalcView'
import PayView from './konsultkalkyl/PayView'
import RatesPanel from './konsultkalkyl/RatesPanel'
import { kr } from './konsultkalkyl/shared'
import StepPanel from './konsultkalkyl/StepPanel'
import StepsView, { type Per } from './konsultkalkyl/StepsView'
import { m } from './Konsultkalkyl.messages'

const VIEWS = ['calc', 'pay', 'steps'] as const
const TAB_ICONS = { calc: SlidersHorizontal, pay: ChartSpline, steps: ListOrdered }
const RIPPLES = '.btn-go, .btn-quiet, .tool-bar-tab'

/** What contracting through a company of one's own leaves in the pocket. */
export default function Konsultkalkyl() {
  const t = useMessages(m)
  const x = useMessages(explainM)
  const active = useToolPageActive('/konsultkalkyl')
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
  const { inputs, status, edit, saved } = useToolInputs({ store, tool: 'konsultkalkyl', example: () => defaultInputs(ofYear) })
  const { kommun, church } = inputs
  const figures = useMemo(() => ({ ...ofYear, ...feeRates({ kommun, church }, thisYear) }), [ofYear, kommun, church, thisYear])
  const result = useMemo(() => computeContracting(inputs, figures), [inputs, figures])
  const ready = status === 'example' || status === 'own'

  // The best salary is the same whatever the salary is now, and is not looked for again
  // while the salary is dragged.
  const [others, setOthers] = useState<KonsultInputs>(() => ({ ...inputs, grossSalaryMonthly: 0 }))
  if ((Object.keys({ ...others, ...inputs }) as (keyof KonsultInputs)[]).some((key) => key !== 'grossSalaryMonthly' && inputs[key] !== others[key])) setOthers({ ...inputs, grossSalaryMonthly: 0 })
  const best = useMemo(() => bestSalary(others, figures), [others, figures])

  const main = useRef<HTMLElement>(null)
  const [panel, setPanel] = useState<'rates' | 'guide' | null>(null)
  const [step, setStep] = useState<PocketKey | null>(null)
  const [per, setPer] = useState<Per>('month')
  const { view, addressOf } = useToolView(VIEWS, main, () => { setPanel(null); setStep(null) })
  const [setFigure, figureAway] = useFigureAway()
  const root = useRef<HTMLDivElement>(null)
  useEffect(() => (root.current ? rippleOn(root.current, RIPPLES) : undefined), [])
  const openPanel = (next: 'rates' | 'guide') => { setStep(null); setPanel(next) }
  const openStep = (next: PocketKey) => { setPanel(null); setStep(next) }

  // Counts the times that a button, and not a hand on a slider, set the values.
  const [jump, setJump] = useState(0)
  /** An undo may never write over a later change, so that change ends it. */
  const change = (next: Partial<KonsultInputs>) => { undo.clear(); edit(next) }
  const replace = (next: Partial<KonsultInputs>, message: string) => {
    const before = inputs
    const set = (values: Partial<KonsultInputs>) => { setJump((n) => n + 1); edit(values) }
    set(next)
    undo.offer(message, async () => { set({ kommun: undefined, church: undefined, ...before }) })
  }
  const take = (grossSalaryMonthly: number) => {
    replace({ grossSalaryMonthly }, t.used(kr(grossSalaryMonthly)))
    // When the handle has glided to it.
    setTimeout(() => burst(boxOf(main.current?.querySelector('.drag-point, .kk-piles [data-pile="pocket"]')), 22), 700)
  }

  const tabs: ToolBarTab[] = !ready ? [] : VIEWS.map((id) => ({ id, label: t.tabs[id], icon: TAB_ICONS[id], to: addressOf(id) }))
  const more: MenuEntry[] = [
    { id: 'undo', label: t.menu.undo, hint: undo.canUndo ? undo.message : undefined, icon: Undo2, shortcut: shortcutLabel('Z'), disabled: !undo.canUndo, onSelect: () => void undo.undo() },
    'separator',
    { id: 'guide', label: x.more, icon: CircleHelp, onSelect: () => openPanel('guide') },
    { id: 'help', label: explain ? x.hide : x.show, icon: Lightbulb, onSelect: toggleExplain },
    ...(ready ? [
      { id: 'rates', label: t.menu.rates, icon: Percent, onSelect: () => openPanel('rates') },
      { id: 'reset', label: t.menu.reset, icon: RotateCcw, onSelect: () => replace({ kommun: undefined, church: undefined, ...defaultInputs(figures) }, t.reseted) },
    ] : []),
    'separator',
    ...displayMenu,
  ]
  const away = kr(result.totalNetIncome / (view === 'steps' && per === 'year' ? 1 : 12))

  // A panel that covers the page shows the messages itself.
  const toasts = (<>
    <div className={'bk-toast' + (toast.show ? ' show' : '')} role="status" aria-live="polite">{toast.msg}</div>
    <UndoToast open={undo.open} message={undo.message} onUndo={() => void undo.undo()} onHold={undo.hold} />
  </>)
  const covered = sheet && (panel === 'rates' ? 'rates' : step ? 'step' : null)
  const shared = { inputs, result, best, jump, explain, figure: setFigure, onEdit: change, onUse: take, onRates: () => openPanel('rates'), onGuide: () => openPanel('guide') }
  return (
    <div ref={root} className={'kk-root tool-page panel-room' + (active ? ' vt-page' : '')}>
      <ToolBar path="/konsultkalkyl" title={t.toolName} tabs={tabs} current={view} more={more} saveVisible={saved} figure={ready && figureAway ? away : null} />
      <main className="views" ref={main} tabIndex={-1} aria-label={ready ? t.tabs[view] : undefined}>
        {status === 'loading' && <p className="view-reading" role="status">{t.reading}</p>}
        {status === 'failed' && <section><ReadFailed className="view-empty" text={t.readFailed} /></section>}
        {ready && <YearlyFiguresNotice tool="contracting" year={thisYear} dividendAllowance={inputs.dividendAllowance} onUpdate={(dividendAllowance) => change({ dividendAllowance })} />}
        {ready && view === 'calc' && <CalcView {...shared} year={year} taxYear={thisYear} example={status === 'example'} />}
        {ready && view === 'pay' && <PayView {...shared} others={others} figures={figures} />}
        {ready && view === 'steps' && <StepsView result={result} per={per} onPer={setPer} open={step} explain={explain} figure={setFigure} onOpen={openStep} onGuide={shared.onGuide} />}
      </main>
      {ready && <RatesPanel open={panel === 'rates'} inputs={inputs} year={year} taxYear={thisYear} onEdit={change} onKommun={(kommun) => replace({ ...kommunRate(kommun), ...churchInKommun(inputs.church) }, t.usedKommun(kommun.name))} onClose={() => setPanel(null)} toasts={covered === 'rates' && toasts} />}
      {ready && <StepPanel step={step} inputs={inputs} result={result} figures={figures} taxYear={thisYear} per={per} onStep={setStep} onClose={() => setStep(null)} toasts={covered === 'step' && toasts} />}
      <GuidePanel open={panel === 'guide'} onClose={() => setPanel(null)} title={t.guide.title} steps={[
        [Clock, t.guide.time, t.guide.timeText], [Building2, t.guide.company, t.guide.companyText],
        [ChartSpline, t.guide.mix, t.guide.mixText], [ListOrdered, t.guide.steps, t.guide.stepsText],
      ]} />
      {!covered && toasts}
    </div>
  )
}
