import { useId, useRef, useState, type ReactNode } from 'react'
import { sliderEnd } from '../lib/drawn-figures'
import { kr, pct } from '../lib/format'
import { m } from './AmountCell.messages'
import { useMessages } from './LanguageProvider'
import { useWritten } from './useWritten'
import WhatIfSlider from './WhatIfSlider'

/** An amount to drag or to write. What the value says about the slider's end is settled
 *  when it appears, so that it doesn't move away under the finger; the field takes more. */
export default function AmountSlider({ label, value, drawn, onChange, least, round, step, percent, min = 0, max: most, bad, children }: {
  label: string
  value: number
  /** Where the thumb is, while it glides to `value`. */
  drawn?: number
  onChange: (value: number) => void
  /** The slider reaches at least this far. */
  least: number
  round: number
  step: number
  percent?: boolean
  min?: number
  max?: number
  /** Said when what is written can't be used. */
  bad?: string
  children?: ReactNode
}) {
  const t = useMessages(m)
  const id = useId()
  const [start] = useState(() => sliderEnd(value, least, round))
  const end = Math.min(Math.max(start, least), most ?? Infinity)
  const before = useRef(value)
  const { text, invalid, write, settle, forget } = useWritten(value, onChange, { decimals: percent, min, max: most })
  return (
    <WhatIfSlider id={id} label={label} fieldLabel={label} value={value} drawn={drawn} max={end} step={step} fine={step} unit={percent ? '%' : 'kr'}
      text={text} valueText={percent ? pct(value) : kr(value)} invalid={invalid} errorId={id + '-bad'}
      onGrab={() => { before.current = value }} onCancel={() => { forget(); onChange(before.current) }}
      onMove={(next) => { forget(); onChange(Math.min(most ?? Infinity, Math.max(min, next))) }} onText={write} onRelease={settle}>
      <div className="whatif-below">
        {invalid ? <p id={id + '-bad'} className="is-warn" role="alert">{bad ?? (percent ? t.badPct : t.bad)}</p> : children}
      </div>
    </WhatIfSlider>
  )
}
