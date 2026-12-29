import type { CSSProperties, DOMAttributes, ReactNode } from 'react'
import { Money } from '../../components/AnimatedNumber'
import type { Constants, Figures, Inputs } from '../../lib/calc'
import type { MonthPart } from '../../lib/home-purchase'

export { kr, pct } from '../../lib/format'
/** Kronor, rolling to their new value. */
export const M = (value: number) => <Money value={value} />

export const PART_COLOR: Record<MonthPart, string> = {
  interest: 'var(--copper)', amort: 'var(--accent)', drift: 'var(--cat-7)', fee: 'var(--ink-soft)',
}

/** The home on the page, saved or not. */
export interface Shown {
  /** null for the draft. */
  id: string | null
  inputs: Inputs
  constants: Constants
  figures: Figures
  setField: <K extends keyof Inputs>(key: K, value: Inputs[K]) => void
}
export const bankName = (inputs: Inputs, bank: 'a' | 'b') => (bank === 'a' ? inputs.bankAName.trim() || 'Bank A' : inputs.bankBName.trim() || 'Bank B')

export type FigurePart = 'sale' | 'buy' | 'month' | 'banks'
/** Opens the figures at one of them. */
export type OpenFigures = (part: FigurePart, field?: keyof Inputs) => void

/** Which colour is what, with the amounts. An item with an `id` can be pointed at, and the
 *  one that is `lit` stands out from the others. */
export function Key({ items, lit = null }: { items: { id?: string; label: string; value: ReactNode; color: string }[]; lit?: string | null }) {
  return (
    <ul className={lit ? 'bo-key is-lit' : 'bo-key'}>
      {items.map(({ id, label, value, color }) => (
        <li key={label} data-pile={id} className={id && id === lit ? 'is-on' : undefined}><i style={{ background: color }} aria-hidden="true" />{label} {value != null && <b>{value}</b>}</li>
      ))}
    </ul>
  )
}

/** What a month is made of. `most` is what the whole width stands for. The part that is
 *  `lit` says what it is with `say`, given its amount and its share of the month: only
 *  for the eye, as the same is written beside it or can be opened. */
export function MonthBar({ parts, most, lit = null, say, events }: {
  parts: readonly { key: MonthPart; amount: number }[]
  most: number
  lit?: MonthPart | null
  say?: (key: MonthPart, amount: number, share: number) => readonly [string, string]
  /** For pointing at the parts, each of which has `data-pile`. */
  events?: DOMAttributes<HTMLSpanElement>
}) {
  const width = (amount: number) => Math.max(0, amount) / (most || 1) * 100
  const whole = parts.reduce((sum, part) => sum + Math.max(0, part.amount), 0)
  const at = parts.findIndex((part) => part.key === lit)
  const shown = at >= 0 && say && parts[at].amount > 0 ? parts[at] : null
  const middle = parts.slice(0, at).reduce((sum, part) => sum + width(part.amount), 0) + (shown ? width(shown.amount) / 2 : 0)
  const words = shown && say ? say(shown.key, shown.amount, whole > 0 ? shown.amount / whole : 0) : null
  return (
    <span className={lit ? 'bo-bar is-lit' : 'bo-bar'} aria-hidden="true" {...events}>
      {parts.map(({ key, amount }) => <i key={key} data-pile={key} className={key === lit ? 'is-on' : undefined} style={{ width: `${width(amount)}%`, background: PART_COLOR[key] }} />)}
      {words && <span key={shown!.key} className="bo-bar-tip" style={{ '--at': `${middle.toFixed(2)}%` } as CSSProperties}><b>{words[0]}</b>{words[1]}</span>}
    </span>
  )
}
