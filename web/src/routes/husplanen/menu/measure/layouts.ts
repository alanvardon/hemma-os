// The four drawings under Measure (plan 212), worked out from the plan: the
// attic, the floor below, the windows and the doors. Each is lines, a few
// words and one mark for every measurement. Pure; Drawing.tsx shows them. North
// is up and west is left. Any plan that can be stored fits the same width.

import type { Geometry } from '../../../../lib/husplanen/attic'
import { belowWin, FF, hallRect, swRect } from '../../../../lib/husplanen/below'
import { belowDoorFrame, belowDoorSwing } from '../../../../lib/husplanen/doors'
import type { Below, BelowDoor, PlanV2 } from '../../../../lib/husplanen/plan'
import { cmText } from '../numbers'
import { chipWidth, fitLabel, fitScale, spread, wallRuns } from './fit'

/** Every drawing is this wide; its height follows the plan. */
export const DRAWING_W = 392

export type Word = 'N' | 'S' | 'W' | 'E' | 'stairs' | 'attic' | 'hall'
export interface Shape { cls: string; d: string }
export interface WordAt { word: Word; x: number; y: number; anchor?: 'start' | 'end'; /** Degrees, round its own spot. */ turn?: number; cls?: string }

export interface Mark {
  /** The measuring step it opens. */
  code: string
  /** The middle of its pill. */
  x: number
  y: number
  /** What the pill says; the code when left out. */
  text?: string
  /** The value that takes the code's place while the step is open. */
  value?: string
  /** Its dimension line, or what else belongs to it. */
  shapes: Shape[]
  /** Only while its step is open, over everything else. */
  chosen?: { d: string; x?: number; y?: number; value?: string }
  /** A second line in words, a door's name, cut to fit. */
  label?: { x: number; y: number; text: string; anchor?: 'end' }
  cls?: string
}
export interface Layout { w: number; h: number; shapes: Shape[]; words: WordAt[]; marks: Mark[] }

const r1 = (v: number) => Math.round(v * 10) / 10
const at = (x: number, y: number) => `${r1(x)} ${r1(y)}`
const rect = (x: number, y: number, w: number, h: number) => `M${at(x, y)}h${r1(w)}v${r1(h)}h${r1(-w)}Z`

/** A line with a tick across each end. */
export function dimLine(x1: number, y1: number, x2: number, y2: number): string {
  const a = Math.atan2(y2 - y1, x2 - x1)
  const tx = 4 * Math.sin(a)
  const ty = -4 * Math.cos(a)
  return `M${at(x1, y1)}L${at(x2, y2)}M${at(x1 - tx, y1 - ty)}L${at(x1 + tx, y1 + ty)}M${at(x2 - tx, y2 - ty)}L${at(x2 + tx, y2 + ty)}`
}

const dim = (code: string, x1: number, y1: number, x2: number, y2: number, value: string, t = 0.5): Mark => ({
  code, x: x1 + (x2 - x1) * t, y: y1 + (y2 - y1) * t, value, shapes: [{ cls: 'is-line', d: dimLine(x1, y1, x2, y2) }],
})
const chip = (code: string, x: number, y: number): Mark => ({ code, x, y, shapes: [] })

/** The widest a mark's pill gets while no step is open. */
const pill = (code: string) => chipWidth(`✓ ${code}`)
/** The same marks, side by side with room between them. */
function apart(marks: Mark[], lo: number, hi: number): Mark[] {
  const xs = spread(marks.map((m) => ({ at: m.x, w: pill(m.code) })), lo, hi)
  return marks.map((m, i) => ({ ...m, x: xs[i] }))
}

