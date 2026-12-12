// The noiseless raster frame already used for white balance gives us the
// edges of boards, cushions and shadows. A joint bilateral filter can then
// average the *traced* light without mistaking bright speckles for edges.
import * as THREE from 'three'
import type { WebGLPathTracer } from 'three-gpu-pathtracer'

/** Compress the linear reference to four bytes per pixel, keeping sky alpha. */
export function packGuide(pixels: Float32Array): Uint8Array {
  const packed = new Uint8Array(pixels.length)
  for (let i = 0; i < pixels.length; i++) {
    const value = Math.max(0, pixels[i])
    packed[i] = Math.round(255 * (i % 4 === 3 ? Math.min(value, 1) : value / (1 + value)))
  }
  return packed
}

/**
 * Filter the display quad only. The accumulation buffer, calibration and
 * sample count stay untouched. PNG export uses the same display callback.
 */
export function filterPhoto(pt: WebGLPathTracer, raster: Float32Array, mobile: boolean) {
  const { width, height } = pt.target
  const guide = new THREE.DataTexture(packGuide(raster), width, height)
  guide.needsUpdate = true
  const original = pt.renderToCanvasCallback
  // Approximate a wide joint bilateral with one horizontal and one vertical
  // pass: 42 taps instead of 441 at full resolution. Reuse a single linear
  // scratch texture for the session, never overwriting accumulated radiance.
  const scratch = new THREE.WebGLRenderTarget(width, height, { type: THREE.HalfFloatType, depthBuffer: false })
  const axisFilter = (horizontal: boolean) => new THREE.ShaderMaterial({
    depthTest: false,
    depthWrite: false,
    transparent: !horizontal,
    blending: THREE.NoBlending,
    // At half resolution on a phone each texel covers two canvas pixels.
    defines: { RADIUS: mobile ? 5 : 10, HORIZONTAL: horizontal ? 1 : 0 },
    uniforms: {
      guide: { value: guide },
      traceMap: { value: horizontal ? pt.target.texture : scratch.texture },
      fade: { value: 1 },
    },
    vertexShader: `
      varying vec2 vUv;
      void main() {
        vUv = uv;
        gl_Position = vec4(position.xy, 0.0, 1.0);
      }
    `,
    fragmentShader: `
      varying vec2 vUv;
      uniform sampler2D guide;
      uniform sampler2D traceMap;
      uniform float fade;
      void main() {
        vec2 axis = HORIZONTAL == 1 ? vec2(1., 0.) : vec2(0., 1.);
        vec2 stepUV = axis / vec2(textureSize(guide, 0));
        vec4 centre = texture2D(guide, vUv);
        vec4 sum = vec4(0.0);
        float total = 0.0;
        vec3 reference = vec3(0.0);
        for (int i = -RADIUS; i <= RADIUS; i++) {
          float offset = float(i) / float(RADIUS);
          vec2 at = vUv + float(i) * stepUV;
          vec4 neighbour = texture2D(guide, at);
          vec4 delta = neighbour - centre;
          float weight = exp(-2. * offset * offset - 130. * dot(delta, delta));
          vec4 sampleLight = texture2D(traceMap, at);
          #if HORIZONTAL == 1
            // Bound isolated hot paths before they spread into bright blocks.
            float peak = max(sampleLight.r, max(sampleLight.g, sampleLight.b));
            float highlight = max(neighbour.r, max(neighbour.g, neighbour.b));
            float limit = 1.5 + 3. * highlight / max(.05, 1. - highlight);
            sampleLight.rgb *= min(1., limit / max(.001, peak));
          #endif
          sum += weight * sampleLight;
          reference += weight * neighbour.rgb;
          total += weight;
        }
        gl_FragColor = sum / total;
        // Put fine grain and weave back using local contrast in the noiseless
        // guide. Limit it so the guide cannot replace the traced light.
        vec3 contrast = (centre.rgb + .035) / (reference / total + .035);
        gl_FragColor.rgb *= clamp(contrast, .8, 1.2);
        #if HORIZONTAL == 0
          gl_FragColor.a *= fade;
          #include <tonemapping_fragment>
          #include <colorspace_fragment>
          #include <premultiplied_alpha_fragment>
        #endif
      }
    `,
  })
  const horizontal = axisFilter(true)
  const vertical = axisFilter(false)
  pt.renderToCanvasCallback = (target, renderer, quad) => {
    // A resize invalidates the alignment of the raster guide.
    if (target.width !== width || target.height !== height) return original(target, renderer, quad)
    const base = quad.material
    const previous = renderer.getRenderTarget()
    try {
      horizontal.uniforms.traceMap.value = target.texture
      quad.material = horizontal
      renderer.setRenderTarget(scratch)
      quad.render(renderer)
    } finally {
      quad.material = base
      renderer.setRenderTarget(previous)
    }
    vertical.uniforms.fade.value = base.opacity
    vertical.blending = base.blending
    vertical.premultipliedAlpha = base.premultipliedAlpha
    quad.material = vertical
    try {
      original(target, renderer, quad)
    } finally {
      quad.material = base
    }
  }
  return () => {
    pt.renderToCanvasCallback = original
    guide.dispose()
    scratch.dispose()
    horizontal.dispose()
    vertical.dispose()
  }
}
