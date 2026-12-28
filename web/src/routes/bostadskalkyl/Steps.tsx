import type { CSSProperties } from 'react'
import { useMessages } from '../../components/LanguageProvider'
import { stepSpan, type Step, type StepKey } from '../../lib/home-purchase'
import { m } from '../Bostadskalkyl.messages'
import { M } from './shared'

/** From the sale to what is left: each bar begins where the one above ended. */
export default function Steps({ steps, onOpen }: { steps: readonly Step[]; onOpen: (key: StepKey) => void }) {
  const t = useMessages(m).upfront
  const { low, high } = stepSpan(steps)
  const at = (amount: number) => (amount - low) / (high - low) * 100
  return (
    <ul className="bo-steps" style={{ '--zero': `${at(0)}%` } as CSSProperties} data-below={low < 0 || undefined}>
      {steps.map((step, n) => {
        const name = step.key === 'left' && step.amount < 0 ? t.steps.short : t.steps[step.key]
        const from = Math.min(step.from, step.to), to = Math.max(step.from, step.to)
        const row = (<>
          <span>{name}</span>
          <span className="bo-step-track" aria-hidden="true">
            <i data-key={step.key} data-minus={(step.key === 'left' && step.amount < 0) || undefined} style={{ left: `${at(from)}%`, width: `${Math.max(0.5, at(to) - at(from))}%` }} />
          </span>
          <b>{M(step.amount)}</b>
        </>)
        const style = { '--n': n } as CSSProperties
        return (
          <li key={step.key} className={step.total && 'is-total'} style={style}>
            {step.key === 'left' ? <div className="bo-step">{row}</div>
              : <button type="button" className="bo-step" onClick={() => onOpen(step.key)}>{row}</button>}
          </li>
        )
      })}
    </ul>
  )
}
