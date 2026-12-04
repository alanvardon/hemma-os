// Wording for the rules-check rows from lib/husplanen/rules.ts. One entry per
// RuleId (here) and per reason code (in ./textMessages.ts, sv + en), so adding
// a rule or a reason without wording fails the build. Lengths are metres in
// the core and whole centimetres here: a measured value is rounded toward the
// side that does not hide a miss ("199,6 cm" against a 200 cm minimum reads
// 199, never 200). BFS section references (`ref`) are citations and stay as
// the regulations write them.

import type { RuleId, RuleResult, RuleStatus } from '../../lib/husplanen/rules'
import type { RuleFmt, TextMessages } from './textMessages'

const nf = new Intl.NumberFormat('sv-SE', { maximumFractionDigits: 1 })
const n = (v: unknown): string => nf.format(Number(v))

const F: RuleFmt = {
  n,
  /** Whole cm, rounded down (for "at least" limits) with a hair of float tolerance. */
  cmDown: (m) => nf.format(Math.floor(Number(m) * 100 + 1e-6)),
  /** Whole cm, rounded up (for "at most" limits). */
  cmUp: (m) => nf.format(Math.ceil(Number(m) * 100 - 1e-6)),
  /** A limit the rule states in metres, as exact cm. */
  cm: (m) => n(Math.round(Number(m) * 1000) / 10),
  m2: (v) => nf.format(Math.round(Number(v) * 10) / 10),
}

export const statusLabel = (s: RuleStatus, t: TextMessages): string => t.rules.status[s]

/** Rows tied to a plan item are headed by the item's name in the panel; the gable window has no item, so it names itself. */
const lead = (r: RuleResult, t: TextMessages): string => {
  if (r.itemId) return ''
  const w = r.params?.window
  return w === 'roof' ? t.rules.windowLead.roof : w === 'gable' ? t.rules.windowLead.gable : t.rules.windowLead.other
}

type Row = (r: RuleResult, t: TextMessages) => string

const TEXT: Record<RuleId, Row> = {
  'stair-free-height': (r, t) => {
    const p = r.params ?? {}
    if (p.reason === 'not-measured') return t.rules.freeNotMeasured(r, F)
    const limit = typeof p.limit === 'string' && Object.hasOwn(t.rules.heightLimit, p.limit) ? (p.limit as keyof typeof t.rules.heightLimit) : 'roof'
    return t.rules.freeHeight(r, F, t.rules.heightLimit[limit])
  },
  'stair-tread-gaps': (r, t) => t.rules.treadGaps(r, F),
  'stair-geometry': (r, t) => t.rules.geometry(r, F),
  'stair-handrails': (_r, t) => t.rules.handrails,
  'stair-guards': (r, t) => t.rules.guards(r, F),
  'escape-window-sill': (r, t) => {
    const p = r.params ?? {}
    const L = lead(r, t)
    if (p.reason === 'not-measured') return L + t.rules.sillNotMeasured
    if (p.reason === 'not-placed') return L + t.rules.sillNotPlaced(r, F)
    if (p.reason === 'behind-knee-wall') return L + t.rules.sillBehindKnee(r, F)
    return `${L}${t.rules.sill(r, F)}`
  },
  'escape-window-size': (r, t) => {
    const p = r.params ?? {}
    const L = lead(r, t)
    if (p.reason === 'frame-too-small') return L + t.rules.sizeTooSmall(p, F)
    if (p.reason === 'frame-not-free-opening') return L + t.rules.sizeNotFree(p, F)
    return L + t.rules.sizeUnknown
  },
  'floor-escape-door': (r, t) => {
    const branch = r.params?.branch
    if (branch === 'over') return t.rules.floorEscapeOver(r, F)
    if (branch === 'atMost') return t.rules.floorEscapeAtMost(r, F)
    return t.rules.floorEscapeUnknown
  },
  'room-height': (r, t) => t.rules.roomHeight(r, F),
  alterations: (_r, t) => t.rules.alterations,
}

/** The sentence for one rules-check row. */
export function ruleText(r: RuleResult, t: TextMessages): string {
  return TEXT[r.id](r, t)
}

export const RULE_IDS = Object.keys(TEXT) as RuleId[]

/** "1 not OK · 4 can’t tell", or "All checks OK" when nothing is open. */
export function rulesSummary(rules: readonly RuleResult[], t: TextMessages): string {
  const fail = rules.filter((r) => r.status === 'fail').length
  const unknown = rules.filter((r) => r.status === 'unknown').length
  const parts = []
  if (fail) parts.push(t.rules.notOk(fail))
  if (unknown) parts.push(t.rules.cantTell(unknown))
  return parts.length ? parts.join(' · ') : t.rules.allOk
}

/** Tells rules rows apart: several rows share an id (one per stair or window). */
export const ruleKey = (r: Pick<RuleResult, 'id' | 'itemId' | 'params'>): string => `${r.id}|${r.itemId ?? ''}|${r.params?.window ?? ''}`
