// A number in a box with its unit (plan 212). Saved on leaving the box or
// Enter, kept inside the range the plan itself allows; text that is not a
// number changes nothing and the old value comes back.

import { useId, useState } from 'react'
import { clamp } from '../../../lib/husplanen/attic'

export default function NumBox({ label, value, min, max, decimals = 0, unit, onChange }: {
  label: string
  value: number
  min: number
  max: number
  decimals?: number
  unit: string
  onChange: (v: number) => void
}) {
  const id = useId()
  const [draft, setDraft] = useState<string | null>(null)
  const commit = () => {
    if (draft === null) return
    const v = parseFloat(draft.replace(/\s/g, '').replace(',', '.'))
    setDraft(null)
    if (!Number.isFinite(v)) return
    const f = 10 ** decimals
    const c = Math.round(clamp(v, min, max) * f) / f
    if (c !== value) onChange(c)
  }
  return (
    <div className="vp-num">
      <label htmlFor={id}>{label}</label>
      <span className="vp-box">
        <input
          id={id}
          type="text"
          inputMode="decimal"
          autoComplete="off"
          value={draft ?? String(value).replace('.', ',')}
          onChange={(e) => setDraft(e.target.value)}
          onBlur={commit}
          onKeyDown={(e) => {
            if (e.key === 'Enter') commit()
          }}
        />
        <span className="vp-unit" aria-hidden="true">{unit}</span>
      </span>
    </div>
  )
}
