import { Check, Star } from 'lucide-react'
import Icon from './Icon'

/** Takes the amount that gives the most. It stays in its place, with the focus, once taken. */
export default function BestButton({ choose, chosenText, chosen, onUse }: {
  /** What it says before and after. */
  choose: string
  chosenText: string
  chosen: boolean
  onUse: () => void
}) {
  return (
    <button type="button" className={'btn-quiet best-button' + (chosen ? ' is-chosen' : '')} aria-disabled={chosen || undefined} onClick={() => { if (!chosen) onUse() }}>
      <Icon key={String(chosen)} icon={chosen ? Check : Star} size={17} />
      <span>{chosen ? chosenText : choose}</span>
    </button>
  )
}
