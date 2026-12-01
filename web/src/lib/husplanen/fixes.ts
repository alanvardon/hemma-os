// Suggested fixes (plan 152; Owner 2026-11-29: "suggest and display
// recommended fixes"). For one warning on one item (or a failed rules row), a
// bounded, deterministic search over small changes to that item — or to the
// door that swings into it — for up to three changes that:
//
//   1. make the warning (or the rules fail) go away,
//   2. add NO new warning to any item and NO new rules fail anywhere,
//   3. change as little as possible (move distance, size change), and
//   4. keep the owner's intent: same item type; the turn is changed only as a
//      costly last resort.
//
// The search is staged so most candidates cost microseconds: candidates are
// generated with a cost and tried cheapest first; each is checked against the
// changed item's own warnings (quick), then the whole plan's `planWarnings`,
// then `checkRules`. Only a candidate that passes the last two — the full
// check of the patched plan, compared per item with the plan as it is — is a
// fix. Stairs are searched coarse to fine: a 20 cm grid, then the 5 cm
// neighbours of each fix found. Every stage has an evaluation budget (counts,
// not time, so the result is deterministic); results are memoised per
// (plan, item, issue).
//
// Pure: no React, three.js or browser APIs. Words for the fixes live in the
// route (fixText.ts), as for warnings.

import { cm, type Geometry } from './attic'
import { belowDoorSwing, doorSwingConflicts, wallDoorSwing } from './doors'
import { closetGeom, furnitureChecks, SKY_SIZES, skyHolesOk, storageGeom, withFittedClosets, type SkySize } from './items'
import type { BelowDoor, Item, PlanV2, WallItem } from './plan'
import { checkRules, FREE_HEIGHT_MIN, ESCAPE_SILL_MAX, type RuleResult } from './rules'
import { isUpStair, planOf, stairHoles, type Pt, type StairPlan, type UpStair } from './stairs'
import {
  closetWarnings, curvedInfo, doorSwingWarnings, furnWarnings, INFO_CODES, planWarnings, skyInfo, stairInfo, storageWarnings, wallInfo,
  type Warning, type WarningCode,
} from './warnings'

// ---------- Types

/** The rules rows a fix can be asked for: the ones a change to one item can turn from fail to ok. */
export type FixRule = 'stair-free-height' | 'escape-window-sill'

/** What to fix: a warning (by code) on an item, or a failed rules row about an item. */
export type FixTarget = { itemId: string; code: WarningCode; rule?: undefined } | { itemId: string; rule: FixRule; code?: undefined }

export type ItemPatch = Record<string, number | string | boolean>

/** The edit a fix makes: fields of one plan item, or of one door on the floor below. */
export type FixChange =
  | { kind: 'item'; itemId: string; patch: ItemPatch }
  | { kind: 'below-door'; index: number; patch: Partial<Pick<BelowDoor, 'flip' | 'swing'>> }

/** The number a fix improves, as the warning prints it (whole cm; rise and 2 × rise + going to one decimal). */
export type FixMetric = 'head' | 'down' | 'free' | 'landing' | 'going' | 'rise' | 'blondel' | 'door' | 'front' | 'depth' | 'sill' | 'reach'

export interface FixEffect {
  metric: FixMetric
  /** Before and after, in cm. Infinity: nothing left to measure (e.g. no longer over the old stairs). */
  before: number
  after: number
}

export interface Fix {
  /** Stable key: the changes, as JSON. */
  key: string
  target: FixTarget
  /** One change, or one per door when several doors swing into the item. Applied in order. */
  changes: FixChange[]
  /** The (first) changed thing before and after (an item, or a door below). */
  before: Item | BelowDoor
  after: Item | BelowDoor
  effect: FixEffect | null
  /** Search cost: about one per cm moved or resized; lower is a smaller change. */
  cost: number
  /** Rules rows about the target item that fail now and pass with the fix (e.g. 'stair-free-height'). */
  clears: FixRule[]
  /** The whole plan with the fix applied (fitted closets refitted, as the editor stores it). */
  plan: PlanV2
}

export interface FixResult {
  /** The issue is on the plan (false: nothing to fix — e.g. just fixed). */
  present: boolean
  /** Up to MAX_FIXES, smallest change first. Empty: "No simple fix found". */
  fixes: Fix[]
  /** Candidates checked at each stage: the item alone, the partial plan-wide check, the full check. */
  evaluated: { quick: number; partial: number; full: number }
}

/** Fixes shown per issue. */
export const MAX_FIXES = 3

/**
 * Evaluation budgets per search (counts, so the result is deterministic): the
 * partial plan-wide check (~0.1–1 ms each), then the full check (planWarnings +
 * checkRules, ~3–20 ms each).
 */
export const BUDGET = { partial: 80, full: 16 } as const

// ---------- Applying a change

/** The plan with `change` made (items not found are left alone). Closets are not refitted here; `usePlanEditor` does that. */
export function applyFix(plan: PlanV2, change: FixChange): PlanV2 {
  if (change.kind === 'item') {
    return { ...plan, items: plan.items.map((i) => (i.id === change.itemId ? ({ ...i, ...change.patch } as Item) : i)) }
  }
  const B = plan.options.below
  if (!B.doors[change.index]) return plan
  const doors = B.doors.map((d, i) => (i === change.index ? { ...d, ...change.patch } : d))
  return { ...plan, options: { ...plan.options, below: { ...B, doors } } }
}

// ---------- Snapshots: what the plan reports, per item

