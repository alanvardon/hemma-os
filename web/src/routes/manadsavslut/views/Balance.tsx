import { useEffect, useMemo, useRef, useState } from 'react'
import { useMessages } from '../../../components/LanguageProvider'
import { netBalance, otherPerson, type Item, type Person } from '../../../lib/manadsavslut'
import { owedFor } from '../../../lib/month-end-sort'
import { fmtMoney, M } from '../shared'
import { vm } from './messages'

/** How far a settlement has come on screen: the two sides take each other out, then the rest goes. */
export type Closing = { ids: ReadonlySet<string>; step: 1 | 2 } | null

/** What each has paid that the other owes for: one bar each, one piece per purchase. */
export function Bars({ items, nameOf, closing = null, mini = false, onShow }: {
  items: readonly Item[]
  nameOf: (p: Person) => string
  closing?: Closing
  /** Names only, for beside the list. */
  mini?: boolean
  onShow?: (payer: Person) => void
}) {
  const t = useMessages(vm).settle
  const sides = useMemo(() => (['a', 'b'] as const).map((payer) => ({ payer, ...owedFor(items, payer) })), [items])
  const longest = Math.max(1, ...sides.map((side) => side.total))
  const closed = sides.map((side) => side.parts.reduce((sum, part) => sum + (closing?.ids.has(part.item.id) ? part.size : 0), 0))
  const cancels = closing ? (closing.step === 2 ? Infinity : Math.min(...closed)) : 0
  return (
    <div className={'ma-bars' + (mini ? ' is-mini' : '')}>
      {sides.map(({ payer, total, parts }, side) => {
        let left = cancels
        const shown = Math.max(0, total - Math.min(cancels, closed[side]))
        const bar = parts.map(({ item, size }) => {
          const taken = closing?.ids.has(item.id) ? Math.min(left, size) : 0
          left -= taken
          return <i key={item.id} title={`${item.description}: ${fmtMoney(item.amount)}`} style={{ width: `${(size - taken) / longest * 100}%` }} />
        })
        const label = <span className="ma-bar-label"><span>{mini ? nameOf(payer) : t.owesFor(nameOf(otherPerson(payer)), nameOf(payer))}</span><b>{M(closing ? shown : total)}</b></span>
        return onShow && !mini
          ? <button key={payer} type="button" className="ma-bar" data-side={payer} title={t.showPaid(nameOf(payer))} onClick={() => onShow(payer)}>{label}<span className="ma-bar-track" aria-hidden="true">{bar}</span></button>
          : <div key={payer} className="ma-bar" data-side={payer}>{label}<span className="ma-bar-track" aria-hidden="true">{bar}</span></div>
      })}
    </div>
  )
}

/** By how much a big figure just changed. Seen only: the figure itself says the rest. */
export function Change({ value }: { value: number }) {
  const [change, setChange] = useState<{ by: number; n: number } | null>(null)
  const before = useRef<number | null>(null)
  useEffect(() => {
    const from = before.current
    // Several at once are shown as one.
    const wait = setTimeout(() => {
      before.current = value
      if (from !== null && Math.abs(value - from) >= 0.005) setChange((now) => ({ by: value - from, n: (now?.n ?? 0) + 1 }))
    }, from === null ? 0 : 260)
    return () => clearTimeout(wait)
  }, [value])
  if (!change) return null
  return <span key={change.n} className="ma-change" aria-hidden="true">{change.by > 0 ? '+' : '−'}{fmtMoney(Math.abs(change.by))}</span>
}

/** Who owes whom, beside the list while sorting. */
export function MiniBalance({ items, nameOf }: { items: readonly Item[]; nameOf: (p: Person) => string }) {
  const t = useMessages(vm)
  const open = useMemo(() => items.filter((item) => !item.paid && !item.pending), [items])
  const balance = useMemo(() => netBalance(open), [open])
  return (
    <div className="ma-mini" role="group" aria-label={t.sort.balance}>
      <p className="view-soft">{balance.from && balance.to ? t.settle.owesShort(nameOf(balance.from), nameOf(balance.to)) : t.why.even}</p>
      <p className="ma-mini-figure">{M(balance.amount)}<Change value={balance.amount} /></p>
      <Bars items={open} nameOf={nameOf} mini />
    </div>
  )
}
