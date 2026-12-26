import { describe, expect, it } from 'vitest'
import { ATTIC_DEF, atticOf, ceilAt, deriveGeometry, type Geometry } from './attic'
import { skyRect } from './items'
import type { Camera } from './measure'
import { examplePlan, type Item, type PlanV2 } from './plan'
import { FIXTURE_NAMES, goldPlan, lcg } from './testkit'
import { MAX_POLAR, tour, type Shot, type ShotId } from './tour'

const at = (attic: Parameters<typeof atticOf>[0], items: Item[] = [], options: Partial<PlanV2['options']> = {}) => {
  const plan = examplePlan(atticOf(attic))
  return { geo: deriveGeometry(plan.options.attic), plan: { ...plan, items, options: { ...plan.options, ...options } } }
}
const example = () => {
  const plan = examplePlan()
  return { geo: deriveGeometry(plan.options.attic), plan }
}
const ids = (shots: Shot[]): ShotId[] => shots.map((s) => s.id)
const poses = (s: Shot): Camera[] => [s.from, s.to]
const mid = (s: Shot): Camera => ({
  p: s.from.p.map((v, i) => (v + s.to.p[i]) / 2) as Camera['p'],
  t: s.from.t.map((v, i) => (v + s.to.t[i]) / 2) as Camera['t'],
})

/** How far to the side of the picture's middle a point is seen; 1 is the edge. `fov` is upright, in degrees. */
function across(cam: Camera, pt: readonly number[], fov: number, aspect: number): number {
  const ahead = cam.t.map((v, i) => v - cam.p[i])
  const far = Math.hypot(...ahead)
  const flat = Math.hypot(ahead[0], ahead[2])
  const d = pt.map((v, i) => v - cam.p[i])
  const depth = (d[0] * ahead[0] + d[1] * ahead[1] + d[2] * ahead[2]) / far
  const side = (d[2] * ahead[0] - d[0] * ahead[2]) / flat
  return side / (depth * Math.tan((fov * Math.PI) / 360) * aspect)
}

/** What must hold for every shot of any plan: real numbers, room to look, and inside shots under the roof. */
function sound(geo: Geometry, plan: PlanV2, shots: Shot[]) {
  expect(shots.length).toBeGreaterThanOrEqual(4)
  expect(shots[0].id).toBe('house')
  expect(shots[shots.length - 1].id).toBe('above')
  for (const s of shots) {
    expect(s.ms).toBeGreaterThan(2000)
    if (s.fov !== null) expect(s.fov).toBeGreaterThan(20)
    for (const c of [s.from, mid(s), s.to]) {
      expect([...c.p, ...c.t].every(Number.isFinite), `${s.id} ${JSON.stringify(c)}`).toBe(true)
      const d = Math.hypot(c.p[0] - c.t[0], c.p[1] - c.t[1], c.p[2] - c.t[2])
      expect(d, `${s.id}: room to look`).toBeGreaterThanOrEqual(0.4)
      expect(d, `${s.id}: within the camera's reach`).toBeLessThanOrEqual(28)
      expect(Math.acos((c.p[1] - c.t[1]) / d), `${s.id}: not looking up further than the view can`).toBeLessThanOrEqual(MAX_POLAR + 1e-9)
      expect(Math.hypot(c.p[0] - c.t[0], c.p[2] - c.t[2]), `${s.id}: which way is up`).toBeGreaterThan(1e-3)
      if (!s.inside) continue
      const [x, y, z] = c.p
      expect(x, s.id).toBeGreaterThan(0)
      expect(x, s.id).toBeLessThan(geo.L)
      expect(Math.abs(z), s.id).toBeLessThan(geo.KZ)
      expect(y, s.id).toBeGreaterThan(0.2)
      expect(y, `${s.id}: under the roof`).toBeLessThan(ceilAt(geo, plan.options.board, x, z))
    }
  }
}

