import { useMemo, useCallback, useId, useState, type ReactNode } from 'react'
import { Group } from '@visx/group'
import { scaleLinear } from '@visx/scale'
import { LinePath, AreaClosed, Line, Bar } from '@visx/shape'
import { AxisBottom, AxisLeft } from '@visx/axis'
import { GridRows } from '@visx/grid'
import { LinearGradient } from '@visx/gradient'
import { curveMonotoneX, curveStepAfter } from '@visx/curve'
import { localPoint } from '@visx/event'
import type { ChartTheme } from './useChartTheme'
import { useTweenedSeries, type TweenFrame } from './useTweenedSeries'

export interface SeriesDef {
  key: string
  label: string
  color: string
  values: (number | null)[] // aligned 1:1 with xValues
  area?: boolean // draw a gradient area under the line
  dashed?: boolean
  strokeWidth?: number
  /** The label also stands by the line, above it to the right or below it to the left. */
  directLabel?: 'above' | 'below'
}

interface Props {
  width: number
  height: number
  compact?: boolean
  theme: ChartTheme
  /** Unique per chart instance — namespaces the gradient defs. */
  idPrefix: string
  xValues: number[]
  series: SeriesDef[]
  yMin?: number
  /** Explicit x-domain [min, max]. Defaults to the data's first/last x. Pass an
   * animated window to zoom the timeline without slicing the data — the series
   * is clipped to the plot and the tooltip only picks points inside the window. */
  xDomain?: [number, number]
  /** 'step' draws a piecewise-constant step-after curve (e.g. a policy rate that only moves on change points) instead of the default smoothed monotone line. */
  curve?: 'monotone' | 'step'
  /** Max x-axis ticks — pass a width-derived count when x labels are wide enough to collide on narrow screens. */
  xTicks?: number
  /** Exact x tick positions — wins over xTicks. Use when d3's rounded picks mislabel (e.g. duplicate years on a timestamp scale). */
  xTickValues?: number[]
  marker?: { x: number; label?: string }
  formatXAxis?: (x: number) => string
  formatYAxis?: (y: number) => string
  formatXTooltip?: (x: number) => string
  formatYTooltip?: (y: number) => string
  ariaLabel: string
}

/** Where the reader is looking: a data index, and how the chart was reached
 * (a pointer gives a height to hang the readout at; the keyboard does not). */
interface Focus {
  index: number
  pointerY: number | null
}

