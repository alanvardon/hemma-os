import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { Check, ChevronDown, ChevronRight } from 'lucide-react'
import { usePresence } from 'motion/react'
import AnimatedRows from '../../../components/AnimatedRows'
import Collapse from '../../../components/Collapse'
import { Lead } from '../../../components/Explain'
import Icon from '../../../components/Icon'
import { useLang, useMessages } from '../../../components/LanguageProvider'
import ReadFailed from '../../../components/ReadFailed'
import { stockholmTodayISO } from '../../../lib/date'
import { inScope, monthKey, monthLabel, netBalance, type Item, type Payment, type Person, type Treatment } from '../../../lib/manadsavslut'
import { progressOf, stepNow, sumState, type StepNumber } from '../../../lib/month-end-page'
import { isCalm } from '../../../lib/page-motion'
import { m } from '../messages'
import { fmtMoney } from '../shared'
import type { BankFeed } from '../useBankFeed'
import type { SettlementDraft } from '../useMonthEnd'
import type { Sorting } from '../useSorting'
import { BankButton, BankNeeds, BankProblem } from './BankBox'
import CheckStep from './CheckStep'
import { vm } from './messages'
import PurchaseRows, { type PurchaseActions } from './PurchaseRows'
import SettleStep, { SettledStep, type Closing } from './SettleStep'
import SortStep from './SortStep'
import SumCard from './SumCard'
import { useMonthName, usePurchaseWords } from './usePurchaseWords'
import type { Triage } from './useTriage'

const FEW = 3

/** One month from beginning to end: sort your own purchases, check the sum, settle it.
 *  The sum, and how far both have come, stay in sight beside it. */
