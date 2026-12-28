import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { flushSync } from 'react-dom'
import { Undo2, X } from 'lucide-react'
import { AnimatePresence, motion, usePresence, useReducedMotion } from 'motion/react'
import AnimatedRows from '../../../components/AnimatedRows'
import Collapse from '../../../components/Collapse'
import DialogShell from '../../../components/DialogShell'
import DoneMark from '../../../components/DoneMark'
import Icon from '../../../components/Icon'
import { useMessages } from '../../../components/LanguageProvider'
import Segmented from '../../../components/Segmented'
import type { Person, Transfer, Treatment } from '../../../lib/manadsavslut'
import { boxOf, burst, fly, pulse } from '../../../lib/page-motion'
import { fmtMoney, M } from '../shared'
import ComparePair from './ComparePair'
import { vm } from './messages'
import PurchaseRows, { type PurchaseActions } from './PurchaseRows'
import SortCards from './SortCards'
import TreatmentPick from './TreatmentPick'
import { binOf, BINS, type Bin, type PairCard, type SortCard, type Triage } from './useTriage'

const COLOR: Record<Bin, string> = { shared: 'var(--accent)', own: 'var(--ink-soft)', later: 'var(--warn)', there: 'var(--ink-soft)' }
/** So long that the two are seen to become one before they leave. */
const HOLD = 0.42

/**
 * The purchases from the bank, one at a time or as a list, on a screen of their own.
 * What is decided leaves it, and lands in one of the four counts at the bottom. When
 * nothing is left it says so.
 */
export default function SortScreen({ triage, balance, when, talk, nameOf, actions, toasts }: {
  triage: Triage
  /** With what is decided here, of the month that is gone through. */
  balance: Transfer
  /** That month in words. */
  when: string
  talk: number
  nameOf: (p: Person) => string
  actions: PurchaseActions
  toasts: ReactNode
}) {
  return (
    <DialogShell open={triage.open} onClose={triage.close} closeOnBackdrop={false} className="ma-screen is-stage" ariaLabel={useMessages(vm).sort.screen}>
      {triage.open && <Screen triage={triage} balance={balance} when={when} talk={talk} nameOf={nameOf} actions={actions} />}
      {toasts}
    </DialogShell>
  )
}

