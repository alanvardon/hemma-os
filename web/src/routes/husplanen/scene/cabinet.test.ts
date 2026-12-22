import { BufferGeometry, Float32BufferAttribute, Group, Mesh, MeshStandardMaterial, ShaderLib, type WebGLRenderer } from 'three'
import { expect, it } from 'vitest'
import { finishStudioCabinet } from './cabinet'

function panel(points: number[], material: MeshStandardMaterial) {
  const geo = new BufferGeometry()
  geo.setAttribute('position', new Float32BufferAttribute(points, 3))
  geo.setAttribute('uv', new Float32BufferAttribute(new Float32Array(points.length / 3 * 2), 2))
  return new Mesh(geo, material)
}

it('runs continuous horizontal grain across the two Studio drawer fronts', () => {
  const ash = new MeshStandardMaterial({ name: 'Ash' })
  ash.normalScale.set(.32, -.32)
  const drawer = (y: number) => panel([-.205, y, .176, .205, y, .176, .205, y + .17, .176], ash)
  const lower = drawer(.124), upper = drawer(.302)
  const stand = new Group().add(lower, upper)
  finishStudioCabinet(stand)
  const a = lower.geometry.attributes.uv, b = upper.geometry.attributes.uv
  expect(a.getX(1)).toBeGreaterThan(a.getX(0))
  expect(a.getY(1)).toBeCloseTo(a.getY(0))
  expect(a.getX(1)).toBeCloseTo(b.getX(1))
  expect(a.getY(2) - b.getY(1)).toBeCloseTo(.008 * 1.65)
  expect(ash.normalScale.toArray()).toEqual([.17, -.17])
})

it('joins the top to the curved veneer and legs without touching the interior or metal UVs', () => {
  const ash = new MeshStandardMaterial({ name: 'Ash' })
  const top = panel([0, .5, .15, .128, .5, .15], ash)
  const bend = panel([.128, .5, .15, .225, .396, .15], ash)
  const side = panel([.225, .396, .15, .225, .002, .15], ash)
  const inside = panel([.181, .125, -.17, .196, .234, .15], ash)
  const brass = new MeshStandardMaterial({ name: 'Brushed' })
  const handle = panel([.05, .2, .19], brass)
  const stand = new Group().add(top, bend, side, inside, handle)
  finishStudioCabinet(stand)
  const uvs = (mesh: typeof top) => Array.from(mesh.geometry.attributes.uv.array)
  expect(uvs(top).slice(2)).toEqual(uvs(bend).slice(0, 2))
  expect(uvs(bend).slice(2)).toEqual(uvs(side).slice(0, 2))
  expect(uvs(side)[2]).toBeGreaterThan(uvs(side)[0])
  expect(uvs(inside)).toEqual([0, 0, 0, 0])
  expect(uvs(handle)).toEqual([0, 0])
  expect(brass.metalness).toBeGreaterThan(.5)
})

it('varies only the interactive ash finish with grain and pull position', () => {
  const ash = new MeshStandardMaterial({ name: 'Ash' })
  const brass = new MeshStandardMaterial({ name: 'Brushed' })
  const stand = new Group().add(panel([.056, .212, .176], ash), panel([.056, .212, .19], brass))
  const stock = brass.customProgramCacheKey()
  finishStudioCabinet(stand)
  expect(ash.customProgramCacheKey()).not.toBe(stock)
  expect(brass.customProgramCacheKey()).toBe(stock)
  const shader = { ...ShaderLib.standard } as Parameters<typeof ash.onBeforeCompile>[0]
  ash.onBeforeCompile(shader, {} as WebGLRenderer)
  expect(shader.vertexShader).toContain('cabinetPos = position')
  const fs = shader.fragmentShader
  const grain = fs.indexOf('float grain = sampledDiffuseColor.g')
  expect(grain).toBeGreaterThan(fs.indexOf('#include <roughnessmap_fragment>'))
  expect(grain).toBeLessThan(fs.indexOf('#include <lights_physical_fragment>'))
  expect(fs).toContain('roughnessFactor = clamp')
  expect(fs).toContain('cabinetPos.z')
})