interface WarnSnap {
  ws: Record<string, Warning[]>
  /** item id → real warning code → count (door warnings: how many doors; else 1). */
  codes: Map<string, Map<WarningCode, number>>
}

const countOf = (w: Warning): number => (w.code === 'door-swing-blocked' || w.code === 'up-door-blocked' ? Number(w.params.count) || 1 : 1)

const warnSnap = (geo: Geometry, plan: PlanV2): WarnSnap => snapOf(planWarnings(geo, plan))

/** A rules row's identity: its item (or the gable window) and its rule. */
const ruleRowKey = (r: RuleResult): string => `${r.itemId ?? String(r.params?.window ?? '')}:${r.id}`
const failSet = (rules: readonly RuleResult[]): Set<string> => new Set(rules.filter((r) => r.status === 'fail').map(ruleRowKey))

/** Any item reports a real warning it did not have, or more doors in the way than before. */
function addsWarning(base: WarnSnap, after: WarnSnap): boolean {
  for (const [id, m] of after.codes) {
    const was = base.codes.get(id)
    for (const [code, n] of m) {
      const before = was?.get(code)
      if (before === undefined || n > before) return true
    }
  }
  return false
}

const addsFail = (base: ReadonlySet<string>, after: ReadonlySet<string>): boolean => [...after].some((k) => !base.has(k))

// ---------- Metrics (the effect line)

function metricOf(geo: Geometry, plan: PlanV2, target: FixTarget): { metric: FixMetric; v: number } | null {
  const it = plan.items.find((i) => i.id === target.itemId)
  if (!it) return null
  const board = plan.options.board
  if (target.rule === 'escape-window-sill') return it.type === 'skylight' ? { metric: 'sill', v: cm(it.bottom) } : null
  if (target.rule === 'stair-free-height') {
    if (it.type === 'stairs') return { metric: 'head', v: cm(stairInfo(geo, it, board).minHead) }
    if (!isUpStair(it)) return null
    const c = curvedInfo(geo, plan, it, new Set())
    return { metric: 'head', v: cm(Math.min(c.head, c.landingHead, c.downHead)) }
  }
  const fixed1 = (v: number) => +(v * 100).toFixed(1)
  if (isUpStair(it)) {
    const c = curvedInfo(geo, plan, it, new Set())
    switch (target.code) {
      case 'up-low-head': return { metric: 'head', v: cm(c.head) }
      case 'up-down-head': return { metric: 'down', v: cm(c.downHead) }
      case 'up-walkway-narrow': return { metric: 'free', v: cm(c.minFree) }
      case 'spiral-landing-head': return { metric: 'landing', v: cm(c.landingHead) }
      case 'spiral-shallow': return { metric: 'going', v: cm(c.P.g) }
      case 'up-steep-rise': return { metric: 'rise', v: fixed1(c.P.r) }
      case 'up-over-well': {
        const w = c.warn.find((x) => x.code === 'up-over-well')
        return { metric: 'reach', v: w ? Number(w.params.reach) : 0 }
      }
      default: return null
    }
  }
  if (it.type === 'stairs') {
    const s = stairInfo(geo, it, board)
    if (target.code === 'stairs-low-head') return { metric: 'head', v: cm(s.minHead) }
    if (target.code === 'stairs-too-steep' || target.code === 'stairs-shallow') return { metric: 'blondel', v: +(s.blondel * 100).toFixed(0) }
    return null
  }
  if (it.type === 'wall' && target.code === 'wall-door-low') return { metric: 'door', v: cm(wallInfo(geo, it).dh) }
  if (it.type === 'storage' && target.code === 'storage-low-front') return { metric: 'front', v: cm(storageGeom(geo, plan, it).hF) }
  if (it.type === 'closet') {
    const C = closetGeom(geo, plan, it)
    if (target.code === 'closet-door-low') return { metric: 'door', v: cm(C.dh) }
    if (target.code === 'closet-shallow') return { metric: 'depth', v: cm(C.d - 0.1) }
  }
  return null
}

// ---------- Candidates

interface Cand {
  changes: FixChange[]
  cost: number
  /** Which fields change (a fix per signature, so the three suggestions differ in kind). */
  sig: string
  /** Coarse-grid stairs candidates: their 5 cm neighbours, tried once this one passes. */
  refine?: () => Cand[]
}

/**
 * A fix's kind, for variety among the three: the fields it changes, with any
 * move (x, z or both) as one — so "15 cm toward the middle" and "5 cm west and
 * 15 cm toward the middle" are the same kind and only the smaller is shown.
 */
const fieldSig = (keys: readonly string[]): string => [...new Set(keys.map((k) => (k === 'x' || k === 'z' ? 'pos' : k)))].sort().join(',')

const r2 = (v: number): number => Math.round(v * 100) / 100
const steps = (from: number, to: number, step: number): number[] => {
  const out: number[] = []
  for (let k = Math.round(from / step); k * step <= to + 1e-9; k++) out.push(r2(k * step))
  return out
}

function itemCand(it: Item, patch: ItemPatch, cost: number, refine?: () => Cand[]): Cand | null {
  const real: ItemPatch = {}
  for (const [k, v] of Object.entries(patch)) if ((it as unknown as Record<string, unknown>)[k] !== v) real[k] = v
  const keys = Object.keys(real).sort()
  if (!keys.length) return null
  return { changes: [{ kind: 'item', itemId: it.id, patch: real }], cost, sig: `${it.id}:${fieldSig(keys)}`, refine }
}

