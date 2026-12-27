import { describe, expect, it } from 'vitest'
import { ATTIC_DEF, deriveGeometry } from './attic'
import { atticObstacles } from './doors'
import { ITEM_TYPES, makeItem } from './items'
import { cameraPresets } from './measure'
import { arrowWay, distanceLines, dragTo, freeSpot, freeWall, isMovable, nudge, quarterFrom, type Movable } from './moving'
import { distancesOf, footprintHalf, isFurniture, type Placeable } from './placement'
import { examplePlan, type FurnitureItem, type Item, type PlanV2, type WallItem } from './plan'
import { polysOverlap } from './stairs'
import { goldPlan, FIXTURE_NAMES } from './testkit'
import { planWarnings, realWarnings } from './warnings'

const geo = deriveGeometry(ATTIC_DEF)
const desk = (patch: Partial<FurnitureItem> = {}): FurnitureItem => ({ id: 'desk', type: 'desk', x: 6.5, z: 0, rot: 0, w: 1.2, d: 0.6, h: 0.75, ...patch })
const wall = (x: number, id = 'w'): WallItem => ({ id, type: 'wall', x, door: true, doorZ: 0, swingTo: 'E', hinge: 'N' })
const planOf = (...items: Item[]): PlanV2 => ({ ...examplePlan(), items })

describe('dragTo', () => {
  it('rests on the 5 cm grid away from the walls', () => {
    const d = desk()
    const at = dragTo(geo, planOf(d), d, 5.013, 0.262)
    expect(at.x).toBeCloseTo(5, 9)
    expect(at.z).toBeCloseTo(0.25, 9)
  })

  it('is pulled right against a wall that is near, from either side of its face', () => {
    const d = desk()
    const plan = planOf(d, wall(4.8))
    const flush = { w: 4.85 + 0.6, e: geo.L - 0.6, n: 0.3 - geo.KZ }
    for (const off of [-0.07, 0, 0.07]) {
      expect(dragTo(geo, plan, d, flush.w + off, 0.2).x).toBeCloseTo(flush.w, 3)
      expect(dragTo(geo, plan, d, flush.e + off, 0.2).x).toBeCloseTo(flush.e, 3)
      expect(dragTo(geo, plan, d, 6.5, flush.n + off).z).toBeCloseTo(flush.n, 3)
    }
    // 10 cm away it is left alone
    expect(dragTo(geo, plan, d, flush.w + 0.1, 0.2).x).toBeCloseTo(5.55, 9)
  })

  it('a turned desk touches with its turned side', () => {
    const d = desk({ rot: 90 })
    const at = { ...d, ...dragTo(geo, planOf(d), d, geo.L - 0.33, 0) }
    expect(distancesOf(geo, planOf(at), at).e).toBeCloseTo(0, 3)
  })

  it('never leaves the attic, and a wall only moves along it', () => {
    const d = desk()
    expect(dragTo(geo, planOf(d), d, 99, -99)).toEqual({ x: expect.closeTo(geo.L, 1), z: expect.closeTo(-geo.HALF, 1) })
    expect(dragTo(geo, planOf(wall(4.8)), wall(4.8), 3.02, 1)).toEqual({ x: expect.closeTo(3, 9) })
  })
})

describe('distanceLines', () => {
  it('has the four distances in whole cm, each line as long as it says', () => {
    const d = desk()
    const lines = distanceLines(geo, planOf(d, wall(4.8)), d)
    // west: 6.5 − 0.6 − 4.85 = 1.05 m to the partition wall; east: 8.5 − 7.1 = 1.4 m to the gable
    expect(lines.map((l) => l.cm)).toEqual([Math.round((geo.KZ - 0.3) * 100), 140, Math.round((geo.KZ - 0.3) * 100), 105])
    for (const l of lines) expect(Math.hypot(l.b[0] - l.a[0], l.b[2] - l.a[2]) * 100).toBeCloseTo(l.cm, -0.3)
  })

  it('draws nothing to a wall it touches or sticks into', () => {
    const at = desk({ x: geo.L - 0.6 })
    expect(distanceLines(geo, planOf(at), at)).toHaveLength(3)
    const into = desk({ x: geo.L - 0.4 })
    expect(distanceLines(geo, planOf(into), into)).toHaveLength(3)
  })
})

