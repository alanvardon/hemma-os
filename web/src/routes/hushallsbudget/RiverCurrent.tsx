import { useEffect, useLayoutEffect, useRef } from 'react'

/** One stream as drawn: a band from (x0, y0) to (x1, y1), `thick` high,
 *  bent like the SVG path in River (control points halfway across). */
export interface Band { id: string; color: string; x0: number; y0: number; x1: number; y1: number; thick: number }

interface Drop {
  phase: 'in' | 'out'
  inId: string
  outId: string
  /** Across the band, 0 at its top and 1 at its bottom. */
  lane: number
  /** Along the band, 0..1. */
  t: number
  speed: number
  size: number
  seed: number
}

const cubic = (a: number, b: number, c: number, d: number, t: number) => {
  const u = 1 - t
  return u * u * u * a + 3 * u * u * t * b + 3 * u * t * t * c + t * t * t * d
}

function at(band: Band, t: number, lane: number) {
  const mid = (band.x0 + band.x1) / 2
  return { x: cubic(band.x0, mid, mid, band.x1, t), y: cubic(band.y0, band.y0, band.y1, band.y1, t) + lane * band.thick }
}

const length = (band: Band) => Math.hypot(band.x1 - band.x0, band.y1 - band.y0) * 1.08 || 1

/** Picks a band, the wider the likelier — so the drops split as the money does. */
function pick(bands: readonly Band[]): Band | undefined {
  const total = bands.reduce((sum, band) => sum + band.thick, 0)
  let r = Math.random() * total
  for (const band of bands) if ((r -= band.thick) <= 0) return band
  return bands[bands.length - 1]
}

function spawn(ins: readonly Band[], outs: readonly Band[], anywhere: boolean): Drop | null {
  const from = pick(ins), to = pick(outs)
  if (!from || !to) return null
  const out = anywhere && Math.random() < 0.5
  return {
    phase: out ? 'out' : 'in', inId: from.id, outId: to.id,
    lane: 0.12 + Math.random() * 0.76, t: anywhere ? Math.random() : 0,
    speed: 52 + Math.random() * 30, size: 0.75 + Math.random() * 0.5, seed: Math.random() * 100,
  }
}

type Rgb = [number, number, number]

/** Any CSS colour (oklch, color-mix …) as sRGB bytes: painted on one pixel and read back. */
let pixel: CanvasRenderingContext2D | null = null
function toRgb(css: string): Rgb {
  pixel ??= document.createElement('canvas').getContext('2d', { willReadFrequently: true })
  if (!pixel) return [128, 128, 128]
  pixel.clearRect(0, 0, 1, 1)
  pixel.fillStyle = '#808080'
  pixel.fillStyle = css
  pixel.fillRect(0, 0, 1, 1)
  const [r, g, b] = pixel.getImageData(0, 0, 1, 1).data
  return [r, g, b]
}

/**
 * The money moving: drops leave each income, cross the pool and split into
 * what it pays for, as many into each as its share. Drawn on a canvas over the
 * streams; it takes no pointer events, so the streams and names stay the
 * buttons. Only for those who have not asked for less motion, and still while
 * it is out of sight.
 */
