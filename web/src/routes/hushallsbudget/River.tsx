import { useEffect, useId, useLayoutEffect, useRef, useState, type CSSProperties } from 'react'
import { layoutFlow, type Placed, type Stream } from '../../lib/budget-flow'
import { useMedia } from '../../lib/useMedia'
import RiverCurrent, { type Band } from './RiverCurrent'

export interface NamedStream extends Stream {
  name: string
  color: string
  /** For a phone, where the name doesn't fit. */
  shortName?: string
  /** The whole name, for those who can't see which group it is in. */
  fullName?: string
  /** What is left is drawn stronger, and what is missing only as an outline. */
  look?: 'strong' | 'missing'
  /** Of no share of the income: what goes over to the other person. */
  noShare?: boolean
}
export interface NamedGroup { id: string; name?: string; shortName?: string; color: string; amount?: number; streams: readonly NamedStream[] }
/** Room above a group: for its name, and to the group before it. */
const HEAD = 30, APART = 18
type Target = NamedStream & { before?: number }
type Moving = Target & { here: number }

const PHONE = 620

/** Where the money goes: what comes in on the left, the pot, and what it pays for on
 *  the right, in groups. The names are buttons; the streams can be pressed too. */
export default function River({ ins, groups, chosen: opened, format, share, label, openLabel, onOpen }: {
  ins: readonly NamedStream[]
  groups: readonly NamedGroup[]
  /** The stream whose panel is open. */
  chosen: string | null
  format: (amount: number) => string
  /** What a cost is of the income, written beside its amount; none if it cannot be said. */
  share?: (amount: number) => string | null
  label: string
  openLabel: (name: string, amount: string) => string
  onOpen: (id: string) => void
}) {
  const calm = useMedia('(prefers-reduced-motion: reduce)')
  const [box, width] = useWidth()
  const [near, setNear] = useState<string | null>(null)
  const outs = groups.flatMap((group, g) => group.streams.map((one, i): Target => ({ ...one, before: i ? 0 : (group.name ? HEAD : 0) + (g ? APART : 0) })))
  const inNow = useSmooth(ins, calm), outNow = useSmooth(outs, calm)
  const gradient = useId().replace(/:/g, '')

  const small = width < PHONE
  const flow = layoutFlow(inNow, outNow, small ? { poolHeight: 330, minSlot: 44, gap: 4 } : { poolHeight: 400, minSlot: 32, gap: 4 })
  const node = small ? 8 : 12
  const right = width - (small ? 140 : 290)
  // At the narrowest, an income's amount still fits before the pool.
  const pool = Math.round(small ? Math.max(right * 0.5, 84) : right * 0.42)
  const height = Math.round(flow.height)
  // An open stream may not be among one person's.
  const chosen = opened !== null && [...ins, ...outs].some((one) => one.id === opened) ? opened : null
  const shine = chosen ?? near
  // The names come one after the other when the page opens. Not again when the streams
  // are others: a name that gets another place among them would start over.
  const ids = [...ins, ...outs].map((one) => one.id).join()
  const [opening] = useState(ids)
  const [settled, setSettled] = useState(false)
  if (!settled && ids !== opening) setSettled(true)

  const geometry = (one: Placed, side: 'in' | 'out') =>
    side === 'in' ? [node, one.y, pool, one.poolY] : [pool + node, one.poolY, right, one.y]
  const stream = (one: Placed, side: 'in' | 'out', { color, look }: Moving) => {
    const [x0, y0, x1, y1] = geometry(one, side)
    const mid = (x0 + x1) / 2
    const n = (value: number) => value.toFixed(1)
    const id = `${gradient}-${one.id}`
    // Strongest where the money is: at the income it comes from, at the cost it ends in.
    return (
      <g key={one.id} className={'bu-stream' + (look ? ` is-${look}` : '') + (shine === one.id ? ' is-near' : '') + (chosen && chosen !== one.id ? ' is-dim' : '')} style={{ '--c': color } as CSSProperties}
        onClick={() => onOpen(one.id)} onPointerEnter={() => setNear(one.id)} onPointerLeave={() => setNear(null)}>
        <linearGradient id={id} gradientUnits="userSpaceOnUse" x1={x0} x2={x1} y1={0} y2={0}>
          <stop offset="0" stopColor={color} stopOpacity={side === 'in' ? 1 : 0.5} />
          <stop offset="1" stopColor={color} stopOpacity={side === 'in' ? 0.55 : 1} />
        </linearGradient>
        <path style={{ fill: `url(#${id})` }} d={`M${n(x0)} ${n(y0)}C${n(mid)} ${n(y0)} ${n(mid)} ${n(y1)} ${n(x1)} ${n(y1)}V${n(y1 + one.thick)}C${n(mid)} ${n(y1 + one.thick)} ${n(mid)} ${n(y0 + one.thick)} ${n(x0)} ${n(y0 + one.thick)}Z`} />
        <rect x={side === 'in' ? 0 : right} y={one.y} width={node} height={one.thick} rx={3} />
      </g>
    )
  }
  const band = (one: Placed, side: 'in' | 'out', color: string): Band => {
    const [x0, y0, x1, y1] = geometry(one, side)
    return { id: one.id, color, x0, y0, x1, y1, thick: one.thick }
  }
  const button = (one: Placed, side: 'in' | 'out', { name, shortName, fullName, amount, look, noShare }: Moving, i: number) => {
    const part = side === 'out' && !noShare ? share?.(amount) ?? null : null
    return (
    <button key={one.id} type="button" className={`bu-name is-${side}` + (look === 'strong' ? ' is-strong' : '') + (chosen && chosen !== one.id ? ' is-dim' : '')} aria-haspopup="dialog" aria-expanded={chosen === one.id}
      data-stream={one.id} aria-label={openLabel(fullName ?? name, part ? `${format(amount)} · ${part}` : format(amount))}
      style={{ '--step': i, top: one.slotY, height: one.slot, left: side === 'in' ? node : right + node, width: side === 'in' ? pool - node : width - right - node } as CSSProperties}
      onClick={() => onOpen(one.id)} onPointerEnter={() => setNear(one.id)} onPointerLeave={() => setNear(null)}>
      <b>{(small && shortName) || name}</b><span>{format(amount)}{part && <i className="bu-share"> · {part}</i>}</span>
    </button>
    )
  }

  // A group's name stands over the first of its streams that is drawn.
  const head = (group: NamedGroup, g: number) => {
    const first = flow.outs.find((one) => group.streams.some(({ id }) => id === one.id))
    if (!group.name || !first) return null
    return (
      <p key={group.id} className="bu-of" style={{ '--c': group.color, '--step': g * 3, top: first.slotY - HEAD, height: HEAD, left: right + node, width: width - right - node } as CSSProperties}>
        <b>{(small && group.shortName) || group.name}</b>{!small && group.amount !== undefined && <span>{format(group.amount)}</span>}
      </p>
    )
  }

  return (
    <div ref={box} className={'bu-river' + (small ? ' is-small' : '') + (settled ? ' is-settled' : '')} role="group" aria-label={label} style={{ height }}>
      <svg width={width} height={height} aria-hidden="true">
        {flow.ins.map((one, i) => stream(one, 'in', inNow[i]))}
        {flow.outs.map((one, i) => stream(one, 'out', outNow[i]))}
        <rect className="bu-pool" x={pool} y={flow.pool.y} width={node} height={flow.pool.height} rx={3} />
      </svg>
      {!calm && (
        <RiverCurrent width={width} height={height} shine={shine} chosen={chosen}
          ins={flow.ins.map((one, i) => band(one, 'in', inNow[i].color))}
          outs={flow.outs.map((one, i) => band(one, 'out', outNow[i].color))} />
      )}
      {groups.map(head)}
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
function useSmooth(target: readonly Target[], calm: boolean): Moving[] {
  const [drawn, setDrawn] = useState<Moving[]>(() => target.map((one) => ({ ...one, here: 1 })))
  const now = useRef(drawn)
  const latest = useRef(target)
  useLayoutEffect(() => { latest.current = target })
  const key = target.map((one) => `${one.id}:${one.amount}:${one.before ?? 0}`).join()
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
  return drawn.map((one) => { const wanted = target.find(({ id }) => id === one.id); return wanted ? { ...wanted, amount: one.amount, before: one.before, here: one.here } : one })
}

function between(from: readonly Moving[], to: readonly Target[], part: number): Moving[] {
  if (part >= 1) return to.map((one) => ({ ...one, here: 1 }))
  const all = to.map((one): Moving => {
    const old = from.find(({ id }) => id === one.id)
    const before = one.before ?? 0, was = old ? old.before ?? 0 : before
    return { ...one, amount: (old?.amount ?? 0) + (one.amount - (old?.amount ?? 0)) * part, before: was + (before - was) * part, here: (old?.here ?? 0) + (1 - (old?.here ?? 0)) * part }
  })
  from.forEach((one, at) => { if (!to.some(({ id }) => id === one.id)) all.splice(at, 0, { ...one, amount: one.amount * (1 - part), here: one.here * (1 - part) }) })
  return all
}
