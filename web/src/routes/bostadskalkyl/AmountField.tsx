import { useId, type ReactNode } from 'react'
import type { AmountCellProps } from '../../components/AmountCell'
import { m } from '../../components/AmountCell.messages'
import { useMessages } from '../../components/LanguageProvider'
import { useWritten } from '../../components/useWritten'
import type { Inputs } from '../../lib/calc'

/** A number in a panel. What is written is used at once. */
export default function AmountField({ label, value, onChange, unit = 'kr', hint, warn, field, children, ...limits }: AmountCellProps & {
  label: string
  hint?: ReactNode
  warn?: boolean
  field?: keyof Inputs
  children?: ReactNode
}) {
  const t = useMessages(m)
  const id = useId()
  const { text, invalid, write, settle } = useWritten(value, onChange, limits)
  const below = invalid ? (limits.decimals ? t.badPct : t.bad) : hint
  return (
    <div className="form-field" data-field={field}>
      <label htmlFor={id}>{label}</label>
      <div className="amount-field">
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
