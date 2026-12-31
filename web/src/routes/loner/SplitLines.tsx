import { useEffect, useRef, type ReactNode } from 'react'
import { ChevronRight, Pencil, Plus } from 'lucide-react'
import { Money } from '../../components/AnimatedNumber'
import Icon from '../../components/Icon'
import { useMessages } from '../../components/LanguageProvider'
import { PersonLabel } from '../../components/PersonBadge'
import type { Slot } from '../../lib/loner'
import { boxOf, burst, fly, isCalm } from '../../lib/page-motion'
import { m } from '../Loner.messages'
import { otherOf, SLOTS } from './useWho'

// In a box of 100 × 100 that is stretched to its place: the lines come from the middle of
// each person's card (38 % wide) and meet in the middle of the page.
const LINE = { a: 'M19 0V44C19 80 50 62 50 100', b: 'M81 0V44C81 80 50 62 50 100' }

export interface SplitPerson {
  name: string
  self: boolean
  other: boolean
  /** Null for somebody who hasn't sent in. */
  total: number | null
  /** Opens their salary, to fill it in or change it. Null for those who can't. */
  open: (() => void) | null
  /** What pressing it does, in words. */
  label: string
  /** The month waits for this one, and the user can fill it in: it calls for it. */
  asks: boolean
}

/** What each earned, what the one gives the other, and the one amount that both end up
 *  with, where their lines meet. Each person is a button to what they have sent in. */
export default function SplitLines({ id, people, transfer, each, moved = false, figure, children }: {
  /** Which month. Confirming its transfer is shown, but not going to another month. */
  id: string
  people: Record<Slot, SplitPerson>
  /** Null until both are in. */
  transfer: { amount: number; from: Slot } | null
  each: number
  /** Whether the transfer is made. */
  moved?: boolean
  /** The amount to transfer, for the top bar to follow. */
  figure?: (element: HTMLElement | null) => void
  /** Where the lines meet, until there is an amount. */
  children?: ReactNode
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
    <div className="lo-split">
      <div className="lo-people">
        {SLOTS.map((slot) => {
          const { name, self, other, total, open, label, asks } = people[slot]
          const inside = (<>
            <PersonLabel name={name} self={self} other={other} />
            {total !== null ? <b><Money value={total} /></b> : open ? <b className="lo-fill"><Icon icon={Plus} size={20} />{t.fillIn}</b> : <span className="lo-none">{t.notSubmitted}</span>}
            {total !== null && open && <Icon icon={Pencil} size={14} className="lo-pencil" />}
          </>)
          const look = 'lo-person' + (total === null ? ' is-missing' : '') + (asks ? ' is-asked' : '')
          return open
            ? <button key={slot} type="button" className={look} aria-haspopup="dialog" aria-label={label} onClick={open}>{inside}</button>
            : <div key={slot} className={look}>{inside}</div>
        })}
      </div>
      <div className="lo-lines" ref={lines} aria-hidden="true">
        <svg viewBox="0 0 100 100" preserveAspectRatio="none">
          {SLOTS.map((slot) => <path key={slot} data-slot={slot} className={people[slot].total === null ? 'is-missing' : undefined} d={LINE[slot]} />)}
        </svg>
        <i className={'lo-meet' + (transfer ? '' : ' is-missing')} />
        {gives && (
          <div className="lo-gives" data-from={gives.from}>
            <p>{t.gives(people[gives.from].name, people[otherOf(gives.from)].name)}</p>
            <span className={'lo-way' + (moved ? ' is-made' : '')}><i /><Icon icon={ChevronRight} size={22} /></span>
            <b ref={figure}><Money value={gives.amount} /></b>
          </div>
        )}
      </div>
      {transfer && each > 0 ? <p className="lo-both" aria-hidden="true"><b><Money value={each} /></b>{t.forBoth}</p> : children}
    </div>
  )
}
