import { useEffect, useRef } from 'react'
import { ArrowRight } from 'lucide-react'
import { Money } from '../../components/AnimatedNumber'
import Icon from '../../components/Icon'
import { useMessages } from '../../components/LanguageProvider'
import { boxOf, burst, fly, isCalm, pulse } from '../../lib/page-motion'
import type { Slot } from '../../lib/loner'
import { salaryColumns } from '../../lib/salary-year'
import { m } from '../Loner.messages'
import { SLOTS } from './useWho'
import { kr } from './shared'

/** What each ends up with, as two columns that are as high: what the one gives tops up the
 *  other's. The amount is written below them, once both are in. Until then a column is what was sent in. Everything in it is also written beside it. */
export default function Columns({ id, a, b, transfer, each, moved = false, nameOf, small = false }: {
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
  const chart = useRef<HTMLDivElement>(null)
  const { piece, ...heights } = salaryColumns(a ?? 0, b ?? 0, transfer ?? { amount: 0, from: 'a' })
  const from = piece?.from ?? 'a'
  const to = from === 'a' ? 'b' : 'a'

  const before = useRef({ id, moved })
  useEffect(() => {
    const last = before.current
    before.current = { id, moved }
    if (last.id !== id || last.moved === moved || !moved || isCalm()) return
    const columnOf = (slot: Slot) => chart.current?.querySelector(`[data-slot="${slot}"]`) ?? null
    const start = boxOf(columnOf(from)), end = boxOf(chart.current?.querySelector('.lo-piece'))
    if (!start || !end) return
    let last_: Promise<void> = Promise.resolve()
    for (let i = 0; i < 8; i++) {
      last_ = fly(
        { left: start.left + start.width * (0.15 + 0.1 * i), top: start.top, width: 0, height: 0 },
        { left: end.left + end.width * (0.2 + 0.085 * i), top: end.top, width: 0, height: 0 },
        { color: 'var(--copper)', delay: i * 70, lift: 70, ms: 850 })
    }
    void last_.then(() => { pulse(columnOf(to), 1.03); burst(end, 18) })
  }, [id, moved, from, to])

  return (
    <div className={'lo-columns' + (small ? ' is-small' : '')}>
      <div className="lo-chart" ref={chart}>
        {SLOTS.map((slot) => {
          const missing = (slot === 'a' ? a : b) === null
          return <i key={slot} data-slot={slot} className={'lo-column' + (missing ? ' is-missing' : '') + (piece && slot === to ? ' is-under' : '')} style={{ height: `${missing ? 64 : heights[slot] * 100}%` }} />
        })}
        {piece && (<>
          <i className="lo-piece" data-at={to} style={{ bottom: `${piece.bottom * 100}%`, height: `${piece.height * 100}%` }} />
          <span className="lo-line" style={{ bottom: `${heights.each * 100}%` }}>
            {!moved && <span className="lo-drift" data-from={from}><i /><i /><i /></span>}
            <span className="lo-each">{t.each(kr(each))}</span>
          </span>
          <span className="lo-gives" aria-hidden="true">
            <span className="lo-arrow" data-from={from}><Icon icon={ArrowRight} size={small ? 20 : 28} /></span>
            <b><Money value={transfer!.amount} /></b>
          </span>
        </>)}
      </div>
      <div className="lo-names" aria-hidden="true">
        {SLOTS.map((slot) => <p key={slot}>{transfer && each > 0 ? <><span>{t.gets(nameOf(slot))}</span><b><Money value={each} /></b></> : <span>{nameOf(slot)}</span>}</p>)}
      </div>
    </div>
  )
}