function Screen({ triage, balance, when, talk, nameOf, actions }: { triage: Triage; balance: Transfer; when: string; talk: number; nameOf: (p: Person) => string; actions: PurchaseActions }) {
  const v = useMessages(vm)
  const s = v.sort
  const { pairs, ask, filled, left, bins, sorted, words, mode } = triage
  const page = useRef<HTMLDivElement>(null)
  const [bin, setBin] = useState<Bin | null>(null)
  /** Said to be the same as a saved one: how they look on their way out. */
  const [merged, setMerged] = useState<ReadonlySet<string>>(new Set())
  const find = (selector: string) => page.current?.querySelector(selector)

  // ── Movement ──
  const amountOf = (id: string) => boxOf(find(`li:not([inert]) [data-row="${CSS.escape(id)}"] [data-amount]`) ?? find(`[data-row="${CSS.escape(id)}"] [data-amount]`) ?? find('[data-top] [data-amount]'))
  function send(cards: readonly SortCard[], to: (card: SortCard) => Bin) {
    cards.slice(0, 12).forEach((card, i) => {
      const target = find(`[data-bin="${to(card)}"] b`)
      void fly(amountOf(card.id), boxOf(target), { text: fmtMoney(card.amount), color: COLOR[to(card)], delay: i * 70, lift: 50 }).then(() => pulse(target ?? null, 1.5))
    })
  }
  const done = left === 0
  const wasDone = useRef(done)
  useEffect(() => {
    if (!done || wasDone.current) { wasDone.current = done; return }
    wasDone.current = true
    page.current?.closest('dialog')?.scrollTo?.(0, 0)
    const wait = setTimeout(() => burst(boxOf(find('.done-mark')), 36), 620)
    return () => clearTimeout(wait)
  }, [done])

  // ── Focus: what was pressed goes away ──
  const stage = done ? 'done' : mode === 'list' ? 'list' : pairs.length ? pairs[0].id : ask.length ? 'cards' : 'filled'
  const stageWas = useRef(stage)
  useLayoutEffect(() => {
    if (stageWas.current === stage) return
    stageWas.current = stage
    // The next question is read from its beginning.
    if (mode === 'one') page.current?.closest('dialog')?.scrollTo?.({ top: 0 })
    // Not from the bar at the top: those buttons are still there.
    const at = document.activeElement
    if (at && at !== document.body && !at.closest('.ma-screen-stage') && page.current?.contains(at)) return
    page.current?.focus({ preventScroll: true })
  }, [stage, mode])
  function moveFocus(id: string) {
    const all = [...(page.current?.querySelectorAll<HTMLElement>('li:not([inert]) [data-row]') ?? [])]
    const at = all.findIndex((row) => row.dataset.row === id)
    if (at < 0 || !all[at].contains(document.activeElement)) return
    const next = all[at + 1] ?? all[at - 1]
    ;(next?.querySelector<HTMLElement>('button') ?? page.current)?.focus({ preventScroll: true })
  }

  // ── Deciding ──
  function pick(card: SortCard, how: Treatment) {
    send([card], () => binOf(how))
    moveFocus(card.id)
    setBin(null)
    void triage.pick(card, how)
  }
  function isThere(which: readonly PairCard[]) {
    send(which, () => 'there')
    if (which.length === 1) moveFocus(which[0].id)
    setBin(null)
    const ids = which.map((card) => card.id)
    // Drawn before the pair is gone: this is how it looks on its way out.
    flushSync(() => setMerged((now) => new Set([...now, ...ids])))
    void triage.isThere(which)?.then(async (saved) => {
      if (saved) await new Promise((after) => setTimeout(after, 900))
      setMerged((now) => new Set([...now].filter((id) => !ids.includes(id))))
    })
  }
  function isTwo(card: PairCard) {
    moveFocus(card.id)
    triage.isTwo(card)
  }
  function approve() {
    send(filled, (card) => binOf(card.how!))
    setBin(null)
    void triage.approve()
  }

  // ── What is changed here can't also be taken back with "Undo" ──
  const rowActions: PurchaseActions = {
    ...actions,
    onRelabel: (purchase, how, message) => { triage.settled(purchase.id); actions.onRelabel(purchase, how, message) },
    onOpen: (itemId) => {
      const one = BINS.flatMap((kind) => bins[kind]).find(({ purchase }) => purchase?.item?.id === itemId)
      if (one) triage.settled(one.id)
      actions.onOpen(itemId)
    },
  }

  const line = (card: SortCard, note: string | null) => (<>
    <span className="line-text"><b>{card.name}</b><small>{card.when} · {card.cardName}{card.amount < 0 && ' · ' + s.refund}{note && ' · ' + note}</small></span>
    <span className="ma-sort-amount" data-amount="">{fmtMoney(card.amount)}</span>
  </>)
  const choices = (card: SortCard, onPick: (how: Treatment) => void) => (
    <TreatmentPick label={words.ask(card.name, card.amount)} value={card.how} options={words.optionsFor(card.payer, card.amount)} onPick={onPick} />
  )
  const head = (title: string, n: number, text: string, toDo: boolean, action?: ReactNode) => (
    <div className="view-head"><div><h2>{title} <em key={n} className={toDo ? 'is-left' : undefined}>{n}</em></h2><p className="view-soft">{text}</p></div>{action}</div>
  )
  const pairOf = (card: PairCard) => (
    <ComparePair card={card} same={merged.has(card.id)} likely={card.likely} nameOf={nameOf} onOpen={actions.onOpen} onSame={() => isThere([card])} onSecond={() => isTwo(card)} />
  )
  const surelySame = pairs.filter((card) => card.likely === 'same')
  const allSame = surelySame.length > 1 && <button type="button" className="btn-quiet" onClick={() => isThere(surelySame)}>{s.allSame(surelySame.length)}</button>

  const filledList = filled.length > 0 && (
    <div className="ma-group" data-group="filled">
      {head(s.filled, filled.length, s.filledText, false)}
      <AnimatedRows rows={filled} className="lines">{(card) => (
        <div className="ma-sort-row" data-row={card.id} data-how={card.how ?? undefined}>{line(card, null)}{choices(card, (how) => triage.fill(card, how))}</div>
      )}</AnimatedRows>
      <div className="ma-approve"><p className="view-soft">{s.approveText}</p><button type="button" className="btn-go is-tall" onClick={approve}>{s.approve(filled.length)}</button></div>
    </div>
  )
  const list = (
    <div className="ma-screen-list">
      {pairs.length > 0 && (
        <div className="ma-group">
          {head(s.duplicates, pairs.length, s.duplicatesText, true, allSame)}
          <AnimatedRows rows={pairs} className="ma-pairs" hold={HOLD}>{pairOf}</AnimatedRows>
        </div>
      )}
      {ask.length > 0 && (
        <div className="ma-group is-todo">
          {head(s.whoPays, ask.length, s.whoPaysText, true)}
          <AnimatedRows rows={ask} className="lines">{(card) => (
            <div className="ma-sort-row" data-row={card.id}>{line(card, null)}{choices(card, (how) => pick(card, how))}</div>
          )}</AnimatedRows>
        </div>
      )}
      {filledList}
    </div>
  )
  const one = pairs.length ? (
    <div className="ma-one" data-row={pairs[0].id}>
      <h2>{s.sameQuestion}</h2><p className="view-soft">{s.sameQuestionText}</p>
      {pairOf(pairs[0])}
      {allSame}
    </div>
  ) : ask.length ? (
    <div className="ma-one">
      <h2>{s.whoPays}</h2><p className="view-soft">{ask[0].last ? s.whoPaysSecond : s.whoPaysText}</p>
      <SortCards cards={ask} labelOf={words.labelOf} ask={words.ask} onChoose={pick} />
    </div>
  ) : filledList

  const end = (<>
    <div className="ma-end">
      <DoneMark />
      <h2 className="big">{triage.elsewhere ? s.doneMonth(triage.monthText(triage.scope)) : s.nothingLeft}</h2>
      {balance.from && balance.to ? <><p className="view-soft">{s.nowOwes(nameOf(balance.from), nameOf(balance.to), when)}</p><p className="ma-end-figure">{M(balance.amount)}</p></> : <p className="view-soft">{v.why.even}.</p>}
      {talk > 0 && <p className="view-soft">{s.doneTalk(talk)}</p>}
      <div className="ma-end-go">
        {triage.elsewhere > 0 && <button type="button" className="btn-go is-tall" onClick={triage.showAll}>{s.goOn(triage.elsewhere)}</button>}
        <button type="button" className={triage.elsewhere ? 'btn-quiet' : 'btn-go is-tall'} onClick={triage.close}>{s.finish}</button>
      </div>
    </div>
    {BINS.map((kind) => bins[kind].length > 0 && (
      <div className="ma-group" key={kind}>
        {head(s.bins[kind], bins[kind].length, s.binText[kind], false)}
        <SortedRows kind={kind} triage={triage} nameOf={nameOf} actions={rowActions} />
      </div>
    ))}
  </>)

  return (
    <div className="ma-screen-page" ref={page} tabIndex={-1} data-mode={mode}>
      <div className="ma-screen-bar">
        <button type="button" className="icon-button" aria-label={done ? s.finish : s.leave} onClick={triage.close}><Icon icon={X} /></button>
        <span className="ma-progress" aria-hidden="true"><i style={{ transform: `scaleX(${left + sorted ? sorted / (left + sorted) : 1})` }} /></span>
        <p role="status">{s.left(left)}</p>
        <button type="button" className="btn-quiet" disabled={!triage.canUndo || triage.undoing} aria-busy={triage.undoing} onClick={() => { setBin(null); void triage.back() }}><Icon icon={Undo2} size={17} />{v.menu.undo}</button>
      </div>
      {!done && <div className="ma-screen-mode"><Segmented small value={mode} ariaLabel={s.modeAria} options={[{ v: 'one', label: s.cards }, { v: 'list', label: s.list }]} onChange={triage.changeMode} /></div>}

      <div className="ma-screen-stage">
        <AnimatePresence mode="wait" initial={false}>
          <Stage key={stage} hold={stage === pairs[0]?.id}>{done ? end : mode === 'list' ? list : one}</Stage>
        </AnimatePresence>
      </div>

      {!done && (
        <div className="ma-tray" role="group" aria-label={s.tray}>
          <Collapse open={!!bin && bins[bin].length > 0}><div className="ma-tray-list">{bin && <SortedRows kind={bin} triage={triage} nameOf={nameOf} actions={rowActions} />}</div></Collapse>
          <div className="ma-bins">
            {BINS.map((kind) => (
              <button key={kind} type="button" className="ma-bin" data-bin={kind} disabled={!bins[kind].length} aria-expanded={bin === kind && bins[kind].length > 0} onClick={() => setBin(bin === kind ? null : kind)}>
                <b>{bins[kind].length}</b><span>{s.bins[kind]}</span>
              </button>
            ))}
          </div>
        </div>
      )}
    </div>
  )
}

