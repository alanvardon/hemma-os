import { withDecimals } from '../../lib/format'
import { useMemo } from 'react'
import { ParentSize } from '@visx/responsive'
import type { Inputs, LumpPayment } from '../../lib/calc'
import { amortSeries } from './chartData'
import { useChartTheme } from './useChartTheme'
import LineAreaChart, { type SeriesDef } from './LineAreaChart'
import { useMessages } from '../LanguageProvider'
import { m } from '../messages'

/** Remaining-balance payoff comparison: new vs current mortgage over time. */
export default function AmortChart({
  inputs,
  lumps,
  compact,
}: {
  inputs: Inputs
  lumps?: LumpPayment[]
  compact?: boolean
}) {
  const theme = useChartTheme()
  const data = useMemo(() => amortSeries(inputs, lumps), [inputs, lumps])
  const t = useMessages(m).charts

  const series: SeriesDef[] = [
    { key: 'next', label: t.newMortgage, color: theme.accent, values: data.next, area: true, strokeWidth: 2.5 },
    { key: 'current', label: t.currentMortgage, color: theme.warnLight, values: data.current, dashed: true, strokeWidth: 2 },
  ]

  return (
    <ParentSize>
      {({ width, height }) => (
        <LineAreaChart
          width={width}
          height={height}
          compact={compact}
          theme={theme}
          idPrefix="amort"
          xValues={data.years}
          series={series}
          formatXAxis={(x) => String(x)}
          formatYAxis={(y) => withDecimals(y / 1e6, 1) + ' Mkr'}
          formatXTooltip={t.year}
          ariaLabel={t.amortAria}
        />
      )}
    </ParentSize>
  )
}
