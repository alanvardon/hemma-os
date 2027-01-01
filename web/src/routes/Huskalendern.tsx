import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Bell, CalendarDays, Check, CircleHelp, Coins, FileText, Lightbulb, Undo2 } from 'lucide-react'
import type { MenuEntry } from '../components/ActionMenu'
import { GuidePanel } from '../components/Explain'
import { m as explainM } from '../components/Explain.messages'
import Icon from '../components/Icon'
import { useLang, useMessages } from '../components/LanguageProvider'
import ReadFailed from '../components/ReadFailed'
import ToolBar, { type ToolBarTab } from '../components/ToolBar'
import UndoToast from '../components/UndoToast'
import { useDisplayMenu } from '../components/useDisplayMenu'
import { useExplanations } from '../components/useExplanations'
import { useNoticeHeight } from '../components/useNoticeHeight'
import { useSaveFlash } from '../components/useSaveFlash'
import { useToast } from '../components/useToast'
import { useFigureAway, useToolView } from '../components/useToolView'
import { useUndo } from '../components/useUndo'
import { todayISO } from '../lib/date'
import { addYearsISO, type HouseItem } from '../lib/huskalendern'
import * as Store from '../lib/huskalendern-store'
import { aheadOf, doneYears, needsYou } from '../lib/huskalendern-view'
import { boxOf, burst, fly, pulse, rippleOn } from '../lib/page-motion'
import { isQueued, persistenceErrorMessage } from '../lib/persistence-error'
import { shortcutLabel } from '../lib/shortcut'
import { useToolPageActive } from '../lib/toolTransition'
import ContractsView from './huskalendern/ContractsView'
import DoneView from './huskalendern/DoneView'
import ItemPanel, { type ItemDraft, type PanelTarget } from './huskalendern/ItemPanel'
import { m } from './huskalendern/messages'
import { iconOf, kindOf, kr, monthText } from './huskalendern/shared'
import type { House, Kind } from './huskalendern/types'
import { useHouse } from './huskalendern/useHouse'
import YearView from './huskalendern/YearView'

const VIEWS = ['year', 'contracts', 'done'] as const
const RIPPLES = '.btn-go, .btn-quiet, .tool-bar-tab, .tool-bar-add, .tool-bar-plus'
const VIEW_OF: Record<Kind, (typeof VIEWS)[number]> = { job: 'year', contract: 'contracts', done: 'done' }
const draftOf = ({ id: _, created_at: __, auto: ___, ...draft }: HouseItem): ItemDraft => draft

