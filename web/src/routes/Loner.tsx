import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { ArrowLeftRight, Bell, CalendarRange, Check, CircleHelp, FileDown, FileUp, Mail, PenLine, Scale, Trash2, Undo2 } from 'lucide-react'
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
import { useNoticeHeight } from '../components/useNoticeHeight'
import { useReadFailed } from '../components/useReadFailed'
import { useSaveFlash } from '../components/useSaveFlash'
import { useToast } from '../components/useToast'
import { useFigureAway, useToolView } from '../components/useToolView'
import { useUndo } from '../components/useUndo'
import type { SalarySubmission } from '../lib/hushallsbudget'
import type { Slot } from '../lib/loner'
import { boxOf, burst, rippleOn } from '../lib/page-motion'
import { PersistenceError, persistenceErrorMessage } from '../lib/persistence-error'
import type { ResultsEmailStatus } from '../lib/salary-email-store'
import * as salaryStore from '../lib/salary-store'
import { entriesOf, monthRow, nextMonthFor, yearsOf, yearSum, type MonthEntry } from '../lib/salary-year'
import { shortcutLabel } from '../lib/shortcut'
import { useToolPageActive } from '../lib/toolTransition'
import { useMedia } from '../lib/useMedia'
import EditPanel from './loner/EditPanel'
import MonthRow from './loner/MonthRow'
import MonthView from './loner/MonthView'
import SettingsPanel from './loner/SettingsPanel'
import { kr } from './loner/shared'
import { useHalfEditor } from './loner/useHalfEditor'
import { useReminderSettings } from './loner/useReminderSettings'
import { useResultEmails } from './loner/useResultEmails'
import { useSalaries } from './loner/useSalaries'
import { useTransfers } from './loner/useTransfers'
import { otherOf, SLOTS, useWho } from './loner/useWho'
import YearView from './loner/YearView'
import { currentMonth, monthLabel, shortDate } from './loner-labels'
import { m } from './Loner.messages'

