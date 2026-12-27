import { describe, expect, it } from 'vitest'
import { ATTIC_DEF, deriveGeometry } from './attic'
import { BELOW_DOORS, hallRect } from './below'
import { addDoor, moveDoorToWall, patchDoor, removeDoor } from './doorEdits'
import { DOORS_MAX, examplePlan, sanitizePlan, type BelowDoor, type PlanV2 } from './plan'

const geo = deriveGeometry(ATTIC_DEF)

const withDoors = (doors: BelowDoor[], measured: Record<string, string> = {}): PlanV2 => {
  const p = examplePlan()
  return { ...p, options: { ...p.options, measured, below: { ...p.options.below, doors } } }
}
const sevenDoors = (): BelowDoor[] => BELOW_DOORS.map((d) => ({ ...d }))
const doorsOf = (p: PlanV2) => p.options.below.doors

describe('addDoor', () => {
  it('adds an ordinary door in the south wall, last, and leaves the input alone', () => {
    const plan = withDoors(sevenDoors(), { D3: '2026-11-02' })
    const before = structuredClone(plan)
    const out = addDoor(plan)
    expect(doorsOf(out)).toHaveLength(8)
    expect(doorsOf(out)[7]).toEqual({ wall: 'S', at: 1.5, w: 0.82, kind: 'door', flip: false, swing: 'room' })
    expect(out.options.measured).toEqual({ D3: '2026-11-02' })
    expect(plan).toEqual(before)
    expect(sanitizePlan(out)).toEqual(sanitizePlan(JSON.parse(JSON.stringify(out))))
  })

  it('a new door is never already measured: a mark left behind by a door removed earlier goes', () => {
    // before plan 212, removing door 8 left its mark D8 in the plan
    const out = addDoor(withDoors(sevenDoors(), { D7: '2026-11-02', D8: '2026-10-01', B1: '2026-09-09' }))
    expect(out.options.measured).toEqual({ D7: '2026-11-02', B1: '2026-09-09' })
  })

  it('stops at the most doors a plan can hold, returning the same plan', () => {
    const full = withDoors(Array.from({ length: DOORS_MAX }, () => ({ ...BELOW_DOORS[0] })))
    expect(DOORS_MAX).toBe(20)
    expect(addDoor(full)).toBe(full)
    const almost = withDoors(Array.from({ length: DOORS_MAX - 1 }, () => ({ ...BELOW_DOORS[0] })))
    expect(doorsOf(addDoor(almost))).toHaveLength(DOORS_MAX)
  })
})

describe('removeDoor (D7: the marks follow their doors)', () => {
  it('removing door 3 of 7 with doors 3 and 5 measured leaves only the old door 5 marked, as door 4', () => {
    const doors = sevenDoors()
    doors[4] = { ...doors[4], name: 'Badrum' }
    const out = removeDoor(withDoors(doors, { D3: '2026-11-02', D5: '2026-11-05' }), 2)
    expect(doorsOf(out)).toHaveLength(6)
    expect(doorsOf(out)[3]).toEqual({ ...BELOW_DOORS[4], name: 'Badrum' })
    expect(out.options.measured).toEqual({ D4: '2026-11-05' })
  })

  it('keeps the earlier doors and every other mark exactly', () => {
    const measured = { A1: 'earlier', B9: '2026-11-01', W2: '2026-11-01', D1: '2026-11-02', D2: '2026-11-03', D6: '2026-11-06', D7: '2026-11-07' }
    const out = removeDoor(withDoors(sevenDoors(), measured), 5)
    expect(out.options.measured).toEqual({ A1: 'earlier', B9: '2026-11-01', W2: '2026-11-01', D1: '2026-11-02', D2: '2026-11-03', D6: '2026-11-07' })
  })

  it('first, last and only door', () => {
    const plan = withDoors(sevenDoors(), { D1: '2026-11-01', D2: '2026-11-02', D7: '2026-11-07' })
    expect(removeDoor(plan, 0).options.measured).toEqual({ D1: '2026-11-02', D6: '2026-11-07' })
    expect(removeDoor(plan, 6).options.measured).toEqual({ D1: '2026-11-01', D2: '2026-11-02' })
    const none = removeDoor(withDoors([{ ...BELOW_DOORS[0] }], { D1: '2026-11-01' }), 0)
    expect(doorsOf(none)).toEqual([])
    expect(none.options.measured).toEqual({})
  })

  it('two-digit door numbers move as numbers, not as text', () => {
    const doors = Array.from({ length: 12 }, () => ({ ...BELOW_DOORS[0] }))
    const out = removeDoor(withDoors(doors, { D1: 'one', D9: 'nine', D10: 'ten', D12: 'twelve' }), 1)
    expect(out.options.measured).toEqual({ D1: 'one', D8: 'nine', D9: 'ten', D11: 'twelve' })
  })

  it('a mark beyond the last door does not land on a real one', () => {
    expect(removeDoor(withDoors(sevenDoors(), { D8: '2026-10-01' }), 0).options.measured).toEqual({})
  })

  it('an index that is not a door returns the same plan; the input is never changed', () => {
    const plan = withDoors(sevenDoors(), { D3: '2026-11-02' })
    const before = structuredClone(plan)
    for (const i of [-1, 7, 1.5, Number.NaN]) expect(removeDoor(plan, i)).toBe(plan)
    removeDoor(plan, 2)
    expect(plan).toEqual(before)
  })
})

