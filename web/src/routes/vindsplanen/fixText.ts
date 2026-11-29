// English words for a suggested fix (plan 152): what changes, in plain words
// with before → after numbers ("Move 55 cm west and 75 cm toward the middle,
// 85 cm wide, 6 steps before the turn"), and what it does for the issue
// ("Headroom 163 → 209 cm"). The numbers come from lib/vindsplanen/fixes.ts.

import type { BelowDoor, Item, PlanV2 } from '../../lib/vindsplanen/plan'
import type { Fix, FixChange, FixEffect, FixMetric } from '../../lib/vindsplanen/fixes'
import { fmt } from './fmt'

const nf = new Intl.NumberFormat('sv-SE', { maximumFractionDigits: 1 })
const n = (v: number): string => nf.format(v)
const cmOf = (m: number): number => Math.round(m * 100)
/** Lengths: "85 cm" below a metre, "1,80 m" from a metre up. */
const len = (m: number): string => (m < 1 - 1e-9 ? `${cmOf(m)} cm` : `${fmt(m)} m`)

const COMPASS: Record<number, string> = { 0: 'east', 45: 'north-east', 90: 'north', 135: 'north-west', 180: 'west', 225: 'south-west', 270: 'south', 315: 'south-east' }
const WALL_NAME: Record<BelowDoor['wall'], string> = { N: 'north wall', S: 'south wall', W: 'west end' }
const TURN: Record<string, string> = { L: 'turn left', R: 'turn right', N: 'no turn (straight)' }

/** "55 cm west and 75 cm toward the middle" for a move from (x0, z0) to (x1, z1). */
function moveWords(x0: number, z0: number, x1: number, z1: number): string | null {
  const parts: string[] = []
  const dx = cmOf(x1) - cmOf(x0)
  const dz = cmOf(z1) - cmOf(z0)
  if (dx) parts.push(`${Math.abs(dx)} cm ${dx > 0 ? 'east' : 'west'}`)
  if (dz) {
    // toward the middle: closer to the ridge line (z = 0) without crossing it
    const middle = Math.abs(z1) < Math.abs(z0) - 1e-9 && z1 * z0 >= 0
    parts.push(`${Math.abs(dz)} cm ${middle ? 'toward the middle' : dz > 0 ? 'south' : 'north'}`)
  }
  return parts.length ? parts.join(' and ') : null
}

const cap = (s: string): string => s.charAt(0).toUpperCase() + s.slice(1)

/** The clauses for one item's change, in reading order. */
function itemWords(before: Item, after: Item): string[] {
  const b = before as unknown as Record<string, number | string | boolean>
  const a = after as unknown as Record<string, number | string | boolean>
  const changed = (k: string) => b[k] !== a[k]
  const out: string[] = []
  if (after.type === 'wall') {
    const w = before as Extract<Item, { type: 'wall' }>
    if (changed('doorZ')) {
      const m = moveWords(0, w.doorZ, 0, after.doorZ)
      out.push(`move the door ${m ?? ''}`.trim())
    }
    if (changed('hinge')) out.push(`hinge the partition door on the ${after.hinge === 'N' ? 'north' : 'south'} side`)
    if (changed('swingTo')) out.push(`make the partition door open toward the ${after.swingTo === 'E' ? 'east' : 'west'}`)
    return out
  }
  if (after.type === 'skylight') {
    if (changed('bay')) out.push(`move it to bay ${after.bay + 1}`)
    if (changed('size')) out.push(`use the ${after.size} size`)
    if (changed('bottom')) out.push(`bottom edge at ${cmOf(after.bottom)} cm`)
    return out
  }
  if (after.type === 'closet') {
    if (changed('fit') && !after.fit) out.push('set its size by hand')
    if (changed('fit') && after.fit) out.push('fit it around the stairs and the window')
    if (!after.fit && changed('d')) out.push(`${len(after.d)} deep`)
    if (!after.fit && changed('len')) out.push(`${len(after.len)} long`)
    return out
  }
  if ('x' in after && 'z' in after && (changed('x') || changed('z'))) {
    const m = moveWords(b.x as number, b.z as number, after.x, after.z)
    if (m) out.push(`move ${m}`)
  }
  if (changed('rot')) out.push(after.type === 'spiral' ? `bottom step facing ${COMPASS[after.rot] ?? `${after.rot}°`}` : `turn it to ${after.rot}°`)
  if (changed('turn')) out.push(TURN[String(a.turn)] ?? String(a.turn))
  if (changed('w')) out.push(after.type === 'storage' ? `${len(a.w as number)} long` : `${len(a.w as number)} wide`)
  if (changed('d')) out.push(after.type === 'spiral' ? `${len(a.d as number)} across` : `${len(a.d as number)} deep`)
  if (changed('h')) out.push(`${len(a.h as number)} tall`)
  if (changed('a')) out.push(`${a.a} ${a.a === 1 ? 'step' : 'steps'} before the turn`)
  if (changed('deg')) out.push(`${a.deg}° turn in total`)
  if (changed('risers')) out.push(`${a.risers} steps`)
  if (changed('run')) out.push(`opening ${len(a.run as number)} long`)
  if (changed('wrap')) out.push(a.wrap ? 'fill the corner by the stairs' : 'leave the corner by the stairs open')
  // "Make it 1,80 m tall" reads better than a bare "1,80 m tall" when it is the only change
  if (out.length === 1 && /^\d/.test(out[0])) out[0] = `make it ${out[0]}`
  return out
}

