import { useEffect, useMemo, useRef, useState, type PointerEvent, type ReactNode } from 'react'
import { Leaf, Snowflake, Sprout, Sun, type LucideIcon } from 'lucide-react'
import Icon from '../../components/Icon'
import { useLang } from '../../components/LanguageProvider'
import { useGlide } from '../../components/useGlide'
import { monthsInto, nearestDot, seasonAt, type RingDot, type Season } from '../../lib/huskalendern-view'
import { iconOf, shortMonth } from './shared'

const C = 210, R = 158, HAND = 17
const SEASON: Record<Season, LucideIcon> = { winter: Snowflake, spring: Sprout, summer: Sun, autumn: Leaf }
/** A place on the ring, in months from January. */
const place = (months: number, radius = R) => {
  const angle = months / 12 * Math.PI * 2 - Math.PI / 2
  return [C + Math.cos(angle) * radius, C + Math.sin(angle) * radius] as const
}
const text = (point: readonly [number, number]) => point.map((n) => n.toFixed(1)).join(' ')
/** A label by a dot near the edge of a narrow screen moves in until all of it shows,
 *  and down below the dot, so that it doesn't cover it. */
const onScreen = (label: HTMLElement | null) => {
  if (!label) return
  const box = label.getBoundingClientRect(), room = document.documentElement.clientWidth
  const by = box.left < 8 ? 8 - box.left : box.right > room - 8 ? room - 8 - box.right : 0
  if (!by) return
  label.style.marginLeft = `${Math.round(by)}px`
  label.style.marginTop = `${Math.round(box.height / 2 + 18)}px`
}

/** The year as a ring, and a hand that sweeps from today to what is chosen. The same
 *  things are in the lists beside it: this is for the eye, a finger and the mouse.
 *  A dot the mouse is over, or whose row in the lists is pointed at, stands out and
 *  says what it is beside it, without being chosen. */
export default function Ring({ dots, at, today, onChoose, near = null, label, children }: {
  dots: readonly RingDot[]
  /** The one that is chosen. */
  at: RingDot | null
  today: string
  onChoose: (dot: RingDot) => void
  /** The id of one pointed at in the lists. */
  near?: string | null
  /** What a dot that is pointed at says: its name, and how far off it is. */
  label: (dot: RingDot) => { title: string; due: string }
  /** What stands inside the ring. */
  children: ReactNode
}) {
  const { lang } = useLang()
  const start = monthsInto(today)
  const months = useMemo(() => Array.from({ length: 12 }, (_, month) => shortMonth(month, lang)), [lang])

  // It starts at today, so that it sweeps the first time too.
  const [begun, setBegun] = useState(false)
  useEffect(() => setBegun(true), [])
  const goal = begun && at ? at.at : 0
  const [sweep, setSweep] = useState({ goal, n: 0 })
  if (sweep.goal !== goal) setSweep({ goal, n: sweep.n + 1 })
  const hand = useGlide(sweep.goal, sweep.n)
  const [x, y] = place(start + hand)
  const season = seasonAt((start + hand) % 12)

  const [over, setOver] = useState<string | null>(null)
  const peek = over ?? near
  const shown = peek && peek !== at?.one.id ? dots.find((dot) => dot.one.id === peek) ?? null : null

  const box = useRef<SVGSVGElement>(null)
  const dragging = useRef(false)
  const choose = (event: PointerEvent, near: number) => {
    const frame = box.current!.getBoundingClientRect()
    const dx = (event.clientX - frame.left) / frame.width * 420 - C, dy = (event.clientY - frame.top) / frame.height * 420 - C
    if (Math.abs(Math.hypot(dx, dy) - R) > near) return false
    const months = (Math.atan2(dy, dx) / Math.PI * 6 + 3 + 24 - start) % 12
    const dot = nearestDot(dots, months)
    if (dot && dot.one.id !== at?.one.id) onChoose(dot)
    return true
  }

  return (
    <div className="hk-ring">
      <svg ref={box} viewBox="0 0 420 420" aria-hidden="true"
        onPointerDown={(event) => { if (choose(event, 34)) { dragging.current = true; event.currentTarget.setPointerCapture?.(event.pointerId) } }}
        onPointerMove={(event) => { if (dragging.current) choose(event, 400) }}
        onPointerUp={() => { dragging.current = false }} onPointerCancel={() => { dragging.current = false }}>
        <circle className="hk-ring-band" cx={C} cy={C} r={R} />
        {months.map((name, month) => {
          const [tx, ty] = place(month + 0.5, R + 31)
          return (
            <g key={month}>
              <path className="hk-ring-tick" d={`M${text(place(month, R - 9))}L${text(place(month, R + 9))}`} />
              <text x={tx.toFixed(1)} y={(ty + 4).toFixed(1)} textAnchor="middle" className={Math.floor((start + hand) % 12) === month ? 'is-now' : undefined}>{name}</text>
            </g>
          )
        })}
        {hand > 0.01 && <path className={'hk-ring-arc is-' + (at?.one.kind ?? 'job')} d={`M${text(place(start))}A${R} ${R} 0 ${hand > 6 ? 1 : 0} 1 ${text([x, y])}`} />}
        {dots.map((dot, i) => {
          const [dx, dy] = place(start + dot.at)
          return (
            <g key={dot.one.id} className={`hk-ring-dot is-${dot.one.kind} is-${dot.one.status}` + (dot.one.id === peek ? ' is-peek' : '')} style={{ animationDelay: `${0.25 + i * 0.06}s` }}
              onPointerEnter={(event) => { if (event.pointerType === 'mouse') setOver(dot.one.id) }}
              onPointerLeave={(event) => { if (event.pointerType === 'mouse') setOver((id) => (id === dot.one.id ? null : id)) }}>
              {dot.one.status === 'overdue' && <circle className="hk-ring-late" cx={dx} cy={dy} r="9" />}
              <circle cx={dx} cy={dy} r="9" />
            </g>
          )
        })}
        <circle className="hk-ring-today" cx={place(start)[0]} cy={place(start)[1]} r="6" />
        {at && hand > 0.01 && (
          <g className={'hk-ring-hand is-' + at.one.kind} transform={`translate(${x.toFixed(1)} ${y.toFixed(1)})`}>
            <circle r={HAND} />
            <g transform="translate(-9 -9)"><Icon icon={iconOf(at.one.item)} size={18} /></g>
          </g>
        )}
      </svg>
      {shown && (() => {
        const turn = (start + shown.at) / 12 * Math.PI * 2 - Math.PI / 2
        const [lx, ly] = place(start + shown.at, R + 24)
        const { title, due } = label(shown)
        // Out from the dot, away from the middle, whichever side of the ring it is on.
        return (
          <div key={shown.one.id} ref={onScreen} className={'hk-ring-peek is-' + shown.one.kind} aria-hidden="true"
            style={{ left: `${lx / 4.2}%`, top: `${ly / 4.2}%`, translate: `${(-50 + Math.cos(turn) * 50).toFixed(1)}% ${(-50 + Math.sin(turn) * 50).toFixed(1)}%` }}>
            <b>{title}</b><small>{due}</small>
          </div>
        )
      })()}
      <div className="hk-ring-middle">
        <span key={season} className={'hk-season is-' + season} aria-hidden="true"><Icon icon={SEASON[season]} size={26} /></span>
        {children}
      </div>
    </div>
  )
}
