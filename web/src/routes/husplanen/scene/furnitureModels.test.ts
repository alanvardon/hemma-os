// The model swap in buildFurniture and the template-skipping disposal (plan
// 142): a wrong dispose would free a shared template and blank every copy.

import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import * as THREE from 'three'
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js'
import { describe, expect, it, vi } from 'vitest'
import { roofZAt } from '../../../lib/husplanen/attic'
import type { BedItem, Item } from '../../../lib/husplanen/plan'
import { goldPlan } from '../../../lib/husplanen/testkit'
import { furnWarnings } from '../../../lib/husplanen/warnings'
import { furnitureChecks } from '../../../lib/husplanen/items'
import { buildItem } from './itemsScene'
import type { SceneMats } from './materials'
import { createModels, prepareVertexColours, type SceneModels } from './models'
import { disposeBuilt, disposeObject, markTemplate } from './util'

const { plan, geo } = goldPlan('example')
const slice = { items: plan.items.filter((i) => i.type === 'skylight'), options: plan.options }

function fakeMats(): SceneMats {
  const shared = new Set<THREE.Material>()
  const M = new Proxy({} as Record<string, THREE.Material>, {
    get(t, k: string) {
      if (!t[k]) {
        t[k] = new THREE.MeshBasicMaterial()
        shared.add(t[k])
      }
      return t[k]
    },
  })
  return { M, shared } as unknown as SceneMats
}

function template(): THREE.Group {
  const g = new THREE.Group()
  const m = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshStandardMaterial({ map: new THREE.Texture() }))
  markTemplate(m.geometry)
  markTemplate(m.material)
  g.add(m)
  return g
}

/** A model cache whose loads resolve when the test says so. */
function fakeModels(result: THREE.Group | null) {
  let release!: () => void
  const gate = new Promise<void>((r) => (release = r))
  const models: SceneModels = { artwork: () => [], template: vi.fn(() => gate.then(() => result)), dispose: vi.fn() }
  return { models, release: async () => (release(), await gate, await Promise.resolve(), await Promise.resolve()) }
}

type Box = Extract<Item, { type: 'desk' | 'sofa' | 'dresser' | 'nightstand' | 'wardrobe' | 'rug' }>
const desk = (over: { z?: number; rot?: number } = {}): Box => ({ id: 'd1', type: 'desk', x: geo.L / 2, z: 0, rot: 90, w: 1.2, d: 0.6, h: 0.75, ...over })

const meshes = (o: THREE.Object3D) => {
  const out: THREE.Mesh[] = []
  o.traverse((m) => (m as THREE.Mesh).isMesh && out.push(m as THREE.Mesh))
  return out
}

