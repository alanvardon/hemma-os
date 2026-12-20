import { BoxGeometry, Box3, DataTexture, Mesh, MeshStandardMaterial, PointLight, ShaderLib, Vector3, type WebGLRenderer } from 'three'
import { expect, it, vi } from 'vitest'
import { ATTIC_DEF, ceilAt, deriveGeometry } from '../../../lib/husplanen/attic'
import { BEDROOM_LAMP, lampSpots, TABLE_LAMP_RISE } from '../../../lib/husplanen/lamps'
import { examplePlan, type FurnitureItem } from '../../../lib/husplanen/plan'
import { bedsideFixtures, shadedDraw } from './bedside'
import { buildLamps } from './lighting'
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

it('fits a compact fixture and its bulb below a finished slope on either side', () => {
  for (const z of [-1.19, 1.19]) {
    const table = { ...stand, z }
    const board = [0]
    const lights = lampSpots(geo, [table], board)
    const group = bedsideFixtures(geo, board, [table], lights, true, null)
    expect(group.children).toHaveLength(1)
    const shade = group.getObjectByName('Shade') as Mesh
    const box = new Box3().setFromObject(group)
    expect(box.min.y).toBeCloseTo(table.h)
    expect(box.max.y - table.h).toBeCloseTo(.285, 3)
    const bounds = new Box3().setFromObject(shade)
    expect(bounds.containsPoint(new Vector3(...lights[1].at))).toBe(true)
    const positions = shade.geometry.getAttribute('position')
    let gap = Infinity
    for (let i = 0; i < positions.count; i++) {
      const point = new Vector3().fromBufferAttribute(positions, i).applyMatrix4(shade.matrixWorld)
      gap = Math.min(gap, ceilAt(geo, board, point.x, point.z) - point.y)
    }
    expect(gap).toBeGreaterThan(.01)
    const tall = [{ ...table, h: .65 }]
    expect(bedsideFixtures(geo, board, tall, lampSpots(geo, tall, board), true, null).children).toHaveLength(0)
  }
})

it('keeps the private lamp proportional, seated on the stand and lit only at night', () => {
  const shade = new MeshStandardMaterial({ name: 'Shade' })
  const lamp = new Mesh(new BoxGeometry(.24, .3, .24).translate(0, .15, 0), shade)
  const narrow = { ...stand, w: .22 }
  const sources = lampSpots(geo, [narrow], [], BEDROOM_LAMP)
  for (const lit of [false, true]) {
    const fixtures = bedsideFixtures(geo, [], [narrow], sources, lit, null, lamp)
    const model = fixtures.children[0] as Mesh<BoxGeometry, MeshStandardMaterial>
    expect(model.scale.toArray()).toEqual([.9, .9, .9])
    const bounds = new Box3().setFromObject(model)
    expect(bounds.min.y).toBeCloseTo(narrow.h)
    expect(bounds.max.y).toBeLessThan(ceilAt(geo, [], narrow.x, Math.abs(narrow.z) + .108))
    expect(sources.at(-1)?.at[1]).toBeCloseTo(narrow.h + .227 * .9)
    expect(model.material.emissive.getHex() !== 0).toBe(lit)
    expect(shade.emissive.getHex()).toBe(0)
  }
})

function model(name: string, w: number, h: number, d: number) {
  const mesh = new Mesh(new BoxGeometry(w, h, d).translate(0, h / 2, 0), new MeshStandardMaterial())
  mesh.name = name
  return mesh
}

const decor = { books: model('Books', .18, .0376, .12654), vase: model('Vase', .14, .2053, .075) }
const lamp = model('Lamp', .24, .3, .24)

