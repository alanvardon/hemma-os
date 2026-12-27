import EquityStackChart from '../../../components/charts/EquityStackChart'
import { useMessages } from '../../../components/LanguageProvider'
import type { Valuation } from '../../../lib/mortgage'
import { m as bk } from '../messages'
import { fmtMoney } from '../shared'
import type { MortgageFigures } from '../useMortgageFigures'

// Ownership vs bank over time.
export default function OwnershipChartSection({ figures, valuations, onOpenValuation }: {
  figures: MortgageFigures
  valuations: Valuation[]
  onOpenValuation: (id: string | null) => void
}) {
  const t = useMessages(bk)
  const { timeline, chartData, me, other, mappedSlot, ownerName } = figures
  return (
    <section className="card">
      <div className="card-head"><h2>{t.chart.title}</h2></div>
      {valuations.length === 0 ? (
        <div className="empty-stub">
          <p>{t.chart.empty}</p>
          <button type="button" className="btn btn-ghost" onClick={() => onOpenValuation(null)}>{t.dash.addValue}</button>
        </div>
      ) : (
        <div className="chart-wrap">
          {timeline.length >= 2
            ? <EquityStackChart data={chartData}
                mineLabel={t.chart.mine(ownerName(me)) + (mappedSlot ? t.chart.selfSuffix : '')} partnerLabel={t.chart.partner(ownerName(other))}
                bankLabel={t.chart.bank} formatMoney={fmtMoney} />
            : <p className="chart-empty">{t.chart.needMore}</p>}
        </div>
      )}
    </section>
  )
}
