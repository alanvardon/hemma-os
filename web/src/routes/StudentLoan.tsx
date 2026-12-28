import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { ChartSpline, CircleHelp, Clock, Coins, Columns3, Lightbulb, Percent, RotateCcw, SlidersHorizontal, Undo2 } from 'lucide-react'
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
import { stockholmTodayISO } from '../lib/date'
import { rippleOn } from '../lib/page-motion'
import { shortcutLabel } from '../lib/shortcut'
import { computeStudentLoan, defaultStudentLoanInputs, type StudentLoanInputs } from '../lib/studentloan'
import * as store from '../lib/studentloan-store'
import { cheapest, payYears } from '../lib/studentloan-view'
import { useToolPageActive } from '../lib/toolTransition'
import { useMedia } from '../lib/useMedia'
import CalcView from './studentloan/CalcView'
import RulesPanel from './studentloan/RulesPanel'
import { gbp, wayText } from './studentloan/shared'
import WaysView from './studentloan/WaysView'
import { m } from './StudentLoan.messages'

const VIEWS = ['calc', 'ways'] as const
const TAB_ICONS = { calc: ChartSpline, ways: Columns3 }
const RIPPLES = '.btn-go, .btn-quiet, .tool-bar-tab'

/** When, if ever, a UK Plan 1 loan is worth paying off from Sweden. */
export default function StudentLoan() {
  const t = useMessages(m)
  const x = useMessages(explainM)
  const active = useToolPageActive('/student-loan')
  useNoticeHeight()
  useEffect(() => { document.title = t.docTitle }, [t])
  const sheet = useMedia(SHEET_QUERY)
  const displayMenu = useDisplayMenu()
  const [explain, toggleExplain] = useExplanations()
  const { toast, showToast } = useToast()
  const undo = useUndo({ failedMessage: t.undoFailed, onUndone: () => showToast(t.undone) })

  const [today] = useState(() => stockholmTodayISO())
  const { inputs, status, edit, saved } = useToolInputs<StudentLoanInputs>({ store, tool: 'studentloan', example: () => defaultStudentLoanInputs(today) })
  const result = useMemo(() => computeStudentLoan(inputs), [inputs])
  const years = useMemo(() => payYears(inputs, result), [inputs, result])
  const best = useMemo(() => cheapest(result, years), [result, years])
  const ready = status === 'example' || status === 'own'

  // The year that is looked at: how many years from now, or letting it run, which stays
  // chosen when that takes another number of years.
  const [chosen, setChosen] = useState<number | 'run'>(0)
  const last = Math.max(0, years.length - 1), at = chosen === 'run' ? last : Math.min(chosen, last)
  const choose = useCallback((next: number) => setChosen(next >= last ? 'run' : next), [last])

  const main = useRef<HTMLElement>(null)
  const [panel, setPanel] = useState<'rules' | 'guide' | null>(null)
  const { view, addressOf } = useToolView(VIEWS, main, () => setPanel(null))
  const [setFigure, figureAway] = useFigureAway()
  const root = useRef<HTMLDivElement>(null)
  useEffect(() => (root.current ? rippleOn(root.current, RIPPLES) : undefined), [])

  // Counts the times that a button, and not a hand on a slider, set the values.
  const [jump, setJump] = useState(0)
  /** An undo may never write over a later change, so that change ends it. */
  const change = (next: Partial<StudentLoanInputs>) => { undo.clear(); edit(next) }
  const replace = (next: Partial<StudentLoanInputs>, message: string) => {
    const before = inputs
    const set = (values: Partial<StudentLoanInputs>) => { setJump((n) => n + 1); edit(values) }
    set(next)
    undo.offer(message, async () => { set({ slc_monthly_gbp: undefined, ...before }) })
  }

  const tabs: ToolBarTab[] = !ready ? [] : VIEWS.map((id) => ({ id, label: t.tabs[id], icon: TAB_ICONS[id], to: addressOf(id) }))
  const more: MenuEntry[] = [
    { id: 'undo', label: t.menu.undo, hint: undo.canUndo ? undo.message : undefined, icon: Undo2, shortcut: shortcutLabel('Z'), disabled: !undo.canUndo, onSelect: () => void undo.undo() },
    'separator',
    { id: 'guide', label: x.more, icon: CircleHelp, onSelect: () => setPanel('guide') },
    { id: 'help', label: explain ? x.hide : x.show, icon: Lightbulb, onSelect: toggleExplain },
    ...(ready ? [
      { id: 'rules', label: t.menu.rules, icon: SlidersHorizontal, onSelect: () => setPanel('rules') },
      { id: 'reset', label: t.menu.reset, icon: RotateCcw, onSelect: () => replace(defaultStudentLoanInputs(today), t.reseted) },
    ] : []),
    'separator',
    ...displayMenu,
  ]
  const answers = years.length > 0 && inputs.balance_gbp > 0
  const away = view === 'ways' ? gbp(result.monthly_repayment_gbp) : answers ? wayText(t.ways, best.way, years[best.at].year) : null

  // A panel that covers the page shows the messages itself.
  const toasts = (<>
    <div className={'bk-toast' + (toast.show ? ' show' : '')} role="status" aria-live="polite">{toast.msg}</div>
    <UndoToast open={undo.open} message={undo.message} onUndo={() => void undo.undo()} onHold={undo.hold} />
  </>)
  const covered = sheet && panel === 'rules'
  const shared = { inputs, result, years, best, at, explain, figure: setFigure, onGuide: () => setPanel('guide') }
  return (
    <div ref={root} className={'sl-root tool-page panel-room' + (active ? ' vt-page' : '')}>
      <ToolBar path="/student-loan" title={t.toolName} tabs={tabs} current={view} more={more} saveVisible={saved} figure={ready && figureAway ? away : null} />
      <main className="views" ref={main} tabIndex={-1} aria-label={ready ? t.tabs[view] : undefined}>
        {status === 'loading' && <p className="view-reading" role="status">{t.reading}</p>}
        {status === 'failed' && <section><ReadFailed className="view-empty" text={t.readFailed} /></section>}
        {ready && <YearlyFiguresNotice tool="studentLoan" today={today} saved={inputs} onUpdate={change} />}
        {ready && view === 'calc' && <CalcView {...shared} example={status === 'example'} jump={jump} onEdit={change} onAt={choose} onTry={replace} onRules={() => setPanel('rules')} />}
        {ready && view === 'ways' && <WaysView {...shared} />}
      </main>
      {ready && <RulesPanel open={panel === 'rules'} inputs={inputs} writeoffYear={result.writeoff_year} thisYear={Number(today.slice(0, 4))} onEdit={change} onClose={() => setPanel(null)} toasts={covered && toasts} />}
      <GuidePanel open={panel === 'guide'} onClose={() => setPanel(null)} title={t.guide.title} steps={[
        [Percent, t.guide.part, t.guide.partText], [Clock, t.guide.ends, t.guide.endsText],
        [Coins, t.guide.today, t.guide.todayText], [ChartSpline, t.guide.years, t.guide.yearsText],
      ]} />
      {!covered && toasts}
    </div>
  )
}
