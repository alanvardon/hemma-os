import type { Mesh } from 'three'
import { expect, it } from 'vitest'
import { ATTIC_DEF, deriveGeometry } from '../../../lib/husplanen/attic'
import { examplePlan } from '../../../lib/husplanen/plan'
import { pbrLook, SURFACES, type SceneMats, type SurfaceStyle } from './materials'
import { buildBoard, buildRafters } from './shell'
import { SETS } from './textures'

it('uses pine colour only for unpainted rafters', () => {
  for (const key of ['natural', 'white', 'black']) {
    const look = pbrLook('rafter', key, SURFACES.rafter[key] as SurfaceStyle)
    expect(look.set).toBe('floor-pine')
    expect(look.map).toBe(key === 'natural')
  }
})

it.each([2.6, 3.8])('maps each timber inside a single plank at ridge height %s m', (ridge) => {
  const geo = deriveGeometry({ ...ATTIC_DEF, ridge })
  const mats = {} as SceneMats
  const { S, N } = buildRafters(geo, mats, [], false)
  const board = buildBoard(geo, examplePlan(), mats, false)
  // Measured horizontal gaps in the 1024px pine scan, from the top.
  const gaps = [0, 140, 257, 381, 485, 589, 714, 818, 920, 1024]
  for (const beam of [...S.children, ...N.children, ...board.ridge.children]) {
    const uv = (beam as Mesh).geometry.attributes.uv
    const scale = 1 / SETS['floor-pine'].size
    const row = (i: number) => gaps.findIndex(y => y > (1 - uv.getY(i) * scale) * 1024)
    for (let i = 0; i < uv.count; i++) {
      expect(row(i)).toBeGreaterThan(0)
      expect(row(i)).toBe(row(0))
      expect(uv.getX(i) * scale).toBeGreaterThan(0)
      expect(uv.getX(i) * scale).toBeLessThan(1)
    }
  }
})

it('eases the long edges while retaining the measured sections and the full ridge span', () => {
  const geo = deriveGeometry({ ...ATTIC_DEF, rw: 0.075, rd: 0.23 })
  const mats = {} as SceneMats
  const rafters = buildRafters(geo, mats, [], false)
  const plan = examplePlan()
  plan.options.board = []
  const { ridge } = buildBoard(geo, plan, mats, false)
  for (const [beam, dimensions] of [
    [rafters.S.children[0], [geo.RAFT_W, geo.RAFT_D, geo.SLEN]],
    [ridge.children[0], [geo.L, 0.12, 0.045]],
  ] as const) {
    const geometry = (beam as Mesh).geometry
    geometry.computeBoundingBox()
    const { min, max } = geometry.boundingBox!
    dimensions.forEach((value, i) => {
      expect(max.getComponent(i)).toBeCloseTo(value / 2, 6)
      expect(min.getComponent(i)).toBeCloseTo(-value / 2, 6)
    })
    const { normal, position, uv } = geometry.attributes
    let hasBevel = false
    const along = beam === ridge.children[0] ? 0 : 2
    const section = new Map<string, number[]>()
    let spansLength = false
    const coords = new Map<string, number[]>()
    for (let i = 0; i < position.count; i++) {
      if (Math.abs(Math.abs(normal.getY(i)) - Math.SQRT1_2) < 0.001) hasBevel = true
      // The visible bottom and sides meet at a shared texture coordinate.
      const point = [position.getX(i), position.getY(i), position.getZ(i)]
      const key = point.join(',')
      const sample = [uv.getX(i), uv.getY(i)]
      if (coords.has(key)) expect(sample).toEqual(coords.get(key))
      coords.set(key, sample)
      // Moving lengthwise along a broad face must follow the pine grain.
      if (Math.abs(normal.getComponent(i, 2 - along)) < 0.999) continue
      const line = [point[2 - along], point[1]].join(',')
      const start = section.get(line)
      if (!start) section.set(line, sample)
      else if (Math.abs(start[0] - sample[0]) > 1) {
        expect(start[1]).toBe(sample[1])
        spansLength = true
      }
    }
    expect(hasBevel).toBe(true)
    expect(spansLength).toBe(true)
  }
})

it('uses a distinct section of pine for each exposed beam on both slopes', () => {
  const { S, N } = buildRafters(deriveGeometry(ATTIC_DEF), {} as SceneMats, [], false)
  const crops = [...S.children, ...N.children].map(beam => {
    const { uv } = (beam as Mesh).geometry.attributes
    return [uv.getX(0), uv.getY(0)].join(',')
  })
  expect(new Set(crops).size).toBe(crops.length)
})
