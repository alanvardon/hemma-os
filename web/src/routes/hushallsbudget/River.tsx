import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties } from 'react'
import { layoutFlow, type Placed, type Stream } from '../../lib/budget-flow'
import { useMedia } from '../../lib/useMedia'

export interface NamedStream extends Stream { name: string; color: string }
type Moving = NamedStream & { here: number }

const PHONE = 620

/** Where the money goes: what comes in on the left, the pot, and what it pays for on
 *  the right. The names are buttons; the streams can be pressed too. */
export default function River({ ins, outs, chosen, format, label, openLabel, onOpen }: {
  ins: readonly NamedStream[]
  outs: readonly NamedStream[]
  /** The stream whose panel is open. */
  chosen: string | null
  format: (amount: number) => string
  label: string
  openLabel: (name: string, amount: string) => string
  onOpen: (id: string) => void
}) {
  const calm = useMedia('(prefers-reduced-motion: reduce)')
  const [box, width] = useWidth()
  const [near, setNear] = useState<string | null>(null)
  const inNow = useSmooth(ins, calm), outNow = useSmooth(outs, calm)
  const drawing = useRef<SVGSVGElement>(null)
  usePausedOutOfSight(drawing)

  const small = width < PHONE
  const flow = layoutFlow(inNow, outNow, small ? { poolHeight: 330, minSlot: 44, gap: 4 } : { poolHeight: 400, minSlot: 44, gap: 6 })
  const node = small ? 8 : 12
  const right = width - (small ? 122 : 200)
  const pool = Math.round(right * (small ? 0.5 : 0.42))
  const height = Math.round(flow.height)
  const shine = chosen ?? near

  const stream = (one: Placed, side: 'in' | 'out', color: string) => {
    const [x0, y0, x1, y1] = side === 'in' ? [node, one.y, pool, one.poolY] : [pool + node, one.poolY, right, one.y]
    const mid = (x0 + x1) / 2
    const n = (value: number) => value.toFixed(1)
    const middle = (off: number) => `M${n(x0)} ${n(y0 + one.thick / 2 + off)}C${n(mid)} ${n(y0 + one.thick / 2 + off)} ${n(mid)} ${n(y1 + one.thick / 2 + off)} ${n(x1)} ${n(y1 + one.thick / 2 + off)}`
    // The name of an income is written on its stream: drops go above and below it, if there is room.
    const named = side === 'in'
    const drops = calm || (named && one.thick < 84) ? 0 : Math.max(1, Math.min(6, Math.round(one.thick / 16)))
    const lane = (i: number) => (named ? (i % 2 ? 1 : -1) * (23 + (one.thick / 2 - 23) * [0.3, 0.75, 0.55][i % 3]) : (i % 3 - 1) * one.thick * 0.22)
    return (
      <g key={one.id} className={'bu-stream' + (shine === one.id ? ' is-near' : '') + (chosen && chosen !== one.id ? ' is-dim' : '')} style={{ '--c': color } as CSSProperties}
        onClick={() => onOpen(one.id)} onPointerEnter={() => setNear(one.id)} onPointerLeave={() => setNear(null)}>
        <path d={`M${n(x0)} ${n(y0)}C${n(mid)} ${n(y0)} ${n(mid)} ${n(y1)} ${n(x1)} ${n(y1)}V${n(y1 + one.thick)}C${n(mid)} ${n(y1 + one.thick)} ${n(mid)} ${n(y0 + one.thick)} ${n(x0)} ${n(y0 + one.thick)}Z`} />
        {one.thick > 1.5 && Array.from({ length: drops }, (_, i) => (
          <circle key={i} r={Math.max(1.6, Math.min(one.thick * 0.13, 5.5)).toFixed(1)}>
            <animateMotion dur="5s" repeatCount="indefinite" begin={`${(-i * 5 / drops - (i % 2) * 0.7).toFixed(2)}s`} path={middle(lane(i))} />
          </circle>
        ))}
        <rect x={side === 'in' ? 0 : right} y={one.y} width={node} height={one.thick} rx={3} />
      </g>
    )
  }
  const button = (one: Placed, side: 'in' | 'out', { name, amount }: Moving, i: number) => (
    <button key={one.id} type="button" className={`bu-name is-${side}` + (chosen && chosen !== one.id ? ' is-dim' : '')} aria-haspopup="dialog" aria-expanded={chosen === one.id}
      data-stream={one.id} aria-label={openLabel(name, format(amount))}
      style={{ '--step': i, top: one.slotY, height: one.slot, left: side === 'in' ? node : right + node, width: side === 'in' ? pool - node : width - right - node } as CSSProperties}
      onClick={() => onOpen(one.id)} onPointerEnter={() => setNear(one.id)} onPointerLeave={() => setNear(null)}>
      <b>{name}</b><span>{format(amount)}</span>
    </button>
  )

  return (
    <div ref={box} className="bu-river" role="group" aria-label={label} style={{ height }}>
      <svg ref={drawing} width={width} height={height} aria-hidden="true">
        {flow.ins.map((one, i) => stream(one, 'in', inNow[i].color))}
        {flow.outs.map((one, i) => stream(one, 'out', outNow[i].color))}
        <rect className="bu-pool" x={pool} y={flow.pool.y} width={node} height={flow.pool.height} rx={3} />
      </svg>
      {flow.ins.map((one, i) => (inNow[i].here < 0.5 ? null : button(one, 'in', inNow[i], i)))}
      {flow.outs.map((one, i) => (outNow[i].here < 0.5 ? null : button(one, 'out', outNow[i], i)))}
    </div>
  )
}