const push = (out: Cand[], c: Cand | null) => {
  if (c) out.push(c)
}

/** Moves on a square grid ±`reach` around (x, z), inside the attic floor's bounds. */
function moves(geo: Geometry, x: number, z: number, reach: number, step: number): [number, number, number][] {
  const out: [number, number, number][] = []
  for (const dx of steps(-reach, reach, step))
    for (const dz of steps(-reach, reach, step)) {
      const nx = r2(x + dx)
      const nz = r2(z + dz)
      if (nx < 0 || nx > geo.L || nz < -geo.HALF || nz > geo.HALF) continue
      out.push([nx, nz, Math.hypot(dx, dz) * 100])
    }
  return out
}

/** Curved/spiral stairs: position (20 cm grid, ±1 m) × width (−30 cm…as is) × steps before the turn (±3), or spiral diameter/rotation. */
function upStairCands(geo: Geometry, plan: PlanV2, it: UpStair, tier: 1 | 2): Cand[] {
  const out: Cand[] = []
  const B = plan.options.below
  const n = planOf(B, it).n
  if (it.type === 'curved') {
    const widths = [0, 0.1, 0.2, 0.3].map((d) => r2(it.w - d)).filter((w) => w >= 0.6 - 1e-9)
    const turns = tier === 1 ? [it.turn] : (['L', 'R', 'N'] as const).filter((t) => t !== it.turn)
    for (const turn of turns) {
      const as = turn === 'N' ? [it.a] : steps(Math.max(0, it.a - (tier === 1 ? 3 : 2)), Math.min(Math.max(0, n - 4), it.a + (tier === 1 ? 3 : 2)), 1)
      for (const w of widths)
        for (const a of as) {
          const shapeCost = Math.abs(it.w - w) * 100 + Math.abs(it.a - a) * 12 + (turn !== it.turn ? 150 : 0)
          for (const [x, z, mv] of moves(geo, it.x, it.z, 1, 0.2)) {
            const refine = (): Cand[] => {
              const fine: Cand[] = []
              const ws = [w, r2(w - 0.05), r2(w + 0.05)].filter((v) => v >= 0.6 - 1e-9 && v <= it.w + 1e-9)
              for (const [fx, fz] of moves(geo, x, z, 0.15, 0.05))
                for (const fw of ws) {
                  const c = Math.hypot(fx - it.x, fz - it.z) * 100 + Math.abs(it.w - fw) * 100 + Math.abs(it.a - a) * 12 + (turn !== it.turn ? 150 : 0)
                  push(fine, itemCand(it, { x: fx, z: fz, w: fw, a, turn }, c))
                }
              return fine
            }
            push(out, itemCand(it, { x, z, w, a, turn }, mv + shapeCost, refine))
          }
        }
    }
    return out
  }
  if (tier === 2) return out
  const ds = [0, -0.1, 0.1, 0.2].map((d) => r2(it.d + d)).filter((d) => d >= 1.1 - 1e-9 && d <= 2.4 + 1e-9)
  const rots = [0, -45, 45].map((d) => (it.rot + d + 360) % 360)
  for (const d of ds)
    for (const rot of rots) {
      const shapeCost = Math.abs(it.d - d) * 80 + (rot !== it.rot ? 40 : 0)
      for (const [x, z, mv] of moves(geo, it.x, it.z, 1, 0.2)) {
        const refine = (): Cand[] => moves(geo, x, z, 0.15, 0.05).map(([fx, fz]) => itemCand(it, { x: fx, z: fz, d, rot }, Math.hypot(fx - it.x, fz - it.z) * 100 + shapeCost)).filter((c): c is Cand => !!c)
        push(out, itemCand(it, { x, z, d, rot }, mv + shapeCost, refine))
      }
    }
  return out
}

/** Step count and spiral shape: more steps, a wider spiral or a longer turn. */
function upShapeCands(plan: PlanV2, it: UpStair): Cand[] {
  const out: Cand[] = []
  const n = planOf(plan.options.below, it).n
  const risers = steps(n, Math.min(24, n + 4), 1)
  if (it.type === 'curved') {
    for (const r of risers)
      for (const a of steps(Math.max(0, it.a - 2), it.a + 3, 1)) push(out, itemCand(it, { risers: r, a }, (r - n) * 15 + Math.abs(a - it.a) * 12))
    return out
  }
  const ds = steps(it.d, 2.4, 0.05)
  const degs = [270, 315, 360, 405, 450, 495, 540].filter((d) => d >= it.deg - 90)
  const rots = [0, -45, 45, -90, 90].map((d) => (it.rot + d + 360) % 360)
  for (const r of risers)
    for (const d of ds)
      for (const deg of degs)
        for (const rot of rots)
          push(out, itemCand(it, { risers: r, d, deg, rot }, (r - n) * 15 + (d - it.d) * 80 + (Math.abs(deg - it.deg) / 45) * 40 + (rot !== it.rot ? 40 : 0)))
  return out
}

