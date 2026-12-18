import { Color, MeshStandardMaterial, ShaderLib, type WebGLRenderer } from 'three'
import { expect, it } from 'vitest'
import { atticFloorColour, pbrLook, SURFACES, tintFor, type SurfaceStyle } from './materials'
import { AMBER_MEAN, setOakFloor } from './oak'
import { SETS } from './textures'

function fragment(floor: MeshStandardMaterial) {
  const shader = { fragmentShader: ShaderLib.standard.fragmentShader } as Parameters<typeof floor.onBeforeCompile>[0]
  floor.onBeforeCompile(shader, {} as WebGLRenderer)
  return shader.fragmentShader
}

it('shifts all four oak samples together and retains continuous derivatives across joints', () => {
  const floor = new MeshStandardMaterial()
  setOakFloor(floor, 'floor-oak')
  const shader = fragment(floor)
  expect(shader).toContain('dFdx(vMapUv)')
  expect(shader).toContain('dFdy(vMapUv)')
  for (const map of ['map', 'normalMap', 'roughnessMap', 'aoMap']) {
    expect(shader).toContain(`textureGrad(${map}, oakUv, oakDx, oakDy)`)
    expect(shader).not.toContain(`texture2D( ${map},`)
  }
  expect(shader).toContain(`vec3(${SETS['floor-oak'].albedo.join(', ')})`)
  expect(shader).toContain('#include <normal_fragment_begin>')
  expect(shader.indexOf('vec2 oakUv')).toBeLessThan(shader.indexOf('textureGrad(map,'))
  expect(shader).toContain('roughnessFactor + .08 * (oakTone - .5)')
})

it('keeps Studio oak on the original grain and restores the public board seams on removal', () => {
  const floor = new MeshStandardMaterial()
  setOakFloor(floor, 'floor-oak')
  const publicKey = floor.customProgramCacheKey()
  setOakFloor(floor, 'amber')
  const shader = fragment(floor)
  expect(floor.customProgramCacheKey()).not.toBe(publicKey)
  expect(shader).toContain('texture2D(map, vMapUv)')
  expect(shader).toContain('amberGrain.g - amberMean.g')
  expect(shader).not.toContain('oakJoint')
  const oak = pbrLook('floor', 'oak', SURFACES.floor.oak as SurfaceStyle)
  const average = tintFor(oak.base, AMBER_MEAN).multiply(new Color(...AMBER_MEAN))
  expect(average.getHexString()).toBe(new Color(oak.base).getHexString())
  setOakFloor(floor, 'floor-oak')
  expect(floor.customProgramCacheKey()).toBe(publicKey)
  expect(fragment(floor)).toContain('oakJoint')
})

it('restores the stock material on a fallback or finish change without affecting another floor', () => {
  const floor = new MeshStandardMaterial()
  const below = new MeshStandardMaterial()
  const key = floor.customProgramCacheKey()
  for (const next of [null, 'floor-pine', 'chipboard', 'plaster'] as const) {
    setOakFloor(floor, 'floor-oak')
    expect(floor.customProgramCacheKey()).not.toBe(key)
    expect(fragment(below)).toBe(ShaderLib.standard.fragmentShader)
    setOakFloor(floor, next)
    expect(floor.customProgramCacheKey()).toBe(key)
    expect(fragment(floor)).toBe(ShaderLib.standard.fragmentShader)
  }
})

it('keeps oak reflection and surface colour in sync without recolouring other finishes', () => {
  for (const [key, style] of Object.entries(SURFACES.floor)) {
    const look = pbrLook('floor', key, style as SurfaceStyle)
    expect(look.base).toBe(atticFloorColour(key))
    if (key === 'oak') {
      expect(look.rough).toBeLessThan(style.rough)
      expect(look.set).toBe('floor-oak')
    } else {
      expect(look.base).toBe(style.base)
      expect(look.rough).toBe(style.rough)
    }
  }
})

it.each(['floor-oak', 'amber'] as const)('uses the %s pores for both pigment and roughness', set => {
  const floor = new MeshStandardMaterial()
  setOakFloor(floor, set)
  const shader = fragment(floor)
  expect(shader).toContain('float oakPore')
  expect(shader).toMatch(/diffuseColor\.rgb .*oakPore/)
  expect(shader).toMatch(/roughnessFactor = .*oakPore/)
  expect(shader.indexOf('float oakPore')).toBeLessThan(shader.indexOf('roughnessFactor ='))
})
