import { describe, expect, it } from 'vitest'
import { ATTIC_DEF, deriveGeometry } from './attic'
import { makeItem } from './items'
import { distancesOf, footprintHalf, isFurniture, limitsOf, placeAtDistance, type PlaceSide } from './placement'
import { examplePlan, sanitizePlan, type FurnitureItem, type Item, type PlanV2, type WallItem } from './plan'

const geo = deriveGeometry(ATTIC_DEF)
const SIDES: PlaceSide[] = ['n', 'e', 's', 'w']

const desk = (patch: Partial<FurnitureItem> = {}): FurnitureItem => ({ id: 'desk', type: 'desk', x: 6.5, z: 0, rot: 0, w: 1.2, d: 0.6, h: 0.75, ...patch })
const wall = (id: string, x: number): WallItem => ({ id, type: 'wall', x, door: true, doorZ: 0, swingTo: 'E', hinge: 'N' })
const planOf = (...items: Item[]): PlanV2 => ({ ...examplePlan(), items })
const apply = <T extends Item>(it: T, patch: { x: number } | { z: number } | null): T => ({ ...it, ...patch })

describe('isFurniture', () => {
  it('is the bed and the plain furniture, not what is built into the house', () => {
    const yes = ['bed', 'wardrobe', 'desk', 'sofa', 'dresser', 'nightstand', 'rug'] as const
    const no = ['skylight', 'wall', 'stairs', 'curved', 'spiral', 'storage', 'closet'] as const
    const of = (type: Item['type']) => ({ type }) as Item
    expect(yes.map((t) => isFurniture(of(t)))).toEqual(yes.map(() => true))
    expect(no.map((t) => isFurniture(of(t)))).toEqual(no.map(() => false))
  })
})

describe('footprintHalf', () => {
  it('turns with the item', () => {
    expect(footprintHalf(desk())).toEqual({ x: 0.6, z: 0.3 })
    const quarter = footprintHalf(desk({ rot: 90 }))
    expect(quarter.x).toBeCloseTo(0.3, 9)
    expect(quarter.z).toBeCloseTo(0.6, 9)
    // 45°: the diagonal box of a 120 × 60 cm desk is 127.3 cm both ways
    const diagonal = footprintHalf(desk({ rot: 45 }))
    expect(diagonal.x).toBeCloseTo(0.9 / Math.SQRT2, 9)
    expect(diagonal.z).toBeCloseTo(0.9 / Math.SQRT2, 9)
    expect(footprintHalf(desk({ rot: 270 })).x).toBeCloseTo(0.3, 9)
  })

  it('a bed is its size by 2 m', () => {
    expect(footprintHalf({ id: 'b', type: 'bed', x: 1, z: 0, rot: 0, size: '160×200' })).toEqual({ x: 0.8, z: 1 })
  })
})

describe('limitsOf', () => {
  it('no partition wall: the two gables and the knee walls', () => {
    const d = desk()
    expect(limitsOf(geo, planOf(d), d)).toEqual({ n: -geo.KZ, e: geo.L, s: geo.KZ, w: 0, eastWall: 'gable', westWall: 'gable' })
  })

  it('the nearest partition wall face on each side, 5 cm from the wall line', () => {
    const d = desk({ x: 4 })
    const l = limitsOf(geo, planOf(wall('a', 1.5), wall('b', 3), d, wall('c', 5.2), wall('d', 7)), d)
    expect(l.w).toBeCloseTo(3.05, 9)
    expect(l.e).toBeCloseTo(5.15, 9)
    expect([l.westWall, l.eastWall]).toEqual(['partition', 'partition'])
  })

  it('one partition: the other way is still the gable', () => {
    const d = desk({ x: 6.5 })
    const l = limitsOf(geo, planOf(wall('a', 4.8), d), d)
    expect(l).toMatchObject({ e: geo.L, eastWall: 'gable', westWall: 'partition' })
    expect(l.w).toBeCloseTo(4.85, 9)
  })
})

