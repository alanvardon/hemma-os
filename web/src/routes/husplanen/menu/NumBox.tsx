// A number in a box with its unit (plan 212), saved as useNumberInput.ts says.
// While the text in it is not a number, a message says so.

import { useId } from 'react'
import { useMessages } from '../../../components/LanguageProvider'
import { mu } from '../menuMessages'
import { useNumberInput, type NumberProps } from './useNumberInput'

/** `wide`: the name in front of the box instead of over it. */
export default function NumBox({ label, unit, wide, ...number }: NumberProps & { label: string; unit: string; wide?: boolean }) {
  const id = useId()
  const { invalid, input } = useNumberInput(number)
  const t = useMessages(mu).fields
  return (
    <div className={'vp-num' + (wide ? ' is-wide' : '')}>
      <label htmlFor={id}>{label}</label>
      <span className="vp-box">
        <input id={id} {...input} aria-describedby={invalid ? `${id}-err` : undefined} />
        <span className="vp-unit" aria-hidden="true">{unit}</span>
      </span>
      {invalid && <p id={`${id}-err`} role="alert">{t.notNumber}</p>}
    </div>
  )
}
