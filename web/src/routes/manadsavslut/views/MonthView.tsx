import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { Check, ChevronDown, ChevronRight } from 'lucide-react'
import { usePresence } from 'motion/react'
import AnimatedRows from '../../../components/AnimatedRows'
import Collapse from '../../../components/Collapse'
import Icon from '../../../components/Icon'
import { useLang, useMessages } from '../../../components/LanguageProvider'
import ReadFailed from '../../../components/ReadFailed'
import { stockholmTodayISO } from '../../../lib/date'
import { inScope, monthKey, monthLabel, netBalance, type Item, type Payment, type Person } from '../../../lib/manadsavslut'
import { progressOf, stepNow, sumState, type StepNumber } from '../../../lib/month-end-page'
import { newestFirst } from '../../../lib/month-end-sort'
import { boxOf, fly, isCalm, pulse } from '../../../lib/page-motion'
import { m } from '../messages'
import { fmtMoney } from '../shared'
import type { BankFeed } from '../useBankFeed'
import type { SettlementDraft } from '../useMonthEnd'
import type { SettlementTransfers } from '../useSettlementTransfers'
import type { Sorting } from '../useSorting'
import { BankButton, BankNeeds, BankProblem, BankWays } from './BankBox'
import { vm } from './messages'
import type { PurchaseActions } from './PurchaseRows'
import RowList from './RowList'
import SettleStep, { EMPTY_FORM, SettledStep, type Closing, type SettleForm } from './SettleStep'
import SharedStep from './SharedStep'
import SortStep from './SortStep'
import SumCard from './SumCard'
import { useMonthName, usePurchaseWords } from './usePurchaseWords'
import type { Triage } from './useTriage'

const FEW = 8

/** One month from beginning to end: sort your own purchases, see what is shared, settle
 *  it. Each of the three opens by itself when it is its turn, and is opened and closed at
 *  any time. The sum stays in sight beside them. */
