import { Check, Star } from 'lucide-react'
import Icon from '../../components/Icon'
import { useMessages } from '../../components/LanguageProvider'
import { m } from '../Lonevaxling.messages'
import { kr } from './shared'

/** Takes the amount that gains the most. It stays in its place, with the focus, once taken. */
export default function BestButton({ amount, chosen, onUse }: { amount: number; chosen: boolean; onUse: (amount: number) => void }) {
  const t = useMessages(m).best
  return (
    <button type="button" className={'btn-quiet lv-best' + (chosen ? ' is-chosen' : '')} aria-disabled={chosen || undefined} onClick={() => { if (!chosen) onUse(amount) }}>
      <Icon key={String(chosen)} icon={chosen ? Check : Star} size={17} />
      <span>{chosen ? t.chosen : t.choose(kr(amount))}</span>
    </button>
  )
}
