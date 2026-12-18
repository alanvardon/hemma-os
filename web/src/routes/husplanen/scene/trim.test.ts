import { Box3, DirectionalLight, Mesh, MeshStandardMaterial, NeutralToneMapping, Raycaster, Scene, Vector3 } from 'three'
import { expect, it } from 'vitest'
import { ATTIC_DEF, deriveGeometry, slopePoint } from '../../../lib/husplanen/attic'
import { partitionDoor, PARTITION_DOOR_W } from '../../../lib/husplanen/doors'
import { SKY_SIZES, skyRect, type SkySize } from '../../../lib/husplanen/items'
import { examplePlan, type SkylightItem, type WallItem } from '../../../lib/husplanen/plan'
import { drawInteractive } from './daylight'
import { buildFurniture, buildSkylight, buildWall } from './itemsScene'
import type { SceneMats } from './materials'
import { buildKnee, buildSlopes } from './shell'
import { joineryPaint } from './trim'

const trim = joineryPaint()
const wall = new MeshStandardMaterial()
const sash = new MeshStandardMaterial({ vertexColors: true })
const mats = {
  wall, panel: wall, board: wall,
  M: { trim: new MeshStandardMaterial(), frame: trim, lining: trim, sash, metal: trim, oak: trim, glass: trim, linen: trim, rug: trim },
} as unknown as SceneMats
const plan = examplePlan()

it.each(['N', 'S'] as const)('leaves the clear aperture through the %s roof after moving a skylight', (slope) => {
  for (const [ridge, bay] of [[2.6, 1], [3.1, 3]]) {
    const geo = deriveGeometry({ ...ATTIC_DEF, ridge })
    const sky: SkylightItem = { type: 'skylight', id: 's', slope, bay, size: '78×118', bottom: 1.1 }
    const items = [sky]
    const { obj } = buildSkylight(geo, { items, options: { ...plan.options, board: [bay] } }, sky, mats)
    // The top pull extends into the room from the sash on either slope.
    const pull = obj.children.find(child => child.rotation.y !== 0 && !child.userData.glass)!
    const bounds = new Box3().setFromObject(pull)
    const innerEdge = slope === 'S' ? bounds.min.z : -bounds.max.z
    const outerEdge = slope === 'S' ? bounds.max.z : -bounds.min.z
    const sashFace = geo.ROOF_T - .05 - .035
    expect(outerEdge).toBeCloseTo(sashFace, 2)
    expect(innerEdge).toBeLessThan(sashFace - .03)
    expect(bounds.min.y).toBeGreaterThan(1.18 / 2 - .07)
    const panel = buildSlopes(geo, items, mats)[slope]
    obj.updateMatrixWorld()
    const { x0, s0, s1 } = skyRect(geo, sky)
    const intoRoof = (inset: number) => {
      const point = (d: number) => new Vector3(...slopePoint(geo, slope, x0 + inset, (s0 + s1) / 2, d))
      const ray = new Raycaster(point(1), point(0).sub(point(1)).normalize())
      return ray.intersectObjects([obj, panel]).map((hit) => hit.object)
    }
    // The 60 mm sash and bead meet the glass immediately inside the measured edge.
    expect(intoRoof(0.055).some((o) => !o.userData.glass)).toBe(true)
    const aperture = intoRoof(0.065)
    expect(aperture).toHaveLength(1)
    expect(aperture[0].userData.glass).toBe(true)
    expect(obj.children.length).toBeLessThanOrEqual(5)
  }
})

it.each(Object.keys(SKY_SIZES) as SkySize[])('fits the lining and hardware to a %s roof window in four meshes', size => {
  const geo = deriveGeometry(ATTIC_DEF)
  const sky: SkylightItem = { type: 'skylight', id: 's', slope: 'S', bay: 1, size, bottom: 1.1 }
  const { obj } = buildSkylight(geo, { items: [sky], options: plan.options }, sky, mats)
  const { w, h } = SKY_SIZES[size]
  const meshes = obj.children as Mesh[]
  expect(meshes).toHaveLength(4)
  for (const mesh of meshes) {
    expect(mesh.isMesh).toBe(true)
    expect(Array.isArray(mesh.material)).toBe(false)
  }
  const lining = meshes.find(mesh => mesh.material === mats.M.lining)!
  const bounds = new Box3().setFromObject(lining).getSize(new Vector3())
  expect(bounds.x).toBeCloseTo(w + .05, 5)
  expect(bounds.y).toBeCloseTo(h + .05, 5)
  const pull = meshes.find(mesh => mesh.material === sash && mesh.rotation.y !== 0)!
  const box = new Box3().setFromObject(pull)
  expect(box.min.y).toBeGreaterThanOrEqual(h / 2 - .06)
  expect(box.getSize(new Vector3()).x).toBeCloseTo(w - .12, 5)
})

