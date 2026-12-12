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
