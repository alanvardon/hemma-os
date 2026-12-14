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

// Once after draping. The nearest fabric wins, so overlapping UV seams and
// densely modelled fringe cannot build up a black outline.
export function shadeStudioCloth(bed: Object3D) {
  const cloth = new Set<BufferGeometry>()
  bed.traverse(node => {
    if (!(node instanceof Mesh) || !(node.material instanceof MeshStandardMaterial)) return
    const m = node.material
    if (m.name !== 'Flax' && m.name !== 'Rose') return
    m.vertexColors = true
    cloth.add(node.geometry)
  })

  const field = new Uint8Array(SIZE * PLANE)
  for (const { attributes: { position } } of cloth) {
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
            field[index] = Math.max(field[index], 255 * (1 - d2 / 2.25))
          }
        }
      }
    }
  }

  // Probe 5 cm along each authored normal. Open surfaces stay bright and
  // nearby folds shade one another without baking in a sun direction.
  for (const geometry of cloth) {
    const { position, normal, color } = geometry.attributes
    const tint = new BufferAttribute(new Float32Array(position.count * 4), 4)
    for (let i = 0; i < position.count; i++) {
      const contact = coverage(field,
        (position.getX(i) + .05 * normal.getX(i)) / CELL + SIZE / 2,
        (position.getY(i) + .05 * normal.getY(i)) / CELL + SIZE / 2,
        (position.getZ(i) + .05 * normal.getZ(i)) / CELL + SIZE / 2,
      )
      // Suppress light grazing contact with the same sheet at oblique angles.
      const shade = 1 - .36 * MathUtils.smoothstep(contact, .10, 1)
      tint.setXYZW(i, shade * (color?.getX(i) ?? 1), shade * (color?.getY(i) ?? 1),
        shade * (color?.getZ(i) ?? 1), color?.itemSize === 4 ? color.getW(i) : 1)
    }
    geometry.setAttribute('color', tint)
  }
}