describe('the arrow keys', () => {
  const cams = cameraPresets(geo, examplePlan())

  it('follow the screen: up is away from you', () => {
    const south = { p: [4, 5, 9], t: [4, 0, 0] } as never
    expect(arrowWay('ArrowUp', south)).toEqual({ x: 0, z: -1 })
    expect(arrowWay('ArrowRight', south)).toEqual({ x: 1, z: 0 })
    const north = { p: [4, 5, -9], t: [4, 0, 0] } as never
    expect(arrowWay('ArrowUp', north)).toEqual({ x: 0, z: 1 })
    expect(arrowWay('ArrowRight', north)).toEqual({ x: -1, z: 0 })
    const east = { p: [14, 5, 0], t: [4, 0, 0] } as never
    expect(arrowWay('ArrowUp', east)).toEqual({ x: -1, z: 0 })
    expect(arrowWay('ArrowRight', east)).toEqual({ x: 0, z: -1 })
  })

  it('have north up from straight above and without a camera', () => {
    for (const cam of [null, { p: [4, 9, 0], t: [4, 0, 0] } as never, cams.plan]) {
      expect(arrowWay('ArrowUp', cam)).toEqual({ x: 0, z: -1 })
      expect(arrowWay('ArrowLeft', cam)).toEqual({ x: -1, z: 0 })
    }
  })

  it('always give four different ways', () => {
    for (let deg = 0; deg < 360; deg += 15) {
      const a = (deg * Math.PI) / 180
      const cam = { p: [Math.cos(a) * 5, 3, Math.sin(a) * 5], t: [0, 0, 0] } as never
      const ways = (['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'] as const).map((k) => arrowWay(k, cam))
      expect(new Set(ways.map((w) => `${w.x},${w.z}`)).size).toBe(4)
    }
  })

  it('move by exactly that much, stop at the edge, and move a wall only along the attic', () => {
    expect(nudge(geo, desk({ x: 6.533 }), { x: 1, z: 0 }, 0.05)).toEqual({ x: 6.583, z: 0 })
    expect(nudge(geo, desk({ x: geo.L }), { x: 1, z: 0 }, 0.05)).toBeNull()
    expect(nudge(geo, wall(4.8), { x: 0, z: 1 }, 0.05)).toBeNull()
    expect(nudge(geo, wall(4.8), { x: -1, z: 0 }, 0.25)).toEqual({ x: 4.55 })
  })
})

it('a quarter turn goes to the next straight angle either way', () => {
  expect([0, 15, 90, 345].map((r) => quarterFrom(r, false))).toEqual([90, 90, 180, 0])
  expect([0, 15, 90, 345].map((r) => quarterFrom(r, true))).toEqual([270, 0, 0, 270])
})

describe('isMovable', () => {
  it('is everything with a place of its own, not roof windows and closets', () => {
    expect(ITEM_TYPES.filter((t) => !isMovable({ type: t } as Item))).toEqual(['skylight', 'closet'])
  })
})

/** Nothing about `it` that a person would call "in the way". */
function expectFree(g: typeof geo, plan: PlanV2, it: Placeable) {
  const all = { ...plan, items: [...plan.items, it] }
  const before = planWarnings(g, plan)
  const after = planWarnings(g, all)
  for (const [id, ws] of Object.entries(after)) expect(realWarnings(ws).length, `${it.type}: ${id}`).toBe(realWarnings(before[id] ?? []).length)
  const own = atticObstacles(g, { ...plan, items: [it] })[0]?.polys[0]
  if (own) for (const o of atticObstacles(g, plan)) for (const p of o.polys) if (p.length >= 3) expect(polysOverlap(own, p), it.type).toBe(false)
  const half = footprintHalf(it)
  for (const w of plan.items) if (w.type === 'wall') expect(Math.abs(w.x - it.x)).toBeGreaterThanOrEqual(half.x + 0.05 - 1e-6)
}

