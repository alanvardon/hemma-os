import { useEffect, useRef } from 'react'
import { ChevronRight } from 'lucide-react'
import { Money } from '../../components/AnimatedNumber'
import Icon from '../../components/Icon'
import { useMessages } from '../../components/LanguageProvider'
import type { Slot } from '../../lib/loner'
import { boxOf, burst, fly, isCalm } from '../../lib/page-motion'
import { m } from '../Loner.messages'
import { otherOf, SLOTS } from './useWho'

// In a box of 100 × 100 that is stretched to its place: the lines come from the middle of
// each person's amount and meet in the middle of the page.
const LINE = { a: 'M20 0V46C20 80 50 64 50 100', b: 'M80 0V46C80 80 50 64 50 100' }

/** What each earned, what the one gives the other, and the one amount that both end up
 *  with, where their lines meet. All of it is also written beside it. */
export default function SplitLines({ id, a, b, transfer, each, moved = false, nameOf, small = false }: {
  /** Which month. Confirming its transfer is shown, but not going to another month. */
  id: string
  /** Null for somebody who hasn't sent in. */
  a: number | null
  b: number | null
  /** Null until both are in. */
  transfer: { amount: number; from: Slot } | null
  each: number
  /** Whether the transfer is made. */
  moved?: boolean
  nameOf: (slot: Slot) => string
  small?: boolean
}) {
  const t = useMessages(m).month
  const lines = useRef<HTMLDivElement>(null)
  const gives = transfer && transfer.amount >= 0.5 ? transfer : null
  const back = gives?.from === 'b'

  const before = useRef({ id, moved })
  useEffect(() => {
    const last = before.current
    before.current = { id, moved }
    if (last.id !== id || last.moved === moved || !moved || isCalm()) return
    const way = boxOf(lines.current?.querySelector('.lo-way'))
    if (!way) return
    const at = (right: boolean) => ({ left: right ? way.left + way.width : way.left, top: way.top, width: 0, height: way.height })
    let landed: Promise<void> = Promise.resolve()
    for (let i = 0; i < 8; i++) landed = fly(at(back), at(!back), { color: 'var(--copper)', delay: i * 70, lift: 50, ms: 850 })
    void landed.then(() => burst(boxOf(lines.current?.querySelector('.lo-meet')), 18))
  }, [id, moved, back])

  return (
    <div className={'lo-split' + (small ? ' is-small' : '')} aria-hidden="true">
      <div className="lo-earned">
        {SLOTS.map((slot) => {
          const amount = slot === 'a' ? a : b
          return amount === null
            ? <p key={slot}><strong>{nameOf(slot)}</strong><br />{t.notSubmitted}</p>
            : <p key={slot}><strong>{nameOf(slot)}</strong> {t.earned}<b><Money value={amount} /></b></p>
        })}
      </div>
      <div className="lo-lines" ref={lines}>
        <svg viewBox="0 0 100 100" preserveAspectRatio="none">
          {SLOTS.map((slot) => <path key={slot} data-slot={slot} className={(slot === 'a' ? a : b) === null ? 'is-missing' : undefined} d={LINE[slot]} />)}
        </svg>
        {SLOTS.map((slot) => <i key={slot} data-slot={slot} className={'lo-start' + ((slot === 'a' ? a : b) === null ? ' is-missing' : '')} />)}
        <i className={'lo-meet' + (transfer ? '' : ' is-missing')} />
        {gives && (
          <div className="lo-gives" data-from={gives.from}>
            <p>{t.gives(nameOf(gives.from), nameOf(otherOf(gives.from)))}</p>
            <span className={'lo-way' + (moved ? ' is-made' : '')}><i /><Icon icon={ChevronRight} size={small ? 18 : 22} /></span>
            <b><Money value={gives.amount} /></b>
          </div>
        )}
      </div>
      {transfer && each > 0 && <p className="lo-both"><b><Money value={each} /></b>{t.forBoth}</p>}
    </div>
  )
}
