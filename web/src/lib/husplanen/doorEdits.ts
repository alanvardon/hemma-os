// Editing the doors on the floor below (plan 212): add, remove, change, and
// move to another wall. Pure: each returns a new plan, or the same plan when
// there is nothing to change.
//
// A door has no id. It is known by its place in the list, and so is its
// "measured" mark (`options.measured.D3` belongs to the third door), so
// removing a door has to move the marks of the doors after it.

import type { Geometry } from './attic'
import { hallRect } from './below'
import { cleanDoorName, defaultSwing, DOORS_MAX, type BelowDoor, type PlanV2 } from './plan'

const NEW_DOOR: Readonly<BelowDoor> = Object.freeze({ wall: 'S', at: 1.5, w: 0.82, kind: 'door', flip: false, swing: 'room' })

const withDoors = (plan: PlanV2, doors: BelowDoor[], measured = plan.options.measured): PlanV2 => ({
  ...plan,
  options: { ...plan.options, measured, below: { ...plan.options.below, doors } },
})

/** The door a measured mark belongs to, counted from 1; null for every other mark. */
const doorNumber = (code: string): number | null => (/^D\d+$/.test(code) ? Number(code.slice(1)) : null)

/** Rename or drop the door marks: `move` gives a door's new number, or null when its mark goes. */
function moveMarks(measured: PlanV2['options']['measured'], move: (n: number) => number | null): PlanV2['options']['measured'] {
  const out: PlanV2['options']['measured'] = {}
  for (const [code, when] of Object.entries(measured)) {
    const n = doorNumber(code)
    const to = n === null ? null : move(n)
    if (n === null) out[code] = when
    else if (to !== null) out['D' + to] = when
  }
  return out
}

/**
 * Add an ordinary door in the south wall, last in the list. A plan holds at
 * most DOORS_MAX doors: at the limit the same plan comes back.
 */
export function addDoor(plan: PlanV2): PlanV2 {
  const { doors } = plan.options.below
  if (doors.length >= DOORS_MAX) return plan
  // Removing a door used to leave its mark behind; a new door is never measured already.
  const measured = moveMarks(plan.options.measured, (n) => (n <= doors.length ? n : null))
  return withDoors(plan, [...doors, { ...NEW_DOOR }], measured)
}

/** Remove a door. Its measured mark goes with it, and the later doors' marks move down one. */
export function removeDoor(plan: PlanV2, index: number): PlanV2 {
  const { doors } = plan.options.below
  if (!doors[index]) return plan
  const gone = index + 1
  const measured = moveMarks(plan.options.measured, (n) => (n === gone || n > doors.length ? null : n > gone ? n - 1 : n))
  return withDoors(plan, doors.filter((_, i) => i !== index), measured)
}

/**
 * Change one door. A name is cleaned as the plan stores it, and an empty one
 * takes the name away. A new type starts with its usual swing unless the patch
 * gives one.
 */
export function patchDoor(plan: PlanV2, index: number, patch: Partial<BelowDoor>): PlanV2 {
  const { doors } = plan.options.below
  const door = doors[index]
  if (!door) return plan
  const next: BelowDoor = { ...door, ...patch }
  if (patch.kind && patch.kind !== door.kind && !patch.swing) next.swing = defaultSwing(patch.kind)
  if ('name' in patch) {
    const name = cleanDoorName(patch.name)
    if (name) next.name = name
    else delete next.name
  }
  return withDoors(plan, doors.map((d, i) => (i === index ? next : d)))
}

/**
 * Move a door to another wall. It keeps its distance along the wall when it
 * fits there, else it is centred (a wall narrower than the door: it starts at
 * the corner). Its measured mark goes when the number it stands for no longer
 * holds: the west end is measured from another corner than the long walls, and a
 * centred door is not where it was measured.
 */
export function moveDoorToWall(plan: PlanV2, geo: Geometry, index: number, wall: BelowDoor['wall']): PlanV2 {
  const door = plan.options.below.doors[index]
  if (!door || door.wall === wall) return plan
  const hall = hallRect(geo, plan.options.below)
  const length = wall === 'W' ? hall.zb - hall.za : geo.L - hall.xw
  const half = door.w / 2
  const fits = door.at - half >= -1e-9 && door.at + half <= length + 1e-9
  const at = fits ? door.at : Math.round(Math.max(half, length / 2) * 1000) / 1000
  const moved = patchDoor(plan, index, { wall, at })
  if (fits && wall !== 'W' && door.wall !== 'W') return moved
  return withDoors(moved, moved.options.below.doors, moveMarks(moved.options.measured, (n) => (n === index + 1 ? null : n)))
}