export default function RiverCurrent({ width, height, ins, outs, shine, chosen }: {
  width: number
  height: number
  ins: readonly Band[]
  outs: readonly Band[]
  /** The stream under the pointer, or the open one. */
  shine: string | null
  chosen: string | null
}) {
  const canvas = useRef<HTMLCanvasElement>(null)
  const latest = useRef({ ins, outs, shine, chosen, width, height })
  useLayoutEffect(() => { latest.current = { ins, outs, shine, chosen, width, height } })

  useEffect(() => {
    const el = canvas.current
    const ctx = el?.getContext('2d')
    if (!el || !ctx) return
    const box = el.parentElement!

    // The colours are design tokens (var(--accent) …): read them as the page has them.
    const probe = document.createElement('span')
    probe.style.display = 'none'
    box.appendChild(probe)
    let colors = new Map<string, Rgb>()
    let dark = false
    const readTheme = () => {
      colors = new Map()
      const ink = toRgb(getComputedStyle(box).color)
      dark = (ink[0] + ink[1] + ink[2]) / 3 > 128
    }
    readTheme()
    const rgb = (css: string): Rgb => {
      let found = colors.get(css)
      if (!found) {
        probe.style.color = css
        const [r, g, b] = toRgb(getComputedStyle(probe).color)
        // Lifted towards the paper's opposite, so a drop shows on its own stream.
        const k = dark ? 0.38 : 0.16, to = dark ? 255 : 0
        found = [r + (to - r) * k, g + (to - g) * k, b + (to - b) * k].map(Math.round) as Rgb
        colors.set(css, found)
      }
      return found
    }
    const themeWatch = new MutationObserver(readTheme)
    themeWatch.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme', 'class'] })

    let pointer: { x: number; y: number } | null = null
    const onMove = (e: PointerEvent) => {
      const r = box.getBoundingClientRect()
      pointer = { x: e.clientX - r.left, y: e.clientY - r.top }
    }
    const onLeave = () => { pointer = null }
    box.addEventListener('pointermove', onMove, { passive: true })
    box.addEventListener('pointerleave', onLeave)

    let drops: Drop[] = []
    let frame = 0, last = 0, clock = 0, seen = true

    const draw = (now: number) => {
      frame = 0
      const dt = Math.min(0.05, last ? (now - last) / 1000 : 0)
      last = now
      clock += dt
      const { ins, outs, shine, chosen, width, height } = latest.current
      const dpr = Math.min(2, window.devicePixelRatio || 1)
      if (el.width !== Math.round(width * dpr) || el.height !== Math.round(height * dpr)) {
        el.width = Math.round(width * dpr)
        el.height = Math.round(height * dpr)
      }
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
      ctx.clearRect(0, 0, width, height)

      const byId = new Map<string, Band>()
      for (const band of ins) byId.set(band.id, band)
      for (const band of outs) byId.set(band.id, band)

      // As many drops as the river is wide.
      const wanted = Math.max(30, Math.min(240, Math.round(ins.reduce((sum, band) => sum + band.thick, 0) * 0.42)))
      while (drops.length < wanted) {
        const drop = spawn(ins, outs, true)
        if (!drop) break
        drops.push(drop)
      }
      if (drops.length > wanted) drops = drops.slice(0, wanted)

      ctx.globalCompositeOperation = dark ? 'lighter' : 'source-over'
      for (let i = 0; i < drops.length; i++) {
        let drop = drops[i]
        let band = byId.get(drop.phase === 'in' ? drop.inId : drop.outId)
        if (!band || !byId.has(drop.outId)) {
          // Its stream is gone. Anywhere, or all of them would set off together.
          const fresh = spawn(ins, outs, true)
          if (!fresh) continue
          drops[i] = drop = fresh
          band = byId.get(drop.phase === 'in' ? drop.inId : drop.outId)!
        }
        const lit = shine != null && (band.id === shine || (drop.phase === 'in' ? drop.outId : drop.inId) === shine)
        drop.t += (drop.speed * (lit ? 1.6 : 1) * dt) / length(band)
        if (drop.t >= 1) {
          if (drop.phase === 'in') {
            drop.phase = 'out'
            drop.t = 0
            band = byId.get(drop.outId)!
          } else {
            const fresh = spawn(ins, outs, false)
            if (!fresh) continue
            drops[i] = drop = fresh
            band = byId.get(drop.inId)!
          }
        }
        const p = at(band, drop.t, drop.lane)
        p.y += Math.sin(clock * 1.7 + drop.seed) * Math.min(2.2, band.thick * 0.06)
        // Drops make way for the pointer.
        if (pointer) {
          const dx = p.x - pointer.x, dy = p.y - pointer.y, d = Math.hypot(dx, dy)
          if (d < 46 && d > 0.01) {
            const push = (1 - d / 46) * 9
            p.x += (dx / d) * push
            p.y += (dy / d) * push
          }
        }
        // The income's name is written on its stream: drops pass around it, not over it.
        let clear = 1
        if (drop.phase === 'in') {
          // The name sits where the stream starts, halfway down it.
          const across = Math.abs(p.y - (band.y0 + band.thick / 2))
          const reach = Math.min(140, (band.x1 - band.x0) * 0.85)
          if (p.x < band.x0 + reach && across < 28) clear = Math.min(1, Math.max(0, (p.x - band.x0 - reach + 20) / 20, (across - 22) / 6))
        }
        const other = chosen != null && band.id !== chosen && !lit
        const [r, g, b] = rgb(band.color)
        const radius = Math.max(1.3, Math.min(3.4, band.thick * 0.07)) * drop.size * (lit ? 1.35 : 1)
        // Fade in at the start of a stream and out at its end.
        const edge = Math.min(1, drop.phase === 'in' ? drop.t * 8 : (1 - drop.t) * 8)
        const alpha = (other ? 0.1 : lit ? 1 : 0.72) * edge * clear
        ctx.fillStyle = `rgba(${r},${g},${b},${(alpha * 0.12).toFixed(3)})`
        ctx.beginPath()
        ctx.arc(p.x, p.y, radius * 2.1, 0, Math.PI * 2)
        ctx.fill()
        ctx.fillStyle = `rgba(${r},${g},${b},${alpha.toFixed(3)})`
        ctx.beginPath()
        ctx.arc(p.x, p.y, radius, 0, Math.PI * 2)
        ctx.fill()
      }
      if (seen && !document.hidden) frame = requestAnimationFrame(draw)
    }

    const run = () => {
      if (!frame && seen && !document.hidden) {
        last = 0
        frame = requestAnimationFrame(draw)
      }
    }
    const watch = typeof IntersectionObserver === 'undefined' ? null
      : new IntersectionObserver(([entry]) => { seen = entry.isIntersecting; run() })
    watch?.observe(el)
    document.addEventListener('visibilitychange', run)
    run()

    return () => {
      cancelAnimationFrame(frame)
      watch?.disconnect()
      themeWatch.disconnect()
      document.removeEventListener('visibilitychange', run)
      box.removeEventListener('pointermove', onMove)
      box.removeEventListener('pointerleave', onLeave)
      probe.remove()
    }
  }, [])

  return <canvas ref={canvas} className="bu-current" style={{ width, height }} aria-hidden="true" />
}
