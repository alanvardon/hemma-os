import { useCallback, useId, useMemo, useState } from 'react'
import { Group } from '@visx/group'
import { scaleLinear } from '@visx/scale'
import { Area, LinePath, Bar } from '@visx/shape'
import { AxisBottom, AxisLeft } from '@visx/axis'
import { GridRows } from '@visx/grid'
import { curveMonotoneX } from '@visx/curve'
import { localPoint } from '@visx/event'
import { ParentSize } from '@visx/responsive'
import { useChartTokens } from './useChartTheme'
import { useTweenedSeries, type TweenFrame } from './useTweenedSeries'
import { useSideTip } from './useSideTip'
import { useMessages } from '../LanguageProvider'
import { m as msgs } from '../messages'
import { pct } from '../../lib/format'
import { ownedShare } from '../../lib/mortgage'

// My equity (bottom) → partner's equity → the bank (top), so the upper edge
// traces the property value. Read like the line charts: the bands glide to new
// figures, a finger, the mouse or the arrow keys move a crosshair, and a box
// beside it lists the three bands, what the home is worth and how much of it
// is yours. Pointing at a name in the legend brings its band forward.

export interface EquityPoint {
  label: string
  mine: number
  partner: number
  bank: number
}

type BandKey = 'mine' | 'partner' | 'bank'
interface SeriesMeta {
  key: BandKey
  label: string
  color: string
}

export default function EquityStackChart({
  data,
  mineLabel,
  partnerLabel,
  bankLabel,
  formatMoney,
}: {
  data: EquityPoint[]
  mineLabel: string
  partnerLabel: string
  bankLabel: string
  formatMoney: (n: number) => string
}) {
  const theme = useBkChartTheme()
  const [lit, setLit] = useState<BandKey | null>(null)
  const series: SeriesMeta[] = [
    { key: 'mine', label: mineLabel, color: theme.mine },
    { key: 'partner', label: partnerLabel, color: theme.partner },
    { key: 'bank', label: bankLabel, color: theme.bank },
  ]
  return (
    <div className="bk-chart">
      {/* Only for the mouse: the same figures are in the box and the readout. */}
      <div className="bk-chart-legend" onPointerLeave={() => setLit(null)}>
        {series.map((s) => (
          <span className={'bk-chart-key' + (lit && lit !== s.key ? ' is-back' : '')} key={s.key}
            onPointerEnter={(event) => { if (event.pointerType === 'mouse') setLit(s.key) }}>
            <span className="bk-chart-swatch" style={{ background: s.color }} />
            {s.label}
          </span>
        ))}
      </div>
      <div className="bk-chart-canvas">
        <ParentSize>
          {({ width, height }) => (
            <StackSvg width={width} height={height} data={data} series={series} theme={theme} formatMoney={formatMoney} lit={lit} />
          )}
        </ParentSize>
      </div>
    </div>
  )
}

/** Where the reader is: a month, and how it was reached (a pointer gives a height). */
interface Focus {
  index: number
  pointerY: number | null
}

