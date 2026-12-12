// Painted joinery in local metres. Keep the mitred corners in one mesh so
// the extra bevels don't add draw calls or coplanar faces at the joints.
import * as THREE from 'three'
import { rectPath } from './util'

/** Outside dimensions in XY, centred on the origin. A casing is open at the foot. */
export function moulding(w: number, h: number, band: number, depth: number, mat: THREE.Material, casing = false) {
  const x = w / 2
  const y = h / 2
  const shape = new THREE.Shape()
  shape.moveTo(-x, -y)
  if (casing) {
    shape.lineTo(-x + band, -y)
    shape.lineTo(-x + band, y - band)
    shape.lineTo(x - band, y - band)
    shape.lineTo(x - band, -y)
  } else {
    shape.holes.push(rectPath(-x + band, -y + band, x - band, y - band))
  }
  shape.lineTo(x, -y)
  shape.lineTo(x, y)
  shape.lineTo(-x, y)
  shape.closePath()
  // Keep the bevel inside the specified profile, clear of the opening.
  const r = Math.min(0.003, depth / 3, band / 3)
  const core = depth - 2 * r
  const geo = new THREE.ExtrudeGeometry(shape, {
    depth: core, bevelThickness: r, bevelSize: r, bevelOffset: -r, bevelSegments: 2,
  })
  geo.translate(0, 0, -core / 2)
  const m = new THREE.Mesh(geo, mat)
  m.castShadow = m.receiveShadow = true
  return m
}

/** A 14 mm skirting with a stepped, chamfered cap. Back at x=0, centred on z. */
export function skirting(length: number, mat: THREE.Material) {
  const s = new THREE.Shape()
  s.moveTo(0, 0)
  s.lineTo(0.014, 0)
  s.lineTo(0.014, 0.057)
  s.lineTo(0.011, 0.06)
  s.lineTo(0.011, 0.067)
  s.lineTo(0.008, 0.07)
  s.lineTo(0, 0.07)
  s.closePath()
  const geo = new THREE.ExtrudeGeometry(s, { depth: length, bevelEnabled: false })
  geo.translate(0, 0, -length / 2)
  const m = new THREE.Mesh(geo, mat)
  m.castShadow = m.receiveShadow = true
  return m
}
