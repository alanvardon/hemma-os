import { useEffect, useLayoutEffect, useRef, type CSSProperties, type PointerEvent } from 'react'
import { useMessages } from '../../../components/LanguageProvider'
import type { Person, Treatment } from '../../../lib/manadsavslut'
import { isModalOpen } from '../../../lib/modal-open'
import { riseCard, throwCard } from '../../../lib/page-motion'
import { fmtMoney } from '../shared'
import { vm } from './messages'
import type { SortCard } from './useTriage'

/** How far a card is dragged before letting go counts. */
const FAR_ENOUGH = 90
const WAYS = { split: [1.15, 0, 14], exclude: [-1.15, 0, -14], full: [0, -1.3, 0], pending: [0, 1.1, 0] } as const
const ARROWS = { split: '→', exclude: '←', full: '↑', pending: '↓' } as const
const KEYS: Record<string, Treatment> = { ArrowRight: 'split', ArrowLeft: 'exclude', ArrowUp: 'full', ArrowDown: 'pending' }

/** The purchases as a pile of cards: swiped, pressed or sorted with the arrow keys. What
 *  was chosen last time in the same shop is the big button; nothing is chosen for you. */
export default function SortCards({ cards, labelOf, ask, onChoose }: {
  cards: readonly SortCard[]
  labelOf: (how: Treatment, payer: Person, amount: number) => string
  ask: (name: string, amount: number) => string
  onChoose: (card: SortCard, how: Treatment) => void
}) {
  const t = useMessages(vm).sort
  const group = useRef<HTMLDivElement>(null)
  const pile = useRef<HTMLDivElement>(null)
  const drag = useRef<{ id: number; from: number; at: number } | null>(null)
  const top = cards[0]
  const topCard = () => pile.current?.querySelector<HTMLElement>('[data-top]') ?? null

  function choose(how: Treatment) {
    const card = topCard()
    if (!top || !card) return
    const ghost = card.cloneNode(true) as HTMLElement
    const [x, y, turn] = WAYS[how]
    ghost.removeAttribute('data-top')
    ghost.classList.add('is-ghost')
    ghost.setAttribute('aria-hidden', 'true')
    pile.current!.append(ghost)
    throwCard(ghost, card.style.transform, [x * card.offsetWidth, y * card.offsetHeight, turn])
    letGo(card)
    onChoose(top, how)
  }
  function letGo(card: HTMLElement) {
    drag.current = null
    card.style.transition = card.style.transform = ''
    card.style.setProperty('--yes', '0')
    card.style.setProperty('--no', '0')
  }

  // The next card rises to the top.
  const last = useRef(top?.id)
  useLayoutEffect(() => {
    if (last.current !== top?.id) riseCard(topCard())
    last.current = top?.id
  }, [top?.id])

  const latest = useRef(choose)
  useEffect(() => { latest.current = choose })
  useEffect(() => {
    // Up and down scroll the page, unless the focus is here.
    const onKey = (event: KeyboardEvent) => {
      const how = KEYS[event.key], at = event.target as Element
      const around = at === document.body || at === group.current?.closest('.ma-queue')
      const here = !!group.current?.contains(at) || (around && !event.key.endsWith('Up') && !event.key.endsWith('Down'))
      if (!how || !here || event.defaultPrevented || event.ctrlKey || event.metaKey || event.altKey || event.shiftKey || isModalOpen()) return
      event.preventDefault()
      latest.current(how)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])

  function onDown(event: PointerEvent<HTMLElement>) {
    if (!event.isPrimary || event.button !== 0) return
    event.currentTarget.setPointerCapture?.(event.pointerId)
    event.currentTarget.style.transition = 'none'
    drag.current = { id: event.pointerId, from: event.clientX, at: 0 }
  }
  function onMove(event: PointerEvent<HTMLElement>) {
    if (drag.current?.id !== event.pointerId) return
    const at = drag.current.at = event.clientX - drag.current.from
    event.currentTarget.style.transform = `translateX(${at}px) rotate(${at / 18}deg)`
    event.currentTarget.style.setProperty('--yes', String(Math.min(1, Math.max(0, at / 110))))
    event.currentTarget.style.setProperty('--no', String(Math.min(1, Math.max(0, -at / 110))))
  }
  function onUp(event: PointerEvent<HTMLElement>, cancelled = false) {
    const current = drag.current
    if (current?.id !== event.pointerId) return
    if (!cancelled && Math.abs(current.at) > FAR_ENOUGH) choose(current.at > 0 ? 'split' : 'exclude')
    else letGo(event.currentTarget)
  }

  if (!top) return null
  return (
    <div className="ma-cards" ref={group}>
      <div className="ma-pile" ref={pile}>
        {cards.slice(0, 3).map((card, i) => (
          <article key={card.id} className="ma-card" data-top={i === 0 ? '' : undefined} style={{ '--depth': i, zIndex: 3 - i } as CSSProperties} inert={i > 0}
            {...(i === 0 && { onPointerDown: onDown, onPointerMove: onMove, onPointerUp: (e: PointerEvent<HTMLElement>) => onUp(e), onPointerCancel: (e: PointerEvent<HTMLElement>) => onUp(e, true) })}>
            <small>{[card.when, card.cardName, card.amount < 0 && t.refund].filter(Boolean).join(' · ')}</small>
            <b>{card.name}</b>
            <span className="ma-card-amount" data-amount="">{fmtMoney(card.amount)}</span>
            <i className="is-yes" aria-hidden="true">{t.split}</i><i className="is-no" aria-hidden="true">{t.own}</i>
          </article>
        ))}
      </div>
      <div className="ma-card-buttons" role="group" aria-label={ask(top.name, top.amount)}>
        {(['split', 'exclude', 'full', 'pending'] as const).map((how) => (
          <button key={how} type="button" data-how={how} className={how === (top.last ?? 'split') ? 'btn-go' : 'btn-quiet'} onClick={() => choose(how)}>
            <span>{how === 'split' ? t.splitLong : labelOf(how, top.payer, top.amount)}{how === top.last && <small>{t.lastTime}</small>}</span><kbd aria-hidden="true">{ARROWS[how]}</kbd>
          </button>
        ))}
      </div>
    </div>
  )
}