function doorWords(index: number, before: BelowDoor, after: BelowDoor): string[] {
  const name = `${before.kind === 'panel' ? 'cupboard door' : 'door'} ${index + 1} below (${WALL_NAME[before.wall]})`
  const out: string[] = []
  if (before.flip !== after.flip) {
    // the hinge's local x is +w/2 with `flip`; local +x is east on the north wall, west on the south wall, north at the west end
    const plus = after.flip
    const side = after.wall === 'N' ? (plus ? 'east' : 'west') : after.wall === 'S' ? (plus ? 'west' : 'east') : plus ? 'north' : 'south'
    out.push(`hinge ${name} on the ${side} side`)
  }
  if (before.swing !== after.swing) out.push(`${out.length ? 'and make it' : `make ${name}`} open into the ${after.swing === 'hall' ? 'hallway' : 'room'}`)
  return out.length === 2 ? [`${out[0]} ${out[1]}`] : out
}

/** One sentence: what the fix changes. */
export function fixDescription(fix: Pick<Fix, 'changes' | 'plan'>, plan: PlanV2): string {
  const parts: string[] = []
  for (const c of fix.changes) parts.push(...changeWords(c, plan, fix.plan))
  return cap(parts.join(', ')) || 'Change it'
}

function changeWords(c: FixChange, plan: PlanV2, after: PlanV2): string[] {
  if (c.kind === 'below-door') {
    const b = plan.options.below.doors[c.index]
    const a = after.options.below.doors[c.index]
    return b && a ? doorWords(c.index, b, a) : []
  }
  const b = plan.items.find((i) => i.id === c.itemId)
  const a = after.items.find((i) => i.id === c.itemId)
  return b && a ? itemWords(b, a) : []
}

const METRIC: Record<FixMetric, string> = {
  head: 'Headroom',
  down: 'Headroom above the old stairs',
  free: 'Walk-past width',
  landing: 'Headroom under the landing',
  going: 'Step depth',
  rise: 'Step height',
  blondel: '2 × rise + going',
  door: 'Door height',
  front: 'Height at the front',
  depth: 'Depth inside',
  sill: 'Sill height',
  reach: 'Reach over the stairwell',
}

/** The effect line: "Headroom 163 → 209 cm", or what the fix does when there is no number. */
export function fixEffect(fix: Pick<Fix, 'effect' | 'clears' | 'target'>): string {
  const e: FixEffect | null = fix.effect
  let line: string
  if (e && e.metric === 'down' && !Number.isFinite(e.after)) line = 'No longer over the old stairs'
  else if (e && e.metric === 'reach' && e.after === 0) line = 'Starts on solid floor'
  else if (e && Number.isFinite(e.before) && Number.isFinite(e.after)) line = `${METRIC[e.metric]} ${n(e.before)} → ${n(e.after)} cm`
  else line = fix.target.code === 'door-swing-blocked' ? 'The door swings clear' : 'Clears the warning'
  if (fix.clears.includes('stair-free-height') && fix.target.rule !== 'stair-free-height') line += ' · meets the 2 m free-height rule'
  return line
}

export const NO_FIX_TEXT = 'No simple fix found — try moving it by hand.'