/** A cut across the attic (A2, A3, A4, A8) and one along it (A1, A5, A6, A7). */
export function atticLayout(geo: Geometry): Layout {
  const { L, H, KZ, HALF, SLOPE, KNEE_H, RAFT_X, RAFT_N, RAFT_CC } = geo
  const k = fitScale(2 * HALF, H, 164, 94, 36)
  const cx = 84
  const floor = Math.max(108, 14 + H * k)
  const X = (z: number) => cx + z * k
  const Y = (m: number) => floor - m * k
  const [kw, ke, kh, top] = [X(-KZ), X(KZ), Y(KNEE_H), Y(H)]
  const x0 = 190
  const kl = (384 - x0) / L
  const XL = (m: number) => x0 + m * kl
  const ceiling = floor - 68
  const above = ceiling - 11
  // where the spacing is shown: the gap after the third rafter, or the last there is
  const g = RAFT_N >= 4 ? 2 : RAFT_N - 2
  const row = apart([
    dim('A5', x0, above, XL(RAFT_X[0] ?? 0), above, cmText(RAFT_X[0] ?? 0)),
    g >= 0 ? dim('A6', XL(RAFT_X[g]), above, XL(RAFT_X[g] + RAFT_CC), above, cmText(RAFT_CC)) : chip('A6', XL(L / 2), above),
    chip('A7', XL(RAFT_X.at(-1) ?? L / 2), above),
  ], x0 - 4, DRAWING_W - 1)
  return {
    w: DRAWING_W,
    h: floor + 26,
    shapes: [
      { cls: 'is-faint', d: `M${at(X(-HALF), floor)}L${at(kw, kh)}M${at(X(HALF), floor)}L${at(ke, kh)}M${at(X(-HALF), floor)}H${r1(kw)}M${at(X(HALF), floor)}H${r1(ke)}` },
      { cls: 'is-room', d: `M${at(kw, floor)}V${r1(kh)}L${at(cx, top)}L${at(ke, kh)}V${r1(floor)}Z` },
      { cls: 'is-rafter', d: `M${at(cx - 0.42 * (cx - kw), Y(H - 0.42 * KZ * SLOPE) + 7)}L${at(cx - 0.86 * (cx - kw), Y(H - 0.86 * KZ * SLOPE) + 7)}` },
      { cls: 'is-room', d: rect(x0, ceiling, 384 - x0, 68) },
      { cls: 'is-rafter', d: RAFT_X.map((r) => `M${at(XL(r), ceiling)}V${r1(floor - 22)}`).join('') },
    ],
    words: [
      { word: 'W', x: x0 + 5, y: floor - 6, anchor: 'start' },
      { word: 'E', x: 379, y: floor - 6, anchor: 'end' },
    ],
    marks: [
      dim('A1', x0, floor + 14, 384, floor + 14, `${cmText(L)} cm`),
      dim('A2', kw, floor + 14, ke, floor + 14, `${cmText(2 * KZ)} cm`),
      dim('A3', ke + 9, floor, ke + 9, kh, cmText(KNEE_H)),
      dim('A4', cx, floor - 1, cx, top + 1, `${cmText(H)} cm`, 0.42),
      ...row,
      chip('A8', Math.max(20, cx - 46), top + 17),
    ],
  }
}