function straightCands(geo: Geometry, it: Extract<Item, { type: 'stairs' }>, code: WarningCode | undefined): Cand[] {
  const out: Cand[] = []
  if (code === 'stairs-too-steep' || code === 'stairs-shallow') {
    for (const run of steps(1.2, 4.5, 0.05)) push(out, itemCand(it, { run }, Math.abs(run - it.run) * 50))
    return out
  }
  const widths = [0, 0.1, 0.2].map((d) => r2(it.w - d)).filter((w) => w >= 0.6 - 1e-9)
  for (const w of widths)
    for (const [x, z, mv] of moves(geo, it.x, it.z, 1, 0.2)) {
      const shape = Math.abs(it.w - w) * 100
      const refine = (): Cand[] => moves(geo, x, z, 0.15, 0.05).map(([fx, fz]) => itemCand(it, { x: fx, z: fz, w }, Math.hypot(fx - it.x, fz - it.z) * 100 + shape)).filter((c): c is Cand => !!c)
      push(out, itemCand(it, { x, z, w }, mv + shape, refine))
    }
  return out
}

type Placed = Extract<Item, { x: number; z: number; rot: number }>

/** Furniture and beds: a move (10 cm grid ±1,5 m, then 5 cm), lower, shallower or narrower. */
function furnitureCands(geo: Geometry, it: Placed & { type: string }): Cand[] {
  const out: Cand[] = []
  for (const [x, z, mv] of moves(geo, it.x, it.z, 1.5, 0.1)) {
    const refine = (): Cand[] => moves(geo, x, z, 0.05, 0.05).map(([fx, fz]) => itemCand(it, { x: fx, z: fz }, Math.hypot(fx - it.x, fz - it.z) * 100)).filter((c): c is Cand => !!c)
    push(out, itemCand(it, { x, z }, mv, refine))
  }
  if ('h' in it && it.type !== 'rug') {
    const h = (it as { h: number }).h
    for (const v of steps(0.1, h, 0.05)) push(out, itemCand(it, { h: v }, (h - v) * 100))
  }
  if ('d' in it) {
    const d = (it as { d: number }).d
    for (const v of steps(0.1, d, 0.05)) push(out, itemCand(it, { d: v }, (d - v) * 150))
  }
  if ('w' in it) {
    const w = (it as { w: number }).w
    for (const v of steps(0.1, w, 0.05)) push(out, itemCand(it, { w: v }, (w - v) * 150))
  }
  return out
}

function wallCands(it: WallItem): Cand[] {
  return steps(-0.9, 0.9, 0.05).map((doorZ) => itemCand(it, { doorZ }, Math.abs(doorZ - it.doorZ) * 100)).filter((c): c is Cand => !!c)
}

function skyCands(geo: Geometry, it: Extract<Item, { type: 'skylight' }>, rule: FixRule | undefined): Cand[] {
  const out: Cand[] = []
  const cur = SKY_SIZES[it.size]
  const bottoms = steps(0.4, rule === 'escape-window-sill' ? ESCAPE_SILL_MAX : 2.0, 0.05)
  for (let bay = 0; bay < geo.BAYS.length; bay++)
    for (const size of Object.keys(SKY_SIZES) as SkySize[]) {
      const sz = SKY_SIZES[size]
      const sizeCost = size === it.size ? 0 : 20 + Math.abs(sz.w - cur.w) * 100 + Math.abs(sz.h - cur.h) * 100
      for (const bottom of bottoms) push(out, itemCand(it, { bay, size, bottom }, Math.abs(bay - it.bay) * 40 + sizeCost + Math.abs(bottom - it.bottom) * 60))
    }
  return out
}

function storageCands(geo: Geometry, it: Extract<Item, { type: 'storage' }>): Cand[] {
  const out: Cand[] = []
  const ws = steps(0.6, it.w, 0.05)
  for (const dx of steps(-1.5, 1.5, 0.05)) {
    const x = r2(it.x + dx)
    if (x < 0 || x > geo.L) continue
    for (const w of ws) push(out, itemCand(it, { x, w }, Math.abs(dx) * 100 + (it.w - w) * 120))
  }
  for (const d of steps(0.5, 1.6, 0.05)) push(out, itemCand(it, { d }, Math.abs(d - it.d) * 120))
  push(out, itemCand(it, { wrap: !it.wrap }, 60))
  return out
}

function closetCands(it: Extract<Item, { type: 'closet' }>): Cand[] {
  const out: Cand[] = []
  const extra = it.fit ? 20 : 0
  for (const d of steps(0.3, 1.5, 0.05))
    for (const len of steps(0.4, 2.5, 0.05)) push(out, itemCand(it, { fit: false, d, len }, extra + Math.abs(d - it.d) * 120 + Math.abs(len - it.len) * 100))
  if (!it.fit) push(out, itemCand(it, { fit: true }, 30))
  return out
}

/** Door swings: hinge on the other jamb, open the other way, or both — for every door that hits the item. */
function doorCands(geo: Geometry, plan: PlanV2, itemId: string): Cand[] {
  const doors = doorSwingConflicts(geo, plan).filter((c) => c.hits.some((h) => h.kind === 'item' && h.id === itemId)).map((c) => c.door.ref)
  if (!doors.length || doors.length > 3) return []
  const options = doors.map((ref): Cand[] => {
    if (ref.kind === 'below') {
      const d = plan.options.below.doors[ref.index]
      const other = d.swing === 'hall' ? 'room' : 'hall'
      const ch = (patch: Partial<Pick<BelowDoor, 'flip' | 'swing'>>, cost: number): Cand => ({
        changes: [{ kind: 'below-door', index: ref.index, patch }],
        cost,
        sig: `below:${ref.index}:${Object.keys(patch).sort().join(',')}`,
      })
      return [ch({ flip: !d.flip }, 10), ch({ swing: other }, 14), ch({ flip: !d.flip, swing: other }, 22)]
    }
    const w = plan.items.find((i): i is WallItem => i.id === ref.id && i.type === 'wall')
    if (!w) return []
    return [
      itemCand(w, { hinge: w.hinge === 'N' ? 'S' : 'N' }, 10),
      itemCand(w, { swingTo: w.swingTo === 'E' ? 'W' : 'E' }, 14),
      itemCand(w, { hinge: w.hinge === 'N' ? 'S' : 'N', swingTo: w.swingTo === 'E' ? 'W' : 'E' }, 22),
    ].filter((c): c is Cand => !!c)
  })
  if (options.length === 1) return options[0]
  // several doors in the way: one change per door, every combination (at most 3³)
  let combos: Cand[][] = [[]]
  for (const opts of options) combos = combos.flatMap((cs) => opts.map((o) => [...cs, o]))
  return combos.map((cs) => multi(cs)).filter((c): c is Cand => !!c)
}