describe('distancesOf', () => {
  it('edge to wall, all four ways', () => {
    const d = desk({ x: 6.5, z: 0.2 })
    const r = distancesOf(geo, planOf(wall('a', 4.8), d), d)
    expect(r.w).toBeCloseTo(6.5 - 0.6 - 4.85, 9)
    expect(r.e).toBeCloseTo(geo.L - 6.5 - 0.6, 9)
    expect(r.n).toBeCloseTo(geo.KZ + 0.2 - 0.3, 9)
    expect(r.s).toBeCloseTo(geo.KZ - 0.2 - 0.3, 9)
  })

  it('is negative when the item is already past the wall', () => {
    const d = desk({ x: geo.L - 0.5 })
    expect(distancesOf(geo, planOf(d), d).e).toBeCloseTo(-0.1, 9)
  })
})

describe('placeAtDistance', () => {
  it('12 cm to the east gable puts the desk 12 cm from it', () => {
    const plan = examplePlan()
    const it = plan.items.find((i) => i.id === 'k1') as FurnitureItem
    const patch = placeAtDistance(geo, plan, it, 'e', 0.12)
    expect(patch).toEqual({ x: 8.08 }) // 8.5 − 0.12 − half of its 60 cm depth (it is turned 90°)
    const moved = { ...plan, items: plan.items.map((i) => (i.id === 'k1' ? { ...i, ...patch } : i)) as Item[] }
    expect(distancesOf(geo, moved, moved.items.find((i) => i.id === 'k1') as FurnitureItem).e).toBeCloseTo(0.12, 9)
    // and it is stored as it is: the plan's own checks change nothing
    expect(sanitizePlan(moved)?.items).toEqual(moved.items)
  })

  it.each(SIDES)('round trip, side %s: the distance read back is the one typed', (side) => {
    for (const rot of [0, 15, 45, 90, 270])
      for (const metres of [0, 0.05, 0.125, 0.3]) {
        const d = desk({ x: 6.4, rot })
        const plan = planOf(wall('a', 4.8), d)
        const moved = apply(d, placeAtDistance(geo, plan, d, side, metres))
        expect(Math.abs(distancesOf(geo, plan, moved)[side] - metres), `rot ${rot}, ${metres} m`).toBeLessThanOrEqual(0.0005 + 1e-9)
      }
  })

  it('moves along one axis only, on whole millimetres', () => {
    const d = desk({ rot: 15 })
    const plan = planOf(d)
    for (const side of SIDES) {
      const patch = placeAtDistance(geo, plan, d, side, 0.1234)
      const key = side === 'n' || side === 's' ? 'z' : 'x'
      expect(Object.keys(patch ?? {})).toEqual([key])
      const v = (patch as Record<string, number>)[key]
      expect(v).toBe(Math.round(v * 1000) / 1000)
    }
  })

  it('stays inside the house, exactly as the plan clamps when it loads', () => {
    const d = desk()
    const plan = planOf(d)
    for (const side of SIDES)
      for (const metres of [99, -99]) {
        const moved = apply(d, placeAtDistance(geo, plan, d, side, metres))
        expect(sanitizePlan({ ...plan, items: [moved] })?.items[0]).toEqual(moved)
      }
    expect(placeAtDistance(geo, plan, d, 'w', 99)).toEqual({ x: geo.L })
    expect(placeAtDistance(geo, plan, d, 'e', 99)).toEqual({ x: 0 })
  })

  it('something that is not a number changes nothing', () => {
    const d = desk()
    for (const bad of [Number.NaN, Infinity, -Infinity]) expect(placeAtDistance(geo, planOf(d), d, 'e', bad)).toBeNull()
  })

  it('a newly added item has four readable distances', () => {
    const plan = examplePlan()
    const rug = makeItem(geo, plan, 'rug', 'rug') as FurnitureItem
    for (const v of Object.values(distancesOf(geo, planOf(rug), rug))) expect(Number.isFinite(v)).toBe(true)
  })
})
