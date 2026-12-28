import type { CSSProperties } from 'react'
import { COLOR } from './shared'

const COINS = 7
const PIVOT = 34, ARM = 104, MIDDLE = 170

/** Letting it run on the left against paying now on the right. The dearer one sinks, more
 *  the bigger the difference is. Only a picture: the amounts are written under it. */
export default function Scale({ run, now }: { run: number; now: number }) {
  const most = Math.max(run, now), apart = most > 0 && Math.abs(now - run) >= 0.5 ? (now - run) / most : 0
  // Also a small difference can be seen.
  const turn = apart && Math.sign(apart) * (4 + 12 * Math.min(1, Math.abs(apart) * 2))
  const pan = (x: number, cost: number, color: string) => (
    <g className="sl-pan" style={{ transformOrigin: `${x}px ${PIVOT}px` }}>
      <path className="sl-strings" d={`M${x} ${PIVOT}L${x - 37} 108M${x} ${PIVOT}L${x + 37} 108`} />
      {Array.from({ length: most > 0 ? Math.max(cost > 0 ? 1 : 0, Math.round(cost / most * COINS)) : 0 }, (_, n) => (
        <rect key={n} className="sl-coin" x={x - 21 + (n % 2)} y={101 - n * 7} width="42" height="7" rx="3.5" fill={color} style={{ '--n': n } as CSSProperties} />
      ))}
      <path className="sl-bowl" d={`M${x - 40} 108H${x + 40}Q${x + 30} 128 ${x} 128T${x - 40} 108Z`} />
      <circle className="sl-knot" cx={x} cy={PIVOT} r="3.5" />
    </g>
  )
  return (
    <svg className="sl-scale" viewBox="0 0 340 178" aria-hidden="true" style={{ '--turn': `${turn.toFixed(2)}deg` } as CSSProperties}>
      <path className="sl-post" d={`M${MIDDLE} ${PIVOT}V168M${MIDDLE - 42} 170H${MIDDLE + 42}`} />
      <g className="sl-beam" style={{ transformOrigin: `${MIDDLE}px ${PIVOT}px` }}>
        <path className="sl-arm" d={`M${MIDDLE - ARM} ${PIVOT}Q${MIDDLE} ${PIVOT - 14} ${MIDDLE + ARM} ${PIVOT}`} />
        {pan(MIDDLE - ARM, run, COLOR.monthly)}
        {pan(MIDDLE + ARM, now, COLOR.lump)}
      </g>
      <circle className="sl-pivot" cx={MIDDLE} cy={PIVOT - 6} r="7" />
    </svg>
  )
}