/** The hallway from above: floor, walls with the doors as gaps, the window and the stairwell. */
function hallShapes(geo: Geometry, plan: Pick<PlanV2, 'options'>, X: (m: number) => number, Z: (m: number) => number): Shape[] {
  const B = plan.options.below
  const h = hallRect(geo, B)
  const r = swRect(geo, B)
  const win = belowWin(geo, B)
  const gaps: Record<BelowDoor['wall'], [number, number][]> = { N: [], S: [], W: [] }
  for (const d of B.doors) {
    const c = d.wall === 'W' ? h.za + d.at : geo.L - d.at
    gaps[d.wall].push([c - d.w / 2, c + d.w / 2])
  }
  const along = (z: number, holes: [number, number][]) => wallRuns(h.xw, geo.L, holes).map(([a, b]) => `M${at(X(a), Z(z))}H${r1(X(b))}`).join('')
  const across = (x: number, holes: [number, number][]) => wallRuns(h.za, h.zb, holes).map(([a, b]) => `M${at(X(x), Z(a))}V${r1(Z(b))}`).join('')
  const treads = Array.from({ length: 8 }, (_, i) => `M${at(X(r.x0 + ((r.x1 - r.x0) * (i + 1)) / 9), Z(r.z0))}V${r1(Z(r.z1))}`).join('')
  return [
    { cls: 'is-floor', d: rect(X(h.xw), Z(h.za), X(geo.L) - X(h.xw), Z(h.zb) - Z(h.za)) },
    { cls: 'is-well', d: rect(X(r.x0), Z(r.z0), X(r.x1) - X(r.x0), Z(r.z1) - Z(r.z0)) },
    { cls: 'is-tread', d: treads },
    { cls: 'is-wall', d: along(h.za, gaps.N) + along(h.zb, gaps.S) + across(h.xw, gaps.W) + across(geo.L, [[win.z0, win.z0 + win.w]]) },
    { cls: 'is-glass', d: `M${at(X(geo.L), Z(win.z0))}V${r1(Z(win.z0 + win.w))}` },
  ]
}

/** The hallway from above (B3 to B9) with a cut through the floor beside it (B1, B2). */
export function belowLayout(geo: Geometry, plan: Pick<PlanV2, 'options'>): Layout {
  const B: Below = plan.options.below
  const h = hallRect(geo, B)
  const r = swRect(geo, B)
  const west = Math.min(h.xw, r.x0)
  const k = fitScale(geo.L - west, h.zb - h.za, 276, 176, 58)
  const ox = 104
  const oz = 44
  const X = (m: number) => ox + (m - west) * k
  const Z = (m: number) => oz + (m - h.za) * k
  const north = B.side === 'N'
  // the stairwell's edge toward the hallway, the hallway's far wall, and the wall the stairwell stands along
  const [inner, far, own] = north ? [r.z1, h.zb, h.za] : [r.z0, h.za, h.zb]
  const s = north ? -1 : 1
  const screenEnd = Math.min(r.x1, r.x0 + B.screen)
  const well = X(r.x1) - X(r.x0)
  const mid = Z((r.z0 + r.z1) / 2)
  const [b5, b8, b9] = apart([
    dim('B5', X(r.x0) + well * 0.1, Z(r.z0) + 1, X(r.x0) + well * 0.1, Z(r.z1) - 1, cmText(B.sw)),
    chip('B8', X(r.x0) + well * 0.48, mid),
    chip('B9', X(r.x0) + well * 0.78, mid),
  ], X(west), DRAWING_W - 2)
  const ff = FF(B)
  const kf = fitScale(1, ff, 999, 134, 46)
  const floor = Math.max(176, 24 + ff * kf)
  const ceil = floor - B.ceil * kf
  const attic = floor - ff * kf
  return {
    w: DRAWING_W,
    h: Math.max(Z(h.zb) + 34, floor + 20),
    shapes: [
      ...hallShapes(geo, plan, X, Z),
      { cls: 'is-screen', d: `M${at(X(r.x0), Z(inner))}H${r1(X(screenEnd))}` },
      { cls: 'is-wall', d: `M${at(8, floor)}H76` },
      { cls: 'is-slab', d: rect(8, attic, 68, ceil - attic) },
    ],
    words: [
      { word: 'attic', x: 42, y: attic - 9 },
      { word: 'hall', x: 42, y: floor + 15 },
    ],
    marks: [
      dim('B1', 24, floor - 2, 24, ceil + 1, cmText(B.ceil), 0.38),
      dim('B2', 58, floor - 2, 58, attic, cmText(ff), 0.64),
      dim('B3', X(h.xw), Z(far) - s * 16, X(geo.L), Z(far) - s * 16, `${cmText(B.hallLen)} cm`),
      dim('B4', X(r.x0), Z(own) + s * 16, X(geo.L), Z(own) + s * 16, `${cmText(geo.L - r.x0)} cm`),
      b5,
      dim('B6', X(r.x1) - well * 0.24, Z(Math.min(inner, far)) + 1, X(r.x1) - well * 0.24, Z(Math.max(inner, far)) - 1, cmText(B.hall)),
      dim('B7', X(r.x0), Z(inner) - s * 13, X(screenEnd), Z(inner) - s * 13, cmText(B.screen)),
      b8,
      b9,
    ],
  }
}

