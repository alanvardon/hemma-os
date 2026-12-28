import { useMemo } from 'react'
import { simulateStrategy, type BalancePoint, type StudentLoanInputs, type StudentLoanResult } from '../../lib/studentloan'
import { useChartTheme } from './useChartTheme'
import ChartParentSize from './ChartParentSize'
import LineAreaChart, { type SeriesDef } from './LineAreaChart'
import { useMessages } from '../LanguageProvider'
import { m } from '../messages'

// Sample a (possibly sparse, possibly multi-point-per-year) balance series
// onto a shared annual x-axis: for each target year, take the LAST point at
// or before that year (so a same-year payoff drop — two points sharing a
// year, the balance falling to 0 — resolves to the post-payoff value, not the
// pre-payoff one). `null` before the series starts (shouldn't happen here
// since every strategy starts at current_year).
function sampleAtYears(series: BalancePoint[], years: number[]): (number | null)[] {
  return years.map((y) => {
    let val: number | null = null
    for (const p of series) {
      if (p.year <= y) val = p.balance_gbp
      else break
    }
    return val
  })
}

/** Balance-over-time (£) for the three strategies, write-off year marked.
 *  Ride-it-out reuses the engine's own series; pay-now and a later year are
 *  derived by re-running the pure `simulateStrategy` export with a lump month
 *  — no duplicate math, same contract the engine already exposes. */
export default function StudentLoanChart({
  inputs,
  result,
  later,
}: {
  inputs: StudentLoanInputs
  result: StudentLoanResult
  /** Paid off in one go a number of months from now. */
  later: { month: number; label: string } | null
}) {
  const theme = useChartTheme()

  const month = later?.month
  const { years, rideValues, laterValues } = useMemo(() => {
    const start = inputs.current_year
    const end = Math.max(start, result.writeoff_year)
    const yrs = Array.from({ length: end - start + 1 }, (_, i) => start + i)

    const laterSeries = month === undefined ? null : simulateStrategy(inputs, month, true).series

    return {
      years: yrs,
      rideValues: sampleAtYears(result.balance_series, yrs),
      laterValues: laterSeries ? sampleAtYears(laterSeries, yrs) : null,
    }
  }, [inputs, result, month])

  const t = useMessages(m).charts
  const series: SeriesDef[] = [
    { key: 'ride', label: t.studentRide, color: theme.accent, values: rideValues, area: true, strokeWidth: 2.5 },
  ]
  if (later && laterValues) {
    series.push({
      key: 'later',
      label: later.label,
      color: theme.warn,
      values: laterValues,
      dashed: true,
      strokeWidth: 2,
    })
  }

  return (
    <ChartParentSize>
      {({ width, height }) => (
        <LineAreaChart
          width={width}
          height={height}
          theme={theme}
          idPrefix="studentloan"
          xValues={years}
          series={series}
          marker={{ x: result.writeoff_year }}
          formatXAxis={(x) => String(x)}
          formatYAxis={(y) => (y ? '£' + Math.round(y / 1000) + 'k' : '£0')}
          formatXTooltip={t.year}
          formatYTooltip={(y) => '£' + Math.round(y).toLocaleString('sv-SE')}
          ariaLabel={t.studentAria}
        />
      )}
    </ChartParentSize>
  )
}