export default function MonthView({ month, months, left, before, next, onMonth, sorting, triage, feed, counts, items, payments, itemsOf, historyUnknown, read, closing, celebrate, justSettled, self, partnerName, undo, explain, nameOf, figure, actions, onSettle, onRenew, onConnect, onFile, onGuide }: {
  /** YYYY-MM, '' (no date) or 'all': everything here is about it. */
  month: string
  /** The months to choose from. */
  months: readonly string[]
  /** Those with something left to do. */
  left: readonly string[]
  /** The month "everything open" was chosen from. */
  before: string | null
  /** The month to go on with when this one is settled. */
  next: string | undefined
  onMonth: (month: string) => void
  sorting: Sorting
  triage: Triage
  feed: BankFeed
  /** How many the other one has left, by month. Null when it isn't known. */
  counts: Readonly<Record<string, number>> | null
  /** What the figures are made of: with a settlement on its way out, as it was before. */
  items: readonly Item[]
  payments: readonly Payment[]
  itemsOf: (payment: Payment) => Item[]
  historyUnknown: boolean
  /** The saved purchases have been read. */
  read: boolean
  closing: Closing
  /** Goes up by one for every settlement made here. */
  celebrate: number
  /** This month was settled a moment ago, with something in it left for next time. */
  justSettled: boolean
  /** Which of the two is signed in, when that is known. */
  self: Person | null
  partnerName: string
  undo: { canUndo: boolean; undo: () => Promise<void> }
  explain: boolean
  nameOf: (p: Person) => string
  /** The big figure, for the top bar to follow. */
  figure: (element: HTMLElement | null) => void
  actions: PurchaseActions
  onSettle: (draft: SettlementDraft) => Promise<boolean>
  onRenew: (accountId: string) => void
  onConnect: () => void
  onFile: () => void
  onGuide: () => void
}) {
  const t = useMessages(m)
  const v = useMessages(vm)
  const s = v.month
  const { lang } = useLang()
  const words = usePurchaseWords(nameOf)
  const monthName = useMonthName()
  const todayISO = stockholmTodayISO(), now = monthKey(todayISO)

  // ── The month ──
  const scope = useMemo(() => inScope(items, month), [items, month])
  const open = useMemo(() => scope.filter((item) => !item.paid && !item.pending), [scope])
  // What is being saved right now is counted, but can't be settled yet.
  const saved = useMemo(() => open.filter((item) => !item.id.startsWith('underway-')), [open])
  const talk = scope.filter((item) => !item.paid && item.pending)
  const paid = scope.filter((item) => item.paid)
  const isSettled = !closing && !open.length && paid.length > 0 && (justSettled || (!triage.left && !talk.length))
  const payment = isSettled ? payments.find((one) => paid.some((item) => item.payment_id === one.id)) ?? null : null
  const newest = left.find((key) => key !== '') ?? now
  const over = (month === 'all' ? newest : month) < now
  const when = monthName(month, [...open, ...talk, ...paid])
  const title = when.charAt(0).toUpperCase() + when.slice(1)
  const mine = sorting.purchases.filter((one) => (one.row || one.payer === self) && one.label !== 'choose' && (month === 'all' ? one.label !== 'settled' : monthKey(one.date_purchased) === month))

  // ── How far both have come ──
  const others = feed.accounts.filter((account) => account.user_id !== feed.userId)
  const me = progressOf({ counts: feed.known && read ? { [month]: triage.left } : null, accounts: feed.own, month, newest, todayISO })
  const partner = progressOf({ counts, accounts: others, month, newest, todayISO })
  /** Not in the sum: not sorted by one of you, or to talk about. */
  const waits = triage.left + talk.length + (partner.kind === 'left' ? partner.n : 0)
  const theirs = scope.filter((item) => (self ? item.fronted_by !== self : !mine.some((one) => one.item?.id === item.id))).length
  const partOf = (sorted: number, progress: typeof me) => (progress.kind === 'left' ? sorted / (sorted + progress.n) : 1)
  // Said to be settled when that is saved, not before.
  const state = closing === 2 ? 'settled' : sumState({ settled: isSettled, mine: me, talk: talk.length, partner, over })

  // ── The three steps ──
  const [chosen, setChosen] = useState<{ month: string; step: StepNumber } | null>(null)
  const [checked, setChecked] = useState<string | null>(null)
  const [changing, setChanging] = useState(false)
  // Nothing opens before it is known what there is to do.
  const reading = !read || (!feed.known && !feed.code && !feed.failure)
  const step = closing ? 3 : reading && !triage.left ? 1 : stepNow({
    chosen: chosen?.month === month && !(chosen.step === 1 && !triage.left) ? chosen.step : null,
    settled: isSettled, left: triage.left, talk: talk.length, partner, checked: checked === month,
  })
  const go = (to: StepNumber) => { setChanging(false); setChosen({ month, step: to }) }

  // The next step comes into sight, and takes the focus when what had it is gone.
  const page = useRef<HTMLDivElement>(null)
  const at = reading ? '' : month + '|' + step, was = useRef(at)
  useEffect(() => {
    const before = was.current
    was.current = at
    // Not when the page has only just been read, or shows another month.
    if (!at || before === at || before.split('|')[0] !== month) return
    const next = page.current?.querySelector<HTMLElement>(`[data-step="${step}"]`)
    if (!next) return
    const active = document.activeElement, closed = page.current?.querySelector(`[data-step="${before.split('|')[1]}"] .ma-step-body`)
    if (!active || active === document.body || closed?.contains(active)) next.focus({ preventScroll: true })
    const { top } = next.getBoundingClientRect()
    if (top < 90 || top > window.innerHeight * 0.6) window.scrollTo?.({ top: window.scrollY + top - 100, behavior: isCalm() ? 'auto' : 'smooth' })
  }, [at, month, step])

  // ── Words ──
  const byName = (p: Person) => (p === self ? null : nameOf(p))
  const balance = isSettled
    ? payment ? { from: payment.from_person, to: payment.to_person, amount: payment.amount } : netBalance(paid)
    : closing === 2 ? { from: null, to: null, amount: 0 } : netBalance(open)
  const { from, to } = balance
  const owes = !!from && !!to && balance.amount > 0
  const sentence = (you: (name: string) => string, they: (name: string) => string, both: (x: string, y: string) => string) =>
    (from === self ? you(nameOf(to!)) : to === self ? they(byName(from!)!) : both(nameOf(from!), nameOf(to!)))
  const sumTitle = isSettled ? (owes ? sentence(s.youPaid, s.paidYou, v.settle.paid) : v.settle.noTransfer)
    : owes ? sentence((name) => s.youOwe(name, when), (name) => s.owesYou(name, when), (x, y) => v.settle.owesWhen(x, y, when))
      : open.length ? s.evenFor(when) : s.nothingYet
  const status = isSettled || closing === 2 ? waits ? s.head.settledWaits : s.head.settled
    : me.kind === 'unknown' ? feed.code ? s.head.code : reading ? s.head.reading : s.head.unread
      : triage.left ? s.head.sort(triage.left)
        : partner.kind === 'left' ? s.head.theyLeft(partnerName, partner.n)
          : !open.length && !talk.length ? s.head.nothing
            : talk.length ? s.head.talk(talk.length)
              : partner.kind === 'done' ? s.head.ready : s.head.yours
  const tabText = (key: string): [text: string, hot: boolean] => {
    const news = sorting.fresh.concat(sorting.duplicates).filter((row) => monthKey(row.date_purchased) === key).length
    if (news) return [s.toSort(news), true]
    const rows = items.filter((item) => monthKey(item.date_purchased) === key && !item.paid)
    const waiting = rows.filter((item) => item.pending).length
    if (waiting) return [s.toTalk(waiting), true]
    if (!rows.length && items.some((item) => item.paid && monthKey(item.date_purchased) === key)) return [s.settled, false]
    if (counts?.[key]) return [s.theyLeft(partnerName, counts[key]), false]
    if (!rows.length) return [s.empty, false]
    return [key < now ? s.toSettle : s.goingOn, false]
  }
  const nameOfMonth = (key: string) => (key === '' ? t.noDate : monthLabel(key, lang))
  const short = (key: string) => (key === '' ? t.noDate : monthName(key, []))
  /** The one that is settled when they are not settled together: where the user came from. */
  const single = before ?? left.filter((key) => key !== '').at(-1) ?? left[0]

  const stepOf = (n: StepNumber, name: string, isDone: boolean, text: string, body: ReactNode, extra?: ReactNode, below?: ReactNode) => (
    <section className="ma-step" data-step={n} data-state={step === n ? 'now' : isDone ? 'done' : 'later'} tabIndex={-1} aria-label={name}>
      <header>
        <span className="ma-step-dot" aria-hidden="true" key={String(isDone && step !== n)}>{isDone && step !== n ? <Icon icon={Check} size={18} /> : n}</span>
        <h2 aria-current={step === n ? 'step' : undefined}>{name}</h2>
        <p className="view-soft">{text}</p>
        {step !== n && extra}
      </header>
      <Collapse open={step === n} animateFirst={false}><StepBody>{body}</StepBody></Collapse>
      {below}
    </section>
  )
  const show = (n: StepNumber) => <button type="button" className="btn-quiet" aria-label={s.showStep(s.steps[n])} onClick={() => go(n)}>{s.show}<Icon icon={ChevronDown} size={16} /></button>

  return (
    <div className="ma-month-page" ref={page}>
      {explain && <Lead onGuide={onGuide}>{v.lead.month}</Lead>}
      <BankNeeds feed={feed} onRenew={onRenew} />
      {months.length > 0 && (
        <nav className="ma-months" aria-label={s.nav}>
          {months.map((key) => {
            const [text, hot] = tabText(key)
            const current = key === month || (month === 'all' && left.includes(key))
            return (
              <button key={key} type="button" className="ma-month-tab" aria-current={current ? 'true' : undefined} data-hot={hot || undefined} disabled={!!closing} aria-label={`${nameOfMonth(key)}: ${text}`} onClick={() => onMonth(key)}>
                <b>{short(key)}</b><small>{text}</small>
              </button>
            )
          })}
        </nav>
      )}
      <div className="ma-month-title">
        <h1>{title}</h1>
        <BankButton feed={feed} onConnect={onConnect} onFile={onFile} />
        <p role="status">{status}</p>
        <BankProblem feed={feed} />
      </div>

      <div className="ma-month-grid">
        <div className="ma-steps">
          {stepOf(1, s.steps[1], !triage.left && me.kind !== 'unknown',
            me.kind === 'unknown' ? '' : triage.left ? (step === 1 ? s.sortText : s.sortWaits(triage.left)) : mine.length ? s.sorted(mine.length) : s.nothingToSort,
            triage.left > 0 && <SortStep triage={triage} feed={feed} undo={undo} nameOf={nameOf} onOpen={actions.onOpen} />,
            triage.left ? show(1) : mine.length > 0 && !isSettled && <button type="button" className="btn-quiet" aria-expanded={changing} onClick={() => setChanging(!changing)}>{changing ? s.close : s.change}<Icon icon={ChevronDown} size={16} /></button>,
            <Collapse open={changing && step !== 1} className="ma-changing"><div className="ma-box"><PurchaseRows rows={mine} nameOf={nameOf} actions={actions} /></div></Collapse>)}
          {stepOf(2, s.steps[2], step === 3 && partner.kind === 'done' && !talk.length && !triage.left,
            isSettled ? s.checkedText : partner.kind === 'left' ? s.theyLeft(partnerName, partner.n) : partner.kind === 'done' && !triage.left && step === 3 ? s.allIn : s.checkText,
            <CheckStep open={open} talk={talk} left={triage.left} partner={partner} partnerName={partnerName} nameOf={nameOf} onOpen={actions.onOpen}
              onDecide={(item: Item, how: Treatment, message) => actions.onRelabel(sorting.purchases.find((one) => one.item?.id === item.id)!, how, message)}
              onNext={() => { setChecked(month); go(3) }} />,
            (!isSettled || talk.length > 0) && !closing && show(2))}
          {stepOf(3, s.steps[3], isSettled, isSettled ? '' : s.settleText,
            isSettled ? (
              <SettledStep when={title} payment={payment} celebrate={celebrate} onOpenPayment={actions.onOpenPayment}
                paidText={payment ? `${owes ? v.settle.paid(nameOf(from!), nameOf(to!)) + ' ' + fmtMoney(balance.amount) : v.settle.noTransfer}, ${words.dayOf(/^\d{4}/.test(payment.created_at) ? stockholmTodayISO(new Date(payment.created_at)) : todayISO)}.` : s.checkedText}
                leftText={waits ? s.settle.waits(waits) : null}
                next={next === undefined ? null : { name: monthName(next, []) }} onNext={() => onMonth(next!)} />
            ) : (
              <SettleStep key={month} open={saved} month={month} when={when} over={over} closing={closing} busy={sorting.saving} nameOf={nameOf}
                several={left.length > 1 ? { name: month === 'all' ? short(single) : when, all: month === 'all' } : null}
                waits={waits}
                onAll={(all) => { const to = all ? 'all' : single; onMonth(to); setChosen({ month: to, step: 3 }) }}
                onSettle={onSettle} />
            ), show(3))}
        </div>
        <SumCard figure={figure} balance={balance} title={sumTitle} state={state} hideAmount={!open.length && !isSettled && !closing} mine={me} partner={partner}
          people={{ me: self ? s.you(nameOf(self)) : s.you(null), other: partnerName }} parts={{ me: partOf(mine.length, me), other: partOf(theirs, partner) }} />
      </div>

      <History payments={payments} itemsOf={itemsOf} unknown={historyUnknown} read={read} nameOf={nameOf} onOpen={actions.onOpenPayment} />
    </div>
  )
}

