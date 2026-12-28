import type { CSSProperties, ReactNode } from 'react'
import { stepSpan, type Step } from '../lib/drawn-figures'
import { Money } from './AnimatedNumber'

export interface StepBar<Key extends string = string> extends Step<Key> {
  label: string
  /** A line about it, under the name. */
  hint?: ReactNode
  color: string
  /** Makes the step a button. */
  onOpen?: () => void
}

/** From one amount to another: each bar begins where the one above ended. */
export default function StepBars({ steps, label }: { steps: readonly StepBar[]; label?: string }) {
  const { low, high } = stepSpan(steps)
  const at = (amount: number) => (amount - low) / (high - low) * 100
  return (
    <ul className="step-bars" aria-label={label} style={{ '--zero': `${at(0)}%` } as CSSProperties}>
      {steps.map(({ key, label: name, hint, color, amount, total, onOpen, ...step }, n) => {
        const from = Math.min(step.from, step.to), to = Math.max(step.from, step.to)
        const row = (<>
          <span>{name}{hint && <small>{hint}</small>}</span>
          <span className="step-bar-track" aria-hidden="true">
            <i data-back={(!total && amount < 0) || undefined} style={{ left: `${at(from)}%`, width: `${Math.max(0.5, at(to) - at(from))}%`, background: color }} />
          </span>
          <b><Money value={amount} /></b>
        </>)
        return (
          <li key={key} className={total && 'is-total'} style={{ '--n': n } as CSSProperties}>
            {onOpen ? <button type="button" className="step-bar" onClick={onOpen}>{row}</button> : <div className="step-bar">{row}</div>}
          </li>
        )
      })}
    </ul>
  )
}
