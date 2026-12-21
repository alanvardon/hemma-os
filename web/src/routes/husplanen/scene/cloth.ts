import { BufferAttribute, MathUtils, Mesh, MeshStandardMaterial, type BufferGeometry, type Object3D } from 'three'

// A temporary, bed-local proximity field. The pinned Studio textiles occupy
// less than one metre on either side of the origin, including the probe offset.
const SIZE = 80, PLANE = SIZE * SIZE, CELL = .025

function coverage(field: Uint8Array, x: number, y: number, z: number) {
  const i = Math.floor(x), j = Math.floor(y), k = Math.floor(z)
  const u = x - i, v = y - j, w = z - k
  const p = i + SIZE * j + PLANE * k
  const row = (a: number) => field[a] * (1 - u) + field[a + 1] * u
  const layer = (a: number) => row(a) * (1 - v) + row(a + SIZE) * v
  return (layer(p) * (1 - w) + layer(p + PLANE) * w) / 255
}

// Extra contact belongs to the interactive material. The path tracer
// resolves these gaps directly and still reads the original vertex tint.
const layerLight: MeshStandardMaterial['onBeforeCompile'] = shader => {
  shader.vertexShader = 'attribute float clothLight;\n' + shader.vertexShader.replace(
    '#include <color_vertex>', '#include <color_vertex>\nvColor.rgb *= clothLight;',
  )
  shader.fragmentShader = weave(shader.fragmentShader, false)
}

// The headboard and base have their own, coarser upholstery scan and
// no clothLight attribute. Keep a distinct Three program for them.
const upholstery: MeshStandardMaterial['onBeforeCompile'] = shader => {
  shader.fragmentShader = weave(shader.fragmentShader, true)
}

function weave(fragment: string, padded: boolean) {
  // At bedroom distances the fine threads disappear into the first few
  // mip levels. Resample the same fibres in small bundles, matching the
  // colour relief to the normal map. Measure against a softer mip so the
  // fabric keeps its original dye even as the camera moves away.
  return fragment.replace('#include <normal_fragment_maps>', /* glsl */ `
    #include <normal_fragment_maps>
    #if defined(USE_NORMALMAP_TANGENTSPACE) && defined(USE_MAP)
      const float bundle = ${padded ? '.32' : '.25'};
      vec2 yarn = texture2D(normalMap, vNormalMapUv * bundle).rg * 2. - 1.;
      ${padded ? 'yarn += vec2(.044, .047);' : ''} // centre the upholstery scan
      normal = normalize(normal + tbn * vec3(yarn * normalScale * ${padded ? '.50' : '.72'}, 0.));
      vec2 fibreUv = vMapUv * bundle;
      float dye = texture2D(map, fibreUv).r;
      float localDye = texture2D(map, fibreUv, 3.).r;
      float pile = clamp(dye / max(.05, localDye) - 1., -.26, .26);
      // Soften the contrast on pale sheets without washing out the throw.
      float relief = ${padded ? '.48' : 'mix(.85, .58, smoothstep(.40, .62, localDye))'};
      diffuseColor.rgb *= 1. + relief * pile;
      roughnessFactor = clamp(roughnessFactor - .42 * pile, .58, 1.);
      float clothEdge = 1. - saturate(dot(normal, normalize(vViewPosition)));
      vec3 fibre = sqrt(diffuseColor.rgb) * 1.28;
      diffuseColor.rgb = mix(diffuseColor.rgb, fibre, .38 * clothEdge * clothEdge);
    #endif
  `)
}

// Once after draping. The nearest fabric wins, so overlapping UV seams and
// densely modelled fringe cannot build up a black outline.
export function shadeStudioCloth(bed: Object3D) {
  const cloth = new Set<BufferGeometry>()
  bed.traverse(node => {
    if (!(node instanceof Mesh) || !(node.material instanceof MeshStandardMaterial)) return
    const m = node.material
    if (m.name === 'Ivory' || m.name === 'Stone') m.onBeforeCompile = upholstery
    if (m.name !== 'Flax' && m.name !== 'Rose') return
    m.vertexColors = true
    m.onBeforeCompile = layerLight
    cloth.add(node.geometry)
  })

  const field = new Uint8Array(SIZE * PLANE)
  const layers = new Map<BufferGeometry, Uint8Array>()
  for (const geometry of cloth) {
    const { position } = geometry.attributes
    const layer = new Uint8Array(field.length)
    layers.set(geometry, layer)
    for (let i = 0; i < position.count; i++) {
      const x = position.getX(i) / CELL + SIZE / 2
      const y = position.getY(i) / CELL + SIZE / 2
      const z = position.getZ(i) / CELL + SIZE / 2
      const a = Math.round(x), b = Math.round(y), c = Math.round(z)
      for (let k = c - 1; k <= c + 1; k++) {
        for (let j = b - 1; j <= b + 1; j++) {
          const yz = (k - z) ** 2 + (j - y) ** 2
          for (let l = a - 1; l <= a + 1; l++) {
            const index = l + SIZE * j + PLANE * k
            const d2 = yz + (l - x) ** 2
            const sample = 255 * (1 - d2 / 2.25)
            field[index] = Math.max(field[index], sample)
            layer[index] = Math.max(layer[index], sample)
          }
        }
      }
    }
  }

  // Probe 5 cm along each authored normal. Open surfaces stay bright and
  // nearby folds shade one another without baking in a sun direction.
  for (const geometry of cloth) {
    const { position, normal, color } = geometry.attributes
    const light = new BufferAttribute(new Uint8Array(position.count), 1, true)
    const tint = new BufferAttribute(new Float32Array(position.count * 4), 4)
    for (let i = 0; i < position.count; i++) {
      const x = position.getX(i) / CELL + SIZE / 2
      const y = position.getY(i) / CELL + SIZE / 2
      const z = position.getZ(i) / CELL + SIZE / 2
      const nx = normal.getX(i), ny = normal.getY(i), nz = normal.getZ(i)
      const contact = coverage(field, x + 2 * nx, y + 2 * ny, z + 2 * nz)
      // The broad probe misses the last few millimetres beneath a hem.
      // Compare a near probe with a reverse sample to reject fabric behind
      // the surface. Exclude this layer so a flat sheet never shades itself.
      let close = 0
      for (const [other, layer] of layers) {
        if (other === geometry) continue
        const front = coverage(layer, x + .75 * nx, y + .75 * ny, z + .75 * nz)
        if (front <= close) continue
        const back = coverage(layer, x - nx, y - ny, z - nz)
        close = Math.max(close, front - back)
      }
      light.setX(i, 1 - .5 * MathUtils.smoothstep(close, .04, .86))
      // Suppress light grazing contact with the same sheet at oblique angles.
      const shade = 1 - .36 * MathUtils.smoothstep(contact, .10, 1)
      tint.setXYZW(i, shade * (color?.getX(i) ?? 1), shade * (color?.getY(i) ?? 1),
        shade * (color?.getZ(i) ?? 1), color?.itemSize === 4 ? color.getW(i) : 1)
    }
    geometry.setAttribute('color', tint)
    geometry.setAttribute('clothLight', light)
  }
}