describe('tour of the example plan', () => {
  const { geo, plan } = example()
  const shots = tour(geo, plan)

  it('outside, the bedroom, the roof windows, the stairs, the evening, and from above', () => {
    expect(ids(shots)).toEqual(['house', 'bedroom', 'windows', 'stairs', 'evening', 'above'])
    sound(geo, plan, shots)
  })

  it('says what is seen, with the plan’s own numbers', () => {
    const [house, bedroom, windows, stairs, , above] = shots
    expect(house.about.area).toBeCloseTo(23.18, 2) // 8.5 × 2.9 m, less the opening for the stairs
    expect(bedroom.about).toMatchObject({ itemId: 'b1', room: 1 })
    // the room is 4.8 m long, 1.19 m of it across is 1.9 m high, and living area reaches 60 cm further out each way
    expect(bedroom.about.stand).toBeCloseTo(4.8 * 1.19, 1)
    expect(bedroom.about.boa).toBeCloseTo(4.8 * 2.39, 0)
    expect(windows.about).toMatchObject({ count: 3, size: '78×118' })
    expect(stairs.about.itemId).toBe('c1')
    expect(above.about).toEqual({ length: 8.5, width: 2.87 })
  })

  it('lamps outside and in the evening, daylight for the rest', () => {
    expect(shots.filter((s) => s.light === 'night').map((s) => s.id)).toEqual(['house', 'evening'])
  })

  it('looks at the bed from the room it is in, over its foot', () => {
    for (const c of poses(shots[1])) {
      expect(c.p[0]).toBeGreaterThan(2) // past the bed's foot (x 2.05), this side of the wall (4.8)
      expect(c.p[0]).toBeLessThan(4.75)
      expect(Math.abs(c.t[0] - 1.05)).toBeLessThan(0.6)
    }
  })

  it('looks at a window from under the other slope, never through it', () => {
    const s1 = plan.items.find((i) => i.id === 's1') as Extract<Item, { type: 'skylight' }>
    const r = skyRect(geo, s1)
    for (const c of poses(shots[2])) {
      expect(c.p[2]).toBeLessThan(0) // the window is on the south side
      expect(c.t[0]).toBeGreaterThan(r.x0 - 0.2)
      expect(c.t[0]).toBeLessThan(r.x1 + 0.2)
    }
  })

  it('looks at the stairs from their own side of the wall', () => {
    for (const c of poses(shots[3])) expect(c.p[0]).toBeGreaterThan(4.85)
  })

  it('moves in every shot, but slowly enough to look at', () => {
    for (const s of shots) {
      const moved = Math.hypot(...s.from.p.map((v, i) => v - s.to.p[i]))
      expect(moved, s.id).toBeGreaterThan(0.2)
      expect(moved / (s.ms / 1000), s.id).toBeLessThan(0.6) // metres a second
    }
  })
})

