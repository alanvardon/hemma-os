import { MeshStandardMaterial, ShaderLib, type WebGLRenderer } from 'three'
import { expect, it } from 'vitest'
import { atticFloorColour, pbrLook, SURFACES, type SurfaceStyle } from './materials'
import { setOakFloor } from './oak'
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
