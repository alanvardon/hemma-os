import type { ReactNode } from 'react'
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

/** Which colour is what, with the amounts. */
export function Key({ items }: { items: { label: string; value: ReactNode; color: string }[] }) {
  return (
    <ul className="bo-key">
      {items.map(({ label, value, color }) => <li key={label}><i style={{ background: color }} aria-hidden="true" />{label} {value != null && <b>{value}</b>}</li>)}
    </ul>
  )
}

/** What a month is made of. `most` is what the whole width stands for. */
export function MonthBar({ parts, most }: { parts: readonly { key: MonthPart; amount: number }[]; most: number }) {
  return (
    <span className="bo-bar" aria-hidden="true">
      {parts.map(({ key, amount }) => <i key={key} style={{ width: `${Math.max(0, amount) / (most || 1) * 100}%`, background: PART_COLOR[key] }} />)}
    </span>
  )
}
