import { useEffect, useId, useRef, useState, type PointerEvent } from 'react'
import { useSprung } from '../../components/useSprung'

const WIDTH = 360, BASE = 182, PLANK = 6
const share = (value: number) => Number.isFinite(value) ? Math.min(1, Math.max(0, value)) : 0
const points = (...list: number[][]) => list.map(([x, y]) => `${x.toFixed(1)},${y.toFixed(1)}`).join(' ')

export type HousePart = 'own' | 'bank'

/** The home, seen from its corner. The part you own is built, plank by plank from the
 *  ground, with light in the windows; the bank's part is still a drawing. A dearer home
 *  is larger, with more windows, and the chimney smokes more the more it costs to run.
 *  Said in words by `label`. The part pointed at (`lit`, told with `onAim`) stands out and
 *  says what it is with the two lines of `say`. */
export default function House({ price, own, drift, label, lit = null, onAim, say }: {
  price: number
  own: number
  drift: number
  label: string
  lit?: HousePart | null
  onAim?: (part: HousePart | null) => void
  say?: (part: HousePart) => readonly [string, string]
}) {
  const id = useId()
  const link = (part: string) => `url(#${CSS.escape?.(id + part) ?? id + part})`
  // On a phone it is further down: it is built when it is seen.
  const svg = useRef<SVGSVGElement>(null)
  const [seen, setSeen] = useState(() => typeof IntersectionObserver !== 'function')
  useEffect(() => {
    if (seen || !svg.current) return
    const watch = new IntersectionObserver(([one]) => { if (one.isIntersecting) setSeen(true) }, { threshold: 0.4 })
    watch.observe(svg.current)
    return () => watch.disconnect()
  }, [seen])
  const size = useSprung(share((price - 1e6) / 9e6), { stiffness: 150, damping: 13 })
  const built = Math.max(0, useSprung(seen ? share(own) : 0, { from: 0, stiffness: 90, damping: 15, delay: 450 }))

  const front = 74 + 30 * size, side = 66 + 88 * size, wall = 54 + 22 * size, roof = 36 + 14 * size
  const left = (WIDTH - front - side) / 2 + 4, corner = left + front, right = corner + side
  const eaves = BASE - wall, ridge = eaves - roof, peak = left + front / 2
  const level = BASE - built * (wall + roof)

  const gable = points([left, BASE], [left, eaves], [peak, ridge], [corner, eaves], [corner, BASE])
  const long = points([corner, BASE], [corner, eaves], [right, eaves], [right, BASE])
  const slope = points([peak, ridge], [peak + side, ridge], [right + 5, eaves + 4], [corner + 4, eaves + 4])
  const planks = Array.from({ length: Math.ceil((BASE - level) / PLANK) }, (_, n) => BASE - (n + 1) * PLANK)

  const pane = { w: 17 + 3 * size, h: 20 + 4 * size }
  const count = Math.max(1, Math.floor((side - 12) / 36))
  const holes = [
    ...Array.from({ length: count }, (_, n) => ({ key: `side${n}`, x: corner + side * (n + 0.5) / count - pane.w / 2, y: eaves + wall * 0.26, ...pane })),
    { key: 'attic', x: peak - 6, y: eaves - 6 - roof * 0.12, w: 12, h: 13 },
    { key: 'front', x: left + front * 0.12, y: eaves + wall * 0.26, w: pane.w * 0.9, h: pane.h },
  ]
  const door = { x: left + front * 0.53, y: BASE - wall * 0.62, w: front * 0.25, h: wall * 0.62 }
  const chimney = peak + side * 0.62, top = ridge - 13

  // Which part is under the pointer: what is built, or the drawing above it.
  const partAt = (event: PointerEvent<SVGSVGElement>): HousePart | null => {
    const matrix = event.currentTarget.getScreenCTM?.()
    if (!matrix) return null
    const { x, y } = new DOMPoint(event.clientX, event.clientY).matrixTransform(matrix.inverse())
    if (x < left - 6 || x > right + 6 || y < ridge - 6 || y > BASE + 2) return null
    return y >= level && built > 0.005 ? 'own' : built < 0.995 ? 'bank' : 'own'
  }
  const pointing = onAim && {
    onPointerOver: (event: PointerEvent) => event.stopPropagation(),
    onPointerMove: (event: PointerEvent<SVGSVGElement>) => { if (event.pointerType === 'mouse') { const part = partAt(event); if (part !== lit) onAim(part) } },
    onPointerLeave: (event: PointerEvent) => { if (event.pointerType === 'mouse') onAim(null) },
    onPointerUp: (event: PointerEvent<SVGSVGElement>) => {
      if (event.pointerType === 'mouse') return
      event.stopPropagation()
      const part = partAt(event)
      onAim(part === lit ? null : part)
    },
  }
  const words = lit && say ? say(lit) : null
  // In the middle of its part, or beside it when the part is too thin to hold it.
  const room = 52
  const tag = {
    x: (left + right) / 2,
    y: lit === 'own' ? (BASE - level >= room ? (level + BASE) / 2 : level - 27) : (level - ridge >= room ? (ridge + level) / 2 : level + 27),
  }

  return (
    <svg ref={svg} className={['bo-house', !seen && 'is-waiting', lit && `is-${lit}`].filter(Boolean).join(' ')} viewBox={`0 0 ${WIDTH} 200`} role="img" aria-label={label} {...pointing}>
      <defs>
        <clipPath id={id + 'gable'}><polygon points={gable} /></clipPath>
        <clipPath id={id + 'long'}><polygon points={long} /></clipPath>
        <clipPath id={id + 'built'}><rect x="-20" y={level} width={WIDTH + 40} height={BASE + 1 - level} /></clipPath>
      </defs>

      <circle className="bo-sun" cx="318" cy="38" r="15" />
      <path className="bo-cloud" d="M52 44a9 9 0 0 1 2-18 13 13 0 0 1 24-3 10 10 0 0 1 15 8 7 7 0 0 1-1 13z" />
      <path className="bo-hill" d={`M8 ${BASE}C60 ${BASE - 44} 130 ${BASE - 34} 190 ${BASE - 18}S310 ${BASE - 40} 352 ${BASE}Z`} />
      <Pine x={27} height={62} />
      <Pine x={338} height={46} late />

      <g className="bo-smoke">
        {[0, 1, 2, 3, 4].map((n) => (
          // How many are seen says how much it costs. Their pace is the same, so that none jumps.
          <g key={n} style={{ opacity: drift > n * 1_800 ? 1 : 0 }}><circle cx={chimney} cy={top - 4} r="6" /></g>
        ))}
      </g>
      <g className="bo-chimney">
        <path d={`M${chimney - 6} ${ridge + 14}V${top}h12V${ridge + 14}z`} />
        <rect x={chimney - 8} y={top - 3} width="16" height="4" rx="1" />
      </g>

      <g className="bo-drawing">
        <polygon points={gable} /><polygon points={long} /><polygon points={slope} />
      </g>

      <g className="bo-built" clipPath={link('built')}>
        <polygon className="bo-roof" points={slope} />
        {[0.25, 0.5, 0.75].map((n) => (
          <line key={n} className="bo-tiles" x1={peak + (corner + 4 - peak) * n} x2={peak + side + (right + 5 - peak - side) * n} y1={ridge + (roof + 4) * n} y2={ridge + (roof + 4) * n} />
        ))}
        {(['long', 'gable'] as const).map((face) => (
          <g key={face} className={`bo-face is-${face}`} clipPath={link(face)}>
            {planks.map((y, n) => (
              <g key={n} className={n % 2 ? 'bo-plank is-back' : 'bo-plank'}>
                <rect x={left - 2} y={y} width={front + side + 4} height={PLANK + 0.4} />
                <line x1={left - 2} x2={right + 2} y1={y} y2={y} />
              </g>
            ))}
          </g>
        ))}
        <path className="bo-trim" d={`M${left} ${BASE}V${eaves}M${corner} ${BASE}V${eaves}M${right} ${BASE}V${eaves + 4}`} />
        <path className="bo-trim is-roof" d={`M${left - 5} ${eaves + 5}L${peak} ${ridge}L${corner + 5} ${eaves + 5}`} />
      </g>

      {holes.map(({ key, x, y, w, h }) => (
        <g key={key} className="bo-hole">
          <g className={level < y + h / 2 ? 'bo-window is-lit' : 'bo-window'}>
            <rect x={x} y={y} width={w} height={h} rx="1" />
            <path d={`M${x + w / 2} ${y}v${h}M${x} ${y + h / 2}h${w}`} />
          </g>
        </g>
      ))}
      <g className="bo-hole">
        <g className={level < door.y + door.h / 2 ? 'bo-door is-lit' : 'bo-door'}>
          <rect x={door.x} y={door.y} width={door.w} height={door.h} rx="1" />
          <circle cx={door.x + door.w * 0.78} cy={door.y + door.h * 0.54} r="1.5" />
        </g>
      </g>
      <path className="bo-ground" d={`M8 ${BASE}H352`} pathLength="1" />
      {words && (
        <g className="bo-house-tag" key={lit} aria-hidden="true">
          <rect x={tag.x - 70} y={tag.y - 21} width="140" height="42" rx="9" />
          <text x={tag.x} y={tag.y - 4} className="is-name">{words[0]}</text>
          <text x={tag.x} y={tag.y + 12}>{words[1]}</text>
        </g>
      )}
    </svg>
  )
}

/** Always as tall as it is, so that the home is seen to grow beside it. */
function Pine({ x, height: h, late = false }: { x: number; height: number; late?: boolean }) {
  const layer = (y: number, w: number, tall: number) => `M${x - w} ${BASE - y}L${x} ${BASE - y - tall}L${x + w} ${BASE - y}Z`
  return (
    <g className={late ? 'bo-pine is-late' : 'bo-pine'}>
      <path className="bo-trunk" d={`M${x} ${BASE}v${-h * 0.2}`} />
      <path d={layer(h * 0.14, h * 0.27, h * 0.44) + layer(h * 0.36, h * 0.21, h * 0.38) + layer(h * 0.58, h * 0.15, h * 0.42)} />
    </g>
  )
}
