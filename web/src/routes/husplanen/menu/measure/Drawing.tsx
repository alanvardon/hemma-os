// Shows one of the drawings under Measure (layouts.ts). Every measurement on it
// is a button: its code in a pill on its dimension line. Dashed is an estimate,
// solid with a ✓ is measured. The row of buttons is one stop for the Tab key,
// and the arrow keys go between them.

import { useRef, useState, type CSSProperties, type KeyboardEvent } from 'react'
import { useMessages } from '../../../../components/LanguageProvider'
import { mu } from '../../menuMessages'
import { arrowKey } from '../arrowKeys'
import { chipWidth } from './fit'
import type { Layout } from './layouts'

function Pill({ x, y, text, h, size, ring }: { x: number; y: number; text: string; h: number; size: number; ring?: boolean }) {
  const w = chipWidth(text, h)
  return (
    <g transform={`translate(${x} ${y}) scale(${size})`}>
      {ring && <rect className="is-ring" x={-w / 2 - 4} y={-h / 2 - 4} width={w + 8} height={h + 8} rx={h / 2 + 4} />}
      <rect className="is-pill" x={-w / 2} y={-h / 2} width={w} height={h} rx={h / 2} />
      <text y={3.9} textAnchor="middle">{text}</text>
    </g>
  )
}

export default function Drawing({ layout, size, label, active, measured, nameOf, onOpen }: {
  layout: Layout
  /** How much larger than usual codes and words are: a narrow screen shows the whole drawing smaller. */
  size: number
  /** What the drawing is of. */
  label: string
  /** The step that is open. */
  active: string | null
  measured: Readonly<Record<string, string>>
  /** The whole of a measurement in words: code, name, value, and whether it is measured. */
  nameOf: (code: string) => string
  onOpen: (code: string) => void
}) {
  const words = useMessages(mu).measure.map
  const { marks } = layout
  const [last, setLast] = useState<string | null>(null)
  const row = useRef<SVGGElement>(null)
  const stop = marks.find((m) => m.code === (last ?? active)) ?? marks[0]
  const chosen = marks.find((m) => m.code === active)
  const height = layout.h

  function onKeyDown(e: KeyboardEvent, i: number) {
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault()
      onOpen(marks[i].code)
      return
    }
    const to = arrowKey(e.key, i, marks.length)
    if (to === null) return
    e.preventDefault()
    setLast(marks[to].code)
    row.current?.querySelector<SVGGElement>(`[data-mark="${marks[to].code}"]`)?.focus()
  }

  return (
    <svg className="vp-drawing" viewBox={`0 0 ${layout.w} ${height}`} width={layout.w} height={height} style={{ '--vp-text': size } as CSSProperties}>
      <g aria-hidden="true">
        {layout.shapes.map((s, i) => <path key={i} className={s.cls} d={s.d} />)}
        {layout.words.map((w) => (
          <text key={w.word} className={w.cls} x={w.x} y={w.y} textAnchor={w.anchor ?? 'middle'} transform={w.turn ? `rotate(${w.turn} ${w.x} ${w.y})` : undefined}>
            {words[w.word]}
          </text>
        ))}
        {/* room for a finger round each pill, under them all so the pills themselves always win */}
        {marks.map((m) => <circle key={m.code} className="is-touch" cx={m.x} cy={m.y} r="25" onClick={() => onOpen(m.code)} />)}
      </g>
      <g ref={row} role="toolbar" aria-label={label}>
        {marks.map((m, i) => {
          const on = m.code === active
          const code = m.text ?? m.code
          const text = on && m.value ? m.value : measured[m.code] ? `✓ ${code}` : code
          return (
            <g
              key={m.code}
              data-mark={m.code}
              role="button"
              tabIndex={m === stop ? 0 : -1}
              aria-label={nameOf(m.code)}
              aria-pressed={on}
              className={['vp-mark', measured[m.code] ? 'is-done' : '', on ? 'is-on' : '', m.cls ?? ''].filter(Boolean).join(' ')}
              onClick={() => onOpen(m.code)}
              onFocus={() => setLast(m.code)}
              onKeyDown={(e) => onKeyDown(e, i)}
            >
              {m.shapes.map((s, j) => <path key={j} className={s.cls} d={s.d} />)}
              {m.shapes.map((s, j) => s.cls === 'is-line' && <path key={`hit${j}`} className="is-hit" d={s.d} />)}
              <Pill x={m.x} y={m.y} text={text} h={m.text ? 20 : 18} size={size} ring />
              {m.label && <text className="is-name" x={m.label.x} y={m.label.y} textAnchor={m.label.anchor ?? 'middle'}>{m.label.text}</text>}
            </g>
          )
        })}
      </g>
      {chosen?.chosen && (
        <g className="vp-mark is-on is-over" aria-hidden="true">
          <path className="is-line" d={chosen.chosen.d} />
          {chosen.chosen.value && <Pill x={chosen.chosen.x!} y={chosen.chosen.y!} text={chosen.chosen.value} h={18} size={size} />}
        </g>
      )}
    </svg>
  )
}
