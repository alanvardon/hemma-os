// Where the bar beside the selected item stands (plan 212): above the item,
// below it when there is no room, and never under a corner bar, the dock or an
// open drawer. Pure: pixels in, pixels out.

import type { ScreenBox } from '../scene/lens'

const GAP = 16
const EDGE = 18
/** Kept free for the corner bars, and for the dock. */
const TOP = 80
const BOTTOM = 110
/** Under the item there must be room for the bar itself too. */
const LOWEST = 170

export interface BarPlace { x: number; y: number }

/** `right`: what a drawer takes of the right side. Without a box (the item is out of the picture) the bar stands over the dock. */
export function placeBar(box: ScreenBox | null, bar: { w: number; h: number }, view: { w: number; h: number }, right = 0): BarPlace {
  const clampTo = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(v, hi))
  const lastX = view.w - right - EDGE - bar.w
  const lastY = view.h - BOTTOM - bar.h
  if (!box) return { x: clampTo((view.w - right - bar.w) / 2, EDGE, lastX), y: clampTo(lastY, TOP, lastY) }
  const x = clampTo((box.x0 + box.x1 - bar.w) / 2, EDGE, lastX)
  const above = box.y0 - bar.h - GAP
  return { x, y: Math.max(TOP, Math.min(above < TOP ? Math.min(box.y1 + GAP, view.h - LOWEST) : above, lastY)) }
}
