import { useId, useRef, useState, type ReactNode } from 'react'
import { sliderEnd } from '../lib/drawn-figures'
import { kr, pct } from '../lib/format'
import { m } from './AmountCell.messages'
import { useMessages } from './LanguageProvider'
import { useWritten } from './useWritten'
import WhatIfSlider from './WhatIfSlider'

/** An amount to drag or to write. What the value says about the slider's end is settled
 *  when it appears, so that it doesn't move away under the finger; the field takes more. */
export default function AmountSlider({ label, value, drawn, onChange, least, round, step, percent, unit = percent ? '%' : 'kr', decimals = percent, say = percent ? pct : kr, min = 0, max: most, bad, children }: {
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
  unit?: string
  /** The field shows every decimal. */
  decimals?: boolean
  /** The value in words, for a screen reader. */
  say?: (value: number) => string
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
  const { text, invalid, write, settle, forget } = useWritten(value, onChange, { decimals, min, max: most })
  return (
    <WhatIfSlider id={id} label={label} fieldLabel={label} value={value} drawn={drawn} max={end} step={step} fine={step} unit={unit}
      text={text} valueText={say(value)} invalid={invalid} errorId={id + '-bad'}
      onGrab={() => { before.current = value }} onCancel={() => { forget(); onChange(before.current) }}
      onMove={(next) => { forget(); onChange(Math.min(most ?? Infinity, Math.max(min, next))) }} onText={write} onRelease={settle}>
      <div className="whatif-below">
        {invalid ? <p id={id + '-bad'} className="is-warn" role="alert">{bad ?? (decimals ? t.badPct : t.bad)}</p> : children}
      </div>
    </WhatIfSlider>
  )
}
