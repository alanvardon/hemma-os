import { MeshStandardMaterial, Uniform, type Texture } from 'three'
import { SETS } from './textures'

const [r, g, b] = SETS.plaster.albedo
const mean = .2126 * r + .7152 * g + .0722 * b

// Rotate a larger patch of the scan for broad trowel marks. Return its
// slopes to the original tangent frame before adding them to the fine grain.
const broadRelief = /* glsl */ `
  mat2 chalkRotation = mat2(.8, .6, -.6, .8);
  vec2 chalkUv = .18 * chalkRotation * vNormalMapUv;
  vec3 chalkSample = texture2D(normalMap, chalkUv).rgb;
`
const relief = /* glsl */ `
  #include <normal_fragment_maps>
  #ifdef USE_NORMALMAP_TANGENTSPACE
    vec2 chalkSlope = ((chalkSample.xy * 2. - 1.) * chalkRotation) * normalScale;
    normal = normalize(normal + tbn * vec3(chalkSlope * .38, 0.));
  #endif
`

/** Paint covers the colour of the underlying plaster. Retain a little
 * luminance variation at the scale of the relief and a broader variation
 * in coverage, sampled off-axis to break up the repeating metre tile. */
const finish = /* glsl */ `
  const vec3 luma = vec3(.2126, .7152, .0722);
  const float plasterMean = ${mean};
  vec3 fine = texture2D(plasterScan, vNormalMapUv).rgb;
  ${broadRelief}
  vec3 broad = texture2D(plasterScan, chalkUv).rgb;
  float variation = dot(mix(fine, broad, .45), luma) - plasterMean;
  diffuseColor.rgb *= 1. + clamp(variation * .78, -.08, .08);
`

// Studio plaster has a flat colour map. Its normal map's blue channel carries
// surface variation around a measured mean of .932. Sample a larger, rotated
// patch too so the plaster has some variation even beyond arm's reach.
const chalk: MeshStandardMaterial['onBeforeCompile'] = shader => {
  shader.fragmentShader = shader.fragmentShader
    .replace('#include <map_fragment>', /* glsl */ `
      #include <map_fragment>
      float chalkFine = texture2D(normalMap, vNormalMapUv).b;
      ${broadRelief}
      float chalkBroad = chalkSample.b;
      float chalkVariation = clamp((mix(chalkFine, chalkBroad, .68) - .932) * 1.22, -.09, .09);
      diffuseColor.rgb *= 1. + chalkVariation;
    `)
    .replace('#include <normal_fragment_maps>', relief)
    .replace('#include <roughnessmap_fragment>', /* glsl */ `
      #include <roughnessmap_fragment>
      roughnessFactor -= chalkVariation;
    `)
}

export function plasterFinish(material: MeshStandardMaterial) {
  // A quality change can reuse the same compiled program. Retain the
  // uniform and swap its texture when the replacement scan has loaded.
  const scan = new Uniform<Texture | null>(null)
  const paint: MeshStandardMaterial['onBeforeCompile'] = shader => {
    shader.uniforms.plasterScan = scan
    shader.fragmentShader = 'uniform sampler2D plasterScan;\n' + shader.fragmentShader
      .replace('#include <map_fragment>', finish)
      .replace('#include <normal_fragment_maps>', relief)
  }
  return (texture: Texture | 'chalk' | null) => {
    scan.value = texture === 'chalk' ? null : texture
    material.onBeforeCompile = texture === 'chalk' ? chalk : texture ? paint : MeshStandardMaterial.prototype.onBeforeCompile
  }
}
