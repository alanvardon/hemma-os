import { MeshStandardMaterial, Uniform, type Texture } from 'three'
import { SETS } from './textures'

const [r, g, b] = SETS.plaster.albedo
const mean = .2126 * r + .7152 * g + .0722 * b

/** Paint covers the colour of the underlying plaster. Retain a little
 * luminance variation at the scale of the relief and a broader variation
 * in coverage, sampled off-axis to break up the repeating metre tile. */
const finish = /* glsl */ `
  const vec3 luma = vec3(.2126, .7152, .0722);
  const float plasterMean = ${mean};
  vec3 fine = texture2D(plasterScan, vNormalMapUv).rgb;
  vec2 broadUv = mat2(.26, .12, -.12, .26) * vNormalMapUv;
  vec3 broad = texture2D(plasterScan, broadUv).rgb;
  float variation = dot(mix(fine, broad, .45), luma) - plasterMean;
  diffuseColor.rgb *= 1. + clamp(variation * .55, -.065, .065);
`

export function plasterFinish(material: MeshStandardMaterial) {
  // A quality change can reuse the same compiled program. Retain the
  // uniform and swap its texture when the replacement scan has loaded.
  const scan = new Uniform<Texture | null>(null)
  const paint: MeshStandardMaterial['onBeforeCompile'] = shader => {
    shader.uniforms.plasterScan = scan
    shader.fragmentShader = 'uniform sampler2D plasterScan;\n' + shader.fragmentShader
      .replace('#include <map_fragment>', finish)
  }
  return (texture: Texture | null) => {
    scan.value = texture
    material.onBeforeCompile = texture ? paint : MeshStandardMaterial.prototype.onBeforeCompile
  }
}