describe('buildFurniture model swap', () => {
  it('returns the box at once, then swaps in the scaled model inside the same group', async () => {
    const tpl = template()
    const { models, release } = fakeModels(tpl)
    const mats = fakeMats()
    const b = buildItem(geo, slice, desk(), mats, models)
    expect(models.template).toHaveBeenCalledWith('desk.glb')
    const boxes = meshes(b.obj)
    expect(boxes.length).toBeGreaterThan(1)
    const boxDispose = boxes.map((m) => vi.spyOn(m.geometry, 'dispose'))
    await release()
    expect(b.obj.userData.itemId).toBe('d1')
    expect(b.obj.rotation.y).toBeCloseTo(Math.PI / 2)
    expect(b.obj.children).toHaveLength(1)
    const inst = b.obj.children[0]
    expect(inst.userData.model).toBe('desk')
    // 1.2/1.134, 0.75/0.8, 0.6/0.706 (modelFit.test.ts)
    expect(inst.scale.toArray()).toEqual([expect.closeTo(1.058201, 5), expect.closeTo(0.9375, 5), expect.closeTo(0.849858, 5)])
    const [m] = meshes(inst)
    expect(m.geometry).toBe((tpl.children[0] as THREE.Mesh).geometry) // shared, not copied
    boxDispose.forEach((s) => expect(s).toHaveBeenCalled()) // the replaced box parts are freed
  })

  it('keeps the clash overlay when the model comes in', async () => {
    const z = roofZAt(geo, 0.5) // the roof is 0.5 m up here: a 0.75 m desk hits it
    const it = desk({ z, rot: 0 })
    expect(furnWarnings(geo, slice, it, furnitureChecks(it).checks).clash).toBe(true)
    const { models, release } = fakeModels(template())
    const b = buildItem(geo, slice, it, fakeMats(), models)
    await release()
    const overlay = b.obj.children.filter((c) => c.userData.overlay)
    expect(overlay).toHaveLength(1)
    expect(b.obj.children.some((c) => c.userData.model === 'desk')).toBe(true)
  })

  it('leaves an item disposed before the load resolves alone', async () => {
    const { models, release } = fakeModels(template())
    const mats = fakeMats()
    const b = buildItem(geo, slice, desk(), mats, models)
    const before = [...b.obj.children]
    disposeBuilt(b, mats.shared)
    await release()
    expect(b.obj.children).toEqual(before)
  })

  it('still swaps an item whose dispose was a StrictMode replay: disposed but still in the scene', async () => {
    const { models, release } = fakeModels(template())
    const mats = fakeMats()
    const b = buildItem(geo, slice, desk(), mats, models)
    new THREE.Group().add(b.obj)
    disposeBuilt(b, mats.shared)
    await release()
    expect(b.obj.children.map((c) => c.userData.model)).toEqual(['desk'])
  })

  it('keeps the box when the model fails to load', async () => {
    const { models, release } = fakeModels(null)
    const b = buildItem(geo, slice, desk(), fakeMats(), models)
    const before = [...b.obj.children]
    await release()
    expect(b.obj.children).toEqual(before)
  })

  const bed: BedItem = { id: 'b', type: 'bed', x: 2, z: 0, rot: 90, size: '160×200' }

  it('fits a private bedroom to editable items without requesting or disposing public models', () => {
    const { models } = fakeModels(null)
    const mats = fakeMats()
    const bedroom = {
      bed: template(), nightstand: template(), rug: template(), lamp: template(),
      oak: new THREE.MeshStandardMaterial(), plaster: new THREE.MeshStandardMaterial(), dispose: vi.fn(),
    }
    models.bedroom = bedroom
    const cases = [
      [bed, bedroom.bed, [1, 1 / 1.0404, 1]],
      [{ ...desk(), type: 'nightstand', w: .54, h: .5, d: .4 }, bedroom.nightstand, [1.2, 1, 1]],
      [{ ...desk(), type: 'rug', w: 2, h: .01, d: 1.5 }, bedroom.rug, [2 / 1.6002, 1, 1.5 / 1.1002]],
    ] as const
    for (const [item, source, scale] of cases) {
      const built = buildItem(geo, slice, item, mats, models)
      const model = built.obj.children[0]
      expect(built.obj.userData.itemId).toBe(item.id)
      expect(built.obj.position.toArray()).toEqual([item.x, 0, item.z])
      expect(built.obj.rotation.y).toBeCloseTo(Math.PI / 2)
      expect(model.scale.toArray()).toEqual(scale.map(n => expect.closeTo(n, 5)))
      expect(model).not.toBe(source)
      const [mesh] = meshes(source)
      expect(meshes(model)[0].geometry).toBe(mesh.geometry)
      const release = vi.spyOn(mesh.geometry, 'dispose')
      disposeBuilt(built, mats.shared)
      expect(release).not.toHaveBeenCalled()
    }
    expect(models.template).not.toHaveBeenCalled()
    const single = buildItem(geo, slice, { ...bed, size: '90×200' }, mats, models)
    expect(single.obj.children.length).toBeGreaterThan(1)
    disposeBuilt(single, mats.shared)
  })

  it('seats the books on the light nightstand shelf and shares them until the cache is disposed', async () => {
    const bytes = readFileSync(resolve(__dirname, '../../../../public/vindsplanen/models/nightstand-light.glb'))
    const loader = new GLTFLoader().register(() => ({ name: 'geometry-only', loadTexture: async () => new THREE.Texture() }))
    const gltf = await loader.parseAsync(Uint8Array.from(bytes).buffer, '')
    const bounds = new THREE.Box3().setFromObject(gltf.scene)
    const ray = new THREE.Raycaster(new THREE.Vector3(0, .45, .05), new THREE.Vector3(0, -1, 0))
    const shelf = ray.intersectObject(gltf.scene)[0].point.y
    const load = vi.spyOn(GLTFLoader.prototype, 'loadAsync').mockResolvedValueOnce(gltf)
    const cache = createModels(4)
    try {
      const root = (await cache.template('nightstand-light.glb'))!
      const books = root.getObjectByName('ShelfBooks') as THREE.Mesh<THREE.BufferGeometry, THREE.MeshStandardMaterial>
      const stack = new THREE.Box3().setFromObject(books)
      expect(stack.min.y).toBeCloseTo(shelf, 5)
      expect(bounds.containsBox(stack)).toBe(true)
      const colour = books.geometry.getAttribute('color')
      expect(colour.array).toBeInstanceOf(Float32Array)
      expect(colour.itemSize).toBe(4)
      const release = vi.spyOn(books.geometry, 'dispose')
      disposeObject(root.clone(true), new Set())
      expect(release).not.toHaveBeenCalled()
      cache.dispose()
      expect(release).toHaveBeenCalledOnce()
    } finally {
      load.mockRestore()
    }
  })

  it('loads the exported bed in metres with the headboard at −z and the footprint centred on the floor', async () => {
    const bytes = readFileSync(resolve(__dirname, '../../../../public/vindsplanen/models/bed-160.glb'))
    expect(bytes.byteLength).toBeLessThan(2 * 1024 * 1024)
    // Keep real geometry and transforms. Only browser image decoding is stubbed.
    const loader = new GLTFLoader().register(() => ({ name: 'geometry-only', loadTexture: async () => new THREE.Texture() }))
    const { scene } = await loader.parseAsync(Uint8Array.from(bytes).buffer, '')
    const bounds = new THREE.Box3().setFromObject(scene)
    expect(bounds.min.toArray()).toEqual([expect.closeTo(-0.8, 4), expect.closeTo(0, 4), expect.closeTo(-1, 4)])
    expect(bounds.max.toArray()).toEqual([expect.closeTo(0.8, 4), expect.closeTo(1, 4), expect.closeTo(1, 4)])
    const head = new THREE.Box3().setFromObject(scene.getObjectByName('Headboard')!)
    expect(head.max.y).toBeCloseTo(1, 4)
    expect(head.max.z).toBeLessThan(-0.9)
    // Raised channels and their bound edge stay on the padded face.
    const rolls = scene.getObjectByName('Channel_tufting') as THREE.Mesh<THREE.BufferGeometry, THREE.MeshStandardMaterial>
    expect(rolls.material.normalMap).toBeInstanceOf(THREE.Texture)
    const welt = scene.getObjectByName('Headboard_welt') as THREE.Mesh
    expect(welt.material).toBe(rolls.material)
    const edge = new THREE.Box3().setFromObject(welt)
    expect(edge.max.y).toBeLessThan(head.max.y)
    expect(edge.max.z).toBeGreaterThan(head.max.z)
    const position = rolls.geometry.getAttribute('position')
    const crest = new THREE.Box3().setFromObject(rolls).max.z
    // Each sewn join comes back to the backing between two padded ridges.
    for (let i = 1; i < 8; i++) {
      const x = (i - 4) * .195
      const depths = Array.from({ length: position.count }, (_, k) => k)
        .filter(k => Math.abs(position.getX(k) - x) < .003 && Math.abs(position.getY(k) - .68) < .06)
        .map(k => position.getZ(k))
      expect(depths.length).toBeGreaterThan(0)
      expect(crest - Math.min(...depths)).toBeGreaterThan(.04)
    }
    const body = new THREE.Box3().setFromObject(scene.getObjectByName('Turnback')!)
    expect(body.max.y).toBeCloseTo(furnitureChecks(bed).h, 2)
    // The local contact bake and woven relief must survive the Blender export.
    const duvet = scene.getObjectByName('Duvet') as THREE.Mesh<THREE.BufferGeometry, THREE.MeshStandardMaterial>
    expect(duvet.material.normalMap).toBeInstanceOf(THREE.Texture)
    const throwMesh = scene.getObjectByName('Woven_throw') as THREE.Mesh<THREE.BufferGeometry, THREE.MeshStandardMaterial>
    expect(throwMesh.material.normalMap).toBeInstanceOf(THREE.Texture)
    expect(throwMesh.material.normalMap).not.toBe(duvet.material.normalMap)
    expect(scene.getObjectByName('Knotted_edge')).toBeInstanceOf(THREE.Mesh)
    expect(duvet.material.vertexColors).toBe(true)
    const colours = duvet.geometry.getAttribute('color')
    expect(colours.count).toBe(duvet.geometry.getAttribute('position').count)
    const shading = Array.from({ length: colours.count }, (_, i) => colours.getX(i))
    expect(shading.some(value => value < 0.7)).toBe(true)
    expect(shading.some(value => value > 0.95)).toBe(true)

    // Photo mode merges raw arrays. That view and WebGL must see the same
    // brightness even if Blender packed the bake into normalized integers.
    prepareVertexColours(duvet.geometry)
    const linear = duvet.geometry.getAttribute('color')
    expect(linear.array).toBeInstanceOf(Float32Array)
    expect(linear.normalized).toBe(false)
    expect(shading.every((v, i) => Math.abs(linear.array[i * 4] - v) < 1e-6)).toBe(true)
    prepareVertexColours(duvet.geometry)
    expect(duvet.geometry.getAttribute('color')).toBe(linear)
  })

  it('keeps the relaxed bedding above the oak lip and the short loops against the throw', async () => {
    const bytes = readFileSync(resolve(__dirname, '../../../../public/vindsplanen/models/bed-160.glb'))
    const loader = new GLTFLoader().register(() => ({ name: 'geometry-only', loadTexture: async () => new THREE.Texture() }))
    const { scene } = await loader.parseAsync(Uint8Array.from(bytes).buffer, '')
    scene.updateMatrixWorld()
    const vertices = (name: string) => {
      const mesh = scene.getObjectByName(name) as THREE.Mesh<THREE.BufferGeometry>
      const pos = mesh.geometry.getAttribute('position')
      return Array.from({ length: pos.count }, (_, i) =>
        new THREE.Vector3().fromBufferAttribute(pos, i).applyMatrix4(mesh.matrixWorld))
    }
    const duvet = new THREE.Box3().setFromPoints(vertices('Duvet'))
    const cap = new THREE.Box3().setFromObject(scene.getObjectByName('Cap')!)
    expect(duvet.min.y).toBeGreaterThanOrEqual(cap.max.y)
    expect(duvet.min.y).toBeLessThan(.32)
    expect(duvet.max.y).toBeLessThanOrEqual(furnitureChecks(bed).h)
    // The hem can curve down over the foot. Check proximity in 3D,
    // allowing for the spacing of the throw's grid and the yarn length.
    const woven = vertices('Woven_throw')
    const loops = vertices('Knotted_edge')
    expect(loops.length).toBeGreaterThan(0)
    expect(loops.every(p => woven.some(q => q.distanceToSquared(p) < .025 ** 2))).toBe(true)
  })

  it('expands RGB colours to opaque RGBA for merging with uncoloured geometry', () => {
    const geo = new THREE.BufferGeometry()
    geo.setAttribute('color', new THREE.Uint8BufferAttribute([255, 0, 51], 3, true))
    prepareVertexColours(geo)
    expect(Array.from(geo.getAttribute('color').array)).toEqual([1, 0, expect.closeTo(0.2), 1])
  })

  it('fits the compact dresser, including its pulls, and keeps both bedroom models within budget', async () => {
    const models = resolve(__dirname, '../../../../public/vindsplanen/models')
    const bytes = readFileSync(resolve(models, 'dresser-oak.glb'))
    expect(bytes.length + readFileSync(resolve(models, 'bed-160.glb')).length).toBeLessThan(2 * 1024 * 1024)
    const loader = new GLTFLoader().register(() => ({ name: 'geometry-only', loadTexture: async () => new THREE.Texture() }))
    const { scene } = await loader.parseAsync(Uint8Array.from(bytes).buffer, '')
    const materials: THREE.MeshStandardMaterial[] = []
    scene.traverse(obj => {
      if (obj instanceof THREE.Mesh && obj.material instanceof THREE.MeshStandardMaterial) materials.push(obj.material)
    })
    expect(materials.find(mat => mat.name === 'Oiled oak')?.normalMap).toBeInstanceOf(THREE.Texture)
    const bounds = new THREE.Box3().setFromObject(scene, true)
    expect(bounds.min.toArray()).toEqual([expect.closeTo(-0.4, 4), expect.closeTo(0, 4), expect.closeTo(-0.225, 4)])
    expect(bounds.max.toArray()).toEqual([expect.closeTo(0.4, 4), expect.closeTo(0.8, 4), expect.closeTo(0.225, 4)])
  })

  it('keeps the bed orientation and clearance overlay, sharing full-height geometry', async () => {
    const { models, release } = fakeModels(template())
    const mats = fakeMats()
    const first = buildItem(geo, slice, { ...bed, z: roofZAt(geo, 0.6) }, mats, models)
    const second = buildItem(geo, slice, { ...bed, id: 'b2' }, mats, models)
    expect(models.template).toHaveBeenCalledWith('bed-160.glb')
    const clash = first.obj.children.find((c) => c.userData.overlay)
    expect(clash).toBeDefined()
    await release()
    expect(first.obj.children).toContain(clash)
    const inst = first.obj.children.find((c) => c.userData.model === 'bed-160')!
    expect(first.obj.userData.itemId).toBe('b')
    expect(first.obj.rotation.y).toBeCloseTo(Math.PI / 2)
    expect(inst.scale.toArray()).toEqual([1, 1, 1])
    expect(inst).not.toBe(second.obj.children[0])
    expect(meshes(inst)[0].geometry).toBe(meshes(second.obj)[0].geometry)
  })

  it('ignores a late bed after a resize and keeps procedural beds on failure', async () => {
    const { models, release } = fakeModels(template())
    const mats = fakeMats()
    const old = buildItem(geo, slice, bed, mats, models)
    disposeBuilt(old, mats.shared)
    const small = buildItem(geo, slice, { ...bed, size: '140×200' }, mats, models)
    await release()
    expect(models.template).toHaveBeenCalledTimes(1)
    expect([...old.obj.children, ...small.obj.children].some((c) => c.userData.model)).toBe(false)
    const failed = fakeModels(null)
    const fallback = buildItem(geo, slice, bed, mats, failed.models)
    const before = [...fallback.obj.children]
    await failed.release()
    expect(fallback.obj.children).toEqual(before)
  })

  it('does not load a model when none fits, or for wardrobes and rugs', () => {
    const { models } = fakeModels(template())
    const mats = fakeMats()
    buildItem(geo, slice, { id: 's', type: 'sofa', x: 2, z: 0, rot: 0, w: 3, d: 0.75, h: 0.82 }, mats, models)
    buildItem(geo, slice, { ...bed, size: '180×200' }, mats, models)
    buildItem(geo, slice, { id: 'w', type: 'wardrobe', x: 2, z: 0, rot: 0, w: 1, d: 0.6, h: 2 }, mats, models)
    buildItem(geo, slice, { id: 'r', type: 'rug', x: 2, z: 0, rot: 0, w: 2, d: 1.4, h: 0.01 }, mats, models)
    expect(models.template).not.toHaveBeenCalled()
  })
})

describe('disposeObject and model templates', () => {
  it('skips template geometry, materials and their textures but frees the rest', () => {
    const tpl = template()
    const tm = tpl.children[0] as THREE.Mesh<THREE.BufferGeometry, THREE.MeshStandardMaterial>
    const spies = [vi.spyOn(tm.geometry, 'dispose'), vi.spyOn(tm.material, 'dispose'), vi.spyOn(tm.material.map!, 'dispose')]
    const root = new THREE.Group()
    const own = new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshBasicMaterial())
    const ownGeo = vi.spyOn(own.geometry, 'dispose')
    const ownMat = vi.spyOn(own.material, 'dispose')
    root.add(tpl.clone(true), tpl.clone(true), own)
    disposeObject(root, new Set())
    spies.forEach((s) => expect(s).not.toHaveBeenCalled())
    expect(ownGeo).toHaveBeenCalled()
    expect(ownMat).toHaveBeenCalled()
  })
})
