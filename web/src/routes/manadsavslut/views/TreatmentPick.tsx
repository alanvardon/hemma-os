import type { ReactNode } from 'react'
import type { Treatment } from '../../../lib/manadsavslut'

/** Who pays for a purchase. Nothing is pressed until it has been decided. */
export default function TreatmentPick({ label, value, last, main, options, onPick, children }: {
  label: string
  value: Treatment | null
  /** What was chosen last time in the same shop: outlined, not chosen. */
  last?: Treatment | null
  /** As buttons of their own, on the month page: this one is green. Null: none of them. */
  main?: Treatment | null
  options: readonly { how: Treatment; label: string }[]
  onPick: (how: Treatment) => void
  /** A button at the end of the same row. */
  children?: ReactNode
}) {
  return (
    <div className={'ma-pick' + (main === undefined ? '' : ' is-apart')} role="group" aria-label={label}>
      {options.map((option) => (
        <button key={option.how} type="button" className="ma-choice" data-how={option.how} data-last={option.how === last || undefined} data-main={option.how === main || undefined} aria-pressed={value === option.how} onClick={() => onPick(option.how)}>{option.label}</button>
      ))}
      {children}
    </div>
  )
}
