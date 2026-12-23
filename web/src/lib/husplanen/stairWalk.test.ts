import { describe, expect, it } from 'vitest'
import { examplePlan, type PlanV2 } from './plan'
import { resolvePlan } from './resolve'
import { footing, headroom, pointAt, roomFrom, sameHallway, startWalk, stepWalk, type Walker } from './roomWalk'
import type { Pt } from './stairs'

// A fictional house: a wall with a door across the attic, and curved stairs down to the hallway
function plan(): PlanV2 {
  const p = examplePlan()
  p.options.below = { ...p.options.below, ceil: 2.4, slab: 0.3, oldW: 1 } // the old stairs as wide as their opening
  p.items = [
    { id: 'wall', type: 'wall', x: 4.9, door: true, doorZ: 0, hinge: 'N', swingTo: 'E' },
    { id: 'up', type: 'curved', x: 5.7, z: -0.8, rot: 0, turn: 'R', a: 5, w: 0.7, risers: 13 },
  ]
  return p
}
const house = resolvePlan(plan())
const room = roomFrom(house, true, true)
const [up] = house.stairs, old = house.oldStairs
const middle = (poly: Pt[]): Pt => [poly.reduce((s, p) => s + p[0], 0) / poly.length, poly.reduce((s, p) => s + p[1], 0) / poly.length]
const still = { f: 0, s: 0, turn: 0 }

/** Walk by tapping one spot after another; says where each stage ended. */
function walk(from: Walker, spots: Pt[]): Walker[] {
  let w = from
  return spots.map(([x, z]) => {
    w = { ...w, goal: { x, z } }
    for (let t = 0; w.goal && t < 12; t += 1 / 60) w = stepWalk(room, w, still, 1 / 60)
    return w
  })
}
const down = [...up.treads].reverse(), hall = -2.7
const [x1, z1] = middle(up.top), ahead = middle(up.treads.at(-1)!.poly)
// Half a metre on to the attic floor, straight on from the last step
const len = Math.hypot(x1 - ahead[0], z1 - ahead[1])
const landing: Pt = [x1 + ((x1 - ahead[0]) / len) * 0.5, z1 + ((z1 - ahead[1]) / len) * 0.5]
const start: Walker = { ...startWalk(room), x: landing[0], z: landing[1] }

describe('walking down the stairs', () => {
  it('steps down one riser at a time to the hallway, and back up', () => {
    const route = down.map((t) => middle(t.poly))
    const seen = walk(start, route)
    seen.forEach((w, i) => expect(w.feet).toBeCloseTo(down[i].y))
    const foot = middle(up.treads[0].front), below = walk(seen.at(-1)!, [[foot[0] - 0.4, foot[1]]])[0]
    expect(below.feet).toBeCloseTo(hall)
    expect(below.eye - below.feet).toBeCloseTo(1.62, 1)
    const back = walk(below, [...[...route].reverse(), landing]).at(-1)!
    expect(back.feet).toBe(0)
    expect(Math.hypot(back.x - landing[0], back.z - landing[1])).toBeLessThan(0.1)
  })

  it('takes the old stairs on to the ground floor', () => {
    const top = middle(old.nosing), first = middle(old.treads.at(-1)!.poly)
    const out: Pt = [top[0], top[1] + Math.sign(top[1] - first[1]) * 0.3]
    const from: Walker = { ...start, x: out[0], z: out[1], feet: hall, eye: hall + 1.62 }
    const seen = walk(from, [...old.treads].reverse().map((t) => middle(t.poly)))
    expect(seen.at(-1)!.feet).toBeCloseTo(old.treads[0].y)
    const last = old.treads[0], [a, b] = last.front, on = middle(last.poly)
    const off: Pt = [a[0] + b[0] - on[0], a[1] + b[1] - on[1]]
    expect(walk(seen.at(-1)!, [off])[0].feet).toBeCloseTo(old.foot)
  })

  it('never falls: through the opening, off a flight, or into the old stairwell', () => {
    // Off the side of the first flight
    const step = up.treads[3], [x, z] = middle(step.poly)
    for (const dz of [-0.6, 0.6]) expect(footing(room, x, z + dz, step.y)).not.toBeCloseTo(hall)
    // From the attic into the opening where the steps lie far below
    const [lx, lz] = middle(up.treads[2].poly)
    expect(footing(room, lx, lz, 0)).toBeUndefined()
    // Straight ahead, whichever way one faces, nobody ends up on another floor than where they stand
    for (let yaw = 0; yaw < 6.2; yaw += 0.4) {
      let w: Walker = { ...start, x: x1 - 0.9, z: landing[1], yaw, feet: 0 }
      if (footing(room, w.x, w.z, 0) !== 0) continue
      for (let t = 0; t < 4; t += 1 / 60) w = stepWalk(room, w, { ...still, f: 1 }, 1 / 60)
      expect(w.feet === 0 || house.lower.floors.some((f) => f.y === w.feet)).toBe(true)
    }
  })

  it('ducks under the stairs, but not where there is no room at all', () => {
    const low = headroom(room, ...middle(up.treads[2].poly), hall)
    expect(low).toBeLessThan(0.7)
    expect(footing(room, ...middle(up.treads[2].poly), hall)).toBeUndefined()
  })

  it('finds the step or floor under a tap, the nearest first', () => {
    const step = up.treads[8], [x, z] = middle(step.poly)
    expect(pointAt(room, [x, 1.6, z], [0, -1, 0])).toEqual({ x, z })
    expect(pointAt(room, [x, 1.6, z], [0, 1, 0])).toBeUndefined()
    expect(pointAt(room, [2, 1.6, 0], [0.5, -1, 0])).toEqual({ x: expect.closeTo(2.8), z: 0 })
  })

  it('keeps the stairs shut when no hallway was baked', () => {
    const shut = roomFrom(house, true)
    expect(footing(shut, ...middle(down[0].poly), 0)).toBeUndefined()
  })

  it('notices a changed hallway', () => {
    expect(sameHallway(house, resolvePlan(plan()))).toBe(true)
    const p = plan()
    p.options.below = { ...p.options.below, ceil: 2.5 }
    expect(sameHallway(house, resolvePlan(p))).toBe(false)
    expect(sameHallway(house, { ...house, below: undefined })).toBe(false)
  })
})
