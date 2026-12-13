import { type BufferGeometry, DataTexture, Mesh, MeshBasicMaterial, MeshStandardMaterial, Vector2 } from 'three'
import { expect, it, vi } from 'vitest'
import { deriveGeometry } from '../../../lib/husplanen/attic'
import { BED_SIZES, type BedSize } from '../../../lib/husplanen/items'
import { examplePlan, type BedItem, type FurnitureItem } from '../../../lib/husplanen/plan'
import { floorContacts } from './floorContacts'
import type { SceneMats } from './materials'
import { buildFloors, buildKnee } from './shell'

const plan = examplePlan()
const geo = deriveGeometry(plan.options.attic)
const bed: BedItem = { id: 'b', type: 'bed', size: '160×200', x: 2, z: 0, rot: 0 }

function setup() {
  const mats = { floor: new MeshStandardMaterial(), M: {}, M2: {} } as unknown as SceneMats
  const { floor } = buildFloors(geo, plan, mats)
  const knee = buildKnee(geo, { ...plan, options: { ...plan.options, knee: { S: [1], N: [] } } }, mats, false)
  const contacts = floorContacts(geo, floor, knee)
  const mesh = contacts.group.children[0] as Mesh<BufferGeometry, MeshBasicMaterial>
  const mask = mesh.material.alphaMap as DataTexture
  mask.updateMatrix()
  function sample(x: number, z: number) {
    const { data, width, height } = mask.image
    const uv = mask.transformUv(new Vector2(x, -z))
    return data![2 * (Math.floor(uv.y * height) * width + Math.floor(uv.x * width)) + 1]
  }
  return { contacts, floor, knee, mesh, mask, sample }
}

it('shares floor cutouts and open eaves, leaving ownership and traced shadows to the shell', () => {
  const { contacts, floor, knee, mesh, mask } = setup()
  expect(contacts.group.userData.overlay).toBe(true)
  expect(mesh.geometry).toBe(floor.geometry)
  expect(mesh.material.depthWrite).toBe(false)
  const eaves = knee.children.find(c => c instanceof Mesh && c.material === floor.material) as Mesh
  expect(contacts.group.children).toHaveLength(2)
  expect((contacts.group.children[1] as Mesh).geometry).toBe(eaves.geometry)
  const shellDispose = vi.spyOn(floor.geometry, 'dispose')
  const maskDispose = vi.spyOn(mask, 'dispose')
  const matDispose = vi.spyOn(mesh.material, 'dispose')
  contacts.dispose()
  expect(maskDispose).toHaveBeenCalledOnce()
  expect(matDispose).toHaveBeenCalledOnce()
  expect(shellDispose).not.toHaveBeenCalled()
})

it('matches every bed width, stays soft at the edges and deepens near each foot', () => {
  const { contacts, sample } = setup()
  for (const [size, w] of Object.entries(BED_SIZES)) {
    contacts.update([{ ...bed, size: size as BedSize }], null)
    const centre = sample(2, 0)
    expect(centre).toBeGreaterThan(0)
    expect(sample(2 + w / 2 - .133, .84)).toBeGreaterThan(centre)
    expect(sample(2 + w / 2, 0)).toBeLessThan(centre)
    expect(sample(2 + w / 2 + .1, 0)).toBeGreaterThan(0)
    expect(sample(2 + w / 2 + .26, 0)).toBe(0)
  }
})

it('moves and rotates with the furniture and clears old contacts on preview or deletion', () => {
  const { contacts, sample } = setup()
  const table: FurnitureItem = { type: 'nightstand', id: 'n', w: .45, d: .4, h: .5, x: 1, z: -1, rot: 0 }
  const chest: FurnitureItem = { ...table, id: 'c', type: 'dresser', x: 4, z: 1, w: .8 }
  contacts.update([table, chest], null)
  expect(sample(1, -1)).toBeGreaterThan(0)
  expect(sample(4.35, 1)).toBeGreaterThan(0)
  contacts.update([table, { ...chest, x: 5, rot: 90 }], table.id)
  expect(sample(1, -1)).toBe(0)
  expect(sample(4.35, 1)).toBe(0)
  expect(sample(5.35, 1)).toBe(0)
  expect(sample(5, 1.35)).toBeGreaterThan(0)
  contacts.update([], null)
  expect(sample(5, 1.35)).toBe(0)
  expect(contacts.group.visible).toBe(false)
})
