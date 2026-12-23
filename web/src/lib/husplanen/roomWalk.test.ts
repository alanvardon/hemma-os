import { describe, expect, it } from 'vitest'
import { canStand, ceilingAt, doorOpen, EYE_HEIGHT, roomFrom, sameLanding, sameLayout, startWalk, stepWalk, widen, type RoomLayout, type Walker } from './roomWalk'

const box = (type: string, x0: number, x1: number, z0: number, z1: number) => ({ type, corners: [[x0, z0], [x1, z0], [x1, z1], [x0, z1]] })
const plan: RoomLayout = {
  geo: { KZ: 1.5 }, ceiling: { ridge: 2.4, knee: 0.9 }, partitions: [{ x: 5, t: 0.1 }],
  furniture: [box('bed', 0, 2, -0.8, 0.8), box('rug', 2.2, 3.4, -0.6, 0.6)],
  windows: [{ slope: 'S', x0: 1.4, x1: 2.2, s0: 1.3, s1: 2.5 }], materials: { floor: 'oak', walls: 'white' },
}
const room = roomFrom(plan)
const go = (w: Walker, k: Parameters<typeof stepWalk>[2], seconds: number) => {
  for (let t = 0; t < seconds; t += 1 / 60) w = stepWalk(room, w, k, 1 / 60)
  return w
}
const still = { f: 0, s: 0, turn: 0 }

// Beyond the wall at x = 5: storage to the north, an L-shaped stair opening and a closet by the gable
const whole: RoomLayout = {
  ...plan, geo: { KZ: 1.5, L: 9 }, partitions: [{ x: 5, t: 0.1, doorZ: 0, doorW: 0.8, hinge: 'N', swingTo: 'E' }],
  storage: [{ x0: 4.8, xe: 6.2, zf: -0.5, zb: -1.5, sg: -1, door: 'slide' }],
  closets: [{ x0: 8.3, x1: 9, zd: -0.3, zb: -1.5, sg: -1, E: true }],
  stairHoles: [[[6.3, -1.2], [8, -1.2], [8, 0.4], [7.3, 0.4], [7.3, -0.6], [6.3, -0.6]]],
}
const attic = roomFrom(whole, true)

describe('walking on to the landing', () => {
  const through = (shut: boolean, seconds = 10) => {
    let w: Walker = { ...startWalk(attic), yaw: -Math.PI / 2 }
    for (let t = 0; t < seconds; t += 1 / 60) w = stepWalk({ ...attic, shut }, w, { ...still, f: 1 }, 1 / 60)
    return w
  }
  it('starts in the bedroom', () => expect(startWalk(attic).x).toBeLessThan(attic.home))
  it('passes the open door but not the shut one', () => {
    expect(through(true).x).toBeLessThan(5)
    expect(through(false, 2.5).x).toBeGreaterThan(5.4)
  })
  it('opens the door to someone walking up to it, not to one who turns their back', () => {
    const by: Walker = { ...startWalk(attic), x: 4, z: 0, yaw: -Math.PI / 2 }, on = { ...still, f: 1 }
    expect(doorOpen(attic, by, still, false)).toBe(false)
    expect(doorOpen(attic, by, on, false)).toBe(true)
    expect(doorOpen(attic, { ...by, yaw: Math.PI / 2 }, on, false)).toBe(false)
    expect(doorOpen(attic, { ...by, yaw: Math.PI / 2, goal: { x: 6, z: 0 } }, still, false)).toBe(true)
    expect(doorOpen(attic, { ...by, x: 3 }, on, false)).toBe(false)
    expect(doorOpen(attic, { ...by, x: 5.6 }, still, true)).toBe(true) // stays until they have gone through
    expect(doorOpen(attic, { ...by, x: 7 }, still, true)).toBe(false)
    expect(doorOpen(room, by, on, false)).toBe(false)
  })
  it('stops at the stairs and walks round them', () => {
    expect(canStand(attic, 6.9, 0)).toBe(true) // in the corner of the L
    expect(canStand(attic, 7.2, 0)).toBe(false)
    expect(canStand(attic, 6.9, -0.5)).toBe(false)
    expect(canStand(attic, 7.6, 0.8)).toBe(true)
    expect(through(false, 12).x).toBeLessThan(7.3)
  })
  it('keeps out of the storage room, the closet and the walls beside the door', () => {
    for (const [x, z] of [[5.6, -0.6], [8.6, -0.4], [5, 0.7], [5, -0.7], [8.9, 0.5]]) expect(canStand(attic, x, z)).toBe(false)
  })
  it('notices a changed landing, and leaves the bedroom to sameLayout', () => {
    expect(sameLanding(whole, { ...whole, furniture: [] })).toBe(true)
    expect(sameLanding(whole, { ...whole, storage: [{ ...whole.storage![0], xe: 6.4 }] })).toBe(false)
    expect(sameLanding(whole, { ...whole, stairHoles: [] })).toBe(false)
    expect(sameLayout(whole, plan)).toBe(true)
  })
})