export default function MonthView({ month, months, left, before, next, onMonth, sorting, triage, feed, counts, items, payments, itemsOf, historyUnknown, read, closing, celebrate, justSettled, self, viewer, partnerName, undo, nameOf, figure, actions, adding, transfers, onAdd, onSettle, onRenew, onConnect, onFile }: {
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
  /** The same, or whose card is connected here: only for what is shown where. */
  viewer: Person | null
  partnerName: string
  undo: { canUndo: boolean; undo: () => Promise<void> }
  nameOf: (p: Person) => string
  /** The big figure, for the top bar to follow. */
  figure: (element: HTMLElement | null) => void
  actions: PurchaseActions
  /** The panel for a purchase is open. */
  adding: boolean
  transfers: SettlementTransfers
  onAdd: () => void
  onSettle: (draft: SettlementDraft) => Promise<boolean>
  onRenew: (accountId: string) => void
  onConnect: () => void
  onFile: () => void
}) {
  const t = useMessages(m)
  const v = useMessages(vm)
  const s = v.month
  const { lang } = useLang()
  const words = usePurchaseWords(nameOf, self)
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
  const title = capital(when)
  /** The user's own that are sorted, also those that are not shared. */
  const mine = sorting.purchases.filter((one) => (one.row || one.payer === self) && one.label !== 'choose' && (month === 'all' ? one.label !== 'settled' : monthKey(one.date_purchased) === month))

  // ── How far both have come ──
  const others = feed.accounts.filter((account) => account.user_id !== feed.userId)
  const me = progressOf({ counts: feed.known && read ? { [month]: triage.left } : null, accounts: feed.own, month, newest, todayISO })
  const partner = progressOf({ counts, accounts: others, month, newest, todayISO })
  /** Not in the sum: not sorted by one of you, or to talk about. */
  const waits = triage.left + talk.length + (partner.kind === 'left' ? partner.n : 0)
  // Said to be settled when that is saved, not before.
  const known = sumState({ settled: isSettled, mine: me, talk: talk.length, partner, over }), state = closing === 2 ? 'settled' : known
  // Without a bank of theirs there is nothing more to wait for.
  const certain = known === 'final' || (known === 'none' && partner.kind === 'byHand')

  // ── The three steps ──
  // Nothing opens before it is known what there is to do.
  const reading = !read || (!feed.known && !feed.code && !feed.failure)
  // Not another one while a month is being settled: if that fails, all is as it was.
  const turn = reading && !triage.left ? null : stepNow({ settled: isSettled, left: triage.left, talk: talk.length, partner })
  /** Those the user has opened or closed. The others follow what there is to do. */
  const [folds, setFolds] = useState<{ month: string; now: StepNumber | null; by: Partial<Record<StepNumber, boolean>>; keep?: boolean }>({ month, now: turn, by: {} })
  if (folds.month !== month || folds.now !== turn) {
    const by = folds.month === month ? { ...folds.by } : {}
    // One that is finished closes and the next one opens, whatever was pressed before.
    if (!folds.keep) for (const step of [folds.now, turn]) if (step) delete by[step]
    setFolds({ month, now: turn, by })
  }
  const isOpen = (step: StepNumber) => (closing && step === 3) || (folds.by[step] ?? turn === step)
  const [forms, setForms] = useState<{ month: string; form: SettleForm }>({ month, form: EMPTY_FORM })
  const form = forms.month === month ? forms.form : EMPTY_FORM

  // The next step comes into sight, and takes the focus when what had it is gone.
  const page = useRef<HTMLDivElement>(null)
  const at = reading || !turn ? '' : month + '|' + turn, was = useRef(at)
  useEffect(() => {
    const before = was.current
    was.current = at
    // Not when the page has only just been read, or shows another month.
    if (!at || before === at || before.split('|')[0] !== month) return
    const title = (step: string | number | null) => page.current?.querySelector<HTMLElement>(`[data-step="${step}"] .ma-step-title`)
    const next = title(turn), active = document.activeElement
    if (!next) return
    if (!active || active === document.body || title(before.split('|')[1])?.closest('.ma-step')?.contains(active)) next.focus({ preventScroll: true })
    // Where it is when the one before it has folded.
    const wait = setTimeout(() => {
      const { top } = next.getBoundingClientRect()
      if (top < 80 || top > window.innerHeight * 0.6) window.scrollTo?.({ top: window.scrollY + top - 100, behavior: isCalm() ? 'auto' : 'smooth' })
    }, isCalm() ? 0 : 380)
    return () => clearTimeout(wait)
  }, [at, month, turn])

  // The sum goes to where the month is settled.
  useEffect(() => {
    if (closing !== 2) return
    const sum = page.current?.querySelector('.balance-amount') ?? null, title = page.current?.querySelector('[data-step="3"] .ma-step-title > span') ?? null
    void fly(boxOf(sum), boxOf(title), { lift: 60 }).then(() => pulse(title, 1.08))
  }, [closing])

  // The month that is shown is in sight in the row, however many there are.
  const row = useRef<HTMLElement>(null)
  useLayoutEffect(() => {
    const nav = row.current, current = nav?.querySelector<HTMLElement>('[aria-current]')
    if (nav && current) nav.scrollLeft = current.offsetLeft - (nav.clientWidth - current.offsetWidth) / 2
  }, [month, months.length])

  // ── Words ──
  const balance = isSettled
    ? payment ? { from: payment.from_person, to: payment.to_person, amount: payment.amount } : netBalance(paid)
    : netBalance(open)
  const { from, to } = balance
  const owes = !!from && !!to && balance.amount > 0
  const sentence = (you: (name: string) => string, they: (name: string) => string, both: (x: string, y: string) => string) =>
    (from === self ? you(nameOf(to!)) : to === self ? they(nameOf(from!)) : both(nameOf(from!), nameOf(to!)))
  const sumTitle = isSettled ? (owes ? sentence(s.youPaid, s.paidYou, v.settle.paid) : v.settle.noTransfer)
    : owes ? sentence(s.youOwe, s.owesYou, t.balance.owes) : open.length ? s.even : s.nothingYet
  const sinceDay = (one: { since: string | null }) => one.since && words.dayOf(one.since)
  // The most important reason why the sum can change, or that it can't.
  const note = isSettled || closing === 2 ? waits ? s.note.settledWaits : s.note.settled
    : me.kind === 'unknown' ? feed.code ? s.note.code : reading ? s.note.reading : s.note.unread
      : triage.left ? open.length ? s.note.soFar : s.note.sort(triage.left)
        : partner.kind === 'left' ? s.note.theyLeft(partnerName, partner.n)
          : talk.length ? s.note.talk(talk.length)
            : !open.length ? s.note.nothing
              : !over ? s.note.notOver(capital(monthName(month === 'all' ? newest : month, [])))
                : me.kind === 'stale' ? s.note.yourBank(sinceDay(me))
                  : partner.kind === 'stale' ? s.note.theirBank(partnerName, sinceDay(partner))
                    : partner.kind === 'byHand' ? s.note.byHand(partnerName) : partner.kind === 'unknown' ? s.note.unknown(partnerName) : s.note.ready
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

  const stepOf = (n: StepNumber, isDone: boolean, body: ReactNode, waiting?: string) => {
    const open = isOpen(n)
    return (
      <section className="ma-step" data-step={n} data-now={turn === n || undefined} data-done={isDone || undefined} data-open={open || undefined}>
        <h2>
          <button type="button" className="ma-step-title" aria-expanded={open} onClick={() => setFolds({ ...folds, by: { ...folds.by, [n]: !open } })}>
            <span>{s.steps[n]}</span>
            {isDone && <><Icon icon={Check} size={20} /><span className="visually-hidden">, {s.done}</span></>}
            {!open && waiting && <small>{waiting}</small>}
            <Icon icon={ChevronDown} size={22} />
          </button>
        </h2>
        <Collapse open={open} animateFirst={false} className="ma-step-fold"><StepBody>{body}</StepBody></Collapse>
      </section>
    )
  }

  return (
    <div className="ma-month-page" ref={page}>
      <BankNeeds feed={feed} onRenew={onRenew} />
      <h1 className="visually-hidden">{title}</h1>
      <div className="ma-month-row">
        <nav className="ma-months" aria-label={s.nav} ref={row} data-many={month === 'all' || undefined}>
          {months.map((key) => {
            const [text, hot] = tabText(key)
            const current = key === month || (month === 'all' && left.includes(key))
            return (
              <button key={key} type="button" className="ma-month-tab" aria-current={current ? 'true' : undefined} disabled={!!closing} aria-label={`${nameOfMonth(key)}: ${text}`} title={`${nameOfMonth(key)}: ${text}`} onClick={() => onMonth(key)}>
                <span>{short(key)}</span>{hot && !current && <i aria-hidden="true" />}
              </button>
            )
          })}
        </nav>
        <BankButton feed={feed} onConnect={onConnect} />
      </div>
      <BankWays feed={feed} onConnect={onConnect} onFile={onFile} />
      <BankProblem feed={feed} />

      <div className="ma-month-grid">
        <div className="ma-steps">
          {stepOf(1, !triage.left && me.kind !== 'unknown',
            triage.left > 0 ? <SortStep triage={triage} feed={feed} undo={undo} nameOf={nameOf} onOpen={actions.onOpen} />
              : mine.length > 0 ? (
                <RowList nameOf={nameOf} self={self} actions={actions} rows={newestFirst(mine).map((one) => ({
                  id: one.id, name: words.name(one.description), amount: one.amount, tag: words.labelOf(one.label, one.payer, one.amount),
                  text: [words.day(one.date_purchased), one.payer !== self && words.cardOf(one.payer)].filter(Boolean).join(' · '),
                  purchase: isSettled || one.label === 'settled' ? null : one,
                }))} />
              ) : <p className="view-soft">{me.kind === 'unknown' ? note : s.nothingToSort}</p>,
            triage.left ? v.sort.left(triage.left) : undefined)}
          {stepOf(2, isSettled || state === 'final',
            <SharedStep key={month} items={isSettled ? paid : open} talk={talk} settled={isSettled} partner={partner} partnerName={partnerName} self={self} viewer={viewer}
              purchases={sorting.purchases} nameOf={nameOf} actions={actions} adding={adding} onAdd={onAdd} />)}
          {stepOf(3, isSettled, isSettled ? (
            <SettledStep when={title} payment={payment} celebrate={celebrate} transfers={transfers} nameOf={nameOf} onOpenPayment={actions.onOpenPayment}
              date={payment && /^\d{4}/.test(payment.created_at) ? words.dayOf(stockholmTodayISO(new Date(payment.created_at))) : null}
              next={next === undefined ? null : { name: monthName(next, []) }} onNext={() => { onMonth(next!); window.scrollTo?.({ top: 0, behavior: isCalm() ? 'auto' : 'smooth' }) }} />
          ) : (
            <SettleStep open={saved} month={month} when={when} certain={certain} closing={closing} busy={sorting.saving} waits={waits}
              form={form} setForm={(to) => setForms({ month, form: to })}
              several={left.length > 1 ? { name: month === 'all' ? short(single) : when, all: month === 'all' } : null}
              // The others stay as they are: this is only about what is settled.
              onAll={(all) => { const to = all ? 'all' : single; onMonth(to); setFolds({ month: to, now: turn, by: { 1: isOpen(1), 2: isOpen(2), 3: true }, keep: true }) }}
              onSettle={onSettle} />
          ))}
        </div>
        <SumCard figure={figure} balance={balance} title={sumTitle} state={state} note={note} hideAmount={!open.length && !isSettled && !closing} />
      </div>

      <History payments={payments} itemsOf={itemsOf} unknown={historyUnknown} read={read} transfers={transfers} nameOf={nameOf} onOpen={actions.onOpenPayment} />
    </div>
  )
}

