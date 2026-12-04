// Words for a suggested fix (plan 152): what changes, in plain words with
// before → after numbers ("Move 55 cm west and 75 cm toward the middle, 85 cm
// wide, 6 steps before the turn"), and what it does for the issue ("Headroom
// 163 → 209 cm"). The numbers come from lib/husplanen/fixes.ts; the words from
// ./textMessages.ts (sv + en).

import type { BelowDoor, Item, PlanV2 } from '../../lib/husplanen/plan'
import type { Fix, FixChange, FixEffect } from '../../lib/husplanen/fixes'
import { fmt } from './fmt'
import type { TextMessages } from './textMessages'

const nf = new Intl.NumberFormat('sv-SE', { maximumFractionDigits: 1 })
const n = (v: number): string => nf.format(v)
const cmOf = (m: number): number => Math.round(m * 100)
/** Lengths: "85 cm" below a metre, "1,80 m" from a metre up. */
const len = (m: number): string => (m < 1 - 1e-9 ? `${cmOf(m)} cm` : `${fmt(m)} m`)

/** "55 cm west and 75 cm toward the middle" for a move from (x0, z0) to (x1, z1). */
function moveWords(x0: number, z0: number, x1: number, z1: number, t: TextMessages): string | null {
  const F = t.fix
  const parts: string[] = []
  const dx = cmOf(x1) - cmOf(x0)
  const dz = cmOf(z1) - cmOf(z0)
  if (dx) parts.push(F.cmDir(Math.abs(dx), dx > 0 ? F.east : F.west))
  if (dz) {
    // toward the middle: closer to the ridge line (z = 0) without crossing it
    const middle = Math.abs(z1) < Math.abs(z0) - 1e-9 && z1 * z0 >= 0
    parts.push(F.cmDir(Math.abs(dz), middle ? F.middle : dz > 0 ? F.south : F.north))
  }
  return parts.length ? parts.join(F.and) : null
}

const cap = (s: string): string => s.charAt(0).toUpperCase() + s.slice(1)

/** The clauses for one item's change, in reading order. */
function itemWords(before: Item, after: Item, t: TextMessages): string[] {
  const F = t.fix
  const b = before as unknown as Record<string, number | string | boolean>
  const a = after as unknown as Record<string, number | string | boolean>
  const changed = (k: string) => b[k] !== a[k]
  const out: string[] = []
  if (after.type === 'wall') {
    const w = before as Extract<Item, { type: 'wall' }>
    if (changed('doorZ')) {
      const m = moveWords(0, w.doorZ, 0, after.doorZ, t)
      out.push(F.moveDoor(m))
    }
    if (changed('hinge')) out.push(F.hingePartition(after.hinge === 'N' ? F.sideName.north : F.sideName.south))
    if (changed('swingTo')) out.push(F.swingPartition(after.swingTo === 'E' ? F.toward.east : F.toward.west))
    return out
  }
  if (after.type === 'skylight') {
    if (changed('bay')) out.push(F.moveToBay(after.bay + 1))
    if (changed('size')) out.push(F.sizeUsed(after.size))
    if (changed('bottom')) out.push(F.bottomEdge(cmOf(after.bottom)))
    return out
  }
  if (after.type === 'closet') {
    if (changed('fit') && !after.fit) out.push(F.setByHand)
    if (changed('fit') && after.fit) out.push(F.fitAround)
    if (!after.fit && changed('d')) out.push(F.deep(len(after.d)))
    if (!after.fit && changed('len')) out.push(F.long(len(after.len)))
    return out
  }
  if ('x' in after && 'z' in after && (changed('x') || changed('z'))) {
    const m = moveWords(b.x as number, b.z as number, after.x, after.z, t)
    if (m) out.push(F.move(m))
  }
  if (changed('rot')) out.push(after.type === 'spiral' ? F.bottomStepFacing(F.compass[after.rot] ?? `${after.rot}°`) : F.turnTo(after.rot))
  if (changed('turn')) out.push(F.turn[String(a.turn)] ?? String(a.turn))
  if (changed('w')) out.push(after.type === 'storage' ? F.long(len(a.w as number)) : F.wide(len(a.w as number)))
  if (changed('d')) out.push(after.type === 'spiral' ? F.across(len(a.d as number)) : F.deep(len(a.d as number)))
  if (changed('h')) out.push(F.tall(len(a.h as number)))
  if (changed('a')) out.push(F.stepsBeforeTurn(a.a as number))
  if (changed('deg')) out.push(F.degTotal(a.deg as number))
  if (changed('risers')) out.push(F.steps(a.risers as number))
  if (changed('run')) out.push(F.opening(len(a.run as number)))
  if (changed('wrap')) out.push(a.wrap ? F.wrapOn : F.wrapOff)
  // "Make it 1,80 m tall" reads better than a bare "1,80 m tall" when it is the only change
  if (out.length === 1 && /^\d/.test(out[0])) out[0] = F.makeIt(out[0])
  return out
}

function doorWords(index: number, before: BelowDoor, after: BelowDoor, t: TextMessages): string[] {
  const F = t.fix
  const name = F.doorBelow(before.kind === 'panel' ? F.cupboardDoor : F.door, index + 1, F.wallName[before.wall])
  const out: string[] = []
  if (before.flip !== after.flip) {
    // the hinge's local x is +w/2 with `flip`; local +x is east on the north wall, west on the south wall, north at the west end
    const plus = after.flip
    const side = after.wall === 'N' ? (plus ? 'east' : 'west') : after.wall === 'S' ? (plus ? 'west' : 'east') : plus ? 'north' : 'south'
    out.push(F.hingeDoor(name, F.sideName[side]))
  }
  if (before.swing !== after.swing) out.push(F.swingInto(out.length ? null : name, after.swing === 'hall' ? F.hallway : F.room))
  return out.length === 2 ? [`${out[0]} ${out[1]}`] : out
}

/** One sentence: what the fix changes. */
export function fixDescription(fix: Pick<Fix, 'changes' | 'plan'>, plan: PlanV2, t: TextMessages): string {
  const parts: string[] = []
  for (const c of fix.changes) parts.push(...changeWords(c, plan, fix.plan, t))
  return cap(parts.join(', ')) || t.fix.changeIt
}

function changeWords(c: FixChange, plan: PlanV2, after: PlanV2, t: TextMessages): string[] {
  if (c.kind === 'below-door') {
    const b = plan.options.below.doors[c.index]
    const a = after.options.below.doors[c.index]
    return b && a ? doorWords(c.index, b, a, t) : []
  }
  const b = plan.items.find((i) => i.id === c.itemId)
  const a = after.items.find((i) => i.id === c.itemId)
  return b && a ? itemWords(b, a, t) : []
}

/** The effect line: "Headroom 163 → 209 cm", or what the fix does when there is no number. */
export function fixEffect(fix: Pick<Fix, 'effect' | 'clears' | 'target'>, t: TextMessages): string {
  const F = t.fix
  const e: FixEffect | null = fix.effect
  let line: string
  if (e && e.metric === 'down' && !Number.isFinite(e.after)) line = F.noLongerOver
  else if (e && e.metric === 'reach' && e.after === 0) line = F.solidFloor
  else if (e && Number.isFinite(e.before) && Number.isFinite(e.after)) line = F.beforeAfter(F.metric[e.metric], n(e.before), n(e.after))
  else line = fix.target.code === 'door-swing-blocked' ? F.doorClear : F.clears
  if (fix.clears.includes('stair-free-height') && fix.target.rule !== 'stair-free-height') line += F.meetsFreeHeight
  return line
}