export default function LineAreaChart({
  width,
  height,
  compact = false,
  theme,
  idPrefix,
  xValues,
  series,
  yMin = 0,
  xDomain,
  curve = 'monotone',
  xTicks,
  xTickValues,
  marker,
  formatXAxis = (x) => String(x),
  formatYAxis = (y) => String(y),
  formatXTooltip,
  formatYTooltip = (y) => Math.round(y).toLocaleString('sv-SE') + ' kr',
  ariaLabel,
}: Props) {
  const m = compact
    ? { top: 4, right: 4, bottom: 4, left: 4 }
    : { top: 16, right: 22, bottom: 38, left: 60 }
  const innerW = Math.max(0, width - m.left - m.right)
  const innerH = Math.max(0, height - m.top - m.bottom)

  const xMin = xDomain ? xDomain[0] : (xValues[0] ?? 0)
  const xMax = xDomain ? xDomain[1] : (xValues[xValues.length - 1] ?? 1)
  const clip = xDomain != null
  const uid = useId()
  const clipId = `${idPrefix}-plot`
  const readoutId = `${idPrefix}-${uid}-readout`

  // The figures as given; what is drawn glides towards them.
  const target = useMemo<TweenFrame>(() => {
    let max = 0
    for (const s of series) for (const v of s.values) if (v != null && v > max) max = v
    const raw = max * 1.06 || 1
    // Round the top of the scale before gliding to it, so the lines move
    // smoothly instead of jumping each time a rounder number is passed.
    const top = compact ? raw : scaleLinear<number>({ domain: [yMin, raw], nice: true }).domain()[1]
    return { yMax: top, values: series.map((s) => s.values) }
  }, [series, yMin, compact])
  const shown = useTweenedSeries(target)

  const xScale = useMemo(
    () => scaleLinear<number>({ domain: [xMin, xMax], range: [0, innerW] }),
    [xMin, xMax, innerW],
  )
  const yScale = useMemo(
    () => scaleLinear<number>({ domain: [yMin, shown.yMax], range: [innerH, 0] }),
    [yMin, shown.yMax, innerH],
  )
  const drawn = (si: number, i: number) => shown.values[si]?.[i] ?? null

  // Indices inside the visible window — the readout never lands off-screen.
  const visible = useMemo(() => {
    const out: number[] = []
    for (let i = 0; i < xValues.length; i++) if (xValues[i] >= xMin && xValues[i] <= xMax) out.push(i)
    return out
  }, [xValues, xMin, xMax])

  const [focus, setFocus] = useState<Focus | null>(null)
  const active = focus && focus.index < xValues.length && visible.includes(focus.index) ? focus : null

  const handlePointer = useCallback(
    (event: React.PointerEvent) => {
      const point = localPoint(event)
      if (!point || visible.length === 0) return
      const xVal = xScale.invert(point.x - m.left)
      let nearest = visible[0]
      for (const i of visible) if (Math.abs(xValues[i] - xVal) < Math.abs(xValues[nearest] - xVal)) nearest = i
      setFocus({ index: nearest, pointerY: point.y })
    },
    [xScale, xValues, visible, m.left],
  )

  const handleKey = useCallback(
    (event: React.KeyboardEvent) => {
      if (visible.length === 0) return
      const at = active ? visible.indexOf(active.index) : -1
      const page = Math.max(1, Math.round(visible.length / 10))
      const go: Record<string, number> = {
        ArrowRight: at < 0 ? 0 : at + 1,
        ArrowLeft: at < 0 ? visible.length - 1 : at - 1,
        PageUp: at + page,
        PageDown: at - page,
        Home: 0,
        End: visible.length - 1,
      }
      if (event.key === 'Escape') {
        setFocus(null)
        return
      }
      if (!(event.key in go)) return
      event.preventDefault()
      const next = Math.min(visible.length - 1, Math.max(0, go[event.key]))
      setFocus({ index: visible[next], pointerY: null })
    },
    [visible, active],
  )

  const curveFn = curve === 'step' ? curveStepAfter : curveMonotoneX

  if (width < 10) return null

  return (
    <div
      className={compact ? undefined : 'chart-scrub'}
      style={{ position: 'relative', width, height }}
      tabIndex={compact ? undefined : 0}
      aria-label={compact ? undefined : ariaLabel}
      aria-describedby={compact ? undefined : readoutId}
      onKeyDown={compact ? undefined : handleKey}
      onBlur={compact ? undefined : () => setFocus((f) => (f?.pointerY == null ? null : f))}
    >
      <svg width={width} height={height} role="img" aria-label={ariaLabel}>
        <Group left={m.left} top={m.top}>
          {!compact && (
            <GridRows scale={yScale} width={innerW} height={innerH} stroke={theme.grid} strokeWidth={1} strokeOpacity={0.6} numTicks={5} className="chart-crisp" />
          )}

          {clip && (
            <defs>
              <clipPath id={clipId}>
                <rect x={0} y={0} width={innerW} height={innerH} />
              </clipPath>
            </defs>
          )}

          {series.map((s) =>
            s.area ? (
              <LinearGradient
                key={`grad-${s.key}`}
                id={`${idPrefix}-${s.key}-grad`}
                from={s.color}
                to={s.color}
                fromOpacity={0.22}
                toOpacity={0}
              />
            ) : null,
          )}

          {/* Series clipped to the plot rect so a zoomed x-domain hides the
              out-of-window portion of the line/area (no-op without xDomain). */}
          <Group clipPath={clip ? `url(#${clipId})` : undefined}>
            <g className="chart-draw">
            {series.map((s, si) =>
              s.area ? (
                <AreaClosed<number>
                  key={`area-${s.key}`}
                  data={xValues}
                  x={(_, i) => xScale(xValues[i])}
                  y={(_, i) => yScale(drawn(si, i) ?? 0)}
                  yScale={yScale}
                  defined={(_, i) => drawn(si, i) != null}
                  curve={curveFn}
                  fill={`url(#${idPrefix}-${s.key}-grad)`}
                  stroke="transparent"
                  opacity={active ? 0.75 : 1}
                  style={{ transition: 'opacity 0.2s' }}
                />
              ) : null,
            )}

            {series.map((s, si) => (
              <LinePath<number>
                key={`line-${s.key}`}
                data={xValues}
                x={(_, i) => xScale(xValues[i])}
                y={(_, i) => yScale(drawn(si, i) ?? 0)}
                defined={(_, i) => drawn(si, i) != null}
                curve={curveFn}
                stroke={s.color}
                strokeWidth={s.strokeWidth ?? 2}
                strokeDasharray={s.dashed ? '6 4' : undefined}
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            ))}
            </g>
          </Group>

          {!compact && series.map((s, si) => {
            if (!s.directLabel) return null
            const last = s.values.findLastIndex((v) => v != null)
            // Neither where the lines start together nor where they end.
            const at = Math.round(last * (s.directLabel === 'above' ? 0.5 : 0.62))
            const x = xScale(xValues[at] ?? 0)
            const right = s.directLabel === 'above' || x < 64
            return last < 1 ? null : (
              <text key={`label-${s.key}`} x={x + (right ? 8 : -8)} y={yScale(drawn(si, at) ?? 0) + (s.directLabel === 'above' ? -8 : right ? -4 : 14)}
                textAnchor={right ? 'start' : 'end'} fill={s.color} fontSize={12.5} fontWeight={600} fontFamily="Inter" pointerEvents="none" aria-hidden="true">
                {s.label}
              </text>
            )
          })}

          {marker && (
            <Line
              from={{ x: xScale(marker.x), y: 0 }}
              to={{ x: xScale(marker.x), y: innerH }}
              stroke={theme.accent}
              strokeWidth={1.5}
              strokeDasharray="3 3"
              opacity={0.7}
            />
          )}

          {!compact && (
            <>
              <AxisLeft
                scale={yScale}
                numTicks={5}
                hideAxisLine
                hideTicks
                tickFormat={(v) => formatYAxis(Number(v))}
                tickLabelProps={() => ({ fill: theme.tick, fontSize: 11, fontFamily: 'Inter', textAnchor: 'end', dx: -6, dy: 3, style: { fontVariantNumeric: 'tabular-nums' } })}
              />
              <AxisBottom
                scale={xScale}
                top={innerH}
                numTicks={Math.min(xTicks ?? 8, xValues.length)}
                tickValues={xTickValues}
                stroke={theme.grid}
                tickStroke={theme.grid}
                tickLength={4}
                axisLineClassName="chart-crisp"
                tickClassName="chart-crisp"
                tickFormat={(v) => formatXAxis(Number(v))}
                tickLabelProps={() => ({ fill: theme.tick, fontSize: 11, fontFamily: 'Inter', textAnchor: 'middle', dy: 4, style: { fontVariantNumeric: 'tabular-nums' } })}
              />
            </>
          )}

          {/* Crosshair and points: one group moved as a whole, so it glides
              from point to point instead of blinking (full mode only). */}
          {!compact && active && (
            <g className="chart-focus" style={{ transform: `translateX(${xScale(xValues[active.index])}px)` }} pointerEvents="none">
              <line x1={0} x2={0} y1={0} y2={innerH} stroke={theme.inkMid} strokeWidth={1} opacity={0.55} />
              {series.map((s, si) => {
                const v = drawn(si, active.index)
                if (v == null) return null
                return (
                  <circle key={`dot-${s.key}`} className="chart-focus-dot" cx={0} cy={yScale(v)} r={4.5}
                    fill={s.color} stroke={theme.paperCard} strokeWidth={2} />
                )
              })}
            </g>
          )}

          {/* Pointer capture (full mode only). pan-y keeps the page scrolling
              on a phone while a sideways drag reads the chart. */}
          {!compact && (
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
          )}
        </Group>
      </svg>

      {!compact && active && (() => {
        const x = m.left + xScale(xValues[active.index])
        // Beside the crosshair, on the side with more room, so it never
        // covers the point being read.
        const flip = x > width / 2
        let topY = innerH
        series.forEach((_, si) => {
          const v = drawn(si, active.index)
          if (v != null) topY = Math.min(topY, yScale(v))
        })
        const y = active.pointerY ?? m.top + topY
        const top = Math.min(Math.max(y, 44), Math.max(44, height - 44))
        return (
          <div
            className="chart-tooltip chart-tooltip-side"
            aria-hidden="true"
            style={{ transform: `translate3d(${x + (flip ? -14 : 14)}px, ${top}px, 0) translate(${flip ? '-100%' : '0'}, -50%)` }}
          >
            <div className="chart-tooltip-title">
              {formatXTooltip ? formatXTooltip(xValues[active.index]) : xValues[active.index]}
            </div>
            {series.map((s) => {
              const v = s.values[active.index]
              if (v == null) return null
              return (
                <div key={`tt-${s.key}`} className="chart-tooltip-row">
                  <span className={s.dashed ? 'chart-tooltip-key dashed' : 'chart-tooltip-key'} style={{ color: s.color }} />
                  <span className="chart-tooltip-label">{s.label}</span>
                  <span className="chart-tooltip-val">{formatYTooltip(v)}</span>
                </div>
              )
            })}
          </div>
        )
      })()}

      {/* What the keyboard reader is on, read out — the same figures as the box above. */}
      {!compact && (
        <div id={readoutId} className="chart-readout" aria-live="polite">
          {active
            ? [formatXTooltip ? formatXTooltip(xValues[active.index]) : String(xValues[active.index]),
               ...series.flatMap((s) => (s.values[active.index] == null ? [] : [`${s.label} ${formatYTooltip(s.values[active.index] as number)}`]))].join(', ')
            : ''}
        </div>
      )}
    </div>
  )
}

export type { ReactNode }
