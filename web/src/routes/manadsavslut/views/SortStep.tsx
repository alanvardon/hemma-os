import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { flushSync } from 'react-dom'
import { GalleryVerticalEnd, List, Undo2 } from 'lucide-react'
import { AnimatePresence, motion, usePresence, useReducedMotion } from 'motion/react'
import AnimatedRows from '../../../components/AnimatedRows'
import Collapse from '../../../components/Collapse'
import Icon from '../../../components/Icon'
import { useMessages } from '../../../components/LanguageProvider'
import type { Person, Treatment } from '../../../lib/manadsavslut'
import { boxOf, fly, pulse } from '../../../lib/page-motion'
import { fmtMoney } from '../shared'
import type { BankFeed } from '../useBankFeed'
import ComparePair from './ComparePair'
import { vm } from './messages'
import SortCards from './SortCards'
import TreatmentPick from './TreatmentPick'
import { isPair, type PairCard, type SortCard, type Triage } from './useTriage'

/** So long that the two are seen to become one before they leave. */
const HOLD = 0.42

/** The purchases from the bank, one at a time or as a list. What is decided leaves, and
 *  what the other one owes of it goes to the sum. */
export default function SortStep({ triage, feed, undo, nameOf, onOpen }: {
  triage: Triage
  feed: BankFeed
  undo: { canUndo: boolean; undo: () => Promise<void> }
  nameOf: (p: Person) => string
  onOpen: (itemId: string) => void
}) {
  const v = useMessages(vm)
  const s = v.sort
  const { queue, known, left, done, words, mode } = triage
  const box = useRef<HTMLDivElement>(null)
  /** Said to be the same as a saved one: how they look on their way out. */
  const [merged, setMerged] = useState<ReadonlySet<string>>(new Set())
  /** The one in the list whose choices are shown: the first that has any, until another is pressed. '' is none. */
  const [opened, setOpened] = useState<string | null>(null)
  const find = (selector: string) => box.current?.querySelector(selector)

  // New ones come out of the bank.
  const { arrived } = feed
  const greeted = useRef(arrived)
  useEffect(() => {
    if (!arrived || greeted.current === arrived) return
    greeted.current = arrived
    const from = boxOf(document.querySelector('.ma-bank-check svg')), to = boxOf(find('.ma-left'))
    arrived.ids.slice(0, 7).forEach((_, i) => void fly(from, to, { color: 'var(--accent-light)', delay: i * 80, lift: 50 }))
  }, [arrived])

  // ── Movement ──
  function send(cards: readonly SortCard[], to: (card: SortCard) => Treatment) {
    cards.filter((card) => to(card) === 'split' || to(card) === 'full').slice(0, 12).forEach((card, i) => {
      const from = find(`li:not([inert]) [data-row="${CSS.escape(card.id)}"] [data-amount]`) ?? find('[data-top] [data-amount]')
      const sum = document.querySelector('.balance-amount')
      const part = to(card) === 'split' ? card.amount / 2 : card.amount
      void fly(boxOf(from), boxOf(sum), { text: fmtMoney(part), color: `var(--side-${card.payer})`, delay: i * 70, lift: 50 }).then(() => pulse(sum, 1.06))
    })
  }

  // ── Focus: what was pressed goes away ──
  const first = queue[0]
  const stage = mode === 'list' ? 'list' : isPair(first) ? first.id : 'cards'
  const stageWas = useRef(stage)
  useLayoutEffect(() => {
    if (stageWas.current === stage) return
    stageWas.current = stage
    // Not from the row at the top: those buttons are still there.
    if (!document.activeElement?.closest('.ma-queue-bar')) box.current?.focus({ preventScroll: true })
    // The next question is read from its beginning.
    const above = (box.current?.getBoundingClientRect().top ?? 0) - 80
    if (above < 0) window.scrollTo?.({ top: window.scrollY + above })
  }, [stage])
  function moveFocus(id: string) {
    const all = [...(box.current?.querySelectorAll<HTMLElement>('li:not([inert]) [data-row]') ?? [])]
    const at = all.findIndex((row) => row.dataset.row === id)
    if (at < 0 || !all[at].contains(document.activeElement)) return
    const next = all[at + 1] ?? all[at - 1]
    ;(next?.querySelector<HTMLElement>('button') ?? box.current)?.focus({ preventScroll: true })
  }

  // ── Deciding ──
  function pick(card: SortCard, how: Treatment) {
    send([card], () => how)
    moveFocus(card.id)
    // The next one opens, so that every purchase is one press.
    const at = queue.indexOf(card)
    setOpened((queue.slice(at + 1).find((one) => !isPair(one)) ?? queue.find((one) => one !== card && !isPair(one)))?.id ?? null)
    void triage.pick(card, how)
  }
  function pickKnown() {
    send(known, (card) => card.last!)
    // The button goes with them.
    box.current?.focus({ preventScroll: true })
    void triage.pickKnown()
  }
  function isThere(which: readonly PairCard[]) {
    if (which.length === 1) moveFocus(which[0].id)
    else box.current?.focus({ preventScroll: true })
    const ids = which.map((card) => card.id)
    // Drawn before the pair is gone: this is how it looks on its way out.
    flushSync(() => setMerged((now) => new Set([...now, ...ids])))
    void triage.isThere(which)?.then(async (saved) => {
      if (saved) await new Promise((after) => setTimeout(after, 900))
      setMerged((now) => new Set([...now].filter((id) => !ids.includes(id))))
    })
  }

  const pairs = queue.filter(isPair)
  const surelySame = pairs.filter((card) => card.likely === 'same')
  const allSame = surelySame.length > 1 && <button type="button" className="btn-quiet" onClick={() => isThere(surelySame)}>{s.allSame(surelySame.length)}</button>
  const allKnown = known.length > 1 && <button type="button" className="btn-quiet" onClick={pickKnown}>{s.allKnown(known.length)}</button>
  const pairOf = (card: PairCard) => (
    <ComparePair card={card} same={merged.has(card.id)} likely={card.likely} nameOf={nameOf} onOpen={onOpen} onSame={() => isThere([card])}
      onSecond={() => { moveFocus(card.id); triage.isTwo(card) }} />
  )
  const openId = opened !== null && (opened === '' || queue.some((card) => card.id === opened)) ? opened : queue.find((card) => !isPair(card))?.id
  const list = (
    <div className="ma-queue-list">
      {(allKnown || allSame) && <div className="ma-queue-all">{allKnown}{allSame}</div>}
      <AnimatedRows rows={queue} className="ma-rows" hold={pairs.length ? HOLD : undefined}>{(card) => (isPair(card) ? pairOf(card) : (
        <div className="ma-row" data-row={card.id} data-last={card.last ?? undefined}>
          <button type="button" className="ma-row-line" aria-expanded={openId === card.id} onClick={() => setOpened(openId === card.id ? '' : card.id)}>
            <span className="line-text">
              <b>{card.name}</b>
              <small>{[card.when, card.cardName, card.amount < 0 && s.refund, card.last && s.lastWas(words.labelOf(card.last, card.payer, card.amount))].filter(Boolean).join(' · ')}</small>
            </span>
            <span className="ma-row-amount" data-amount="">{fmtMoney(card.amount)}</span>
          </button>
          <Collapse open={openId === card.id} animateFirst={false} className="ma-row-fold">
            <TreatmentPick label={words.ask(card.name, card.amount)} value={null} last={card.last} main={card.last ?? 'split'} options={words.choicesFor(card.payer, card.amount)} onPick={(how) => pick(card, how)} />
          </Collapse>
        </div>
      ))}</AnimatedRows>
    </div>
  )
  const other = mode === 'list' ? s.cards : s.list
  // The pile ends where one comes that has another question.
  const until = queue.findIndex(isPair)
  const one = isPair(first) ? (
    <div className="ma-one" data-row={first.id}>
      <h3>{s.sameQuestion}</h3>
      {pairOf(first)}
      {allSame}
    </div>
  ) : (
    <div className="ma-one">
      <SortCards cards={until < 0 ? queue : queue.slice(0, until)} labelOf={words.labelOf} ask={words.ask} onChoose={pick} />
      {first.last && allKnown}
    </div>
  )

  return (
    <div className="ma-queue" ref={box} tabIndex={-1} role="group" aria-label={s.screen}>
      <div className="ma-queue-bar">
        <span className="ma-progress" aria-hidden="true"><i style={{ transform: `scaleX(${done / (left + done)})` }} /></span>
        <p role="status" className="ma-left">{s.left(left)}</p>
        <button type="button" className="icon-button" disabled={!undo.canUndo} aria-label={v.menu.undo} title={v.menu.undo} onClick={() => void undo.undo()}><Icon icon={Undo2} size={19} /></button>
        <button type="button" className="icon-button" aria-label={other} title={other} onClick={() => triage.changeMode(mode === 'list' ? 'one' : 'list')}><Icon icon={mode === 'list' ? GalleryVerticalEnd : List} size={19} /></button>
      </div>
      <AnimatePresence mode="wait" initial={false}>
        <Stage key={stage} hold={stage === first.id}>{mode === 'list' ? list : one}</Stage>
      </AnimatePresence>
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
