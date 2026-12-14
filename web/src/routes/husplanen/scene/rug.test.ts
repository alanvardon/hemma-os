import { Box3, DataTexture, Mesh, Raycaster, Vector3 } from 'three'
import { expect, it, vi } from 'vitest'
import { goldPlan } from '../../../lib/husplanen/testkit'
import { buildFurniture } from './itemsScene'
import type { SceneMats } from './materials'
import { woolMaterial } from './rug'
import { disposeObject } from './util'

const { plan, geo } = goldPlan('example')

it.each([[.1, .1], [1.6, 1.1], [4, 4]])('keeps the pile pickable inside a %s × %s m rug', (w, d) => {
  const rug = woolMaterial(4)
  const mats = { M: { rug } } as unknown as SceneMats
  const { obj } = buildFurniture(geo, plan, { id: 'r', type: 'rug', x: 2, z: 0, rot: 90, w, d, h: .01 }, mats)
  obj.updateMatrixWorld()
  const box = new Box3().setFromObject(obj)
  const span = box.getSize(new Vector3())
  expect(span.x).toBeCloseTo(d, 5)
  expect(span.z).toBeCloseTo(w, 5)
  expect(box.min.y).toBeCloseTo(0, 5)
  expect(box.max.y).toBeCloseTo(.012, 5)
  const ray = new Raycaster(new Vector3(2, 1, 0), new Vector3(0, -1, 0))
  const top = ray.intersectObject(obj)[0]
  expect(top.point.y).toBeGreaterThan(.009)
  expect(top.object.userData.overlay).toBeFalsy()
  const meshes = obj.children as Mesh[]
  expect(meshes.length).toBeLessThanOrEqual(2)
  const count = meshes.reduce((sum, mesh) => sum + mesh.geometry.attributes.position.count, 0)
  expect(count).toBeLessThan(12000)
  for (const mesh of meshes) {
    expect(mesh.material).toBe(rug)
    expect(mesh.receiveShadow).toBe(true)
    const { color, position } = mesh.geometry.attributes
    expect(color.count).toBe(position.count)
    expect(color.itemSize).toBe(4)
  }
  const colours = (top.object as Mesh).geometry.getAttribute('color')
  expect(new Set(Array.from({ length: colours.count }, (_, i) => colours.getX(i))).size).toBeGreaterThan(1)
  disposeObject(obj, new Set([rug]))
  rug.dispose()
})

it('shares a repeatable fibre pattern until the scene releases its material', () => {
  const rug = woolMaterial(4)
  const other = woolMaterial(8)
  const map = rug.map as DataTexture
  const relief = rug.normalMap!
  expect(map.repeat).toEqual(relief.repeat)
  expect(map.generateMipmaps).toBe(true)
  const pixels = map.image.data as Uint8Array
  const repeat = (other.map as DataTexture).image.data as Uint8Array
  expect(pixels.every((value, i) => value === repeat[i])).toBe(true)
  const dispose = [map, relief].map(t => vi.spyOn(t, 'dispose'))
  disposeObject(new Mesh(undefined, rug), new Set([rug]))
  for (const spy of dispose) expect(spy).not.toHaveBeenCalled()
  rug.dispose()
  for (const spy of dispose) expect(spy).toHaveBeenCalledOnce()
  other.dispose()
})
