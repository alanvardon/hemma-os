// Copy for the Measure tab's coded steps (v41 `walkSteps`, 1868–1960). The
// registry in lib/husplanen/measure.ts carries codes, fields and camera data;
// the words are the route's (./textMessages.ts, sv + en). A D step is worded
// from the door it measures.

import { fieldDisplay, type MeasureStep } from '../../lib/husplanen/measure'
import type { TextMessages } from './textMessages'

export interface StepText {
  title: string
  sub: string
  how: string
  /** One label per field, in the registry's order. */
  fields: string[]
}

const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1)

const nf = new Intl.NumberFormat('sv-SE', { maximumFractionDigits: 1 })

export function stepText(st: MeasureStep, side: 'N' | 'S', t: TextMessages): StepText {
  const M = t.measure
  const longWall = side === 'S' ? M.southWall : M.northWall
  const farWall = side === 'S' ? M.northWall : M.southWall
  const s = (M.steps as Record<string, { title: string; sub: string; how: (a: string) => string; fields: string }>)[st.code]
  if (s) {
    const arg = st.code === 'B5' ? longWall : st.code === 'B6' ? farWall : M.today
    return { title: s.title, sub: s.sub, how: s.how(arg), fields: s.fields.split('\n') }
  }
  // D steps: the door being measured.
  const D = M.door
  const d = st.door
  const isW = d?.wall === 'W'
  const what = d?.kind === 'panel' ? D.cupboard : D.door
  const where = isW ? D.westEnd : d?.wall === 'N' ? D.north : D.south
  const ref = isW ? D.refNorth : D.refEast
  return {
    title: D.title(cap(what), where),
    sub: D.sub(cap(ref)),
    how: D.how(ref, what),
    fields: [D.fromTo(ref), D.width],
  }
}

export const groups = (t: TextMessages): { code: 'A' | 'B' | 'W' | 'D'; title: string; note: string }[] => [
  { code: 'A', ...t.measure.groups.A },
  { code: 'B', ...t.measure.groups.B },
  { code: 'W', ...t.measure.groups.W },
  { code: 'D', ...t.measure.groups.D },
]

/** v41 `valText`: the step's current values. */
export const valueText = (st: MeasureStep): string =>
  st.fields.map((f) => (f.raw ? String(fieldDisplay(f)) : `${nf.format(fieldDisplay(f))} cm`)).join(' · ')

/** v41 `whenText`. */
export const whenText = (v: string): string => v
