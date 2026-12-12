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
  const renderer = {} as THREE.WebGLRenderer
  const drawn: THREE.Material[] = []
  const original = () => drawn.push(quad.material)
  const pt = { target, renderToCanvasCallback: original } as unknown as WebGLPathTracer
  const stop = filterPhoto(pt, new Float32Array(16), mobile)
  pt.renderToCanvasCallback(target, renderer, quad)
  expect(quad.material).toBe(base)
  const filter = drawn[0] as THREE.ShaderMaterial
  expect(filter.uniforms.fade.value).toBe(0.4)
  expect(filter.blending).toBe(base.blending)
  expect(filter.defines.RADIUS).toBe(mobile ? 1 : 2)
  const freeGuide = vi.spyOn(filter.uniforms.guide.value, 'dispose')
  const freeFilter = vi.spyOn(filter, 'dispose')
  // The accumulation buffer can alternate as the tracer blends samples.
  const next = new THREE.WebGLRenderTarget(2, 2)
  base.opacity = 1
  pt.renderToCanvasCallback(next, renderer, quad)
  expect(filter.uniforms.traceMap.value).toBe(next.texture)
  expect(filter.uniforms.fade.value).toBe(1)
  next.setSize(4, 2)
  pt.renderToCanvasCallback(next, renderer, quad)
  expect(drawn[2]).toBe(base)
  stop()
  expect(pt.renderToCanvasCallback).toBe(original)
  expect(freeGuide).toHaveBeenCalledOnce()
  expect(freeFilter).toHaveBeenCalledOnce()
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