function useWidth() {
  const box = useRef<HTMLDivElement>(null)
  const [width, setWidth] = useState(900)
  useLayoutEffect(() => {
    const el = box.current
    if (!el) return
    const measure = () => { if (el.clientWidth) setWidth(el.clientWidth) }
    measure()
    if (typeof ResizeObserver === 'undefined') return
    const observer = new ResizeObserver(measure)
    observer.observe(el)
    return () => observer.disconnect()
  }, [])
  return [box, width] as const
}

/** The streams on their way to what they should be: they widen, and come and go. */
function useSmooth(target: readonly NamedStream[], calm: boolean): Moving[] {
  const [drawn, setDrawn] = useState<Moving[]>(() => target.map((one) => ({ ...one, here: 1 })))
  const now = useRef(drawn)
  const latest = useRef(target)
  useLayoutEffect(() => { latest.current = target })
  const key = target.map((one) => `${one.id}:${one.amount}`).join()
  const shown = useRef(key)
  useEffect(() => {
    if (shown.current === key) return
    shown.current = key
    const from = now.current, to = latest.current
    const draw = (part: number) => { now.current = between(from, to, part); setDrawn(now.current) }
    if (calm) { draw(1); return }
    let frame = 0
    const start = performance.now()
    const step = (at: number) => {
      const part = Math.min(1, Math.max(0, at - start) / 600)
      draw(1 - (1 - part) ** 3)
      if (part < 1) frame = requestAnimationFrame(step)
    }
    frame = requestAnimationFrame(step)
    return () => cancelAnimationFrame(frame)
  }, [key, calm])
  // A new name or colour shows at once.
  return drawn.map((one) => { const wanted = target.find(({ id }) => id === one.id); return wanted ? { ...one, name: wanted.name, color: wanted.color } : one })
}

function between(from: readonly Moving[], to: readonly NamedStream[], part: number): Moving[] {
  if (part >= 1) return to.map((one) => ({ ...one, here: 1 }))
  const all = to.map((one): Moving => {
    const old = from.find(({ id }) => id === one.id)
    return { ...one, amount: (old?.amount ?? 0) + (one.amount - (old?.amount ?? 0)) * part, here: (old?.here ?? 0) + (1 - (old?.here ?? 0)) * part }
  })
  from.forEach((one, at) => { if (!to.some(({ id }) => id === one.id)) all.splice(at, 0, { ...one, amount: one.amount * (1 - part), here: one.here * (1 - part) }) })
  return all
}

/** The drops stand still while nobody can see them. */
function usePausedOutOfSight(drawing: { readonly current: SVGSVGElement | null }) {
  useEffect(() => {
    const svg = drawing.current
    if (!svg || typeof IntersectionObserver === 'undefined' || !svg.pauseAnimations) return
    const watch = new IntersectionObserver(([entry]) => { if (entry.isIntersecting) svg.unpauseAnimations(); else svg.pauseAnimations() })
    watch.observe(svg)
    return () => watch.disconnect()
  }, [drawing])
}