it.each(['N', 'S'] as const)('recesses the %s seal behind the bead and the vent behind the pull', (slope) => {
  const geo = deriveGeometry(ATTIC_DEF)
  const sky: SkylightItem = { type: 'skylight', id: 's', slope, bay: 1, size: '78×118', bottom: 1.1 }
  const { obj } = buildSkylight(geo, { items: [sky], options: plan.options }, sky, mats)
  obj.updateMatrixWorld()
  const { x0, x1, s0, s1 } = skyRect(geo, sky)
  const hit = (x: number, s: number) => {
    const point = (d: number) => new Vector3(...slopePoint(geo, slope, x, s, d))
    const ray = new Raycaster(point(1), point(0).sub(point(1)).normalize())
    return ray.intersectObject(obj)[0]
  }
  const bead = hit(x0 + .045, s0 + .18)
  const seal = hit(x0 + .057, s0 + .18)
  expect(seal.distance).toBeGreaterThan(bead.distance + .02)
  expect(seal.distance).toBeLessThan(hit(x0 + .065, s0 + .18).distance)
  const x = (x0 + x1) / 2
  const vent = hit(x, s1 - .033)
  const pull = hit(x, s1 - .05)
  expect(pull.distance).toBeLessThan(vent.distance - .02)
  expect(hit(x, s1 - .065).object.userData.glass).toBe(true)
  for (const { object, face } of [seal, vent]) {
    const mesh = object as Mesh
    expect(mesh.material).toBe(mats.M.sash)
    const colors = mesh.geometry.getAttribute('color')
    expect(colors.getX(face!.a)).toBeLessThan(.2)
  }
})

it.each(['N', 'S'] as const)('keeps the %s lining shadow against the sash with or without insulation', slope => {
  const geo = deriveGeometry(ATTIC_DEF)
  const sky: SkylightItem = { type: 'skylight', id: 's', slope, bay: 1, size: '78×118', bottom: 1.1 }
  for (const board of [[], [sky.bay]]) {
    const { obj } = buildSkylight(geo, { items: [sky], options: { ...plan.options, board } }, sky, mats)
    const lining = obj.children.find(child => (child as Mesh).material === mats.M.lining) as Mesh
    lining.updateMatrixWorld()
    const paint = lining.geometry.getAttribute('color')
    const sample = (gap: number) => {
      const z = (slope === 'S' ? 1 : -1) * (geo.ROOF_T - .05 - .035 - gap)
      const [hit] = new Raycaster(new Vector3(0, 0, z), new Vector3(1, 0, 0)).intersectObject(lining)
      expect(hit.distance).toBeCloseTo(.39, 5)
      const { a, b, c } = hit.face!
      return hit.barycoord!.dot(new Vector3(paint.getX(a), paint.getX(b), paint.getX(c)))
    }
    expect(sample(.002)).toBeLessThan(sample(.03))
    expect(sample(.03)).toBeLessThan(sample(.1))
  }
})

it.each(['N', 'S'] as const)('keeps the live %s skylight source on the glass through ceiling changes', (slope) => {
  const geo = deriveGeometry(ATTIC_DEF)
  const sky: SkylightItem = { type: 'skylight', id: 's', slope, bay: 1, size: '78×118', bottom: 1.1 }
  const gl = { toneMapping: NeutralToneMapping, toneMappingExposure: 1.1 }
  for (const board of [[], [sky.bay]]) {
    const { obj, lights } = buildSkylight(geo, { items: [sky], options: { ...plan.options, board } }, sky, mats)
    const pane = obj.children.find(mesh => mesh.userData.glass)!.getWorldPosition(new Vector3())
    const light = lights![0]
    const opening = light.position.clone()
    expect(opening.distanceTo(pane)).toBeGreaterThan(.2)
    drawInteractive(gl, new Scene(), new DirectionalLight(), false, lights!, true, () => {
      expect(light.position.distanceTo(pane)).toBeLessThan(1e-6)
    })
    expect(light.position).toEqual(opening)
  }
})

