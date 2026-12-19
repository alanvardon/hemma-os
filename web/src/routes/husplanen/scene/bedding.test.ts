import { BufferGeometry, Float32BufferAttribute, Group, Mesh, MeshStandardMaterial, Vector3 } from 'three'
import { expect, it } from 'vitest'
import { drapeStudioBed } from './bedding'

function panel(name: string, points: number[][], normal = [0, 1, 0]) {
  const geo = new BufferGeometry()
  geo.setAttribute('position', new Float32BufferAttribute(points.flat(), 3))
  geo.setAttribute('normal', new Float32BufferAttribute(points.flatMap(() => normal), 3))
  geo.setAttribute('uv', new Float32BufferAttribute(points.flatMap(([x, , z]) => [x, z]), 2))
  return new Mesh(geo, new MeshStandardMaterial({ name }))
}

it('keeps coincident cloth seams together, preserves UVs, and leaves the frame alone', () => {
  const points = [[0, .49, -.46], [0, .52, .48], [.3, .52, .6], [.75, .13, .52]]
  const sheet = panel('Flax', points), throwPanel = panel('Rose', points), frame = panel('Stone', points)
  const bed = new Group().add(sheet, throwPanel, frame)
  drapeStudioBed(bed)
  const { position, normal, uv } = sheet.geometry.attributes
  expect(position.array).toEqual(throwPanel.geometry.attributes.position.array)
  expect(normal.array).toEqual(throwPanel.geometry.attributes.normal.array)
  expect(position.getY(0)).toBeLessThan(.48)
  expect(position.getY(1)).toBeLessThan(.52)
  expect(position.getY(2)).toBeGreaterThan(.53)
  expect(position.getY(3)).toBeCloseTo(.13)
  expect(uv.array).toEqual(frame.geometry.attributes.uv.array)
  expect(frame.geometry.attributes.position.array).toEqual(new Float32Array(points.flat()))
  expect(sheet.geometry.boundingBox!.max.y).toBeCloseTo(position.getY(2))
  expect(sheet.geometry.boundingSphere!.radius).toBeGreaterThan(0)
})

it('transports a foot crease normal perpendicular to the local surface', () => {
  const points = [[-.48, .36, .901], [-.479, .36, .901], [-.48, .361, .901]]
  const hem = panel('Flax', points, [0, 0, 1])
  drapeStudioBed(hem)
  const { position, normal } = hem.geometry.attributes
  const n = new Vector3().fromBufferAttribute(normal, 0)
  expect(n.length()).toBeCloseTo(1)
  expect(n.x).toBeGreaterThan(.05)
  expect(position.getZ(0)).toBeGreaterThan(.901)
  const origin = new Vector3().fromBufferAttribute(position, 0)
  for (const i of [1, 2]) {
    const tangent = new Vector3().fromBufferAttribute(position, i).sub(origin).normalize()
    expect(Math.abs(n.dot(tangent))).toBeLessThan(.003)
  }
})

it('settles the pillow crowns unevenly while leaving their lateral position fixed', () => {
  const pillows = panel('Flax', [[-.37, .78, -.65], [.37, .78, -.65], [0, .78, -.65]])
  drapeStudioBed(pillows)
  const { position } = pillows.geometry.attributes
  expect(position.getX(0)).toBeCloseTo(-.37)
  expect(position.getX(1)).toBeCloseTo(.37)
  expect(position.getY(0)).toBeLessThan(position.getY(1))
  expect(position.getY(1)).toBeLessThan(.78)
  expect(position.getZ(0)).toBeGreaterThan(position.getZ(1))
})

it('settles the cushion at the crown while retaining loft below it', () => {
  const cushion = panel('Rose', [[.055, .766, -.505], [.055, .61, -.34], [.23, .766, -.505]])
  drapeStudioBed(cushion)
  const { position } = cushion.geometry.attributes
  expect(position.getY(0)).toBeLessThan(position.getY(2) - .01)
  expect(position.getZ(1)).toBeGreaterThan(-.33)
})

it('lifts a diagonal fold through the linen and bows the folded hem without crossing layers', () => {
  const linen = panel('Flax', [[-.37, .499, .04], [-.37, .499, .16], [.2, .5, .735], [.2, .515, .735]])
  drapeStudioBed(linen)
  const { position } = linen.geometry.attributes
  expect(position.getY(0)).toBeGreaterThan(position.getY(1) + .008)
  expect(position.getZ(2)).toBeGreaterThan(.75)
  expect(position.getY(3) - position.getY(2)).toBeGreaterThan(.012)
})

it('wraps the fold over the edge while retaining the fringe within the bed footprint', () => {
  const points = [[.73, .36, .34], [.73, .361, .34], [.73, .36, .341], [.789, .13, .34]]
  const edge = panel('Rose', points, [1, 0, 0])
  drapeStudioBed(edge)
  const { position, normal } = edge.geometry.attributes
  expect(position.getX(0)).toBeGreaterThan(.738)
  expect(position.getX(3)).toBeLessThan(.8)
  const n = new Vector3().fromBufferAttribute(normal, 0)
  const origin = new Vector3().fromBufferAttribute(position, 0)
  for (const i of [1, 2]) {
    const tangent = new Vector3().fromBufferAttribute(position, i).sub(origin).normalize()
    expect(Math.abs(n.dot(tangent))).toBeLessThan(.006)
  }
})

it('carries slack over the foot from the flat sheet into the vertical hem', () => {
  const corner = panel('Flax', [[.54, .488, .849], [.4, .488, .849], [.59, .42, .908], [.535, .42, .908]])
  drapeStudioBed(corner)
  const { position } = corner.geometry.attributes
  expect(position.getY(0)).toBeGreaterThan(position.getY(1) + .01)
  expect(position.getZ(2)).toBeGreaterThan(position.getZ(3) + .004)
  expect(corner.geometry.boundingBox!.max.z).toBeLessThan(.93)
})
