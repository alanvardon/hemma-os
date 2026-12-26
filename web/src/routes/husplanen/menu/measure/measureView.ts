// What the Measure drawer says about a measurement, and which doors swing into
// something. Words from the caller, numbers from the pure core.

import type { Geometry } from '../../../../lib/husplanen/attic'
import { doorSwingConflicts } from '../../../../lib/husplanen/doors'
import { fieldDisplay, type MeasureGroup, type MeasureStep } from '../../../../lib/husplanen/measure'
import type { PlanV2 } from '../../../../lib/husplanen/plan'
import type { MenuMessages } from '../../menuMessages'
import { numText } from '../numbers'

/** The open step past the last one: the card at the end. */
export const MEASURE_END = 'end'

/** Changes the plan from its latest state, as one step back with Undo. */
export type EditPlan = (fn: (p: PlanV2) => PlanV2) => void

export const GROUPS: readonly MeasureGroup[] = ['A', 'B', 'W', 'D']
export const groupOfStep = (code: string): MeasureGroup => code[0] as MeasureGroup

/** The one value that tells most, short enough for the end of a row. */
export function briefValue(st: MeasureStep, plan: Pick<PlanV2, 'options'>, t: MenuMessages['measure']): string {
  const v = st.fields.map((f) => numText(fieldDisplay(f)))
  switch (st.code) {
    case 'A7': return v[0]
    case 'A8': return `${v[0]} × ${v[1]} cm`
    case 'B8': return t.steps(v[0])
    case 'B9': return t.deep(v[0])
    case 'W2': return plan.options.gable.on ? `${v[1]} × ${v[2]} cm` : t.noWindow
    case 'W1': return `${v[1]} × ${v[2]} cm`
    default: return st.door ? t.wide(v[1]) : `${v[0]} cm`
  }
}

/** What a door fully open swings into. */
export type DoorHit = 'well' | 'stairs' | 'both'

/** By door, whether or not the floor below is shown in 3D. */
export function doorHits(geo: Geometry, plan: PlanV2): ReadonlyMap<number, DoorHit> {
  const shown = { ...plan, options: { ...plan.options, below: { ...plan.options.below, show: true } } }
  const out = new Map<number, DoorHit>()
  for (const { door, hits } of doorSwingConflicts(geo, shown)) {
    if (door.ref.kind !== 'below' || !hits.length) continue
    const well = hits.some((h) => h.kind === 'stairwell')
    const item = hits.some((h) => h.kind === 'item')
    out.set(door.ref.index, well && item ? 'both' : well ? 'well' : 'stairs')
  }
  return out
}