const capital = (text: string) => text.charAt(0).toUpperCase() + text.slice(1)

/** What is in a step. On its way out nothing in it can be pressed. */
function StepBody({ children }: { children: ReactNode }) {
  const [present] = usePresence(false)
  return <div className="ma-step-body" inert={!present}>{children}</div>
}

/** The months that are settled, each of them to look at or to open again. */
function History({ payments, itemsOf, unknown, read, transfers, nameOf, onOpen }: {
  payments: readonly Payment[]; itemsOf: (payment: Payment) => Item[]; unknown: boolean; read: boolean; transfers: SettlementTransfers; nameOf: (p: Person) => string; onOpen: (id: string) => void
}) {
  const t = useMessages(m)
  const s = useMessages(vm).settle
  const [open, setOpen] = useState(false)
  const [all, setAll] = useState(false)
  // Nothing until this page's own read is in: saved ones may still come.
  if (unknown) return read && <ReadFailed className="empty" text={t.history.readFailed} />
  if (!payments.length) return null
  return (
    <section className="ma-history">
      <h2><button type="button" aria-expanded={open} onClick={() => setOpen(!open)}><span>{s.history}</span><Icon icon={ChevronDown} size={18} /></button></h2>
      <Collapse open={open} animateFirst={false} className="ma-step-fold">
        <AnimatedRows key={String(all)} rows={all ? payments : payments.slice(0, FEW)} className="ma-rows">
          {(payment) => (
            <button type="button" className="ma-row-line" aria-haspopup="dialog" onClick={() => onOpen(payment.id)}>
              <span className="line-text"><b>{payment.period_label || payment.created_at.slice(0, 10)}</b><small>{[s.count(itemsOf(payment).length), transfers.textOf(payment)].filter(Boolean).join(' · ')}</small></span>
              <span className="ma-row-amount">{fmtMoney(payment.amount)}<small>{payment.from_person && payment.to_person && payment.amount > 0 ? s.paid(nameOf(payment.from_person), nameOf(payment.to_person)) : s.noTransfer}</small></span>
              <Icon icon={ChevronRight} size={18} className="line-chevron" />
            </button>
          )}
        </AnimatedRows>
        {payments.length > FEW && <button type="button" className="btn-quiet ma-all" onClick={() => setAll(!all)}>{all ? s.showFewer : s.showAll(payments.length)}</button>}
      </Collapse>
    </section>
  )
}
