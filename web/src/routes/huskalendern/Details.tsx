import { Check, ExternalLink, Phone } from 'lucide-react'
import { Link } from 'react-router-dom'
import Icon from '../../components/Icon'
import { useLang } from '../../components/LanguageProvider'
import type { HouseItem } from '../../lib/huskalendern'
import { earlierTimes, phoneIn, type Ahead } from '../../lib/huskalendern-view'
import { dayText, kr, whenText, type T } from './shared'

export interface ItemActions {
  onDone: (item: HouseItem, from: Element) => void
  onRenew: (item: HouseItem) => void
  onChange: (item: HouseItem) => void
}

/** Everything that is known about one thing, and what can be done with it. */
export default function Details({ item, ahead, items, today, t, busy, onDone, onRenew, onChange }: ItemActions & {
  item: HouseItem
  /** When it is ahead of us. Nothing for what is only history. */
  ahead?: Ahead
  items: readonly HouseItem[]
  today: string
  t: T
  busy: boolean
}) {
  const { lang } = useLang()
  const d = t.details
  const phone = phoneIn(item.vendor)
  const earlier = item.type === 'log' ? earlierTimes(item, items, today) : []
  const facts: [string, string][] = [
    ...(ahead?.soft && item.date ? [[d.last, dayText(item.date, lang)] as [string, string]] : []),
    ...(item.interval_years ? [[d.again, d.every(item.interval_years)] as [string, string]] : []),
    ...(item.type === 'contract' && !item.auto ? [[d.remind, d.remindDays(item.remind_days)] as [string, string]] : []),
    ...(!ahead ? [[d.kind, t.categories[item.category] ?? item.category] as [string, string]] : []),
    ...(item.cost !== null ? [[d.cost, kr(item.cost)] as [string, string]] : []),
    ...(item.vendor ? [[d.who, item.vendor] as [string, string]] : []),
    ...(item.notes ? [[d.note, item.notes] as [string, string]] : []),
    ...(earlier.length ? [[d.earlier, earlier.slice(0, 4).map((one) => dayText(one.date!, lang) + (one.cost !== null ? `, ${kr(one.cost)}` : '')).join('\n')] as [string, string]] : []),
  ]
  if (item.auto) {
    return (
      <div className="hk-details">
        <p>{t.auto.from[item.auto.source]}. {ahead && whenText(ahead, t, lang)}</p>
        <div className="hk-details-foot"><Link className="btn-quiet" to={item.auto.path}><Icon icon={ExternalLink} size={16} />{t.auto.open[item.auto.source]}</Link></div>
      </div>
    )
  }
  return (
    <div className="hk-details">
      {facts.length > 0 && <dl>{facts.map(([name, value]) => <div key={name}><dt>{name}</dt><dd>{value}</dd></div>)}</dl>}
      <div className="hk-details-foot">
        {ahead?.kind === 'job' && <button type="button" className="btn-go" disabled={busy} aria-label={d.markDoneAria(item.title)} onClick={(event) => onDone(item, event.currentTarget)}><Icon icon={Check} size={17} />{d.markDone}</button>}
        {ahead?.kind === 'contract' && <button type="button" className="btn-go" onClick={() => onRenew(item)}>{d.renew}</button>}
        <button type="button" className="btn-quiet" onClick={() => onChange(item)}>{d.change}</button>
        {phone && <a className="btn-quiet" href={`tel:${phone}`}><Icon icon={Phone} size={15} />{d.call(phone)}</a>}
      </div>
    </div>
  )
}