describe('freeSpot', () => {
  const kinds = ITEM_TYPES.filter((t) => isFurniture({ type: t } as Item))

  it('a new sofa no longer lands in the partition wall', () => {
    const plan = examplePlan()
    const sofa = makeItem(geo, plan, 'sofa', 'new') as FurnitureItem
    expect(Math.abs(sofa.x - 4.8)).toBeLessThan(1) // where it used to land
    expectFree(geo, plan, freeSpot(geo, plan, sofa)!)
  })

  it.each(FIXTURE_NAMES)('whatever is placed in "%s" stands free, or there is no place', (name) => {
    const { plan, geo: g } = goldPlan(name)
    for (const type of kinds) {
      const at = freeSpot(g, plan, makeItem(g, plan, type, 'new') as Placeable)
      if (at) expectFree(g, plan, at)
    }
  })

  it('keeps a doorway clear on both sides, unless there is nowhere else', () => {
    const at = freeSpot(geo, planOf(wall(4.8)), desk({ x: 4.1, z: 0 }))!
    const half = footprintHalf(at)
    const beside = Math.abs(at.z) >= half.z + 0.4 - 1e-6
    expect(beside || Math.abs(at.x - 4.8) >= half.x + 0.7 - 1e-6).toBe(true)
    // a closed wall has nothing to keep clear
    const there = desk({ x: 4.1, z: 0 })
    expect(freeSpot(geo, planOf({ ...wall(4.8), door: false }), there)).toEqual(there)
    // the only floor left is in front of the door
    const packed = [wall(1.4), ...[2.2, 3.4, 4.6, 5.8, 7, 8].map((x, i) => desk({ id: `d${i}`, x, w: 1.1, d: 3 }))]
    expect(freeSpot(geo, planOf(...packed), desk({ x: 0.7, w: 1.2, d: 2.2, h: 0.4 }))).toMatchObject({ x: expect.closeTo(0.7, 1) })
  })

  it('stays put when it already stands free, and is the same every time', () => {
    const d = desk({ x: 6.533, z: 0.1 })
    expect(freeSpot(geo, planOf(), d)).toEqual(d)
    const plan = examplePlan()
    const bed = makeItem(geo, plan, 'nightstand', 'new') as Placeable
    expect(freeSpot(geo, plan, bed)).toEqual(freeSpot(geo, plan, bed))
  })

  it('does not count itself as in the way', () => {
    const d = desk()
    expect(freeSpot(geo, planOf(d), d)).toEqual(d)
  })

  it('a rug may lie under furniture', () => {
    const plan = planOf(desk({ x: geo.L / 2 }))
    const rug = makeItem(geo, plan, 'rug', 'new') as Placeable
    expect(freeSpot(geo, plan, rug)).toEqual(rug)
  })

  it('null when it is too big for the attic, or the attic is full', () => {
    expect(freeSpot(geo, planOf(), desk({ w: 4, d: 4 }))).toBeNull()
    const full = Array.from({ length: 9 }, (_, i) => desk({ id: `d${i}`, x: i + 0.25, w: 1, d: 3 }))
    expect(freeSpot(geo, planOf(...full), desk())).toBeNull()
  })
})

describe('freeWall', () => {
  it('goes through nothing, and its door can open', () => {
    const plan = examplePlan()
    const at = freeWall(geo, plan, makeItem(geo, plan, 'wall', 'new') as WallItem)
    if (!at) throw new Error('there is a place, between the dresser and the wall that is there')
    expect(at.x).toBeCloseTo(3.85, 9)
    for (const o of atticObstacles(geo, plan)) for (const p of o.polys) expect(p.every(([x]) => x <= at.x - 0.04) || p.every(([x]) => x >= at.x + 0.04)).toBe(true)
  })

  it('is in the middle of an empty attic, and null when it is full', () => {
    expect(freeWall(geo, planOf(), wall(4.25))?.x).toBeCloseTo(4.25, 9)
    const full = Array.from({ length: 9 }, (_, i) => desk({ id: `d${i}`, x: i + 0.25, w: 1, d: 2 }))
    expect(freeWall(geo, planOf(...full), wall(4.25))).toBeNull()
  })
})

// every movable type takes a drag without a stray field
it.each(ITEM_TYPES)('dragging a %s changes only where it is', (type) => {
  const plan = examplePlan()
  const it_ = makeItem(geo, plan, type, 'new')
  if (!isMovable(it_)) return
  expect(Object.keys(dragTo(geo, plan, it_ as Movable, 3, 0.3)).sort()).toEqual(type === 'wall' || type === 'storage' ? ['x'] : ['x', 'z'])
})
