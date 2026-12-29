import { useId } from 'react'
import { AreaClosed, LinePath } from '@visx/shape'
import { scaleLinear } from '@visx/scale'
import { curveMonotoneX } from '@visx/curve'

// Tiny trend line for the hub's wide bento cards (plan 30) — no axes, no
// tooltip; the figure next to it carries the meaning, so the SVG is
// aria-hidden. Colours come from CSS (.hub-spark-*) so they follow theme
// flips without a JS re-render. It draws itself in from the oldest month,
// with a soft wash under it and a dot on the latest month.

interface Props {
  values: number[]
  width?: number
  height?: number
}

export default function HubSparkline({ values, width = 120, height = 36 }: Props) {
  const id = useId()
  if (values.length < 2) return null
  const min = Math.min(...values)
  const max = Math.max(...values)
  const pad = (max - min) * 0.1 || 1
  // Room on the right for the dot on the latest month.
  const x = scaleLinear<number>({ domain: [0, values.length - 1], range: [1.5, width - 4] })
  const y = scaleLinear<number>({ domain: [min - pad, max + pad], range: [height - 3, 3] })
  const last = values.length - 1
  const wash = `${id}-wash`
  return (
    <svg className="hub-spark" width={width} height={height} aria-hidden="true">
      <defs>
        <linearGradient id={wash} x1="0" x2="0" y1="0" y2="1">
          <stop offset="0" className="hub-spark-wash-top" />
          <stop offset="1" className="hub-spark-wash-end" />
        </linearGradient>
      </defs>
      <AreaClosed<number>
        className="hub-spark-area"
        data={values}
        x={(_, i) => x(i)}
        y={(d) => y(d)}
        yScale={y}
        curve={curveMonotoneX}
        fill={`url(#${wash})`}
      />
      <LinePath<number>
        className="hub-spark-line"
        data={values}
        x={(_, i) => x(i)}
        y={(d) => y(d)}
        curve={curveMonotoneX}
        pathLength={1}
      />
      <circle className="hub-spark-dot" cx={x(last)} cy={y(values[last])} r="2.8" />
    </svg>
  )
}