/** Both windows in the east wall, one above the other, seen from inside. */
export function windowsLayout(geo: Geometry, plan: Pick<PlanV2, 'options'>): Layout {
  const { H, KZ, HALF, KNEE_H } = geo
  const B = plan.options.below
  const G = plan.options.gable
  const h = hallRect(geo, B)
  const w = belowWin(geo, B)
  const ff = FF(B)
  const half = Math.max(HALF, -h.za, h.zb)
  const k = fitScale(2 * half, H + ff, 264, 210, 38)
  const cx = DRAWING_W / 2
  const attic = 5 + H * k
  const X = (z: number) => cx + z * k
  const Y = (m: number) => attic - m * k
  const pane = (code: string, z0: number, ww: number, hh: number, base: number, sill: number, from: number, cls?: string): Mark => {
    const [x, y, foot] = [X(z0), Y(base + sill + hh), Y(base + sill)]
    const mid = x + (ww * k) / 2
    return {
      code, x: mid, y: y + (hh * k) / 2, cls,
      shapes: [{ cls: 'is-pane', d: rect(x, y, ww * k, hh * k) }],
      // from the corner to its nearest edge, and from the floor up to it
      chosen: { d: dimLine(X(from), foot + 9, x, foot + 9) + dimLine(mid, foot, mid, Y(base)) },
    }
  }
  return {
    w: DRAWING_W,
    h: Y(-ff) + 8,
    shapes: [
      { cls: 'is-faint', d: `M${at(X(-HALF), attic)}L${at(X(-KZ), Y(KNEE_H))}M${at(X(HALF), attic)}L${at(X(KZ), Y(KNEE_H))}` },
      { cls: 'is-room', d: `M${at(X(-KZ), attic)}V${r1(Y(KNEE_H))}L${at(cx, Y(H))}L${at(X(KZ), Y(KNEE_H))}V${r1(attic)}Z` },
      { cls: 'is-room', d: rect(X(h.za), Y(B.ceil - ff), (h.zb - h.za) * k, B.ceil * k) },
    ],
    words: [
      { word: 'attic', x: Math.min(X(half) + 12, 340), y: Y(0.9), anchor: 'start' },
      { word: 'hall', x: Math.min(X(half) + 12, 340), y: Y(1.1 - ff), anchor: 'start' },
    ],
    marks: [
      pane('W1', w.z0, w.w, w.h, -ff, w.sill, h.za),
      pane('W2', G.off - G.w / 2, G.w, G.h, 0, G.sill, -KZ, G.on ? undefined : 'is-off'),
    ],
  }
}

/**
 * The hallway with every door open as far as it goes. `hit` says which of them
 * swing into something. With a door `chosen` it is drawn smaller, over the
 * door's form, and its distance takes the place of the word on the stairs.
 * `size`: how much larger than usual the text is drawn (see Drawing.tsx).
 */
