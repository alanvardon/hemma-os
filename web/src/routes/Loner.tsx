import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { ArrowLeftRight, Bell, CalendarRange, Check, CircleHelp, FileDown, FileUp, Lightbulb, Mail, PenLine, Scale, Undo2 } from 'lucide-react'
import type { MenuEntry } from '../components/ActionMenu'
import { GuidePanel } from '../components/Explain'
import { m as explainM } from '../components/Explain.messages'
import { useLang, useMessages } from '../components/LanguageProvider'
import ReadFailed from '../components/ReadFailed'
import { SHEET_QUERY } from '../components/sheetQuery'
import ToolBar, { type ToolBarTab } from '../components/ToolBar'
import UndoToast from '../components/UndoToast'
import { useConfirm } from '../components/useConfirm'
import { useDisplayMenu } from '../components/useDisplayMenu'
import { useExplanations } from '../components/useExplanations'
import { useNoticeHeight } from '../components/useNoticeHeight'
import { useReadFailed } from '../components/useReadFailed'
import { useSaveFlash } from '../components/useSaveFlash'
import { useToast } from '../components/useToast'
import { useFigureAway, useToolView } from '../components/useToolView'
import { useUndo } from '../components/useUndo'
import type { SalarySubmission } from '../lib/hushallsbudget'
import { boxOf, burst, rippleOn } from '../lib/page-motion'
import { PersistenceError, persistenceErrorMessage } from '../lib/persistence-error'
import * as salaryStore from '../lib/salary-store'
import { entriesOf, nextMonthFor, yearsOf, yearSum, type MonthEntry } from '../lib/salary-year'
import { shortcutLabel } from '../lib/shortcut'
import { useToolPageActive } from '../lib/toolTransition'
import { useMedia } from '../lib/useMedia'
import EditPanel from './loner/EditPanel'
import type { MonthTools } from './loner/MonthDetail'
import NowView from './loner/NowView'
import SettingsPanel from './loner/SettingsPanel'
import { kr } from './loner/shared'
import { useHalfEditor } from './loner/useHalfEditor'
import { useReminderSettings } from './loner/useReminderSettings'
import { useResultEmails } from './loner/useResultEmails'
import { useSalaries } from './loner/useSalaries'
import { useTransfers } from './loner/useTransfers'
import { otherOf, SLOTS, useWho } from './loner/useWho'
import YearView from './loner/YearView'
import { currentMonth, monthLabel, monthTitle } from './loner-labels'
import { m } from './Loner.messages'

const VIEWS = ['now', 'year'] as const
const RIPPLES = '.btn-go, .btn-quiet, .tool-bar-tab, .tool-bar-add, .tool-bar-plus, .lo-year-month'

function download(name: string, text: string, type: string) {
  const url = URL.createObjectURL(new Blob([text], { type }))
  const link = document.createElement('a')
  link.href = url
  link.download = name
  document.body.appendChild(link)
  link.click()
  link.remove()
  URL.revokeObjectURL(url)
}

