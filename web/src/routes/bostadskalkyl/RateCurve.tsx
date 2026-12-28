import { useMemo } from 'react'
import ChartParentSize from '../../components/charts/ChartParentSize'
import { kr, pct } from './shared'

export const RATE_MIN = 0.5
export const RATE_MAX = 12
const HEIGHT = 250, FLOOR = HEIGHT - 28, EDGE = 14
const POINTS = Array.from({ length: 47 }, (_, n) => RATE_MIN + n * 0.25)

/** What the home costs at every interest rate, with a point to drag. The point is a
 *  slider laid over the drawing, so that it works with the keyboard and by voice. */
export default function RateCurve({ rate, now, cost, label, valueText, nowText, onRate }: {
  rate: number
  /** The rate the home is worked out with. */
  now: number
  cost: (rate: number) => number
  label: string
  valueText: string
  nowText: string
  onRate: (rate: number) => void
}) {
  const costs = useMemo(() => POINTS.map(cost), [cost])
  const low = Math.min(...costs), high = Math.max(...costs), room = (high - low) * 0.12 || 1
  const at = Math.min(RATE_MAX, Math.max(RATE_MIN, rate))
  const y = (amount: number) => HEIGHT - 40 - (amount - low + room * 0.4) / (high - low + room * 1.4) * (HEIGHT - 74)
  const step = (by: number) => onRate(Math.min(RATE_MAX, Math.max(RATE_MIN, Math.round((at + by) * 10) / 10)))
  return (
    <div className="bo-curve">
      <ChartParentSize>
        {({ width }) => {
          const x = (one: number) => EDGE + (one - RATE_MIN) / (RATE_MAX - RATE_MIN) * (width - 2 * EDGE)
          const line = 'M' + POINTS.map((one, n) => `${x(one).toFixed(1)} ${y(costs[n]).toFixed(1)}`).join('L')
          const pointX = x(at), pointY = y(cost(at))
          const end = pointX > 92
          // To the right of the point the line climbs through the amount, which then goes above it.
          const over = end ? pointY : y(cost(Math.min(RATE_MAX, at + 84 / (width - 2 * EDGE) * (RATE_MAX - RATE_MIN)))) + 14
          const nowInside = now >= RATE_MIN && now <= RATE_MAX
          return (
            <svg width={width} height={HEIGHT} aria-hidden="true">
              <path className="bo-area" d={`${line}L${x(RATE_MAX)} ${FLOOR}L${x(RATE_MIN)} ${FLOOR}Z`} />
              <line className="bo-floor" x1={x(RATE_MIN)} x2={x(RATE_MAX)} y1={FLOOR} y2={FLOOR} />
              {nowInside && <line className="bo-now" x1={x(now)} x2={x(now)} y1={y(cost(now))} y2={FLOOR} />}
              {nowInside && <text className="bo-now-text" x={x(now) + (now > 9 ? -6 : 6)} y={FLOOR - 8} textAnchor={now > 9 ? 'end' : 'start'}>{nowText}</text>}
              <path className="bo-drawn" d={line} pathLength="1" />
              <line className="bo-drop" x1={pointX} x2={pointX} y1={pointY} y2={FLOOR} />
              <circle className="bo-halo" cx={pointX} cy={pointY} r="19" />
              <circle className="bo-point" cx={pointX} cy={pointY} r="10" />
              <text className="bo-point-text" x={end ? pointX + 4 : Math.max(EDGE, pointX - 4)} y={Math.max(18, Math.min(pointY, over) - 26)} textAnchor={end ? 'end' : 'start'}>{kr(cost(at))}</text>
              <text x={x(RATE_MIN)} y={HEIGHT - 8}>{pct(RATE_MIN)}</text>
              <text x={x(RATE_MAX)} y={HEIGHT - 8} textAnchor="end">{pct(RATE_MAX)}</text>
            </svg>
          )
        }}
      </ChartParentSize>
      <input type="range" min={RATE_MIN} max={RATE_MAX} step={0.01} value={at} aria-label={label} aria-valuetext={valueText}
        onChange={(event) => onRate(Number(event.target.value))}
        onKeyDown={(event) => {
          const by = { ArrowUp: 0.1, ArrowRight: 0.1, ArrowDown: -0.1, ArrowLeft: -0.1, PageUp: 1, PageDown: -1 }[event.key]
          if (by) { event.preventDefault(); step(by) }
        }} />
    </div>
  )
}