describe('patchDoor', () => {
  it('names a door, cleaned the way the plan stores it, and takes the name away again', () => {
    const named = patchDoor(withDoors(sevenDoors()), 2, { name: '  Stora   badrummet ' })
    expect(doorsOf(named)[2]).toEqual({ ...BELOW_DOORS[2], name: 'Stora badrummet' })
    expect(sanitizePlan(named)).toEqual(named)
    for (const empty of ['', '   ', undefined]) {
      const bare = doorsOf(patchDoor(named, 2, { name: empty }))[2]
      expect(bare).toEqual(BELOW_DOORS[2])
      expect('name' in bare).toBe(false)
    }
  })

  it('leaves the name alone when the patch is about something else', () => {
    const named = patchDoor(withDoors(sevenDoors()), 2, { name: 'Kök' })
    expect(doorsOf(patchDoor(named, 2, { flip: true }))[2]).toEqual({ ...BELOW_DOORS[2], name: 'Kök', flip: true })
  })

  it('a new type starts with its usual swing, unless the patch says which', () => {
    const plan = withDoors(sevenDoors())
    expect(doorsOf(patchDoor(plan, 0, { kind: 'panel' }))[0]).toMatchObject({ kind: 'panel', swing: 'hall' })
    expect(doorsOf(patchDoor(plan, 0, { kind: 'panel', swing: 'room' }))[0]).toMatchObject({ kind: 'panel', swing: 'room' })
    // the same type again keeps a swing chosen by hand
    const turned = patchDoor(plan, 0, { swing: 'hall' })
    expect(doorsOf(patchDoor(turned, 0, { kind: 'door' }))[0].swing).toBe('hall')
  })

  it('an index that is not a door returns the same plan; the input is never changed', () => {
    const plan = withDoors(sevenDoors())
    const before = structuredClone(plan)
    expect(patchDoor(plan, 7, { name: 'Kök' })).toBe(plan)
    expect(patchDoor(plan, -1, { name: 'Kök' })).toBe(plan)
    patchDoor(plan, 0, { name: 'Kök' })
    expect(plan).toEqual(before)
  })
})

describe('moveDoorToWall', () => {
  const plan = withDoors(sevenDoors())
  const h = hallRect(geo, plan.options.below)
  const west = h.zb - h.za
  const long = geo.L - h.xw

  it('keeps the distance when the door fits the new wall', () => {
    const out = doorsOf(moveDoorToWall(plan, geo, 0, 'N'))[0]
    expect(out).toEqual({ ...BELOW_DOORS[0], wall: 'N' })
  })

  it('centres a door that would stick out of the shorter end wall', () => {
    expect(BELOW_DOORS[3].at + BELOW_DOORS[3].w / 2).toBeGreaterThan(west)
    const out = doorsOf(moveDoorToWall(plan, geo, 3, 'W'))[3]
    expect(out.wall).toBe('W')
    expect(out.at).toBeCloseTo(west / 2, 3)
    expect(out.at - out.w / 2).toBeGreaterThanOrEqual(0)
    expect(out.at + out.w / 2).toBeLessThanOrEqual(west)
  })

  it('a door wider than the wall starts at the corner', () => {
    const wide = withDoors([{ ...BELOW_DOORS[0], at: 4, w: 2 }])
    const narrow: PlanV2 = { ...wide, options: { ...wide.options, below: { ...wide.options.below, hall: 0.6, sw: 0.6 } } }
    const r = hallRect(geo, narrow.options.below)
    expect(r.zb - r.za).toBeLessThan(2)
    expect(doorsOf(moveDoorToWall(narrow, geo, 0, 'W'))[0].at).toBe(1)
  })

  it('a door just touching the far corner still fits', () => {
    const flush = withDoors([{ ...BELOW_DOORS[4], at: long - 0.4, w: 0.8 }])
    expect(doorsOf(moveDoorToWall(flush, geo, 0, 'S'))[0].at).toBe(long - 0.4)
  })

  it('stays measured between the long walls, but not when it is measured from another corner or had to be centred', () => {
    const marks = { D1: '2026-11-02', D4: '2026-11-03', D5: '2026-11-04', B1: '2026-11-01' }
    const measured = withDoors(sevenDoors(), marks)
    // north and south are both measured from the east wall
    expect(moveDoorToWall(measured, geo, 0, 'N').options.measured).toEqual(marks)
    // the west end is measured from the north wall, both ways
    expect(moveDoorToWall(measured, geo, 0, 'W').options.measured).toEqual({ D4: '2026-11-03', D5: '2026-11-04', B1: '2026-11-01' })
    expect(moveDoorToWall(measured, geo, 4, 'N').options.measured).toEqual({ D1: '2026-11-02', D4: '2026-11-03', B1: '2026-11-01' })
  })

  it('the same wall, or an index that is not a door, returns the same plan', () => {
    expect(moveDoorToWall(plan, geo, 0, 'S')).toBe(plan)
    expect(moveDoorToWall(plan, geo, 9, 'N')).toBe(plan)
  })
})