/** Several door changes as one candidate (applied in order). */
function multi(cs: Cand[]): Cand | null {
  if (!cs.length) return null
  return { changes: cs.flatMap((c) => c.changes), cost: cs.reduce((s, c) => s + c.cost, 0), sig: cs.map((c) => c.sig).join('+') }
}

/** Every change of a fix (or candidate), in order. */
export const applyFixAll = (plan: PlanV2, fix: { changes: readonly FixChange[] }): PlanV2 => fix.changes.reduce(applyFix, plan)

function candidates(geo: Geometry, plan: PlanV2, it: Item, target: FixTarget, tier: 1 | 2): Cand[] {
  const code = target.code
  if (tier === 2) return isUpStair(it) && it.type === 'curved' && code !== 'up-steep-rise' ? upStairCands(geo, plan, it, 2) : []
  const out: Cand[] = []
  if (code === 'door-swing-blocked') out.push(...doorCands(geo, plan, it.id))
  if (isUpStair(it)) {
    if (code === 'up-steep-rise' || code === 'spiral-shallow' || code === 'spiral-landing-head') out.push(...upShapeCands(plan, it))
    if (code !== 'up-steep-rise' && code !== 'spiral-shallow') out.push(...upStairCands(geo, plan, it, 1))
    return out
  }
  switch (it.type) {
    case 'stairs':
      if (code === 'stairs-steep-rise') return out // the rise follows from the floor-to-floor height, a measurement: not ours to change
      return [...out, ...straightCands(geo, it, code)]
    case 'wall':
      return code === 'wall-door-low' ? wallCands(it) : out
    case 'skylight':
      return skyCands(geo, it, target.rule)
    case 'storage':
      return [...out, ...storageCands(geo, it)]
    case 'closet':
      return [...out, ...closetCands(it)]
    default:
      return [...out, ...furnitureCands(geo, it)]
  }
}

// ---------- The quick check: the changed item's own warnings

interface Ctx {
  geo: Geometry
  plan: PlanV2
  target: FixTarget
  item: Item
  /** The item's own real warning codes now. */
  itemCodes: ReadonlySet<WarningCode>
  base: WarnSnap
  baseFails: Set<string>
  shapes: Map<string, StairPlan>
}

const shapeKey = (it: UpStair) => (it.type === 'curved' ? `c:${it.w}:${it.a}:${it.turn}:${it.risers}` : `s:${it.d}:${it.deg}:${it.dir}:${it.risers}`)

function stairPlanOf(ctx: Ctx, it: UpStair): StairPlan {
  const k = shapeKey(it)
  let P = ctx.shapes.get(k)
  if (!P) {
    P = planOf(ctx.plan.options.below, it) // depends on the shape only, never the position
    ctx.shapes.set(k, P)
  }
  return P
}

/** Whether any of the item's own warnings is new, or is the target (when `checksTarget`). */
function badCodes(ctx: Ctx, ws: readonly Warning[], checksTarget: boolean): boolean {
  for (const w of ws) {
    if (INFO_CODES.has(w.code) || w.code === 'up-hole-clash') continue
    if (checksTarget && w.code === ctx.target.code) return true
    if (!ctx.itemCodes.has(w.code)) return true
  }
  return false
}

/**
 * False when the changed item itself already shows the change cannot work.
 * Curved and spiral stairs in two steps: the cheap part of `curvedInfo`
 * (~20 µs: no walk-past scan, no old-stairs headroom) for every candidate,
 * then the whole of it (~0.3 ms) for those that pass — still far cheaper than
 * the plan-wide check that follows.
 */
