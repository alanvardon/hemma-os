// Wording for the structured warnings from lib/husplanen/warnings.ts: v41's
// own messages (vindsplanen-v41.html 1068–1291); the numbers are the ones v41
// printed (whole cm, or one decimal where it did). The sentences themselves
// live in ./textMessages.ts (sv + en); this file formats the numbers and picks
// the sentence. One entry per WarningCode there, so adding a code without
// wording fails the build.

import type { RuleId } from '../../lib/husplanen/rules'
import type { FocusKey } from '../../lib/husplanen/warningFocus'
import type { Warning, WarningCode } from '../../lib/husplanen/warnings'
import { mt, type TextMessages } from './textMessages'

const nf = new Intl.NumberFormat('sv-SE', { maximumFractionDigits: 1 })
const n = (v: unknown): string => nf.format(Number(v))

/** The comma-separated wall letters of a warning, as names: "west end below, north wall below". */
const doorList = (t: TextMessages) => (walls: unknown, kind: 'wall' | 'swing'): string => {
  const names = kind === 'wall' ? t.wallName : t.swingDoor
  return String(walls ?? '')
    .split(',')
    .filter(Boolean)
    .map((w) => names[w] ?? w)
    .join(', ')
}

export function warningText(w: Warning, t: TextMessages): string {
  const f = t.warn[w.code]
  return f ? f(w.params, n, doorList(t)) : w.code
}

export const WARNING_CODES = Object.keys(mt.sv.warn) as WarningCode[]

/** The caption over the 3D view while a warning's place is shown ("Show where"). One per WarningCode (in textMessages). */
export const focusCaption = (code: FocusKey, t: TextMessages): string =>
  (t.focusCaption as Record<string, string>)[code] ?? (t.ruleCaption as Partial<Record<RuleId, string>>)[code as RuleId] ?? t.appliesCaption
