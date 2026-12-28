import { useId, type ReactNode } from 'react'
import { useMessages } from '../../components/LanguageProvider'
import type { Inputs } from '../../lib/calc'
import { m } from '../Bostadskalkyl.messages'
import { useWritten, type Limits } from './useWritten'

interface CellProps extends Limits {
  value: number
  onChange: (value: number) => void
  unit?: string
}

/** Only the number, named by `label`: for a row that has its name beside it. */
export function AmountCell({ label, value, onChange, unit = 'kr', ...limits }: CellProps & { label: string }) {
  const t = useMessages(m).figures
  const id = useId()
  const { text, invalid, write, settle } = useWritten(value, onChange, limits)
  return (
    <div className="bo-cell">
      <div className="bo-amount">
        <input type="text" inputMode="decimal" autoComplete="off" placeholder="0" value={text} aria-label={label}
          aria-invalid={invalid || undefined} aria-describedby={invalid ? id : undefined}
          onChange={(event) => write(event.target.value)} onBlur={settle} />
        <span aria-hidden="true">{unit}</span>
      </div>
      {invalid && <small id={id} className="is-warn">{limits.decimals ? t.badPct : t.bad}</small>}
    </div>
  )
}

/** A number in a panel. What is written is used at once. */
export default function AmountField({ label, value, onChange, unit = 'kr', hint, warn, field, children, ...limits }: CellProps & {
  label: string
  hint?: ReactNode
  warn?: boolean
  field?: keyof Inputs
  children?: ReactNode
}) {
  const t = useMessages(m).figures
  const id = useId()
  const { text, invalid, write, settle } = useWritten(value, onChange, limits)
  const below = invalid ? (limits.decimals ? t.badPct : t.bad) : hint
  return (
    <div className="form-field bo-field" data-field={field}>
      <label htmlFor={id}>{label}</label>
      <div className="bo-amount">
        <input id={id} type="text" inputMode="decimal" autoComplete="off" placeholder="0" value={text}
          aria-invalid={invalid || undefined} aria-describedby={below ? id + '-hint' : undefined}
          onChange={(event) => write(event.target.value)} onBlur={settle} />
        <span aria-hidden="true">{unit}</span>
      </div>
      {below && <small id={id + '-hint'} className={invalid || warn ? 'is-warn' : undefined}>{below}</small>}
      {children}
    </div>
  )
}
