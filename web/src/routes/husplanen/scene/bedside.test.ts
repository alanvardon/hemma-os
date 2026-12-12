import { Box3, DataTexture, Mesh, MeshStandardMaterial } from 'three'
import { expect, it, vi } from 'vitest'
import { ATTIC_DEF, deriveGeometry } from '../../../lib/husplanen/attic'
import { lampSpots, TABLE_LAMP_RISE } from '../../../lib/husplanen/lamps'
import { examplePlan, type FurnitureItem } from '../../../lib/husplanen/plan'
import { bedsideFixtures } from './bedside'
import { disposeObject } from './util'

const geo = deriveGeometry(ATTIC_DEF)
const { items } = examplePlan()
const stand = items.find(it => it.type === 'nightstand') as FurnitureItem
const spots = lampSpots(geo, items)

it('centres the pleated shades on the existing bulbs and rests each foot on the tabletop', () => {
  for (const lit of [false, true]) {
    const group = bedsideFixtures(geo, [], items, spots, lit, null)
    expect(group.children).toHaveLength(2)
    const lamp = group.children[0]
    const shade = lamp.getObjectByName('Shade') as Mesh
    const box = new Box3().setFromObject(group)
    expect(box.min.y).toBeCloseTo(stand.h)
    const bounds = new Box3().setFromObject(shade)
    expect(bounds.min.y).toBeLessThan(stand.h + TABLE_LAMP_RISE)
    expect(bounds.max.y).toBeGreaterThan(stand.h + TABLE_LAMP_RISE)
    expect((shade.material as MeshStandardMaterial).emissiveIntensity > 0).toBe(lit)
    expect(lamp.position.toArray()).toEqual([stand.x, stand.h, stand.z])
  }
})

it('attenuates the bulb at the bound edges and releases the lamp textures on rebuild', () => {
  const lamps = bedsideFixtures(geo, [], items, spots, true, null)
  const material = (index: number, name: string) => (lamps.children[index].getObjectByName(name) as Mesh).material as MeshStandardMaterial
  const glow = material(0, 'Shade').emissiveMap as DataTexture
  const { data, width, height } = glow.image
  expect.assert(data)
  const middle = data[4 * width * (height / 2)]
  expect(middle).toBeGreaterThan(data[0])
  expect(middle).toBeGreaterThan(data[4 * width * (height - 1)])
  const glaze = material(0, 'Stoneware').map!
  expect(material(1, 'Stoneware').map!.source).toBe(glaze.source)
  const spies = [vi.spyOn(glaze, 'dispose'), vi.spyOn(glow, 'dispose')]
  disposeObject(lamps, new Set())
  spies.forEach(spy => expect(spy).toHaveBeenCalledOnce())
})

it('leaves measurements, the lamp limit and hidden previews alone', () => {
  expect(bedsideFixtures(geo, [], items, spots, false, stand.id).children).toHaveLength(1)
  expect(bedsideFixtures(geo, [], items, spots.slice(0, 2), true, null).children).toHaveLength(0)
  for (const edit of [{ w: 0.1 }, { x: 0.06 }, { h: 1.15 }, { z: geo.KZ }]) {
    const moved = [{ ...stand, ...edit }]
    expect(bedsideFixtures(geo, [], moved, lampSpots(geo, moved), false, null).children).toHaveLength(0)
  }
  expect(bedsideFixtures(geo, [0], [stand], spots, false, null).children).toHaveLength(0)
})
