import ChartLegend from '../../../components/charts/ChartLegend'
import ChartParentSize from '../../../components/charts/ChartParentSize'
import LineAreaChart, { type SeriesDef } from '../../../components/charts/LineAreaChart'
import { useChartTheme } from '../../../components/charts/useChartTheme'
import { useLang, useMessages } from '../../../components/LanguageProvider'
import { m as bk } from '../messages'
import { fmtMoney, monthsToWhen } from '../shared'
import type { DebtOverTime } from '../whatIf'

/** The debt until it is paid: today dashed, the changed one solid. One line when they are the same. */
export default function DebtChart({ debt, same, today, ariaLabel }: {
  debt: DebtOverTime
  same: boolean
  today: string
  ariaLabel: string
}) {
  const t = useMessages(bk).proj
  const { lang } = useLang()
  const theme = useChartTheme()
  const now = Number(today.slice(0, 4)) * 12 + Number(today.slice(5, 7)) - 1
  const last = debt.months.length - 1
  const years = last / 12
  const step = [1, 2, 5, 10, 20].find(n => years / n <= 6) ?? 25
  const ticks = debt.months.filter(i => (now + i) % (12 * step) === 0)
  const series: SeriesDef[] = same
    ? [{ key: 'today', label: t.today, color: theme.tick, values: debt.today }]
    : [
        { key: 'today', label: t.today, color: theme.tick, values: debt.today, dashed: true, directLabel: 'above' },
        { key: 'hyp', label: t.hyp, color: theme.accent, values: debt.hyp, strokeWidth: 3, directLabel: 'below' },
      ]
  return (<>
    <div className="debt-chart">
      <ChartParentSize>
        {({ width, height }) => (
          <LineAreaChart width={width} height={height} theme={theme} idPrefix="debt" ariaLabel={ariaLabel}
            xValues={debt.months} series={series} xTickValues={ticks}
            formatXAxis={i => String(Math.floor((now + i) / 12))} formatYAxis={y => Math.round(y / 1000) + 'k'}
            formatXTooltip={i => (i === 0 ? t.today : monthsToWhen(i, lang))} formatYTooltip={fmtMoney} />
        )}
      </ChartParentSize>
    </div>
    {same ? <p className="view-soft view-small">{t.dragHint}</p>
      : <ChartLegend items={[{ label: t.today, token: 'tick', dashed: true }, { label: t.hyp, token: 'accent' }]} />}
  </>)
}
