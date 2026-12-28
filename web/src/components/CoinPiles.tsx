import { useEffect, useRef } from 'react'
import type { Coins } from '../lib/coins'
import { isCalm } from '../lib/page-motion'
import { isVtActive } from '../lib/viewTransition'

export interface CoinPile<Key extends string> {
  key: Key
  /** Two that are never there at once can share a place. */
  column: number
  /** `var(--…)`. */
  color: string
  /** Only an outline: money that was never paid. */
  hollow?: boolean
}
const HOP_MS = 620, HOP = 46, FALL_MS = 560

/** Column, place across the pile, and row from the floor: all three also in between. */
type Place = [column: number, across: number, row: number]
interface Coin { pile: string; was: string; from: Place; to: Place; start: number; ms: number; falls?: boolean }

const across = (t: number) => (t < 0.5 ? 2 * t * t : 1 - (2 - 2 * t) ** 2 / 2)
/** Down like something heavy, and a little bounce. */
const down = (t: number) => (t < 0.72 ? (t / 0.72) ** 2 : 1 - 0.05 * Math.sin((t - 0.72) / 0.28 * Math.PI))
const partOf = (coin: Coin, now: number) => Math.min(1, Math.max(0, (now - coin.start) / coin.ms))
const placeOf = (coin: Coin, now: number): Place => {
  const t = across(partOf(coin, now))
  return coin.from.map((from, n) => from + (coin.to[n] - from) * t) as Place
}
const token = (color: string, styles: CSSStyleDeclaration) => styles.getPropertyValue(color.slice(4, -1)).trim()

/**
 * The coins themselves. On one canvas: as a hundred elements they took most of every
 * frame while a slider was dragged. Coins that change pile hop over to it; the others
 * stay. It is only a picture: the amounts are written under it.
 */
