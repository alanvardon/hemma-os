import { useMemo, useState } from 'react'
import { Lock, TriangleAlert } from 'lucide-react'
import { Lead } from '../../../components/Explain'
import Icon from '../../../components/Icon'
import { useLang, useMessages } from '../../../components/LanguageProvider'
import { monthKey, monthLabel, type Person } from '../../../lib/manadsavslut'
import { byMonth, type PurchaseLabel } from '../../../lib/month-end-sort'
import { m } from '../messages'
import { fmtMoney } from '../shared'
import type { Purchase } from '../useSorting'
import { vm } from './messages'
import PurchaseRows, { type PurchaseActions } from './PurchaseRows'

const KINDS = {
  all: null, choose: ['choose'], shared: ['split', 'full'], pending: ['pending'], exclude: ['exclude'], settled: ['settled'],
} as const satisfies Record<string, readonly PurchaseLabel[] | null>
type Kind = keyof typeof KINDS
/** `month`: YYYY-MM, or '' for those without a date. */
export interface PurchaseFilter { kind: Kind; payer: Person | 'both'; month: 'all' | (string & {}) }
const MONTHS_AT_FIRST = 3

/** Every purchase, month by month: shared, settled, undecided, and one's own that are not shared. */
export default function PurchasesView({ purchases, filter, setFilter, explain, nameOf, ownMissing, onRetryOwn, actions, onGuide }: {
  purchases: readonly Purchase[]
  filter: PurchaseFilter
  setFilter: (filter: PurchaseFilter) => void
  explain: boolean
  nameOf: (p: Person) => string
  /** The ones that are not shared could not be read. */
  ownMissing: boolean
  onRetryOwn: () => void
  actions: PurchaseActions
  onGuide: () => void
}) {
  const t = useMessages(m)
  const v = useMessages(vm)
  const c = v.purchases
  const { lang } = useLang()
  const [older, setOlder] = useState(false)
  const ofPayer = useMemo(() => purchases.filter((one) => filter.payer === 'both' || one.payer === filter.payer), [purchases, filter.payer])
  const isKind = (kind: Kind, one: Purchase) => !KINDS[kind] || (KINDS[kind] as readonly PurchaseLabel[]).includes(one.label)
  // Each choice counts what it would show together with the others.
  const inMonth = filter.month === 'all' ? ofPayer : ofPayer.filter((one) => monthKey(one.date_purchased) === filter.month)
  const count = (kind: Kind) => inMonth.filter((one) => isKind(kind, one)).length
  const kinds = (Object.keys(KINDS) as Kind[]).filter((kind) => kind === 'all' || kind === 'shared' || kind === filter.kind || count(kind) > 0)
  const allMonths = byMonth(ofPayer.filter((one) => isKind(filter.kind, one)))
  const months = filter.month === 'all' ? allMonths : allMonths.filter(([key]) => key === filter.month)
  const monthText = (key: string) => (key === '' ? t.noDate : monthLabel(key, lang))
  // The chosen month stays in the list, also when nothing in it is left to show.
  const options = filter.month === 'all' || months.length ? allMonths : [...allMonths, [filter.month, []] as const].sort(([x], [y]) => (x === '' ? 1 : y === '' ? -1 : y.localeCompare(x)))
  const shown = older ? months : months.slice(0, MONTHS_AT_FIRST)
  const change = (next: Partial<PurchaseFilter>) => { setFilter({ ...filter, ...next }); setOlder(false) }

  return (
    <>
      {explain && <Lead onGuide={onGuide}>{v.lead.purchases}</Lead>}
      <section>
        <div className="ma-filters">
          <div className="ma-kinds" role="group" aria-label={c.showAria}>
            {kinds.map((kind) => (
              <button key={kind} type="button" className="ma-kind" data-kind={kind} aria-pressed={filter.kind === kind} onClick={() => change({ kind })}>{c.kinds[kind]}<small>{count(kind)}</small></button>
            ))}
          </div>
          <div className="ma-selects">
            <label className="ma-month"><span className="visually-hidden">{v.sort.month}</span>
              <select className="select" value={filter.month} onChange={(event) => change({ month: event.target.value })}>
                <option value="all">{v.sort.all}</option>
                {options.map(([key, rows]) => <option key={key} value={key}>{v.sort.monthOption(monthText(key), rows.length)}</option>)}
              </select>
            </label>
            <label className="ma-month"><span className="visually-hidden">{c.payerAria}</span>
              <select className="select" value={filter.payer} onChange={(event) => change({ payer: event.target.value as PurchaseFilter['payer'] })}>
                <option value="both">{c.both}</option>
                <option value="a">{c.paid(nameOf('a'))}</option>
                <option value="b">{c.paid(nameOf('b'))}</option>
              </select>
            </label>
          </div>
        </div>
        {filter.kind === 'exclude' && <p className="ma-private ma-own-note"><Icon icon={Lock} size={16} />{c.ownNote}</p>}
        {ownMissing && <p className="ma-missing"><Icon icon={TriangleAlert} size={16} /><span>{c.ownMissing} <button type="button" className="link-btn" onClick={onRetryOwn}>{v.bank.retry}</button></span></p>}
        {!months.length && <p className="view-soft ma-nothing">{c.nothing}</p>}
        {shown.map(([key, rows]) => (
          <div key={filter.kind + filter.payer + key} className="ma-group">
            <div className="view-head ma-month-head">
              <div><h2>{monthText(key)}</h2></div>
              <span className="view-soft">{v.spending.count(rows.length)} · {fmtMoney(rows.reduce((sum, one) => sum + one.amount, 0))}</span>
            </div>
            <PurchaseRows rows={rows} nameOf={nameOf} actions={actions} />
          </div>
        ))}
        {months.length > shown.length && <button type="button" className="btn-quiet ma-older" onClick={() => setOlder(true)}>{c.older}</button>}
      </section>
    </>
  )
}
