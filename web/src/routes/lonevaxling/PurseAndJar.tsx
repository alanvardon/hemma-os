import { useEffect, useId, useRef, useState } from 'react'
import { COINS, coinPart } from '../../lib/lonevaxling-view'
import { isCalm } from '../../lib/page-motion'

const ROW = 5, SIZE = 25, LEFT = 306, FLOOR = 262
/** One coin at most this often while a slider is dragged, and this many in the air. */
const EVERY = 90, MOST = 9

/** The ten a coin is worth, seen from the front. */
const Coin = ({ x, y, turn = 0 }: { x: number; y: number; turn?: number }) => (<>
  <circle className="lv-coin-edge" cx={x} cy={y} r="12" />
  <circle className="lv-coin-face" cx={x} cy={y} r="9.2" />
  <text x={x} y={y + 3.4} textAnchor="middle" transform={`rotate(${turn} ${x} ${y})`}>10</text>
</>)
/** Coins that have fallen lie as they landed. */
const turnOf = (n: number) => (n * 47) % 61 - 30

/**
 * 100 kr leave the purse, and the jar shows what they become: a coin for every 10 kr.
 * The coins up to the line are as much as was given up, those above it are the gain.
 * `amount` is what is swapped: more of it sends coins over, less brings them back.
 */
export default function PurseAndJar({ leverage, amount, empty }: {
  leverage: number
  amount: number
  /** Nothing is given up, so nothing is missing from the jar either. */
  empty: boolean
}) {
  const id = useId()
  // The coins fall one after the other when the drawing is first seen.
  const drawing = useRef<SVGSVGElement>(null)
  const [calm] = useState(isCalm)
  const [seen, setSeen] = useState(() => calm || typeof IntersectionObserver === 'undefined')
  const [settled, setSettled] = useState(calm)
  useEffect(() => {
    if (seen) return
    const watch = new IntersectionObserver(([entry]) => { if (entry.isIntersecting) setSeen(true) }, { threshold: 0.3 })
    watch.observe(drawing.current!)
    return () => watch.disconnect()
  }, [seen])
  useEffect(() => {
    if (!seen || settled) return
    const wait = setTimeout(() => setSettled(true), 2400)
    return () => clearTimeout(wait)
  }, [seen, settled])

  const [flying, setFlying] = useState<{ n: number; back: boolean }[]>([])
  const last = useRef({ amount, time: 0, n: 0 })
  useEffect(() => {
    const from = last.current
    if (from.amount === amount) return
    const back = amount < from.amount, now = performance.now()
    from.amount = amount
    if (calm || now - from.time < EVERY) return
    from.time = now
    const one = { n: ++from.n, back }
    setFlying((all) => (all.length < MOST ? [...all, one] : all))
  }, [amount, calm])

  const parts = Array.from({ length: COINS }, (_, n) => coinPart(leverage, n))
  const lineY = FLOOR - 4 - 2 * SIZE
  return (
    <svg ref={drawing} className={'lv-scene' + (seen ? '' : ' is-waiting') + (settled ? ' is-settled' : '')} viewBox="0 32 480 238" aria-hidden="true">
      <defs>
        <clipPath id={id + 'jar'}><path d={`M${LEFT - 4} -40h${ROW * SIZE + 8}V${FLOOR - 12}q0 10 -10 10h${-(ROW * SIZE - 12)}q-10 0 -10 -10Z`} /></clipPath>
      </defs>
      <circle className="lv-sun" cx={LEFT + 62} cy="140" r="104" />
      <path className="lv-table" d="M10 266H470" pathLength="1" />

      {/* The purse, open. The coins look out behind its front. */}
      <g className="lv-purse">
        <path className="lv-purse-back" d="M40 164Q42 118 104 118T168 164Q104 190 40 164Z" />
        <g className="lv-peek"><Coin x={74} y={149} turn={-24} /><Coin x={133} y={148} turn={19} /><Coin x={103} y={139} turn={-8} /></g>
        <path className="lv-purse-front" d="M36 166Q14 262 58 262H150Q194 262 172 166Q104 186 36 166Z" />
        <path className="lv-purse-fold" d="M66 184q-6 30 0 54M142 184q6 30 0 54M104 190v36" />
        <path className="lv-purse-seam" d="M34 236Q104 258 174 236" />
        <path className="lv-purse-rim" d="M34 165Q104 186 174 165" />
        <circle className="lv-purse-clasp" cx="96" cy="180" r="6" /><circle className="lv-purse-clasp" cx="112" cy="180" r="6" />
      </g>

      {/* The jar. A part of a coin is filled from below. */}
      <path className="lv-glass" d={`M${LEFT - 6} 66V${FLOOR - 12}q0 14 14 14h${ROW * SIZE - 16}q14 0 14 -14V66`} />
      <g clipPath={`url(#${id}jar)`}>
        {parts.map((part, n) => {
          const x = LEFT + SIZE / 2 + (n % ROW) * SIZE, y = FLOOR - 4 - SIZE / 2 - Math.floor(n / ROW) * SIZE
          // Only the last coin is a part of one.
          const cut = part > 0 && part < 1
          return (
            <g key={n} className={'lv-drop' + (part > 0 ? ' is-in' : '') + (n >= 10 ? ' is-gain' : '')} style={{ transitionDelay: settled ? undefined : `${n * 65}ms` }}>
              {cut && <clipPath id={id + n}><rect x={x - 13} y={y + 12.5 - 25 * part} width="26" height={25 * part} /></clipPath>}
              {cut && <circle className="lv-coin-rest" cx={x} cy={y} r="11.5" />}
              <g clipPath={cut ? `url(#${id}${n})` : undefined}><Coin x={x} y={y} turn={turnOf(n)} /></g>
            </g>
          )
        })}
      </g>
      {!empty && parts.slice(0, 10).map((part, n) => part < 1 && (
        <circle key={n} className="lv-coin-gone" cx={LEFT + SIZE / 2 + (n % ROW) * SIZE} cy={FLOOR - 4 - SIZE / 2 - Math.floor(n / ROW) * SIZE} r="11.5" />
      ))}
      <ellipse className="lv-glass-rim" cx={LEFT + ROW * SIZE / 2} cy="66" rx={ROW * SIZE / 2 + 6} ry="7" />
      <path className="lv-glass-shine" d={`M${LEFT + 5} 92V${FLOOR - 60}`} />
      <path className="lv-level" d={`M${LEFT - 14} ${lineY}H${LEFT + ROW * SIZE + 14}`} />
      <text className="lv-level-text" x={LEFT - 18} y={lineY + 4} textAnchor="end">100 kr</text>

      {!calm && seen && [{ n: 0, back: false }, ...flying].map(({ n, back }) => (
        <g key={n} className={'lv-fly' + (back ? ' is-back' : '') + (n ? '' : ' is-idle')}
          onAnimationEnd={(event) => { if (n && event.target === event.currentTarget) setFlying((all) => all.filter((one) => one.n !== n)) }}>
          <g><g><Coin x={0} y={0} /></g></g>
        </g>
      ))}
    </svg>
  )
}
