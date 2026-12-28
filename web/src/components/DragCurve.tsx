import { useMemo, useRef } from 'react'
import ChartParentSize from './charts/ChartParentSize'

const HEIGHT = 250, FLOOR = HEIGHT - 28, EDGE = 14
/** Room for the amount to the right of the point. */
const LABEL = 84
/** Five points, 11 px from the middle. */
const STAR = 'M' + Array.from({ length: 10 }, (_, n) => {
  const angle = n * Math.PI / 5, far = n % 2 ? 4.9 : 11
  return `${(Math.sin(angle) * far).toFixed(2)} ${(-Math.cos(angle) * far).toFixed(2)}`
}).join('L') + 'Z'

interface Props {
  value: number
  /** Where the point is, while it glides to `value`. */
  drawn?: number
  min: number
  max: number
  /** How fine the point can be dragged, and one press on an arrow or a page key. */
  step: number
  arrow: number
  page: number
  /** How many straight pieces the line is drawn with. */
  pieces: number
  /** The amount at a value. Keep it the same function while the line is the same. */
  amount: (value: number) => number
  /** Draws the amount 0 as well, with the coloured part between it and the line. */
  zero?: boolean
  format: (amount: number) => string
  /** The values at the two ends. */
  ends: readonly [string, string]
  /** Something to compare with: a dashed line. With `beyond`, everything after it is hatched. */
  mark?: { at: number; text: string; beyond?: boolean }
  /** The best value: a star on the line. Dragged close to it, the point lands on it. */
  star?: { at: number; text: string }
  label: string
  valueText: string
  onChange: (value: number) => void
  /** A finger that turned out to scroll the page: gets the value from before. Without it `onChange` does. */
  onCancel?: (before: number) => void
}

/** An amount for every value, as a line with a point to drag. The point is a slider
 *  laid over the drawing, so that it works with the keyboard and by voice. */
export default function DragCurve({ value, drawn = value, min, max, step, arrow, page, pieces, amount, zero, format, ends, mark, star, label, valueText, onChange, onCancel = onChange }: Props) {
  const points = useMemo(() => Array.from({ length: pieces + 1 }, (_, n) => min + n * (max - min) / pieces), [min, max, pieces])
  const amounts = useMemo(() => points.map(amount), [points, amount])
  const before = useRef(value)
  const base = zero ? [0] : []
  const low = Math.min(...base, ...amounts), high = Math.max(...base, ...amounts), room = (high - low) * 0.12 || 1
  const inside = (one: number) => Math.min(max, Math.max(min, one))
  const at = inside(drawn)
  const y = (one: number) => HEIGHT - 40 - (one - low + room * 0.4) / (high - low + room * 1.4) * (HEIGHT - 74)
  const press = (by: number) => onChange(inside(Math.round((value + by) * 10) / 10))
  const drag = (next: number) => onChange(star && Math.abs(next - star.at) < step ? star.at : next)
  const onStar = star && at === star.at
  return (
    <div className="drag-curve">
      <ChartParentSize>
        {({ width }) => {
          const x = (one: number) => EDGE + (one - min) / (max - min) * (width - 2 * EDGE)
          const line = 'M' + points.map((one, n) => `${x(one).toFixed(1)} ${y(amounts[n]).toFixed(1)}`).join('L')
          const floor = zero ? y(0) : FLOOR
          const pointX = x(at), pointY = y(amount(at))
          const end = pointX > LABEL + 8
          // To the right of the point the line may climb through the amount, which then goes above it.
          const over = end ? pointY : y(amount(inside(at + LABEL / (width - 2 * EDGE) * (max - min)))) + 14
          // Where the line falls to the star, its name would lie on the line.
          const under = star && star.at > min && amount(inside(star.at - (max - min) / pieces / 2)) > amount(star.at) + (high - low) * 0.04
          // At the very bottom there are the ends' names, so it goes beside it.
          const beside = under && y(amount(star.at)) > FLOOR - 24
          const markX = mark && mark.at >= min && mark.at <= max ? x(mark.at) : null
          const markEnd = markX !== null && markX > width * 0.74
          return (
            <svg width={width} height={HEIGHT} aria-hidden="true">
              <path className="drag-area" d={`${line}L${x(max)} ${floor}L${x(min)} ${floor}Z`} />
              {mark?.beyond && markX !== null && (<>
                <defs><pattern id="drag-hatch" width="7" height="7" patternUnits="userSpaceOnUse" patternTransform="rotate(45)"><line className="drag-hatch" y2="7" /></pattern></defs>
                <rect className="drag-beyond" x={markX} y={6} width={Math.max(0, x(max) - markX)} height={FLOOR - 6} fill="url(#drag-hatch)" />
              </>)}
              <line className="drag-floor" x1={x(min)} x2={x(max)} y1={floor} y2={floor} />
              {mark && markX !== null && (<>
                <line className="drag-mark" x1={markX} x2={markX} y1={mark.beyond ? 6 : y(amount(mark.at))} y2={FLOOR} />
                <text className="drag-mark-text" x={markX + (markEnd ? -6 : 6)} y={FLOOR - (zero ? 2 : 8)} textAnchor={markEnd ? 'end' : 'start'}>{mark.text}</text>
              </>)}
              <path className="drag-line" d={line} pathLength="1" />
              {star && !onStar && star.at >= min && star.at <= max && (
                <g className="drag-star" transform={`translate(${x(star.at)} ${y(amount(star.at))})`}>
                  <path className="drag-star-shape" d={STAR} />
                  {Math.abs(x(star.at) - pointX) > LABEL + 12 && <text x={beside ? -18 : 0} y={beside ? -2 : under ? 27 : -17} textAnchor={beside ? 'end' : 'middle'}>{star.text}</text>}
                </g>
              )}
              <line className="drag-drop" x1={pointX} x2={pointX} y1={pointY} y2={floor} />
              <circle className="drag-halo" cx={pointX} cy={pointY} r="19" />
              <circle className="drag-point" cx={pointX} cy={pointY} r="10" />
              {onStar && <g transform={`translate(${pointX} ${pointY})`}><path className="drag-point-star" d={STAR} /></g>}
              <text className="drag-amount" x={end ? pointX + 4 : Math.max(EDGE, pointX - 4)} y={Math.max(18, Math.min(pointY, over) - 26)} textAnchor={end ? 'end' : 'start'}>{format(amount(at))}</text>
              <text x={x(min)} y={HEIGHT - 8}>{ends[0]}</text>
              <text x={x(max)} y={HEIGHT - 8} textAnchor="end">{ends[1]}</text>
            </svg>
          )
        }}
      </ChartParentSize>
      <input type="range" min={min} max={max} step={step} value={at} aria-label={label} aria-valuetext={valueText}
        onPointerDown={() => { before.current = value }} onPointerCancel={() => onCancel(before.current)}
        onChange={(event) => drag(Number(event.target.value))}
        onKeyDown={(event) => {
          const by = { ArrowUp: arrow, ArrowRight: arrow, ArrowDown: -arrow, ArrowLeft: -arrow, PageUp: page, PageDown: -page }[event.key]
          if (by) { event.preventDefault(); press(by) }
        }} />
    </div>
  )
}
