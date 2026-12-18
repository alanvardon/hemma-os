import { MeshStandardMaterial, ShaderChunk } from 'three'
import { SETS, type SetName } from './textures'

// Both oak scans show eight 212.5 mm courses per tile. The first long seam
// is 66.5 px from the top at 1k. Each row has one butt joint at the measured
// X below. Starting the tint there keeps a colour change off the uncut grain.
const oakColour = /* glsl */ `
  const float oakJoint[8] = float[8](60.5, 930., 771.5, 596.5, 922.5, 769.5, 616.5, 210.5);
  float oakRow = floor((1. - vMapUv.y - 66.5 / 1024.) * 8.);
  // Offset neighbouring courses while separating matching grain eight rows apart.
  float oakCut = fract(.414214 * oakRow) + .13 * fract(52.982 * fract(.06711 * oakRow));
  float oakAlong = vMapUv.x - oakCut;
  vec2 oakUv = vec2(oakAlong + oakJoint[int(mod(oakRow, 8.))] / 1024., vMapUv.y);
  vec2 oakDx = dFdx(vMapUv);
  vec2 oakDy = dFdy(vMapUv);
  float oakTone = fract(52.982 * fract(.06711 * floor(oakAlong) + .00584 * oakRow));
  vec3 oakGrain = textureGrad(map, oakUv, oakDx, oakDy).rgb;
  vec3 oakMean = vec3(${SETS['floor-oak'].albedo.join(', ')});
  // Compare each patch to a softer sample along the same grain. Dark
  // open pores hold more stain and scatter the satin reflection.
  float oakLocal = textureGrad(map, oakUv, 4. * oakDx, 4. * oakDy).g;
  float oakPore = clamp((oakLocal - oakGrain.g) / oakMean.g, -.32, .32);
  diffuseColor.rgb *= mix(oakGrain, oakMean, .10) * mix(.92, 1.08, oakTone) * (1. - .48 * oakPore);
`

// The offset jumps across courses. Filter with the original derivatives and
// leave the tangent basis in normal_fragment_begin on the continuous UVs.
function sample(chunk: string, map: string, uv: string) {
  return chunk.replaceAll(`texture2D( ${map}, ${uv} )`, `textureGrad(${map}, oakUv, oakDx, oakDy)`)
}

const stagger: MeshStandardMaterial['onBeforeCompile'] = shader => {
  shader.fragmentShader = shader.fragmentShader
    .replace('#include <map_fragment>', oakColour)
    .replace('#include <normal_fragment_maps>', sample(ShaderChunk.normal_fragment_maps, 'normalMap', 'vNormalMapUv'))
    .replace('#include <roughnessmap_fragment>', sample(ShaderChunk.roughnessmap_fragment, 'roughnessMap', 'vRoughnessMapUv') + /* glsl */ `
      // Vary the satin sheen from board to board, keeping the scanned pores.
      roughnessFactor = clamp(.86 * roughnessFactor + .08 * (oakTone - .5) + .36 * oakPore, .24, .72);
    `)
    .replace('#include <aomap_fragment>', sample(ShaderChunk.aomap_fragment, 'aoMap', 'vAoMapUv'))
}

// Measured linear albedo of the Studio oak. Its courses are irregular and
// have no roughness map. Keep their original UVs and let darker pores scatter
// more light than the smoother, pale grain.
export const AMBER_MEAN = [.3618, .1521, .0479] as const
const amber: MeshStandardMaterial['onBeforeCompile'] = shader => {
  shader.fragmentShader = shader.fragmentShader
    .replace('#include <map_fragment>', /* glsl */ `
      vec3 amberGrain = texture2D(map, vMapUv).rgb;
      const vec3 amberMean = vec3(${AMBER_MEAN.join(', ')});
      float oakLocal = texture2D(map, vMapUv, 2.).g;
      float oakPore = clamp((oakLocal - amberGrain.g) / amberMean.g, -.32, .32);
      diffuseColor.rgb *= mix(amberGrain, amberMean, .12) * (1. - .48 * oakPore);
    `)
    .replace('#include <roughnessmap_fragment>', /* glsl */ `
      #include <roughnessmap_fragment>
      roughnessFactor = clamp(roughnessFactor - .8 * (amberGrain.g - amberMean.g) + .30 * oakPore, .28, .60);
    `)
}

/** The material swap already requests recompilation. Three keys its program
 * cache by this function, so switching to another finish restores the stock UVs. */
export function setOakFloor(floor: MeshStandardMaterial, set: SetName | 'amber' | null) {
  floor.onBeforeCompile = set === 'amber' ? amber : set === 'floor-oak' ? stagger : MeshStandardMaterial.prototype.onBeforeCompile
}
