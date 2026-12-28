import type { Treatment } from '../../../lib/manadsavslut'

/** Who pays for a purchase. Nothing is pressed until it has been decided. */
export default function TreatmentPick({ label, value, options, onPick }: {
  label: string
  value: Treatment | null
  options: readonly { how: Treatment; label: string }[]
  onPick: (how: Treatment) => void
}) {
  return (
    <div className="ma-pick" role="group" aria-label={label}>
      {options.map((option) => (
        <button key={option.how} type="button" className="ma-choice" data-how={option.how} aria-pressed={value === option.how} onClick={() => onPick(option.how)}>{option.label}</button>
      ))}
    </div>
  )
}
