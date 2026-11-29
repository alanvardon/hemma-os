import { describe, expect, it } from 'vitest'
import { ATTIC_DEF, deriveGeometry } from './attic'
import { BELOW_DEF } from './below'
import { belowDoorSwing, belowLeaf, doorSwingConflicts, doorSwings, PARTITION_DOOR_W, SWING_SEGMENTS, wallDoorSwing } from './doors'
import { examplePlan, type BelowDoor, type CurvedItem, type Item, type PlanV2, type WallItem } from './plan'
import type { Pt } from './stairs'
import { curvedInfo, doorsInFront, doorSwingWarnings, planWarnings } from './warnings'

// Hand geometry on this house's defaults: L = 8.5; hallway za = −2.1 (north
// wall), zb = −1.1 + 1.3 = 0.2 (south wall), west end xw = 8.5 − 4.75 = 3.75;
// stairwell x 6.2–8.5, z −2.1 to −1.1. Floor below at y = −(2.3 + 0.28).
const geo = deriveGeometry(ATTIC_DEF)
const door = (d: Partial<BelowDoor>): BelowDoor => ({ wall: 'N', at: 2.8, w: 0.9, kind: 'door', flip: false, swing: 'room', ...d })
const planWith = (doors: BelowDoor[], items: Item[] = []): PlanV2 => {
  const p = examplePlan()
  return { ...p, items, options: { ...p.options, below: { ...BELOW_DEF, doors } } }
}
const close = (a: Pt, b: Pt) => {
  expect(a[0]).toBeCloseTo(b[0], 9)
  expect(a[1]).toBeCloseTo(b[1], 9)
}

describe('floor-below doors: the hinge is on the jamb opposite the handle (flip = handle on the left, seen from the hallway)', () => {
  const swing = (d: BelowDoor) => belowDoorSwing(geo, planWith([d]), d, 0)

  it('north wall, handle right: seen from the hallway (looking north, east on your right) the hinge is the west jamb', () => {
    // centre x = 8.5 − 2.8 = 5.70; hinge 5.70 − 0.45 = 5.25; the closed leaf reaches the handle jamb at 6.15
    const s = swing(door({}))
    close(s.hinge, [5.25, -2.1])
    close(s.closed, [6.15, -2.1])
    close(s.open, [5.25, -3.0]) // into the room, north of the wall
    close(swing(door({ swing: 'hall' })).open, [5.25, -1.2])
    close(swing(door({ flip: true })).hinge, [6.15, -2.1])
    expect(s.len).toBe(0.9)
    expect(s.floor).toBe('below')
    expect(s.y).toBeCloseTo(-2.58, 12)
    expect(s.h).toBeCloseTo(2.04, 12)
  })

  it('south wall, handle right: looking south your right is west, so the hinge is the east jamb', () => {
    // centre x = 8.5 − 2.2 = 6.30, z 0.2; hinge 6.30 + 0.41 = 6.71, handle jamb 5.89
    const s = swing(door({ wall: 'S', at: 2.2, w: 0.82 }))
    close(s.hinge, [6.71, 0.2])
    close(s.closed, [5.89, 0.2])
    close(s.open, [6.71, 1.02]) // into the room, south
    close(swing(door({ wall: 'S', at: 2.2, w: 0.82, swing: 'hall' })).open, [6.71, -0.62])
  })

  it('west end, handle left: looking west your left is south, so the hinge is the north jamb', () => {
    // centre z = −2.1 + 0.5 = −1.6; hinge −1.6 − 0.4 = −2.0, handle jamb −1.2
    const s = swing(door({ wall: 'W', at: 0.5, w: 0.8, flip: true, swing: 'hall' }))
    close(s.hinge, [3.75, -2.0])
    close(s.closed, [3.75, -1.2])
    close(s.open, [4.55, -2.0]) // into the hallway, east
    close(swing(door({ wall: 'W', at: 0.5, w: 0.8, flip: true })).open, [2.95, -2.0])
  })

  it('the sector is the hinge then a quarter circle from the closed to the open leaf', () => {
    const s = swing(door({ swing: 'hall' }))
    expect(s.sector).toHaveLength(SWING_SEGMENTS + 2)
    close(s.sector[0], s.hinge)
    close(s.sector[1], s.closed)
    close(s.sector[s.sector.length - 1], s.open)
    for (const p of s.sector.slice(1)) expect(Math.hypot(p[0] - s.hinge[0], p[1] - s.hinge[1])).toBeCloseTo(0.9, 9)
  })

  it.each([
    [false, 'hall'],
    [false, 'room'],
    [true, 'hall'],
    [true, 'room'],
  ] as const)('the drawn leaf (flip %s, %s) opens about its hinge onto the swing\'s open end', (flip, sw) => {
    // the scene's door group: local +x right seen from the hallway, +z into the hallway (north wall: = world)
    const d = door({ flip, swing: sw })
    const { hingeX, openRotY } = belowLeaf(d)
    const handleX = -hingeX // the handle jamb, w away from the hinge
    const lx = (handleX - hingeX) * Math.cos(openRotY)
    const lz = -(handleX - hingeX) * Math.sin(openRotY) // rotation about y: (x, z) → (x cos φ, −x sin φ)
    const s = swing(d)
    close([5.7 + hingeX + lx, -2.1 + lz], s.open)
  })

  it('a cupboard panel swings too; a hidden floor below has no swings', () => {
    const p = planWith([door({ kind: 'panel', w: 0.34, swing: 'hall' })])
    expect(doorSwings(geo, p)).toHaveLength(1)
    expect(doorSwings(geo, { ...p, options: { ...p.options, below: { ...p.options.below, show: false } } })).toHaveLength(0)
  })
})