describe('tour of any other plan', () => {
  it.each(FIXTURE_NAMES)('%s', (name) => {
    const { geo, plan } = goldPlan(name)
    sound(geo, plan, tour(geo, plan))
  })

  it('an empty attic: outside, the room by day and by night, from above', () => {
    const { geo, plan } = at(ATTIC_DEF)
    const shots = tour(geo, plan)
    expect(ids(shots)).toEqual(['house', 'room', 'evening', 'above'])
    expect(shots[1].about.room).toBeUndefined() // the only one: no number
    expect(shots[1].about.boa).toBeGreaterThan(10)
    sound(geo, plan, shots)
  })

  it('leaves out what there is not', () => {
    const { geo, plan } = example()
    const without = (...types: Item['type'][]) => ids(tour(geo, { ...plan, items: plan.items.filter((i) => !types.includes(i.type)) }))
    expect(without('skylight')).toEqual(['house', 'bedroom', 'stairs', 'evening', 'above'])
    expect(without('curved')).toEqual(['house', 'bedroom', 'windows', 'room', 'evening', 'above']) // the other room, now that the stairs do not show it
    expect(without('bed')).toEqual(['house', 'room', 'windows', 'stairs', 'evening', 'above'])
    expect(without('wall', 'bed', 'skylight', 'curved')).toEqual(['house', 'room', 'evening', 'above'])
  })

  it('a window that is not drawn is not shown, nor counted', () => {
    const { geo, plan } = example()
    const s1 = plan.items.find((i) => i.id === 's1')!
    const twice = { ...plan, items: [...plan.items, { ...s1, id: 's9' }] }
    const windows = tour(geo, twice).find((s) => s.id === 'windows')!
    expect(windows.about.count).toBeLessThan(4)
    expect(windows.about.itemId).not.toBe('s9')
  })

  it('names the window size only when they are all the same', () => {
    const { geo, plan } = example()
    const mixed = { ...plan, items: plan.items.map((i) => (i.id === 's3' ? { ...i, size: '78×98' as const } : i)) as Item[] }
    expect(tour(geo, mixed).find((s) => s.id === 'windows')!.about.size).toBeUndefined()
  })

  it('stairs that go down but are not in the attic have nothing to show', () => {
    const { geo, plan } = at(ATTIC_DEF, [{ id: 't', type: 'stairs', x: 0.1, z: 0, rot: 0, w: 0.8, run: 2.4, drop: 2.6 }])
    expect(ids(tour(geo, plan))).not.toContain('stairs')
  })

  it('does not stand inside a wardrobe, nor look through one', () => {
    const { geo, plan } = example()
    const [, bedroom] = tour(geo, plan)
    const [x, , z] = bedroom.to.p
    const tall: Item = { id: 'w9', type: 'wardrobe', x, z, rot: 0, w: 1.2, d: 0.6, h: 2 }
    const next = tour(geo, { ...plan, items: [...plan.items, tall] })[1]
    for (const c of [next.from, mid(next), next.to]) {
      expect(Math.abs(c.p[0] - x) > 0.6 || Math.abs(c.p[2] - z) > 0.3).toBe(true)
    }
  })

  it('an upright window gets the whole length of the house in, within the camera’s reach', () => {
    const { geo, plan } = example()
    const wide = tour(geo, plan)
    const tall = tour(geo, plan, { tall: true })
    expect(ids(tall)).toEqual(ids(wide))
    sound(geo, plan, tall)
    const far = (s: Shot) => Math.hypot(...s.to.p.map((v, i) => v - s.to.t[i]))
    expect(far(tall[0])).toBeGreaterThan(far(wide[0]) * 1.3)
    for (const cam of [tall[0].from, tall[0].to]) {
      for (const x of [0, geo.L]) for (const [y, z] of [[0, -geo.HALF], [0, geo.HALF], [geo.H, 0]]) {
        expect(Math.abs(across(cam, [x, y, z], tall[0].fov!, 390 / 844)), `${x} ${y} ${z}`).toBeLessThan(0.95)
      }
    }
    // from above the length runs up the window: the camera stands off along the house, not across it
    const above = tall[tall.length - 1].to
    expect(Math.abs(above.p[0] - above.t[0])).toBeGreaterThan(Math.abs(above.p[2] - above.t[2]))
  })

  it('small, low, long and crowded attics, with things anywhere', () => {
    const rnd = lcg(212)
    const pick = <T,>(xs: readonly T[]): T => xs[Math.floor(rnd() * xs.length)]
    const span = (a: number, b: number) => a + rnd() * (b - a)
    for (let n = 0; n < 250; n++) {
      const { geo, plan } = at({ ...ATTIC_DEF, len: pick([4, span(4, 15), 15]), knee: pick([1, span(1, 4.4)]), kneeH: pick([0, span(0, 1.6)]), ridge: pick([1.8, span(1.8, 4)]) })
      const x = () => pick([0, geo.L, span(0, geo.L)])
      const z = () => pick([-geo.HALF, geo.HALF, 0, span(-geo.HALF, geo.HALF)])
      const rot = () => pick([0, 90, 180, 270])
      const all: Item[] = [
        { id: 'bed', type: 'bed', x: x(), z: z(), rot: rot(), size: '160×200' },
        { id: 'w1', type: 'wall', x: x(), door: true, doorZ: 0, swingTo: 'E', hinge: 'N' },
        { id: 'w2', type: 'wall', x: x(), door: false, doorZ: 0, swingTo: 'E', hinge: 'N' },
        { id: 'sky', type: 'skylight', slope: pick(['N', 'S'] as const), bay: Math.floor(span(0, geo.BAYS.length)), size: '78×98', bottom: span(0.3, 2.2) },
        { id: 'cur', type: 'curved', x: x(), z: z(), rot: rot(), turn: 'R', a: 4, w: 0.8, risers: 12 },
        { id: 'spi', type: 'spiral', x: x(), z: z(), rot: rot(), dir: 'cw', d: 1.6, deg: 360, risers: 0 },
        { id: 'war', type: 'wardrobe', x: x(), z: z(), rot: rot(), w: 1.2, d: 0.6, h: 2 },
        { id: 'sto', type: 'storage', x: x(), z: z(), rot: 0, w: 1.2, d: 1, side: 'N', door: 'slide', wrap: true },
        { id: 'clo', type: 'closet', wall: 'E', side: 'S', fit: true, d: 0.55, len: 1.5 },
      ]
      const items = all.filter(() => rnd() < 0.6)
      const board = geo.BAYS.map((_, i) => i).filter(() => rnd() < 0.5)
      const full = { ...plan, items, options: { ...plan.options, board } }
      sound(geo, full, tour(geo, full, { tall: rnd() < 0.5 }))
    }
  })
})
