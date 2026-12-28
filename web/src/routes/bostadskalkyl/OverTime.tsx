import { useMemo, useState } from 'react'
import { CalendarCheck, ChevronRight } from 'lucide-react'
import AmortChart from '../../components/charts/AmortChart'
import { amortSeries } from '../../components/charts/chartData'
import ChartLegend from '../../components/charts/ChartLegend'
import EquityChart from '../../components/charts/EquityChart'
import Icon from '../../components/Icon'
import { useMessages } from '../../components/LanguageProvider'
import { m as sharedM } from '../../components/messages'
import Segmented from '../../components/Segmented'
import type { LumpPayment } from '../../lib/calc'
import { m } from '../Bostadskalkyl.messages'
import { M, type Shown } from './shared'

/** An extra payment that is tried. Not saved. */
export interface Lump extends LumpPayment { id: string }

/** The debt going down, and what is owned going up. */
export default function OverTime({ shown: { inputs, figures: f }, lumps, onPayoff }: { shown: Shown; lumps: readonly Lump[]; onPayoff: () => void }) {
  const t = useMessages(m).later
  const charts = useMessages(sharedM).charts
  const [what, setWhat] = useState<'debt' | 'equity'>('debt')
  const extra = useMemo(() => [...lumps], [lumps])
  const plain = useMemo(() => amortSeries(inputs).nextPayoff, [inputs])
  const paid = useMemo(() => (extra.length ? amortSeries(inputs, extra).nextPayoff : plain), [inputs, extra, plain])
  return (
    <section>
      <div className="view-head">
        <h2>{t.title}</h2>
        <Segmented small ariaLabel={t.show} value={what} onChange={setWhat} options={[{ v: 'debt', label: t.debt }, { v: 'equity', label: t.equity }]} />
      </div>
      <div className="bo-chart chart-draw" key={what}>{what === 'debt' ? <AmortChart inputs={inputs} lumps={extra} /> : <EquityChart inputs={inputs} />}</div>
      {what === 'debt' && <ChartLegend items={[{ label: charts.newMortgage, token: 'accent' }, { label: charts.currentMortgage, token: 'warnLight', dashed: true }]} />}
      <p className="bo-say">
        {what === 'equity' ? t.equityText
          : paid === null ? t.never
            : plain !== null && paid < plain ? t.paidFaster(paid, plain - paid) : t.paid(paid)}
      </p>
      <dl className="bo-numbers">
        {([[5, f.equity.y5], [10, f.equity.y10], [20, f.equity.y20]] as const).map(([years, amount]) => (
          <div key={years}><dt>{t.after(years)}</dt><dd>{M(amount)}</dd></div>
        ))}
      </dl>
      <div className="lines">
        <button type="button" className="line is-button" aria-haspopup="dialog" onClick={onPayoff}>
          <span className="view-round" aria-hidden="true"><Icon icon={CalendarCheck} size={20} /></span>
          <span className="line-text"><b>{t.extra}</b><small>{lumps.length ? t.count(lumps.length) : t.extraHint}</small></span>
          <Icon icon={ChevronRight} size={18} className="line-chevron" />
        </button>
      </div>
    </section>
  )
}