const VIEWS = ['now', 'year'] as const
const RIPPLES = '.btn-go, .btn-quiet, .tool-bar-tab, .lo-person, .lo-year-month'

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

  /** The month too: its key is another one when it is finished, or removed. */
  const [chosen, setChosen] = useState<{ key: string; month: string } | null>(null)
  const editor = useHalfEditor({
    thisMonth, salaries, showToast,
    onSaved: (status, slot, month) => {
      flashSaved()
      // It may have been sent in for another month than the one shown.
      setChosen({ key: month, month })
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
  const year = chosenYear && years.includes(chosenYear) ? chosenYear : years[0] ?? thisMonth.slice(0, 4)
  const waits = ({ view: month, row }: MonthEntry) => {
    if (!row) return month.status === 'waiting' || month.status === 'zero_total'
    const kind = transferOf(row)?.kind
    return kind === 'awaiting' || kind === 'stale'
  }
  // This month, and the next one when somebody here can already send in for it.
  const next = SLOTS.filter(who.canCreate).map((slot) => nextMonthFor(views, slot, thisMonth)).find((month) => month && month > thisMonth) ?? null
  // Something sent in shows that a month is under way. Without that, nothing is claimed.
  const entries = monthRow(views, thisMonth, next).filter((one) => !unread || one.view.status !== 'empty')
  const at = (month: string | undefined) => entries.findLast((one) => one.view.month === month)
  const entry = entries.find((one) => one.key === chosen?.key) ?? at(chosen?.month) ?? at(thisMonth) ?? entries.at(-1) ?? null
  const older = entries.filter((one) => one.view.month !== thisMonth && waits(one)).length
  const pick = (one: MonthEntry) => setChosen({ key: one.key, month: one.view.month })
  const openNew = (month: string, slot: Slot) => { closeSide(); void editor.openNew(month, slot) }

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
    { id: 'year', label: t.tabs.year, icon: CalendarRange, to: addressOf('year'), ...(older > 0 && { count: older, note: t.confirm.count(older) }) },
  ]
  const row = loaded && view === 'now' ? entry?.row ?? null : null
  const mail = row?.id ? mailState(row, salaries.emails.get(row.id)) : null
  /** `changed`: the month was changed after its last results email. One in the queue has it already. */
  function mailState(of: SalarySubmission, sent: ResultsEmailStatus | undefined): { hint?: string; changed: boolean } {
    if (sent?.queued) return { hint: t.email.onTheWay, changed: false }
    const sentAt = Date.parse(sent?.last_sent_at ?? ''), changedAt = Date.parse(of.updated_at ?? '')
    const date = shortDate(sent?.last_sent_at, lang)
    return { hint: date ? t.email.lastSent(date) : undefined, changed: Number.isFinite(sentAt) && changedAt > sentAt }
  }
  const transfer = row && transferOf(row)?.kind
  const { settings: remind, unknown: remindUnknown } = reminder
  const remindHint = !remind ? undefined : remindUnknown ? t.reminder.unknownShort : remind.enabled ? t.reminder.on(remind.send_day) : t.reminder.off
  // What can be done with the month that is shown, and isn't what comes next in it.
  const ofMonth: MenuEntry[] = !row?.id ? [] : [
    { id: 'results', label: t.email.resend, hint: mail?.hint, icon: Mail, disabled: emails.isSending(row.id), onSelect: () => void emails.send(row.id!) },
    ...((transfer === 'awaiting' || transfer === 'stale') && who.isPayer(row)
      ? [{ id: 'confirmation', label: t.confirm.resend, icon: Mail, disabled: transfers.isBusy(row), onSelect: () => transfers.remind(row) }] : []),
    { id: 'remove', label: t.year.remove(monthLabel(row.month, lang)), icon: Trash2, danger: true, onSelect: () => void remove(row) },
    'separator',
  ]
  const more: MenuEntry[] = [
    { id: 'undo', label: t.menu.undo, hint: undo.canUndo ? undo.message : undefined, icon: Undo2, shortcut: shortcutLabel('Z'), disabled: !undo.canUndo, onSelect: () => void undo.undo() },
    'separator',
    ...ofMonth,
    { id: 'guide', label: x.more, icon: CircleHelp, onSelect: openGuide },
    { id: 'settings', label: t.menu.settings, hint: remindHint, icon: Bell, onSelect: openSettings },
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
  const sum = yearSum(subs, year)
  const away = view === 'now' ? row?.transfer_amount : sum.a + sum.b

  return (
    <div ref={root} className={'lo-root tool-page panel-room' + (active ? ' vt-page' : '')}>
      <ToolBar path="/loner" title={t.toolName} tabs={tabs} current={view} more={more} saveVisible={saveVisible} figure={loaded && figureAway && away ? kr(away) : null} />

      <main className="views" ref={main} tabIndex={-1} aria-label={loaded ? t.tabs[view] : undefined}>
        {!loaded && <p className="view-reading" role="status">{t.reading}</p>}
        {loaded && unread && <section><ReadFailed className="view-empty" text={t.readFailed} /></section>}
        {loaded && view === 'now' && entry && (
          <div className="lo-page">
            <MonthRow entries={entries} current={entry} thisYear={thisMonth.slice(0, 4)} waits={waits} onPick={pick} />
            <MonthView entry={entry} thisMonth={thisMonth} who={who} transfers={transfers} changed={mail?.changed ?? false} sending={!!row?.id && emails.isSending(row.id)}
              onSend={() => { if (row?.id) void emails.send(row.id) }} onNew={openNew} onEdit={(of, slot, finished) => { closeSide(); editor.openHalf(of, slot, finished) }} figure={setFigure} />
          </div>
        )}
        {loaded && view === 'year' && !(unread && !years.length) && (
          <YearView subs={subs} years={years} year={year} entries={entriesOf(views, year, thisMonth)} who={who} waits={waits} figure={setFigure}
            onYear={setYear} onOpen={(one) => { pick(one); showView('now') }} onStart={() => showView('now')} />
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
