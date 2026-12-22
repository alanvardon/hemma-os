import { describe, expect, it } from 'vitest'
import { canStand, ceilingAt, EYE_HEIGHT, roomFrom, sameLayout, startWalk, stepWalk, type RoomLayout, type Walker } from './roomWalk'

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
