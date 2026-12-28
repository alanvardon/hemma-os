import { useEffect, useRef, type CSSProperties, type InputHTMLAttributes, type ReactNode } from 'react'

/**
 * A slider and a number field for the same value. `onMove` is called for every
 * movement, `onRelease` when the thumb is let go, a key comes up or the focus
 * leaves. The field takes finer steps than the slider, and values outside it.
 */
export default function WhatIfSlider({ id, label, value, drawn = value, max, step, fine, text, valueText, unit, fieldLabel, invalid, errorId, onGrab, onCancel, onMove, onText, onRelease, onEnter, children }: {
  /** Of the field. */
  id: string
  label: string
  value: number
  /** Where the thumb is, while it glides to `value`. */
  drawn?: number
  max: number
  step: number
  /** One arrow press in the field. */
  fine: number
  /** What the field shows. */
  text: string
  /** The value in words, for a screen reader. */
  valueText: string
  unit: string
  fieldLabel: string
  invalid: boolean
  errorId: string
  /** A finger or the pointer goes down on the slider: remember the value. */
  onGrab: () => void
  /** That finger turned out to scroll the page: put the value back. */
  onCancel: () => void
  onMove: (value: number) => void
  onText: (text: string) => void
  onRelease: () => void
  onEnter?: () => void
  children?: ReactNode
}) {
  const slider = useRef<HTMLInputElement>(null)
  const keyIsDown = useRef(false)
  // The browser's own `change` comes once when the thumb is let go, wherever the
  // pointer is by then, and when a screen reader changes the value. React's
  // onChange is every movement. A held key also gives a row of them: wait for keyup.
  useEffect(() => {
    const el = slider.current!
    const changed = () => { if (!keyIsDown.current) onRelease() }
    el.addEventListener('change', changed)
    return () => el.removeEventListener('change', changed)
  }, [onRelease])
  const released = () => { keyIsDown.current = false; onRelease() }

  const arrow = (key: string) => (key === 'ArrowUp' ? fine : key === 'ArrowDown' ? -fine : 0)
  const field: InputHTMLAttributes<HTMLInputElement> = {
    onChange: e => onText(e.target.value),
    onBlur: onRelease,
    onKeyDown: e => {
      const by = arrow(e.key)
      if (by) { e.preventDefault(); onMove(Math.max(0, Math.round((value + by) * 100) / 100)) }
      if (e.key === 'Enter') { e.preventDefault(); (onEnter ?? onRelease)() }
    },
    onKeyUp: e => { if (arrow(e.key)) onRelease() },
  }
  return (
    <div className="whatif-control">
      <div className="whatif-control-head">
        <label htmlFor={id + '-slider'}>{label}</label>
        <span className="whatif-field">
          <input type="text" id={id} inputMode="decimal" autoComplete="off" placeholder="0" value={text} aria-label={fieldLabel}
            aria-invalid={invalid || undefined} aria-describedby={invalid ? errorId : undefined} {...field} />
          <span aria-hidden="true">{unit}</span>
        </span>
      </div>
      <input type="range" id={id + '-slider'} ref={slider} min={0} max={max} step={step} value={Math.min(drawn, max)} aria-valuetext={valueText}
        style={{ '--fill': `${Math.min(drawn / max, 1) * 100}%` } as CSSProperties}
        onPointerDown={onGrab} onPointerCancel={onCancel}
        onChange={e => onMove(Number(e.target.value))} onKeyDown={() => { keyIsDown.current = true }} onKeyUp={released} onBlur={released} />
      {children}
    </div>
  )
}