export default function CoinPiles<Key extends string>({ coins, piles, className, wide = 4, rows: least = 12 }: {
  coins: Coins<Key>
  /** From left to right. Must stay the same. */
  piles: readonly CoinPile<Key>[]
  className: string
  /** Coins beside each other in a pile, and how high there is always room for. */
  wide?: number
  rows?: number
}) {
  const canvas = useRef<HTMLCanvasElement>(null)
  const show = useRef<(coins: Coins<Key>) => void>(undefined)

  useEffect(() => {
    const element = canvas.current!, pen = element.getContext('2d')
    if (!pen) return
    const calm = isCalm()
    const all = new Map<number, Coin>(), columns = 1 + Math.max(...piles.map((pile) => pile.column))
    const hollow = new Set<string>(piles.flatMap((pile) => (pile.hollow ? pile.key : [])))
    let width = 0, height = 0, size = 0, wanted = least, rows = least
    let colors = {} as Record<string, string>
    let frame = 0, seen = calm || typeof IntersectionObserver === 'undefined'

    const draw = (now: number) => {
      frame = 0
      // They fall when they are looked at, and not while the page grows out of its card.
      if (!seen || isVtActive()) { if (seen) next(); return }
      let moving = false
      rows += (wanted - rows) * (calm ? 1 : 0.18)
      if (Math.abs(wanted - rows) > 0.01) moving = true
      else rows = wanted
      size = Math.min(height / rows, width / columns / (wide + 0.7))
      pen.clearRect(0, 0, width, height)
      // Those in the air are drawn last, over the others.
      const list = [...all.values()].map((coin) => {
        if (coin.start === Infinity) coin.start = now + coin.from[2]
        return { coin, t: partOf(coin, now) }
      }).sort((a, b) => Number(a.t < 1) - Number(b.t < 1))
      for (const { coin, t } of list) {
        if (t < 1) moving = true
        if (coin.falls && t === 0) continue
        const [column, x, row] = coin.falls ? coin.to : placeOf(coin, now)
        const lift = t === 1 ? 0 : coin.falls ? (1 - down(t)) * height : HOP * 4 * t * (1 - t)
        circle((column + 0.5) * width / columns + (x - wide / 2 + 0.5) * size, height - (row + 0.5) * size - lift, coin, t)
      }
      if (moving) next()
    }
    const next = () => { frame ||= requestAnimationFrame(draw) }
    const circle = (x: number, y: number, coin: Coin, t: number) => {
      const r = Math.max(1, size / 2 - 0.5)
      const round = (radius: number) => { pen.beginPath(); pen.arc(x, y, radius, 0, Math.PI * 2) }
      const disc = (pile: string) => {
        if (hollow.has(pile)) {
          round(r - 1)
          pen.strokeStyle = colors[pile]
          pen.lineWidth = 1.5
          pen.setLineDash([3, 2.5])
          pen.stroke()
          pen.setLineDash([])
          return
        }
        round(r)
        pen.fillStyle = colors[pile]
        pen.fill()
        pen.lineWidth = 1
        round(r - 0.5)
        pen.strokeStyle = 'rgb(0 0 0 / 0.26)'
        pen.stroke()
        round(r * 0.6)
        pen.strokeStyle = 'rgb(255 255 255 / 0.42)'
        pen.stroke()
      }
      // On the way over it takes the colour of the new pile.
      if (t < 1 && coin.was !== coin.pile) {
        pen.globalAlpha = 1 - t
        disc(coin.was)
        pen.globalAlpha = t
      }
      disc(coin.pile)
      pen.globalAlpha = 1
    }

    show.current = (dealt) => {
      const now = performance.now(), first = all.size === 0
      const left = new Set(all.keys())
      let order = 0
      for (const { key: pile, column } of piles) {
        dealt[pile].forEach((id, n) => {
          left.delete(id)
          const to: Place = [column, n % wide, Math.floor(n / wide)]
          const coin = all.get(id)
          if (!coin) {
            // `start` is set when they are first seen; until then `from` has the wait.
            all.set(id, first && !calm
              ? { pile, was: pile, from: [0, 0, 120 + order++ * 9], to, start: Infinity, ms: FALL_MS, falls: true }
              : { pile, was: pile, from: to, to, start: now, ms: calm ? 0.001 : FALL_MS, falls: !calm })
          } else if (coin.pile !== pile) {
            const from = coin.falls ? coin.to : placeOf(coin, now)
            all.set(id, { pile, was: coin.pile, from, to, start: now + Math.min(order++, 14) * 14, ms: calm ? 0.001 : HOP_MS })
          }
        })
      }
      for (const id of left) all.delete(id)
      wanted = Math.max(least, ...piles.map((pile) => Math.ceil(dealt[pile.key].length / wide)))
      if (first) rows = wanted
      next()
    }

    const readColors = () => {
      const styles = getComputedStyle(element)
      colors = Object.fromEntries(piles.map((pile) => [pile.key, token(pile.color, styles)]))
      next()
    }
    const measure = () => {
      const box = element.getBoundingClientRect(), sharp = window.devicePixelRatio || 1
      // Not the size on the screen: the page may be drawn smaller while it opens.
      width = element.clientWidth || box.width
      height = element.clientHeight || box.height
      element.width = Math.round(width * sharp)
      element.height = Math.round(height * sharp)
      pen.setTransform(sharp, 0, 0, sharp, 0, 0)
      // At once: the canvas is empty when its size is set.
      cancelAnimationFrame(frame)
      draw(performance.now())
    }
    readColors()
    const resized = new ResizeObserver(measure)
    resized.observe(element)
    const theme = new MutationObserver(readColors)
    theme.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] })
    const watch = seen ? null : new IntersectionObserver(([entry]) => {
      if (!entry.isIntersecting) return
      seen = true
      watch!.disconnect()
      next()
    }, { threshold: 0.3 })
    watch?.observe(element)
    return () => { cancelAnimationFrame(frame); resized.disconnect(); theme.disconnect(); watch?.disconnect(); all.clear() }
  }, [piles, wide, least])
  useEffect(() => { show.current?.(coins) }, [coins])

  return <canvas ref={canvas} className={className} aria-hidden="true" />
}
