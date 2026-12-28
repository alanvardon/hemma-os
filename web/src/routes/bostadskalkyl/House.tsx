import { useId } from 'react'

const BASE = 176
/** The home, filled as far up as you own it. A dearer home is larger, and the
 *  chimney smokes more the more it costs to run. Said in words by `label`. */
export default function House({ price, own, drift, label }: { price: number; own: number; drift: number; label: string }) {
  const clip = useId()
  const size = 0.6 + 0.4 * Math.min(1, Math.max(0, (price - 1e6) / 9e6))
  const width = 190 * size, wall = 92 * size, roof = 62 * size
  const left = 160 - width / 2, eaves = BASE - wall
  const fill = BASE - Math.min(1, Math.max(0, own)) * (wall + roof)
  const outline = `M${left} ${BASE}L${left} ${eaves}L160 ${eaves - roof}L${left + width} ${eaves}L${left + width} ${BASE}Z`
  const chimney = 160 + width * 0.27
  const smoke = `${Math.max(2.4, 7 - drift / 1800).toFixed(1)}s`
  return (
    <svg className="bo-house" viewBox="0 0 320 190" role="img" aria-label={label}>
      <defs><clipPath id={clip}><path d={outline} /></clipPath></defs>
      <g className="bo-smoke" style={{ animationDuration: smoke }}>
        {[0, 1, 2].map((n) => <circle key={n} cx={chimney} cy={eaves - roof * 0.72} r="7" />)}
      </g>
      <rect x={chimney - 7} y={eaves - roof * 0.75} width="14" height={roof * 0.6} className="bo-chimney" />
      <g clipPath={`url(#${CSS.escape?.(clip) ?? clip})`}>
        <rect width="320" height="190" className="bo-lent" />
        <g className="bo-owned" style={{ transform: `translateY(${fill.toFixed(1)}px)` }}>
          <rect y="0" width="320" height="190" />
          <path className="bo-wave" d="M-80 0q20 -9 40 0t40 0t40 0t40 0t40 0t40 0t40 0t40 0t40 0t40 0V12H-80Z" />
        </g>
      </g>
      <path d={outline} className="bo-line" />
      <path className="bo-line is-thin" d={`M160 ${BASE}v${-36 * size}h${26 * size}v${36 * size}M${left + 24 * size} ${eaves + 20 * size}h${32 * size}v${28 * size}h${-32 * size}z`} />
      <line x1="20" x2="300" y1={BASE} y2={BASE} className="bo-line" />
    </svg>
  )
}
