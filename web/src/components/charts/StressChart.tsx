import { withDecimals } from '../../lib/format'
import { useMemo } from 'react'
import { ParentSize } from '@visx/responsive'
import type { Inputs, Constants } from '../../lib/calc'
import { stressSeries } from './chartData'
import { useChartTheme } from './useChartTheme'
import LineAreaChart, { type SeriesDef } from './LineAreaChart'
import { useMessages } from '../LanguageProvider'
import { m } from '../messages'

/** Total monthly cost across the interest-rate range, with a marker at `rate`. */
export default function StressChart({
  inputs,
  rate,
  constants,
  compact,
}: {
  inputs: Inputs
  rate?: number
  constants?: Constants
  compact?: boolean
}) {
  const theme = useChartTheme()
  const data = useMemo(() => stressSeries(inputs, constants), [inputs, constants])
  const t = useMessages(m).charts

  const series: SeriesDef[] = [
    { key: 'total', label: t.stressTotal, color: theme.accent, values: data.map((p) => p.total), area: true, strokeWidth: 2.5 },
    { key: 'afterRelief', label: t.stressAfterRelief, color: theme.accentLight, values: data.map((p) => p.afterRelief), dashed: true, strokeWidth: 2 },
  ]

  return (
    <ParentSize>
      {({ width, height }) => (
        <LineAreaChart
          width={width}
          height={height}
          compact={compact}
          theme={theme}
          idPrefix="stress"
          xValues={data.map((p) => p.rate)}
          series={series}
          marker={rate != null ? { x: rate } : undefined}
          formatXAxis={(x) => x + '%'}
          formatYAxis={(y) => Math.round(y / 1000) + 'k'}
          formatXTooltip={(x) => t.stressTooltip(withDecimals(x, 2))}
          ariaLabel={t.stressAria}
        />
      )}
    </ParentSize>
  )
}
