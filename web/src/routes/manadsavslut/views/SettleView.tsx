import { useEffect, useMemo, useRef, useState } from 'react'
import { Check, ChevronRight, TriangleAlert } from 'lucide-react'
import AnimatedRows from '../../../components/AnimatedRows'
import DoneMark from '../../../components/DoneMark'
import { Lead, Why } from '../../../components/Explain'
import FigureChange from '../../../components/FigureChange'
import Icon from '../../../components/Icon'
import { useLang, useMessages } from '../../../components/LanguageProvider'
import ReadFailed from '../../../components/ReadFailed'
import { itemsForMonth, monthLabel, monthsWithOpenItems, netBalance, otherPerson, settleScope, type Item, type Payment, type Person } from '../../../lib/manadsavslut'
import { owedFor } from '../../../lib/month-end-sort'
import { m } from '../messages'
import { boxOf, burst } from '../../../lib/page-motion'
import { fmtMoney, M } from '../shared'
import { WhatFor, type Closing } from './Balance'
import { vm } from './messages'

const FEW = 3

/** Who owes whom, why, what is still to sort, and the months that are settled. */
export default function SettleView({
  items, chosenMonth, onMonth, closing, figure, payments, itemsOf, historyUnknown, historyRead, waiting, checking, bankNeeds, known, settledCount, busy, explain, nameOf, onSettle, onSort, onBank, onOpen, onOpenPayment, onGuide,
}: {
  /** What the figures are made of: with a settlement on its way out, as it was before. */
  items: readonly Item[]
  /** YYYY-MM, or 'all'. */
  chosenMonth: string
  onMonth: (month: string) => void
  closing: Closing
  /** The big figure, for the top bar to follow. */
  figure: (element: HTMLElement | null) => void
  payments: Payment[]
  itemsOf: (payment: Payment) => Item[]
  historyUnknown: boolean
  historyRead: boolean
  waiting: { bank: number; talk: number }
  checking: boolean
  /** Why purchases from the bank can be missing here. */
  bankNeeds: string | null
  /** Everything there is to sort has been read. */
  known: boolean
  /** Goes up by one for every settlement made here. */
  settledCount: number
  /** Purchases are still being saved. */
  busy: boolean
  explain: boolean
  nameOf: (p: Person) => string
  onSettle: () => void
  onSort: () => void
  /** To the bank's box. */
  onBank: () => void
  onOpen: (itemId: string) => void
  onOpenPayment: (id: string) => void
  onGuide: () => void
}) {
  const t = useMessages(m)
  const v = useMessages(vm)
  const s = v.settle
  const { lang } = useLang()
  const [all, setAll] = useState(false)
  const allOpen = useMemo(() => items.filter((item) => !item.paid && !item.pending), [items])
  const { month: inMonth, items: open } = useMemo(() => settleScope(allOpen, chosenMonth), [allOpen, chosenMonth])
  const balance = useMemo(() => netBalance(closing?.step === 2 ? open.filter((item) => !closing.ids.has(item.id)) : open), [open, closing])
  const sides = useMemo(() => ({ a: owedFor(open, 'a').total, b: owedFor(open, 'b').total }), [open])
  const months = useMemo(() => monthsWithOpenItems(allOpen), [allOpen])
  const only = inMonth !== 'all' ? inMonth : months.length === 1 ? months[0] : ''
  const month = only
    ? new Date(Number(only.slice(0, 4)), Number(only.slice(5)) - 1, 1).toLocaleDateString(lang === 'en' ? 'en-GB' : 'sv-SE', { month: 'long' })
    : null
  const unsorted = waiting.bank + waiting.talk
  const owes = !!balance.from && balance.amount > 0

  const done = useRef<HTMLDivElement>(null)
  const celebrated = useRef(settledCount)
  useEffect(() => {
    if (closing || celebrated.current === settledCount) return
    celebrated.current = settledCount
    const wait = setTimeout(() => burst(boxOf(done.current?.querySelector('svg')), 34), 620)
    return () => clearTimeout(wait)
  }, [settledCount, closing])

  const why = {
    text: v.why.text,
    rows: [
      ...(['a', 'b'] as const).map((payer) => ({ label: v.why.part(nameOf(otherPerson(payer)), nameOf(payer)), value: fmtMoney(sides[payer]) })),
      { label: owes ? s.owesShort(nameOf(balance.from!), nameOf(balance.to!)) : v.why.even, value: fmtMoney(balance.amount), total: true },
    ],
  }
  const shown = all ? payments : payments.slice(0, FEW)

  return (
    <>
      {explain && <Lead onGuide={onGuide}>{v.lead.settle}</Lead>}
      <section>
        {open.length ? (
          <>
            {months.length > 1 && (
              <div className="ma-sort-tools ma-settle-month">
                <label className="ma-month"><span className="visually-hidden">{v.sort.month}</span>
                  <select className="select" value={inMonth} disabled={!!closing} onChange={(event) => onMonth(event.target.value)}>
                    <option value="all">{v.sort.all}</option>
                    {months.map((key) => <option key={key} value={key}>{v.sort.monthOption(key === '' ? t.noDate : monthLabel(key, lang), itemsForMonth(allOpen, key).length)}</option>)}
                  </select>
                </label>
                {inMonth !== 'all' && <p className="view-soft ma-hidden">{v.sort.hidden(allOpen.length - open.length)} <button type="button" className="link-btn" disabled={!!closing} onClick={() => onMonth('all')}>{v.sort.showHidden}</button></p>}
              </div>
            )}
            <div className="ma-top">
              <div>
                <h2 className="view-soft balance-label">{owes ? t.balance.owes(nameOf(balance.from!), nameOf(balance.to!)) : s.even}</h2>
                <p className="big balance-amount" ref={figure}>{M(balance.amount)}<FigureChange value={balance.amount} format={fmtMoney} /></p>
                {!owes && !closing && <p className="view-soft">{s.evenOpen(open.length)}</p>}
              </div>
              <button type="button" className="btn-go is-tall balance-settle" disabled={busy || !!closing} onClick={onSettle}>
                {!owes && !closing ? s.close : month ? s.button(month) : t.balance.settleUp}
              </button>
            </div>
            {explain && <Why {...why} />}
            <WhatFor key={inMonth} items={open} nameOf={nameOf} closing={closing} onOpen={onOpen} />
          </>
        ) : items.some((item) => item.paid) || !unsorted ? (
          <div className="ma-even" ref={done}>
            <DoneMark />
            <div><h2 className="big">{s.even}</h2><p className="view-soft">{s.evenText}</p></div>
          </div>
        ) : <p className="view-note">{s.onlyWaiting}</p>}
      </section>

      <section>
        {unsorted > 0 ? (
          <button type="button" className="ma-todo" onClick={onSort}>
            <span className="ma-todo-count">{unsorted}</span>
            <span className="line-text"><b>{s.unsorted(unsorted)}</b><small>{s.unsortedText(waiting.bank, waiting.talk)}</small></span>
            <span className="ma-todo-go">{s.sort}<Icon icon={ChevronRight} size={18} /></span>
          </button>
        ) : open.length > 0 && known && !bankNeeds && (
          <div className="ma-todo is-done">
            <span className="ma-todo-count"><Icon icon={Check} size={30} /></span>
            <span className="line-text"><b>{s.sorted}</b><small>{s.sortedText}</small></span>
          </div>
        )}
        {bankNeeds && (
          <p className="ma-missing"><Icon icon={TriangleAlert} size={16} /><span>{bankNeeds} <button type="button" className="link-btn" onClick={onBank}>{s.show}</button></span></p>
        )}
        <p className={'ma-checking' + (checking ? ' is-on' : '')} role="status">{checking && <><span className="ma-dots" aria-hidden="true"><i /><i /><i /></span>{s.checking}</>}</p>
      </section>

      <section>
        <div className="view-head">
          <div><h2>{s.history}</h2></div>
          {payments.length > FEW && <button type="button" className="link-btn" onClick={() => setAll(!all)}>{all ? s.showFewer : s.showAll(payments.length)}</button>}
        </div>
        {historyUnknown
          // Nothing until this page's own read is in: saved ones may still come.
          ? historyRead && <ReadFailed className="empty" text={t.history.readFailed} />
          : !payments.length && <p className="view-soft">{t.history.none}</p>}
        {payments.length > 0 && (
          <AnimatedRows rows={shown} className="lines">
            {(payment) => (
              <button type="button" className="line is-button" aria-haspopup="dialog" onClick={() => onOpenPayment(payment.id)}>
                <span className="line-text"><b>{payment.period_label || payment.created_at.slice(0, 10)}</b><small>{s.count(itemsOf(payment).length)}</small></span>
                <span className="line-number">
                  <b>{fmtMoney(payment.amount)}</b>
                  <small>{payment.from_person && payment.to_person && payment.amount > 0 ? s.paid(nameOf(payment.from_person), nameOf(payment.to_person)) : s.noTransfer}</small>
                </span>
                <Icon icon={ChevronRight} size={18} className="line-chevron" />
              </button>
            )}
          </AnimatedRows>
        )}
      </section>
    </>
  )
}