function quickOk(ctx: Ctx, changes: readonly FixChange[]): boolean {
  const change = changes.length === 1 ? changes[0] : null
  if (!change || change.kind !== 'item' || change.itemId !== ctx.item.id) return true
  const { geo, plan, target } = ctx
  const it = { ...ctx.item, ...change.patch } as Item
  const rule = target.rule === 'stair-free-height'
  const checksTarget = target.code !== 'door-swing-blocked' && target.code !== 'up-hole-clash'
  if (isUpStair(it)) {
    const P = stairPlanOf(ctx, it)
    const c = curvedInfo(geo, plan, it, new Set(), { P, walkway: false, down: false })
    if (rule && Math.min(c.head, c.landingHead) < FREE_HEIGHT_MIN - 1e-9) return false
    const walk = target.code === 'up-walkway-narrow'
    const down = target.code === 'up-down-head' || rule
    if (badCodes(ctx, c.warn, checksTarget && !walk && !down)) return false
    if (walk || down) {
      // the one costlier part the target needs, before the rest
      const m = curvedInfo(geo, plan, it, new Set(), { P, walkway: walk, down })
      if (rule ? m.downHead < FREE_HEIGHT_MIN - 1e-9 : m.warn.some((w) => w.code === target.code)) return false
    }
    const full = curvedInfo(geo, plan, it, new Set(), { P })
    if (rule && full.downHead < FREE_HEIGHT_MIN - 1e-9) return false
    return !badCodes(ctx, full.warn, checksTarget)
  }
  let ws: Warning[]
  if (it.type === 'stairs') {
    const s = stairInfo(geo, it, plan.options.board)
    if (rule && s.minHead < FREE_HEIGHT_MIN - 1e-9) return false
    ws = s.warn
  } else if (it.type === 'wall') ws = wallInfo(geo, it).warn
  else if (it.type === 'skylight') {
    // a sill above 1,20 m would fail the escape-window rule (unless it already does)
    const sillFails = ctx.baseFails.has(it.id + ':escape-window-sill')
    if (it.bottom > ESCAPE_SILL_MAX + 1e-9 && (target.rule === 'escape-window-sill' || !sillFails)) return false
    const items = plan.items.map((i) => (i.id === it.id ? it : i))
    ws = skyInfo(geo, it, skyHolesOk(geo, items)).warn
  } else if (it.type === 'storage') ws = storageWarnings(geo, plan, it)
  else if (it.type === 'closet') ws = closetWarnings(geo, plan, it)
  else ws = furnWarnings(geo, plan, it, furnitureChecks(it).checks).warn
  return !badCodes(ctx, ws, checksTarget)
}

// ---------- The search

interface Budget {
  /** Candidates left for the partial plan-wide check. */
  partial: number
  /** Candidates left for the full check (planWarnings + checkRules). */
  full: number
  quick: number
}

/**
 * `planWarnings` for a plan where only `changed` items differ from the plan
 * `base` was computed for: every other curved or spiral stairs keeps its own
 * warnings (they depend only on the options and the stairs themselves) except
 * whether its opening clashes with another; everything else is recomputed
 * (cheap). The same loop and the same v41 hole-clash quirk as planWarnings —
 * a pre-filter only: the full check still runs planWarnings itself.
 */
function partialWarnings(geo: Geometry, plan: PlanV2, base: Record<string, Warning[]>, changed: ReadonlySet<string>): Record<string, Warning[]> {
  const out: Record<string, Warning[]> = {}
  const holesOk = skyHolesOk(geo, plan.items)
  const kneeOpen = (['N', 'S'] as const).some((s) => plan.options.knee[s].length > 0)
  const clash = new Map<number, ReadonlySet<string>>()
  const clashAt = (lim: number) => {
    if (!clash.has(lim)) clash.set(lim, stairHoles(geo, plan, lim).clash)
    return clash.get(lim) as ReadonlySet<string>
  }
  let lastLim = kneeOpen ? geo.HALF : geo.KZ
  for (const it of plan.items) {
    let warn: Warning[]
    if (it.type === 'skylight') warn = skyInfo(geo, it, holesOk).warn
    else if (it.type === 'wall') warn = wallInfo(geo, it).warn
    else if (it.type === 'stairs') warn = stairInfo(geo, it, plan.options.board).warn
    else if (isUpStair(it)) {
      const own = !changed.has(it.id) ? base[it.id] : undefined
      warn = own
        ? [...own.filter((w) => w.code !== 'up-hole-clash' && w.code !== 'door-swing-blocked'), ...(clashAt(lastLim).has(it.id) ? [{ code: 'up-hole-clash' as const, params: {} }] : [])]
        : curvedInfo(geo, plan, it, clashAt(lastLim)).warn
    } else if (it.type === 'storage') {
      warn = storageWarnings(geo, plan, it)
      lastLim = geo.KZ
    } else if (it.type === 'closet') {
      warn = closetWarnings(geo, plan, it)
      lastLim = geo.KZ
    } else warn = furnWarnings(geo, plan, it, furnitureChecks(it).checks).warn
    out[it.id] = warn
  }
  for (const [id, ws] of Object.entries(doorSwingWarnings(geo, plan))) if (out[id]) out[id] = [...out[id], ...ws]
  return out
}

function snapOf(ws: Record<string, Warning[]>): WarnSnap {
  const codes = new Map<string, Map<WarningCode, number>>()
  for (const [id, list] of Object.entries(ws)) {
    const m = new Map<WarningCode, number>()
    for (const w of list) if (!INFO_CODES.has(w.code)) m.set(w.code, Math.max(m.get(w.code) ?? 0, countOf(w)))
    codes.set(id, m)
  }
  return { ws, codes }
}

const targetLeft = (ctx: Ctx, after: WarnSnap): boolean => !!ctx.target.code && !!after.codes.get(ctx.target.itemId)?.has(ctx.target.code)

/**
 * The patched plan if the candidate passes: first the partial plan-wide
 * warnings, then the full check — `planWarnings` and `checkRules` of the
 * patched plan against the plan as it is. Null otherwise.
 */