export function doorsLayout(geo: Geometry, plan: Pick<PlanV2, 'options'>, hit: (index: number) => boolean, { chosen = false, size = 1 } = {}): Layout {
  const B = plan.options.below
  const h = hallRect(geo, B)
  const r = swRect(geo, B)
  const doors = B.doors.map((d, i) => ({ d, s: belowDoorSwing(geo, plan, d, i), f: belowDoorFrame(geo, plan, d) }))
  const xs = [h.xw, r.x0, geo.L, ...doors.flatMap(({ s }) => s.sector.map((p) => p[0]))]
  const zs = [h.za, h.zb, ...doors.flatMap(({ s }) => s.sector.map((p) => p[1]))]
  const [x0, x1, z0, z1] = [Math.min(...xs), Math.max(...xs), Math.min(...zs), Math.max(...zs)]
  // names stand outside the walls: a row over the drawing, one under it, and a column to the west
  const named = (wall: BelowDoor['wall']) => B.doors.some((d) => d.wall === wall && d.name)
  const left = named('W') ? 28 + 58 * size : 22
  const right = 24
  const top = named('N') ? 20 + 14 * size : 20
  const bottom = named('S') ? 20 + 14 * size : 20
  const k = fitScale(x1 - x0, z1 - z0, DRAWING_W - left - right, 240, chosen ? 42 : 52)
  const ox = left + (DRAWING_W - left - right - (x1 - x0) * k) / 2
  const X = (m: number) => ox + (m - x0) * k
  const Z = (m: number) => top + (m - z0) * k
  const height = Z(z1) + bottom

  /** How wide a door's name may be: up to halfway to the next name on its wall, and inside the drawing. */
  const room = (i: number) => {
    const me = X(doors[i].f.o[0])
    const gaps = doors.flatMap(({ d, f }, j) => (j !== i && d.name && d.wall === doors[i].d.wall ? [Math.abs(X(f.o[0]) - me) - 6] : []))
    return Math.min(2 * me - 4, 2 * (DRAWING_W - me) - 4, ...gaps)
  }

  const marks = doors.map(({ d, s, f }, i): Mark => {
    const [mx, mz] = [X(f.o[0]), Z(f.o[1])]
    const into = d.swing === 'hall' ? 1 : -1
    const off = Math.max(12, d.w * k * 0.5)
    const edge = d.at - d.w / 2
    const wz = Z(d.wall === 'N' ? h.za : h.zb) + (d.wall === 'N' ? 13 : -13)
    const line = d.wall === 'W' ? [X(h.xw) + 13, Z(h.za), X(h.xw) + 13, Z(h.za + edge)] as const : [X(geo.L), wz, X(geo.L - edge), wz] as const
    const name = d.name
      ? d.wall === 'W'
        ? { x: X(x0) - 6, y: mz + 4, text: fitLabel(d.name, (X(x0) - 28) / size, 11), anchor: 'end' as const }
        : { x: mx, y: d.wall === 'N' ? top - 7 : Z(z1) + 3 + 11 * size, text: fitLabel(d.name, room(i) / size, 11) }
      : undefined
    return {
      code: `D${i + 1}`,
      text: String(i + 1),
      x: mx + into * f.uz[0] * off,
      y: mz + into * f.uz[1] * off,
      cls: hit(i) ? 'is-bad' : undefined,
      shapes: [
        { cls: 'is-sweep', d: `M${s.sector.map(([a, b]) => at(X(a), Z(b))).join('L')}Z` },
        { cls: 'is-leaf', d: `M${at(X(s.hinge[0]), Z(s.hinge[1]))}L${at(X(s.open[0]), Z(s.open[1]))}` },
      ],
      chosen: { d: dimLine(...line), x: (line[0] + line[2]) / 2, y: (line[1] + line[3]) / 2, value: `${cmText(edge)} cm` },
      label: name?.text ? name : undefined,
    }
  })
  return {
    w: DRAWING_W,
    h: height,
    shapes: hallShapes(geo, plan, X, Z),
    words: [
      { word: 'N', x: X((h.xw + geo.L) / 2), y: 11 },
      { word: 'S', x: X((h.xw + geo.L) / 2), y: height - 4 },
      { word: 'W', x: 12, y: Z((h.za + h.zb) / 2), turn: -90 },
      { word: 'E', x: 384, y: Z((h.za + h.zb) / 2), turn: 90 },
      ...(chosen ? [] : [{ word: 'stairs' as const, x: X((r.x0 + r.x1) / 2), y: Z((r.z0 + r.z1) / 2) + 4, cls: 'is-on-well' }]),
    ],
    marks,
  }
}
