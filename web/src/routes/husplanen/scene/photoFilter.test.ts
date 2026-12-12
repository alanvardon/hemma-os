import * as THREE from 'three'
import type { WebGLPathTracer } from 'three-gpu-pathtracer'
import { FullScreenQuad } from 'three/examples/jsm/postprocessing/Pass.js'
import { afterEach, expect, it, vi } from 'vitest'
import { waitForArtwork } from './photo'
import { filterPhoto, packGuide } from './photoFilter'

afterEach(() => {
  vi.useRealTimers()
})

it('preserves contrast in bright areas and keeps sky distinct from geometry', () => {
  const values = packGuide(Float32Array.of(0, 0, 0, 0, 0, 1, 3, 1))
  expect(Array.from(values)).toEqual([0, 0, 0, 0, 0, 128, 191, 255])
})

it.each([false, true])('filters only the final composite and restores the tracer (mobile %s)', (mobile) => {
  const target = new THREE.WebGLRenderTarget(2, 2)
  const base = new THREE.MeshBasicMaterial({ opacity: 0.4, blending: THREE.NormalBlending })
  const quad = new FullScreenQuad(base)
  const previous = new THREE.WebGLRenderTarget(1, 1)
  const setTarget = vi.fn<(target: THREE.WebGLRenderTarget) => void>()
  const renderer = { getRenderTarget: () => previous, setRenderTarget: setTarget } as unknown as THREE.WebGLRenderer
  const firstPass: THREE.ShaderMaterial[] = []
  vi.spyOn(quad, 'render').mockImplementation(() => { firstPass.push(quad.material as THREE.ShaderMaterial) })
  const drawn: THREE.Material[] = []
  const original = () => drawn.push(quad.material)
  const pt = { target, renderToCanvasCallback: original } as unknown as WebGLPathTracer
  const stop = filterPhoto(pt, new Float32Array(16), mobile)
  pt.renderToCanvasCallback(target, renderer, quad)
  expect(quad.material).toBe(base)
  const filter = drawn[0] as THREE.ShaderMaterial
  expect(filter.uniforms.fade.value).toBe(0.4)
  expect(filter.blending).toBe(base.blending)
  expect(filter.defines.RADIUS).toBe(mobile ? 5 : 10)
  const scratch = setTarget.mock.calls[0][0]
  expect(scratch).not.toBe(target)
  expect(scratch.texture.type).toBe(THREE.HalfFloatType)
  expect(setTarget.mock.calls[1][0]).toBe(previous)
  const horizontal = firstPass[0]
  expect(horizontal.uniforms.traceMap.value).toBe(target.texture)
  expect(filter.uniforms.traceMap.value).toBe(scratch.texture)
  expect(horizontal.defines.HORIZONTAL).toBe(1)
  expect(filter.defines.HORIZONTAL).toBe(0)
  expect(horizontal.blending).toBe(THREE.NoBlending)
  const freeScratch = vi.spyOn(scratch, 'dispose')
  const freeHorizontal = vi.spyOn(horizontal, 'dispose')
  const freeGuide = vi.spyOn(filter.uniforms.guide.value, 'dispose')
  const freeFilter = vi.spyOn(filter, 'dispose')
  // The accumulation buffer can alternate as the tracer blends samples.
  const next = new THREE.WebGLRenderTarget(2, 2)
  base.opacity = 1
  pt.renderToCanvasCallback(next, renderer, quad)
  expect(horizontal.uniforms.traceMap.value).toBe(next.texture)
  expect(filter.uniforms.traceMap.value).toBe(scratch.texture)
  expect(setTarget.mock.calls[2][0]).toBe(scratch)
  expect(filter.uniforms.fade.value).toBe(1)
  next.setSize(4, 2)
  pt.renderToCanvasCallback(next, renderer, quad)
  expect(drawn[2]).toBe(base)
  expect(firstPass).toHaveLength(2)
  // Even a failed first pass must not strand the editor on a scratch target.
  vi.mocked(quad.render).mockImplementationOnce(() => { throw new Error('render failed') })
  expect(() => pt.renderToCanvasCallback(target, renderer, quad)).toThrow('render failed')
  expect(quad.material).toBe(base)
  expect(setTarget.mock.lastCall?.[0]).toBe(previous)
  stop()
  expect(pt.renderToCanvasCallback).toBe(original)
  expect(freeGuide).toHaveBeenCalledOnce()
  expect(freeFilter).toHaveBeenCalledOnce()
  expect(freeScratch).toHaveBeenCalledOnce()
  expect(freeHorizontal).toHaveBeenCalledOnce()
})

it('lets a late model swap in even if a separate texture failed', async () => {
  vi.useFakeTimers()
  const swap = vi.fn()
  const bed = new Promise<void>((resolve) => setTimeout(resolve, 300)).then(swap)
  const started = vi.fn()
  const pending = waitForArtwork([bed, Promise.reject(new Error('missing texture'))]).then(started)
  await vi.advanceTimersByTimeAsync(299)
  expect(started).not.toHaveBeenCalled()
  await vi.advanceTimersByTimeAsync(1)
  await pending
  expect(swap).toHaveBeenCalledBefore(started)
  expect(vi.getTimerCount()).toBe(0)
})

it('can take a photo using the procedural fallback if a request hangs', async () => {
  vi.useFakeTimers()
  const pending = waitForArtwork([new Promise(() => {})])
  await vi.advanceTimersByTimeAsync(1500)
  await expect(pending).resolves.toBeUndefined()
})
