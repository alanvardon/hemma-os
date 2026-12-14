import { FXAAPass } from 'three/examples/jsm/postprocessing/FXAAPass.js'

/** Leave low-contrast wood grain and woven fibres intact. Full subpixel
 * blending softens these details even away from a geometry edge. */
export function edgeSmoothing() {
  const pass = new FXAAPass()
  pass.material.fragmentShader = pass.material.fragmentShader
    .replace('float _ContrastThreshold = 0.0312;', 'float _ContrastThreshold = 0.055;')
    .replace('float _SubpixelBlending = 1.0;', 'float _SubpixelBlending = 0.55;')
  return pass
}