it('keeps the styled pieces on the tabletop clear of the lamp across moves and rotations', () => {
  for (const z of [-1.15, 1.19]) {
    for (const rot of [0, 90, 180, 270]) {
      const table = { ...stand, x: 2, z, rot }
      const sources = lampSpots(geo, [table], [1], BEDROOM_LAMP)
      const group = bedsideFixtures(geo, [1], [table], sources, false, null, lamp, decor)
      const fixture = group.getObjectByName('Lamp')!
      expect(fixture.position.toArray()).toEqual([table.x, table.h, z])
      const original = z < 0 ? decor.vase : decor.books
      const prop = group.getObjectByName(original.name) as Mesh
      expect(prop).not.toBe(original)
      expect(prop.geometry).toBe(original.geometry)
      expect(prop.rotation.y).toBeCloseTo(rot * Math.PI / 180)
      const bounds = new Box3().setFromObject(prop)
      expect(bounds.min.y).toBeCloseTo(table.h)
      const edge = Math.max(Math.abs(bounds.min.z), Math.abs(bounds.max.z))
      expect(bounds.max.y + .01).toBeLessThan(ceilAt(geo, [1], table.x, edge))
      // At right angles the world bounds are exact. Books fit below the shade.
      const distance = bounds.distanceToPoint(fixture.position)
      expect(distance).toBeGreaterThan(z < 0 ? BEDROOM_LAMP.radius : .049)
      for (const x of [bounds.min.x, bounds.max.x]) {
        for (const depth of [bounds.min.z, bounds.max.z]) {
          const local = new Vector3(x - table.x, 0, depth - z).applyAxisAngle(new Vector3(0, 1, 0), -prop.rotation.y)
          expect(Math.abs(local.x)).toBeLessThan(table.w / 2)
          expect(local.z).toBeGreaterThan(0)
          expect(local.z).toBeLessThan(table.d / 2)
        }
      }
    }
  }
})

it('omits styling on a small stand, against the sloping roof, or with a hidden or missing lamp', () => {
  for (const table of [{ ...stand, d: .3 }, { ...stand, rot: 180, h: .64, z: -1.15 }]) {
    const sources = lampSpots(geo, [table], [0], BEDROOM_LAMP)
    expect(bedsideFixtures(geo, [0], [table], sources, true, null, lamp, decor).children.map(o => o.name)).toEqual(['Lamp'])
    expect(bedsideFixtures(geo, [0], [table], sources, true, table.id, lamp, decor).children).toHaveLength(0)
    expect(bedsideFixtures(geo, [0], [table], [], true, null, lamp, decor).children).toHaveLength(0)
  }
})

it('softens only fitted Studio lights during the live draw and restores the Photo sources', () => {
  const template = model('TableLamp', .24, .3, .24)
  const items = [stand, { ...stand, id: 'hidden', x: stand.x + .6 }, { ...stand, id: 'bare', x: stand.x + 1, w: .1 }]
  const spots = lampSpots(geo, items, [], BEDROOM_LAMP)
  const fixtures = bedsideFixtures(geo, [], items, spots, true, 'hidden', template, decor)
  const lamps = buildLamps(spots, true)
  const lights = lamps.group.children.filter(o => o instanceof PointLight)
  const state = () => lights.map(l => [l.intensity, l.decay, l.distance])
  const original = state()
  const render = shadedDraw(lamps.group, fixtures)
  expect(() => render(() => {
    const near = (l: PointLight) => l.intensity / .15 ** l.decay
    expect(near(lights[1])).toBeLessThan(near(lights[2]) * .5)
    expect(state()[0]).toEqual(original[0])
    expect(state().slice(2)).toEqual(original.slice(2))
    throw new Error('interrupted')
  })).toThrow('interrupted')
  expect(state()).toEqual(original)
  fixtures.children[0].visible = false
  render(() => expect(state()).toEqual(original))
  lamps.dispose()
})

it('preserves the source shade while adding pleat transmission to the live Studio copy', () => {
  const template = model('TableLamp', .24, .3, .24)
  template.material.name = 'Shade'
  const lamps = lampSpots(geo, [stand], [], BEDROOM_LAMP)
  const group = bedsideFixtures(geo, [], [stand], lamps, true, null, template, decor)
  const shade = (group.children[0] as typeof template).material
  const shader = { ...ShaderLib.standard } as Parameters<typeof shade.onBeforeCompile>[0]
  shade.onBeforeCompile(shader, {} as WebGLRenderer)
  expect(shader.vertexShader).toContain('shadePosition = position')
  expect(shader.fragmentShader).toContain('linenTransmission(height,')
  expect(shader.fragmentShader).toContain('dFdx(shadePosition.xz)')
  expect(shader.fragmentShader).toContain('fold = mix(fold,')
  expect(shader.fragmentShader).toContain('totalEmissiveRadiance *=')
  expect(shade.emissiveIntensity).toBe(.85)
  expect(shade.customProgramCacheKey()).not.toBe(template.material.customProgramCacheKey())
  expect(template.material.emissive.getHex()).toBe(0)
})
