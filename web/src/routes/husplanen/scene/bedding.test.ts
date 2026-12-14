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
