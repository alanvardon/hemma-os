import { BufferGeometry, Float32BufferAttribute, Group, Mesh, MeshStandardMaterial, ShaderLib, Uint8BufferAttribute, type WebGLRenderer } from 'three'
import { expect, it } from 'vitest'
import { shadeStudioCloth } from './cloth'

function fabric(points: number[][], material = new MeshStandardMaterial({ name: 'Flax' })) {
  const geo = new BufferGeometry()
  geo.setAttribute('position', new Float32BufferAttribute(points.flat(), 3))
  geo.setAttribute('normal', new Float32BufferAttribute(points.flatMap(() => [0, 1, 0]), 3))
  return new Mesh(geo, material)
}

it('shades cloth under a cushion, preserving seams, normalized colour and alpha', () => {
  const sheet = fabric([[0, .45, -.3], [.2, .45, -.3], [0, .45, -.3]])
  sheet.geometry.setAttribute('color', new Uint8BufferAttribute(Array(3).fill([255, 200, 150, 128]).flat(), 4, true))
  const cushion = fabric([[0, .5, -.3]], new MeshStandardMaterial({ name: 'Rose' }))
  shadeStudioCloth(new Group().add(sheet, cushion))
  const c = sheet.geometry.attributes.color
  expect(c.getX(0)).toBeLessThan(.85)
  expect(c.getX(0)).toBeGreaterThan(.45)
  expect(c.getX(0)).toBe(c.getX(2))
  expect(c.getY(0) / c.getX(0)).toBeCloseTo(200 / 255)
  expect(c.getW(0)).toBeCloseTo(128 / 255)
  expect(c.getX(1)).toBe(1)
  expect(c.normalized).toBe(false)
  expect(cushion.geometry.attributes.color.getX(0)).toBe(1)
  expect(cushion.material.vertexColors).toBe(true)
})

it('shares a single cloth finish and leaves the upholstered frame outside the cloth contact field', () => {
  const rose = new MeshStandardMaterial({ name: 'Rose' })
  const a = fabric([[.4, .45, .32]], rose), b = fabric([[0, .45, -.62]], rose)
  const frame = fabric([[.4, .5, .32]], new MeshStandardMaterial({ name: 'Stone' }))
  shadeStudioCloth(new Group().add(a, b, frame))
  expect(a.material).toBe(b.material)
  expect(a.geometry.attributes.color.getX(0)).toBe(1)
  expect(frame.geometry.attributes.color).toBeUndefined()
  expect(frame.material.vertexColors).toBe(false)
})

it('darkens a close hem only on the receiving side in the live material', () => {
  const sheet = fabric([[0, .45, 0], [.2, .45, 0], [.4, .45, 0], [.6, .45, 0]])
  const hem = fabric([[0, .462, 0], [.2, .49, 0], [.4, .438, 0]])
  const before = sheet.material.customProgramCacheKey()
  shadeStudioCloth(new Group().add(sheet, hem))
  const contact = sheet.geometry.attributes.clothLight
  expect(contact.getX(0)).toBeLessThan(.8)
  expect(contact.getX(0)).toBeLessThan(contact.getX(1))
  expect(contact.getX(2)).toBe(1)
  expect(contact.getX(3)).toBe(1)
  expect(hem.geometry.attributes.clothLight.getX(0)).toBe(1)
  expect(sheet.material.customProgramCacheKey()).not.toBe(before)
})

it('keeps the contact tint and lights cloth fibres after the surface normal is available', () => {
  const bed = fabric([[0, .45, 0]])
  shadeStudioCloth(bed)
  const shader = { ...ShaderLib.standard } as Parameters<typeof bed.material.onBeforeCompile>[0]
  bed.material.onBeforeCompile(shader, {} as WebGLRenderer)
  expect(shader.vertexShader).toContain('vColor.rgb *= clothLight')
  const fs = shader.fragmentShader
  expect(fs).toContain('texture2D(normalMap, vNormalMapUv')
  const edge = fs.indexOf('float clothEdge')
  expect(edge).toBeGreaterThan(fs.indexOf('#include <normal_fragment_maps>'))
  expect(edge).toBeLessThan(fs.indexOf('#include <lights_physical_fragment>'))
})

it('shades upholstered surfaces with their own weave and no draped textile attributes', () => {
  const bed = new Group()
  const pieces = ['Rose', 'Flax', 'Stone', 'Ivory', 'Feet'].map(name =>
    fabric([[0, .45, 0]], new MeshStandardMaterial({ name })))
  const stock = pieces[4].material.customProgramCacheKey()
  shadeStudioCloth(bed.add(...pieces))
  const [throwMat, sheet, base, headboard, feet] = pieces.map(piece => piece.material)
  expect(feet.customProgramCacheKey()).toBe(stock)
  expect(base.customProgramCacheKey()).not.toBe(stock)
  expect(headboard.customProgramCacheKey()).toBe(base.customProgramCacheKey())
  expect(headboard.customProgramCacheKey()).not.toBe(sheet.customProgramCacheKey())
  expect(throwMat.customProgramCacheKey()).toBe(sheet.customProgramCacheKey())
  for (const mat of [throwMat, sheet, base, headboard]) {
    const shader = { ...ShaderLib.standard } as Parameters<typeof mat.onBeforeCompile>[0]
    mat.onBeforeCompile(shader, {} as WebGLRenderer)
    expect(shader.vertexShader.includes('clothLight')).toBe(mat.vertexColors)
    expect(shader.fragmentShader).toContain('texture2D(map, fibreUv')
    expect(shader.fragmentShader).toContain('roughnessFactor = clamp')
  }
})
