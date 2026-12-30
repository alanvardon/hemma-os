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

/** What each earned as a column, and what the one gives the other as a piece on top.
 *  It moves over when the transfer is made. What they earned is written above the columns,
 *  and what they end up with below them. Everything in it is also written beside it. */
export default function Columns({ id, a, b, transfer, each, moved = false, nameOf, small = false }: {
  /** Which month. The piece moves over in it, but not from one month to another. */
  id: string
  /** Null for somebody who hasn't sent in. */
  a: number | null
  b: number | null
  /** Null until both are in. */
  transfer: { amount: number; from: Slot } | null
  each: number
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
    if (last.id !== id || last.moved === moved || isCalm()) return
    const one = chart.current?.querySelector('.lo-piece')
    one?.animate?.([{ translate: '0 0' }, { translate: '0 -54px', offset: 0.45 }, { translate: '0 0' }], { duration: 1000, easing: 'ease-in-out' })
    const start = boxOf(one), column = chart.current?.querySelector(`[data-slot="${to}"]`), end = boxOf(column)
    if (!moved || !start || !end) return
    let last_: Promise<void> = Promise.resolve()
    for (let i = 0; i < 8; i++) {
      last_ = fly(
        { left: start.left + start.width * (0.15 + 0.1 * i), top: start.top, width: 0, height: start.height },
        { left: end.left + end.width * (0.2 + 0.085 * i), top: end.top, width: 0, height: 0 },
        { color: 'var(--copper)', delay: i * 70, lift: 70, ms: 850 })
    }
    void last_.then(() => { pulse(column ?? null, 1.03); burst(boxOf(column), 18) })
  }, [id, moved, to])

  const at = piece && (moved ? piece.after : piece.before)
  const under = piece && (moved ? to : from)
  return (
    <div className={'lo-columns' + (small ? ' is-small' : '')}>
      <div className="lo-earned" aria-hidden="true">
        {SLOTS.map((slot) => {
          const amount = slot === 'a' ? a : b
          return <p key={slot}><span>{t.earned}</span><b>{amount === null ? '–' : <Money value={amount} />}</b></p>
        })}
      </div>
      <div className="lo-chart" ref={chart}>
        {SLOTS.map((slot) => {
          const missing = (slot === 'a' ? a : b) === null
          return <i key={slot} data-slot={slot} className={'lo-column' + (missing ? ' is-missing' : '') + (slot === under ? ' is-under' : '')} style={{ height: `${missing ? 64 : heights[slot] * 100}%` }} />
        })}
        {piece && at && (<>
          <i className="lo-piece" data-at={under} style={{ bottom: `${at.bottom * 100}%`, height: `${at.height * 100}%` }} />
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