function check(ctx: Ctx, cand: Cand, budget: Budget): Checked | null {
  if (budget.partial <= 0) return null
  budget.partial--
  const { geo, target } = ctx
  const plan = withFittedClosets(geo, applyFixAll(ctx.plan, cand))
  const changed = new Set(cand.changes.flatMap((c) => (c.kind === 'item' ? [c.itemId] : [])))
  const pre = snapOf(partialWarnings(geo, plan, ctx.base.ws, changed))
  if (targetLeft(ctx, pre) || addsWarning(ctx.base, pre)) return null
  if (budget.full <= 0) return null
  budget.full--
  const after = warnSnap(geo, plan)
  if (targetLeft(ctx, after) || addsWarning(ctx.base, after)) return null
  const rules = checkRules(geo, plan)
  if (target.rule) {
    const row = rules.find((r) => r.id === target.rule && r.itemId === target.itemId)
    if (!row || row.status !== 'ok') return null
  }
  const fails = failSet(rules)
  if (addsFail(ctx.baseFails, fails)) return null
  return { plan, fails }
}

interface Checked {
  plan: PlanV2
  fails: Set<string>
}

const FIX_RULES: readonly FixRule[] = ['stair-free-height', 'escape-window-sill']

function makeFix(ctx: Ctx, c: Cand, { plan, fails }: Checked, before: ReturnType<typeof metricOf>): Fix {
  const first = c.changes[0]
  const changed = (p: PlanV2): Item | BelowDoor =>
    first.kind === 'item' ? (p.items.find((i) => i.id === first.itemId) as Item) : p.options.below.doors[first.index]
  const after = metricOf(ctx.geo, plan, ctx.target)
  return {
    key: JSON.stringify(c.changes),
    target: ctx.target,
    changes: c.changes,
    before: changed(ctx.plan),
    after: changed(plan),
    effect: before && after ? { metric: before.metric, before: before.v, after: after.v } : null,
    cost: Math.round(c.cost * 10) / 10,
    clears: FIX_RULES.filter((r) => ctx.baseFails.has(`${ctx.target.itemId}:${r}`) && !fails.has(`${ctx.target.itemId}:${r}`)),
    plan,
  }
}

const keys = new WeakMap<Cand, string>()
/** The candidate's changes as JSON, worked out once (the sort compares it on every cost tie). */
const candKey = (c: Cand): string => {
  let k = keys.get(c)
  if (k === undefined) {
    k = JSON.stringify(c.changes)
    keys.set(c, k)
  }
  return k
}
const byCost = (a: Cand, b: Cand) => a.cost - b.cost || (candKey(a) < candKey(b) ? -1 : candKey(a) > candKey(b) ? 1 : 0)

function search(ctx: Ctx, cands: Cand[], budget: Budget, found: Fix[], seen: Set<string>) {
  const before = metricOf(ctx.geo, ctx.plan, ctx.target)
  const sigs = new Set(found.map((f) => sigOf(f)))
  cands.sort(byCost)
  for (const c of cands) {
    if (found.length >= MAX_FIXES || budget.partial <= 0 || budget.full <= 0) return
    if (sigs.has(c.sig)) continue
    const key = candKey(c)
    if (seen.has(key)) continue
    seen.add(key)
    budget.quick++
    if (!quickOk(ctx, c.changes)) continue
    const ok = check(ctx, c, budget)
    if (!ok) continue
    let best: { c: Cand; ok: Checked } = { c, ok }
    if (c.refine) {
      // coarse to fine: the cheapest 5 cm neighbour that also passes
      const fine = c.refine().filter((f) => f.cost < c.cost - 1e-9).sort(byCost)
      const local: Budget = { partial: Math.min(40, budget.partial), full: Math.min(4, budget.full), quick: 0 }
      for (const f of fine) {
        if (local.partial <= 0 || local.full <= 0) break
        const fk = candKey(f)
        if (seen.has(fk)) continue
        seen.add(fk)
        local.quick++
        if (!quickOk(ctx, f.changes)) continue
        const p = check(ctx, f, local)
        if (p) {
          best = { c: f, ok: p }
          break
        }
      }
      budget.partial -= Math.min(40, budget.partial) - local.partial
      budget.full -= Math.min(4, budget.full) - local.full
      budget.quick += local.quick
    }
    if (sigs.has(best.c.sig)) continue
    sigs.add(best.c.sig)
    sigs.add(c.sig)
    found.push(makeFix(ctx, best.c, best.ok, before))
  }
}

const sigOf = (f: Fix): string =>
  f.changes.map((c) => (c.kind === 'item' ? `${c.itemId}:${fieldSig(Object.keys(c.patch))}` : `below:${c.index}:${Object.keys(c.patch).sort().join(',')}`)).join('+')

function targetPresent(target: FixTarget, base: WarnSnap, rules: readonly RuleResult[]): boolean {
  if (target.code) return !!base.codes.get(target.itemId)?.has(target.code)
  return rules.some((r) => r.id === target.rule && r.itemId === target.itemId && r.status === 'fail')
}

/** Headroom warnings below the 2,00 m free-height rule: a fix that also meets the rule is worth showing. */
const HEAD_CODES: ReadonlySet<WarningCode> = new Set<WarningCode>(['up-low-head', 'up-down-head', 'stairs-low-head', 'spiral-landing-head'])

function run(geo: Geometry, plan: PlanV2, target: FixTarget, base: WarnSnap, rules: readonly RuleResult[]): { fixes: Fix[]; evaluated: FixResult['evaluated']; ctx: Ctx } | null {
  const item = plan.items.find((i) => i.id === target.itemId)
  if (!item) return null
  const ctx: Ctx = {
    geo, plan, target, item,
    itemCodes: new Set(base.codes.get(item.id)?.keys() ?? []),
    base,
    baseFails: failSet(rules),
    shapes: new Map(),
  }
  const budget: Budget = { partial: BUDGET.partial, full: BUDGET.full, quick: 0 }
  const found: Fix[] = []
  const seen = new Set<string>()
  search(ctx, candidates(geo, plan, item, target, 1), budget, found, seen)
  if (found.length < MAX_FIXES) search(ctx, candidates(geo, plan, item, target, 2), budget, found, seen)
  return { fixes: found, ctx, evaluated: { quick: budget.quick, partial: BUDGET.partial - budget.partial, full: BUDGET.full - budget.full } }
}