it.each([-0.9, 0, 0.9])('keeps both faces of the doorway clear at offset %s', (doorZ) => {
  const geo = deriveGeometry(ATTIC_DEF)
  const wall: WallItem = { type: 'wall', id: 'w', x: 3, door: true, doorZ, swingTo: 'E', hinge: 'N' }
  const { obj } = buildWall(geo, wall, mats)
  const { zc, dh } = partitionDoor(geo, wall)
  obj.updateMatrixWorld()
  for (const side of [-1, 1]) {
    const z = zc + side * (PARTITION_DOOR_W / 2 - 0.001)
    for (const height of [0.02, dh - 0.001]) {
      const ray = new Raycaster(new Vector3(2, height, z), new Vector3(1, 0, 0))
      expect(ray.intersectObject(obj)).toHaveLength(0)
    }
  }
})

it('breaks skirting at opened bays and follows the knee wall length', () => {
  const geo = deriveGeometry({ ...ATTIC_DEF, len: 10 })
  const walls = buildKnee(geo, { ...plan, options: { ...plan.options, knee: { S: [1], N: [] } } }, mats, false)
  const spans = walls.children.filter((m) => (m as Mesh).material === trim && m.position.z === geo.KZ)
  expect(spans).toHaveLength(2)
  expect(new Box3().setFromObject(spans[0]).max.x).toBeCloseTo(geo.EDGES[1])
  expect(new Box3().setFromObject(spans[1]).min.x).toBeCloseTo(geo.EDGES[2])
  expect(new Box3().setFromObject(spans[1]).max.x).toBeCloseTo(geo.L)
})

it.each([0.1, 1.6])('keeps the woven edge inside a %s m rug', (w) => {
  const geo = deriveGeometry(ATTIC_DEF)
  const { obj } = buildFurniture(geo, plan, { id: 'r', type: 'rug', x: 2, z: 0, rot: 90, w, h: 0.01, d: 1.1 }, mats)
  const bounds = new Box3().setFromObject(obj)
  const size = bounds.getSize(new Vector3())
  expect(size.x).toBeCloseTo(1.1, 4)
  expect(size.y).toBeCloseTo(0.012, 4)
  expect(size.z).toBeCloseTo(w, 4)
  expect(bounds.min.y).toBeCloseTo(0, 4)
})

it.each(['N', 'S'] as const)('shades the inner %s jamb towards both corners while preserving its clear width', slope => {
  const geo = deriveGeometry(ATTIC_DEF)
  const sky: SkylightItem = { type: 'skylight', id: 's', slope, bay: 1, size: '78×118', bottom: 1.1 }
  const { obj } = buildSkylight(geo, { items: [sky], options: plan.options }, sky, mats)
  const lining = obj.children.find(child => (child as Mesh).material === mats.M.lining) as Mesh
  lining.updateMatrixWorld()
  const sample = (y: number) => {
    const [hit] = new Raycaster(new Vector3(0, y, 0), new Vector3(1, 0, 0)).intersectObject(lining)
    expect(hit.distance).toBeCloseTo(.39, 5)
    const attr = lining.geometry.getAttribute('joint')
    const { a, b, c } = hit.face!
    const distance = (axis: number) => hit.barycoord!.dot(new Vector3(
      attr.getComponent(a, axis), attr.getComponent(b, axis), attr.getComponent(c, axis),
    ))
    return Math.min(distance(0), distance(1))
  }
  expect(sample(0)).toBeGreaterThan(10)
  expect(sample(.58)).toBeLessThan(1)
  expect(sample(-.58)).toBeCloseTo(sample(.58), 5)
})

it('rounds the skirting cap and tucks in the foot within its original 14 by 70 mm profile', () => {
  const geo = deriveGeometry(ATTIC_DEF)
  const walls = buildKnee(geo, plan, mats, false)
  const skirt = walls.children.find(m => (m as Mesh).material === trim && m.position.z === geo.KZ) as Mesh
  const p = skirt.geometry.getAttribute('position')
  const foot = Array.from({ length: p.count }, (_, i) => p.getY(i) === 0 ? p.getX(i) : 0)
  expect(Math.max(...foot)).toBeCloseTo(.011, 6)
  const ys = Array.from({ length: p.count }, (_, i) => p.getY(i))
  expect(ys.some(y => y > .0671 && y < .0699)).toBe(true)
  skirt.geometry.computeBoundingBox()
  const bounds = skirt.geometry.boundingBox!
  expect(bounds.max.x).toBeCloseTo(.014, 6)
  expect(bounds.max.y).toBeCloseTo(.07, 6)
  const contact = skirt.geometry.getAttribute('joint')
  expect(contact.count).toBe(p.count)
  expect(Array.from({ length: p.count }, (_, i) => contact.getX(i)).some(x => x > 5)).toBe(true)
})
