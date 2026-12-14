import { MeshStandardMaterial, ShaderLib, Texture, type WebGLRenderer } from 'three'
import { expect, it } from 'vitest'
import { pbrLook, SURFACES, type SurfaceStyle } from './materials'
import { plasterFinish } from './plaster'

it('preserves painted hues and softens only the plaster relief', () => {
  for (const [key, style] of Object.entries(SURFACES.walls)) {
    const look = pbrLook('walls', key, style as SurfaceStyle)
    expect(look.base).toBe(style.base)
    if (key === 'pine') {
      expect(look.set).toBe('panel')
      expect(look.map).toBe(true)
    } else {
      expect(look.map).toBe(false)
      expect(look.set).toBe('plaster')
      expect(look.normalScale).toBeGreaterThan(0)
      expect(look.normalScale).toBeLessThan(.5)
    }
  }
  expect(pbrLook('floor', 'lino', SURFACES.floor.lino as SurfaceStyle).normalScale).toBe(.15)
})

it('updates the cached plaster sampler on a quality change and drops it on fallback', () => {
  const mat = new MeshStandardMaterial()
  const stock = mat.customProgramCacheKey()
  const bind = plasterFinish(mat)
  const low = new Texture(), high = new Texture()
  bind(low)
  const shader = { uniforms: {}, fragmentShader: ShaderLib.standard.fragmentShader } as Parameters<typeof mat.onBeforeCompile>[0]
  mat.onBeforeCompile(shader, {} as WebGLRenderer)
  expect(shader.fragmentShader).toContain('texture2D(plasterScan, vNormalMapUv)')
  expect(shader.uniforms.plasterScan.value).toBe(low)
  expect(mat.customProgramCacheKey()).not.toBe(stock)
  bind(high)
  expect(shader.uniforms.plasterScan.value).toBe(high)
  const painted = mat.customProgramCacheKey()
  bind('chalk')
  expect(shader.uniforms.plasterScan.value).toBeNull()
  expect(mat.customProgramCacheKey()).not.toBe(painted)
  const studio = { uniforms: {}, fragmentShader: ShaderLib.standard.fragmentShader } as Parameters<typeof mat.onBeforeCompile>[0]
  mat.onBeforeCompile(studio, {} as WebGLRenderer)
  expect(studio.uniforms).not.toHaveProperty('plasterScan')
  expect(studio.fragmentShader).toContain('texture2D(normalMap, vNormalMapUv)')
  expect(studio.fragmentShader).toContain('texture2D(normalMap, chalkUv)')
  bind(low)
  expect(mat.customProgramCacheKey()).toBe(painted)
  expect(shader.uniforms.plasterScan.value).toBe(low)
  bind(null)
  expect(shader.uniforms.plasterScan.value).toBeNull()
  expect(mat.customProgramCacheKey()).toBe(stock)
})
