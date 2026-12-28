import { useId } from 'react'
import { m } from './AmountCell.messages'
import { useMessages } from './LanguageProvider'
import { useWritten, type Limits } from './useWritten'

export interface AmountCellProps extends Limits {
  value: number
  onChange: (value: number) => void
  unit?: string
}

/** Only the number, named by `label`: for a row that has its name beside it. */
export default function AmountCell({ label, value, onChange, unit = 'kr', ...limits }: AmountCellProps & { label: string }) {
  const t = useMessages(m)
  const id = useId()
  const { text, invalid, write, settle } = useWritten(value, onChange, limits)
  return (
    <div className="amount-cell">
      <div className="amount-field">
        <input type="text" inputMode="decimal" autoComplete="off" placeholder="0" value={text} aria-label={label}
          aria-invalid={invalid || undefined} aria-describedby={invalid ? id : undefined}
          onChange={(event) => write(event.target.value)} onBlur={settle} />
        <span aria-hidden="true">{unit}</span>
      </div>
      {invalid && <small id={id} className="is-warn">{limits.decimals ? t.badPct : t.bad}</small>}
    </div>
  )
}