function StackSvg({
  width,
  height,
  data,
  series,
  theme,
  formatMoney,
  lit,
}: {
  width: number
  height: number
  data: EquityPoint[]
  series: SeriesMeta[]
  theme: BkChartTheme
  formatMoney: (n: number) => string
  lit: BandKey | null
}) {
  const t = useMessages(msgs).charts
  // The right side has room for half of the last month's name.
  const m = { top: 12, right: 44, bottom: 34, left: 56 }
  const innerW = Math.max(0, width - m.left - m.right)
  const innerH = Math.max(0, height - m.top - m.bottom)
  const n = data.length
  const readoutId = useId() + '-readout'

  // The top edge of each band, stacked; what is drawn glides towards them.
  const target = useMemo<TweenFrame>(() => {
    const mine = data.map((d) => Math.max(0, d.mine))
    const partner = data.map((d, i) => mine[i] + Math.max(0, d.partner))
    const bank = data.map((d, i) => partner[i] + Math.max(0, d.bank))
    const raw = (Math.max(0, ...bank) || 1) * 1.06
    return { yMax: scaleLinear<number>({ domain: [0, raw], nice: true }).domain()[1], values: [mine, partner, bank] }
  }, [data])
  const shown = useTweenedSeries(target)
  const tip = useSideTip()
  const top = (band: number, i: number) => shown.values[band]?.[i] ?? 0
  const bottom = (band: number, i: number) => (band === 0 ? 0 : top(band - 1, i))

  const xScale = useMemo(
    () => scaleLinear<number>({ domain: [0, Math.max(1, n - 1)], range: [0, innerW] }),
    [n, innerW],
  )
  const yScale = useMemo(
    () => scaleLinear<number>({ domain: [0, shown.yMax], range: [innerH, 0] }),
    [shown.yMax, innerH],
  )

  const [focus, setFocus] = useState<Focus | null>(null)
  const active = focus && focus.index < n ? focus : null

  const handlePointer = useCallback(
    (event: React.PointerEvent) => {
      const point = localPoint(event)
      if (!point || n === 0) return
      const index = Math.max(0, Math.min(n - 1, Math.round(xScale.invert(point.x - m.left))))
      setFocus({ index, pointerY: point.y })
    },
    [xScale, n, m.left],
  )

  const handleKey = useCallback(
    (event: React.KeyboardEvent) => {
      if (n === 0) return
      const at = active ? active.index : -1
      const page = Math.max(1, Math.round(n / 10))
      const go: Record<string, number> = {
        ArrowRight: at < 0 ? 0 : at + 1,
        ArrowLeft: at < 0 ? n - 1 : at - 1,
        PageUp: at + page,
        PageDown: at - page,
        Home: 0,
        End: n - 1,
      }
      if (event.key === 'Escape') {
        setFocus(null)
        return
      }
      if (!(event.key in go)) return
      event.preventDefault()
      setFocus({ index: Math.min(n - 1, Math.max(0, go[event.key])), pointerY: null })
    },
    [n, active],
  )

  if (width < 10) return null

  const rows = (index: number) => {
    const point = data[index]
    const share = ownedShare(point)
    return {
      label: point.label,
      bands: series.map((s) => ({ ...s, value: Math.max(0, point[s.key]) })),
      total: Math.max(0, point.mine) + Math.max(0, point.partner) + Math.max(0, point.bank),
      share: share == null ? null : pct(share * 100, share < 0.1 ? 1 : 0),
    }
  }
  const fade = (key: BandKey) => (lit && lit !== key ? 0.35 : 1)

  return (
    <div
      className="chart-scrub"
      style={{ position: 'relative', width, height }}
      tabIndex={0}
      aria-label={t.equityStackAria}
      aria-describedby={readoutId}
      onKeyDown={handleKey}
      onBlur={() => setFocus((f) => (f?.pointerY == null ? null : f))}
    >
      <svg width={width} height={height} role="img" aria-label={t.equityStackAria}>
        <Group left={m.left} top={m.top}>
          <GridRows scale={yScale} width={innerW} height={innerH} stroke={theme.grid} strokeWidth={1} strokeOpacity={0.6} numTicks={5} className="chart-crisp" />

          <g className="chart-draw">
            {series.map((s, band) => (
              <Area<EquityPoint>
                key={`a-${s.key}`}
                data={data}
                x={(_, i) => xScale(i)}
                y0={(_, i) => yScale(bottom(band, i))}
                y1={(_, i) => yScale(top(band, i))}
                curve={curveMonotoneX}
                fill={s.color}
                fillOpacity={lit === s.key ? 0.5 : active ? 0.24 : 0.3}
                opacity={fade(s.key)}
                stroke="transparent"
                style={{ transition: 'opacity 0.2s, fill-opacity 0.2s' }}
              />
            ))}
            {series.map((s, band) => (
              <LinePath<EquityPoint>
                key={`l-${s.key}`}
                data={data}
                x={(_, i) => xScale(i)}
                y={(_, i) => yScale(top(band, i))}
                curve={curveMonotoneX}
                stroke={s.color}
                strokeWidth={lit === s.key ? 2.4 : 1.6}
                strokeLinecap="round"
                opacity={fade(s.key)}
                style={{ transition: 'opacity 0.2s' }}
              />
            ))}
          </g>

          <AxisLeft
            scale={yScale}
            numTicks={5}
            hideAxisLine
            hideTicks
            tickFormat={(v) => Math.round(Number(v) / 1000) + 'k'}
            tickLabelProps={() => ({ fill: theme.tick, fontSize: 11, fontFamily: 'Inter', textAnchor: 'end', dx: -6, dy: 3, style: { fontVariantNumeric: 'tabular-nums' } })}
          />
          <AxisBottom
            scale={xScale}
            top={innerH}
            numTicks={Math.min(8, n, Math.max(2, Math.floor(innerW / 95)))}
            stroke={theme.grid}
            tickStroke={theme.grid}
            tickLength={4}
            axisLineClassName="chart-crisp"
            tickClassName="chart-crisp"
            tickFormat={(v) => data[Math.round(Number(v))]?.label ?? ''}
            tickLabelProps={() => ({ fill: theme.tick, fontSize: 11, fontFamily: 'Inter', textAnchor: 'middle', dy: 4 })}
          />

          {/* Crosshair and points, moved as one so they glide from month to month. */}
          {active && (
            <g className="chart-focus" style={{ transform: `translateX(${xScale(active.index)}px)` }} pointerEvents="none">
              <line x1={0} x2={0} y1={0} y2={innerH} stroke={theme.inkMid} strokeWidth={1} opacity={0.55} />
              {series.map((s, band) => (
                <circle key={`d-${s.key}`} className="chart-focus-dot" cx={0} cy={yScale(top(band, active.index))} r={4}
                  fill={s.color} stroke={theme.paperCard} strokeWidth={2} />
              ))}
            </g>
          )}

          {/* pan-y keeps the page scrolling on a phone while a sideways drag reads the chart. */}
          <Bar
            x={0}
            y={0}
            width={innerW}
            height={innerH}
            fill="transparent"
            style={{ touchAction: 'pan-y', cursor: 'crosshair' }}
            onPointerDown={handlePointer}
            onPointerMove={handlePointer}
            onPointerLeave={(e) => { if (e.pointerType === 'mouse') setFocus(null) }}
            onPointerCancel={() => setFocus(null)}
          />
        </Group>
      </svg>

      {active && (() => {
        const x = m.left + xScale(active.index)
        const y = active.pointerY ?? m.top + yScale(top(2, active.index))
        const at = Math.min(Math.max(y, 60), Math.max(60, height - 60))
        const row = rows(active.index)
        return (
          <div
            className="chart-tooltip chart-tooltip-side"
            aria-hidden="true"
            ref={tip.ref}
            style={tip.place(x, at, width)}
          >
            <div className="chart-tooltip-title">{row.label}</div>
            {[...row.bands].reverse().map((s) => (
              <div key={s.key} className="chart-tooltip-row">
                <span className="chart-tooltip-swatch" style={{ background: s.color }} />
                <span className="chart-tooltip-label">{s.label}</span>
                <span className="chart-tooltip-val">{formatMoney(s.value)}</span>
              </div>
            ))}
            <div className="chart-tooltip-row chart-tooltip-total">
              <span className="chart-tooltip-swatch" style={{ background: 'transparent' }} />
              <span className="chart-tooltip-label">{t.equityStackTotal}</span>
              <span className="chart-tooltip-val">{formatMoney(row.total)}</span>
            </div>
            {row.share && (
              <div className="chart-tooltip-row">
                <span className="chart-tooltip-swatch" style={{ background: 'transparent' }} />
                <span className="chart-tooltip-label">{t.equityStackOwned}</span>
                <span className="chart-tooltip-val">{row.share}</span>
              </div>
            )}
          </div>
        )
      })()}

      {/* What the keyboard reader is on, read out: the same figures as the box. */}
      <div id={readoutId} className="chart-readout" aria-live="polite">
        {active
          ? (() => {
              const row = rows(active.index)
              return [row.label, ...row.bands.map((s) => `${s.label} ${formatMoney(s.value)}`),
                `${t.equityStackTotal} ${formatMoney(row.total)}`, ...(row.share ? [`${t.equityStackOwned} ${row.share}`] : [])].join(', ')
            })()
          : ''}
      </div>
    </div>
  )
}

type BkChartTheme = Record<keyof typeof BK_TOKENS, string>

// The --chart-* tokens live on the `.bk-root` scope, not :root.
const BK_TOKENS = {
  grid: '--rule',
  tick: '--ink-soft',
  inkMid: '--ink-mid',
  paperCard: '--paper-card',
  mine: '--chart-mine',
  partner: '--chart-partner',
  bank: '--chart-bank',
}

const BK_FALLBACKS: BkChartTheme = {
  grid: '#e7e2d9',
  tick: '#8a8175',
  inkMid: '#5b5347',
  paperCard: '#ffffff',
  mine: '#156236',
  partner: '#479b57',
  bank: '#d5c5ac',
}

function useBkChartTheme(): BkChartTheme {
  return useChartTokens(BK_TOKENS, { scope: '.bk-root', fallback: BK_FALLBACKS })
}
