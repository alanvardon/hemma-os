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
  const filter = new THREE.ShaderMaterial({
    depthTest: false,
    depthWrite: false,
    transparent: true,
    // At half resolution on a phone a 3×3 filter already spans six pixels.
    defines: { RADIUS: mobile ? 1 : 2 },
    uniforms: {
      guide: { value: guide },
      traceMap: { value: pt.target.texture },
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
        vec2 stepUV = 1.0 / vec2(textureSize(guide, 0));
        vec4 centre = texture2D(guide, vUv);
        vec4 sum = vec4(0.0);
        float total = 0.0;
        for (int y = -RADIUS; y <= RADIUS; y++) {
          for (int x = -RADIUS; x <= RADIUS; x++) {
            vec2 offset = vec2(x, y);
            vec2 at = vUv + offset * stepUV;
            vec4 delta = texture2D(guide, at) - centre;
            float weight = exp(-0.15 * dot(offset, offset) - 160.0 * dot(delta, delta));
            // Bound isolated hot paths before they spread into bright blocks.
            // Leave room for genuinely bright surfaces in the raster guide.
            vec4 sampleLight = texture2D(traceMap, at);
            float peak = max(sampleLight.r, max(sampleLight.g, sampleLight.b));
            float highlight = max(centre.r, max(centre.g, centre.b));
            float limit = 1.5 + 3. * highlight / max(.05, 1. - highlight);
            sampleLight.rgb *= min(1., limit / max(.001, peak));
            sum += weight * sampleLight;
            total += weight;
          }
        }
        gl_FragColor = sum / total;
        gl_FragColor.a *= fade;
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
        #include <premultiplied_alpha_fragment>
      }
    `,
  })
  pt.renderToCanvasCallback = (target, renderer, quad) => {
    const base = quad.material
    // A resize invalidates the alignment of the raster guide.
    if (target.width !== width || target.height !== height) return original(target, renderer, quad)
    filter.uniforms.traceMap.value = target.texture
    filter.uniforms.fade.value = base.opacity
    filter.blending = base.blending
    filter.premultipliedAlpha = base.premultipliedAlpha
    quad.material = filter
    try {
      original(target, renderer, quad)
    } finally {
      quad.material = base
    }
  }
  return () => {
    pt.renderToCanvasCallback = original
    guide.dispose()
    filter.dispose()
  }
}