export default function Loner() {
  const { lang } = useLang()
  const t = useMessages(m)
  const x = useMessages(explainM)
  const active = useToolPageActive('/loner')
  useLayoutEffect(() => { document.documentElement.classList.remove('calc-layout') }, [])
  useNoticeHeight()
  useEffect(() => { document.title = t.docTitle(t.toolName) }, [t])
  const sheet = useMedia(SHEET_QUERY)
  const displayMenu = useDisplayMenu()
  const confirm = useConfirm()
  const [explain, toggleExplain] = useExplanations()
  const { toast, showToast } = useToast()
  const { saveVisible, flashSaved } = useSaveFlash()
  const undo = useUndo({ failedMessage: t.confirm.undoFailed, onUndone: () => showToast(t.confirm.unmarked) })

  const thisMonth = currentMonth()
  const salaries = useSalaries(thisMonth)
  const { subs, views, loaded, transferOf } = salaries
  const who = useWho(subs)
  const transfers = useTransfers({ salaries, who, undo, showToast })
  const emails = useResultEmails(salaries, showToast)
  const reminder = useReminderSettings(showToast)
  // With nothing saved here either, we don't know that no month was sent in.
  const unread = useReadFailed('salary_submissions') && !subs.length

  // ── Views and panels ──
  const main = useRef<HTMLElement>(null)
  const [guide, setGuide] = useState(false)
  const [settings, setSettings] = useState(false)
  const closeSide = () => { setGuide(false); setSettings(false) }
  const { view, addressOf, showView } = useToolView(VIEWS, main, closeSide)
  const [setFigure, figureAway] = useFigureAway()
  const openGuide = () => { closeSide(); setGuide(true) }
  const openSettings = () => { closeSide(); setSettings(true) }
  const root = useRef<HTMLDivElement>(null)
  useEffect(() => (root.current ? rippleOn(root.current, RIPPLES) : undefined), [])

  const editor = useHalfEditor({
    thisMonth, salaries, showToast,
    onSaved: (status, slot) => {
      flashSaved()
      if (status === 'finalized') {
        showToast(t.msg.complete)
        setTimeout(() => burst(boxOf(main.current?.querySelector('.lo-lines'))), 500)
      } else showToast(status === 'pending' ? t.msg.sentIn(who.name(otherOf(slot))) : t.msg.saved)
    },
    onEdited: (id) => { flashSaved(); undo.dismiss(); void salaries.reloadEmails(); emails.offerFor(id) },
  })

  // ── The months ──
  const years = useMemo(() => yearsOf(views), [views])
  const [chosenYear, setYear] = useState<string | null>(null)
  const [chosen, setChosen] = useState<string | null>(null)
  const year = chosenYear && years.includes(chosenYear) ? chosenYear : years[0] ?? thisMonth.slice(0, 4)
  const entries = useMemo(() => entriesOf(views, year, thisMonth), [views, year, thisMonth])
  const picked = entries.find((entry) => entry.key === chosen) ?? entries.findLast((entry) => entry.view.status !== 'empty')
  const waits = ({ view: month, row }: MonthEntry) => {
    if (!row) return month.status === 'waiting' || month.status === 'zero_total'
    const kind = transferOf(row)?.kind
    return kind === 'awaiting' || kind === 'stale'
  }
  const current = views.find((one) => one.month === thisMonth)!
  // Something sent in shows that the month is under way. Without that, nothing is claimed.
  const now: MonthEntry | null = unread && current.status === 'empty' ? null : { key: current.submission?.id ?? thisMonth, view: current, row: current.submission, duplicate: false }
  const older = years.flatMap((one) => entriesOf(views, one, thisMonth).toReversed()).filter((entry) => entry.view.month !== thisMonth && waits(entry))
  const openMonth = (entry: MonthEntry) => { setYear(entry.view.month.slice(0, 4)); setChosen(entry.key); showView('year') }

  async function remove(row: SalarySubmission) {
    if (!row.id || !(await confirm({ title: t.year.confirmRemoveTitle, message: t.year.confirmRemoveMessage, confirmLabel: t.year.confirmRemove }))) return
    try {
      await salaryStore.remove(row.id)
    } catch {
      showToast(t.msg.removeFailed)
      return
    }
    undo.clear()
    showToast(t.msg.removed(monthLabel(row.month, lang)))
    void salaries.reload()
  }

  // ── Files ──
  const file = useRef<HTMLInputElement>(null)
  async function importFile(chosenFile: File | undefined) {
    if (!chosenFile) return
    try {
      const added = await salaryStore.importJSON(await chosenFile.text())
      flashSaved()
      showToast(added > 0 ? t.msg.imported(added) : t.msg.importNothing)
    } catch (error) {
      // Any other error is about the file, and brings its own text.
      if (error instanceof PersistenceError) showToast(persistenceErrorMessage(error, lang))
      else showToast(t.msg.importFailed(error instanceof Error && error.message ? error.message : t.msg.unknownError))
    }
    void salaries.reload()
  }

  // ── Render ──
  const tabs: ToolBarTab[] = !loaded ? [] : [
    { id: 'now', label: t.tabs.now, icon: Scale, to: addressOf('now') },
    { id: 'year', label: t.tabs.year, icon: CalendarRange, to: addressOf('year'), ...(older.length > 0 && { count: older.length, note: t.confirm.count(older.length) }) },
  ]
  const add: MenuEntry[] = !loaded || (unread && !now) ? [] : SLOTS.filter(who.canCreate).map((slot) => {
    const month = nextMonthFor(views, slot, thisMonth) ?? thisMonth
    return { id: slot, label: who.submitLabel(slot), hint: monthTitle(month, lang), icon: PenLine, onSelect: () => { closeSide(); void editor.openNew(month, slot) } }
  })
  const more: MenuEntry[] = [
    { id: 'undo', label: t.menu.undo, hint: undo.canUndo ? undo.message : undefined, icon: Undo2, shortcut: shortcutLabel('Z'), disabled: !undo.canUndo, onSelect: () => void undo.undo() },
    'separator',
    { id: 'guide', label: x.more, icon: CircleHelp, onSelect: openGuide },
    { id: 'help', label: explain ? x.hide : x.show, icon: Lightbulb, onSelect: toggleExplain },
    { id: 'settings', label: t.menu.settings, icon: Bell, onSelect: openSettings },
    'separator',
    { id: 'import', label: t.menu.import, icon: FileUp, onSelect: () => file.current?.click() },
    { id: 'csv', label: t.menu.csv, icon: FileDown, onSelect: () => void salaryStore.exportCSV().then((text) => download('salary-submissions.csv', text, 'text/csv')) },
    { id: 'json', label: t.menu.json, icon: FileDown, onSelect: () => void salaryStore.exportJSON().then((text) => download('salary-submissions.json', text, 'application/json')) },
    'separator',
    ...displayMenu,
  ]
  // A panel that covers the page shows the messages itself.
  const toasts = (<>
    <div className={'bk-toast' + (toast.show ? ' show' : '')} role="status" aria-live="polite">{toast.msg}</div>
    <UndoToast open={undo.open && !emails.offerOpen} message={undo.message} onUndo={() => void undo.undo()} onHold={undo.hold} />
    <UndoToast open={emails.offerOpen} message={t.email.offer} actionLabel={t.email.offerAction} onUndo={emails.accept} onHold={emails.hold} />
  </>)
  const inEditor = editor.target !== null, inSettings = settings && sheet
  const tools: MonthTools = {
    who, transfers, emails, emailStatus: salaries.emails, onRemove: (row) => void remove(row),
    onNew: (month, slot) => { closeSide(); void editor.openNew(month, slot) },
    onEdit: (month, slot, row) => { closeSide(); editor.openHalf(month, slot, row) },
  }
  const shared = { tools, explain, figure: setFigure, onGuide: openGuide }
  const sum = yearSum(subs, year)
  const away = view === 'now' ? now?.row?.transfer_amount : sum.a + sum.b

  return (
    <div ref={root} className={'lo-root tool-page panel-room' + (active ? ' vt-page' : '')}>
      <ToolBar path="/loner" title={t.toolName} tabs={tabs} current={view} add={add} more={more} saveVisible={saveVisible} figure={loaded && figureAway && away ? kr(away) : null} />

      <main className="views" ref={main} tabIndex={-1} aria-label={loaded ? t.tabs[view] : undefined}>
        {!loaded && <p className="view-reading" role="status">{t.reading}</p>}
        {loaded && unread && <section><ReadFailed className="view-empty" text={t.readFailed} /></section>}
        {loaded && view === 'now' && <NowView {...shared} entry={now} older={older} reminder={reminder} onOpenMonth={openMonth} onSettings={openSettings} />}
        {loaded && view === 'year' && !(unread && !picked) && (
          <YearView {...shared} subs={subs} years={years} year={year} entries={entries} picked={picked} waits={waits}
            onYear={(one) => { setYear(one); setChosen(null) }} onPick={setChosen} onStart={() => showView('now')} />
        )}
      </main>

      <EditPanel target={editor.target} views={views} months={editor.months} who={who} onSave={editor.save} onClose={editor.close} onReload={(month, slot) => void editor.reopen(month, slot)} toasts={toasts} />
      <SettingsPanel open={settings} onClose={() => setSettings(false)} reminder={reminder} toasts={inSettings && toasts} />
      <GuidePanel open={guide} onClose={() => setGuide(false)} title={t.guide.title} steps={[
        [PenLine, t.guide.write, t.guide.writeText], [ArrowLeftRight, t.guide.even, t.guide.evenText],
        [Mail, t.guide.mail, t.guide.mailText], [Check, t.guide.done, t.guide.doneText],
      ]} />
      <input ref={file} type="file" accept="application/json,.json" hidden aria-label={t.importAria}
        onChange={(event) => { void importFile(event.target.files?.[0]); event.target.value = '' }} />
      {!inEditor && !inSettings && toasts}
    </div>
  )
}
