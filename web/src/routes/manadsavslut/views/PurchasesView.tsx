import { useMemo, useState } from 'react'
import { Lock, TriangleAlert } from 'lucide-react'
import { Lead } from '../../../components/Explain'
import Icon from '../../../components/Icon'
import { useLang, useMessages } from '../../../components/LanguageProvider'
import { monthLabel, type Person } from '../../../lib/manadsavslut'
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
export interface PurchaseFilter { kind: Kind; payer: Person | 'both' }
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
  const count = (kind: Kind) => (KINDS[kind] ? ofPayer.filter((one) => (KINDS[kind] as readonly PurchaseLabel[]).includes(one.label)).length : ofPayer.length)
  const kinds = (Object.keys(KINDS) as Kind[]).filter((kind) => kind === 'all' || kind === 'shared' || kind === filter.kind || count(kind) > 0)
  const months = useMemo(() => byMonth(ofPayer.filter((one) => !KINDS[filter.kind] || (KINDS[filter.kind] as readonly PurchaseLabel[]).includes(one.label))), [ofPayer, filter.kind])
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
          <label className="ma-month"><span className="visually-hidden">{c.payerAria}</span>
            <select className="select" value={filter.payer} onChange={(event) => change({ payer: event.target.value as PurchaseFilter['payer'] })}>
              <option value="both">{c.both}</option>
              <option value="a">{c.paid(nameOf('a'))}</option>
              <option value="b">{c.paid(nameOf('b'))}</option>
            </select>
          </label>
        </div>
        {filter.kind === 'exclude' && <p className="ma-private ma-own-note"><Icon icon={Lock} size={16} />{c.ownNote}</p>}
        {ownMissing && <p className="ma-missing"><Icon icon={TriangleAlert} size={16} /><span>{c.ownMissing} <button type="button" className="link-btn" onClick={onRetryOwn}>{v.bank.retry}</button></span></p>}
        {!months.length && <p className="view-soft ma-nothing">{c.nothing}</p>}
        {shown.map(([key, rows]) => (
          <div key={filter.kind + filter.payer + key} className="ma-group">
            <div className="view-head ma-month-head">
              <div><h2>{key === '' ? t.noDate : monthLabel(key, lang)}</h2></div>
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
