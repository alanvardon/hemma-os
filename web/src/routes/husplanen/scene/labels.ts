// Text of the labels pinned in the 3D view (v41 lines 693–694, 1405–1422),
// built from the scene messages (../drawingMessages.ts, sv + en). Numbers
// arrive already worked out (whole cm).

import type { BelowDoor } from '../../../lib/husplanen/plan'
import type { FocusTag } from '../../../lib/husplanen/warningFocus'
import type { SceneMessages } from '../drawingMessages'

const nf = new Intl.NumberFormat('sv-SE', { maximumFractionDigits: 1 })

export type SceneLabels = ReturnType<typeof makeLabels>

export function makeLabels(t: SceneMessages) {
  return {
    west: t.west,
    east: t.east,
    a1: t.a1,
    eaves: t.eaves,
    a2: t.a2,
    a4: t.a4,
    a3: t.a3,
    bottomStep: t.bottomStep,
    b3: t.b3,
    plain: t.plain,
    b4: t.b4,
    b5: t.b5,
    b6: t.b6,
    b1: t.b1,
    b7: t.b7,
    door: (i: number, d: BelowDoor, at: number, w: number) => t.door(i + 1, d.wall === 'W' ? 'N' : 'E', at, w),
    /** A measuring step's dimension line (Stage 5 highlights). */
    step: (code: string, cm: number, sill?: boolean) => (sill ? t.stepSill(code, cm) : t.step(code, cm)),
    /** A warning's measuring line ("Show where"). */
    focus: (tag: FocusTag, cm: number) => `${t.focusWord[tag]} ${nf.format(cm)} cm`,
  }
}
