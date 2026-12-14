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
  diffuseColor.rgb *= mix(oakGrain, oakMean, .18) * mix(.96, 1.04, oakTone);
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
    .replace('#include <roughnessmap_fragment>', sample(ShaderChunk.roughnessmap_fragment, 'roughnessMap', 'vRoughnessMapUv'))
    .replace('#include <aomap_fragment>', sample(ShaderChunk.aomap_fragment, 'aoMap', 'vAoMapUv'))
}

/** The material swap already requests recompilation. Three keys its program
 * cache by this function, so switching to another finish restores the stock UVs. */
export function setOakFloor(floor: MeshStandardMaterial, set: SetName | null) {
  floor.onBeforeCompile = set === 'floor-oak' ? stagger : MeshStandardMaterial.prototype.onBeforeCompile
}