export default function Huskalendern() {
  const { lang } = useLang()
  const t = useMessages(m)
  const x = useMessages(explainM)
  const active = useToolPageActive('/huskalendern')
  useNoticeHeight()
  useEffect(() => { document.title = t.docTitle }, [t])
  const displayMenu = useDisplayMenu()
  const [explain, toggleExplain] = useExplanations()
  const { toast, showToast } = useToast()
  const { saveVisible, flashSaved } = useSaveFlash()

  const today = todayISO()
  const { items, rows, loaded, unread, refresh, ratesFailed, bankFailed } = useHouse(today)
  const ahead = aheadOf(rows, today)
  const years = useMemo(() => doneYears(items, today), [items, today])
  const [busy, setBusy] = useState(false)
  const house: House = { items, today, busy }

  // ── Views and panels ──
  const main = useRef<HTMLElement>(null)
  const [chosen, setChosen] = useState<string | null>(null)
  const [open, setOpen] = useState<string | null>(null)
  const [panel, setPanel] = useState<PanelTarget | null>(null)
  const [guide, setGuide] = useState(false)
  const { view, addressOf, showView } = useToolView(VIEWS, main, () => { setGuide(false); setOpen(null) })
  const [setFigure, figureAway] = useFigureAway()
  const root = useRef<HTMLDivElement>(null)
  useEffect(() => (root.current ? rippleOn(root.current, RIPPLES) : undefined), [])
  const opened = useRef(0)
  const openPanel = (target: Omit<PanelTarget, 'key'>) => { setGuide(false); setPanel({ ...target, key: ++opened.current }) }
  const addNew = (kind: Kind, idea?: PanelTarget['idea']) => openPanel({ kind, item: null, date: kind === 'done' ? today : '', idea })
  const choose = useCallback((id: string) => setChosen(id), [])

  // ── Saving ──
  const undo = useUndo({
    failedMessage: t.msg.undoFailed,
    onUndone: async (queued) => { showToast(queued ? persistenceErrorMessage(queued, lang) : t.msg.undone); await refresh() },
  })
  /** Runs a change and reads the rows again. What waits on this device is saved too,
   *  but can't be undone here. `null` when nothing was saved, which has been said. */
  async function write<R>(change: () => Promise<R>): Promise<{ result: R | null } | null> {
    setBusy(true)
    try {
      let result: R | null = null
      try {
        result = await change()
      } catch (error) {
        showToast(persistenceErrorMessage(error, lang))
        if (!isQueued(error)) return null
        undo.clear()
      }
      await refresh()
      if (result !== null) flashSaved()
      return { result }
    } finally { setBusy(false) }
  }

  async function save(draft: ItemDraft, item: HouseItem | null): Promise<boolean> {
    const saved = await write(() => (item ? Store.updateItem(item.id, draft) : Store.addItem(draft)))
    if (!saved) return false
    setPanel(null)
    const row = saved.result
    if (!row) return true
    if (item) undo.offer(t.msg.saved, async () => { await Store.updateItem(item.id, draftOf(item)) })
    else {
      undo.offer(t.msg.added, async () => { await Store.removeItem(row.id) })
      setChosen(row.id)
      // It is shown where it went.
      if (view !== 'year' || row.type === 'log') showView(VIEW_OF[kindOf(row)])
    }
    return true
  }

  async function remove(item: HouseItem) {
    const removed = await write(() => Store.removeItem(item.id))
    if (!removed) return
    setPanel(null)
    if (removed.result !== null) undo.offer(t.msg.removed(item.title), async () => { await Store.addItem(draftOf(item)) })
  }

  async function markDone(item: HouseItem, from: Element) {
    const start = boxOf(from)
    const place = ahead.findIndex((one) => one.id === item.id)
    const next = ahead[place + 1] ?? ahead[place - 1]
    const done = await write(() => Store.markDone(item.id, today))
    if (!done) return
    const tab = root.current?.querySelector('a.tool-bar-tab:last-of-type')
    void fly(start, boxOf(tab), { text: item.title }).then(() => pulse(tab ?? null, 1.12))
    burst(start)
    setOpen(null)
    if (next) setChosen(next.id)
    // The button that was pressed is gone.
    const line = next && main.current?.querySelector<HTMLElement>(`.line[data-id="${CSS.escape(next.id)}"]`)
    ;(line || main.current)?.focus({ preventScroll: true })
    if (!done.result) return
    const receipt = done.result
    const again = item.interval_years ? addYearsISO(today, item.interval_years) : null
    undo.offer(again ? t.msg.doneNext(t.about(monthText(again, lang))) : t.msg.done, async () => { await Store.undoDone(receipt); setChosen(item.id) })
  }

  const actions = {
    onDone: (item: HouseItem, from: Element) => void markDone(item, from),
    onRenew: (item: HouseItem) => {
      let date = item.date ?? today
      do date = addYearsISO(date, 1)!; while (date <= today)
      openPanel({ kind: 'contract', item, date, renew: true })
    },
    onChange: (item: HouseItem) => openPanel({ kind: kindOf(item), item, date: item.date ?? '' }),
  }

  // ── Render ──
  const needs = ahead.filter(needsYou).length
  const empty = loaded && !unread && items.length === 0
  const spent = years.reduce((sum, year) => sum + year.cost, 0)
  const tabs: ToolBarTab[] = !loaded ? [] : [
    { id: 'year', label: t.tabs.year, icon: CalendarDays, to: addressOf('year'), ...(needs > 0 && { count: needs, note: t.year.waits(needs) }) },
    { id: 'contracts', label: t.tabs.contracts, icon: FileText, to: addressOf('contracts') },
    { id: 'done', label: t.tabs.done, icon: Check, to: addressOf('done') },
  ]
  const add: MenuEntry[] = !loaded || unread ? [] : [
    { id: 'job', label: t.add.job, icon: Bell, onSelect: () => addNew('job') },
    { id: 'contract', label: t.add.contract, icon: FileText, onSelect: () => addNew('contract') },
    { id: 'done', label: t.add.done, icon: Check, onSelect: () => addNew('done') },
  ]
  const more: MenuEntry[] = [
    { id: 'undo', label: t.menu.undo, hint: undo.canUndo ? undo.message : undefined, icon: Undo2, shortcut: shortcutLabel('Z'), disabled: !undo.canUndo, onSelect: () => void undo.undo() },
    'separator',
    { id: 'guide', label: x.more, icon: CircleHelp, onSelect: () => setGuide(true) },
    { id: 'help', label: explain ? x.hide : x.show, icon: Lightbulb, onSelect: toggleExplain },
    'separator',
    ...displayMenu,
  ]
  // A panel that covers the page shows the messages itself.
  const toasts = (<>
    <div className={'bk-toast' + (toast.show ? ' show' : '')} role="status" aria-live="polite">{toast.msg}</div>
    <UndoToast open={undo.open} message={undo.message} onUndo={() => void undo.undo()} onHold={undo.hold} />
  </>)
  const shared = { house, explain, t, open, onOpen: setOpen, onGuide: () => setGuide(true), ...actions }
  return (
    <div ref={root} className={'hk-root tool-page panel-room' + (active ? ' vt-page' : '')}>
      <ToolBar path="/huskalendern" title={t.title} tabs={tabs} current={view} add={add} more={more} saveVisible={saveVisible}
        figure={loaded && figureAway ? (view === 'done' ? (spent > 0 ? kr(spent) : null) : needs > 0 ? t.year.waits(needs) : null) : null} />

      <main className="views" ref={main} tabIndex={-1} aria-label={loaded ? t.tabs[view] : undefined}>
        {!loaded && <p className="view-reading" role="status">{t.loading}</p>}
        {loaded && unread && <section><ReadFailed className="view-empty" text={t.readFailed} /></section>}
        {loaded && ratesFailed && view !== 'done' && <section className="hk-failed"><p className="view-note" role="status">{t.auto.ratesReadFailed}</p></section>}
        {bankFailed && loaded && view !== 'done' && <section className="hk-failed"><p className="view-note" role="status">{t.auto.bankReadFailed}</p></section>}
        {empty && view === 'year' && (
          <section className="hk-start">
            <h2>{t.empty.title}</h2>
            <p>{t.empty.text}</p>
            <div className="hk-ideas">
              {t.ideas.job.map((idea) => <button key={idea.title} type="button" className="btn-quiet" onClick={() => addNew('job', idea)}><Icon icon={iconOf({ category: idea.category! })} size={16} />{idea.title}</button>)}
              {t.ideas.contract.slice(0, 2).map((idea) => <button key={idea.title} type="button" className="btn-quiet" onClick={() => addNew('contract', idea)}><Icon icon={FileText} size={16} />{idea.title}</button>)}
              <button type="button" className="btn-go" onClick={() => addNew('job')}>{t.empty.own}</button>
            </div>
          </section>
        )}
        {loaded && view === 'year' && rows.length > 0 && <YearView {...shared} explain={explain && !empty} ahead={ahead} chosen={chosen} onChoose={choose} figure={setFigure} />}
        {loaded && view === 'contracts' && (!unread || ahead.length > 0) && <ContractsView {...shared} ahead={ahead} onAdd={() => addNew('contract')} />}
        {loaded && view === 'done' && !unread && <DoneView {...shared} years={years} figure={setFigure} onAdd={() => addNew('done')} />}
      </main>

      <ItemPanel target={panel} today={today} onSave={save} onRemove={(item) => void remove(item)} onClose={() => setPanel(null)} toasts={toasts} />
      <GuidePanel open={guide} onClose={() => setGuide(false)} title={t.guide.title} steps={[
        [CalendarDays, t.guide.ring, t.guide.ringText], [Check, t.guide.done, t.guide.doneText],
        [FileText, t.guide.contracts, t.guide.contractsText], [Coins, t.guide.costs, t.guide.costsText],
      ]} />
      {panel === null && toasts}
    </div>
  )
}
