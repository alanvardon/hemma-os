// A number that is typed and then saved: on leaving the box or Enter, kept
// inside the range the plan itself allows. Text that is not a number changes
// nothing and stays, marked as invalid; an emptied box gets its old number back.

import { useState, type InputHTMLAttributes } from 'react'
import { clamp } from '../../../lib/husplanen/attic'
import { numText, parseNumber } from './numbers'

export interface NumberProps {
  value: number
  min: number
  max: number
  decimals?: number
  onChange: (v: number) => void
}

/** What an input needs for a number that is typed and then saved, and whether the text in it is not one. */
export function useNumberInput({ value, min, max, decimals = 0, onChange }: NumberProps): { invalid: boolean; input: InputHTMLAttributes<HTMLInputElement> } {
  const [draft, setDraft] = useState<string | null>(null)
  const [tried, setTried] = useState(false)
  const v = draft === null ? NaN : parseNumber(draft)
  const invalid = tried && draft !== null && !!draft.trim() && !Number.isFinite(v)
  const commit = () => {
    if (draft === null) return
    if (draft.trim() && !Number.isFinite(v)) return setTried(true)
    setDraft(null)
    setTried(false)
    if (!Number.isFinite(v)) return
    const f = 10 ** decimals
    const c = Math.round(clamp(v, min, max) * f) / f
    if (c !== value) onChange(c)
  }
  return {
    invalid,
    input: {
      type: 'text',
      inputMode: 'decimal',
      autoComplete: 'off',
      'aria-invalid': invalid || undefined,
      value: draft ?? numText(value),
      onChange: (e) => setDraft(e.target.value),
      onBlur: commit,
      onKeyDown: (e) => {
        if (e.key === 'Enter') commit()
      },
    },
  }
}
