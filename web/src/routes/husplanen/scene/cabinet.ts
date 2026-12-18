import { Mesh, MeshStandardMaterial, type BufferGeometry, type Object3D } from 'three'
import { fitModel } from '../../../lib/husplanen/modelFit'

export function studioCabinetFit(w: number, h: number, d: number) {
  return fitModel([{ id: 'private', type: 'nightstand', file: '', size: [.45, .5, .4] }], [w, h, d])
}

// The Studio export stores every board in the same cabinet-local coordinates,
// but its separate UV islands turn the grain vertically across the drawers.
function veneer(geometry: BufferGeometry) {
  const { position, uv } = geometry.attributes
  if (!position || !uv) return
  geometry.computeBoundingBox()
  const { min, max } = geometry.boundingBox!
  const drawer = min.z > .14 && max.x - min.x > .40
  const casing = max.y > .49 || min.y < .01
  const bottom = min.y > .10 && max.y < .124
  if (!drawer && !casing && !bottom) return // retain the interior unwrap

  for (let i = 0; i < position.count; i++) {
    const x = position.getX(i), y = position.getY(i), z = position.getZ(i)
    if (drawer) {
      // A single cut of veneer across both fronts. Carry grain around
      // the small bevels instead of collapsing their UVs to a line.
      const inset = .176 - z
      uv.setXY(i, .5 + 1.2 * (x + .5 * inset), .95 - 1.65 * (y + inset))
    } else if (bottom) {
      uv.setXY(i, .5 + 1.2 * x, .5 + 1.65 * (z - y))
    } else {
      // Follow the curved case from the centre of its top down each side.
      // The quarter bends have a 10 cm radius about (±.128, .396) metres.
      const dx = Math.max(0, Math.abs(x) - .128)
      const dy = Math.max(0, y - .396)
      const arc = .10 * Math.atan2(dx, dy)
      const along = Math.min(Math.abs(x), .128) + arc + Math.max(0, .396 - y)
      const across = z - Math.hypot(dx, dy) + .1
      uv.setXY(i, .5 + .7 * Math.sign(x) * along, .5 + 1.65 * across)
    }
  }
  // Both maps use this UV set. The pack omits tangents, so three derives
  // the normal-map basis from the corrected coordinates at draw time.
  uv.needsUpdate = true
}

export function finishStudioCabinet(stand: Object3D) {
  stand.traverse(node => {
    if (!(node instanceof Mesh) || !(node.material instanceof MeshStandardMaterial)) return
    const m = node.material
    if (m.name === 'Ash') {
      veneer(node.geometry)
      m.normalScale.set(.17, Math.sign(m.normalScale.y) * .17)
      m.roughness = .46
    } else if (m.name === 'Brushed') {
      // A broader highlight keeps the small brass pulls legible in shade.
      m.color.setRGB(.91, .65, .31)
      m.metalness = .72
      m.roughness = .39
    }
  })
}
