import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { flushSync } from 'react-dom'
import AnimatedRows from '../../../components/AnimatedRows'
import DoneMark from '../../../components/DoneMark'
import { m as explainM } from '../../../components/Explain.messages'
import { useLang, useMessages } from '../../../components/LanguageProvider'
import { stockholmTodayISO } from '../../../lib/date'
import { defaultTriageMonth, monthKey, monthLabel, netBalance, triageMonthKeys, type Item, type Person, type Treatment } from '../../../lib/manadsavslut'
import type { InboxRow } from '../../../lib/bank-feed-store'
import { likelyMatch, type DuplicateRow } from '../../../lib/month-end-sort'
import { boxOf, burst, fly, isCalm } from '../../../lib/page-motion'
import { fmtMoney } from '../shared'
import type { BankFeed } from '../useBankFeed'
import type { MonthEnd } from '../useMonthEnd'
import type { Choice, NewRow, Sorting } from '../useSorting'
import ComparePair from './ComparePair'
import { vm } from './messages'
import PurchaseRows, { type PurchaseActions } from './PurchaseRows'
import SortCards from './SortCards'
import SortDock from './SortDock'
import TreatmentPick from './TreatmentPick'
import { usePurchaseWords } from './usePurchaseWords'

/** One purchase to decide about: new from the bank (`row`), or saved as "ask later" (`item`). */
export interface SortCard {
  id: string
  row?: NewRow
  item?: Item
  name: string
  when: string
  cardName: string
  payer: Person
  amount: number
  /** What was chosen for the same shop last time. */
  last: Treatment | null
  /** What is chosen now, and not added yet. */
  how: Treatment | null
}
/** One that may be there already, and the saved one it is like. */
export interface PairCard extends SortCard { pair: DuplicateRow<InboxRow> }

/**
 * All that is to be sorted, in one list. What was chosen last time is filled in, and
 * the rest is marked. Nothing is saved before "Add", which takes everything chosen,
 * except that a purchase is there already: that is saved when it is said.
 */
