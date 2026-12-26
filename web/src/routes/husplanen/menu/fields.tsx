// The parts forms in the drawers are made of (plan 212): choices side by side,
// a slider that says what it means, a stepper, pictures to pick from, a list.
// Each has its name in words. Numbers in boxes: NumBox.tsx.

import { ChevronDown, Minus, Plus } from 'lucide-react'
import { useId, type ReactNode } from 'react'

type Value = string | number

/** A name with its control under it. */
function Line({ id, label, children }: { id: string; label: string; children: ReactNode }) {
  return (
    <div className="vp-line">
      <span id={id}>{label}</span>
      {children}
    </div>
  )
}

/** A few choices side by side. A `hint` is a longer name than the word on the button. */
export function Segs<T extends Value>({ label, value, options, onChange }: {
  label: string
  value: T
  options: readonly { value: T; text: string; hint?: string }[]
  onChange: (v: T) => void
}) {
  const id = useId()
  return (
    <Line id={id} label={label}>
      <div className="vp-segs" role="group" aria-labelledby={id}>
        {options.map((o) => (
          <button key={o.value} type="button" aria-pressed={o.value === value} aria-label={o.hint} title={o.hint} onClick={() => { if (o.value !== value) onChange(o.value) }}>
            {o.text}
          </button>
        ))}
      </div>
    </Line>
  )
}

/** One of many: a list. */
export function Pick<T extends Value>({ label, value, options, onChange }: { label: string; value: T; options: readonly { value: T; text: string }[]; onChange: (v: T) => void }) {
  const id = useId()
  return (
    <div className="vp-line">
      <label htmlFor={id}>{label}</label>
      <span className="vp-sel">
        <select
          id={id}
          value={String(value)}
          onChange={(e) => {
            const o = options.find((x) => String(x.value) === e.target.value)
            if (o) onChange(o.value)
          }}
        >
          {options.map((o) => <option key={o.value} value={String(o.value)}>{o.text}</option>)}
        </select>
        <ChevronDown size={16} strokeWidth={1.8} aria-hidden />
      </span>
    </div>
  )
}

/** A slider with its value in words, and what its two ends are. */
export function Slide({ label, value, min, max, step, out, ends, onChange }: {
  label: string
  value: number
  min: number
  max: number
  step: number
  out: string
  ends?: readonly [string, string]
  onChange: (v: number) => void
}) {
  const id = useId()
  return (
    <div className="vp-slide">
      <label htmlFor={id}>{label}</label>
      <output htmlFor={id}>{out}</output>
      <input id={id} type="range" min={min} max={max} step={step} value={value} aria-valuetext={out} onChange={(e) => onChange(parseFloat(e.target.value))} />
      {ends && <span className="vp-ends" aria-hidden="true"><span>{ends[0]}</span><span>{ends[1]}</span></span>}
    </div>
  )
}

/** Fewer or more of something, one at a time. */
export function Stepper({ label, value, sub, fewer, more, onFewer, onMore, children }: {
  label: string
  value: string
  sub: string
  fewer: string
  more: string
  /** Left out when there is no way there. */
  onFewer?: () => void
  onMore?: () => void
  children?: ReactNode
}) {
  const id = useId()
  return (
    <Line id={id} label={label}>
      <div className="vp-stepper" role="group" aria-labelledby={id}>
        <button type="button" className="vp-ic" aria-label={fewer} disabled={!onFewer} onClick={onFewer}><Minus size={16} strokeWidth={2} aria-hidden /></button>
        <output aria-live="polite">{value}<small>{sub}</small></output>
        <button type="button" className="vp-ic" aria-label={more} disabled={!onMore} onClick={onMore}><Plus size={16} strokeWidth={2} aria-hidden /></button>
        {children}
      </div>
    </Line>
  )
}

/** Pictures to pick from. */
export function Tiles({ label, sub, tiles }: {
  label: string
  /** Said once for all of them, beside the name. */
  sub?: string
  tiles: readonly { key: string; picture: ReactNode; title: string; text: string; on: boolean; onPick: () => void }[]
}) {
  const id = useId()
  return (
    <>
      <div className="vp-sub"><h3 id={id}>{label}</h3>{sub && <small>{sub}</small>}</div>
      <div className="vp-tiles" role="group" aria-labelledby={id}>
        {tiles.map((t) => (
          <button key={t.key} type="button" aria-pressed={t.on} aria-label={`${t.title}, ${t.text}`} onClick={() => { if (!t.on) t.onPick() }}>
            {t.picture}
            <b>{t.title}</b>
            <small>{t.text}</small>
          </button>
        ))}
      </div>
    </>
  )
}
