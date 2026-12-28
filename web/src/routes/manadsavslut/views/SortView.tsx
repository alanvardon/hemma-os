import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { Lightbulb } from 'lucide-react'
import AnimatedRows from '../../../components/AnimatedRows'
import Icon from '../../../components/Icon'
import { useLang, useMessages } from '../../../components/LanguageProvider'
import Segmented from '../../../components/Segmented'
import { stockholmTodayISO } from '../../../lib/date'
import { defaultTriageMonth, monthKey, monthLabel, otherPerson, triageMonthKeys, type Item, type Person, type Treatment } from '../../../lib/manadsavslut'
import { m, NO_DESCRIPTION } from '../messages'
import { boxOf, burst, fly, pulse } from '../../../lib/page-motion'
import { fmtMoney } from '../shared'
import type { BankFeed } from '../useBankFeed'
import type { MonthEnd } from '../useMonthEnd'
import type { NewRow, Sorting } from '../useSorting'
import { MiniBalance } from './Balance'
import { DoneMark } from '../../../components/Explain'
import { m as explainM } from '../../../components/Explain.messages'
import { vm } from './messages'
import SortCards from './SortCards'

/** One purchase to decide about: new from the bank (`row`), or saved as "ask later" (`item`). */
export interface SortCard {
  id: string
  row?: NewRow
  item?: Item
  talk: boolean
  name: string
  when: string
  cardName: string
  payer: Person
  amount: number
  suggested: NewRow['suggested']
  last: string | null
  fullLabel: string
}

