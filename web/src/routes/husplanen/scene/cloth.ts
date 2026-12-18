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
  // Resample the weave at a larger scale so the yarn still catches light
  // when the fine threads fall below a pixel. Lift the grazing fibres before
  // lighting so shadows, the tint and the contact between layers still apply.
  shader.fragmentShader = shader.fragmentShader.replace('#include <normal_fragment_maps>', /* glsl */ `
    #include <normal_fragment_maps>
    #ifdef USE_NORMALMAP_TANGENTSPACE
      vec2 yarn = texture2D(normalMap, vNormalMapUv * .21).rg * 2. - 1.;
      normal = normalize(normal + tbn * vec3(yarn * normalScale * .68, 0.));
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