describe('roomWalk', () => {
  it('starts on free floor facing the bed', () => {
    const w = startWalk(room)
    expect(canStand(room, w.x, w.z)).toBe(true)
    expect(-Math.sin(w.yaw)).toBeCloseTo(-1)
  })
  it('stops at the bed, not inside it, and walks over the rug', () => {
    const w = go(startWalk(room), { ...still, f: 1 }, 8)
    expect(w.x).toBeGreaterThanOrEqual(2.2 - 0.001)
    expect(w.x).toBeLessThan(2.25)
  })
  it('never passes the partition', () => {
    expect(go(startWalk(room), { ...still, f: -1, fast: true }, 8).x).toBeLessThanOrEqual(room.end - 0.3)
  })
  it('ducks under the slope and stands up again at the ridge', () => {
    const low = go({ ...startWalk(room), x: 3.5 }, { ...still, s: 1 }, 6)
    expect(low.eye).toBeLessThan(ceilingAt(room, low.z))
    expect(low.eye).toBeLessThan(EYE_HEIGHT - 0.3)
    expect(go({ ...low, goal: { x: 3.5, z: 0 } }, still, 5).eye).toBeCloseTo(EYE_HEIGHT, 2)
  })
  it('walks to a tapped spot and stops there', () => {
    const w = go({ ...startWalk(room), goal: { x: 3, z: 0.3 } }, still, 5)
    expect(Math.hypot(w.x - 3, w.z - 0.3)).toBeLessThan(0.1)
    expect(w.goal).toBeNull()
  })
  it('gives up a goal it cannot reach', () => {
    const w = go({ ...startWalk(room), z: 0, goal: { x: 1, z: 0 } }, still, 8)
    expect(canStand(room, w.x, w.z)).toBe(true)
  })
  it('widens an L-shaped opening, whichever way round it is drawn', () => {
    const l: [number, number][] = [[0, 0], [2, 0], [2, 3], [1, 3], [1, 1], [0, 1]]
    const wide = [[-0.1, -0.1], [2.1, -0.1], [2.1, 3.1], [0.9, 3.1], [0.9, 1.1], [-0.1, 1.1]]
    const near = (a: number[][], b: number[][]) => a.forEach((p, k) => p.forEach((v, m) => expect(v).toBeCloseTo(b[k][m], 9)))
    near(widen(l, 0.1), wide)
    near(widen([...l].reverse(), 0.1), [...wide].reverse())
  })
  it('notices a moved bed but not a changed order', () => {
    expect(sameLayout(plan, { ...plan, furniture: [...plan.furniture].reverse() })).toBe(true)
    expect(sameLayout(plan, { ...plan, furniture: [box('bed', 0.3, 2.3, -0.8, 0.8), plan.furniture[1]] })).toBe(false)
    expect(sameLayout(plan, { ...plan, partitions: [] })).toBe(false)
  })
  it('notices another floor or window, but ignores what is beyond the bedroom', () => {
    expect(sameLayout(plan, { ...plan, materials: { walls: 'white', floor: 'oak' } })).toBe(true)
    expect(sameLayout(plan, { ...plan, materials: { ...plan.materials, floor: 'pine' } })).toBe(false)
    expect(sameLayout(plan, { ...plan, windows: [] })).toBe(false)
    expect(sameLayout(plan, { ...plan, windows: [...plan.windows, { slope: 'S', x0: 6, x1: 7, s0: 1.3, s1: 2.5 }] })).toBe(true)
    expect(sameLayout(plan, { ...plan, furniture: [...plan.furniture, box('desk', 6, 7, 0, 0.6)] })).toBe(true)
  })
})
