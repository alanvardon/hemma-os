import { useMemo, useState } from 'react'
import { ChevronRight, Lock } from 'lucide-react'
import AnimatedRows from '../../../components/AnimatedRows'
import Icon from '../../../components/Icon'
import { useLang, useMessages } from '../../../components/LanguageProvider'
import Segmented from '../../../components/Segmented'
import { monthLabel, type Item, type Person } from '../../../lib/manadsavslut'
import { itemsByMonth } from '../../../lib/month-end-sort'
import { m, NO_DESCRIPTION } from '../messages'
import { fmtMoney } from '../shared'
import { Lead } from '../../../components/Explain'
import { vm } from './messages'

export type PurchaseFilter = 'open' | 'all' | 'a' | 'b'
const MONTHS_AT_FIRST = 3

/** Every purchase that is saved, month by month. */
export default function PurchasesView({ items, filter, setFilter, explain, nameOf, onOpen, onOpenPayment, onGuide }: {
  items: readonly Item[]
  filter: PurchaseFilter
  setFilter: (filter: PurchaseFilter) => void
  explain: boolean
  nameOf: (p: Person) => string
  onOpen: (id: string) => void
  onOpenPayment: (id: string) => void
  onGuide: () => void
}) {
  const t = useMessages(m)
  const v = useMessages(vm)
  const c = v.purchases
  const { lang } = useLang()
  const [older, setOlder] = useState(false)
  const months = useMemo(() => itemsByMonth(items.filter((item) => (filter === 'all' ? true : filter === 'open' ? !item.paid : item.fronted_by === filter))), [items, filter])
  const shown = older ? months : months.slice(0, MONTHS_AT_FIRST)
  const day = (date: string) => (date ? new Date(date + 'T12:00:00').toLocaleDateString(lang === 'en' ? 'en-GB' : 'sv-SE', { day: 'numeric', month: 'short' }).replace('.', '') : t.noDate)
  const howOf = (item: Item) => (item.pending && !item.paid ? c.later : !item.split ? c.full(nameOf(item.owed_by)) : item.personal_items?.length ? c.splitPersonal : c.split)

  return (
    <>
      {explain && <Lead onGuide={onGuide}>{v.lead.purchases}</Lead>}
      <section>
        <Segmented value={filter} ariaLabel={c.showAria}
          onChange={(next) => { setFilter(next); setOlder(false) }}
          options={[{ v: 'open', label: c.open }, { v: 'all', label: c.all }, { v: 'a', label: c.paid(nameOf('a')) }, { v: 'b', label: c.paid(nameOf('b')) }]} />
        {!months.length && <p className="view-soft ma-nothing">{c.nothing}</p>}
        {shown.map(([key, rows]) => (
          <div key={filter + key} className="ma-group">
            <div className="view-head ma-month-head">
              <div><h2>{key === '' ? t.noDate : monthLabel(key, lang)}</h2></div>
              <span className="view-soft">{v.spending.count(rows.length)} · {fmtMoney(rows.reduce((sum, item) => sum + item.enter_amount, 0))}</span>
            </div>
            <AnimatedRows rows={rows} className="lines">
              {(item) => (
                <button type="button" className="line is-button" aria-haspopup="dialog" title={item.paid ? c.settledHint : undefined}
                  disabled={item.paid && !item.payment_id}
                  onClick={() => (item.paid ? onOpenPayment(item.payment_id!) : onOpen(item.id))}>
                  <span className="line-text">
                    <b>{item.description === NO_DESCRIPTION ? t.noDescription : item.description}</b>
                    <small>{c.line(day(item.date_purchased), nameOf(item.fronted_by), howOf(item))}{item.note && ` · ${item.note}`}</small>
                  </span>
                  <span className="line-number">
                    <b>{fmtMoney(item.enter_amount)}</b>
                    <small>{item.paid ? c.settled : item.pending ? t.items.askLater : (item.amount < 0 ? c.gets : c.owes)(nameOf(item.owed_by), fmtMoney(Math.abs(item.amount)))}</small>
                  </span>
                  <Icon icon={item.paid ? Lock : ChevronRight} size={item.paid ? 15 : 18} className={item.paid ? 'line-icon' : 'line-chevron'} />
                </button>
              )}
            </AnimatedRows>
          </div>
        ))}
        {months.length > shown.length && <button type="button" className="btn-quiet ma-older" onClick={() => setOlder(true)}>{c.older}</button>}
      </section>
    </>
  )
}