describe('attic partition doors', () => {
  const wall = (w: Partial<WallItem>): WallItem => ({ id: 'w1', type: 'wall', x: 4.8, door: true, doorZ: 0, swingTo: 'E', hinge: 'N', ...w })

  it('hang on the face they open toward, on the chosen jamb', () => {
    // 0.8 wide, centred on z = 0; the wall is 10 cm thick
    const s = wallDoorSwing(geo, wall({})) as NonNullable<ReturnType<typeof wallDoorSwing>>
    close(s.hinge, [4.85, -0.4])
    close(s.closed, [4.85, 0.4])
    close(s.open, [5.65, -0.4])
    expect(s.len).toBe(PARTITION_DOOR_W)
    expect(s.floor).toBe('attic')
    expect(s.y).toBe(0)
    const t = wallDoorSwing(geo, wall({ swingTo: 'W', hinge: 'S' })) as NonNullable<ReturnType<typeof wallDoorSwing>>
    close(t.hinge, [4.75, 0.4])
    close(t.closed, [4.75, -0.4])
    close(t.open, [3.95, 0.4])
  })

  it('a wall without a door has no swing', () => {
    expect(wallDoorSwing(geo, wall({ door: false }))).toBeNull()
  })
})

describe('what a swing hits', () => {
  const desk: Item = { id: 'k', type: 'desk', x: 5.3, z: -0.4, rot: 0, w: 0.6, d: 0.6, h: 0.75 }
  const wall: WallItem = { id: 'w1', type: 'wall', x: 4.8, door: true, doorZ: 0, swingTo: 'E', hinge: 'N' }

  it('a partition door opening east onto a desk: the desk gets the warning; turned west it opens freely', () => {
    // the swing covers x 4.85–5.65 near z −0.4; the desk spans x 5.0–5.6, z −0.7 to −0.1
    const p = planWith([], [wall, desk])
    const c = doorSwingConflicts(geo, p).find((q) => q.door.key === 'wall:w1')
    expect(c?.hits).toEqual([{ kind: 'item', id: 'k' }])
    expect(planWarnings(geo, p).k).toContainEqual({ code: 'door-swing-blocked', params: { count: 1, walls: 'P' } })
    const q = planWith([], [{ ...wall, swingTo: 'W' }, desk])
    expect(doorSwingConflicts(geo, q).find((x) => x.door.key === 'wall:w1')?.hits).toEqual([])
    expect(planWarnings(geo, q).k.some((w) => w.code === 'door-swing-blocked')).toBe(false)
  })

  it('a rug is walked over, not hit', () => {
    const p = planWith([], [wall, { id: 'r', type: 'rug', x: 5.3, z: -0.4, rot: 0, w: 1, d: 1, h: 0.01 }])
    expect(doorSwingConflicts(geo, p)[0].hits).toEqual([])
  })

  it('a hallway-side swing over the open stairwell is a hit; the same door into its room is not', () => {
    // at 2.5: centre 6.00, hinge 5.55, swing to x 6.45; the stairwell starts at x 6.20:
    // (6.3, −1.9) is 0.78 from the hinge, inside the 0.9 swing and inside the opening
    const hall = door({ at: 2.5, swing: 'hall' })
    expect(doorSwingConflicts(geo, planWith([hall]))[0].hits).toEqual([{ kind: 'stairwell' }])
    expect(doorSwingConflicts(geo, planWith([{ ...hall, flip: true }]))[0].hits).toEqual([{ kind: 'stairwell' }])
    expect(doorSwingConflicts(geo, planWith([{ ...hall, swing: 'room' }]))[0].hits).toEqual([])
    // the same door 30 cm farther west clears the opening: its swing ends at x 6.15
    expect(doorSwingConflicts(geo, planWith([{ ...hall, at: 2.8 }]))[0].hits).toEqual([])
    // the floor extended 30 cm over the stairwell closes that strip
    const p = planWith([hall])
    expect(doorSwingConflicts(geo, { ...p, options: { ...p.options, below: { ...p.options.below, fill: 0.3 } } })[0].hits).toEqual([])
  })

  it('new stairs in front of a door: up-door-blocked already says so, so the swing is not reported again', () => {
    // a straight run (turn N) of 12 rises along the north wall, foot at x 4.6, z −1.65:
    // its low treads stand where the north-wall door at 2.8 (x 5.25–6.15) swings into the hallway
    const st: CurvedItem = { id: 'c', type: 'curved', x: 4.6, z: -1.65, rot: 0, turn: 'N', a: 11, w: 0.8, risers: 12 }
    const d = door({ swing: 'hall' })
    const p = planWith([d], [st])
    expect(doorSwingConflicts(geo, p)[0].hits).toEqual([{ kind: 'item', id: 'c' }])
    expect(doorsInFront(geo, p.options.below, st)).toEqual([0])
    expect(curvedInfo(geo, p, st, new Set()).warn.map((w) => w.code)).toContain('up-door-blocked')
    expect(doorSwingWarnings(geo, p)).toEqual({})
  })

  it('a hatch flight down from the attic hits a hallway swing only with steps lower than the door top', () => {
    // run 2.8 along x centred 5.7, over the north-wall door's swing; drop 2.58, 14 treads, rise 0.1843
    const flight: Item = { id: 's', type: 'stairs', x: 5.7, z: -1.6, rot: 0, w: 0.9, run: 2.8, drop: 2.58 }
    const p = planWith([door({ swing: 'hall' })], [flight])
    expect(doorSwingConflicts(geo, p)[0].hits).toEqual([{ kind: 'item', id: 's' }])
    expect(doorSwingWarnings(geo, p)).toEqual({ s: [{ code: 'door-swing-blocked', params: { count: 1, walls: 'N' } }] })
  })
})
