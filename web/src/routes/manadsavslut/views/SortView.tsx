import { useEffect, useRef, type ReactNode } from 'react'
import { ChevronRight } from 'lucide-react'
import AnimatedRows from '../../../components/AnimatedRows'
import DoneMark from '../../../components/DoneMark'
import { Lead } from '../../../components/Explain'
import Icon from '../../../components/Icon'
import { useMessages } from '../../../components/LanguageProvider'
import type { Item, Person, Treatment } from '../../../lib/manadsavslut'
import { boxOf, fly } from '../../../lib/page-motion'
import { fmtMoney } from '../shared'
import type { BankFeed } from '../useBankFeed'
import { vm } from './messages'
import TreatmentPick from './TreatmentPick'
import type { Triage } from './useTriage'

/** Where the purchases from the bank come in: how many there are to go through, and
 *  what you two have to talk about. They are gone through on a screen of their own. */
export default function SortView({ triage, talk, feed, read, saving, bank, importSection, explain, nameOf, onDecide, onGuide, onSettle }: {
  triage: Triage
  /** Saved as "ask later". */
  talk: readonly Item[]
  feed: BankFeed
  /** The saved purchases have been read. */
  read: boolean
  saving: boolean
  /** The bank's box, or what replaces it. */
  bank: ReactNode
  importSection: ReactNode
  explain: boolean
  nameOf: (p: Person) => string
  onDecide: (item: Item, how: Treatment, message: string) => void
  onGuide: () => void
  onSettle: () => void
}) {
  const v = useMessages(vm)
  const s = v.sort
  const { words, month, left, elsewhere } = triage
  // The chosen month stays in the list, also when nothing new is left in it.
  const months = month === 'all' || triage.months.includes(month) ? triage.months : [...triage.months, month].sort().reverse()
  const page = useRef<HTMLElement>(null)
  // Nothing new is left. What is saved as "ask later" can wait, and is counted beside it.
  const done = !left && !saving && feed.known && read

  // New ones come out of the bank.
  const { arrived } = feed
  const greeted = useRef(arrived)
  useEffect(() => {
    if (!arrived || greeted.current === arrived) return
    greeted.current = arrived
    const from = boxOf(page.current?.querySelector('[data-bank] .view-round')), to = boxOf(page.current?.querySelector('.ma-call .ma-todo-count'))
    arrived.ids.slice(0, 7).forEach((_, i) => void fly(from, to, { color: 'var(--accent-light)', delay: i * 80, lift: 50 }))
  }, [arrived])

  return (
    <>
      {explain && <Lead onGuide={onGuide}>{v.lead.sort}</Lead>}
      <section className="ma-sorting" ref={page} tabIndex={-1} aria-label={v.tabs.sort}>
        {importSection ?? (<>
          {bank}
          {left > 0 && (
            <button type="button" className="ma-todo ma-call" aria-haspopup="dialog" onClick={() => triage.start()}>
              <span className="ma-todo-count">{left}</span>
              <span className="line-text"><b>{s.toGoThrough(left)}</b><small>{s.parts(triage.pairs.length, triage.ask.length, triage.filled.length)}</small></span>
              <span className="ma-todo-go">{s.goThrough}<Icon icon={ChevronRight} size={18} /></span>
            </button>
          )}
          {months.length > 1 && (
            <div className="ma-sort-tools">
              <label className="ma-month"><span className="visually-hidden">{s.month}</span>
                <select className="select" value={month} onChange={(e) => triage.setMonth(e.target.value)}>
                  <option value="all">{s.all}</option>
                  {months.map((key) => <option key={key} value={key}>{s.monthOption(triage.monthText(key), triage.countIn(key))}</option>)}
                </select>
              </label>
              {elsewhere > 0 && <p className="view-soft ma-hidden">{s.hidden(elsewhere)} <button type="button" className="link-btn" onClick={() => triage.setMonth('all')}>{s.showHidden}</button></p>}
            </div>
          )}
          {done && (
            <div className="ma-even">
              <DoneMark />
              <div>
                <h2 className="big">{elsewhere ? s.doneMonth(triage.monthText(month)) : talk.length ? s.doneNew : s.done}</h2>
                <p className="view-soft">{talk.length ? s.doneTalk(talk.length) : elsewhere ? s.doneMonthText : s.doneText}</p>
                <button type="button" className="btn-go" onClick={onSettle}>{s.goSettle}</button>
              </div>
            </div>
          )}
          {talk.length > 0 && (
            <div className="ma-group">
              <div className="view-head"><div><h2>{s.talk} <em key={talk.length}>{talk.length}</em></h2><p className="view-soft">{s.talkText}</p></div></div>
              <AnimatedRows rows={talk} className="lines">{(item) => {
                const name = words.name(item.description), options = words.optionsFor(item.fronted_by, item.enter_amount)
                return (
                  <div className="ma-sort-row" data-row={item.id}>
                    <span className="line-text"><b>{name}</b><small>{words.day(item.date_purchased)} · {s.card(nameOf(item.fronted_by))}</small></span>
                    <span className="ma-sort-amount">{fmtMoney(item.enter_amount)}</span>
                    <TreatmentPick label={words.ask(name, item.enter_amount)} value="pending" options={options}
                      onPick={(how) => { if (how !== 'pending') onDecide(item, how, s.sortedOne(name, options.find((option) => option.how === how)!.label)) }} />
                  </div>
                )
              }}</AnimatedRows>
            </div>
          )}
        </>)}
      </section>
    </>
  )
}