export default function SortView({ monthEnd, feed, sorting, bank, importSection, explain, nameOf, actions, onGuide, onSettle }: {
  monthEnd: MonthEnd
  feed: BankFeed
  sorting: Sorting
  /** The bank's box, or what replaces it. */
  bank: ReactNode
  importSection: ReactNode
  explain: boolean
  nameOf: (p: Person) => string
  actions: PurchaseActions
  onGuide: () => void
  onSettle: () => void
}) {
  const v = useMessages(vm)
  const x = useMessages(explainM)
  const s = v.sort
  const { lang } = useLang()
  const words = usePurchaseWords(nameOf)
  const [oneByOne, setOneByOne] = useState(false)
  const [monthChoice, setMonthChoice] = useState<string | null>(null)
  const [added, setAdded] = useState<ReadonlySet<string>>(new Set())
  /** Said to be there already. */
  const [merged, setMerged] = useState<ReadonlySet<string>>(new Set())
  const [busy, setBusy] = useState(false)
  const page = useRef<HTMLElement>(null)
  const { fresh, duplicates, talk, choices, itemsNow } = sorting

  // ── Which months ──
  const rows = useMemo(() => [...fresh, ...duplicates], [fresh, duplicates])
  const months = useMemo(() => triageMonthKeys(rows.map((row) => row.date_purchased)), [rows])
  const month = months.length < 2 ? 'all' : monthChoice !== null && (monthChoice === 'all' || months.includes(monthChoice))
    ? monthChoice : defaultTriageMonth(months, stockholmTodayISO())
  const shown = (row: NewRow) => month === 'all' || monthKey(row.date_purchased) === month
  const hidden = rows.filter((row) => !shown(row)).length
  const monthText = (key: string) => { const text = monthLabel(key, lang); return text.charAt(0).toUpperCase() + text.slice(1) }

  // ── What there is ──
  const cardOf = (row: NewRow): SortCard => ({
    id: row.id, row, name: words.name(row.description), when: words.day(row.date_purchased), cardName: s.card(nameOf(row.frontedBy)),
    payer: row.frontedBy, amount: row.charge, last: row.suggested,
    how: choices[row.id] ?? row.suggested,
  })
  // Newest first, as in the bank.
  const newest = (a: NewRow, b: NewRow) => b.date_purchased.localeCompare(a.date_purchased)
  const cards = fresh.filter(shown).sort(newest).map((row) => cardOf(row))
  const todo = cards.filter((card) => !card.how)
  const ready = cards.filter((card) => card.how)
  // For one that may be there already, what was chosen before that was known doesn't
  // count: first it has to be said that it is another purchase.
  const same = duplicates.filter(shown).sort(newest).map((row): PairCard => ({ ...cardOf(row), how: null, pair: row }))
  const likely = (card: PairCard) => likelyMatch(card.pair, feed.decidedRead === 'yes', Date.now())
  const surelySame = same.filter((card) => likely(card) === 'same')
  const talkCards = talk.map((item): SortCard => ({
    id: item.id, item, name: words.name(item.description), when: words.day(item.date_purchased), cardName: s.card(nameOf(item.fronted_by)),
    payer: item.fronted_by, amount: item.enter_amount, last: null, how: choices[item.id] ?? null,
  }))
  const chosen = [...ready, ...talkCards.filter((card) => card.how && card.how !== 'pending')]
  const picked = chosen.map((card): Choice => (card.row ? { row: card.row, how: card.how! } : { item: card.item!, how: card.how! }))
  const has = (...hows: Treatment[]) => chosen.filter((card) => hows.includes(card.how!)).length
  const count = { shared: has('split', 'full'), own: ready.filter((card) => card.how === 'exclude').length + talkCards.filter((card) => card.how === 'exclude').length, later: has('pending'), left: todo.length + same.length }
  const after = netBalance(sorting.withChoices(picked).filter((item) => !item.paid && !item.pending))

  // Nothing new is left. What is saved as "ask later" can wait, and is counted beside it.
  const done = !rows.length && !sorting.saving && feed.known && !!monthEnd.read
  // What was just added, unless it has been undone.
  const just = sorting.purchases.filter((one) => added.has(one.id) && one.label !== 'choose')
  const now = netBalance(itemsNow.filter((item) => !item.paid && !item.pending))
  const cardsMode = oneByOne && todo.length > 0

  // ── Movement ──
  const figure = () => boxOf(page.current?.querySelector('[data-dock-figure]'))
  const amountOf = (id: string) => boxOf(page.current?.querySelector(`[data-row="${CSS.escape(id)}"] [data-amount]`) ?? page.current?.querySelector('[data-top] [data-amount]'))
  // New ones come out of the bank.
  const arrived = feed.arrived
  const greeted = useRef(arrived)
  useEffect(() => {
    if (!arrived || greeted.current === arrived) return
    greeted.current = arrived
    const from = boxOf(page.current?.querySelector('[data-bank] .view-round')), to = boxOf(page.current?.querySelector('[data-fresh] h2'))
    arrived.ids.slice(0, 7).forEach((_, i) => void fly(from, to, { color: 'var(--accent-light)', delay: i * 80, lift: 50 }))
  }, [arrived])
  const finished = done || just.length > 0
  const wasFinished = useRef(finished)
  useEffect(() => {
    if (finished && !wasFinished.current) setTimeout(() => burst(boxOf(page.current?.querySelector('.done-mark')), 34), 620)
    wasFinished.current = finished
  }, [finished])

  // ── Choices ──
  /** The row under the finger moves to another place: the focus goes on to the next. */
  function moveFocus(id: string) {
    const all = [...(page.current?.querySelectorAll<HTMLElement>('li:not([inert]) [data-row]') ?? [])]
    const at = all.findIndex((row) => row.dataset.row === id)
    if (at < 0 || !all[at].contains(document.activeElement)) return
    const next = all[at + 1] ?? all[at - 1]
    ;(next?.querySelector<HTMLElement>('button') ?? page.current)?.focus({ preventScroll: true })
  }
  function choose(card: SortCard, how: Treatment) {
    if (how === card.how) return
    if (how === 'split' || how === 'full') void fly(amountOf(card.id), figure(), { text: fmtMoney(how === 'split' ? card.amount / 2 : card.amount), color: `var(--side-${card.payer})` })
    if (todo.some((one) => one.id === card.id)) moveFocus(card.id)
    sorting.choose(card.id, how)
  }
  /** Saved at once, so that only what is left to do is left on the page. */
  async function isThere(pairs: readonly PairCard[]) {
    const ids = pairs.map((card) => card.id)
    if (pairs.length === 1) moveFocus(ids[0])
    // Drawn before the pair is gone: this is how it looks on its way out.
    flushSync(() => setMerged((now) => new Set([...now, ...ids])))
    const saved = await sorting.add(pairs.map((card): Choice => ({ row: card.pair, how: 'exclude', there: true })), pairs.length === 1 ? s.sortedOne(pairs[0].name, s.isSame) : s.sameMany(pairs.length))
    if (!page.current?.contains(document.activeElement)) page.current?.focus({ preventScroll: true })
    // Not saved, or later undone: then it is asked about once more.
    if (saved.length) await new Promise((done) => setTimeout(done, 900))
    setMerged((now) => new Set([...now].filter((id) => !ids.includes(id))))
  }
  /** It leaves for the new ones: its amount shows the way there. */
  function second(card: SortCard) {
    const from = amountOf(card.id)
    moveFocus(card.id)
    sorting.isNew(card.id)
    setTimeout(() => {
      const rows = [...(page.current?.querySelectorAll(`li:not([inert]) .ma-sort-row[data-row="${CSS.escape(card.id)}"]`) ?? [])]
      void fly(from, boxOf(rows[0]?.querySelector('[data-amount]')), { text: fmtMoney(card.amount), color: 'var(--accent)' })
    }, 60)
  }
  async function add() {
    if (busy || !chosen.length) return
    const one = chosen.length === 1 ? chosen[0] : null
    setBusy(true)
    try {
      const ids = await sorting.add(picked, one ? s.sortedOne(one.name, words.labelOf(one.how!, one.payer, one.amount)) : s.sortedMany(chosen.length))
      if (!ids.length) return
      setAdded(new Set(ids))
      page.current?.focus({ preventScroll: true })
      page.current?.scrollIntoView?.({ behavior: isCalm() ? 'auto' : 'smooth', block: 'start' })
    } finally { setBusy(false) }
  }

  const row = (card: SortCard, note: string | null, buttons: ReactNode) => (
    <div className="ma-sort-row" data-row={card.id} data-how={card.how ?? undefined}>
      <span className="line-text"><b>{card.name}</b><small>{card.when} · {card.cardName}{card.amount < 0 && ' · ' + s.refund}{note && ' · ' + note}</small></span>
      <span className="ma-sort-amount" data-amount="">{fmtMoney(card.amount)}</span>
      {buttons}
    </div>
  )
  const pick = (card: SortCard, value = card.how) => (
    <TreatmentPick label={words.ask(card.name, card.amount)} value={value} options={words.optionsFor(card.payer, card.amount)} onPick={(how) => choose(card, how)} />
  )
  const head = (title: string, n: number, text: string, { left = false, action }: { left?: boolean; action?: ReactNode } = {}) => (
    <div className="view-head"><div><h2>{title} <em key={n} className={left ? 'is-left' : undefined}>{n}</em></h2><p className="view-soft">{text}</p></div>{action}</div>
  )

  return (
    <section className={'ma-sorting' + (cardsMode ? ' is-cards' : '')} ref={page} tabIndex={-1} aria-label={v.tabs.sort}>
      {explain && <div className="view-lead"><p>{v.lead.sort} <button type="button" className="link-btn" aria-haspopup="dialog" onClick={onGuide}>{x.more}</button></p></div>}
      {importSection ?? (<>
        {bank}
        {months.length > 1 && (
          <div className="ma-sort-tools">
            <label className="ma-month"><span className="visually-hidden">{s.month}</span>
              <select className="select" value={month} onChange={(e) => setMonthChoice(e.target.value)}>
                <option value="all">{s.all}</option>
                {months.map((key) => <option key={key} value={key}>{s.monthOption(monthText(key), rows.filter((one) => monthKey(one.date_purchased) === key).length)}</option>)}
              </select>
            </label>
            {hidden > 0 && <p className="view-soft ma-hidden">{s.hidden(hidden)} <button type="button" className="link-btn" onClick={() => setMonthChoice('all')}>{s.showHidden}</button></p>}
          </div>
        )}

        {finished && (
          <div className="ma-even">
            <DoneMark />
            <div>
              <h2 className="big">{!done ? s.sortedCount(just.length) : talk.length ? s.doneNew : s.done}</h2>
              <p className="view-soft">{just.length > 0 ? (now.from && now.to ? s.nowOwes(nameOf(now.from), nameOf(now.to), fmtMoney(now.amount)) : v.why.even + '.') : talk.length ? s.doneTalk(talk.length) : s.doneText}</p>
              {done && <button type="button" className="btn-go" onClick={onSettle}>{s.goSettle}</button>}
            </div>
          </div>
        )}

        {todo.length > 0 && (
          <div className="ma-group is-todo" data-fresh="">
            {head(s.toChoose, todo.length, s.toChooseText, {
              left: true, action: <button type="button" className="btn-quiet" onClick={() => setOneByOne(!oneByOne)}>{oneByOne ? s.list : s.cards}</button>,
            })}
            {cardsMode ? <SortCards cards={todo} labelOf={words.labelOf} ask={words.ask} onChoose={choose} />
              : <AnimatedRows rows={todo} className="lines">{(card) => row(card, s.newShop, pick(card))}</AnimatedRows>}
          </div>
        )}
        {same.length > 0 && (
          <div className="ma-group">
            {head(s.duplicates, same.length, s.duplicatesText, {
              left: true,
              action: surelySame.length > 1 && <button type="button" className="btn-quiet" onClick={() => void isThere(surelySame)}>{s.allSame(surelySame.length)}</button>,
            })}
            <AnimatedRows rows={same} className="ma-pairs" hold={0.42}>
              {(card) => <ComparePair card={card} same={merged.has(card.id)} likely={likely(card)} nameOf={nameOf} actions={actions} onSame={() => void isThere([card])} onSecond={() => second(card)} />}
            </AnimatedRows>
          </div>
        )}
        {ready.length > 0 && (
          <div className="ma-group" data-fresh={todo.length ? undefined : ''}>
            {head(s.ready, ready.length, s.readyText)}
            <AnimatedRows rows={ready} className="lines">{(card) => row(card, card.how === card.last ? s.likeLast : null, pick(card))}</AnimatedRows>
          </div>
        )}
        {talkCards.length > 0 && (
          <div className="ma-group">
            {head(s.talk, talkCards.length, s.talkText)}
            <AnimatedRows rows={talkCards} className="lines">{(card) => row(card, null, pick(card, card.how ?? 'pending'))}</AnimatedRows>
          </div>
        )}
        {just.length > 0 && (
          <div className="ma-group" data-just="">
            {head(s.just, just.length, s.justText)}
            <PurchaseRows rows={just} nameOf={nameOf} actions={actions} />
          </div>
        )}
        {(cards.length > 0 || chosen.length > 0) && <SortDock count={count} after={after} nameOf={nameOf} busy={busy} onAdd={() => void add()} />}
      </>)}
    </section>
  )
}