/** What is in a step. On its way out nothing in it can be pressed. */
function StepBody({ children }: { children: ReactNode }) {
  const [present] = usePresence(false)
  return <div className="ma-step-body" inert={!present}>{children}</div>
}

/** The months that are settled, each of them to look at or to open again. */
function History({ payments, itemsOf, unknown, read, nameOf, onOpen }: {
  payments: readonly Payment[]; itemsOf: (payment: Payment) => Item[]; unknown: boolean; read: boolean; nameOf: (p: Person) => string; onOpen: (id: string) => void
}) {
  const t = useMessages(m)
  const s = useMessages(vm).settle
  const [all, setAll] = useState(false)
  return (
    <section className="ma-history">
      <div className="view-head">
        <div><h2>{s.history}</h2></div>
        {payments.length > FEW && <button type="button" className="btn-quiet" onClick={() => setAll(!all)}>{all ? s.showFewer : s.showAll(payments.length)}</button>}
      </div>
      {unknown
        // Nothing until this page's own read is in: saved ones may still come.
        ? read && <ReadFailed className="empty" text={t.history.readFailed} />
        : !payments.length && <p className="view-soft">{t.history.none}</p>}
      {payments.length > 0 && (
        <AnimatedRows rows={all ? payments : payments.slice(0, FEW)} className="lines">
          {(payment) => (
            <button type="button" className="line is-button" aria-haspopup="dialog" onClick={() => onOpen(payment.id)}>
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
  )
}
