import type { CSSProperties } from 'react'
import { useSprung } from '../../components/useSprung'
import { COLOR } from './shared'

const COINS = 7
const PIVOT = 34, ARM = 104, MIDDLE = 170

export type Side = 'run' | 'now'

/** Letting it run on the left against paying now on the right. The dearer one sinks, more
 *  the bigger the difference is, and swings a little before it rests. The pan that is
 *  pointed at (`lit`) says what is in it: the lines of `tag`, which is given what one coin
 *  is worth. The amounts are also written under it, so the picture is hidden from readers. */
export default function Scale({ run, now, lit = null, tag }: {
  run: number
  now: number
  lit?: Side | null
  tag?: (side: Side, coin: number) => readonly [string, string, string]
}) {
  const most = Math.max(run, now), apart = most > 0 && Math.abs(now - run) >= 0.5 ? (now - run) / most : 0
  // Also a small difference can be seen.
  const turn = apart && Math.sign(apart) * (4 + 12 * Math.min(1, Math.abs(apart) * 2))
  // Swings once a little past where it goes, then rests.
  const turned = useSprung(turn, { from: 0, stiffness: 120, damping: 11 })

  const pan = (side: Side, x: number, cost: number, color: string) => (
    <g className={'sl-pan sl-hang' + (lit === side ? ' is-on' : '')} data-pile={side} style={{ transformOrigin: `${x}px ${PIVOT}px` }}>
      <rect className="sl-pan-hit" x={x - 48} y={PIVOT - 8} width="96" height={128 - PIVOT + 16} />
      <path className="sl-strings" d={`M${x} ${PIVOT}L${x - 37} 108M${x} ${PIVOT}L${x + 37} 108`} />
      {Array.from({ length: most > 0 ? Math.max(cost > 0 ? 1 : 0, Math.round(cost / most * COINS)) : 0 }, (_, n) => (
        <rect key={n} className="sl-coin" x={x - 21 + (n % 2)} y={101 - n * 7} width="42" height="7" rx="3.5" fill={color} style={{ '--n': n } as CSSProperties} />
      ))}
      <path className="sl-bowl" d={`M${x - 40} 108H${x + 40}Q${x + 30} 128 ${x} 128T${x - 40} 108Z`} />
      <circle className="sl-knot" cx={x} cy={PIVOT} r="3.5" />
    </g>
  )
  const lines = lit && tag ? tag(lit, most / COINS) : null
  const at = lit === 'run' ? MIDDLE - ARM : MIDDLE + ARM
  // Above a pan that sinks, and under one that rises, where there is room.
  const under = turn === 0 || (lit === 'run') === (turn > 0)
  const top = under ? 134 : PIVOT - 66
  return (
    <svg className={'sl-scale' + (lit ? ' is-lit' : '')} viewBox="0 0 340 178" aria-hidden="true" style={{ '--turn': `${turned.toFixed(2)}deg` } as CSSProperties}>
      <path className="sl-post" d={`M${MIDDLE} ${PIVOT}V168M${MIDDLE - 42} 170H${MIDDLE + 42}`} />
      <g className="sl-beam" style={{ transformOrigin: `${MIDDLE}px ${PIVOT}px` }}>
        <path className="sl-arm" d={`M${MIDDLE - ARM} ${PIVOT}Q${MIDDLE} ${PIVOT - 14} ${MIDDLE + ARM} ${PIVOT}`} />
        {pan('run', MIDDLE - ARM, run, COLOR.monthly)}
        {pan('now', MIDDLE + ARM, now, COLOR.lump)}
        {/* Over both pans, and hanging like them. */}
        {lines && lit && (
          <g className="sl-tag sl-hang" key={lit} style={{ transformOrigin: `${at}px ${PIVOT}px` }}>
            <rect x={at - 62} y={top} width="124" height="56" rx="8" />
            <path d={under ? `M${at - 6} ${top + 0.5}L${at} ${top - 6}L${at + 6} ${top + 0.5}` : `M${at - 6} ${top + 55.5}L${at} ${top + 62}L${at + 6} ${top + 55.5}`} />
            <text x={at} y={top + 20} className="sl-tag-sum">{lines[0]}</text>
            <text x={at} y={top + 36}>{lines[1]}</text>
            <text x={at} y={top + 50} className="sl-tag-coin">{lines[2]}</text>
          </g>
        )}
      </g>
      <circle className="sl-pivot" cx={MIDDLE} cy={PIVOT - 6} r="7" />
    </svg>
  )
}