export default function SortView({ monthEnd, feed, sorting, bank, importSection, explain, nameOf, onGuide, onSettle }: {
  monthEnd: MonthEnd
  feed: BankFeed
  sorting: Sorting
  /** The bank's box, or what replaces it. */
  bank: ReactNode
  importSection: ReactNode
  explain: boolean
  nameOf: (p: Person) => string
  onGuide: () => void
  onSettle: () => void
}) {
  const t = useMessages(m)
  const v = useMessages(vm)
  const x = useMessages(explainM)
  const s = v.sort
  const { lang } = useLang()
  const [mode, setMode] = useState<'list' | 'cards'>('list')
  const [monthChoice, setMonthChoice] = useState<string | null>(null)
  const page = useRef<HTMLElement>(null)
  const { fresh, duplicates, itemsNow } = sorting

  const dayOf = (date: string) => (date ? new Date(date + 'T12:00:00').toLocaleDateString(lang === 'en' ? 'en-GB' : 'sv-SE', { day: 'numeric', month: 'short' }).replace('.', '') : t.noDate)
  const fullLabel = (payer: Person, amount: number) => (amount < 0 ? s.fullRefund : s.full)(nameOf(otherPerson(payer)))
  const labelOf = (how: Treatment, card: Pick<SortCard, 'payer' | 'amount'>) =>
    ({ split: s.split, full: fullLabel(card.payer, card.amount), exclude: s.own, pending: s.later })[how]
  const cardOf = (row: NewRow): SortCard => {
    const base = { payer: row.frontedBy, amount: row.charge }
    return {
      ...base, id: row.id, row, talk: false, name: row.description.trim() || t.noDescription, when: dayOf(row.date_purchased), cardName: s.card(nameOf(row.frontedBy)),
      suggested: row.suggested, last: row.suggested && s.last(labelOf(row.suggested, base)), fullLabel: fullLabel(row.frontedBy, row.charge),
    }
  }
  const talkCard = (item: Item): SortCard => ({
    id: item.id, item, talk: true, name: item.description === NO_DESCRIPTION ? t.noDescription : item.description, when: dayOf(item.date_purchased), cardName: s.card(nameOf(item.fronted_by)),
    payer: item.fronted_by, amount: item.enter_amount, suggested: null, last: null, fullLabel: fullLabel(item.fronted_by, item.enter_amount),
  })

  // ── Which months ──
  const rows = useMemo(() => [...fresh, ...duplicates], [fresh, duplicates])
  const months = useMemo(() => triageMonthKeys(rows.map((row) => row.date_purchased)), [rows])
  const month = months.length < 2 ? 'all' : monthChoice !== null && (monthChoice === 'all' || months.includes(monthChoice))
    ? monthChoice : defaultTriageMonth(months, stockholmTodayISO())
  const shown = (row: NewRow) => month === 'all' || monthKey(row.date_purchased) === month
  const hidden = rows.filter((row) => !shown(row)).length

  // Newest first, as in the bank.
  const newest = (x: NewRow, y: NewRow) => y.date_purchased.localeCompare(x.date_purchased)
  const freshCards = fresh.filter(shown).sort(newest).map(cardOf)
  const sameCards = duplicates.filter(shown).sort(newest).map(cardOf)
  const talkCards = itemsNow.filter((item) => !item.paid && item.pending && !item.id.startsWith('underway-')).map(talkCard)
  const suggested = freshCards.filter((card) => card.suggested)
  const nothing = !rows.length && !talkCards.length && !sorting.saving
  const done = nothing && feed.known && !!monthEnd.read

  // ── Movement ──
  const side = (payer: Person) => page.current?.querySelector(`.ma-mini [data-side="${payer}"] .ma-bar-track`)
  function flight(card: SortCard, how: Treatment, delay = 0) {
    if (how !== 'split' && how !== 'full') return
    const from = page.current?.querySelector(`[data-row="${CSS.escape(card.id)}"] [data-amount]`) ?? page.current?.querySelector('[data-top] [data-amount]')
    void fly(boxOf(from), boxOf(side(card.payer)), { text: fmtMoney(how === 'split' ? card.amount / 2 : card.amount), color: `var(--side-${card.payer})`, delay })
      .then(() => pulse(page.current?.querySelector('.ma-mini') ?? null))
  }
  // New ones come out of the bank.
  const arrived = feed.arrived
  const greeted = useRef(arrived)
  useEffect(() => {
    if (!arrived || greeted.current === arrived) return
    greeted.current = arrived
    const from = boxOf(page.current?.querySelector('[data-bank] .view-round')), to = boxOf(page.current?.querySelector('[data-fresh] h2'))
    arrived.ids.slice(0, 7).forEach((_, i) => void fly(from, to, { color: 'var(--accent-light)', delay: i * 80, lift: 50 }))
  }, [arrived])
  const hadSome = useRef(false)
  useEffect(() => {
    if (done && hadSome.current) setTimeout(() => burst(boxOf(page.current?.querySelector('.done-mark')), 34), 620)
    hadSome.current = !nothing
  }, [done, nothing])

  // ── Choices ──
  /** The row under the finger goes away: the focus moves on to the next. */
  function moveFocus(id: string) {
    const all = [...(page.current?.querySelectorAll<HTMLElement>('[data-row]') ?? [])]
    const at = all.findIndex((row) => row.dataset.row === id)
    if (at < 0 || !all[at].contains(document.activeElement)) return
    const next = all[at + 1] ?? all[at - 1]
    ;(next?.querySelector<HTMLElement>('button') ?? page.current)?.focus({ preventScroll: true })
  }
  function choose(card: SortCard, how: Treatment) {
    if (card.item && how === 'pending') { monthEnd.showToast(s.alreadyTalk); return }
    flight(card, how)
    moveFocus(card.id)
    const message = s.sortedOne(card.name, labelOf(how, card))
    if (card.row) void sorting.sort([{ row: card.row, how }], message)
    else if (card.item && how === 'exclude') void monthEnd.removeItem(card.item, message)
    else if (card.item) void monthEnd.decide(card.item, how as 'split' | 'full', message)
  }
  function takeSuggestions() {
    suggested.slice(0, 8).forEach((card, i) => flight(card, card.suggested!, i * 70))
    void sorting.sort(suggested.map((card) => ({ row: card.row!, how: card.suggested! })), s.sortedMany(suggested.length))
    page.current?.focus({ preventScroll: true })
  }

  const row = (card: SortCard, buttons: ReactNode) => (
    <div className="ma-sort-row" data-row={card.id}>
      <div className="ma-sort-head">
        <span className="line-text"><b>{card.name}</b><small>{card.when} · {card.cardName}{card.amount < 0 && ' · ' + s.refund}{card.last && ' · ' + card.last}</small></span>
        <span className="ma-sort-amount" data-amount="">{fmtMoney(card.amount)}</span>
      </div>
      {buttons}
    </div>
  )
  const choices = (card: SortCard) => (
    <div className="ma-choices" role="group" aria-label={(card.amount < 0 ? s.whoRefund : s.who)(card.name)}>
      {(['split', 'full', 'exclude', ...(card.talk ? [] : ['pending'])] as Treatment[]).map((how) => (
        <button key={how} type="button" className={'ma-choice' + (card.suggested === how ? ' is-last' : '')} data-how={how} onClick={() => choose(card, how)}>{labelOf(how, card)}</button>
      ))}
    </div>
  )
  const monthText = (key: string) => { const text = monthLabel(key, lang); return text.charAt(0).toUpperCase() + text.slice(1) }

  return (
    <section className={`ma-sorting is-${mode}`} ref={page} tabIndex={-1} aria-label={v.tabs.sort}>
      {explain && <div className="view-lead"><p>{v.lead.sort} <button type="button" className="link-btn" aria-haspopup="dialog" onClick={onGuide}>{x.more}</button></p></div>}
      {importSection ?? (<>
        {bank}
        <div className={'ma-sort is-' + mode}>
          <aside className="ma-sort-side"><MiniBalance items={itemsNow} nameOf={nameOf} /></aside>
          <div className="ma-sort-list">
            {!nothing && (
              <div className="ma-sort-tools">
                <Segmented value={mode} onChange={setMode} ariaLabel={s.how} options={[{ v: 'list', label: s.list }, { v: 'cards', label: s.cards }]} />
                {months.length > 1 && (
                  <label className="ma-month"><span className="visually-hidden">{s.month}</span>
                    <select className="select" value={month} onChange={(e) => setMonthChoice(e.target.value)}>
                      <option value="all">{s.all}</option>
                      {months.map((key) => <option key={key} value={key}>{s.monthOption(monthText(key), rows.filter((r) => monthKey(r.date_purchased) === key).length)}</option>)}
                    </select>
                  </label>
                )}
              </div>
            )}
            {hidden > 0 && <p className="view-note ma-hidden">{s.hidden(hidden)} <button type="button" className="link-btn" onClick={() => setMonthChoice('all')}>{s.showHidden}</button></p>}

            {mode === 'cards' ? <SortCards cards={[...freshCards, ...talkCards]} onChoose={choose} /> : (<>
              {freshCards.length > 0 && (
                <div className="ma-group" data-fresh="">
                  <div className="view-head">
                    <div><h2>{s.fresh} <em>{freshCards.length}</em></h2><p className="view-soft">{s.freshText}</p></div>
                    {suggested.length > 0 && <button type="button" className="btn-quiet ma-suggest" onClick={takeSuggestions}><Icon icon={Lightbulb} size={18} />{s.suggestions(suggested.length)}</button>}
                  </div>
                  <AnimatedRows rows={freshCards} className="lines">{(card) => row(card, choices(card))}</AnimatedRows>
                </div>
              )}
              {talkCards.length > 0 && (
                <div className="ma-group">
                  <div className="view-head"><div><h2>{s.talk} <em>{talkCards.length}</em></h2><p className="view-soft">{s.talkText}</p></div></div>
                  <AnimatedRows rows={talkCards} className="lines">{(card) => row(card, choices(card))}</AnimatedRows>
                </div>
              )}
            </>)}
            {sameCards.length > 0 && (
              <div className="ma-group">
                <div className="view-head"><div><h2>{s.duplicates} <em>{sameCards.length}</em></h2><p className="view-soft">{s.duplicatesText}</p></div></div>
                <AnimatedRows rows={sameCards} className="lines">
                  {(card) => row(card, (
                    <div className="ma-choices" role="group" aria-label={card.name}>
                      <button type="button" className="ma-choice" data-how="exclude" onClick={() => choose(card, 'exclude')}>{s.leaveOut}</button>
                      <button type="button" className="ma-choice" onClick={() => { moveFocus(card.id); sorting.isNew(card.id) }}>{s.isNew}</button>
                    </div>
                  ))}
                </AnimatedRows>
              </div>
            )}
            {done && (
              <div className="ma-even">
                <DoneMark />
                <div>
                  <h2 className="big">{s.done}</h2>
                  <p className="view-soft">{s.doneText}</p>
                  <button type="button" className="btn-go" onClick={onSettle}>{s.goSettle}</button>
                </div>
              </div>
            )}
          </div>
        </div>
      </>)}
    </section>
  )
}
