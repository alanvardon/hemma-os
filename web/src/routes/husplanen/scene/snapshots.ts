// Small pictures of the plan from other poses (the View tray). They are drawn
// off screen, so the 3D view's own canvas never shows them.

import * as THREE from 'three'
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js'
import type { Camera } from '../../../lib/husplanen/measure'
import { fitFov } from './lens'

/** WebGL's rows run bottom-up, a canvas's top-down. The picture is made opaque. */
export function copyRows(from: Uint8Array, to: Uint8ClampedArray, w: number, h: number) {
  const row = w * 4
  for (let y = 0; y < h; y++) to.set(from.subarray((h - 1 - y) * row, (h - y) * row), y * row)
  for (let i = 3; i < to.length; i += 4) to[i] = 255
}

export function createSnapshots(gl: THREE.WebGLRenderer) {
  const camera = new THREE.PerspectiveCamera()
  camera.near = 0.05
  // three compiles every material again for each kind of output it draws to.
  // Draw to the same kind as the 3D view does, to reuse what it has compiled:
  // 'fast' draws straight to the page, which this flag makes the target pass for.
  // Its bytes are then already sRGB: name the format, or they are encoded twice…
  const picture = Object.assign(
    new THREE.WebGLRenderTarget(1, 1, { samples: 4, colorSpace: THREE.SRGBColorSpace, internalFormat: 'RGBA8' }),
    { isXRRenderTarget: true },
  )
  // …and 'nice' to linear light, with the tone mapping afterwards.
  const linear = new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType })
  const output = new OutputPass()
  output.renderToScreen = false

  return {
    camera,
    aim(pose: Camera, w: number, h: number) {
      camera.aspect = w / h
      camera.fov = fitFov(camera.aspect)
      camera.updateProjectionMatrix()
      camera.position.set(...pose.p)
      camera.lookAt(...pose.t)
      picture.setSize(w, h)
      linear.setSize(2 * w, 2 * h) // smooth edges, averaged down by the output pass
    },
    draw(scene: THREE.Scene, nice: boolean) {
      const before = gl.getRenderTarget()
      try {
        gl.setRenderTarget(nice ? linear : picture)
        gl.render(scene, camera)
        if (nice) output.render(gl, picture, linear, 0, false)
      } finally {
        gl.setRenderTarget(before)
      }
    },
    copyTo(ctx: CanvasRenderingContext2D) {
      const { width: w, height: h } = picture
      const pixels = new Uint8Array(w * h * 4)
      gl.readRenderTargetPixels(picture, 0, 0, w, h, pixels)
      const image = ctx.createImageData(w, h)
      copyRows(pixels, image.data, w, h)
      ctx.putImageData(image, 0, 0)
    },
    dispose() {
      picture.dispose()
      linear.dispose()
      output.dispose()
    },
  }
}
