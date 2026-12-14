import { expect, it } from 'vitest'
import { edgeSmoothing } from './edgeSmoothing'

it('retains the fabric and grain thresholds when the Three FXAA shader changes', () => {
  const pass = edgeSmoothing()
  const shader = pass.material.fragmentShader
  expect(shader).toContain('float _ContrastThreshold = 0.055;')
  expect(shader).toContain('float _SubpixelBlending = 0.55;')
  pass.setSize(712, 624)
  expect(pass.uniforms.resolution.value.toArray()).toEqual([1 / 712, 1 / 624])
  pass.dispose()
})
