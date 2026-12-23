import { useRef, useState, type PointerEvent as RPointerEvent } from 'react'
import { stickInput, type WalkInput } from '../../lib/husplanen/walk'

const NO_INPUT: WalkInput = { f: 0, sd: 0, turn: 0 }

/** The touch stick: drag the knob; up walks, down backs, sideways turns. */
export default function WalkStick({ onChange }: { onChange: (v: WalkInput) => void }) {
  const base = useRef<HTMLDivElement>(null)
  const [knob, setKnob] = useState<[number, number]>([0, 0])
  const active = useRef<number | null>(null)
  const track = (e: RPointerEvent) => {
    const el = base.current
    if (!el) return
    const r = el.getBoundingClientRect()
    const rad = r.width / 2
    let dx = e.clientX - (r.left + rad)
    let dy = e.clientY - (r.top + rad)
    const d = Math.hypot(dx, dy)
    if (d > rad) {
      dx = (dx / d) * rad
      dy = (dy / d) * rad
    }
    setKnob([dx, dy])
    onChange(stickInput(dx, dy, rad))
  }
  const release = () => {
    active.current = null
    setKnob([0, 0])
    onChange(NO_INPUT)
  }
  return (
    <div
      ref={base}
      className="vp-stick"
      aria-hidden="true"
      onPointerDown={(e) => {
        e.preventDefault()
        active.current = e.pointerId
        e.currentTarget.setPointerCapture?.(e.pointerId)
        track(e)
      }}
      onPointerMove={(e) => {
        if (active.current === e.pointerId) track(e)
      }}
      onPointerUp={release}
      onPointerCancel={release}
      onLostPointerCapture={release}
    >
      <i style={{ transform: `translate(${knob[0]}px, ${knob[1]}px)` }} />
    </div>
  )
}
