import { useState } from 'react'
import { amountText, readAmount } from '../../lib/hushallsbudget-edit'

/** "3,545": nothing is rounded away. */
const exact = (value: number) => (value ? String(value).replace('.', ',') : '')

export interface Limits {
  /** A rate or a share: every decimal is shown. */
  decimals?: boolean
  min?: number
  max?: number
  whole?: boolean
}

/**
 * What a number field says while somebody writes in it. Only a number that can be
 * used reaches `onChange`; anything else stays in the field, marked as wrong.
 */
export function useWritten(value: number, onChange: (value: number) => void, { decimals = false, min = 0, max = Infinity, whole = false }: Limits = {}) {
  const [written, setWritten] = useState<string | null>(null)
  const read = (text: string) => {
    const number = readAmount(text)
    return number !== null && Number.isFinite(number) && number >= min && number <= max && (!whole || Number.isInteger(number)) ? number : null
  }
  const invalid = written !== null && read(written) === null
  return {
    text: written ?? (decimals ? exact(value) : amountText(value)),
    invalid,
    write: (text: string) => {
      setWritten(text)
      const number = read(text)
      if (number !== null) onChange(number)
    },
    /** The field is left: a number is written out as numbers are. */
    settle: () => { if (!invalid) setWritten(null) },
    /** The value was set in another way. */
    forget: () => setWritten(null),
  }
}