/** One question after the other: the answered one leaves before the next comes. */
function Stage({ hold, children }: { hold: boolean; children: ReactNode }) {
  const reduce = useReducedMotion()
  const [present] = usePresence(false)
  return (
    <motion.div className="ma-stage" inert={!present}
      initial={reduce ? false : { opacity: 0, y: 26 }}
      animate={{ opacity: 1, y: 0, transitionEnd: { transform: 'none' } }}
      exit={{ opacity: 0, transition: reduce ? { duration: 0 } : { duration: 0.16, delay: hold ? HOLD : 0 } }}
      transition={reduce ? { duration: 0 } : { duration: 0.36, ease: [0.22, 1, 0.36, 1] }}>
      {children}
    </motion.div>
  )
}

/** What went to one of the counts. The label is pressed to change it. */
function SortedRows({ kind, triage, nameOf, actions }: { kind: Bin; triage: Triage; nameOf: (p: Person) => string; actions: PurchaseActions }) {
  const s = useMessages(vm).sort
  const rows = triage.bins[kind]
  if (kind !== 'there') return <PurchaseRows rows={rows.flatMap(({ purchase }) => (purchase ? [purchase] : []))} nameOf={nameOf} actions={actions} />
  return (
    <AnimatedRows rows={rows} className="lines">{({ id, card }) => (
      <div className="ma-sort-row" data-row={id}>
        <span className="line-text"><b>{card.name}</b><small>{card.when} · {card.cardName}</small></span>
        <span className="ma-sort-amount">{fmtMoney(card.amount)}</span>
        <button type="button" className="btn-quiet" aria-label={s.askAgainFor(card.name)} onClick={() => void triage.reopen(card)}>{s.askAgain}</button>
      </div>
    )}</AnimatedRows>
  )
}