const byFixCost = (a: Fix, b: Fix) => a.cost - b.cost || (a.key < b.key ? -1 : a.key > b.key ? 1 : 0)

/**
 * Up to MAX_FIXES fixes for `target` on `plan`, smallest change first. Each
 * passed the full check: the target gone, no new warning on any item, no new
 * rules fail. For a headroom warning on stairs that also fail the 2,00 m
 * free-height rule, the smallest fix that meets the rule too is always among
 * them (when one is found). Deterministic for a given plan and target.
 */
export function suggestFixes(geo: Geometry, plan: PlanV2, target: FixTarget): FixResult {
  const base = warnSnap(geo, plan)
  const rules = checkRules(geo, plan)
  const none = { quick: 0, partial: 0, full: 0 }
  if (!targetPresent(target, base, rules)) return { present: false, fixes: [], evaluated: none }
  const main = run(geo, plan, target, base, rules)
  if (!main) return { present: false, fixes: [], evaluated: none }
  const fixes = main.fixes
  const evaluated = { ...main.evaluated }
  if (target.code && HEAD_CODES.has(target.code) && main.ctx.baseFails.has(`${target.itemId}:stair-free-height`) && !fixes.some((f) => f.clears.includes('stair-free-height'))) {
    const rule = run(geo, plan, { itemId: target.itemId, rule: 'stair-free-height' }, base, rules)
    const best = rule?.fixes[0]
    if (rule) for (const k of ['quick', 'partial', 'full'] as const) evaluated[k] += rule.evaluated[k]
    // meeting 2,00 m clears the warning too (its limit is 1,90 or 2,00 m); checked, not assumed
    if (best && !(main.ctx.target.code && warnSnap(geo, best.plan).codes.get(target.itemId)?.has(main.ctx.target.code))) {
      const m = metricOf(geo, plan, target)
      const a = metricOf(geo, best.plan, target)
      const re: Fix = { ...best, target, effect: m && a ? { metric: m.metric, before: m.v, after: a.v } : null }
      if (fixes.length >= MAX_FIXES) fixes[MAX_FIXES - 1] = re
      else fixes.push(re)
    }
  }
  fixes.sort(byFixCost)
  return { present: true, fixes, evaluated }
}

// ---------- Memo

const MEMO_MAX = 40
const memo = new Map<string, FixResult>()

/** FNV-1a over the plan's JSON: the memo key's plan part. */
export function planHash(plan: PlanV2): string {
  const s = JSON.stringify(plan)
  let h = 0x811c9dc5
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i)
    h = Math.imul(h, 0x01000193)
  }
  return (h >>> 0).toString(36) + ':' + s.length
}

export const targetKey = (t: FixTarget): string => `${t.itemId}|${t.code ?? 'rule:' + t.rule}`

/** `suggestFixes`, memoised per (plan JSON hash, item, issue); the 40 most recent are kept. */
export function suggestFixesCached(geo: Geometry, plan: PlanV2, target: FixTarget): FixResult {
  const key = planHash(plan) + '|' + targetKey(target)
  const hit = memo.get(key)
  if (hit) {
    memo.delete(key)
    memo.set(key, hit)
    return hit
  }
  const res = suggestFixes(geo, plan, target)
  memo.set(key, res)
  if (memo.size > MEMO_MAX) memo.delete(memo.keys().next().value as string)
  return res
}

/** Whether the memo already holds this search (so the UI can skip its "Looking…" state). */
export const fixesCached = (plan: PlanV2, target: FixTarget): boolean => memo.has(planHash(plan) + '|' + targetKey(target))

// ---------- Preview

export interface FixPreview {
  /** The plan with the fix applied. */
  plan: PlanV2
  /** The item to draw as a ghost (from `plan`) and fade in the real model; null for a door below. */
  itemId: string | null
  /** Door swings after the fix: each the swept quarter circle at its floor's height (world x, y, z). */
  sectors: [number, number, number][][]
}

/** What the 3D preview draws for a fix: never a change to the plan itself. */
export function fixPreview(geo: Geometry, fix: Fix): FixPreview {
  const sectors: [number, number, number][][] = []
  let itemId: string | null = null
  for (const c of fix.changes) {
    if (c.kind === 'below-door') {
      const d = fix.plan.options.below.doors[c.index]
      if (d) {
        const s = belowDoorSwing(geo, fix.plan, d, c.index)
        sectors.push(s.sector.map(([x, z]: Pt) => [x, s.y + 0.012, z]))
      }
      continue
    }
    const it = fix.plan.items.find((i) => i.id === c.itemId)
    if (!it) continue
    itemId ??= it.id
    if (it.type === 'wall') {
      const s = wallDoorSwing(geo, it)
      if (s) sectors.push(s.sector.map(([x, z]: Pt) => [x, s.y + 0.012, z]))
    }
  }
  return { plan: fix.plan, itemId, sectors }
}

/** Codes there are no fixes for (by design): see `candidates`. */
export const NO_FIX_CODES: readonly WarningCode[] = ['stairs-steep-rise', 'wall-on-rafter']

